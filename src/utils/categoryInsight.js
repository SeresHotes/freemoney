import { isExpense } from './finance';
import { monthKey, shiftMonth } from './format';

const RECENT = 6; // столько последних месяцев/лет, вместе с выбранным, — «обычно»
const MAX_BARS = 240; // предохранитель от операций с ошибочной давней датой
const SAME = 0.05; // отличие от среднего меньше 5% — «как обычно»

// «Почему так много»: расходы категории за период против прошлых и её операции.
// period: 'month' | 'year' | 'all'; periodKey — YYYY-MM / YYYY / '' (всё время);
// at — столбик, выбранный тапом (YYYY-MM / YYYY): операции и сумма — за него; нет
// такого столбика — за сам период. toValue(t) — вклад в расходы в валюте показа
// (null — нет курса, операция пропускается).
// → { at, total, ops: [{ t, value }] (сначала крупные, возвраты в конце),
//     bars: [{ key, value, selected }], avg, trend }
// bars — от первой траты категории до самого периода, но не меньше RECENT (если в
// данных столько есть).
// at — выбранный столбик или '' (сам период); avg — среднее RECENT − 1 прошлых периодов (null —
// сравнивать не с чем); периоды до первого расхода в данных не считаются.
// trend (только для самого периода): 'more' | 'less' | 'same' | null.
export function categoryInsight(transactions, { name, period, periodKey, at = '', today, toValue }) {
  const byMonth = period === 'month';
  const keyOf = (date) => (byMonth ? monthKey(date) : (date || '').slice(0, 4));
  const last = periodKey || keyOf(today);
  const own = [];
  const sums = new Map();
  let first = last; // первый расход в данных
  let firstOwn = last; // первая трата категории
  for (const t of transactions) {
    if (!isExpense(t)) continue;
    const key = keyOf(t.date);
    if (key && key < first) first = key;
    if ((t.category || 'Без категории') !== name) continue;
    const value = toValue(t);
    if (value == null || !key) continue;
    own.push({ t, value, key });
    sums.set(key, (sums.get(key) || 0) + value);
    if (key < firstOwn) firstOwn = key;
  }
  const sum = (list) => list.reduce((s, x) => s + x.value, 0);

  const bars = [];
  for (let i = 0; i < MAX_BARS; i++) {
    const key = byMonth ? shiftMonth(last, -i) : String(Number(last) - i);
    if (key < first || (i >= RECENT && key < firstOwn)) break;
    bars.unshift({ key, value: sums.get(key) || 0 });
  }

  // тап по столбику самого периода — это и есть сам период
  const main = period === 'all' ? '' : last;
  const picked = at !== main && bars.some((b) => b.key === at) ? at : '';
  const shown = picked || main;
  const ops = own.filter((o) => !shown || o.key === shown).sort((a, b) => b.value - a.value);
  const total = sum(ops);

  const past = main ? bars.slice(-RECENT, -1) : [];
  const avg = past.length ? sum(past) / past.length : null;
  let trend = null;
  if (avg > 0 && !picked) {
    if (Math.abs(total - avg) < avg * SAME) trend = 'same';
    else trend = total > avg ? 'more' : 'less';
    // период ещё идёт — «меньше обычного» и «как обычно» говорить рано
    if (trend !== 'more' && last === keyOf(today)) trend = null;
  }
  return {
    at: picked,
    total,
    ops: ops.map(({ t, value }) => ({ t, value })),
    bars: bars.map((b) => ({ ...b, selected: !shown || b.key === shown })),
    avg,
    trend,
  };
}
