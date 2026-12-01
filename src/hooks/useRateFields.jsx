import { useEffect, useRef, useState } from 'react';
import { getRateInfo } from '../api/rates';
import {
  applyLoadedRate, applyRate, createRequestGate, editField, flipRate, initialState, INITIAL_ORDER,
  rateReloadReason, rateSourceLabel, shortDate, targetFor,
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
//
// Курс в режиме 'auto' следует за датой: сменили дату — подгружается рыночный
// курс на неё и пересчитывается давнее из двух сумм. Курс 'manual' (введён
// руками, пересчитан из сумм, из сохранённой операции) смена даты не трогает.
// Решение — rateReloadReason, гонки ответов — createRequestGate (transferRate.js).
export function useRateFields({
  from, to, date, initial, ready = true, keepFirstPair = false, resetOrderOnPairChange = false,
}) {
  const [amounts, setAmounts] = useState(initial ?? initialState);
  const [focused, setFocused] = useState(null);
  // '' | 'loading' | 'error'; errorDate — на какую дату курс не загрузился.
  const [rateStatus, setRateStatus] = useState('');
  const [errorDate, setErrorDate] = useState('');

  const different = Boolean(from && to && from !== to);
  const cur = { from, to };
  const pair = from && to ? `${from}>${to}` : '';

  // Правка поля: AmountInput отдаёт уже посчитанное число (или текст как есть).
  const edit = (field) => (value) => setAmounts((s) => editField(s, field, value, cur));

  // Подгрузить рыночный курс на дату формы и поставить его как правку курса
  // (режим 'auto'). Ответ на устаревший запрос (дату/пару успели сменить или
  // нажали ещё раз) отбрасываем. getRate сам берёт текущий курс на
  // сегодня/будущее и последний известный, если архивного нет. Не загрузился —
  // текущие значения не трогаем, показываем пометку.
  const gate = useRef(null);
  if (!gate.current) gate.current = createRequestGate();
  const loadRate = async (opts) => {
    if (!from || !to) return;
    const req = gate.current.start();
    const pairCur = { from, to };
    setRateStatus('loading');
    let info = null;
    try {
      info = await getRateInfo(from, to, date);
    } catch {
      info = null;
    }
    if (!gate.current.isLatest(req)) return;
    if (!info) { setRateStatus('error'); setErrorDate(date); return; }
    setRateStatus('');
    setAmounts((s) => applyLoadedRate(s, info.rate, pairCur, { ...opts, rateDate: info.date }));
  };

  // Смена пары валют — курс прежней пары не годится: ставим рыночный (та же
  // валюта — 1) и режим снова 'auto'. Смена даты — в режиме 'auto' курс на новую
  // дату; ручной курс не трогаем.
  const amountsRef = useRef(amounts);
  amountsRef.current = amounts;
  const keyRef = useRef(null);
  useEffect(() => {
    if (!ready || !pair) return;
    const prev = keyRef.current;
    keyRef.current = { pair, date };
    const reason = rateReloadReason(prev, keyRef.current, { keepFirstPair, mode: amountsRef.current.mode });
    if (!reason) return;
    if (reason === 'date') {
      if (different) loadRate({ onlyIfAuto: true });
      return;
    }
    if (resetOrderOnPairChange) setAmounts((s) => ({ ...s, order: [...INITIAL_ORDER] }));
    if (!different) {
      gate.current.cancel();
      setRateStatus('');
      setAmounts((s) => applyRate(s, 1, cur, { resetDirection: true }));
      return;
    }
    // Новая пара — курс снова рыночный; ручной курс, введённый уже после смены
    // пары (пока грузится), подгруженный ответ не затрёт.
    setAmounts((s) => ({ ...s, mode: 'auto' }));
    loadRate({ resetDirection: true, onlyIfAuto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pair, date]);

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
    // «Восстановить курс»: рыночный на дату формы, режим снова 'auto'.
    restoreRate: () => loadRate(),
    rateStatus,
    // Подпись к курсу: «курс на ДД.ММ» / «вручную»; пометка, если не загрузился.
    rateSource: rateSourceLabel(amounts),
    rateError: rateStatus === 'error'
      ? (amounts.k != null
        ? `Курс на ${shortDate(errorDate)} не загрузился — оставлен прежний`
        : 'Курс недоступен — введите вручную')
      : '',
    different,
    calcClass,
    calcHint,
    focusProps,
    // Курс в показываемом направлении: «1 rateBase = [курс] rateQuote».
    rateBase: amounts.inverted ? to : from,
    rateQuote: amounts.inverted ? from : to,
  };
}
