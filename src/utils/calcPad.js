// Клавиатура-калькулятор формы операции (режим «Калькулятор»): что делает
// нажатие клавиши с набранной строкой. Строка — то же, что понимает calc.js
// («1200+350», «−240», «3×(450+50)»); считает её evaluate.

import { evaluate, formatResult, isExpression } from './calc';

const OPS = ['+', '−', '×', '÷'];
const MAX_LEN = 40;

const last = (s) => s[s.length - 1] || '';
const isDigit = (ch) => /[0-9]/.test(ch);
const isOp = (ch) => OPS.includes(ch);
const openParens = (s) => (s.match(/\(/g) || []).length - (s.match(/\)/g) || []).length;
// Последнее число в строке (то, что сейчас набирается).
const tailNumber = (s) => (s.match(/[0-9,]*$/) || [''])[0];

// Число для вставки: «1550.5» → «1550,5» (так оно и набиралось бы).
export const padNumber = (n) => formatResult(n).replace('.', ',');

// Нажатие клавиши: '0'…'9', ',', '+', '−', '×', '÷', '()', '⌫', '='.
// value — число для вставки (клавиша «Весь баланс»: key 'value').
export function pressKey(expr, key, value) {
  const s = expr || '';
  const ch = last(s);
  if (key === '⌫') return s.slice(0, -1);
  if (key === '=') {
    if (!isExpression(s)) return s;
    const v = evaluate(s);
    return v == null ? s : padNumber(v).replace('-', '−');
  }
  if (key === 'value') {
    if (value == null || !Number.isFinite(value)) return s;
    const num = padNumber(value);
    // Ждёт числа («1000+», «(») — дописываем, иначе заменяем всё.
    return !s || isOp(ch) || ch === '(' ? s + num : num;
  }
  if (s.length >= MAX_LEN) return s;
  if (isDigit(key)) {
    if (ch === ')') return `${s}×${key}`;
    if (tailNumber(s) === '0') return s.slice(0, -1) + key; // «0» → «5», но «0,» → «0,5»
    return s + key;
  }
  if (key === ',') {
    if (tailNumber(s).includes(',')) return s;
    if (ch === ')') return `${s}×0,`;
    return isDigit(ch) ? `${s},` : `${s}0,`;
  }
  if (isOp(key)) {
    // В начале и после «(» — только знак минус (возврат, «(−5)»).
    if (!s || ch === '(') return key === '−' ? s + key : s;
    if (isOp(ch)) {
      // Одинокий минус в начале/после «(» другим действием не заменяем.
      const before = s.slice(0, -1);
      if (!before || last(before) === '(') return key === '−' ? s : before;
      return before + key;
    }
    if (ch === ',') return s.slice(0, -1) + key;
    return s + key;
  }
  if (key === '()') {
    if (isDigit(ch) || ch === ')' || ch === ',') return openParens(s) > 0 ? `${s})` : `${s}×(`;
    return `${s}(`;
  }
  return s;
}

// Что уходит в форму: простое число — как набрано («−240», «12,5»), выражение —
// его результат («1550»); недосчитываемое — ''.
export function padAmount(expr) {
  const s = expr || '';
  if (!isExpression(s)) return s;
  const v = evaluate(s);
  return v == null ? '' : formatResult(v);
}
