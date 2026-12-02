import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance, isDebtWallet } from '../utils/finance';
import { useNetWorth } from '../hooks/useNetWorth';
import SectionHeader from '../components/SectionHeader';
import SwipeRow from '../components/SwipeRow';
import { confirmArchiveWallet } from '../utils/walletArchive';

export default function Wallets() {
  const { wallets, transactions, baseCurrency, setWalletArchived, showUndo } = useApp();
  const { sum: netWorth, ratesNote, archived: leftover } = useNetWorth();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const archived = useMemo(() => wallets.filter((w) => w.archived), [wallets]);

  // Свайп по строке: «В архив» / «Восстановить» с плашкой «Отменить». Если на
  // счёте остались деньги — то же предупреждение, что в редакторе кошелька.
  const archive = async (w) => {
    if (!confirmArchiveWallet(w, walletBalance(transactions, w.name))) return;
    await setWalletArchived(w, true);
    showUndo(`Кошелёк «${w.name}» в архиве`, () => setWalletArchived(w, false));
  };
  const restore = async (w) => {
    await setWalletArchived(w, false);
    showUndo(`Кошелёк «${w.name}» восстановлен`, () => setWalletArchived(w, true));
  };

  const edit = (w) => navigate(`/wallets/${encodeURIComponent(w.name)}/edit`);
  // «📊 Операции» — список операций с фильтром по кошельку (длинный свайп его
  // не вызывает: он выполняет крайнюю правую кнопку).
  const opsAction = (w) => ({
    label: 'Операции', icon: '📊', tone: 'info',
    onAction: () => navigate(`/transactions?wallet=${encodeURIComponent(w.name)}`),
  });

  return (
    <div className="page">
      <SectionHeader id="wallets" title="Кошельки" />

      <section className={`balance-card wallets-total ${netWorth < 0 ? 'balance-card--negative' : 'balance-card--positive'}`}>
        <div className="muted">Всего на всех кошельках</div>
        <div className="balance-card__value">{formatAmount(netWorth, baseCurrency)}</div>
        {ratesNote && <div className="muted wallets-total__note">{ratesNote}</div>}
      </section>

      <button className="btn btn--block btn--primary" onClick={() => navigate('/wallets/new')}>
        ➕ Добавить кошелёк
      </button>

      <section>
        <h2 className="section-title">Активные ({active.length})</h2>
        <ul className="cat-list">
          {active.map((w) => (
            <SwipeRow
              key={w.name}
              className="cat-item cat-item--clickable"
              onClick={() => edit(w)}
              actions={[opsAction(w), { label: 'В архив', icon: '🗄️', tone: 'neutral', onAction: () => archive(w) }]}
              full
            >
              <div className="cat-item__main">
                <span className="cat-item__name">{w.name}</span>
                <span className="kind-badge">{w.currency}</span>
                {isDebtWallet(w) && <span className="kind-badge">долг</span>}
              </div>
              <div className="cat-item__right">
                <span className="wallet-balance">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
              </div>
            </SwipeRow>
          ))}
        </ul>
        <p className="muted hint">Нажмите на кошелёк, чтобы изменить его; смахните влево — «Операции» (список операций по кошельку) и «В архив».</p>
      </section>

      {archived.length > 0 && (
        <section>
          <button className="link-btn-inline" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Скрыть архив' : `Показать архив (${archived.length})`}
          </button>
          {leftover.count > 0 && (
            <p className="muted hint hint--tight">
              На архивных счетах осталось {formatAmount(leftover.sum, baseCurrency)}
              {leftover.hasUnknown ? ' (без части валют)' : ''} — в итогах не учитывается.
            </p>
          )}
          {showArchived && (
            <ul className="cat-list cat-list--archived">
              {archived.map((w) => (
                <SwipeRow
                  key={w.name}
                  className="cat-item cat-item--archived cat-item--clickable"
                  onClick={() => edit(w)}
                  actions={[opsAction(w), { label: 'Восстановить', icon: '↩️', tone: 'accent', onAction: () => restore(w) }]}
                  full
                >
                  <div className="cat-item__main">
                    <span className="cat-item__name">{w.name}</span>
                    <span className="kind-badge">{w.currency}</span>
                    {isDebtWallet(w) && <span className="kind-badge">долг</span>}
                  </div>
                  <div className="cat-item__right">
                    <span className="wallet-balance">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
                  </div>
                </SwipeRow>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
