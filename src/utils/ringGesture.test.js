import { describe, it, expect } from 'vitest';
import { headsToCenter, inCenter } from './ringGesture';

const g = { cx: 200, cy: 200, r0: 60 };

describe('жест к центру кольца', () => {
  it('центр — только отверстие кольца', () => {
    expect(inCenter({ x: 200, y: 145 }, g)).toBe(true);
    expect(inCenter({ x: 200, y: 135 }, g)).toBe(false);
    expect(inCenter({ x: 245, y: 245 }, g)).toBe(false); // угол квадрата, но не круг
  });
  it('прямо к центру (и с небольшим отклонением) — да', () => {
    const start = { x: 40, y: 200 };
    expect(headsToCenter(start, { x: 120, y: 200 }, g)).toBe(true);
    expect(headsToCenter(start, { x: 120, y: 230 }, g)).toBe(true);
  });
  it('вбок и наружу — нет, дрожание пальца — да', () => {
    const start = { x: 40, y: 200 };
    expect(headsToCenter(start, { x: 60, y: 280 }, g)).toBe(false);
    expect(headsToCenter(start, { x: 10, y: 200 }, g)).toBe(false);
    expect(headsToCenter(start, { x: 35, y: 204 }, g)).toBe(true);
  });
});
