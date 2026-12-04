import { formatAmount } from './currencies';
import { isZeroBalance } from './finance';

// Предупреждение перед архивацией кошелька, на котором остались деньги
// (null — предупреждать не о чем). Общее для редактора кошелька и свайпа в списке.
export function archiveWalletWarning(wallet, balance) {
  if (isZeroBalance(balance)) return null;
  return `На счёте «${wallet.name}» осталось ${formatAmount(balance, wallet.currency)} — в архиве он не будет учитываться в итогах.\n\n`
    + 'Можно сначала перевести деньги на другой кошелёк или указать реальный баланс 0. Всё равно архивировать?';
}

// Подтверждение архивации — всегда; если остались деньги, с предупреждением о них.
// true — пользователь согласен.
export function confirmArchiveWallet(wallet, balance) {
  const msg = archiveWalletWarning(wallet, balance);
  return window.confirm(msg || `Перенести кошелёк «${wallet.name}» в архив?`);
}
