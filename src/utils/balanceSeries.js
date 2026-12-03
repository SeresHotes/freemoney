// История баланса: остаток на конец каждого дня — для графиков в «Кошельках».

// Периоды графика: сколько календарных месяцев назад начинать (null — с первой операции).
export const BALANCE_SPANS = {
  '1m': { label: '1М', title: 'за месяц', months: 1 },
  '3m': { label: '3М', title: 'за 3 месяца', months: 3 },
  '1y': { label: '1Г', title: 'за год', months: 12 },
  all: { label: 'Всё', title: 'за всё время', months: null },
};
export const DEFAULT_BALANCE_SPAN = '3m';

// Операции с датой раньше — опечатка в годе: идут в начальный остаток, а не
// растягивают график «за всё время» на века.
const MIN_DATE = '2000-01-01';

const toUtc = (iso) => new Date(`${iso}T00:00:00Z`);
const toIso = (d) => d.toISOString().slice(0, 10);

export function shiftDays(iso, n) {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return toIso(d);
}

// Та же дата n месяцев назад; нет такого числа (31 февраля) — последний день месяца.
export function monthsBefore(iso, n) {
  const d = toUtc(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return toIso(d);
}

// Ряд [{ date, value }] по дням от начала периода до today включительно.
//   valueOf(t) — знаковый вклад операции в валюте показа; null — не учитывать.
// Операции из будущего попадают в последний день: текущий баланс в приложении
// считается по всем операциям, и конец линии должен с ним совпадать.
export function balanceSeries(transactions, valueOf, span, today) {
  const byDay = new Map();
  let balance = 0;
  let first = today;
  for (const t of transactions) {
    const v = valueOf(t);
    if (v == null) continue;
    if (!t.date || t.date < MIN_DATE) { balance += v; continue; }
    const day = t.date > today ? today : t.date;
    if (day < first) first = day;
    byDay.set(day, (byDay.get(day) || 0) + v);
  }
  const months = BALANCE_SPANS[span]?.months;
  let from = months ? monthsBefore(today, months) : first;
  if (from >= today) from = shiftDays(today, -1); // линии нужны хотя бы две точки
  for (const [day, v] of byDay) if (day < from) balance += v;

  const out = [];
  for (let day = from; day <= today; day = shiftDays(day, 1)) {
    balance += byDay.get(day) || 0;
    out.push({ date: day, value: Math.round(balance * 100) / 100 || 0 });
  }
  return out;
}

// Прореживает ряд до max точек; первая и последняя остаются всегда.
export function thinSeries(series, max) {
  if (series.length <= max) return series;
  const step = (series.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => series[Math.round(i * step)]);
}

// Изменение баланса за период.
export function seriesDelta(series) {
  if (!series.length) return 0;
  return Math.round((series[series.length - 1].value - series[0].value) * 100) / 100;
}
