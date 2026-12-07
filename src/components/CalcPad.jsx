// Клавиатура-калькулятор (режим ввода «Калькулятор»), прижата к низу экрана.
// Логика клавиш — utils/calcPad.js. Большая клавиша справа: пока набрано
// выражение — «=» (свернуть в число), когда число готово — «✓» (сохранить).
// «Весь баланс» — подставить баланс кошелька (quick: { value, label } | null).
const ROWS = [
  ['7', '8', '9', '÷', '⌫'],
  ['4', '5', '6', '×', 'value'],
  ['1', '2', '3', '−'],
  [',', '0', '()', '+'],
];
const OPS = ['÷', '×', '−', '+'];

export default function CalcPad({ onKey, isExpr, onGo, quick, disabled }) {
  // Кнопки не забирают фокус: иначе на компьютере фокус уходит с формы.
  const keep = (e) => e.preventDefault();
  const label = (k) => {
    if (k === 'value') {
      return (
        <>
          <span className="calc-pad__small">Весь баланс</span>
          {quick && <span className="calc-pad__tiny">{quick.label}</span>}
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
          onClick={() => onKey(k)}
          disabled={k === 'value' && !quick}
          aria-label={k === '⌫' ? 'Стереть' : k === 'value' ? 'Весь баланс' : undefined}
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
