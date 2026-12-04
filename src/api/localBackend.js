// Локальное хранилище (IndexedDB) — единственный источник правды приложения.
// Все правки пишутся сюда мгновенно и работают офлайн; Google Таблица — это
// необязательная реплика, синхронизируемая в фоне (см. api/sync.js).
//
// Каждая запись несёт метку изменения `updatedAt` (мс) для LWW-мерджа и флаг
// `deleted` (tombstone) — удаления не стираются физически, а помечаются, иначе
// удаление на одном устройстве «воскресало» бы при синхронизации с другого.

import { DEFAULT_CATEGORIES, DEFAULT_ICON } from './defaults';
import { DEFAULT_BASE_CURRENCY } from '../config';
import { newId, nowStamp } from '../utils/format';
import { normalizeTx, normalizeLegacyTx, normalizeArchivable, duplicateCategoryIds } from '../utils/model';
import { hydrateExtra } from './store';
import { DATA_VERSION, FREE_SIGN_DATA_VERSION, DataTooNewError, checkDataVersion } from './dataVersion';
import { normalizeTemplate, sortTemplates, renameInTemplates } from '../utils/templates';
import { normalizeBudget, renameInBudgets } from '../utils/budgets';

const DB_NAME = 'freemoney';
// v5: стор шаблонов операций (templates). v6: стор бюджетов (budgets).
const DB_VERSION = 6;
const STORE_TX = 'transactions';
const STORE_CAT = 'categories';
const STORE_WALLET = 'wallets';
const STORE_TAG = 'tags';
const STORE_SETTINGS = 'settings';
const STORE_TEMPLATE = 'templates';
const STORE_BUDGET = 'budgets';
const STORE_META = '_meta'; // служебное: снапшот синхронизации и пр.
// Ключ в _meta: версия данных в этом хранилище (см. api/dataVersion.js).
const DATA_VERSION_META = 'dataVersion';

// Соответствие имени сущности (как в sync.js) имени хранилища IndexedDB.
const STORE_BY_ENTITY = {
  transactions: STORE_TX,
  categories: STORE_CAT,
  wallets: STORE_WALLET,
  tags: STORE_TAG,
  settings: STORE_SETTINGS,
  templates: STORE_TEMPLATE,
  budgets: STORE_BUDGET,
};
const DATA_STORES = [STORE_TX, STORE_CAT, STORE_WALLET, STORE_TAG, STORE_SETTINGS, STORE_TEMPLATE, STORE_BUDGET];

// v4: кошелёк идентифицируется по имени (keyPath 'name'), поле id упразднено.
// Смена keyPath требует пересоздания стора. Делаем это НАДЁЖНО в три шага, не
// смешивая смену схемы с чтениями (это ломало versionchange-транзакцию):
//   1) prepareWalletKeyMigration() — ДО openDb(v4), в обычных транзакциях:
//      переводит ссылки операций t.wallet со старого id на имя и складывает
//      записи кошельков (без id) в _meta;
//   2) onupgradeneeded — СИНХРОННО пересоздаёт стор wallets с keyPath 'name'
//      (данные уже сохранены в _meta, поэтому потеря содержимого не страшна);
//   3) ensureSchema — заливает кошельки из _meta в новый стор.
const WALLET_REKEY_META = 'walletRekeyV4';

// Открыть базу без указания версии (текущую, какая есть). Нужен как запасной
// путь, если база уже на БОЛЕЕ ВЫСОКОЙ версии (например, после теста другой
// сборки на том же домене): открытие с меньшей версией кидает VersionError и
// забрасывает всё локальное хранилище. Открытие без версии читает существующую
// базу как есть (наши сторы — её подмножество), данные не теряются.
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TX)) db.createObjectStore(STORE_TX, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_CAT)) db.createObjectStore(STORE_CAT, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_TAG)) db.createObjectStore(STORE_TAG, { keyPath: 'name' });
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_TEMPLATE)) db.createObjectStore(STORE_TEMPLATE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_BUDGET)) db.createObjectStore(STORE_BUDGET, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_WALLET)) {
        db.createObjectStore(STORE_WALLET, { keyPath: 'name' });
      } else if (request.transaction.objectStore(STORE_WALLET).keyPath !== 'name') {
        // Пересоздаём под ключ-имя (содержимое сохранено в prepareWalletKeyMigration).
        db.deleteObjectStore(STORE_WALLET);
        db.createObjectStore(STORE_WALLET, { keyPath: 'name' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      const err = request.error;
      if (err && err.name === 'VersionError') {
        // База новее нашей версии — её создало более новое приложение. Не
        // открываем: данные нельзя читать раньше приложения, которое их понимает.
        reject(new DataTooNewError(null, 'local'));
      } else {
        reject(err);
      }
    };
  });
}

// Шаг 1 миграции v4. Открывает БД на ТЕКУЩЕЙ версии (без форс-апгрейда) и в
// обычных транзакциях переводит операции id→имя и сохраняет кошельки без id в
// _meta. Идемпотентно и безопасно: если кошельки уже по имени или БД пустая —
// тихо выходит. Должна вызываться ДО первого openDb(DB_VERSION).
export async function prepareWalletKeyMigration() {
  const db = await new Promise((resolve) => {
    const r = indexedDB.open(DB_NAME);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
    r.onupgradeneeded = () => {}; // свежая БД — стора кошельков ещё нет
  });
  if (!db) return;
  if (!db.objectStoreNames.contains(STORE_WALLET) || !db.objectStoreNames.contains(STORE_META)) {
    db.close();
    return;
  }
  const walletKeyPath = db.transaction(STORE_WALLET).objectStore(STORE_WALLET).keyPath;
  if (walletKeyPath === 'name') { db.close(); return; } // уже мигрировано
  try {
    const wallets = await reqToPromise(db.transaction(STORE_WALLET).objectStore(STORE_WALLET).getAll());
    const live = wallets.filter((w) => w.name);
    const idToName = {};
    for (const w of live) if (w.id) idToName[w.id] = w.name;
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_TX, STORE_META], 'readwrite');
      const txStore = tx.objectStore(STORE_TX);
      const stamp = nowStamp();
      const getAllReq = txStore.getAll();
      getAllReq.onsuccess = () => {
        for (const t of getAllReq.result || []) {
          const name = idToName[t.wallet];
          // Бампим updatedAt, чтобы имя-версия выиграла LWW-мердж при синхронизации.
          if (name && name !== t.wallet) txStore.put({ ...t, wallet: name, updatedAt: stamp });
        }
        // Кошельки без id — их зальёт ensureSchema после пересоздания стора.
        tx.objectStore(STORE_META).put({
          key: WALLET_REKEY_META,
          value: live.map(({ id, ...rest }) => rest),
        });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function store(db, name, mode) {
  return db.transaction(name, mode).objectStore(name);
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const getAll = (db, name) => reqToPromise(store(db, name, 'readonly').getAll());
const put = (db, name, value) => reqToPromise(store(db, name, 'readwrite').put(value));
// Запись с проставлением свежей метки изменения.
const putStamped = (db, name, value) => put(db, name, { ...value, updatedAt: nowStamp() });

const isLive = (r) => !r.deleted;

// Каскад переименования кошелька/категории/тега в шаблоны (они ссылаются по имени).
async function renameInTemplateStore(db, field, oldName, newName) {
  const s = store(db, STORE_TEMPLATE, 'readwrite');
  const all = await reqToPromise(s.getAll());
  for (const t of renameInTemplates(all, field, oldName, newName)) {
    await reqToPromise(s.put({ ...t, updatedAt: nowStamp() }));
  }
}
// То же для фильтров бюджетов. field: 'categories' | 'tags'.
async function renameInBudgetStore(db, field, oldName, newName) {
  const s = store(db, STORE_BUDGET, 'readwrite');
  const all = await reqToPromise(s.getAll());
  for (const b of renameInBudgets(all, field, oldName, newName)) {
    await reqToPromise(s.put({ ...b, updatedAt: nowStamp() }));
  }
}
// Кошелёк на чтении: kind по умолчанию + отбрасываем упразднённую ставку rate,
// которая могла остаться в старых записях IndexedDB.
const normalizeWallet = ({ rate: _rate, ...w }) => normalizeArchivable({ ...w, kind: w.kind || 'cash' });

// Попросить браузер не вытеснять данные под давлением диска. Критично: локальный
// стор — источник правды. Идемпотентно, тихо игнорирует отсутствие API.
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      return await navigator.storage.persist();
    }
  } catch {
    /* API недоступно — не критично */
  }
  return false;
}

// Засеять дефолты (категории, кошелёк «Основной», базовую валюту), если стор
// категорий пуст. ИДЕМПОТЕНТНО и безопасно при параллельных вызовах: проверка
// «пусто?» и запись идут в ОДНОЙ readwrite-транзакции, а IndexedDB сериализует
// readwrite-транзакции с пересекающимися сторами — и внутри вкладки, и между
// вкладками. Раньше проверка (isLocalStoreReady) и посев были раздельными
// шагами: две инициализации подряд (StrictMode в dev вызывает эффект дважды;
// в проде — две вкладки, открытые разом на чистом профиле) обе видели пустой
// стор и засевали категории дважды — у категорий ключ id, он случайный, и
// повторная запись не перезаписывала первую, а добавляла копии.
// Возвращает true, если посев был.
export async function initLocalStore() {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_CAT, STORE_WALLET, STORE_SETTINGS], 'readwrite');
      let seeded = false;
      const cats = tx.objectStore(STORE_CAT);
      const countReq = cats.count();
      countReq.onsuccess = () => {
        if (countReq.result > 0) return; // уже засеяно (или есть свои данные)
        seeded = true;
        const stamp = nowStamp();
        DEFAULT_CATEGORIES.forEach((c, index) =>
          cats.put({ id: newId(), ...c, archived: false, order: index, updatedAt: stamp }),
        );
        // Кошелёк и валюту — только если их нет (не затираем существующие).
        const wallets = tx.objectStore(STORE_WALLET);
        const wCount = wallets.count();
        wCount.onsuccess = () => {
          if (wCount.result === 0) {
            wallets.put({
              name: 'Основной', currency: DEFAULT_BASE_CURRENCY, archived: false, order: 0,
              kind: 'cash', updatedAt: stamp,
            });
          }
        };
        const settings = tx.objectStore(STORE_SETTINGS);
        const base = settings.get('baseCurrency');
        base.onsuccess = () => {
          if (!base.result) settings.put({ key: 'baseCurrency', value: DEFAULT_BASE_CURRENCY, updatedAt: stamp });
        };
      };
      tx.oncomplete = () => resolve(seeded);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Убрать точные копии категорий, оставшиеся от задвоенного посева (см.
// initLocalStore и duplicateCategoryIds). Копии помечаются tombstone со свежей
// меткой — удаление уезжает в таблицу при синхронизации. Возвращает число
// убранных записей.
async function removeDuplicateCategories(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CAT, 'readwrite');
    const s = tx.objectStore(STORE_CAT);
    let removed = 0;
    const all = s.getAll();
    all.onsuccess = () => {
      const drop = new Set(duplicateCategoryIds(all.result, DEFAULT_ICON));
      const stamp = nowStamp();
      for (const c of all.result) {
        if (drop.has(c.id)) { s.put({ ...c, deleted: true, updatedAt: stamp }); removed += 1; }
      }
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// --- Служебные данные синхронизации (_meta) ---------------------------------
export async function getMeta(key) {
  const db = await openDb();
  const rec = await reqToPromise(store(db, STORE_META, 'readonly').get(key));
  db.close();
  return rec ? rec.value : null;
}

export async function setMeta(key, value) {
  const db = await openDb();
  await put(db, STORE_META, { key, value });
  db.close();
}

// --- Функции для sync-движка ------------------------------------------------
// Полный дамп всех сущностей ВКЛЮЧАЯ tombstones и updatedAt — сырьё для мерджа.
export async function rawDump() {
  const db = await openDb();
  const [txs, cats, wls, tgs, settings, tpls, bdg] = await Promise.all([
    getAll(db, STORE_TX), getAll(db, STORE_CAT), getAll(db, STORE_WALLET),
    getAll(db, STORE_TAG), getAll(db, STORE_SETTINGS), getAll(db, STORE_TEMPLATE),
    getAll(db, STORE_BUDGET),
  ]);
  db.close();
  // Нормализуем на чтении: sync сравнивает содержимое по contentSig, поэтому
  // старые записи (status/несигнальный amount) и новые должны совпадать по форме.
  return {
    transactions: txs.map(normalizeTx),
    categories: cats.map(normalizeArchivable),
    wallets: wls.map(normalizeWallet),
    tags: tgs.map(normalizeArchivable),
    settings,
    templates: tpls.map(normalizeTemplate),
    budgets: bdg.map(normalizeBudget),
  };
}

// Применить записи-победители мерджа в локальный стор (upsert, включая tombstones).
// Compare-and-set в одной транзакции: НЕ перезаписываем запись, если её локальная
// версия стала новее посчитанного победителя (правка во время синхронизации).
// get→put выполняются синхронно в onsuccess, поэтому транзакция атомарна
// относительно параллельных правок (IndexedDB сериализует readwrite-транзакции).
export async function applyRecords(entity, records) {
  if (!records?.length) return;
  const name = STORE_BY_ENTITY[entity];
  const keyOf = (r) => (name === STORE_TAG || name === STORE_WALLET ? r.name : name === STORE_SETTINGS ? r.key : r.id);
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const r of records) {
      const getReq = s.get(keyOf(r));
      getReq.onsuccess = () => {
        const cur = getReq.result;
        if (!cur || (r.updatedAt || 0) >= (cur.updatedAt || 0)) s.put(r);
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

// Сменить ключ записей (у категорий — привести локальный id к id из таблицы,
// см. sync.js). Каждый элемент: { from: старый id, fromTs: метка на момент
// дампа, rec: запись под новым id }. Compare-and-set, как в applyRecords: если
// запись под старым id поправили во время синхронизации — не трогаем, rekey
// случится на следующем проходе.
export async function rekeyRecords(entity, items) {
  if (!items?.length) return;
  const name = STORE_BY_ENTITY[entity];
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const { from, fromTs, rec } of items) {
      const getReq = s.get(from);
      getReq.onsuccess = () => {
        const cur = getReq.result;
        if (cur && (cur.updatedAt || 0) > fromTs) return;
        s.delete(from);
        s.put(rec);
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

// Полностью заменить локальные данные (принять таблицу как есть — «pristine adopt»).
export async function replaceAllData({ transactions, categories, wallets, tags, settings, templates, budgets }) {
  const db = await openDb();
  const byEntity = { transactions, categories, wallets, tags, settings, templates, budgets };
  for (const [entity, records] of Object.entries(byEntity)) {
    const name = STORE_BY_ENTITY[entity];
    const s = store(db, name, 'readwrite');
    await reqToPromise(s.clear());
    for (const r of records || []) await reqToPromise(s.put(r));
  }
  db.close();
}

// Жёстко удалить ключи из настроек (без tombstone). Нужно для одноразовой
// чистки устаревших служебных ключей — у настроек нет механизма удаления в синке.
export async function hardDeleteSettings(keys) {
  const db = await openDb();
  const s = store(db, STORE_SETTINGS, 'readwrite');
  for (const key of keys) await reqToPromise(s.delete(key));
  db.close();
}

// Стереть ВСЁ локальное хранилище (данные, настройки, служебные снапшоты
// синхронизации) и заново засеять дефолты — «начать с чистого листа».
export async function resetLocalStore() {
  const db = await openDb();
  for (const name of [...DATA_STORES, STORE_META]) {
    await reqToPromise(store(db, name, 'readwrite').clear());
  }
  db.close();
  await initLocalStore();
}

// Есть ли страховочный снимок локальных данных, сделанный перед adopt-синком.
export async function hasPreSyncBackup() {
  return Boolean(await getMeta('preSyncBackup'));
}

// Восстановить локальные данные из страховочного снимка (см. sync.js, adopt).
// Возвращает true, если снимок был и данные восстановлены.
export async function restorePreSyncBackup() {
  const backup = await getMeta('preSyncBackup');
  if (!backup?.data) return false;
  await replaceAllData(backup.data);
  await setMeta('preSyncBackup', null); // снимок использован — больше не предлагаем откат
  return true;
}

// Число «живых» операций — признак того, что на устройстве есть реальные данные.
export async function countActiveTransactions() {
  const db = await openDb();
  const rows = await getAll(db, STORE_TX);
  db.close();
  return rows.filter(isLive).length;
}

export function createLocalBackend() {
  return {
    kind: 'local',

    resetAll: resetLocalStore,

    // Дозаполнить дефолты и проставить метки старым записям (миграция v2 → v3).
    ensureSchema: async () => {
      const db = await openDb();
      // Данные новее приложения — ничего не трогаем и не читаем.
      const stored = await reqToPromise(store(db, STORE_META, 'readonly').get(DATA_VERSION_META));
      try {
        checkDataVersion(stored?.value, 'local');
      } catch (err) {
        db.close();
        throw err;
      }
      // Шаг 3 миграции v4: залить кошельки (без id) в пересозданный по имени
      // стор из _meta-стэша, оставленного prepareWalletKeyMigration. Идемпотентно.
      const rekey = await reqToPromise(store(db, STORE_META, 'readonly').get(WALLET_REKEY_META));
      if (rekey?.value?.length) {
        const s = store(db, STORE_WALLET, 'readwrite');
        for (const w of rekey.value) await reqToPromise(s.put({ ...w, updatedAt: w.updatedAt ?? nowStamp() }));
        await reqToPromise(store(db, STORE_META, 'readwrite').delete(WALLET_REKEY_META));
      }
      const wallets = await getAll(db, STORE_WALLET);
      if (wallets.length === 0) {
        await put(db, STORE_WALLET, {
          name: 'Основной',
          currency: DEFAULT_BASE_CURRENCY,
          archived: false,
          order: 0,
          kind: 'cash',
          updatedAt: nowStamp(),
        });
      }
      const settings = await getAll(db, STORE_SETTINGS);
      if (!settings.some((s) => s.key === 'baseCurrency')) {
        await put(db, STORE_SETTINGS, { key: 'baseCurrency', value: DEFAULT_BASE_CURRENCY, updatedAt: nowStamp() });
      }
      // Бэкфилл updatedAt: существовавшие до синхронизации данные считаем
      // актуальными, чтобы они не проиграли пустой/старой таблице при первом мердже.
      // Заодно лечим метки из будущего (сбой формата/часов): такая метка вечно
      // выигрывает LWW и откатывает свежие правки — срезаем её до «сейчас».
      //
      // Там же — колонки листа, которые прошлая версия приложения не знала и
      // хранила как есть (extra, см. api/store.js): если эта версия их уже знает,
      // разбираем в поля сразу при запуске, не дожидаясь синхронизации. Метка не
      // меняется — содержимое то же, что в таблице.
      const stamp = nowStamp();
      for (const [entity, name] of Object.entries(STORE_BY_ENTITY)) {
        const rows = await getAll(db, name);
        const s = store(db, name, 'readwrite');
        for (const r of rows) {
          let next = hydrateExtra(entity, r);
          if (next.updatedAt == null || next.updatedAt > stamp) next = { ...next, updatedAt: stamp };
          if (next !== r) await reqToPromise(s.put(next));
        }
      }
      // Данные до свободного знака расхода/дохода (версия < 2): расход мог
      // храниться положительным — до сих пор знак чинило чтение, теперь
      // положительный расход — это возврат. Приводим знак по типу разово (версия
      // ниже поднимется) и сохраняем. updatedAt не трогаем: по содержимому запись
      // совпадает с тем, что видела синхронизация (через прежнюю нормализацию).
      if ((Number(stored?.value) || 0) < FREE_SIGN_DATA_VERSION) {
        const txs = await getAll(db, STORE_TX);
        const s = store(db, STORE_TX, 'readwrite');
        for (const r of txs) {
          const next = normalizeLegacyTx(r);
          if (next.amount !== r.amount || next.type !== r.type) await reqToPromise(s.put(next));
        }
      }
      // Чистка задвоенных дефолтных категорий (баг двойного посева).
      await removeDuplicateCategories(db);
      // Данные приведены к нашей версии — отмечаем её.
      if ((Number(stored?.value) || 0) < DATA_VERSION) {
        await put(db, STORE_META, { key: DATA_VERSION_META, value: DATA_VERSION });
      }
      db.close();
    },

    // Всё сразу для UI: tombstones отфильтрованы.
    fetchAll: async () => {
      const db = await openDb();
      const [txs, cats, wls, tgs, settings, tpls, bdg] = await Promise.all([
        getAll(db, STORE_TX), getAll(db, STORE_CAT), getAll(db, STORE_WALLET),
        getAll(db, STORE_TAG), getAll(db, STORE_SETTINGS), getAll(db, STORE_TEMPLATE),
        getAll(db, STORE_BUDGET),
      ]);
      db.close();
      return {
        transactions: txs.filter(isLive)
          .map((r) => normalizeTx({ ...r, tags: Array.isArray(r.tags) ? r.tags : [] }))
          .sort((a, b) => (a.date < b.date ? -1 : 1)),
        categories: cats.filter(isLive)
          .map((c) => normalizeArchivable({ ...c, icon: c.icon || DEFAULT_ICON }))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        wallets: wls.filter(isLive)
          .map(normalizeWallet)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        tags: tgs.filter(isLive).map((r) => ({ name: r.name, archived: r.archived ?? (r.status === 'archived') })),
        settings: Object.fromEntries(settings.filter(isLive).map((r) => [r.key, r.value])),
        templates: sortTemplates(tpls.map(normalizeTemplate)),
        budgets: sortTemplates(bdg.map(normalizeBudget)),
      };
    },

    fetchTransactions: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_TX);
      db.close();
      return rows.filter(isLive)
        .map((r) => normalizeTx({ ...r, tags: Array.isArray(r.tags) ? r.tags : [] }))
        .sort((a, b) => (a.date < b.date ? -1 : 1));
    },

    fetchCategories: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_CAT);
      db.close();
      return rows.filter(isLive)
        .map((c) => normalizeArchivable({ ...c, icon: c.icon || DEFAULT_ICON }))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    },

    fetchWallets: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_WALLET);
      db.close();
      return rows.filter(isLive)
        .map(normalizeWallet)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    },

    fetchTags: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_TAG);
      db.close();
      return rows.filter(isLive).map((r) => ({ name: r.name, archived: r.archived ?? (r.status === 'archived') }));
    },

    fetchSettings: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_SETTINGS);
      db.close();
      return Object.fromEntries(rows.filter(isLive).map((r) => [r.key, r.value]));
    },

    addTransaction: async (t) => {
      const db = await openDb();
      await putStamped(db, STORE_TX, { ...t, tags: t.tags || [], deleted: false });
      db.close();
    },

    addTransactions: async (txs) => {
      const db = await openDb();
      for (const t of txs) await putStamped(db, STORE_TX, { ...t, tags: t.tags || [], deleted: false });
      db.close();
    },

    updateTransaction: async (t) => {
      const db = await openDb();
      // Форма редактирования собирает операцию из своих полей — неизвестные
      // этой версии колонки листа (extra, см. api/store.js) берём из стора.
      const cur = await reqToPromise(store(db, STORE_TX).get(t.id));
      const h = cur && hydrateExtra('transactions', cur);
      const keep = h?.extra && !t.extra ? { extra: h.extra, extraFrom: h.extraFrom } : {};
      await putStamped(db, STORE_TX, { ...t, ...keep, tags: t.tags || [], deleted: false });
      db.close();
    },

    // Удаление = tombstone (запись остаётся с deleted:true и свежей меткой).
    deleteTransaction: async (txId) => {
      const db = await openDb();
      const s = store(db, STORE_TX, 'readwrite');
      const t = await reqToPromise(s.get(txId));
      if (t) await reqToPromise(s.put({ ...t, deleted: true, updatedAt: nowStamp() }));
      db.close();
    },

    addCategory: async ({ name, kind, icon, color }) => {
      const db = await openDb();
      const existing = (await getAll(db, STORE_CAT)).filter(isLive);
      await putStamped(db, STORE_CAT, {
        id: newId(), name, kind, icon: icon || DEFAULT_ICON, color: color || '', archived: false,
        order: existing.length, deleted: false,
      });
      db.close();
    },

    setCategoryArchived: async (id, archived) => {
      const db = await openDb();
      const s = store(db, STORE_CAT, 'readwrite');
      const cat = await reqToPromise(s.get(id));
      if (cat) { delete cat.status; cat.archived = archived; cat.updatedAt = nowStamp(); await reqToPromise(s.put(cat)); }
      db.close();
    },

    updateCategory: async (id, { name, kind, icon, color }) => {
      const db = await openDb();
      const s = store(db, STORE_CAT, 'readwrite');
      const cat = await reqToPromise(s.get(id));
      if (cat) {
        Object.assign(cat, { name, kind, icon: icon || DEFAULT_ICON, updatedAt: nowStamp() });
        if (color) cat.color = color;
        await reqToPromise(s.put(cat));
      }
      db.close();
    },

    // Точечно поправить поля категорий: [{ id, ...поля }] (бэкфилл цвета, замена иконок).
    patchCategories: async (list) => {
      const db = await openDb();
      const s = store(db, STORE_CAT, 'readwrite');
      for (const { id, ...patch } of list) {
        const cat = await reqToPromise(s.get(id));
        if (cat) await reqToPromise(s.put({ ...cat, ...patch, updatedAt: nowStamp() }));
      }
      db.close();
    },

    renameCategory: async (oldName, newName) => {
      const db = await openDb();
      const s = store(db, STORE_TX, 'readwrite');
      const all = await reqToPromise(s.getAll());
      for (const t of all) {
        if (t.category === oldName) {
          t.category = newName; t.updatedAt = nowStamp();
          await reqToPromise(s.put(t));
        }
      }
      await renameInTemplateStore(db, 'category', oldName, newName);
      await renameInBudgetStore(db, 'categories', oldName, newName);
      db.close();
    },

    addWallet: async ({ name, currency, kind }) => {
      const db = await openDb();
      const existing = (await getAll(db, STORE_WALLET)).filter(isLive);
      await putStamped(db, STORE_WALLET, {
        name, currency, archived: false, order: existing.length,
        kind: kind || 'cash', deleted: false,
      });
      db.close();
    },

    // Правка полей кошелька (кроме имени) — по имени-ключу.
    updateWallet: async (name, { currency, kind }) => {
      const db = await openDb();
      const s = store(db, STORE_WALLET, 'readwrite');
      const w = await reqToPromise(s.get(name));
      if (w) {
        Object.assign(w, { currency, kind: kind || 'cash', updatedAt: nowStamp() });
        await reqToPromise(s.put(w));
      }
      db.close();
    },

    // Переименование = tombstone старого имени + запись под новым + каскад в
    // операции (t.wallet), по образцу renameTag. Имя — идентификатор кошелька.
    renameWallet: async (oldName, newName) => {
      const db = await openDb();
      const s = store(db, STORE_WALLET, 'readwrite');
      const old = await reqToPromise(s.get(oldName));
      if (old) {
        await reqToPromise(s.put({ ...old, name: oldName, deleted: true, updatedAt: nowStamp() }));
        const { deleted, ...rest } = old;
        await reqToPromise(s.put({ ...rest, name: newName, deleted: false, updatedAt: nowStamp() }));
      }
      const txs = store(db, STORE_TX, 'readwrite');
      const all = await reqToPromise(txs.getAll());
      for (const t of all) {
        if (t.wallet === oldName) {
          t.wallet = newName; t.updatedAt = nowStamp();
          await reqToPromise(txs.put(t));
        }
      }
      await renameInTemplateStore(db, 'wallet', oldName, newName);
      db.close();
    },

    setWalletArchived: async (name, archived) => {
      const db = await openDb();
      const s = store(db, STORE_WALLET, 'readwrite');
      const w = await reqToPromise(s.get(name));
      if (w) { delete w.status; w.archived = archived; w.updatedAt = nowStamp(); await reqToPromise(s.put(w)); }
      db.close();
    },

    addTag: async (name) => {
      const db = await openDb();
      await putStamped(db, STORE_TAG, { name, archived: false, deleted: false });
      db.close();
    },

    // «Удаление» тега = архивирование (archived), тег остаётся и восстановим.
    // deleted (tombstone) для тегов ставит только rename — чтобы старое имя не
    // воскресало при синхронизации.
    setTagArchived: async (name, archived) => {
      const db = await openDb();
      const s = store(db, STORE_TAG, 'readwrite');
      const tag = await reqToPromise(s.get(name));
      if (tag) { delete tag.status; tag.archived = archived; tag.updatedAt = nowStamp(); await reqToPromise(s.put(tag)); }
      db.close();
    },

    renameTag: async (oldName, newName) => {
      const db = await openDb();
      const tagStore = store(db, STORE_TAG, 'readwrite');
      const old = await reqToPromise(tagStore.get(oldName));
      const archived = old?.archived ?? (old?.status === 'archived');
      await reqToPromise(tagStore.put({ name: oldName, archived, deleted: true, updatedAt: nowStamp() }));
      await reqToPromise(tagStore.put({ name: newName, archived, deleted: false, updatedAt: nowStamp() }));
      const s = store(db, STORE_TX, 'readwrite');
      const all = await reqToPromise(s.getAll());
      for (const t of all) {
        if ((t.tags || []).includes(oldName)) {
          t.tags = [...new Set(t.tags.map((x) => (x === oldName ? newName : x)))];
          t.updatedAt = nowStamp();
          await reqToPromise(s.put(t));
        }
      }
      await renameInTemplateStore(db, 'tags', oldName, newName);
      await renameInBudgetStore(db, 'tags', oldName, newName);
      db.close();
    },

    setSetting: async (key, value) => {
      const db = await openDb();
      await putStamped(db, STORE_SETTINGS, { key, value, deleted: false });
      db.close();
    },

    // --- Шаблоны операций (см. utils/templates.js) ---
    fetchTemplates: async () => {
      const db = await openDb();
      const rows = await getAll(db, STORE_TEMPLATE);
      db.close();
      return sortTemplates(rows.map(normalizeTemplate));
    },

    // Создать или перезаписать шаблон (upsert по id). Неизвестные этой версии
    // колонки листа (extra) берём из стора — форма шаблона их не знает.
    saveTemplate: async (t) => {
      const db = await openDb();
      const cur = await reqToPromise(store(db, STORE_TEMPLATE).get(t.id));
      const h = cur && hydrateExtra('templates', cur);
      const keep = h?.extra && !t.extra ? { extra: h.extra, extraFrom: h.extraFrom } : {};
      await putStamped(db, STORE_TEMPLATE, { ...normalizeTemplate(t), ...keep, deleted: false });
      db.close();
    },

    // Удаление = tombstone, как у операций: иначе шаблон воскрес бы при синхронизации.
    deleteTemplate: async (id) => {
      const db = await openDb();
      const s = store(db, STORE_TEMPLATE, 'readwrite');
      const t = await reqToPromise(s.get(id));
      if (t) await reqToPromise(s.put({ ...t, deleted: true, updatedAt: nowStamp() }));
      db.close();
    },

    // --- Бюджеты (см. utils/budgets.js): upsert по id, удаление — tombstone ---
    saveBudget: async (b) => {
      const db = await openDb();
      const cur = await reqToPromise(store(db, STORE_BUDGET).get(b.id));
      const h = cur && hydrateExtra('budgets', cur);
      const keep = h?.extra && !b.extra ? { extra: h.extra, extraFrom: h.extraFrom } : {};
      await putStamped(db, STORE_BUDGET, { ...normalizeBudget(b), ...keep, deleted: false });
      db.close();
    },

    deleteBudget: async (id) => {
      const db = await openDb();
      const s = store(db, STORE_BUDGET, 'readwrite');
      const b = await reqToPromise(s.get(id));
      if (b) await reqToPromise(s.put({ ...b, deleted: true, updatedAt: nowStamp() }));
      db.close();
    },
  };
}
