import { describe, it, expect } from 'vitest';
import { pressKey, padAmount, toPad, groupDigits } from './calcPad';

const type = (keys, start = '') => keys.reduce((s, k) => pressKey(s, k), start);

describe('pressKey', () => {
  it('цифры и запятая', () => {
    expect(type(['4', '5', '0'])).toBe('450');
    expect(type([',', '5'])).toBe('0,5');
    expect(type(['1', ',', '2', ',', '3'])).toBe('1,23');
    expect(type(['0', '5'])).toBe('5');
    expect(type(['0', ',', '5'])).toBe('0,5');
  });

  it('действия: замена висящего, минус в начале', () => {
    expect(type(['1', '+', '−'])).toBe('1−');
    expect(type(['+'])).toBe('');
    expect(type(['−', '2', '4', '0'])).toBe('−240');
    expect(type(['−', '+'])).toBe('');
    expect(type(['−', '−'])).toBe('−');
    expect(type(['1', ',', '+'])).toBe('1+');
  });

  it('скобки', () => {
    expect(type(['(', '1', '+', '2', '()', '×', '3'].map((k) => (k === '(' ? '()' : k)))).toBe('(1+2)×3');
    expect(type(['2', '()'])).toBe('2×(');
    expect(type(['()', '−', '5', '()'])).toBe('(−5)');
    expect(type(['()', '1', '()', '2'])).toBe('(1)×2');
  });

  it('«=» сворачивает выражение', () => {
    expect(type(['1', '2', '0', '0', '+', '3', '5', '0', '='])).toBe('1550');
    expect(type(['1', '0', '÷', '4', '='])).toBe('2,5');
    expect(type(['−', '2', '4', '0', '+', '4', '0', '='])).toBe('−200');
    expect(pressKey('450', '=')).toBe('450');
    expect(pressKey('1÷0', '=')).toBe('1÷0');
  });

  it('стирание и вставка числа', () => {
    expect(pressKey('450', '⌫')).toBe('45');
    expect(pressKey('1200+350', 'clear')).toBe('');
    expect(pressKey('', 'value', 143900)).toBe('143900');
    expect(pressKey('1000+', 'value', 99.5)).toBe('1000+99,5');
    expect(pressKey('450', 'value', 1000)).toBe('1000');
  });
});

describe('padAmount', () => {
  it('число как есть, выражение — результат', () => {
    expect(padAmount('12,5')).toBe('12,5');
    expect(padAmount('−240')).toBe('−240');
    expect(padAmount('1200+350')).toBe('1550');
    expect(padAmount('1200+')).toBe('1200');
    expect(padAmount('1÷0')).toBe('');
    expect(padAmount('')).toBe('');
  });
});

describe('toPad / groupDigits', () => {
  it('показ числа на калькуляторе', () => {
    expect(toPad('1250.5')).toBe('1250,5');
    expect(toPad('-200')).toBe('−200');
    expect(toPad(null)).toBe('');
    expect(groupDigits('143900+1200')).toBe('143\u2009900+1\u2009200');
    expect(groupDigits('12,5')).toBe('12,5');
    expect(groupDigits('1234,5678')).toBe('1\u2009234,5678');
  });
});
