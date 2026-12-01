import { describe, it, expect } from 'vitest';
import { isZeroBalance, archivedLeftovers } from './finance';

// Остатки на архивных кошельках (finance.js).
describe('isZeroBalance', () => {
  it('ноль и копеечная погрешность float — ноль', () => {
    expect(isZeroBalance(0)).toBe(true);
    expect(isZeroBalance(undefined)).toBe(true);
    expect(isZeroBalance(0.1 + 0.2 - 0.3)).toBe(true);
    expect(isZeroBalance(-0.004)).toBe(true);
  });
  it('копейка и больше — не ноль', () => {
    expect(isZeroBalance(0.01)).toBe(false);
    expect(isZeroBalance(-5)).toBe(false);
  });
});

describe('archivedLeftovers', () => {
  const wallets = [
    { name: 'Карта', currency: 'RUB' },
    { name: 'Старая', currency: 'RUB', archived: true },
    { name: 'Пустая', currency: 'USD', archived: true },
    { name: 'Долг', currency: 'RUB', archived: true, kind: 'debt' },
  ];
  const txs = [
    { wallet: 'Карта', type: 'income', amount: 100 },
    { wallet: 'Старая', type: 'income', amount: 70 },
    { wallet: 'Старая', type: 'expense', amount: -20 },
    { wallet: 'Пустая', type: 'income', amount: 10 },
    { wallet: 'Пустая', type: 'transfer', amount: -10 },
    { wallet: 'Долг', type: 'transfer', amount: -30 },
  ];
  it('только архивные с ненулевым остатком, со знаком', () => {
    const res = archivedLeftovers(wallets, txs);
    expect(res.map((r) => [r.wallet.name, r.balance])).toEqual([['Старая', 50], ['Долг', -30]]);
  });
  it('нет архивных — пусто', () => {
    expect(archivedLeftovers([{ name: 'Карта' }], txs)).toEqual([]);
  });
});
