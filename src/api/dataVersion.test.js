import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DATA_VERSION, DataTooNewError, checkDataVersion } from './dataVersion';

// Таблица в памяти вместо Google Sheets API (только то, что трогает ensureSyncSchema).
const meta = { rows: [], budgets: [] };
const calls = [];
vi.mock('./sheets', () => ({
  getSpreadsheetMeta: vi.fn(async () => ({
    sheets: ['Transactions', 'Categories', 'Wallets', 'Tags', 'Settings', 'Templates', 'Budgets', '_Meta']
      .map((title) => ({ properties: { title } })),
  })),
  getValues: vi.fn(async (_id, range) => (range.startsWith('Budgets') ? meta.budgets : meta.rows)),
  updateValues: vi.fn(async (_id, range, values) => { calls.push(['update', range, values]); }),
  addSheet: vi.fn(async (_id, name) => { calls.push(['addSheet', name]); }),
  batchUpdateValues: vi.fn(async () => { calls.push(['batch']); }),
  getValuesBatch: vi.fn(async () => []), clearValues: vi.fn(), createSpreadsheet: vi.fn(),
  listAppSpreadsheets: vi.fn(),
}));

const { ensureSyncSchema, SCHEMA_VERSION } = await import('./store');
const { importBackup } = await import('./backup');

beforeEach(() => { meta.rows = []; meta.budgets = []; calls.length = 0; });

describe('checkDataVersion', () => {
  it('своя и более старая версия проходят; пусто = 0', () => {
    expect(checkDataVersion(DATA_VERSION, 'sheet')).toBe(DATA_VERSION);
    expect(checkDataVersion('', 'sheet')).toBe(0);
    expect(checkDataVersion(undefined, 'sheet')).toBe(0);
  });
  it('новее приложения — DataTooNewError с источником и версиями', () => {
    const err = (() => { try { checkDataVersion(DATA_VERSION + 1, 'backup'); } catch (e) { return e; } return null; })();
    expect(err).toBeInstanceOf(DataTooNewError);
    expect(err).toMatchObject({ found: DATA_VERSION + 1, source: 'backup', supported: DATA_VERSION });
    expect(err.message).toMatch(/Обновите приложение/);
  });
});

describe('ensureSyncSchema: таблица новее приложения', () => {
  it('версия данных новее — ошибка, в таблицу ничего не пишется', async () => {
    meta.rows = [['schemaVersion', String(SCHEMA_VERSION)], ['dataVersion', String(DATA_VERSION + 1)]];
    await expect(ensureSyncSchema('id')).rejects.toBeInstanceOf(DataTooNewError);
    expect(calls).toEqual([]);
  });
  it('версия схемы новее — ошибка, в таблицу ничего не пишется', async () => {
    meta.rows = [['schemaVersion', String(SCHEMA_VERSION + 1)]];
    await expect(ensureSyncSchema('id')).rejects.toBeInstanceOf(DataTooNewError);
    expect(calls).toEqual([]);
  });
  it('таблица без версии данных получает версию приложения', async () => {
    meta.rows = [['schemaVersion', String(SCHEMA_VERSION)]];
    await ensureSyncSchema('id');
    expect(calls).toContainEqual(['update', '_Meta!A1:B3', [
      ['key', 'value'], ['schemaVersion', String(SCHEMA_VERSION)], ['dataVersion', String(DATA_VERSION)],
    ]]);
  });
  it('таблица до бюджетов (схема 6, данные 2) получает шапки и новые версии', async () => {
    meta.rows = [['schemaVersion', '6'], ['dataVersion', '2']];
    await ensureSyncSchema('id');
    expect(calls[0]).toEqual(['batch']);
    expect(calls.at(-1)).toEqual(
      ['update', '_Meta!A1:B3', [['key', 'value'], ['schemaVersion', '8'], ['dataVersion', String(DATA_VERSION)]]],
    );
  });
  it('лист Budgets первого формата (схема 7, dev-канал) переписывается в помесячный', async () => {
    meta.rows = [['schemaVersion', '7'], ['dataVersion', '3']];
    meta.budgets = [
      ['id', 'name', 'currency', 'limits', 'categories', 'tags', 'rolloverFrom', 'order', 'updatedAt', 'deleted'],
      ['b1', 'База', 'USD', '2026-11: 800\n2026-12: 950', 'Еда', '', '2026-11', '0', '2026-12-04 10:00:00'],
    ];
    await ensureSyncSchema('id');
    expect(calls.find((c) => c[1] === 'Budgets!A1')[2]).toEqual([
      ['id', 'name', 'month', 'amount', 'currency', 'categories', 'tags', 'rollover', 'carryFrom', 'order', 'updatedAt', 'deleted'],
      ['b1', 'База', '2026-12', 950, 'USD', 'Еда', '', '1', '', 0, expect.any(String), ''],
    ]);
  });
  it('актуальная таблица — без записи', async () => {
    meta.rows = [['schemaVersion', String(SCHEMA_VERSION)], ['dataVersion', String(DATA_VERSION)]];
    await ensureSyncSchema('id');
    expect(calls).toEqual([]);
  });
});

describe('importBackup: файл новее приложения', () => {
  const backend = { addTransactions: vi.fn(), updateWallet: vi.fn(), addWallet: vi.fn() };
  const current = { wallets: [], categories: [], tags: [], transactions: [] };
  it('не загружает ни одной записи', async () => {
    const text = JSON.stringify({ app: 'freemoney', version: 2, dataVersion: DATA_VERSION + 1, wallets: [{ name: 'W' }], transactions: [{ id: 't' }] });
    await expect(importBackup(text, backend, current)).rejects.toBeInstanceOf(DataTooNewError);
    expect(backend.addWallet).not.toHaveBeenCalled();
    expect(backend.addTransactions).not.toHaveBeenCalled();
  });
});
