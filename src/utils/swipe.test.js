import { describe, expect, it } from 'vitest';
import { swipeAxis, swipeOffset, settleSwipe, fullSwipeAt, SWIPE_SLOP } from './swipe';

describe('swipeAxis', () => {
  it('до порога — ещё не решено (тап)', () => {
    expect(swipeAxis(0, 0)).toBe(null);
    expect(swipeAxis(SWIPE_SLOP - 1, -(SWIPE_SLOP - 1))).toBe(null);
  });
  it('горизонтальный жест', () => {
    expect(swipeAxis(-30, 4)).toBe('x');
    expect(swipeAxis(25, -10)).toBe('x');
  });
  it('вертикальный и диагональный — прокрутка', () => {
    expect(swipeAxis(2, 30)).toBe('y');
    expect(swipeAxis(-20, 20)).toBe('y');
    expect(swipeAxis(-14, 10)).toBe('y'); // 14 < 10·1.5
  });
});

describe('swipeOffset', () => {
  const o = { actionsW: 88, width: 360, full: false };
  it('вправо дальше закрытого не едет', () => {
    expect(swipeOffset(40, o)).toBe(0);
  });
  it('в пределах кнопок — за пальцем', () => {
    expect(swipeOffset(-50, o)).toBe(-50);
    expect(swipeOffset(-88, o)).toBe(-88);
  });
  it('за кнопками без длинного свайпа — резинка', () => {
    expect(swipeOffset(-188, o)).toBe(-113);
  });
  it('с длинным свайпом — до края строки', () => {
    expect(swipeOffset(-200, { ...o, full: true })).toBe(-200);
    expect(swipeOffset(-500, { ...o, full: true })).toBe(-360);
  });
});

describe('settleSwipe', () => {
  const o = { actionsW: 88, width: 360 };
  it('меньше половины кнопки — закрыть, больше — открыть', () => {
    expect(settleSwipe({ ...o, offset: -30 })).toBe('closed');
    expect(settleSwipe({ ...o, offset: -50 })).toBe('open');
  });
  it('бросок решает направление', () => {
    expect(settleSwipe({ ...o, offset: -20, velocity: -0.6 })).toBe('open');
    expect(settleSwipe({ ...o, offset: -80, velocity: 0.6 })).toBe('closed');
  });
  it('длинный свайп — только если разрешён и дотянули до порога', () => {
    const at = fullSwipeAt(360, 88);
    expect(at).toBeCloseTo(198);
    expect(settleSwipe({ ...o, offset: -(at + 1), full: true })).toBe('full');
    expect(settleSwipe({ ...o, offset: -(at - 1), full: true })).toBe('open');
    expect(settleSwipe({ ...o, offset: -300, full: false })).toBe('open');
  });
  it('две кнопки на узком экране: порог не дальше 3/4 строки', () => {
    expect(fullSwipeAt(328, 200)).toBeCloseTo(246);
    expect(fullSwipeAt(358, 200)).toBeCloseTo(268.5);
  });
  it('быстрый бросок не выполняет действие сам по себе', () => {
    expect(settleSwipe({ ...o, offset: -100, velocity: -3, full: true })).toBe('open');
  });
});
