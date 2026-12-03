import { describe, it, expect } from 'vitest';
import {
  signedDelta, walletBalance, txKind, isIncome, isExpense, txAmountInBase, convertInput, flowValue, totalsByCategory,
} from './finance';

describe('signedDelta', () => {
  it('новый формат: возвращает знаковый amount', () => {
    expect(signedDelta({ type: 'expense', amount: -30 })).toBe(-30);
    expect(signedDelta({ type: 'income', amount: 40 })).toBe(40);
    expect(signedDelta({ type: 'transfer', amount: -50 })).toBe(-50);
    expect(signedDelta({ type: 'adjust', amount: 5 })).toBe(5);
    expect(signedDelta({ type: 'interest', amount: -3 })).toBe(-3);
  });
  it('расход с плюсом (возврат) и доход с минусом — со своим знаком', () => {
    expect(signedDelta({ type: 'expense', amount: 30 })).toBe(30);
    expect(signedDelta({ type: 'income', amount: -40 })).toBe(-40);
  });
  it('старый формат: знак из суффикса типа', () => {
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
  it('корректно считает и на старом формате переводов', () => {
    const legacy = [
      { wallet: 'A', type: 'income', amount: 100 },
      { wallet: 'A', type: 'transfer_out', amount: 20 },  // старый
    ];
    expect(walletBalance(legacy, 'A')).toBe(100 - 20);
  });
  it('возврат расхода пополняет кошелёк, доход с минусом — уменьшает', () => {
    const txs = [
      { wallet: 'A', type: 'expense', amount: -240 },
      { wallet: 'A', type: 'expense', amount: 240 },   // компенсация
      { wallet: 'A', type: 'income', amount: 1000 },
      { wallet: 'A', type: 'income', amount: -100 },   // доход с минусом
    ];
    expect(walletBalance(txs, 'A')).toBe(900);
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

describe('flowValue / totalsByCategory', () => {
  it('вклад в итог своего вида', () => {
    expect(flowValue({ type: 'expense' }, -30)).toBe(30);
    expect(flowValue({ type: 'expense' }, 30)).toBe(-30); // возврат уменьшает расходы
    expect(flowValue({ type: 'income' }, 40)).toBe(40);
    expect(flowValue({ type: 'income' }, -40)).toBe(-40); // доход с минусом уменьшает доходы
    expect(flowValue({ type: 'expense' }, null)).toBeNull();
  });
  it('возврат уменьшает категорию; полностью возвращённая выпадает из разбивки', () => {
    const txs = [
      { type: 'expense', category: 'Подписки', amount: -240 },
      { type: 'expense', category: 'Подписки', amount: 240 },
      { type: 'expense', category: 'Продукты', amount: -50 },
      { type: 'expense', category: 'Продукты', amount: 10 },
    ];
    const toDisplay = (t) => flowValue(t, t.amount);
    expect(totalsByCategory(txs, toDisplay)).toEqual([{ name: 'Продукты', value: 40 }]);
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
