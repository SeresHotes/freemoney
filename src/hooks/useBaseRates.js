import { useCallback, useEffect, useState } from 'react';
import { getCachedLatest, getLatestRates, toBaseAmount } from '../api/rates';

// Текущие курсы для базовой валюты и конвертер суммы из любой валюты в базовую.
// Сохранённые курсы отдаются сразу (работает офлайн), свежие подтягиваются в
// фоне (раз в день). ratesDate — дата курсов (старее сегодняшней, если сети
// давно не было); failed — курсов нет совсем (ни сети, ни кэша).
export function useBaseRates(baseCurrency) {
  // Курсы помечены базой, для которой загружены: после смены базовой валюты
  // старая карта (курсы ОТ прежней базы) не должна применяться к новой ни на
  // один рендер — иначе суммы мелькают пересчитанными по чужому курсу.
  const [rates, setRates] = useState(() => ({ base: baseCurrency, ...getCachedLatest(baseCurrency) })); // { base, date, map }
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRates({ base: baseCurrency, ...getCachedLatest(baseCurrency) });
    setFailed(false);
    getLatestRates(baseCurrency).then((r) => {
      if (cancelled) return;
      if (r) setRates({ base: baseCurrency, ...r });
      else setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [baseCurrency]);

  const current = rates?.base === baseCurrency ? rates : null;
  const ratesMap = current?.map;
  // Перевод суммы из валюты `cur` в базовую. null, если курс неизвестен.
  const toBase = useCallback(
    (amount, cur) => toBaseAmount(amount, cur, baseCurrency, ratesMap),
    [ratesMap, baseCurrency],
  );

  return { ready: !!ratesMap, failed, ratesDate: current?.date ?? null, toBase };
}
