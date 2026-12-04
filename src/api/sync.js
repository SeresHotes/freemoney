// Движок синхронизации локального стора (IndexedDB) с Google Таблицей.
//
// Модель — local-first: IndexedDB это источник правды, таблица — реплика.
// syncNow() делает полный проход: читает таблицу, сливает с локальными данными
// по правилу «последняя правка побеждает» (LWW по updatedAt) с учётом
// tombstones (deleted), применяет чужие изменения локально (compare-and-set,
// чтобы не затирать правку, сделанную во время синхронизации) и переписывает
// изменившиеся листы. Ручные правки листа (без роста updatedAt) распознаются
// сравнением со снапшотом прошлой синхронизации и считаются свежими.
//
// Идентичность сущностей:
//   transactions, templates, budgets — по стабильному id;
//   wallets/tags/settings — по имени/ключу; tx ссылается на кошелёк/тег по
//     имени, поэтому переименование каскадится в операции, а старое имя уходит
//     tombstone'ом (см. renameWallet/renameTag).
//   categories — сначала по id, затем по имени. Сопоставление по id ловит
//     переименование (строка листа с тем же id — та же категория, а не новая),
//     сопоставление по имени — совпадение базовых категорий на разных
//     устройствах (id категории у них разный). После сопоставления локальный
//     id приводится к id из таблицы (rekey), чтобы следующее переименование
//     нашло пару по id, а не превратилось во вторую категорию. tx ссылается на
//     категорию по имени, поэтому имя каскадится в операции при rename.
//
// Первый синк с пустым локальным стором и непустой таблицей = «adopt»: берём
// таблицу как источник (бывший google-пользователь / второе устройство), не
// смешивая её со свежесозданными дефолтами. Иначе — обычный merge без потерь.

import { ensureSyncSchema, fetchAllForSync, overwriteEntity, hydrateExtra } from './store';
import { rawDump, applyRecords, rekeyRecords, replaceAllData, getMeta, setMeta, hardDeleteSettings } from './localBackend';
import { nowStamp, newId } from '../utils/format';
import { DEFAULT_CATEGORIES } from './defaults';

const ENTITIES = ['transactions', 'categories', 'wallets', 'tags', 'settings', 'templates', 'budgets'];

// Устаревшие служебные ключи настроек (флаги давно отработавших миграций).
// Разово вычищаем их из листа и локального стора при синке; после этого
// проверка становится no-op. У настроек нет tombstone, поэтому обычный merge
// вернул бы ключ с одной стороны на другую — чистим обе явно.
const DEAD_SETTINGS = ['tagsBackfilled', 'tagsHashStripped'];

const norm = (s) => (s || '').trim().toLowerCase();

const KEY = {
  transactions: (r) => r.id,
  categories: (r) => `n:${norm(r.name)}`,
  wallets: (r) => `n:${norm(r.name)}`,
  tags: (r) => (r.name || '').trim(),
  settings: (r) => r.key,
  templates: (r) => r.id,
  budgets: (r) => r.id,
};

// Ключ снапшота (для детекта ручных правок листа между синками). У категорий —
// по id (стабилен при переименовании), с откатом на имя, если id ещё нет.
function snapKeyOf(entity, r) {
  if (!r) return '';
  if (entity === 'categories') return r.id || `n:${norm(r.name)}`;
  return KEY[entity](r);
}

// Поля, определяющие «содержимое» записи для сравнения (без updatedAt).
// Для категорий id исключён намеренно (см. шапку). Неизвестные этой версии
// колонки (extra, см. store.js) тоже часть содержимого: их правка в листе —
// изменение записи.
function contentSig(entity, r) {
  const sig = knownSig(entity, r);
  return Array.isArray(r.extra) && r.extra.length ? `${sig}|${JSON.stringify(r.extra)}` : sig;
}

function knownSig(entity, r) {
  switch (entity) {
    case 'transactions':
      return JSON.stringify([
        r.id, r.date, r.time, r.type, r.amount, r.category || '', r.note || '',
        [...(r.tags || [])].map((t) => t.trim()).filter(Boolean).sort(),
        r.wallet || '', r.currency || '', r.origAmount ?? null, r.origCurrency || '',
        r.groupId || '', r.rate ?? null, !!r.deleted,
        // только заданный — подпись прежних операций совпадает со старыми снапшотами
        ...(r.budget ? [r.budget] : []),
      ]);
    case 'categories':
      return JSON.stringify([r.name, r.kind || 'both', !!r.archived, r.icon || '', r.order ?? 0, !!r.deleted, r.color || '']);
    case 'wallets':
      return JSON.stringify([r.name || '', r.currency || '', !!r.archived, r.order ?? 0, r.kind || 'cash', !!r.deleted]);
    case 'tags':
      return JSON.stringify([r.name, !!r.archived, !!r.deleted]);
    case 'settings':
      return JSON.stringify([r.key, r.value ?? '']);
    case 'templates':
      return JSON.stringify([
        r.id, r.name || '', r.type || 'expense', r.wallet || '', r.currency || '', r.amount ?? null,
        r.category || '', [...(r.tags || [])].map((t) => t.trim()).filter(Boolean).sort(), r.note || '',
        r.order ?? 0, !!r.deleted,
      ]);
    case 'budgets':
      return JSON.stringify([
        r.id, r.name || '', r.currency || '', (r.limits || []).map((l) => [l.month, l.amount]),
        r.categories || [], r.tags || [], r.rolloverFrom || '', r.order ?? 0, !!r.deleted,
      ]);
    default:
      return JSON.stringify(r);
  }
}

// Эффективная метка удалённой записи с поправкой на ручные правки листа:
// если содержимое листа отличается от снапшота, но метка не выросла — правили
// руками, считаем изменение свежим (иначе оно проиграло бы локальной версии).
//
// ВАЖНО: эту поправку применяем ТОЛЬКО когда локальная сторона с прошлого синка
// не менялась. Иначе (обе стороны изменились относительно снапшота) это обычный
// конфликт — и «сейчас» на удалённой стороне затирал бы реальную локальную
// правку. Так, например, локально заархивированный кошелёк не воскресал бы из
// листа: метка листа хранится посекундно и почти всегда `<= snapEntry.ts`
// (в снапшоте — полные мс), поэтому без этой проверки любое расхождение
// сигнатуры листа ложно трактовалось как ручная правка.
function effectiveRemoteTs(entity, r, l, snapEntry, now) {
  const ts = r.updatedAt || 0;
  if (!snapEntry) return ts;
  const remoteChanged = contentSig(entity, r) !== snapEntry.sig;
  const localChanged = l != null && contentSig(entity, l) !== snapEntry.sig;
  if (remoteChanged && !localChanged && ts <= snapEntry.ts) {
    return now;
  }
  return ts;
}

// --- Сопоставление локальных и удалённых записей в пары {l, r} ---------------

// Несколько записей с одним ключом (переименование только регистром у
// кошелька: «карта» → «Карта» — в IndexedDB это разные ключи, а здесь одно
// имя) — оставляем живую, при равенстве — самую свежую. Иначе tombstone
// старого имени мог затенить новую запись, и та никогда не доехала бы до листа.
function pickByKey(recs, keyFn) {
  const m = new Map();
  for (const x of recs) {
    const k = keyFn(x);
    const cur = m.get(k);
    const better = !cur
      || (cur.deleted && !x.deleted)
      || (!!cur.deleted === !!x.deleted && (x.updatedAt || 0) >= (cur.updatedAt || 0));
    if (better) m.set(k, x);
  }
  return m;
}

function pairByKey(localRecs, remoteRecs, keyFn) {
  const lMap = pickByKey(localRecs, keyFn);
  const rMap = pickByKey(remoteRecs, keyFn);
  const keys = new Set([...lMap.keys(), ...rMap.keys()]);
  return [...keys].map((k) => ({ l: lMap.get(k) || null, r: rMap.get(k) || null }));
}

// Категории: пара по id (ловит rename), затем по имени (базовые на разных устройствах).
function pairCategories(localRecs, remoteRecs) {
  const rById = new Map(remoteRecs.filter((c) => c.id).map((c) => [c.id, c]));
  const rByName = new Map();
  remoteRecs.forEach((c) => { if (!rByName.has(norm(c.name))) rByName.set(norm(c.name), c); });
  const usedR = new Set();
  const pairs = [];
  for (const l of localRecs) {
    let r = (l.id && rById.get(l.id)) || null;
    if (!r) {
      const byName = rByName.get(norm(l.name));
      if (byName && !usedR.has(byName)) r = byName;
    }
    if (r) usedR.add(r);
    pairs.push({ l, r: r || null });
  }
  for (const r of remoteRecs) if (!usedR.has(r)) pairs.push({ l: null, r });
  return pairs;
}

// Общее ядро слияния по готовым парам.
function mergeCore(entity, pairs, snap, now) {
  const localUpserts = [];
  const localRekeys = [];
  const remoteRecords = [];
  const newSnap = {};
  let remoteDirty = false;

  for (const { l, r } of pairs) {
    let winner;
    if (l && !r) winner = l;
    else if (r && !l) winner = r;
    else {
      const rEff = effectiveRemoteTs(entity, r, l, snap[snapKeyOf(entity, r)], now);
      winner = rEff > (l.updatedAt || 0) ? r : l;
    }

    // У категорий id сводим к ОДНОМУ на обеих сторонах — к тому, что уже стоит
    // в таблице. Пары по имени (базовые категории, заведённые на разных
    // устройствах) иначе так и жили бы с разными id, и после переименования
    // сопоставить их было бы не по чему: ни id, ни имя не совпадают — синк
    // создавал вторую категорию. Смена локального id — это rekey в IndexedDB
    // (keyPath 'id'): старый ключ удаляется, запись кладётся под новым.
    const catId = entity === 'categories'
      ? (r && r.id) || (l && l.id) || newId()
      : null;
    const localRec = entity === 'categories' ? { ...winner, id: catId } : winner;
    const remoteRec = entity === 'categories' ? { ...winner, id: catId } : winner;

    remoteRecords.push(remoteRec);
    const winnerSig = contentSig(entity, winner);
    newSnap[snapKeyOf(entity, remoteRec)] = { ts: winner.updatedAt || 0, sig: winnerSig };

    if (l && entity === 'categories' && l.id && l.id !== catId) {
      // fromTs — метка локальной записи на момент дампа: rekey не применится,
      // если её успели поправить во время синхронизации (compare-and-set).
      localRekeys.push({ from: l.id, fromTs: l.updatedAt || 0, rec: localRec });
    } else if (!l || contentSig(entity, l) !== winnerSig || (l.updatedAt || 0) !== (winner.updatedAt || 0)) {
      localUpserts.push(localRec);
    }
    if (!r || contentSig(entity, r) !== winnerSig || (entity === 'categories' && r.id !== catId)) {
      remoteDirty = true;
    }
  }

  return { localUpserts, localRekeys, remoteRecords, remoteDirty, snap: newSnap };
}

export function mergeEntity(entity, localRecs, remoteRecs, snap, now) {
  const pairs = entity === 'categories'
    ? pairCategories(localRecs, remoteRecs)
    : pairByKey(localRecs, remoteRecs, KEY[entity]);
  return mergeCore(entity, pairs, snap, now);
}

function buildSnapshot(data) {
  const snap = {};
  for (const entity of ENTITIES) {
    snap[entity] = {};
    for (const r of data[entity] || []) {
      snap[entity][snapKeyOf(entity, r)] = { ts: r.updatedAt || 0, sig: contentSig(entity, r) };
    }
  }
  return snap;
}

// У категорий из старой таблицы может не быть id — проставим для локального стора.
function withCategoryIds(remote) {
  return {
    ...remote,
    categories: (remote.categories || []).map((c) => ({ ...c, id: c.id || newId() })),
  };
}

// Полный цикл синхронизации. Кидает AuthError/ошибки сети наружу — вызывающий
// решает, что показать. Возвращает сводку изменений.
export async function syncNow(spreadsheetId) {
  await ensureSyncSchema(spreadsheetId);
  const now = nowStamp();

  const [remote, dump] = await Promise.all([fetchAllForSync(spreadsheetId), rawDump()]);
  // Ячейки колонок, которые прошлая версия приложения не знала и хранила как есть
  // (extra), разбираем в поля — если эта версия их уже знает.
  // Разобранное сразу сохраняем локально (UI читает стор, а не результат мерджа).
  const local = {};
  for (const [entity, recs] of Object.entries(dump)) {
    local[entity] = (recs || []).map((r) => hydrateExtra(entity, r));
    const hydrated = local[entity].filter((r, i) => r !== recs[i]);
    if (hydrated.length) await applyRecords(entity, hydrated);
  }

  // Разовая чистка устаревших служебных ключей настроек — из листа и локально.
  const isDead = (r) => DEAD_SETTINGS.includes(r.key);
  if ((remote.settings || []).some(isDead) || (local.settings || []).some(isDead)) {
    remote.settings = (remote.settings || []).filter((r) => !isDead(r));
    local.settings = (local.settings || []).filter((r) => !isDead(r));
    await hardDeleteSettings(DEAD_SETTINGS);
    await overwriteEntity(spreadsheetId, 'settings', remote.settings);
  }

  // Первый синк с ПУСТЫМ локальным стором и непустой таблицей — принять таблицу
  // (adopt: replaceAllData затирает локальное). Это разрушающая операция, поэтому
  // «пусто» проверяем по ВСЕМ сущностям, а не только по операциям: у пользователя
  // могли быть заведены кошельки/категории/теги без единой операции — их adopt
  // затёр бы. Считаем локальное нетронутым, только если нет живых операций и
  // тегов, а кошельки/категории не превышают исходный дефолтный посев. Иначе —
  // обычный merge (union по LWW), который ничего локально не удаляет.
  const live = (rows) => (rows || []).filter((x) => !x.deleted).length;
  const localPristine =
    live(local.transactions) === 0 &&
    live(local.tags) === 0 &&
    live(local.templates) === 0 &&
    live(local.budgets) === 0 &&
    live(local.wallets) <= 1 &&
    live(local.categories) <= DEFAULT_CATEGORIES.length;
  const firstSync = !(await getMeta('lastSync'));
  const remoteHasData = ENTITIES.some((e) => (remote[e] || []).length > 0);
  if (firstSync && localPristine && remoteHasData) {
    const adopted = withCategoryIds(remote);
    // Страховка: перед разрушающей заменой сохраняем снимок локальных данных,
    // чтобы включение синхронизации никогда не приводило к безвозвратной потере.
    await setMeta('preSyncBackup', { at: now, reason: 'adopt', data: local });
    await replaceAllData(adopted);
    await setMeta('syncSnapshot', buildSnapshot(adopted));
    await setMeta('lastSync', now);
    return { at: now, adopted: true, pulled: (adopted.transactions || []).length, pushedEntities: 0 };
  }

  const snapAll = (await getMeta('syncSnapshot')) || {};
  const newSnapAll = {};
  let pulled = 0;
  let pushedEntities = 0;

  // Разовая нормализация листа: один раз на таблицу переписываем все листы в
  // актуальном формате — читаемый datetime у updatedAt, слитый тип + знаковый
  // amount у операций, булев archived вместо строки status. Значения приводит
  // normalizeTx/mapper на чтении, здесь лишь персистим результат в лист.
  const fmtKey = `freemoney:fmtmig3:${spreadsheetId}`;
  const migrateFmt = !localStorage.getItem(fmtKey);

  for (const entity of ENTITIES) {
    const res = mergeEntity(entity, local[entity] || [], remote[entity] || [], snapAll[entity] || {}, now);
    newSnapAll[entity] = res.snap;
    if (res.localUpserts.length) {
      await applyRecords(entity, res.localUpserts);
      pulled += res.localUpserts.length;
    }
    if (res.localRekeys.length) {
      await rekeyRecords(entity, res.localRekeys);
      pulled += res.localRekeys.length;
    }
    if (res.remoteDirty || (migrateFmt && res.remoteRecords.length)) {
      await overwriteEntity(spreadsheetId, entity, res.remoteRecords);
      pushedEntities += 1;
    }
  }

  if (migrateFmt) localStorage.setItem(fmtKey, '1');

  await setMeta('syncSnapshot', newSnapAll);
  await setMeta('lastSync', now);
  return { at: now, adopted: false, pulled, pushedEntities };
}
