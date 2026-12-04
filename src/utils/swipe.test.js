import { describe, expect, it } from 'vitest';
import { swipeAxis, swipeOffset, settleSwipe, SWIPE_SLOP } from './swipe';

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
  it('вправо дальше закрытого не едет', () => {
    expect(swipeOffset(40, 88)).toBe(0);
  });
  it('в пределах кнопок — за пальцем', () => {
    expect(swipeOffset(-50, 88)).toBe(-50);
    expect(swipeOffset(-88, 88)).toBe(-88);
  });
  it('за кнопками — резинка', () => {
    expect(swipeOffset(-188, 88)).toBe(-113);
  });
});

describe('settleSwipe', () => {
  const actionsW = 88;
  it('меньше половины кнопки — закрыть, больше — открыть', () => {
    expect(settleSwipe({ actionsW, offset: -30 })).toBe('closed');
    expect(settleSwipe({ actionsW, offset: -50 })).toBe('open');
  });
  it('бросок решает направление', () => {
    expect(settleSwipe({ actionsW, offset: -20, velocity: -0.6 })).toBe('open');
    expect(settleSwipe({ actionsW, offset: -80, velocity: 0.6 })).toBe('closed');
  });
  it('сколько ни тяни — только открывает кнопки', () => {
    expect(settleSwipe({ actionsW, offset: -360 })).toBe('open');
    expect(settleSwipe({ actionsW, offset: -360, velocity: -3 })).toBe('open');
  });
});
