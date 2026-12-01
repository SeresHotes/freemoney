import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { walletBalance } from '../utils/finance';
import { useRate } from './useRate';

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
  // Текущий курс (useRate из #69: та же валюта — 1, пока грузится или нет — null).
  const { rate } = useRate(from, to, 'latest');

  return useMemo(() => {
    if (!wallet) return [];
    if (rate == null) return [];
    const value = (abs ? Math.abs(balance) : balance) * rate;
    if (positiveOnly && !(value > 0.005)) return [];
    return [{ label, value, currency: to, approx: from !== to }];
  }, [wallet, from, to, rate, balance, label, positiveOnly, abs]);
}
