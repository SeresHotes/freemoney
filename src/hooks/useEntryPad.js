import { useState } from 'react';
import { isExpression } from '../utils/calc';
import { padAmount, pressKey, toPad } from '../utils/calcPad';
import { lockedOrder } from '../utils/transferRate';

// Поле, которое набирается клавиатурой-калькулятором: строка («1200+350», «−240»)
// и её значение для формы (padAmount). Если значение поменяла сама форма
// (пересчёт по курсу, смена кошелька), показывается уже оно — в том же рендере.
export function usePadField(value, onChange) {
  const [typed, setTyped] = useState(() => ({ expr: toPad(value), source: value }));
  const expr = value === typed.source ? typed.expr : toPad(value);
  const set = (next) => {
    // Минус — обычный «-»: формы разбирают число через Number().
    const out = padAmount(next).replace('−', '-');
    setTyped({ expr: next, source: out });
    onChange(out);
  };
  return { expr, set, isExpr: isExpression(expr) };
}

// Клавиатура формы набирает одно из её полей. pads — { ключ: usePadField(…) }
// (набор ключей у формы постоянный), enabled — какие сейчас можно выбрать
// (остальные скрыты, например курс при одной валюте). Активное — нажатием.
export function useEntryPad(pads, { initial, enabled = Object.keys(pads) } = {}) {
  const [current, setCurrent] = useState(initial || enabled[0]);
  const target = enabled.includes(current) ? current : enabled[0];
  const pad = pads[target];
  // Пропсы для CalcPad: клавиши — в активное поле, «✓» — отправить форму.
  const padProps = ({ quick = null, formRef, disabled }) => ({
    onKey: (k) => pad.set(k === 'value' ? pressKey(pad.expr, 'value', quick?.value) : pressKey(pad.expr, k)),
    isExpr: pad.isExpr,
    onGo: () => (pad.isExpr ? pad.set(pressKey(pad.expr, '=')) : formRef.current?.requestSubmit()),
    quick,
    disabled,
  });
  return { pads, target, pick: setCurrent, pad, padProps };
}

// Замок курса (useRateFields): закреплён (по умолчанию) — суммы считаются друг
// из друга, открыт — правка суммы пересчитывает курс. Перед каждой правкой —
// очередь пересчёта под замок (lockedOrder, utils/transferRate.js).
export function useRateLock(rf) {
  const [locked, setLocked] = useState(true);
  const edit = (field) => (value) => {
    rf.setAmounts((st) => ({ ...st, order: lockedOrder(field, locked) }));
    rf.edit(field)(value);
  };
  // Рыночный курс — тоже закреплённый; пересчитается сумма, которую не набирают.
  const restore = (target) => {
    setLocked(true);
    rf.setAmounts((st) => ({ ...st, order: lockedOrder(target === 'rate' ? 'out' : target, true) }));
    rf.restoreRate();
  };
  return { locked, setLocked, toggle: () => setLocked((v) => !v), edit, restore };
}
