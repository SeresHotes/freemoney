import { isExpense } from './finance';
import { monthKey, shiftMonth } from './format';

const BARS = 6; // сколько месяцев/лет показывать, вместе с выбранным
const TOP = 3;
const SAME = 0.05; // отличие от среднего меньше 5% — «как обычно»

// «Почему так много»: расходы категории за период против прошлых и крупнейшие траты.
// period: 'month' | 'year' | 'all'; periodKey — YYYY-MM / YYYY / '' (всё время);
// toValue(t) — вклад в расходы в валюте показа (null — нет курса, операция пропускается).
// → { total, count, top: [{ t, value }], bars: [{ key, value, current }], avg, trend }
// avg — среднее прошлых периодов (null — сравнивать не с чем); периоды до первого
// расхода в данных не считаются. trend: 'more' | 'less' | 'same' | null.
export function categoryInsight(transactions, { name, period, periodKey, today, toValue }) {
  const byMonth = period === 'month';
  const keyOf = (date) => (byMonth ? monthKey(date) : (date || '').slice(0, 4));
  const last = periodKey || keyOf(today);
  const sums = new Map();
  const ops = [];
  let first = last;
  for (const t of transactions) {
    if (!isExpense(t)) continue;
    const key = keyOf(t.date);
    if (key && key < first) first = key;
    if ((t.category || 'Без категории') !== name) continue;
    const value = toValue(t);
    if (value == null) continue;
    sums.set(key, (sums.get(key) || 0) + value);
    if (period === 'all' || key === last) ops.push({ t, value });
  }

  const bars = [];
  for (let i = BARS - 1; i >= 0; i--) {
    const key = byMonth ? shiftMonth(last, -i) : String(Number(last) - i);
    if (key >= first) bars.push({ key, value: sums.get(key) || 0, current: period === 'all' || key === last });
  }

  const total = ops.reduce((s, o) => s + o.value, 0);
  const past = bars.filter((b) => !b.current);
  const avg = past.length ? past.reduce((s, b) => s + b.value, 0) / past.length : null;
  let trend = null;
  if (avg > 0) {
    if (Math.abs(total - avg) < avg * SAME) trend = 'same';
    else trend = total > avg ? 'more' : 'less';
    // период ещё идёт — «меньше обычного» и «как обычно» говорить рано
    if (trend !== 'more' && last === keyOf(today)) trend = null;
  }
  const top = ops.filter((o) => o.value > 0).sort((a, b) => b.value - a.value).slice(0, TOP);
  return { total, count: ops.length, top, bars, avg, trend };
}
