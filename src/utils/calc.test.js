import { describe, it, expect } from 'vitest';
import { evaluate, isExpression, formatResult } from './calc';

describe('evaluate', () => {
  it('простые числа, запятая и точка', () => {
    expect(evaluate('100')).toBe(100);
    expect(evaluate('12,5')).toBe(12.5);
    expect(evaluate('12.5')).toBe(12.5);
    expect(evaluate(',5')).toBe(0.5);
    expect(evaluate('1 000')).toBe(1000);
    expect(evaluate('1 000,5')).toBe(1000.5);
  });

  it('четыре действия и приоритет', () => {
    expect(evaluate('1200+350,5')).toBe(1550.5);
    expect(evaluate('1000 - 120')).toBe(880);
    expect(evaluate('3*450')).toBe(1350);
    expect(evaluate('900/4')).toBe(225);
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('10-4-3')).toBe(3);
    expect(evaluate('100/10/2')).toBe(5);
  });

  it('типографские и «клавиатурные» операторы', () => {
    expect(evaluate('1000 − 1')).toBe(999);
    expect(evaluate('3 × 4')).toBe(12);
    expect(evaluate('3 х 4')).toBe(12); // кириллическая «х»
    expect(evaluate('3x4')).toBe(12);
    expect(evaluate('12 ÷ 4')).toBe(3);
    expect(evaluate('12:4')).toBe(3);
  });

  it('скобки и унарный минус', () => {
    expect(evaluate('(1000-120)/2')).toBe(440);
    expect(evaluate('2*(3+4)')).toBe(14);
    expect(evaluate('-500')).toBe(-500);
    expect(evaluate('-500+100')).toBe(-400);
    expect(evaluate('5*-2')).toBe(-10);
    expect(evaluate('-(2+3)')).toBe(-5);
  });

  it('недописанное выражение прощается', () => {
    expect(evaluate('100+')).toBe(100);
    expect(evaluate('100 × ')).toBe(100);
    expect(evaluate('(100+50')).toBe(150);
    expect(evaluate('2*(3+')).toBe(6);
    expect(evaluate('100+(')).toBe(100);
  });

  it('мусор и деление на ноль — null', () => {
    expect(evaluate('')).toBe(null);
    expect(evaluate('   ')).toBe(null);
    expect(evaluate(null)).toBe(null);
    expect(evaluate('abc')).toBe(null);
    expect(evaluate('1.2.3')).toBe(null);
    expect(evaluate('1,000.5')).toBe(null);
    expect(evaluate('5/0')).toBe(null);
    expect(evaluate('5/(2-2)')).toBe(null);
    expect(evaluate('2+)')).toBe(null);
    expect(evaluate('2(3)')).toBe(null);
    expect(evaluate('*5')).toBe(null);
    expect(evaluate('.')).toBe(null);
    expect(evaluate('+')).toBe(null);
  });
});

describe('isExpression', () => {
  it('обычное число — не выражение', () => {
    expect(isExpression('')).toBe(false);
    expect(isExpression('100')).toBe(false);
    expect(isExpression('12,5')).toBe(false);
    expect(isExpression('-500')).toBe(false);
    expect(isExpression('1 000')).toBe(false);
  });
  it('с операторами или скобками — выражение', () => {
    expect(isExpression('100+5')).toBe(true);
    expect(isExpression('100+')).toBe(true);
    expect(isExpression('-5-5')).toBe(true);
    expect(isExpression('(5)')).toBe(true);
    expect(isExpression('abc')).toBe(true);
  });
});

describe('formatResult', () => {
  it('до копеек, без хвостовых нулей', () => {
    expect(formatResult(0.1 + 0.2)).toBe('0.3');
    expect(formatResult(100 / 3)).toBe('33.33');
    expect(formatResult(1550.5)).toBe('1550.5');
    expect(formatResult(-0.001)).toBe('0');
    expect(formatResult(null)).toBe('');
  });
});
