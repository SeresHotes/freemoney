import { describe, it, expect } from 'vitest';
import {
  NO_BUDGET, normalizeBudget, autoBudget, budgetResolver, budgetMonth, budgetEnded, copyBudgets, lastBudgetMonth,
  renameInBudgets, encodeList, decodeList, decodeLimits, normalizeShift, budgetMonthKey, budgetMonthRange,
} from './budgets';

const mk = (id, extra = {}) => normalizeBudget({ id, name: id, month: '2026-12', currency: 'USD', amount: 100, ...extra });
const travel = mk('travel', { tags: ['поездка'], rollover: true });
const base = mk('base', { categories: ['Продукты', 'Аренда'] });
const rest = mk('rest');
const ALL = [travel, base, rest];
const tx = (extra) => ({ type: 'expense', amount: -10, currency: 'USD', date: '2026-12-01', category: 'Кафе', tags: [], ...extra });
const rates = { USD: 1, AMD: 1 / 400 };
const toBase = (a, c) => (rates[c] ? a * rates[c] : null);
const run = (list, txs, month = '2026-12', shift = 0) => budgetMonth(list, txs, month, toBase, 'USD', shift);

describe('выбор конверта', () => {
  const of = budgetResolver(ALL);
  it('первый подходящий по порядку, без фильтра — всё остальное', () => {
    expect(of(tx({ category: 'Продукты', tags: ['поездка'] })).id).toBe('travel');
    expect(of(tx({ category: 'Продукты' })).id).toBe('base');
    expect(of(tx()).id).toBe('rest');
    expect(autoBudget(tx({ category: 'Продукты', tags: ['поездка'] }), [base, travel]).id).toBe('base');
    expect(autoBudget(tx(), [travel, base])).toBe(null);
  });
  it('заданы и категории, и теги — должны совпасть оба', () => {
    const both = mk('both', { categories: ['Кафе'], tags: ['поездка'] });
    expect(autoBudget(tx({ tags: ['поездка'] }), [both])?.id).toBe('both');
    expect(autoBudget(tx(), [both])).toBe(null);
  });
  it('ручной выбор важнее фильтра; удалённый конверт — снова автоматически', () => {
    expect(of(tx({ budget: 'base' })).id).toBe('base');
    expect(of(tx({ budget: NO_BUDGET }))).toBe(null);
    expect(of(tx({ budget: 'нет такого' })).id).toBe('rest');
  });
  it('только конверты своего месяца, даже при ручном выборе', () => {
    expect(of(tx({ date: '2026-11-30' }))).toBe(null);
    expect(of(tx({ date: '2026-11-30', budget: 'base' }))).toBe(null);
    expect(budgetResolver(ALL, -5)(tx({ date: '2026-11-30' })).id).toBe('rest');
  });
  it('только расходы', () => {
    for (const type of ['income', 'transfer', 'adjust', 'interest']) expect(of(tx({ type, budget: 'base' }))).toBe(null);
  });
});

describe('новый месяц', () => {
  it('сам по себе пуст; последний месяц с конвертами — для копирования', () => {
    expect(run(ALL, [], '2027-01').byId.size).toBe(0);
    expect(run(ALL, [], '2026-11').byId.size).toBe(0);
    expect([lastBudgetMonth(ALL, '2027-03'), lastBudgetMonth(ALL, '2026-12')]).toEqual(['2026-12', '']);
  });
  it('напоминание: прошлый бюджет был, нового нет, в раздел ещё не заходили', () => {
    expect(budgetEnded(ALL, '2027-01', '')).toBe(true);
    expect(budgetEnded(ALL, '2027-01', '2026-12')).toBe(true);
    expect(budgetEnded(ALL, '2027-01', '2027-01')).toBe(false);
    expect(budgetEnded(ALL, '2026-12', '')).toBe(false); // бюджет есть
    expect(budgetEnded([], '2027-01', '')).toBe(false); // бюджетом не пользуются
  });
  it('копия — вместе с галочкой остатка; id при повторных копиях не растёт', () => {
    const jan = copyBudgets(ALL, '2026-12', '2027-01').map(normalizeBudget);
    expect(jan.map((b) => [b.name, b.month, b.rollover, b.carryFrom])).toEqual([
      ['travel', '2027-01', true, 'travel'], ['base', '2027-01', false, 'base'], ['rest', '2027-01', false, 'rest'],
    ]);
    expect(jan[0]).toMatchObject({ amount: 100, tags: ['поездка'] });
    expect(copyBudgets(jan, '2027-01', '2027-02')[0].id).toBe('travel@2027-02');
  });
  it('галочка — связь: включается и выключается в любой момент', () => {
    const [jan] = copyBudgets([base], '2026-12', '2027-01').map(normalizeBudget);
    const carry = (b) => run([base, b], [], '2027-01').byId.get(b.id).carry;
    expect([carry(jan), carry({ ...jan, rollover: true })]).toEqual([0, 100]);
  });
  it('галочка у каждого месяца своя: снята в январе — февраль берёт только январский остаток', () => {
    const on = (id, month, rollover, carryFrom) => mk(id, { month, rollover, carryFrom });
    const list = [on('nov', '2026-11', false, ''), on('dec', '2026-12', true, 'nov'), on('jan', '2027-01', false, 'dec'), on('feb', '2027-02', true, 'jan')];
    const carry = (month) => [...run(list, [], month).byId.values()][0].carry;
    expect(['2026-12', '2027-01', '2027-02'].map(carry)).toEqual([100, 0, 100]);
  });
  it('остаток берётся от исходного конверта, даже переименованного, иначе — от одноимённого', () => {
    const carry = (extra) => run([base, mk('jan', { month: '2027-02', rollover: true, ...extra })], [], '2027-02').byId.get('jan').carry;
    expect(carry({ name: 'Другое', carryFrom: 'base' })).toBe(100);
    expect(carry({ name: 'base' })).toBe(100); // создан руками, январь без бюджета
    expect(carry({ name: 'base', carryFrom: 'удалён' })).toBe(100);
    expect(carry({ name: 'Другое' })).toBe(0);
  });
  it('остаток и перерасход тянутся по цепочке месяцев и считаются на лету', () => {
    const jan = copyBudgets(ALL, '2026-12', '2027-01').map(normalizeBudget);
    const list = [...ALL, ...jan, ...copyBudgets(jan, '2027-01', '2027-02').map(normalizeBudget)];
    const trip = (date, amount) => tx({ tags: ['поездка'], date, amount });
    const txs = [trip('2026-12-10', -30), trip('2027-01-10', -250)];
    expect(run(list, txs, '2027-01').byId.get('travel@2027-01')).toEqual({ carry: 70, available: 170, spent: 250, left: -80 });
    expect(run(list, txs, '2027-02').byId.get('travel@2027-02')).toEqual({ carry: -80, available: 20, spent: 0, left: 20 });
    expect(run(list, [...txs, trip('2026-12-31', -5)], '2027-02').byId.get('travel@2027-02').carry).toBe(-85);
    expect(run(list, txs, '2027-01').byId.get('base@2027-01').carry).toBe(0);
  });
  it('перенос из удалённого, более позднего или самого себя не учитывается', () => {
    const odd = [mk('a', { rollover: true, carryFrom: 'a' }), mk('b', { rollover: true, carryFrom: 'нет' }), mk('c', { rollover: true, carryFrom: 'd' }), mk('d', { month: '2027-01', rollover: true, carryFrom: 'c' })];
    expect([...run(odd, []).byId.values()].map((s) => s.carry)).toEqual([0, 0, 0]);
  });
});

describe('суммы месяца', () => {
  it('возврат уменьшает траты, доход не учитывается, чужая валюта — по курсу', () => {
    const { byId } = run([rest], [
      tx({ amount: -50 }), tx({ amount: 20 }), tx({ type: 'income', amount: 500 }),
      tx({ amount: -4000, currency: 'AMD' }), tx({ date: '2026-11-30', amount: -99 }),
    ]);
    expect(byId.get('rest')).toEqual({ carry: 0, available: 100, spent: 40, left: 60 });
  });
  it('конверт не в базовой валюте, перенос между валютами', () => {
    const amd = mk('amd', { currency: 'AMD', amount: 40000 });
    const next = mk('next', { month: '2027-01', rollover: true, carryFrom: 'amd' });
    const txs = [tx({ amount: -10 }), tx({ amount: -500, currency: 'AMD' })];
    expect(run([amd], txs).byId.get('amd').spent).toBeCloseTo(4500);
    expect(run([amd, next], txs, '2027-01').byId.get('next').carry).toBeCloseTo(88.75);
  });
  it('вне конвертов и операции без курса', () => {
    const r = run([base], [tx({ amount: -7 }), tx({ category: 'Продукты', budget: NO_BUDGET, amount: -3 }), tx({ currency: 'XXX' })]);
    expect(r.outside).toBe(10);
    expect(r.skipped).toBe(true);
    expect(r.byId.get('base').spent).toBe(0);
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
  it('траты считаются по сдвинутым месяцам', () => {
    const txs = [tx({ date: '2026-11-25', amount: -30 }), tx({ date: '2026-11-26', amount: -7 })];
    expect(run([rest], txs, '2026-12', -5).byId.get('rest').spent).toBe(7);
  });
  it('мусор и выход за пределы', () => {
    expect([undefined, '', 'x', '-5', 99, -99].map(normalizeShift)).toEqual([0, 0, 0, -5, 15, -15]);
  });
});

describe('хранение', () => {
  it('первый формат (dev-канал) становится конвертом месяца последнего лимита', () => {
    const old = { id: 'b', name: 'База', currency: 'USD', limits: decodeLimits('2026-11: 800\n2026-12: 950'), categories: ['Еда'], tags: [], rolloverFrom: '2026-11', order: 2 };
    const b = normalizeBudget(old);
    expect(b).toEqual({ id: 'b', name: 'База', month: '2026-12', amount: 950, currency: 'USD', categories: ['Еда'], tags: [], rollover: true, carryFrom: '', order: 2 });
    expect(normalizeBudget(b)).toEqual(b);
  });
  it('списки: круг туда-обратно, запятые в именах не мешают', () => {
    expect(decodeList(encodeList(['Аренда, коммуналка', 'Еда']))).toEqual(['Аренда, коммуналка', 'Еда']);
  });
  it('renameInBudgets возвращает только изменившиеся', () => {
    expect(renameInBudgets(ALL, 'categories', 'Продукты', 'Еда')).toEqual([{ ...base, categories: ['Еда', 'Аренда'] }]);
    expect(renameInBudgets(ALL, 'tags', 'поездка', 'trip').map((b) => b.tags)).toEqual([['trip']]);
  });
});
