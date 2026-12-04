import { confirmArchive } from './confirm';
import { formatAmount } from './currencies';
import { isZeroBalance } from './finance';

// Подтверждение архивации кошелька — всегда; если на нём остались деньги, с
// предупреждением о них. Общее для редактора кошелька и свайпа в списке.
// true — пользователь согласен.
export function confirmArchiveWallet(wallet, balance) {
  return confirmArchive(
    `Перенести кошелёк «${wallet.name}» в архив?`,
    isZeroBalance(balance)
      ? undefined
      : `На нём осталось ${formatAmount(balance, wallet.currency)} — в архиве они не будут учитываться в итогах.\n\n`
        + 'Можно сначала перевести деньги на другой кошелёк или указать реальный баланс 0.',
  );
}
