import { useEffect, useState } from 'react';
import { getRate } from '../api/rates';

// Курс from → to на дату для форм (расход в чужой валюте, перевод, долг).
// Возвращает { rate, loading, error }; одинаковые валюты — rate 1 сразу.
// Результат помечен парой валют и датой: курс прежней пары (до смены кошелька,
// валюты или даты) не применяется к новой ни на мгновение, а пока новый курс
// грузится — rate === null (и форма не подставит сумму 1:1 или по чужому курсу).
export function useRate(from, to, date) {
  const key = from && to ? `${from}|${to}|${date}` : '';
  const same = !!key && from.toLowerCase() === to.toLowerCase();
  const [result, setResult] = useState({ key: '', rate: null, error: false });

  useEffect(() => {
    if (!key || same) return undefined;
    let cancelled = false;
    getRate(from, to, date).then(
      (rate) => { if (!cancelled) setResult({ key, rate, error: rate == null }); },
      () => { if (!cancelled) setResult({ key, rate: null, error: true }); },
    );
    return () => { cancelled = true; };
  }, [key, same, from, to, date]);

  if (!key) return { rate: null, loading: false, error: false };
  if (same) return { rate: 1, loading: false, error: false };
  if (result.key !== key) return { rate: null, loading: true, error: false };
  return { rate: result.rate, loading: false, error: result.error };
}
