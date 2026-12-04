import { describe, it, expect } from 'vitest';
import {
  NO_BUDGET, normalizeBudget, autoBudget, budgetOf, budgetMonth, limitAt, withLimit, renameInBudgets,
  encodeLimits, decodeLimits, encodeList, decodeList,
  normalizeShift, budgetMonthKey, budgetMonthRange,
} from './budgets';

const mk = (id, extra = {}) => normalizeBudget({ id, name: id, currency: 'USD', limits: [{ month: '2026-10', amount: 100 }], ...extra });
const travel = mk('travel', { tags: ['поездка'], rolloverFrom: '2026-10' });
const base = mk('base', { categories: ['Продукты', 'Аренда'] });
const rest = mk('rest');
const ALL = [travel, base, rest];
const tx = (extra) => ({ type: 'expense', amount: -10, currency: 'USD', date: '2026-12-01', category: 'Кафе', tags: [], ...extra });
const rates = { USD: 1, AMD: 1 / 400 };
const toBase = (a, c) => (rates[c] ? a * rates[c] : null);

describe('выбор бюджета', () => {
  it('первый подходящий по порядку: тег выше категории, без фильтра — всё остальное', () => {
    expect(autoBudget(tx({ category: 'Продукты', tags: ['поездка'] }), ALL).id).toBe('travel');
    expect(autoBudget(tx({ category: 'Продукты' }), ALL).id).toBe('base');
    expect(autoBudget(tx(), ALL).id).toBe('rest');
    expect(autoBudget(tx({ category: 'Продукты', tags: ['поездка'] }), [base, travel]).id).toBe('base');
    expect(autoBudget(tx(), [travel, base])).toBe(null);
  });
  it('заданы и категории, и теги — должны совпасть оба', () => {
    const both = mk('both', { categories: ['Кафе'], tags: ['поездка'] });
    expect(autoBudget(tx({ tags: ['поездка'] }), [both])?.id).toBe('both');
    expect(autoBudget(tx(), [both])).toBe(null);
  });
  it('ручной выбор важнее фильтра; удалённый бюджет — снова автоматически', () => {
    expect(budgetOf(tx({ budget: 'base' }), ALL).id).toBe('base');
    expect(budgetOf(tx({ budget: NO_BUDGET }), ALL)).toBe(null);
    expect(budgetOf(tx({ budget: 'нет такого' }), ALL).id).toBe('rest');
  });
  it('только расходы', () => {
    for (const type of ['income', 'transfer', 'adjust', 'interest']) {
      expect(budgetOf(tx({ type, budget: 'base' }), ALL)).toBe(null);
    }
  });
});

describe('лимиты по месяцам', () => {
  it('новый лимит не меняет прошлые месяцы', () => {
    const limits = withLimit(travel.limits, '2026-12', 300);
    expect([9, 10, 11, 12].map((m) => limitAt({ limits }, `2026-${String(m).padStart(2, '0')}`))).toEqual([100, 100, 100, 300]);
    expect(withLimit(limits, '2026-12', 250)).toHaveLength(2);
    expect(withLimit(limits, '2026-12', 100)).toEqual(travel.limits);
  });
  it('ячейки: круг туда-обратно, запятые в именах не мешают', () => {
    const limits = [{ month: '2026-10', amount: 100 }, { month: '2026-12', amount: 99.5 }];
    expect(decodeLimits(encodeLimits(limits))).toEqual(limits);
    expect(decodeList(encodeList(['Аренда, коммуналка', 'Еда']))).toEqual(['Аренда, коммуналка', 'Еда']);
    expect(normalizeBudget({ limits: decodeLimits('мусор\n2026-13: 5\n2026-11: \n2026-10: 7') }).limits).toEqual([{ month: '2026-10', amount: 7 }]);
  });
});

describe('сдвиг бюджетного месяца', () => {
  it('границы и принадлежность дат согласованы, дни не теряются и не двоятся', () => {
    expect(budgetMonthRange('2026-12', -5)).toEqual({ from: '2026-11-26', to: '2026-12-26' });
    expect(budgetMonthRange('2026-12', 9)).toEqual({ from: '2026-12-10', to: '2027-01-09' });
    const next = (iso) => new Date(Date.parse(iso) + 86400000).toISOString().slice(0, 10);
    for (let s = -15; s <= 15; s += 1) {
      for (const m of ['2026-12', '2027-01', '2027-02', '2028-02', '2027-03']) {
        const { from, to } = budgetMonthRange(m, s);
        expect([budgetMonthKey(from, s), budgetMonthKey(to, s)]).toEqual([m, m]);
        expect(budgetMonthKey(next(to), s)).not.toBe(m);
      }
    }
  });
  it('траты и перенос считаются по сдвинутым месяцам', () => {
    const txs = [tx({ tags: ['поездка'], date: '2026-11-25', amount: -30 }), tx({ tags: ['поездка'], date: '2026-11-26', amount: -7 })];
    const s = budgetMonth([travel], txs, '2026-12', toBase, 'USD', -5).byId.get('travel');
    expect(s).toMatchObject({ spent: 7, carry: 170 });
  });
  it('мусор и выход за пределы', () => {
    expect([undefined, '', 'x', '-5', 99, -99].map(normalizeShift)).toEqual([0, 0, 0, -5, 15, -15]);
  });
});

describe('budgetMonth', () => {
  const run = (list, txs, month = '2026-12') => budgetMonth(list, txs, month, toBase, 'USD');

  it('возврат уменьшает траты, доход не учитывается, чужая валюта — по курсу', () => {
    const { byId } = run([rest], [
      tx({ amount: -50 }), tx({ amount: 20 }), tx({ type: 'income', amount: 500 }),
      tx({ amount: -4000, currency: 'AMD' }), tx({ date: '2026-11-30', amount: -99 }),
    ]);
    expect(byId.get('rest')).toEqual({ limit: 100, carry: 0, available: 100, spent: 40, left: 60 });
  });
  it('остаток копится с заданного месяца, перерасход переносится', () => {
    const trip = { tags: ['поездка'] };
    const txs = [tx({ ...trip, date: '2026-09-10', amount: -999 }), tx({ ...trip, date: '2026-11-10', amount: -150 })];
    expect(run([travel], txs, '2026-10').byId.get('travel').carry).toBe(0);
    expect(run([travel], txs, '2026-11').byId.get('travel')).toMatchObject({ carry: 100, available: 200, left: 50 });
    expect(run([travel], txs).byId.get('travel')).toMatchObject({ carry: 50, available: 150, left: 150 });
    const over = [...txs, tx({ ...trip, date: '2026-11-20', amount: -100 })];
    expect(run([travel], over).byId.get('travel')).toMatchObject({ carry: -50, available: 50 });
    expect(run([travel], txs, '2026-09').byId.get('travel')).toMatchObject({ carry: 0, left: -899 });
  });
  it('копление через границу года', () => {
    expect(run([travel], [], '2027-02').byId.get('travel').carry).toBe(400);
  });
  it('бюджет не в базовой валюте', () => {
    const amd = mk('amd', { currency: 'AMD', limits: [{ month: '2026-10', amount: 40000 }] });
    const { byId } = run([amd], [tx({ amount: -10 }), tx({ amount: -500, currency: 'AMD' })]);
    expect(byId.get('amd').spent).toBeCloseTo(4500);
  });
  it('вне бюджетов и операции без курса', () => {
    const r = run([base], [tx({ amount: -7 }), tx({ category: 'Продукты', budget: NO_BUDGET, amount: -3 }), tx({ currency: 'XXX' })]);
    expect(r.outside).toBe(10);
    expect(r.skipped).toBe(true);
    expect(r.byId.get('base').spent).toBe(0);
  });
});

it('renameInBudgets возвращает только изменившиеся', () => {
  expect(renameInBudgets(ALL, 'categories', 'Продукты', 'Еда')).toEqual([{ ...base, categories: ['Еда', 'Аренда'] }]);
  expect(renameInBudgets(ALL, 'tags', 'поездка', 'trip').map((b) => b.tags)).toEqual([['trip']]);
});
