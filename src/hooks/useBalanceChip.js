import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { walletBalance } from '../utils/finance';
import { getRate } from '../api/rates';

// «Быстрая сумма» для поля ввода: баланс кошелька, пересчитанный в валюту поля
// (по текущему курсу, если валюты разные). Возвращает список чипов для
// AmountInput (`quickAmounts`) — пустой, если кошелька нет, баланс не
// положительный (при `positiveOnly`) или курс не загрузился.
export function useBalanceChip(walletName, currency, { label = 'Весь баланс', positiveOnly = true, abs = false } = {}) {
  const { wallets, transactions } = useApp();
  const wallet = wallets.find((w) => w.name === walletName);
  const balance = useMemo(
    () => (wallet ? walletBalance(transactions, wallet.name) : 0),
    [wallet, transactions],
  );
  const from = wallet?.currency || '';
  const to = currency || from;
  const key = `${from}>${to}`;

  const [rate, setRate] = useState(null); // { key, value }
  useEffect(() => {
    if (!from || !to || from === to) return undefined;
    let cancelled = false;
    getRate(from, to).then((r) => { if (!cancelled) setRate({ key, value: r }); });
    return () => { cancelled = true; };
  }, [from, to, key]);

  return useMemo(() => {
    if (!wallet) return [];
    const r = from === to ? 1 : rate?.key === key ? rate.value : null;
    if (r == null) return [];
    const value = (abs ? Math.abs(balance) : balance) * r;
    if (positiveOnly && !(value > 0.005)) return [];
    return [{ label, value, currency: to, approx: from !== to }];
  }, [wallet, from, to, rate, key, balance, label, positiveOnly, abs]);
}
