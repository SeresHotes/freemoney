// Поле «Курс» для useRateFields: «1 USD = [курс] RUB», кнопка «Восстановить
// курс» (рыночный на дату операции) и переворот направления. Сумма — не здесь:
// поля сумм формы рисуют сами (AmountInput), этот блок — только курс.
export default function RateField({ rf }) {
  const {
    amounts, edit, flip, loadRate, rateStatus, calcClass, calcHint, focusProps, rateBase, rateQuote,
  } = rf;
  return (
    <div className="field">
      <div className="field__label rate-field__head">
        <span>Курс{calcHint('rate')}</span>
        <button type="button" className="link-btn-inline" onClick={() => loadRate()} disabled={rateStatus === 'loading'}>
          {rateStatus === 'loading' ? 'Загружаю курс…' : '↻ Восстановить курс'}
        </button>
      </div>
      <div className="rate-row">
        <span className="rate-row__side">1 {rateBase} =</span>
        <input className={`field__input rate-row__input${calcClass('rate')}`} type="text" inputMode="decimal" placeholder="0" value={amounts.rate} onChange={(e) => edit('rate')(e.target.value)} {...focusProps('rate')} aria-label={`Курс: ${rateQuote} за 1 ${rateBase}`} />
        <span className="rate-row__side">{rateQuote}</span>
        <button type="button" className="rate-row__flip" onClick={flip} title="Перевернуть направление курса" aria-label="Перевернуть направление курса">⇄</button>
      </div>
      {rateStatus === 'error' && <span className="field__calc-hint">Курс недоступен — введите вручную</span>}
    </div>
  );
}
