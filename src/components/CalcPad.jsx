import { useEffect, useRef } from 'react';

// Клавиатура-калькулятор форм операций, прижата к низу экрана.
// Логика клавиш — utils/calcPad.js. Большая клавиша справа: пока набрано
// выражение — «=» (свернуть в число), когда число готово — «✓» (сохранить).
// ⌫ — стереть символ, удержание ⌫ — стереть всё (onKey('clear')).
// Быстрая клавиша — подставить число: quick = { title, label, value } | null
// («Весь баланс» с суммой под ним, «Весь долг», «Баланс на дату»…).
const ROWS = [
  ['7', '8', '9', '÷', '⌫'],
  ['4', '5', '6', '×', 'value'],
  ['1', '2', '3', '−'],
  [',', '0', '()', '+'],
];
const OPS = ['÷', '×', '−', '+'];
const HOLD_MS = 450;

// Физическая клавиатура (компьютер): клавиша → клавиша калькулятора.
const KEYMAP = {
  '+': '+', '-': '−', '*': '×', x: '×', '/': '÷', ':': '÷', ',': ',', '.': ',',
  '(': '()', ')': '()', Backspace: '⌫', Escape: 'clear', Delete: 'clear',
};
const isTyping = (el) => Boolean(el?.matches?.('input, textarea, select, [contenteditable="true"]'));

export default function CalcPad({ onKey, isExpr, onGo, quick, disabled }) {
  // Кнопки не забирают фокус: иначе на компьютере фокус уходит с формы.
  const keep = (e) => e.preventDefault();

  // Удержание ⌫: по таймеру стираем всё, а клик после отпускания пропускаем.
  const holdTimer = useRef(null);
  const held = useRef(false);
  const holdStart = () => {
    held.current = false;
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      held.current = true;
      onKey('clear');
      navigator.vibrate?.(15);
    }, HOLD_MS);
  };
  const holdEnd = () => clearTimeout(holdTimer.current);
  const erase = () => {
    if (held.current) { held.current = false; return; }
    onKey('⌫');
  };

  // С физической клавиатуры — те же клавиши, Enter / = — «=» или «✓». Пока
  // курсор в текстовом поле (заметка) или открыта шторка, клавиши не перехватываем.
  const live = useRef({ onKey, onGo, disabled });
  live.current = { onKey, onGo, disabled };
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('.wallet-sheet, dialog.confirm[open]')) return;
      const cur = live.current;
      if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        if (!cur.disabled) cur.onGo();
        return;
      }
      const k = /^[0-9]$/.test(e.key) ? e.key : KEYMAP[e.key];
      if (!k) return;
      e.preventDefault();
      cur.onKey(k);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const label = (k) => {
    if (k === 'value') {
      return (
        <>
          <span className="calc-pad__small">{quick?.title || 'Весь баланс'}</span>
          {quick?.label && <span className="calc-pad__tiny">{quick.label}</span>}
        </>
      );
    }
    return k === '()' ? '( )' : k;
  };
  const cls = (k) => {
    if (OPS.includes(k)) return ' calc-pad__key--op';
    if (k === '⌫' || k === '()') return ' calc-pad__key--fn';
    if (k === 'value') return ' calc-pad__key--value';
    return '';
  };
  return (
    <div className="calc-pad" role="group" aria-label="Калькулятор">
      {ROWS.flat().map((k) => (
        <button
          type="button"
          key={k}
          className={`calc-pad__key${cls(k)}`}
          onMouseDown={keep}
          onClick={k === '⌫' ? erase : () => onKey(k)}
          {...(k === '⌫' ? {
            onPointerDown: holdStart,
            onPointerUp: holdEnd,
            onPointerLeave: holdEnd,
            onPointerCancel: holdEnd,
            onContextMenu: (e) => e.preventDefault(),
            title: 'Удерживайте, чтобы стереть всё',
          } : {})}
          disabled={k === 'value' && !quick}
          aria-label={k === '⌫' ? 'Стереть' : k === 'value' ? (quick?.title || 'Весь баланс') : undefined}
        >
          {label(k)}
        </button>
      ))}
      <button
        type="button"
        className={`calc-pad__key calc-pad__go${isExpr ? '' : ' calc-pad__go--save'}`}
        onMouseDown={keep}
        onClick={onGo}
        disabled={disabled}
        aria-label={isExpr ? 'Посчитать' : 'Сохранить'}
      >
        {isExpr ? '=' : '✓'}
      </button>
    </div>
  );
}
