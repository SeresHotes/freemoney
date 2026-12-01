import { describe, it, expect } from 'vitest';
import { signedDelta, walletBalance, txKind, isIncome, isExpense, lastEntryCurrency, txAmountInBase, convertInput } from './finance';
import { isZeroBalance, archivedLeftovers } from './finance';

describe('signedDelta', () => {
  it('новый формат: возвращает знаковый amount', () => {
    expect(signedDelta({ type: 'expense', amount: -30 })).toBe(-30);
    expect(signedDelta({ type: 'income', amount: 40 })).toBe(40);
    expect(signedDelta({ type: 'transfer', amount: -50 })).toBe(-50);
    expect(signedDelta({ type: 'adjust', amount: 5 })).toBe(5);
    expect(signedDelta({ type: 'interest', amount: -3 })).toBe(-3);
  });
  it('старый формат: знак из типа при положительном amount', () => {
    expect(signedDelta({ type: 'expense', amount: 30 })).toBe(-30);
    expect(signedDelta({ type: 'transfer_out', amount: 50 })).toBe(-50);
    expect(signedDelta({ type: 'transfer_in', amount: 50 })).toBe(50);
    expect(signedDelta({ type: 'interest_out', amount: 3 })).toBe(-3);
  });
});

describe('walletBalance', () => {
  const txs = [
    { wallet: 'A', type: 'income', amount: 100 },
    { wallet: 'A', type: 'expense', amount: -30 },
    { wallet: 'A', type: 'transfer', amount: -20 },   // перевод из A
    { wallet: 'B', type: 'transfer', amount: 20 },     // перевод в B
    { wallet: 'A', type: 'adjust', amount: 5 },
    { wallet: 'A', type: 'interest', amount: -3 },
  ];
  it('суммирует знаковые вклады по кошельку', () => {
    expect(walletBalance(txs, 'A')).toBe(100 - 30 - 20 + 5 - 3);
    expect(walletBalance(txs, 'B')).toBe(20);
  });
  it('корректно считает и на старом формате', () => {
    const legacy = [
      { wallet: 'A', type: 'income', amount: 100 },
      { wallet: 'A', type: 'expense', amount: 30 },      // старый: положительный
      { wallet: 'A', type: 'transfer_out', amount: 20 },  // старый
    ];
    expect(walletBalance(legacy, 'A')).toBe(100 - 30 - 20);
  });
});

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

describe('txKind / isIncome / isExpense', () => {
  it('txKind укрупняет старые и новые типы', () => {
    expect(txKind({ type: 'transfer_out' })).toBe('transfer');
    expect(txKind({ type: 'transfer' })).toBe('transfer');
    expect(txKind({ type: 'adjust_in' })).toBe('adjust');
    expect(txKind({ type: 'expense' })).toBe('expense');
  });
  it('isIncome/isExpense по типу', () => {
    expect(isIncome({ type: 'income' })).toBe(true);
    expect(isExpense({ type: 'expense' })).toBe(true);
    expect(isIncome({ type: 'transfer' })).toBe(false);
  });
});

describe('lastEntryCurrency', () => {
  const txs = [
    { type: 'expense', wallet: 'Карта', currency: 'RUB', origCurrency: 'USD', date: '2026-10-20', time: '10:00:00' },
    { type: 'expense', wallet: 'Карта', currency: 'RUB', origCurrency: '', date: '2026-10-01', time: '10:00:00' },
    { type: 'income', wallet: 'Карта', currency: 'RUB', origCurrency: '', date: '2026-10-22', time: '10:00:00' },
    { type: 'expense', wallet: 'Нал', currency: 'GEL', origCurrency: 'USD', date: '2026-10-23', time: '10:00:00', deleted: true },
  ];
  it('берёт валюту ввода последней операции этого типа', () => {
    expect(lastEntryCurrency(txs, 'Карта', 'expense')).toBe('USD');
    expect(lastEntryCurrency(txs, 'Карта', 'income')).toBe('RUB');
  });
  it('нет операций (или только удалённые) — пусто', () => {
    expect(lastEntryCurrency(txs, 'Нал', 'expense')).toBe('');
    expect(lastEntryCurrency(txs, 'Другой', 'expense')).toBe('');
  });
});

describe('txAmountInBase', () => {
  // 1 RUB = 0.0125 USD
  const toBase = (amount, cur) => (cur === 'RUB' ? amount : cur === 'USD' ? amount / 0.0125 : null);

  it('сумма в валюте кошелька — по текущему курсу', () => {
    expect(txAmountInBase({ type: 'expense', amount: -10, currency: 'USD' }, toBase, 'RUB')).toBe(-800);
  });
  it('введена в базовой валюте — берётся введённая сумма (без двойного пересчёта)', () => {
    const t = { type: 'expense', amount: -1.3, currency: 'USD', origAmount: 100, origCurrency: 'RUB' };
    expect(txAmountInBase(t, toBase, 'RUB')).toBe(-100);
    expect(txAmountInBase({ ...t, type: 'income', amount: 1.3 }, toBase, 'rub')).toBe(100);
  });
  it('введена в третьей валюте — по валюте кошелька', () => {
    const t = { type: 'expense', amount: -10, currency: 'USD', origAmount: 9, origCurrency: 'EUR' };
    expect(txAmountInBase(t, toBase, 'RUB')).toBe(-800);
  });
  it('курса нет — null', () => {
    expect(txAmountInBase({ type: 'expense', amount: -10, currency: 'GBP' }, toBase, 'RUB')).toBeNull();
  });
});

describe('convertInput', () => {
  it('сумма по курсу, 2 знака, запятая как разделитель', () => {
    expect(convertInput('100', 0.0125)).toBe('1.25');
    expect(convertInput('10,5', 2)).toBe('21.00');
  });
  it('нет курса или суммы — пусто, не 1:1', () => {
    expect(convertInput('100', null)).toBe('');
    expect(convertInput('100', 0)).toBe('');
    expect(convertInput('', 2)).toBe('');
  });
});
