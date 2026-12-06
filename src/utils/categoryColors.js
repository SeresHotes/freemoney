// Цвет категории: хранится в самой категории (поле color, '#rrggbb') и рисует её
// на графиках и иконке. Палитра выбора — 12 тонов по 5 оттенков и серая шкала от
// белого до чёрного.
import { CATEGORY_COLORS } from './chartColors';

// Тона по кругу спектра + коричневый, по 5 оттенков от светлого к тёмному (Tailwind 300–700).
const HUES = [
  ['#fca5a5', '#f87171', '#ef4444', '#dc2626', '#b91c1c'], // красный
  ['#fdba74', '#fb923c', '#f97316', '#ea580c', '#c2410c'], // оранжевый
  ['#fcd34d', '#fbbf24', '#f59e0b', '#d97706', '#b45309'], // янтарный
  ['#bef264', '#a3e635', '#84cc16', '#65a30d', '#4d7c0f'], // лаймовый
  ['#86efac', '#4ade80', '#22c55e', '#16a34a', '#15803d'], // зелёный
  ['#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e'], // бирюзовый
  ['#67e8f9', '#22d3ee', '#06b6d4', '#0891b2', '#0e7490'], // голубой
  ['#93c5fd', '#60a5fa', '#3b82f6', '#2563eb', '#1d4ed8'], // синий
  ['#a5b4fc', '#818cf8', '#6366f1', '#4f46e5', '#4338ca'], // индиго
  ['#d8b4fe', '#c084fc', '#a855f7', '#9333ea', '#7e22ce'], // фиолетовый
  ['#f9a8d4', '#f472b6', '#ec4899', '#db2777', '#be185d'], // розовый
  ['#d6b99a', '#b08968', '#8d6e4f', '#6f5238', '#54402b'], // коричневый
];
// В сетке столбец — тон, строка — оттенок; серая шкала — отдельной строкой.
export const PALETTE_COLUMNS = HUES.length;
export const HUE_COLORS = [0, 1, 2, 3, 4].flatMap((shade) => HUES.map((h) => h[shade]));
export const GRAY_COLORS = ['#ffffff', '#f3f4f6', '#e5e7eb', '#d1d5db', '#9ca3af', '#6b7280', '#4b5563', '#374151', '#27303f', '#1f2937', '#111827', '#000000'];
export const COLOR_PALETTE = [...HUE_COLORS, ...GRAY_COLORS];
// Средние (400) тона — вторая очередь для случайного выбора после цветов графиков.
const MID_TONES = HUES.map((h) => h[1]);

const HEX = /^#[0-9a-f]{6}$/i;
export const isColor = (v) => typeof v === 'string' && HEX.test(v);

const rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

// Ближайший цвет палитры — для цветов, выбранных до её смены (или пришедших
// извне). Данные не меняет: им подсвечивается выбор в палитре.
export function nearestColor(color) {
  if (!isColor(color)) return null;
  const c = color.toLowerCase();
  if (COLOR_PALETTE.includes(c)) return c;
  const [r, g, b] = rgb(c);
  let best = COLOR_PALETTE[0];
  let bestD = Infinity;
  for (const p of COLOR_PALETTE) {
    const [r2, g2, b2] = rgb(p);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

// Цвета графиков, приведённые к палитре, — первая очередь для новой категории.
const CHART_TONES = [...new Set(CATEGORY_COLORS.map(nearestColor))];

// Относительная яркость (WCAG).
function luminance(color) {
  const [r, g, b] = rgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Цвет текста поверх заливки: тёмный на светлой, белый на тёмной.
export const inkOn = (color) => (isColor(color) && luminance(color) > 0.18 ? '#0f172a' : '#ffffff');

// Цвет почти сливается с тёмным фоном приложения (чёрный, тёмно-серые): иконки
// и сегменты такого цвета рисуются со светлой обводкой.
export const lowContrast = (color) => isColor(color) && luminance(color) < 0.07;

// Случайный цвет для новой категории: сперва из ещё не занятых цветов графиков,
// потом из незанятых средних тонов, затем — всех тонов; если всё занято — любой.
export function pickColor(used = [], rnd = Math.random) {
  const taken = new Set(used.filter(isColor).map((c) => c.toLowerCase()));
  const pool = [CHART_TONES, MID_TONES, HUE_COLORS]
    .map((list) => list.filter((c) => !taken.has(c)))
    .find((list) => list.length) || HUE_COLORS;
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}

// Категориям без цвета (старые данные) раздать цвета, не повторяя занятые.
// Возвращает [{ id, color }] только для тех, кому цвет назначен.
export function assignMissingColors(categories, rnd = Math.random) {
  const used = categories.map((c) => c.color).filter(isColor);
  const assigned = [];
  for (const c of categories) {
    if (isColor(c.color)) continue;
    const color = pickColor(used, rnd);
    used.push(color);
    assigned.push({ id: c.id, color });
  }
  return assigned;
}

// id SVG-фильтра тонировки иконки в цвет (см. components/CategoryTints.jsx).
export const tintId = (color) => `tint-${color.slice(1).toLowerCase()}`;
export const tintFilter = (color) => (isColor(color) ? `url(#${tintId(color)})` : undefined);
// Светлая обводка иконки (см. CategoryTints) — для цветов, сливающихся с фоном.
export const EDGE_FILTER_ID = 'cat-edge';
