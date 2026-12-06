import { describe, expect, it } from 'vitest';
import { CATEGORY_COLORS } from './chartColors';
import {
  COLOR_PALETTE, GRAY_COLORS, HUE_COLORS, PALETTE_COLUMNS,
  assignMissingColors, inkOn, isColor, lowContrast, nearestColor, pickColor,
} from './categoryColors';

describe('COLOR_PALETTE', () => {
  it('12 тонов по 5 оттенков и серая шкала из 12 — 72 разных цвета', () => {
    expect(PALETTE_COLUMNS).toBe(12);
    expect(HUE_COLORS).toHaveLength(60);
    expect(GRAY_COLORS).toHaveLength(12);
    expect(new Set(COLOR_PALETTE).size).toBe(72);
    expect(COLOR_PALETTE.every(isColor)).toBe(true);
  });
  it('серая шкала — от белого до чёрного', () => {
    expect(GRAY_COLORS[0]).toBe('#ffffff');
    expect(GRAY_COLORS.at(-1)).toBe('#000000');
  });
});

describe('nearestColor', () => {
  it('цвет палитры — он сам (без учёта регистра)', () => {
    expect(nearestColor('#60a5fa')).toBe('#60a5fa');
    expect(nearestColor('#60A5FA')).toBe('#60a5fa');
  });
  it('цвет не из палитры — ближайший из неё', () => {
    expect(nearestColor('#fde047')).toBe('#fcd34d'); // старый жёлтый
    expect(nearestColor('#64748b')).toBe('#6b7280'); // старый серо-синий
    expect(nearestColor('#fefefe')).toBe('#ffffff');
    for (const c of CATEGORY_COLORS) expect(COLOR_PALETTE).toContain(nearestColor(c));
  });
  it('не цвет — null', () => {
    expect(nearestColor('')).toBe(null);
    expect(nearestColor(undefined)).toBe(null);
  });
});

describe('inkOn / lowContrast', () => {
  it('текст: тёмный на светлом, белый на тёмном', () => {
    expect(inkOn('#ffffff')).toBe('#0f172a');
    expect(inkOn('#fcd34d')).toBe('#0f172a');
    expect(inkOn('#000000')).toBe('#ffffff');
    expect(inkOn('#1d4ed8')).toBe('#ffffff');
  });
  it('обводка нужна только цветам, сливающимся с тёмным фоном', () => {
    for (const c of ['#000000', '#111827', '#1f2937', '#27303f', '#374151', '#54402b']) expect(lowContrast(c)).toBe(true);
    for (const c of ['#ffffff', '#4b5563', '#4338ca', '#60a5fa', '#fcd34d']) expect(lowContrast(c)).toBe(false);
    expect(lowContrast('var(--accent)')).toBe(false);
  });
});

describe('pickColor', () => {
  const chartTones = [...new Set(CATEGORY_COLORS.map(nearestColor))];
  it('сначала берёт незанятые цвета графиков (приведённые к палитре)', () => {
    const used = chartTones.slice(0, -1);
    expect(pickColor(used)).toBe(chartTones.at(-1));
  });
  it('когда цвета графиков заняты — незанятые тона палитры', () => {
    const c = pickColor(chartTones);
    expect(HUE_COLORS).toContain(c);
    expect(chartTones).not.toContain(c);
  });
  it('случайно не выбирает белый, чёрный и серые', () => {
    for (let i = 0; i < 50; i++) expect(GRAY_COLORS).not.toContain(pickColor(chartTones));
  });
  it('всё занято — любой тон палитры', () => {
    expect(HUE_COLORS).toContain(pickColor(COLOR_PALETTE, () => 0.999));
  });
});

describe('assignMissingColors', () => {
  it('раздаёт цвета только категориям без цвета, без повторов', () => {
    const cats = [
      { id: 'a', color: CATEGORY_COLORS[0] },
      { id: 'b' },
      { id: 'c', color: 'не цвет' },
      { id: 'd', color: '' },
    ];
    const res = assignMissingColors(cats);
    expect(res.map((r) => r.id)).toEqual(['b', 'c', 'd']);
    const all = [CATEGORY_COLORS[0], ...res.map((r) => r.color)];
    expect(new Set(all).size).toBe(all.length);
    expect(res.every((r) => isColor(r.color))).toBe(true);
  });
});
