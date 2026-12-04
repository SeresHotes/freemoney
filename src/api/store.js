// Google Таблица как реплика локальных данных для синхронизации.
//
// Схема листов — ПОЛНЫЙ суперсет полей приложения (ничего не теряется при
// round-trip) плюс служебные колонки синхронизации `updatedAt` и `deleted`:
//   Transactions: id|datetime|type|amount|category|note|tags|wallet|currency|
//                 origAmount|origCurrency|groupId|rate|updatedAt|deleted|budget (A:P)
//     datetime — всегда «YYYY-MM-DD HH:MM:SS» (в приложении хранится как date + time)
//     type    — expense|income|transfer|adjust|interest
//     amount  — ЗНАКОВЫЙ: расход/перевод-из/списание < 0, доход/перевод-в > 0
//               (старые записи transfer_in/out и т.п. приводятся normalizeTx на чтении)
//   Categories: name|kind|archived|icon|id|order|updatedAt|deleted|color      (A:I)
//     color — цвет категории '#rrggbb' (пусто у старых строк — назначит приложение)
//   Wallets:    name|currency|archived|order|kind|updatedAt|deleted            (A:G)
//     кошелёк идентифицируется по имени (колонка A); поле id упразднено. Старые
//     таблицы со схемой id|name|... разово мигрируются в ensureSyncSchema.
//     archived — булев ('1'/''), занимает слот бывшего строкового status
//     (active/archived); чтение понимает оба варианта.
//     ставки процентов у кошелька нет: проценты — отдельная операция (rate в
//     Transactions). Старая колонка rate вырезана миграцией v3 → v4.
//   Tags:       name|archived|updatedAt|deleted                              (A:D)
//   Settings:   key|value|updatedAt                                           (A:C)
//   Templates:  id|name|type|wallet|currency|amount|category|tags|note|order|
//               updatedAt|deleted                                            (A:L)
//     шаблоны операций (см. utils/templates.js); пустая ячейка = поле не задано,
//     amount — ВЕЛИЧИНА (знак даёт type expense|income). deleted — tombstone.
//   Budgets:    id|name|month|amount|currency|categories|tags|rollover|carryFrom|
//               order|updatedAt|deleted                                       (A:L)
//     конверты бюджета по месяцам (см. utils/budgets.js); списки — по строке на
//     значение. Transactions.budget: пусто — автоматически, id конверта — выбран
//     руками, none — вне конвертов.
//
// updatedAt — метка последнего изменения для LWW-мерджа; в таблице хранится
// читаемым datetime «YYYY-MM-DD HH:MM:SS» (как время операций), внутри приложения —
// число мс. deleted — tombstone ('1'/'').
// Лист остаётся читаемым и правится руками: изменения, внесённые в таблицу
// напрямую, sync распознаёт по расхождению со снапшотом (см. api/sync.js).
//
// Версия схемы хранится в служебном листе `_Meta` (ключ schemaVersion) — в самой
// таблице, а не в localStorage, поэтому любое устройство видит реальную версию и
// доводит недостающие миграции (см. SCHEMA_VERSION / MIGRATIONS ниже). Лист
// `_Meta` не входит в синхронизируемые сущности и sync его не трогает.

import {
  createSpreadsheet,
  getValues,
  getValuesBatch,
  updateValues,
  batchUpdateValues,
  clearValues,
  getSpreadsheetMeta,
  addSheet,
  listAppSpreadsheets,
} from './sheets';
import { SPREADSHEET_TITLE, DEFAULT_BASE_CURRENCY } from '../config';
import { DEFAULT_ICON } from './defaults';
import { toDatetime } from '../utils/format';
import { DATA_VERSION, checkDataVersion } from './dataVersion';
import { normalizeTx } from '../utils/model';
import { normalizeTemplate } from '../utils/templates';
import { normalizeBudget, encodeList, decodeList, decodeLimits } from '../utils/budgets';

export const SHEET_TX = 'Transactions';
export const SHEET_CAT = 'Categories';
export const SHEET_WALLET = 'Wallets';
export const SHEET_TAG = 'Tags';
export const SHEET_SETTINGS = 'Settings';
export const SHEET_TEMPLATE = 'Templates';
export const SHEET_BUDGET = 'Budgets';
export const SHEET_META = '_Meta'; // служебный: версия схемы, не синхронизируется

const TX_HEADER = [
  'id', 'datetime', 'type', 'amount', 'category', 'note', 'tags',
  'wallet', 'currency', 'origAmount', 'origCurrency', 'groupId', 'rate',
  'updatedAt', 'deleted', 'budget',
];
// ЗАМОРОЖЕННЫЙ снапшот шапки операций v1–v6 (до колонки budget) — для миграций A1:O1.
const TX_HEADER_V6 = TX_HEADER.slice(0, 15);
// ВАЖНО: новые колонки (id/order/updatedAt/deleted) добавлены В КОНЕЦ, а старые
// name|kind|status|icon остаются на местах A–D. Иначе у существующих таблиц
// (старая схема name|kind|status|icon) данные читались бы со сдвигом.
const CAT_HEADER = ['name', 'kind', 'archived', 'icon', 'id', 'order', 'updatedAt', 'deleted', 'color'];
// ЗАМОРОЖЕННЫЙ снапшот шапки категорий v1–v4 (до колонки color) — для миграций,
// которые пишут шапку A1:H1: актуальная CAT_HEADER туда уже не влезает.
const CAT_HEADER_V4 = CAT_HEADER.slice(0, 8);
const WALLET_HEADER = ['name', 'currency', 'archived', 'order', 'kind', 'updatedAt', 'deleted'];
// ЗАМОРОЖЕННЫЙ снапшот шапки кошельков версий v2–v3 (с колонкой rate). Нужен
// миграциям v1 → v2 и v2 → v3: на тех версиях данные ещё в раскладке с rate, а
// вырезает её только v3 → v4. Нельзя ссылаться на актуальный WALLET_HEADER.
const WALLET_HEADER_V3 = ['name', 'currency', 'archived', 'order', 'kind', 'rate', 'updatedAt', 'deleted'];
const TAG_HEADER = ['name', 'archived', 'updatedAt', 'deleted'];
const SETTINGS_HEADER = ['key', 'value', 'updatedAt'];
const TEMPLATE_HEADER = [
  'id', 'name', 'type', 'wallet', 'currency', 'amount', 'category', 'tags', 'note',
  'order', 'updatedAt', 'deleted',
];
const BUDGET_HEADER = [
  'id', 'name', 'month', 'amount', 'currency', 'categories', 'tags', 'rollover', 'carryFrom', 'order', 'updatedAt', 'deleted',
];
const META_HEADER = ['key', 'value'];
const SCHEMA_VERSION_KEY = 'schemaVersion';
const DATA_VERSION_KEY = 'dataVersion'; // см. api/dataVersion.js

// Миграции схемы Google-таблицы, по порядку. Индекс+1 = целевая версия: элемент i
// приводит таблицу с версии i к версии i+1. Каждая миграция ДОЛЖНА быть
// идемпотентной (её могут прогнать повторно на частично мигрированной таблице).
// Добавление новой версии = дописать функцию в конец массива — SCHEMA_VERSION
// пересчитается сам, а старые таблицы догонят недостающие шаги при синхронизации.
const MIGRATIONS = [
  // v0 → v1: привести шапки всех листов к текущему суперсету колонок. Колонки
  // только дописывались в конец (данные позиционные), поэтому перезапись
  // заголовков безопасна и для таблиц старой схемы. Раньше это делалось разово по
  // localStorage-флагу (freemoney:hdrN) — теперь версия живёт в самой таблице.
  async (id) => {
    // Шапка кошельков здесь — ЗАМОРОЖЕННЫЙ снапшот схемы v1 (с колонкой id):
    // на этой версии данные кошельков ещё в раскладке id|name|..., а перевод на
    // имя делает следующая миграция (v1 → v2). Нельзя ссылаться на актуальный
    // WALLET_HEADER — он уже без id.
    await batchUpdateValues(id, [
      { range: `${SHEET_TX}!A1:O1`, values: [TX_HEADER_V6] },
      { range: `${SHEET_CAT}!A1:H1`, values: [CAT_HEADER_V4] },
      { range: `${SHEET_WALLET}!A1:I1`, values: [['id', 'name', 'currency', 'status', 'order', 'kind', 'rate', 'updatedAt', 'deleted']] },
      { range: `${SHEET_TAG}!A1:D1`, values: [TAG_HEADER] },
      { range: `${SHEET_SETTINGS}!A1:C1`, values: [SETTINGS_HEADER] },
    ]);
  },
  // v1 → v2: кошелёк идентифицируется по имени. Убираем колонку id из листа
  // Wallets (id|name|... → name|...) и переводим ссылки операций (wallet: id → имя).
  // Порядок важен: соответствие id→имя живёт только в колонке id листа Wallets,
  // поэтому операции переписываем ДО её удаления. Идемпотентно: если шапка уже без
  // id (A = 'name') — шаг пропускается.
  async (id) => {
    const [walletSheet, txSheet] = await getValuesBatch(id, [
      `${SHEET_WALLET}!A1:I`,
      `${SHEET_TX}!A1:O`,
    ]);
    if (walletSheet[0]?.[0] !== 'id') return; // уже мигрирован
    const idToName = {};
    for (const r of walletSheet.slice(1)) if (r[0] && r[1]) idToName[r[0]] = r[1];

    // Операции: wallet (индекс 7) id→имя + бамп updatedAt (индекс 13), чтобы
    // починка доехала до устройств через LWW-мердж синхронизации.
    const stamp = encStamp(Date.now());
    let txChanged = false;
    const migratedTx = txSheet.slice(1).map((r) => {
      const row = TX_HEADER_V6.map((_, c) => r[c] ?? '');
      const name = idToName[r[7]];
      if (name && name !== r[7]) { row[7] = name; row[13] = stamp; txChanged = true; }
      return row;
    });
    if (txChanged) await updateValues(id, `${SHEET_TX}!A2`, migratedTx);

    // Кошельки: новый ряд — та же строка без первого столбца (id).
    const migratedW = walletSheet.slice(1).filter((r) => r[1]).map((r) => r.slice(1, 9));
    await clearValues(id, `${SHEET_WALLET}!A1:I`);
    await updateValues(id, `${SHEET_WALLET}!A1`, [WALLET_HEADER_V3]);
    if (migratedW.length) await updateValues(id, `${SHEET_WALLET}!A2`, migratedW);
  },
  // v2 → v3: рефреш заголовков под актуальную схему (status → archived,
  // transferId → groupId). Только строка заголовков — данные позиционные, не
  // трогаются; сами значения (слитый тип, знаковый amount, булев archived)
  // переписываются разовым full-rewrite в syncNow (см. флаг fmtmig3).
  async (id) => {
    await batchUpdateValues(id, [
      { range: `${SHEET_TX}!A1:O1`, values: [TX_HEADER_V6] },
      { range: `${SHEET_CAT}!A1:H1`, values: [CAT_HEADER_V4] },
      { range: `${SHEET_WALLET}!A1:H1`, values: [WALLET_HEADER_V3] },
      { range: `${SHEET_TAG}!A1:D1`, values: [TAG_HEADER] },
      { range: `${SHEET_SETTINGS}!A1:C1`, values: [SETTINGS_HEADER] },
    ]);
  },
  // v3 → v4: у кошельков упразднена ставка процентов — проценты живут в самой
  // операции (Transactions.rate). Вырезаем колонку F (rate) листа Wallets, данные
  // правее сдвигаем влево. Идемпотентно: если в шапке F уже не 'rate' — пропуск.
  async (id) => {
    const rows = await getValues(id, `${SHEET_WALLET}!A1:H`);
    if (rows[0]?.[5] !== 'rate') return; // уже мигрирован
    const migrated = rows.slice(1).filter((r) => r[0]).map((r) => {
      const full = WALLET_HEADER_V3.map((_, c) => r[c] ?? '');
      return full.filter((_, c) => c !== 5);
    });
    await clearValues(id, `${SHEET_WALLET}!A1:H`);
    await updateValues(id, `${SHEET_WALLET}!A1`, [WALLET_HEADER, ...migrated]);
  },
  // v4 → v5: у категорий появился цвет — колонка I (color) в конце листа.
  // Только шапка: у старых строк ячейка пуста, цвет назначит приложение и
  // допишет следующей синхронизацией. Идемпотентно.
  async (id) => {
    await updateValues(id, `${SHEET_CAT}!A1:I1`, [CAT_HEADER]);
  },
  // v5 → v6: шаблоны операций — новый лист Templates. Сам лист заводит
  // ensureSyncSchema (как и прочие недостающие листы), здесь — только шапка.
  // Идемпотентно. Старые версии приложения лист не знают и не трогают.
  async (id) => {
    await updateValues(id, `${SHEET_TEMPLATE}!A1:L1`, [TEMPLATE_HEADER]);
  },
  // v6 → v7: бюджеты — новый лист Budgets (заводит ensureSyncSchema) и колонка P
  // (budget) у операций. Только шапки. Идемпотентно.
  async (id) => {
    await batchUpdateValues(id, [
      { range: `${SHEET_TX}!A1:P1`, values: [TX_HEADER] },
      { range: `${SHEET_BUDGET}!A1:L1`, values: [BUDGET_HEADER] },
    ]);
  },
  // v7 → v8: конверты стали помесячными. Таблицы, где успел побывать dev-канал на v7,
  // хранят прежнюю раскладку (limits в D, rolloverFrom в G) — переписываем строки.
  // Идемпотентно: новая шапка — пропуск.
  async (id) => {
    const rows = await getValues(id, `${SHEET_BUDGET}!A1:J`);
    if (rows[0]?.[3] !== 'limits') return;
    const migrated = rows.slice(1).filter((r) => r[0]).map((r, i) => budgetToRow(normalizeBudget({
      id: r[0], name: r[1], currency: r[2], limits: decodeLimits(r[3]), categories: decodeList(r[4]),
      tags: decodeList(r[5]), rolloverFrom: r[6], order: r[7] || i, updatedAt: decStamp(r[8]), deleted: decBool(r[9]),
    })));
    await clearValues(id, `${SHEET_BUDGET}!A1:J`);
    await updateValues(id, `${SHEET_BUDGET}!A1`, [BUDGET_HEADER, ...migrated]);
  },
];
// Текущая версия схемы = число миграций. Пре-версионные таблицы (без листа _Meta)
// считаются версией 0 и догоняются до этой отметки.
export const SCHEMA_VERSION = MIGRATIONS.length;

// --- Кодирование ячеек ------------------------------------------------------

const encBool = (v) => (v ? '1' : '');
const decBool = (v) => v === '1' || v === 'TRUE' || v === 'true' || v === true;
const decNum = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? 0 : Number(v));

// updatedAt пишем тем же читаемым datetime-форматом, что и время операций:
// «YYYY-MM-DD HH:MM:SS» (локальное время) — чтобы вся таблица читалась единообразно.
// Внутри приложения updatedAt остаётся числом мс (Date.now()) для LWW-мерджа; в
// ячейку кладём посекундную метку (миллисекунды отбрасываем), декод восстанавливает
// мс парсингом — точности до секунды для «последняя правка побеждает» достаточно.
// Метка из будущего (сбой формата ячейки, автозаполнение даты в листе или сбитые
// часы) ломает LWW-мердж: такая метка навсегда «побеждает» и откатывает любую
// свежую правку. Поэтому будущее срезаем до «сейчас» и на записи, и на чтении —
// корродированные значения не персистятся и не доминируют (см. CLAUDE.md).
const encStamp = (ms) => {
  const n = Number(ms) || 0;
  if (n <= 0) return '';
  const capped = Math.min(n, Date.now());
  const d = new Date(capped);
  const p = (x) => String(x).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return `${date} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const decStamp = (v) => {
  if (v == null || v === '') return 0;
  const s = String(v).trim();
  const now = Date.now();
  if (/^\d+$/.test(s)) return Math.min(Number(s), now); // legacy: «сырые» миллисекунды
  // «YYYY-MM-DD HH:MM:SS» -> локальное время; ISO с суффиксом Z разберётся как UTC.
  const t = Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
  return Number.isNaN(t) ? 0 : Math.min(t, now);
};

function parseTags(cell) {
  if (!cell) return [];
  return [...new Set(String(cell).split(',').map((t) => t.trim()).filter(Boolean))];
}
function serializeTags(tags) {
  if (!Array.isArray(tags)) return '';
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))].join(', ');
}

// --- Строка ↔ каноническая запись (по одной паре на сущность) ----------------

function txToRow(t) {
  const datetime = toDatetime(t.date, t.time);
  return [
    t.id, datetime, t.type, t.amount, t.category || '', t.note || '', serializeTags(t.tags),
    t.wallet || '', t.currency || '', t.origAmount ?? '', t.origCurrency || '', t.groupId || '',
    t.rate ?? '', encStamp(t.updatedAt), encBool(t.deleted), t.budget || '',
  ];
}
function rowToTx(r) {
  const dt = r[1] || '';
  const date = dt.slice(0, 10);
  const time = dt.length > 10 ? dt.slice(11) : '00:00';
  const rateCell = r[12];
  const rate = rateCell != null && rateCell !== '' && !Number.isNaN(Number(rateCell)) ? Number(rateCell) : null;
  // normalizeTx приводит старые transfer_in/out|adjust_in/out|interest_in/out и
  // положительный amount к слитому типу со знаковым amount (идемпотентно).
  return normalizeTx({
    id: r[0],
    date,
    time,
    type: r[2] || 'expense',
    amount: Number(r[3]) || 0,
    category: r[4] || '',
    note: r[5] || '',
    tags: parseTags(r[6]),
    wallet: r[7] || '',
    currency: r[8] || '',
    origAmount: r[9] ? Number(r[9]) : null,
    origCurrency: r[10] || '',
    groupId: r[11] || '',
    rate,
    updatedAt: decStamp(r[13]),
    deleted: decBool(r[14]),
    budget: r[15] || '',
  });
}

function catToRow(c) {
  return [
    c.name, c.kind || 'both', encBool(c.archived), c.icon || DEFAULT_ICON,
    c.id || '', c.order ?? 0, encStamp(c.updatedAt), encBool(c.deleted), c.color || '',
  ];
}
function rowToCat(r, index) {
  return {
    name: r[0] || '',
    kind: r[1] || 'both',
    // Слот бывшего status: понимаем и старую строку 'archived', и новый булев '1'.
    archived: r[2] === 'archived' || decBool(r[2]),
    icon: r[3] || DEFAULT_ICON,
    id: r[4] || '',
    order: r[5] === '' || r[5] == null ? index : decNum(r[5]),
    updatedAt: decStamp(r[6]),
    deleted: decBool(r[7]),
    color: r[8] || '',
  };
}

function walletToRow(w) {
  return [
    w.name || '', w.currency || DEFAULT_BASE_CURRENCY, encBool(w.archived), w.order ?? 0,
    w.kind || 'cash', encStamp(w.updatedAt), encBool(w.deleted),
  ];
}
function rowToWallet(r, index) {
  return {
    name: r[0] || '',
    currency: r[1] || DEFAULT_BASE_CURRENCY,
    // Слот бывшего status: понимаем и старую строку 'archived', и новый булев '1'.
    archived: r[2] === 'archived' || decBool(r[2]),
    order: r[3] === '' || r[3] == null ? index : decNum(r[3]),
    kind: r[4] || 'cash',
    updatedAt: decStamp(r[5]),
    deleted: decBool(r[6]),
  };
}

function tagToRow(t) {
  return [t.name, encBool(t.archived), encStamp(t.updatedAt), encBool(t.deleted)];
}
function rowToTag(r) {
  return { name: r[0] || '', archived: r[1] === 'archived' || decBool(r[1]), updatedAt: decStamp(r[2]), deleted: decBool(r[3]) };
}

function templateToRow(t) {
  return [
    t.id, t.name || '', t.type || 'expense', t.wallet || '', t.currency || '',
    t.amount ? Math.abs(t.amount) : '', t.category || '', serializeTags(t.tags), t.note || '',
    t.order ?? 0, encStamp(t.updatedAt), encBool(t.deleted),
  ];
}
function rowToTemplate(r, index) {
  return normalizeTemplate({
    id: r[0] || '',
    name: r[1] || '',
    type: r[2] || 'expense',
    wallet: r[3] || '',
    currency: r[4] || '',
    amount: r[5] === '' || r[5] == null ? null : Number(r[5]),
    category: r[6] || '',
    tags: parseTags(r[7]),
    note: r[8] || '',
    order: r[9] === '' || r[9] == null ? index : decNum(r[9]),
    updatedAt: decStamp(r[10]),
    deleted: decBool(r[11]),
  });
}

function budgetToRow(b) {
  return [
    b.id, b.name || '', b.month || '', b.amount ?? 0, b.currency || '', encodeList(b.categories), encodeList(b.tags),
    encBool(b.rollover), b.carryFrom || '', b.order ?? 0, encStamp(b.updatedAt), encBool(b.deleted),
  ];
}
function rowToBudget(r, index) {
  return normalizeBudget({
    id: r[0] || '',
    name: r[1] || '',
    month: r[2] || '',
    amount: decNum(r[3]),
    currency: r[4] || '',
    categories: decodeList(r[5]),
    tags: decodeList(r[6]),
    rollover: decBool(r[7]),
    carryFrom: r[8] || '',
    order: r[9] === '' || r[9] == null ? index : decNum(r[9]),
    updatedAt: decStamp(r[10]),
    deleted: decBool(r[11]),
  });
}

function settingToRow(s) {
  return [s.key, s.value ?? '', encStamp(s.updatedAt)];
}
function rowToSetting(r) {
  return { key: r[0] || '', value: r[1] ?? '', updatedAt: decStamp(r[2]), deleted: false };
}

// Листы и мапперы по сущностям; width — число известных этой версии колонок.
const ENTITY = {
  transactions: { sheet: SHEET_TX, width: TX_HEADER.length, toRow: txToRow, fromRow: rowToTx },
  categories: { sheet: SHEET_CAT, width: CAT_HEADER.length, toRow: catToRow, fromRow: rowToCat },
  wallets: { sheet: SHEET_WALLET, width: WALLET_HEADER.length, toRow: walletToRow, fromRow: rowToWallet },
  tags: { sheet: SHEET_TAG, width: TAG_HEADER.length, toRow: tagToRow, fromRow: rowToTag },
  settings: { sheet: SHEET_SETTINGS, width: SETTINGS_HEADER.length, toRow: settingToRow, fromRow: rowToSetting },
  templates: { sheet: SHEET_TEMPLATE, width: TEMPLATE_HEADER.length, toRow: templateToRow, fromRow: rowToTemplate },
  budgets: { sheet: SHEET_BUDGET, width: BUDGET_HEADER.length, toRow: budgetToRow, fromRow: rowToBudget },
};

// --- Неизвестные колонки (таблица на более новой схеме) ----------------------
//
// Таблицу могла уже обновить более новая версия приложения (другое устройство,
// dev-канал), дописав колонки справа. Эта версия их не понимает, но обязана
// сохранить: ячейки за пределами известных колонок едут вместе с записью как
// `extra` (массив ячеек) + `extraFrom` (номер колонки, с которой они начинаются),
// живут в локальном сторе и записываются обратно в те же колонки. Когда
// приложение обновится и узнает эти колонки, hydrateExtra разберёт сохранённые
// ячейки в поля записи — данные «доедут» без повторного скачивания.
// Схема меняется только дописыванием колонок в конец — на этом держится
// позиционное соответствие.

const colLetter = (n) => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

const hasExtra = (rec) => Array.isArray(rec?.extra) && rec.extra.length > 0;

function withoutExtra(rec) {
  const { extra: _e, extraFrom: _f, ...rest } = rec;
  return rest;
}

// Разобрать сохранённые неизвестные ячейки в поля, которые эта версия уже знает
// (запись пришла от старой версии приложения). Остаток — снова в extra.
export function hydrateExtra(entity, rec) {
  const meta = ENTITY[entity];
  if (!meta || !hasExtra(rec)) return rec;
  const from = Number.isInteger(rec.extraFrom) ? rec.extraFrom : meta.width;
  if (from >= meta.width) return rec;
  const row = meta.toRow(rec);
  rec.extra.forEach((v, i) => { if (from + i < meta.width) row[from + i] = v; });
  const parsed = meta.fromRow(row, rec.order ?? 0);
  const rest = rec.extra.slice(meta.width - from);
  const out = { ...withoutExtra(rec), ...parsed, updatedAt: rec.updatedAt, deleted: rec.deleted };
  // id категории не в первой колонке и может быть пуст в row — не теряем локальный.
  if (entity === 'categories' && !out.id) out.id = rec.id;
  return rest.some((v) => v !== '' && v != null) ? { ...out, extra: rest, extraFrom: meta.width } : out;
}

// Строка листа → запись + неизвестные хвостовые ячейки.
function fromSheetRow(entity, r, index) {
  const meta = ENTITY[entity];
  const rec = meta.fromRow(r, index);
  const tail = r.slice(meta.width);
  return tail.some((v) => v !== '' && v != null) ? { ...rec, extra: tail, extraFrom: meta.width } : rec;
}

// Запись → строка листа, с неизвестными ячейками на их прежних местах.
function toSheetRow(entity, rec) {
  const meta = ENTITY[entity];
  const h = hydrateExtra(entity, rec);
  const row = meta.toRow(h);
  if (!hasExtra(h)) return row;
  while (row.length < h.extraFrom) row.push('');
  return [...row, ...h.extra];
}

// Ширина листа по последнему чтению — чтобы перезапись очищала и неизвестные
// колонки (иначе их значения остались бы на чужих строках).
const sheetWidth = {};

// --- Создание и схема -------------------------------------------------------

// Создаём таблицу ТОЛЬКО с заголовками: наполнение придёт из локального стора
// при первой синхронизации (источник правды — локальные данные). Пустая таблица
// исключает дубли базовых категорий/кошелька при первом push.
export async function initSpreadsheet(title = SPREADSHEET_TITLE) {
  const name = title.trim() || SPREADSHEET_TITLE;
  const spreadsheet = await createSpreadsheet(name, [
    { properties: { title: SHEET_TX } },
    { properties: { title: SHEET_CAT } },
    { properties: { title: SHEET_WALLET } },
    { properties: { title: SHEET_TAG } },
    { properties: { title: SHEET_SETTINGS } },
    { properties: { title: SHEET_TEMPLATE } },
    { properties: { title: SHEET_BUDGET } },
    { properties: { title: SHEET_META } },
  ]);
  const id = spreadsheet.spreadsheetId;
  await updateValues(id, `${SHEET_TX}!A1`, [TX_HEADER]);
  await updateValues(id, `${SHEET_CAT}!A1`, [CAT_HEADER]);
  await updateValues(id, `${SHEET_WALLET}!A1`, [WALLET_HEADER]);
  await updateValues(id, `${SHEET_TAG}!A1`, [TAG_HEADER]);
  await updateValues(id, `${SHEET_SETTINGS}!A1`, [SETTINGS_HEADER]);
  await updateValues(id, `${SHEET_TEMPLATE}!A1`, [TEMPLATE_HEADER]);
  await updateValues(id, `${SHEET_BUDGET}!A1`, [BUDGET_HEADER]);
  // Свежая таблица уже на актуальной схеме — сразу проставляем версию.
  await writeSchemaVersion(id, SCHEMA_VERSION);
  return id;
}

// Прочитать версии из листа _Meta: схемы листов и данных. Отсутствие листа или
// ключа = версия 0 (пре-версионная таблица); при отсутствующем листе запрос не делаем.
async function readMetaVersions(id, metaExists) {
  if (!metaExists) return { schema: 0, data: 0 };
  const rows = await getValues(id, `${SHEET_META}!A2:B`);
  const get = (key) => Number(rows.find((r) => r[0] === key)?.[1]) || 0;
  return { schema: get(SCHEMA_VERSION_KEY), data: get(DATA_VERSION_KEY) };
}

// Записать версии в лист _Meta: шапка, строка версии схемы и строка версии
// данных (позиции фиксированные — старые версии приложения переписывают только
// A1:B2 и строку данных не задевают).
async function writeSchemaVersion(id, version) {
  await updateValues(id, `${SHEET_META}!A1:B3`, [
    META_HEADER,
    [SCHEMA_VERSION_KEY, String(version)],
    [DATA_VERSION_KEY, String(DATA_VERSION)],
  ]);
}

// Довести таблицу до актуальной схемы: дозавести недостающие листы и прогнать
// недостающие миграции по версии из листа _Meta. Старые таблицы (версия 0)
// проходят все шаги по порядку; версия фиксируется после каждого, поэтому
// прерванная синхронизация продолжится с места остановки.
export async function ensureSyncSchema(id) {
  const meta = await getSpreadsheetMeta(id);
  const titles = new Set((meta.sheets || []).map((s) => s.properties.title));

  const metaExists = titles.has(SHEET_META);
  const versions = await readMetaVersions(id, metaExists);
  // Таблица новее приложения (её обновила более новая версия) — не трогаем и
  // не читаем: данные нельзя загружать раньше приложения, которое их понимает.
  checkDataVersion(versions.data, 'sheet');
  checkDataVersion(versions.schema, 'sheet', SCHEMA_VERSION);

  // Недостающие листы заводим только с заголовками — данные придут из синка.
  if (!titles.has(SHEET_WALLET)) {
    await addSheet(id, SHEET_WALLET);
    await updateValues(id, `${SHEET_WALLET}!A1`, [WALLET_HEADER]);
  }
  if (!titles.has(SHEET_TAG)) {
    await addSheet(id, SHEET_TAG);
    await updateValues(id, `${SHEET_TAG}!A1`, [TAG_HEADER]);
  }
  if (!titles.has(SHEET_SETTINGS)) {
    await addSheet(id, SHEET_SETTINGS);
    await updateValues(id, `${SHEET_SETTINGS}!A1`, [SETTINGS_HEADER]);
  }
  if (!titles.has(SHEET_TEMPLATE)) {
    await addSheet(id, SHEET_TEMPLATE);
    await updateValues(id, `${SHEET_TEMPLATE}!A1`, [TEMPLATE_HEADER]);
  }
  if (!titles.has(SHEET_BUDGET)) {
    await addSheet(id, SHEET_BUDGET);
    await updateValues(id, `${SHEET_BUDGET}!A1`, [BUDGET_HEADER]);
  }

  if (!metaExists) await addSheet(id, SHEET_META);

  for (let v = versions.schema; v < SCHEMA_VERSION; v += 1) {
    await MIGRATIONS[v](id);
    await writeSchemaVersion(id, v + 1);
  }
  if (versions.data < DATA_VERSION) await writeSchemaVersion(id, SCHEMA_VERSION);
}

export async function findExistingSpreadsheets() {
  return listAppSpreadsheets();
}

// --- Чтение/запись для синхронизации ----------------------------------------

// Прочитать все сущности одним batch-запросом. Возвращает канонические записи
// ВКЛЮЧАЯ tombstones (deleted:true) — их видит мердж.
export async function fetchAllForSync(id) {
  // Листы читаем целиком (диапазон = имя листа), а не A2:<последняя известная>:
  // колонки, дописанные более новой версией, должны доехать до записи (extra).
  const entities = Object.keys(ENTITY);
  const sheets = await getValuesBatch(id, entities.map((e) => ENTITY[e].sheet));
  const out = {};
  entities.forEach((entity, i) => {
    const rows = sheets[i];
    sheetWidth[entity] = rows.reduce((w, r) => Math.max(w, r.length), 0);
    // Первая строка — шапка. Остальные сущности идентифицируются по колонке A.
    out[entity] = rows.slice(1).filter((r) => r[0]).map((r, index) => fromSheetRow(entity, r, index));
  });
  return out;
}

// Полностью перезаписать лист сущности набором записей (со 2-й строки).
// Позиционная адресация листа тут не важна — переписываем весь блок целиком,
// это исключает рассинхрон номеров строк между устройствами.
export async function overwriteEntity(id, entity, records) {
  const meta = ENTITY[entity];
  if (!meta) throw new Error(`Неизвестная сущность: ${entity}`);
  const rows = records.map((r) => toSheetRow(entity, r));
  const width = rows.reduce((w, r) => Math.max(w, r.length), Math.max(meta.width, sheetWidth[entity] || 0));
  await clearValues(id, `${meta.sheet}!A2:${colLetter(width)}`);
  if (rows.length) await updateValues(id, `${meta.sheet}!A2`, rows);
}
