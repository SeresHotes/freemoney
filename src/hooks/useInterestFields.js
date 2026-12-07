import { useState } from 'react';
import { interestResult, percentFromResult } from '../utils/interest';

const parse = (s) => Number(String(s ?? '').replace(',', '.'));
const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const pctFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });

// Два связанных поля процентов: «%» и «станет» (баланс после операции) от
// баланса base. Правят одно — второе считается; последнее набранное и
// остаётся, когда base меняется (другая дата, кошелёк). Набрали «станет» —
// направление (начислить/списать) следует за ним.
export function useInterestFields(base, { percent = '', mode = 'add' } = {}) {
  const [state, setState] = useState({ last: 'percent', percent, result: '', mode });
  let percentStr;
  let resultStr;
  let curMode = state.mode;
  if (state.last === 'percent') {
    percentStr = state.percent;
    resultStr = String(state.percent).trim() !== '' && Number.isFinite(parse(state.percent))
      ? fmt(interestResult(base, parse(state.percent), state.mode)) : '';
  } else {
    resultStr = state.result;
    const r = String(state.result).trim() !== '' ? percentFromResult(base, parse(state.result)) : null;
    percentStr = r ? String(r.percent) : '';
    if (r) curMode = r.mode;
  }
  const rate = parse(percentStr) || 0;
  const amount = Math.abs((base * rate) / 100);
  return {
    last: state.last,
    percentStr,
    resultStr,
    mode: curMode,
    rate,
    amount,
    setPercent: (v) => setState((s) => ({ ...s, last: 'percent', percent: v, mode: curMode })),
    setResult: (v) => setState((s) => ({ ...s, last: 'result', result: v })),
    // Сменили направление руками — держим процент, «станет» пересчитается.
    setMode: (m) => setState({ last: 'percent', percent: percentStr, result: '', mode: m }),
    formatPercent: (p) => {
      const n = parse(p.expr);
      return Number.isFinite(n) && p.expr !== '' ? pctFmt.format(n) : (p.expr || '0');
    },
  };
}
