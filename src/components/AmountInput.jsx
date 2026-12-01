import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { evaluate, isExpression, formatResult, prettyNumber } from '../utils/calc';
import { formatAmount } from '../utils/currencies';

// Кнопки калькулятора над системной клавиатурой: на телефоне inputMode="decimal"
// даёт только цифры, поэтому операторы — свои. Вставляются в позицию курсора.
const KEYS = [
  { label: '+', insert: '+' },
  { label: '−', insert: '−' },
  { label: '×', insert: '×' },
  { label: '÷', insert: '÷' },
  { label: '(', insert: '(' },
  { label: ')', insert: ')' },
];

// Выражение ждёт следующего числа (пусто, оператор или «(» в конце)?
const wantsOperand = (text) => /(^|[-+−–—*×·xXхХ/÷:(])\s*$/.test(text);

// Поле суммы с калькулятором и «быстрыми суммами».
//
// Самодостаточное: снаружи — обычные value/onChange со строкой-числом, как у
// прежних <input>. Простое число («1250,5») уходит в форму как есть, символ в
// символ. Если набрано выражение («1200+350», «3×450») — поле показывает его и
// результат, а в onChange отдаёт уже посчитанное число («1550»); мусор и деление
// на ноль отдают '' (форма скажет «введите сумму», но не сломается). При уходе
// из поля или по «=» выражение сворачивается в результат.
//
// Пока поле в фокусе, под ним панель: операторы + − × ÷ ( ) = и чипы
// quickAmounts ([{ label, value, currency?, approx? }]) — тап подставляет сумму
// (или дописывает её в выражение, если оно ждёт числа: «1000 + [баланс]»).
// `trailing` — элемент справа от поля в той же строке (например, выбор валюты).
export default function AmountInput({
  value,
  onChange,
  quickAmounts = [],
  trailing = null,
  className = 'field__input field__input--amount',
  placeholder = '0',
  onFocus: onFocusProp,
  onBlur: onBlurProp,
  ...rest
}) {
  const inputRef = useRef(null);
  const [expr, setExpr] = useState(value ?? '');
  const [focused, setFocused] = useState(false);
  // Последнее значение, отданное наружу: если value пришло другое — его
  // поменяла форма (пересчёт, смена кошелька) и выражение надо сбросить.
  const emitted = useRef(value ?? '');
  const caret = useRef(null);
  const exprRef = useRef(expr);
  exprRef.current = expr;
  // Уход из поля обрабатываем с задержкой: панель и строка «= …» при этом
  // исчезают, вёрстка сдвигается вверх — и тап по «Сохранить» (который и увёл
  // фокус) промахнулся бы мимо кнопки. Ждём, пока палец/кнопка мыши отпущены
  // и клик дошёл до цели.
  const pointerDown = useRef(false);
  const blurTimer = useRef(null);
  const blurPending = useRef(false);

  useEffect(() => {
    const v = value ?? '';
    if (v !== emitted.current) {
      emitted.current = v;
      setExpr(v);
    }
  }, [value]);

  const scheduleBlur = () => {
    blurPending.current = false;
    clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => finishBlur.current?.(), 150);
  };

  useEffect(() => {
    const down = () => { pointerDown.current = true; };
    const up = () => {
      pointerDown.current = false;
      if (blurPending.current) scheduleBlur();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      clearTimeout(blurTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (caret.current == null || !inputRef.current) return;
    inputRef.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [expr]);

  const update = (text) => {
    setExpr(text);
    const out = isExpression(text) ? formatResult(evaluate(text)) : text;
    if (out !== emitted.current) {
      emitted.current = out;
      onChange(out);
    }
  };

  const collapse = () => {
    const cur = exprRef.current;
    if (!isExpression(cur)) return;
    const v = evaluate(cur);
    if (v == null) return; // ошибку оставляем на виду — пусть поправят
    const out = formatResult(v);
    setExpr(out);
    if (out !== emitted.current) {
      emitted.current = out;
      onChange(out);
    }
  };

  // Через ref — таймер и обработчик pointerup видят свежие onChange/выражение.
  const finishBlur = useRef(null);
  finishBlur.current = () => {
    setFocused(false);
    collapse();
  };
  // Внешние onFocus/onBlur (форма следит, какое поле в фокусе) — вызываем
  // вдобавок к своим, а не вместо них.
  const onBlur = (e) => {
    if (pointerDown.current) blurPending.current = true;
    else scheduleBlur();
    onBlurProp?.(e);
  };
  const onFocus = (e) => {
    blurPending.current = false;
    clearTimeout(blurTimer.current);
    setFocused(true);
    onFocusProp?.(e);
  };

  const insert = (piece) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? expr.length;
    const end = el?.selectionEnd ?? expr.length;
    const next = expr.slice(0, start) + piece + expr.slice(end);
    caret.current = start + piece.length;
    update(next);
  };

  const pickQuick = (n) => {
    const s = formatResult(n);
    if (isExpression(expr) && wantsOperand(expr)) update(expr + s);
    else {
      caret.current = s.length;
      update(s);
    }
  };

  // Кнопки панели не должны забирать фокус: иначе поле теряет фокус, панель
  // прячется, а на телефоне закрывается клавиатура.
  const keepFocus = (e) => e.preventDefault();

  const showExpr = isExpression(expr);
  const result = showExpr ? evaluate(expr) : null;
  const chips = quickAmounts.filter((q) => Number.isFinite(q?.value));

  return (
    <div className="amount-input">
      <div className="amount-input__row">
        <input
          ref={inputRef}
          className={className}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          value={expr}
          onChange={(e) => update(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          {...rest}
        />
        {trailing}
      </div>
      {showExpr && (
        <div className={`amount-input__result${result == null ? ' amount-input__result--error' : ''}`}>
          {result == null ? 'не получается посчитать' : `= ${prettyNumber(result)}`}
        </div>
      )}
      {focused && (
        <div className="amount-input__panel">
          <div className="amount-input__keys">
            {KEYS.map((k) => (
              <button
                type="button"
                key={k.label}
                className="amount-input__key"
                onMouseDown={keepFocus}
                onClick={() => insert(k.insert)}
              >
                {k.label}
              </button>
            ))}
            <button
              type="button"
              className="amount-input__key amount-input__key--eq"
              onMouseDown={keepFocus}
              onClick={collapse}
              disabled={!showExpr || result == null}
            >
              =
            </button>
          </div>
          {chips.length > 0 && (
            <div className="amount-input__quick">
              {chips.map((q) => (
                <button
                  type="button"
                  key={q.label}
                  className="tag-chip tag-chip--pick amount-input__chip"
                  onMouseDown={keepFocus}
                  onClick={() => pickQuick(q.value)}
                >
                  {q.label} · {q.approx ? '≈ ' : ''}{q.currency ? formatAmount(q.value, q.currency) : prettyNumber(q.value)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
