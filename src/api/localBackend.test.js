import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, beforeEach } from 'vitest';
import { initLocalStore, createLocalBackend, rawDump, resetLocalStore } from './localBackend';
import { DEFAULT_CATEGORIES } from './defaults';
import { DATA_VERSION, DataTooNewError } from './dataVersion';

// newId() берёт window.crypto — в node окна нет.
globalThis.window ??= globalThis;

// Каждый тест — с чистой «браузерной» базой.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const live = (rows) => rows.filter((r) => !r.deleted);

describe('initLocalStore — посев дефолтов', () => {
  it('на пустом сторе сеет категории, кошелёк и базовую валюту по одному разу', async () => {
    expect(await initLocalStore()).toBe(true);
    const d = await rawDump();
    expect(d.categories).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(d.wallets.map((w) => w.name)).toEqual(['Основной']);
    expect(d.settings.filter((s) => s.key === 'baseCurrency')).toHaveLength(1);
  });

  it('повторный вызов ничего не добавляет', async () => {
    await initLocalStore();
    expect(await initLocalStore()).toBe(false);
    expect((await rawDump()).categories).toHaveLength(DEFAULT_CATEGORIES.length);
  });

  it('параллельные вызовы (StrictMode, две вкладки) не задваивают категории', async () => {
    const results = await Promise.all([initLocalStore(), initLocalStore(), initLocalStore()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const d = await rawDump();
    expect(d.categories).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(new Set(d.categories.map((c) => c.name)).size).toBe(DEFAULT_CATEGORIES.length);
    expect(d.wallets).toHaveLength(1);
  });

  it('не трогает существующие кошелёк и валюту при посеве категорий', async () => {
    await initLocalStore();
    const backend = createLocalBackend();
    await backend.addWallet({ name: 'Карта', currency: 'USD', kind: 'card' });
    await backend.setSetting('baseCurrency', 'USD');
    // Стор категорий опустел (например, его очистили), кошельки остались.
    const db = await new Promise((res) => { const r = indexedDB.open('freemoney'); r.onsuccess = () => res(r.result); });
    await new Promise((res) => { const tx = db.transaction('categories', 'readwrite'); tx.objectStore('categories').clear(); tx.oncomplete = res; });
    db.close();
    const before = await rawDump();

    expect(await initLocalStore()).toBe(true);
    const after = await rawDump();
    expect(after.categories).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(after.wallets).toEqual(before.wallets);
    expect(after.settings).toEqual(before.settings);
  });

  it('resetLocalStore заново сеет дефолты ровно один раз', async () => {
    await initLocalStore();
    await resetLocalStore();
    expect((await rawDump()).categories).toHaveLength(DEFAULT_CATEGORIES.length);
  });
});

// Заложить в стор «как у пострадавших» — по копии каждой дефолтной категории.
async function seedDuplicates(mutate = (c) => c) {
  await Promise.all([initLocalStore()]);
  const d = await rawDump();
  const db = await new Promise((res) => { const r = indexedDB.open('freemoney'); r.onsuccess = () => res(r.result); });
  await new Promise((res) => {
    const tx = db.transaction('categories', 'readwrite');
    for (const c of d.categories) {
      const copy = mutate({ ...c, id: `zz-${c.id}`, color: '#123456' });
      if (copy) tx.objectStore('categories').put(copy);
    }
    tx.oncomplete = res;
  });
  db.close();
  return d.categories;
}

describe('ensureSchema — разовая миграция знака расхода/дохода', () => {
  const tx = (id, type, amount) => ({
    id, date: '2026-12-01', time: '10:00:00', type, amount,
    category: 'Продукты', wallet: 'Основной', currency: 'RUB', tags: [], note: '',
  });

  it('старые записи приводит к знаку по типу и не трогает updatedAt', async () => {
    const backend = createLocalBackend();
    await backend.addTransactions([tx('e', 'expense', 100), tx('i', 'income', -50), tx('t', 'transfer_out', 20)]);
    const stampBefore = (await rawDump()).transactions.find((t) => t.id === 'e').updatedAt;
    await backend.ensureSchema();
    const byId = Object.fromEntries((await rawDump()).transactions.map((t) => [t.id, t]));
    expect(byId.e.amount).toBe(-100);
    expect(byId.i.amount).toBe(50);
    expect(byId.t).toMatchObject({ type: 'transfer', amount: -20 });
    expect(byId.e.updatedAt).toBe(stampBefore);
  });

  it('хранилище на версии данных 1 (до свободного знака) мигрирует, на 2 — нет', async () => {
    const backend = createLocalBackend();
    await backend.ensureSchema(); // версия 2 проставлена
    await backend.addTransaction(tx('r', 'expense', 240)); // возврат
    await backend.ensureSchema();
    expect((await backend.fetchTransactions())[0].amount).toBe(240);
    // откат метки на 1 — запись считается старым форматом
    await new Promise((resolve) => {
      const r = indexedDB.open('freemoney');
      r.onsuccess = () => {
        const t = r.result.transaction('_meta', 'readwrite');
        t.objectStore('_meta').put({ key: 'dataVersion', value: 1 });
        t.oncomplete = () => { r.result.close(); resolve(); };
      };
    });
    await backend.ensureSchema();
    expect((await backend.fetchTransactions())[0].amount).toBe(-240);
  });

  it('выполняется один раз: возврат, записанный после миграции, остаётся возвратом', async () => {
    const backend = createLocalBackend();
    await backend.ensureSchema();
    await backend.addTransaction(tx('r', 'expense', 240));
    await backend.ensureSchema();
    const [r] = await backend.fetchTransactions();
    expect(r.amount).toBe(240);
  });
});

describe('ensureSchema — версия данных', () => {
  const setMeta = (value) => new Promise((resolve, reject) => {
    const r = indexedDB.open('freemoney');
    r.onsuccess = () => {
      const tx = r.result.transaction('_meta', 'readwrite');
      tx.objectStore('_meta').put({ key: 'dataVersion', value });
      tx.oncomplete = () => { r.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  });

  it('отмечает версию приложения в _meta', async () => {
    await initLocalStore();
    await createLocalBackend().ensureSchema();
    await setMeta(DATA_VERSION); // не падает на своей версии
    await createLocalBackend().ensureSchema();
  });

  it('данные новее приложения — DataTooNewError', async () => {
    await initLocalStore();
    await setMeta(DATA_VERSION + 1);
    await expect(createLocalBackend().ensureSchema()).rejects.toBeInstanceOf(DataTooNewError);
  });

  it('база IndexedDB новее структуры приложения — DataTooNewError', async () => {
    await new Promise((resolve) => {
      const r = indexedDB.open('freemoney', 999);
      r.onsuccess = () => { r.result.close(); resolve(); };
    });
    await expect(initLocalStore()).rejects.toBeInstanceOf(DataTooNewError);
  });
});

describe('ensureSchema — чистка задвоенных категорий', () => {
  it('точные копии гасит tombstone-ом, оставляя по одной категории', async () => {
    const originals = await seedDuplicates();
    expect(live((await rawDump()).categories)).toHaveLength(DEFAULT_CATEGORIES.length * 2);

    const backend = createLocalBackend();
    await backend.ensureSchema();

    const cats = (await rawDump()).categories;
    // Tombstone, а не физическое удаление — чтобы удаление уехало в таблицу.
    expect(cats).toHaveLength(DEFAULT_CATEGORIES.length * 2);
    const alive = live(cats);
    expect(alive).toHaveLength(DEFAULT_CATEGORIES.length);
    // Выживает запись с наименьшим id (детерминированно) — здесь оригиналы.
    expect(alive.map((c) => c.id).sort()).toEqual(originals.map((c) => c.id).sort());
    expect(cats.filter((c) => c.deleted).every((c) => c.id.startsWith('zz-'))).toBe(true);

    const ui = await backend.fetchCategories();
    expect(ui).toHaveLength(DEFAULT_CATEGORIES.length);
  });

  it('операции, ссылающиеся на категорию (по имени), остаются привязанными', async () => {
    await seedDuplicates();
    const backend = createLocalBackend();
    await backend.addTransaction({
      id: 'tx1',
      date: '2026-12-01', time: '10:00:00', type: 'expense', amount: -100,
      category: 'Продукты', wallet: 'Основной', currency: 'RUB', tags: [], note: '',
    });
    await backend.ensureSchema();
    const cats = await backend.fetchCategories();
    expect(cats.filter((c) => c.name === 'Продукты')).toHaveLength(1);
    const txs = await backend.fetchTransactions();
    for (const t of txs) expect(cats.some((c) => c.name === t.category)).toBe(true);
  });

  it('отличающиеся копии (другая иконка) не трогает', async () => {
    await seedDuplicates((c) => (c.name === 'Транспорт' ? { ...c, icon: '🚌' } : null));
    const backend = createLocalBackend();
    await backend.ensureSchema();
    const cats = await backend.fetchCategories();
    expect(cats.filter((c) => c.name === 'Транспорт')).toHaveLength(2);
    expect(cats).toHaveLength(DEFAULT_CATEGORIES.length + 1);
  });

  it('повторный запуск ничего не меняет', async () => {
    await seedDuplicates();
    const backend = createLocalBackend();
    await backend.ensureSchema();
    const first = (await rawDump()).categories;
    await backend.ensureSchema();
    expect((await rawDump()).categories).toEqual(first);
  });
});

describe('бюджеты', () => {
  const tx = { id: 't1', date: '2026-12-01', time: '10:00:00', type: 'expense', amount: -5, category: 'Продукты', wallet: 'Основной', currency: 'RUB', tags: ['поездка'], note: '', budget: 'b1' };
  const budget = { id: 'b1', name: 'База', currency: 'RUB', month: '2026-12', amount: 100, categories: ['Продукты'], tags: ['поездка'], rollover: true, carryFrom: 'b0', order: 0 };

  it('сохранение, каскад переименований и удаление tombstone-ом', async () => {
    await initLocalStore();
    const backend = createLocalBackend();
    await backend.ensureSchema();
    await backend.addTag('поездка');
    await backend.addTransaction(tx);
    await backend.saveBudget(budget);
    await backend.renameCategory('Продукты', 'Еда');
    await backend.renameTag('поездка', 'trip');
    const all = await backend.fetchAll();
    expect(all.budgets).toEqual([expect.objectContaining({ ...budget, categories: ['Еда'], tags: ['trip'] })]);
    expect(all.transactions[0].budget).toBe('b1');
    await backend.deleteBudget('b1');
    expect((await backend.fetchAll()).budgets).toEqual([]);
    expect((await rawDump()).budgets[0].deleted).toBe(true);
  });
});
