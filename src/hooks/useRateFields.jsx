import { useEffect, useRef, useState } from 'react';
import { getRate } from '../api/rates';
import {
  applyRate, editField, flipRate, initialState, INITIAL_ORDER, targetFor,
} from '../utils/transferRate';

// Три связанных поля «сумма в валюте from» (out) — «курс» — «сумма в валюте to»
// (in) для форм с двумя валютами: перевод, расход/доход в чужой валюте, долг.
// Сама логика очереди пересчёта — чистые функции utils/transferRate.js; здесь —
// состояние формы, подгрузка рыночного курса и подсветка пересчитываемого поля.
//
// from / to — коды валют; date — дата операции (курс на неё, см. getRate).
// ready — форма заполнена (при правке — из сохранённой операции); до этого
// курс не грузим. keepFirstPair — первая пара валют пришла из сохранённой
// операции: курс уже посчитан из её сумм, рыночный не подставляем.
// resetOrderOnPairChange — при смене пары пересчитывать именно in (сумма out —
// главная, её ввёл пользователь), а не то, что правилось давнее.
export function useRateFields({
  from, to, date, initial, ready = true, keepFirstPair = false, resetOrderOnPairChange = false,
}) {
  const [amounts, setAmounts] = useState(initial ?? initialState);
  const [focused, setFocused] = useState(null);
  const [rateStatus, setRateStatus] = useState(''); // '' | 'loading' | 'error'

  const different = Boolean(from && to && from !== to);
  const cur = { from, to };
  const pair = from && to ? `${from}>${to}` : '';

  // Правка поля: AmountInput отдаёт уже посчитанное число (или текст как есть).
  const edit = (field) => (value) => setAmounts((s) => editField(s, field, value, cur));

  // Подгрузить рыночный курс и поставить его как правку курса. Устаревший ответ
  // (пару успели сменить или нажали ещё раз) отбрасываем. getRate сам берёт
  // текущий курс на сегодня/будущее и последний известный, если архивного нет.
  const rateReq = useRef(0);
  const loadRate = async (opts) => {
    if (!from || !to) return;
    const req = ++rateReq.current;
    const pairCur = { from, to };
    setRateStatus('loading');
    const rate = await getRate(from, to, date);
    if (req !== rateReq.current) return;
    if (rate == null) { setRateStatus('error'); return; }
    setRateStatus('');
    setAmounts((s) => applyRate(s, rate, pairCur, opts));
  };

  // Смена пары валют: курс прежней пары не годится — ставим рыночный (та же
  // валюта — 1).
  const pairRef = useRef(null);
  useEffect(() => {
    if (!ready || !pair) return;
    const first = pairRef.current === null;
    if (pairRef.current === pair) return;
    pairRef.current = pair;
    if (first && keepFirstPair) return;
    if (resetOrderOnPairChange) setAmounts((s) => ({ ...s, order: [...INITIAL_ORDER] }));
    if (!different) {
      rateReq.current++;
      setRateStatus('');
      setAmounts((s) => applyRate(s, 1, cur, { resetDirection: true }));
      return;
    }
    loadRate({ resetDirection: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pair]);

  // Что пересчитается: при правке поля в фокусе — давнее из двух других, без
  // фокуса — самое давнее вообще. Подсвечиваем, только когда валюты разные.
  const calcField = focused ? targetFor(amounts.order, focused) : amounts.order[0];
  const calcClass = (field) => (different && calcField === field ? ' field__input--calc' : '');
  const calcHint = (field) => (different && calcField === field
    ? <span className="field__calc-hint"> · пересчитается</span>
    : null);
  const focusProps = (field) => ({ onFocus: () => setFocused(field), onBlur: () => setFocused(null) });

  return {
    amounts,
    setAmounts,
    edit,
    flip: () => setAmounts(flipRate),
    loadRate,
    rateStatus,
    different,
    calcClass,
    calcHint,
    focusProps,
    // Курс в показываемом направлении: «1 rateBase = [курс] rateQuote».
    rateBase: amounts.inverted ? to : from,
    rateQuote: amounts.inverted ? from : to,
  };
}
