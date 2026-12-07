import { useState } from 'react';

const parse = (s) => Number(String(s ?? '').replace(',', '.'));
const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');

// Два связанных поля корректировки: «±» (изменение) и «итог» от баланса base.
// Правят одно — второе считается; последнее набранное остаётся, когда base
// меняется (другая дата или кошелёк).
export function useAdjustFields(base, initialChange = '0') {
  const [st, setSt] = useState({ last: 'change', value: initialChange });
  const n = parse(st.value);
  const ok = String(st.value).trim() !== '' && Number.isFinite(n);
  return {
    last: st.last,
    changeStr: st.last === 'change' ? st.value : (ok ? fmt(n - base) : ''),
    finalStr: st.last === 'final' ? st.value : (ok ? fmt(base + n) : ''),
    setChange: (v) => setSt({ last: 'change', value: v }),
    setFinal: (v) => setSt({ last: 'final', value: v }),
    reset: () => setSt({ last: 'change', value: '0' }),
  };
}
