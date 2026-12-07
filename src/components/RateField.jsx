// Поле «Курс» для useRateFields: «1 USD = [курс] RUB», кнопка «Восстановить
// курс» (рыночный на дату операции) и переворот направления. Сумма — не здесь:
// поля сумм формы рисуют сами (AmountInput), этот блок — только курс.
// Под курсом — откуда он: «курс на ДД.ММ» (рыночный, следует за датой) или
// «вручную» (смена даты не трогает).
// input — своё поле курса вместо <input> (режим «Калькулятор»: поле-экран для CalcPad).
export default function RateField({ rf, input = null }) {
  const {
    amounts, edit, flip, restoreRate, rateStatus, rateSource, rateError, calcClass, calcHint, focusProps, rateBase, rateQuote,
  } = rf;
  return (
    <div className="field">
      <div className="field__label rate-field__head">
        <span>Курс{calcHint('rate')}</span>
        <button type="button" className="link-btn-inline" onClick={restoreRate} disabled={rateStatus === 'loading'}>
          {rateStatus === 'loading' ? 'Загружаю курс…' : '↻ Восстановить курс'}
        </button>
      </div>
      <div className="rate-row">
        <span className="rate-row__side">1 {rateBase} =</span>
        {input || <input className={`field__input rate-row__input${calcClass('rate')}`} type="text" inputMode="decimal" placeholder="0" value={amounts.rate} onChange={(e) => edit('rate')(e.target.value)} {...focusProps('rate')} aria-label={`Курс: ${rateQuote} за 1 ${rateBase}`} />}
        <span className="rate-row__side">{rateQuote}</span>
        <button type="button" className="rate-row__flip" onClick={flip} title="Перевернуть направление курса" aria-label="Перевернуть направление курса">⇄</button>
      </div>
      {rateError
        ? <span className="field__calc-hint rate-field__note rate-field__note--error">{rateError}</span>
        : rateSource && <span className="muted rate-field__note">{rateSource}</span>}
    </div>
  );
}
