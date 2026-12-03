import { describe, expect, it } from 'vitest';
import { balanceSeries, monthsBefore, seriesDelta, thinSeries } from './balanceSeries';

const today = '2026-12-04';
const tx = (date, amount) => ({ date, amount });
const val = (t) => t.amount;

describe('monthsBefore', () => {
  it('обычная дата, через год, короткий месяц', () => {
    expect(monthsBefore('2026-12-04', 3)).toBe('2026-09-04');
    expect(monthsBefore('2026-01-15', 1)).toBe('2025-12-15');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
  });
});

describe('balanceSeries', () => {
  it('операции до периода — в начальном остатке, дни без операций держат баланс', () => {
    const s = balanceSeries([tx('2026-01-01', 100), tx('2026-12-02', -30)], val, '1m', today);
    expect(s[0]).toEqual({ date: '2026-11-04', value: 100 });
    expect(s).toHaveLength(31);
    expect(s.slice(-4).map((p) => p.value)).toEqual([100, 70, 70, 70]);
    expect(seriesDelta(s)).toBe(-30);
  });
  it('«всё время» — с первой операции', () => {
    const s = balanceSeries([tx('2026-12-03', 5), tx('2026-12-01', 10)], val, 'all', today);
    expect(s.map((p) => p.value)).toEqual([10, 10, 15, 15]);
  });
  it('конец линии равен сумме всех операций: будущее, без даты, опечатка в годе', () => {
    const s = balanceSeries([tx('2027-05-01', 7), tx('', 1), tx('0026-01-01', 2), tx('2026-12-01', 10)], val, 'all', today);
    expect(s).toHaveLength(4);
    expect(s[0].value).toBe(13);
    expect(s[s.length - 1].value).toBe(20);
  });
  it('null пропускается; минимум две точки', () => {
    const s = balanceSeries([tx(today, 5), tx(today, null)], val, 'all', today);
    expect(s.map((p) => p.value)).toEqual([0, 5]);
    expect(balanceSeries([], val, 'all', today)).toHaveLength(2);
  });
});

describe('thinSeries', () => {
  it('сохраняет края и не трогает короткий ряд', () => {
    const s = Array.from({ length: 1000 }, (_, i) => i);
    const t = thinSeries(s, 50);
    expect(t).toHaveLength(50);
    expect([t[0], t[49]]).toEqual([0, 999]);
    expect(thinSeries([1, 2], 50)).toEqual([1, 2]);
  });
});
