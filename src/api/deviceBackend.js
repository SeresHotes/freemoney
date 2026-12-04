// Бэкенд «Файлы на устройстве»: данные в .csv файлах через Capacitor Filesystem.
// Доступен только в нативной сборке (Capacitor). Тот же интерфейс, что и у других.

import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { DEFAULT_CATEGORIES, DEFAULT_ICON } from './defaults';
import { DEFAULT_BASE_CURRENCY } from '../config';
import { toCsv, parseCsv } from '../utils/csv';
import { newId, toDatetime } from '../utils/format';
import { normalizeTx, normalizeLegacyTx } from '../utils/model';
import { normalizeTemplate, sortTemplates, renameInTemplates } from '../utils/templates';
import { normalizeBudget, renameInBudgets, encodeList, decodeList } from '../utils/budgets';
import { DATA_VERSION, FREE_SIGN_DATA_VERSION, checkDataVersion } from './dataVersion';

// archived в CSV — '1'/'' (пусто). Чтение понимает и старую строку 'active'/'archived'.
const encArch = (v) => (v ? '1' : '');
const decArch = (c) => c === '1' || c === 'archived' || c === 'true' || c === 'TRUE';

const DIR = Directory.Documents;
const FOLDER = 'freemoney';

const FILES = {
  transactions: 'transactions.csv',
  categories: 'categories.csv',
  wallets: 'wallets.csv',
  tags: 'tags.csv',
  settings: 'settings.csv',
  templates: 'templates.csv',
  budgets: 'budgets.csv',
  // Служебное: версия данных в файлах (см. api/dataVersion.js).
  meta: 'meta.csv',
};

const TX_COLS = ['id', 'datetime', 'type', 'amount', 'category', 'note', 'tags', 'wallet', 'currency', 'origAmount', 'origCurrency', 'groupId', 'rate', 'budget'];
const CAT_COLS = ['id', 'name', 'kind', 'archived', 'icon', 'color'];
// Кошелёк идентифицируется по имени (колонка A), поле id упразднено.
const WALLET_COLS = ['name', 'currency', 'archived', 'order', 'kind'];
const TAG_COLS = ['name', 'archived'];
// Шаблоны операций: пустая ячейка = поле не задано (см. utils/templates.js).
const TEMPLATE_COLS = ['id', 'name', 'type', 'wallet', 'currency', 'amount', 'category', 'tags', 'note', 'order'];
const BUDGET_COLS = ['id', 'name', 'month', 'amount', 'currency', 'categories', 'tags', 'rollover', 'carryFrom', 'order'];

const path = (file) => `${FOLDER}/${file}`;

async function readRows(file) {
  try {
    const res = await Filesystem.readFile({ path: path(file), directory: DIR, encoding: Encoding.UTF8 });
    return parseCsv(res.data).filter((row) => row.some((c) => c !== ''));
  } catch {
    return []; // файла ещё нет
  }
}

async function writeRows(file, header, rows) {
  await Filesystem.writeFile({
    path: path(file),
    directory: DIR,
    data: toCsv([header, ...rows]),
    encoding: Encoding.UTF8,
    recursive: true,
  });
}

// --- Сериализация сущностей -------------------------------------------------
const txToRow = (t) => [
  t.id, toDatetime(t.date, t.time), t.type, t.amount, t.category || '', t.note || '', (t.tags || []).join(', '),
  t.wallet || '', t.currency || '', t.origAmount ?? '', t.origCurrency || '', t.groupId || '', t.rate ?? '', t.budget || '',
];
const rowToTx = (r) => {
  const dt = r[1] || '';
  return normalizeTx({
    id: r[0], date: dt.slice(0, 10), time: dt.length > 10 ? dt.slice(11) : '00:00',
    type: r[2] || 'expense', amount: Number(r[3]) || 0,
    category: r[4] || '', note: r[5] || '',
    tags: (r[6] || '').split(',').map((s) => s.trim()).filter(Boolean),
    wallet: r[7] || '', currency: r[8] || '', origAmount: r[9] ? Number(r[9]) : null,
    origCurrency: r[10] || '', groupId: r[11] || '',
    rate: r[12] != null && r[12] !== '' ? Number(r[12]) : null,
    budget: r[13] || '',
  });
};
const catToRow = (c) => [c.id, c.name, c.kind, encArch(c.archived), c.icon || DEFAULT_ICON, c.color || ''];
const rowToCat = (r, i) => ({ id: r[0], name: r[1], kind: r[2] || 'both', archived: decArch(r[3]), icon: r[4] || DEFAULT_ICON, color: r[5] || '', order: i });
const walletToRow = (w) => [w.name, w.currency, encArch(w.archived), w.order ?? 0, w.kind || 'cash'];
// Старый wallets.csv мог нести 6-ю колонку rate — она упразднена и просто игнорируется.
const rowToWallet = (r, i) => ({ name: r[0], currency: r[1] || DEFAULT_BASE_CURRENCY, archived: decArch(r[2]), order: Number(r[3]) || i, kind: r[4] || 'cash' });

const templateToRow = (t) => [
  t.id, t.name, t.type, t.wallet || '', t.currency || '', t.amount ?? '', t.category || '',
  (t.tags || []).join(', '), t.note || '', t.order ?? 0,
];
const rowToTemplate = (r, i) => normalizeTemplate({
  id: r[0], name: r[1], type: r[2], wallet: r[3], currency: r[4], amount: r[5], category: r[6],
  tags: (r[7] || '').split(',').map((s) => s.trim()).filter(Boolean), note: r[8],
  order: r[9] === '' || r[9] == null ? i : Number(r[9]),
});

const budgetToRow = (b) => [
  b.id, b.name, b.month, b.amount, b.currency, encodeList(b.categories), encodeList(b.tags),
  encArch(b.rollover), b.carryFrom, b.order ?? 0,
];
const rowToBudget = (r, i) => normalizeBudget({
  id: r[0], name: r[1], month: r[2], amount: r[3], currency: r[4], categories: decodeList(r[5]),
  tags: decodeList(r[6]), rollover: decArch(r[7]), carryFrom: r[8], order: r[9] === '' || r[9] == null ? i : Number(r[9]),
});

async function readAll(file, mapRow) {
  const rows = await readRows(file);
  return rows.slice(1).map(mapRow); // пропускаем заголовок
}

export async function isDeviceStoreReady() {
  const rows = await readRows(FILES.categories);
  return rows.length > 1;
}

export async function initDeviceStore() {
  const cats = DEFAULT_CATEGORIES.map((c, i) => ({ id: newId(), ...c, archived: false, order: i }));
  await writeRows(FILES.categories, CAT_COLS, cats.map(catToRow));
  await writeRows(FILES.wallets, WALLET_COLS, [
    ['Основной', DEFAULT_BASE_CURRENCY, '', 0, 'cash', 0],
  ]);
  await writeRows(FILES.transactions, TX_COLS, []);
  await writeRows(FILES.tags, TAG_COLS, []);
  await writeRows(FILES.settings, ['key', 'value'], [['baseCurrency', DEFAULT_BASE_CURRENCY]]);
}

export function createDeviceBackend() {
  const loadTx = () => readAll(FILES.transactions, rowToTx);
  const loadCats = () => readAll(FILES.categories, rowToCat);
  const loadWallets = () => readAll(FILES.wallets, rowToWallet);
  const loadTags = async () =>
    (await readAll(FILES.tags, (r) => ({ name: r[0], archived: decArch(r[1]) }))).filter((t) => t.name);
  const loadSettings = async () => {
    const rows = await readAll(FILES.settings, (r) => r);
    return Object.fromEntries(rows.map((r) => [r[0], r[1] ?? '']));
  };

  const loadTemplates = async () => sortTemplates((await readAll(FILES.templates, rowToTemplate)).filter((t) => t.id));
  const saveTemplates = (list) => writeRows(FILES.templates, TEMPLATE_COLS, list.map(templateToRow));
  // Каскад переименования кошелька/категории/тега в шаблоны.
  const renameTpl = async (field, oldName, newName) => {
    const l = await loadTemplates();
    const changed = new Map(renameInTemplates(l, field, oldName, newName).map((t) => [t.id, t]));
    if (changed.size) await saveTemplates(l.map((t) => changed.get(t.id) || t));
  };

  const loadBudgets = async () => sortTemplates((await readAll(FILES.budgets, rowToBudget)).filter((b) => b.id));
  const saveBudgets = (list) => writeRows(FILES.budgets, BUDGET_COLS, list.map(budgetToRow));
  const renameBdg = async (field, oldName, newName) => {
    const l = await loadBudgets();
    const changed = new Map(renameInBudgets(l, field, oldName, newName).map((b) => [b.id, b]));
    if (changed.size) await saveBudgets(l.map((b) => changed.get(b.id) || b));
  };

  const saveTx = (list) => writeRows(FILES.transactions, TX_COLS, list.map(txToRow));
  const saveCats = (list) => writeRows(FILES.categories, CAT_COLS, list.map(catToRow));
  const saveWallets = (list) => writeRows(FILES.wallets, WALLET_COLS, list.map(walletToRow));
  const saveTags = (list) => writeRows(FILES.tags, TAG_COLS, list.map((t) => [t.name, encArch(t.archived)]));
  const saveSettings = (obj) => writeRows(FILES.settings, ['key', 'value'], Object.entries(obj));

  return {
    kind: 'device',

    resetAll: initDeviceStore,

    ensureSchema: async () => {
      // Файлы новее приложения — ничего не трогаем и не читаем.
      const meta = Object.fromEntries((await readRows(FILES.meta)).slice(1));
      const stored = checkDataVersion(meta.dataVersion, 'device');
      const stamp = () => (stored < DATA_VERSION
        ? writeRows(FILES.meta, ['key', 'value'], [['dataVersion', String(DATA_VERSION)]])
        : null);
      if (!(await isDeviceStoreReady())) { await initDeviceStore(); await stamp(); return; }
      // Миграция id→имя: старый wallets.csv начинался с колонки 'id'. Убираем id,
      // переводим ссылки операций t.wallet со старого id на имя кошелька.
      const rows = await readRows(FILES.wallets);
      if (rows[0]?.[0] === 'id') {
        const body = rows.slice(1).filter((r) => r[1]);
        const idToName = new Map(body.map((r) => [r[0], r[1]]));
        const migrated = body.map((r) => ({
          name: r[1], currency: r[2] || DEFAULT_BASE_CURRENCY, archived: decArch(r[3]),
          order: Number(r[4]) || 0, kind: r[5] || 'cash',
        }));
        await saveWallets(migrated);
        const txs = await loadTx();
        await saveTx(txs.map((t) => ({ ...t, wallet: idToName.get(t.wallet) || t.wallet })));
      }
      // Данные до свободного знака расхода/дохода (версия < 2) — знак по типу,
      // разово (см. localBackend.ensureSchema).
      if (stored < FREE_SIGN_DATA_VERSION) {
        const txs = await loadTx();
        const fixed = txs.map(normalizeLegacyTx);
        if (fixed.some((t, i) => t.amount !== txs[i].amount)) await saveTx(fixed);
      }
      await stamp();
    },

    fetchAll: async () => {
      const [transactions, categories, wallets, tags, settings, templates, budgets] = await Promise.all([
        loadTx(), loadCats(), loadWallets(), loadTags(), loadSettings(), loadTemplates(), loadBudgets(),
      ]);
      return {
        transactions: transactions.sort((a, b) => (a.date < b.date ? -1 : 1)),
        categories: categories.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        wallets: wallets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        tags,
        settings,
        templates,
        budgets,
      };
    },

    fetchTransactions: loadTx,
    fetchCategories: loadCats,
    fetchWallets: loadWallets,
    fetchTags: loadTags,
    fetchSettings: loadSettings,

    addTransaction: async (t) => { const l = await loadTx(); l.push(t); await saveTx(l); },
    addTransactions: async (txs) => { const l = await loadTx(); l.push(...txs); await saveTx(l); },
    updateTransaction: async (t) => { const l = await loadTx(); await saveTx(l.map((x) => (x.id === t.id ? t : x))); },
    deleteTransaction: async (id) => { const l = await loadTx(); await saveTx(l.filter((x) => x.id !== id)); },

    addCategory: async ({ name, kind, icon, color }) => {
      const l = await loadCats();
      l.push({ id: newId(), name, kind, icon: icon || DEFAULT_ICON, color: color || '', archived: false, order: l.length });
      await saveCats(l);
    },
    setCategoryArchived: async (id, archived) => { const l = await loadCats(); await saveCats(l.map((c) => (c.id === id ? { ...c, archived } : c))); },
    updateCategory: async (id, patch) => { const l = await loadCats(); await saveCats(l.map((c) => (c.id === id ? { ...c, ...patch } : c))); },
    patchCategories: async (list) => {
      const byId = new Map(list.map(({ id, ...patch }) => [id, patch]));
      const l = await loadCats();
      await saveCats(l.map((c) => (byId.has(c.id) ? { ...c, ...byId.get(c.id) } : c)));
    },
    renameCategory: async (oldName, newName) => {
      const l = await loadTx();
      await saveTx(l.map((t) => (t.category === oldName ? { ...t, category: newName } : t)));
      await renameTpl('category', oldName, newName);
      await renameBdg('categories', oldName, newName);
    },

    addWallet: async ({ name, currency, kind }) => { const l = await loadWallets(); l.push({ name, currency, archived: false, order: l.length, kind: kind || 'cash' }); await saveWallets(l); },
    updateWallet: async (name, patch) => { const l = await loadWallets(); await saveWallets(l.map((w) => (w.name === name ? { ...w, ...patch } : w))); },
    renameWallet: async (oldName, newName) => {
      const l = await loadWallets();
      await saveWallets(l.map((w) => (w.name === oldName ? { ...w, name: newName } : w)));
      const txs = await loadTx();
      await saveTx(txs.map((t) => (t.wallet === oldName ? { ...t, wallet: newName } : t)));
      await renameTpl('wallet', oldName, newName);
    },
    setWalletArchived: async (name, archived) => { const l = await loadWallets(); await saveWallets(l.map((w) => (w.name === name ? { ...w, archived } : w))); },

    addTag: async (name) => { const l = await loadTags(); if (!l.some((t) => t.name === name)) { l.push({ name, archived: false }); await saveTags(l); } },
    setTagArchived: async (name, archived) => { const l = await loadTags(); await saveTags(l.map((t) => (t.name === name ? { ...t, archived } : t))); },
    renameTag: async (oldName, newName) => {
      const l = await loadTags();
      const seen = new Set();
      const next = [];
      for (const t of l) {
        const name = t.name === oldName ? newName : t.name;
        if (seen.has(name)) continue;
        seen.add(name);
        next.push({ name, archived: t.archived });
      }
      await saveTags(next);
      const txs = await loadTx();
      await saveTx(txs.map((t) => (
        (t.tags || []).includes(oldName)
          ? { ...t, tags: [...new Set(t.tags.map((x) => (x === oldName ? newName : x)))] }
          : t
      )));
      await renameTpl('tags', oldName, newName);
      await renameBdg('tags', oldName, newName);
    },

    setSetting: async (key, value) => { const s = await loadSettings(); s[key] = value; await saveSettings(s); },

    fetchTemplates: loadTemplates,
    saveTemplate: async (t) => {
      const l = await loadTemplates();
      const rec = normalizeTemplate(t);
      await saveTemplates(l.some((x) => x.id === rec.id) ? l.map((x) => (x.id === rec.id ? rec : x)) : [...l, rec]);
    },
    deleteTemplate: async (id) => { const l = await loadTemplates(); await saveTemplates(l.filter((t) => t.id !== id)); },

    saveBudget: async (b) => {
      const l = await loadBudgets();
      const rec = normalizeBudget(b);
      await saveBudgets(l.some((x) => x.id === rec.id) ? l.map((x) => (x.id === rec.id ? rec : x)) : [...l, rec]);
    },
    deleteBudget: async (id) => { const l = await loadBudgets(); await saveBudgets(l.filter((b) => b.id !== id)); },
  };
}
