import { describe, it, expect } from 'vitest';
import { interestResult, percentFromResult } from './interest';

describe('проценты: процент ⇄ «станет»', () => {
  it('начисление и списание от модуля баланса', () => {
    expect(interestResult(10000, 5, 'add')).toBe(10500);
    expect(interestResult(10000, 5, 'subtract')).toBe(9500);
    expect(interestResult(-10000, 5, 'add')).toBe(-9500);
  });

  it('процент из «станет»', () => {
    expect(percentFromResult(10000, 10500)).toEqual({ percent: 5, mode: 'add' });
    expect(percentFromResult(10000, 9500)).toEqual({ percent: 5, mode: 'subtract' });
    expect(percentFromResult(0, 100)).toBeNull();
  });

  it('туда и обратно сходится до копейки', () => {
    const p = percentFromResult(123456.78, 130000);
    expect(interestResult(123456.78, p.percent, p.mode)).toBeCloseTo(130000, 2);
  });
});
