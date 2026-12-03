import { describe, it, expect, vi } from 'vitest';
import { importBackup } from './backup';
import { DATA_VERSION } from './dataVersion';

const makeBackend = () => ({
  addTransactions: vi.fn(), updateTransaction: vi.fn(), deleteTransaction: vi.fn(),
  fetchCategories: vi.fn(async () => []), setSetting: vi.fn(), saveTemplate: vi.fn(),
});
const tx = (id, extra = {}) => ({ id, date: '2026-09-01', type: 'expense', amount: -100, category: 'Продукты', wallet: 'AMD', currency: 'AMD', tags: [], note: '', ...extra });
const file = (transactions) => JSON.stringify({ app: 'freemoney', version: 3, dataVersion: DATA_VERSION, transactions });

describe('importBackup: удаление операций через deleted: true', () => {
  it('существующую операцию удаляет, новые добавляет, остальные обновляет', async () => {
    const backend = makeBackend();
    const current = { wallets: [], categories: [], tags: [], transactions: [tx('a'), tx('b')] };
    const r = await importBackup(file([tx('a', { deleted: true }), tx('b', { amount: -50 }), tx('c')]), backend, current);
    expect(backend.deleteTransaction).toHaveBeenCalledWith('a');
    expect(backend.updateTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', amount: -50 }));
    expect(backend.addTransactions).toHaveBeenCalledWith([expect.objectContaining({ id: 'c' })]);
    expect(r).toMatchObject({ transactions: 2, deleted: 1 });
  });
  it('удаление отсутствующей операции пропускается, не добавляет её', async () => {
    const backend = makeBackend();
    const r = await importBackup(file([tx('x', { deleted: true })]), backend, { wallets: [], categories: [], tags: [], transactions: [] });
    expect(backend.deleteTransaction).not.toHaveBeenCalled();
    expect(backend.addTransactions).not.toHaveBeenCalled();
    expect(r.deleted).toBe(0);
  });
});

describe('importBackup: версия формата', () => {
  it('файл новее формата (v4) не загружается', async () => {
    const backend = makeBackend();
    const text = JSON.stringify({ app: 'freemoney', version: 4, dataVersion: DATA_VERSION, transactions: [tx('a')] });
    await expect(importBackup(text, backend, { wallets: [], categories: [], tags: [], transactions: [] })).rejects.toThrow(/Обновите приложение/);
    expect(backend.addTransactions).not.toHaveBeenCalled();
  });
});
