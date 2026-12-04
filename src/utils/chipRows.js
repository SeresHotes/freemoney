import { shiftDays } from './balanceSeries';

// Свёрнутый список категорий: самые нужные в нескольких строках, остальное — под «Ещё N».

// Сколько строк чипов видно в свёрнутом виде.
export const COLLAPSED_ROWS = 3;

// Запас на ширину «Ещё N»: число N (и ширина кнопки) меняется после расчёта.
const MORE_SLACK = 12;

const USAGE_DAYS = 90;

// Категории по частоте использования: сначала за последние 90 дней, затем за всё
// время; при равенстве порядок прежний.
export function sortByUsage(categories, transactions, today) {
  const since = shiftDays(today, -USAGE_DAYS);
  const recent = new Map();
  const total = new Map();
  for (const t of transactions) {
    if (!t.category) continue;
    total.set(t.category, (total.get(t.category) || 0) + 1);
    if (t.date >= since) recent.set(t.category, (recent.get(t.category) || 0) + 1);
  }
  const n = (map, c) => map.get(c.name) || 0;
  return [...categories].sort((a, b) => n(recent, b) - n(recent, a) || n(total, b) - n(total, a));
}

// Сколько строк займут элементы такой ширины (перенос как у flex-wrap).
export function countRows(widths, { width, gap }) {
  let rows = 0;
  let x = Infinity;
  for (const w of widths) {
    if (x + gap + w > width + 0.5) { rows += 1; x = w; } else x += gap + w;
  }
  return rows;
}

// Какие чипы показать в свёрнутом виде. keys — все по порядку, selected — Set
// выбранных, widthOf(key) — ширина чипа, more — ширина «Ещё N», lead — ширины
// элементов перед чипами («Все»). Выбранные, не попавшие в видимые, встают
// первыми; остальные места не меняют — чтобы чипы не прыгали под пальцем.
export function visibleChips(keys, selected, widthOf, { rows, more, lead = [], width, gap }) {
  const box = { width, gap };
  if (countRows([...lead, ...keys.map(widthOf)], box) <= rows) return keys;
  const fit = (order) => {
    let n = order.length - 1;
    while (n > 1 && countRows([...lead, ...order.slice(0, n).map(widthOf), more + MORE_SLACK], box) > rows) n -= 1;
    return order.slice(0, n);
  };
  const visible = fit(keys);
  const hidden = keys.filter((k) => selected.has(k) && !visible.includes(k));
  if (!hidden.length) return visible;
  return fit([...hidden, ...keys.filter((k) => !hidden.includes(k))]);
}
