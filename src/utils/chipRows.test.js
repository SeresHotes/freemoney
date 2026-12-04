import { describe, expect, it } from 'vitest';
import { countRows, sortByUsage, visibleChips } from './chipRows';

describe('sortByUsage', () => {
  it('недавние важнее давних, при равенстве порядок прежний', () => {
    const cats = ['А', 'Б', 'В', 'Г'].map((name) => ({ name }));
    const tx = (category, date, n) => Array.from({ length: n }, () => ({ category, date }));
    const txs = [...tx('Б', '2025-01-01', 9), ...tx('Г', '2026-12-01', 2), ...tx('', '2026-12-01', 5)];
    expect(sortByUsage(cats, txs, '2026-12-04').map((c) => c.name)).toEqual(['Г', 'Б', 'А', 'В']);
  });
});

describe('countRows', () => {
  it('перенос с учётом промежутков', () => {
    expect(countRows([], { width: 100, gap: 10 })).toBe(0);
    expect(countRows([45, 45], { width: 100, gap: 10 })).toBe(1);
    expect(countRows([45, 46], { width: 100, gap: 10 })).toBe(2);
    expect(countRows([300, 20], { width: 100, gap: 10 })).toBe(2); // шире строки
  });
});

describe('visibleChips', () => {
  const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const box = { rows: 2, more: 28, width: 100, gap: 10 }; // по два чипа в строке
  const w = () => 45;
  it('всё помещается — показываем всё', () => {
    expect(visibleChips(keys.slice(0, 4), new Set(), w, box)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('не помещается — оставляем место под «Ещё N»', () => {
    expect(visibleChips(keys, new Set(), w, box)).toEqual(['a', 'b', 'c']);
    expect(visibleChips(keys, new Set(), w, { ...box, lead: [45] })).toEqual(['a', 'b']);
  });
  it('видимый выбранный остаётся на месте, скрытый встаёт первым', () => {
    expect(visibleChips(keys, new Set(['c']), w, box)).toEqual(['a', 'b', 'c']);
    expect(visibleChips(keys, new Set(['g']), w, box)).toEqual(['g', 'a', 'b']);
  });
});
