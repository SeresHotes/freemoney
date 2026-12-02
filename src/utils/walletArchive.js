import { formatAmount } from './currencies';
import { isZeroBalance } from './finance';

// Предупреждение перед архивацией кошелька, на котором остались деньги
// (null — предупреждать не о чем). Общее для редактора кошелька и свайпа в списке.
export function archiveWalletWarning(wallet, balance) {
  if (isZeroBalance(balance)) return null;
  return `На счёте «${wallet.name}» осталось ${formatAmount(balance, wallet.currency)} — в архиве он не будет учитываться в итогах.\n\n`
    + 'Можно сначала перевести деньги на другой кошелёк или указать реальный баланс 0. Всё равно архивировать?';
}

// true — можно архивировать (денег нет или пользователь подтвердил).
export function confirmArchiveWallet(wallet, balance) {
  const msg = archiveWalletWarning(wallet, balance);
  return !msg || window.confirm(msg);
}
