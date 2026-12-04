import { describe, it, expect } from 'vitest';
import { categoryInsight } from './categoryInsight';
import { matchesFilters } from './finance';

const tx = (date, amount, category = 'Кафе', type = 'expense') => ({ date, amount, category, type });
const run = (list, opts) => categoryInsight(list, {
  name: 'Кафе', period: 'month', periodKey: '2026-11', today: '2026-12-04', toValue: (t) => -t.amount, ...opts,
});

describe('categoryInsight', () => {
  const list = [
    tx('2026-09-01', -100), tx('2026-10-01', -300),
    tx('2026-11-02', -500), tx('2026-11-03', -50), tx('2026-11-04', -70), tx('2026-11-05', -900), tx('2026-11-06', 20),
    tx('2026-11-07', -9999, 'Жильё'), tx('2026-11-08', 9999, 'Кафе', 'income'),
  ];

  it('месяц: сумма с возвратом, операции от крупных к мелким, среднее — только по месяцам с данными', () => {
    const r = run(list);
    expect(r.total).toBe(1500);
    expect(r.ops.map((o) => o.value)).toEqual([900, 500, 70, 50, -20]);
    expect(r.bars.map((b) => b.key)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(r.avg).toBe(200);
    expect(r.trend).toBe('more');
  });
  it('незаконченный месяц: «меньше» не говорим, закончившийся — говорим', () => {
    const l = [tx('2026-10-01', -300), tx('2026-11-01', -100)];
    expect(run(l, { today: '2026-11-10' }).trend).toBe(null);
    expect(run(l, { today: '2026-11-10' }).avg).toBe(300);
    expect(run(l).trend).toBe('less');
  });
  it('месяцы через границу года; новая категория — последние шесть', () => {
    const r = run([tx('2025-01-01', -1, 'Жильё'), tx('2026-02-01', -5)], { periodKey: '2026-02' });
    expect(r.bars.map((b) => b.key)).toEqual(['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
  });
  it('длинная история — вся, от первой траты; среднее — по пяти последним прошлым', () => {
    const l = [tx('2023-01-01', -1, 'Жильё'), tx('2023-12-01', -90000), tx('2026-10-01', -500), tx('2026-11-01', -900)];
    const r = run(l);
    expect(r.bars).toHaveLength(36);
    expect([r.bars[0].key, r.bars[0].value, r.bars.at(-1).key]).toEqual(['2023-12', 90000, '2026-11']);
    expect(r.avg).toBe(100);
    expect(run(l, { at: '2023-12' }).total).toBe(90000);
  });
  it('ошибочная давняя дата не раздувает график', () => {
    expect(run([tx('0202-01-01', -1), tx('2026-11-01', -5)]).bars).toHaveLength(240);
  });
  it('год и всё время', () => {
    const l = [tx('2025-05-01', -100), tx('2026-05-01', -400)];
    const year = run(l, { period: 'year', periodKey: '2026' });
    expect([year.total, year.avg, year.trend]).toEqual([400, 100, 'more']);
    const all = run(l, { period: 'all', periodKey: '' });
    expect([all.total, all.avg, all.trend]).toEqual([500, null, null]);
    expect(all.bars.every((b) => b.selected)).toBe(true);
  });
  it('тап по столбику: сумма и операции — за него, среднее не меняется', () => {
    const r = run(list, { at: '2026-10' });
    expect([r.at, r.total, r.ops.length, r.avg, r.trend]).toEqual(['2026-10', 300, 1, 200, null]);
    expect(r.bars.filter((b) => b.selected).map((b) => b.key)).toEqual(['2026-10']);
    // столбик самого периода и чужой ключ — сам период
    expect(run(list, { at: '2026-11' })).toEqual(run(list));
    expect(run(list, { at: '2020-01' })).toEqual(run(list));
    const all = run([tx('2025-05-01', -100), tx('2026-05-01', -400)], { period: 'all', periodKey: '', at: '2025' });
    expect([all.at, all.total, all.ops.length]).toEqual(['2025', 100, 1]);
  });
  it('первый месяц — сравнивать не с чем; без курса — пропускается', () => {
    const r = run([tx('2026-11-01', -100), tx('2026-11-02', -1)], { toValue: (t) => (t.amount === -1 ? null : 100) });
    expect([r.total, r.ops.length, r.avg, r.trend]).toEqual([100, 1, null, null]);
  });
});

describe('фильтр «Без категории»', () => {
  it('находит расходы без категории, но не переводы', () => {
    const f = { categories: ['Без категории'] };
    expect(matchesFilters(tx('2026-11-01', -1, ''), f)).toBe(true);
    expect(matchesFilters(tx('2026-11-01', -1, '', 'transfer'), f)).toBe(false);
    expect(matchesFilters(tx('2026-11-01', -1), f)).toBe(false);
  });
});
