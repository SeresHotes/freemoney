import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance, isDebtWallet } from '../utils/finance';
import { useNetWorth } from '../hooks/useNetWorth';
import SectionHeader from '../components/SectionHeader';

export default function Wallets() {
  const { wallets, transactions, baseCurrency } = useApp();
  const { sum: netWorth, ratesNote, archived: leftover } = useNetWorth();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const archived = useMemo(() => wallets.filter((w) => w.archived), [wallets]);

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
            <li key={w.name} className="cat-item cat-item--clickable" onClick={() => navigate(`/transactions?wallet=${encodeURIComponent(w.name)}`)}>
              <div className="cat-item__main">
                <span className="cat-item__name">{w.name}</span>
                <span className="kind-badge">{w.currency}</span>
                {isDebtWallet(w) && <span className="kind-badge">долг</span>}
              </div>
              <div className="cat-item__right">
                <span className="wallet-balance">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
                <button className="link-btn cat-item__action" onClick={(e) => { e.stopPropagation(); navigate(`/wallets/${encodeURIComponent(w.name)}/edit`); }} title="Редактировать">✏️</button>
              </div>
            </li>
          ))}
        </ul>
        <p className="muted hint">Нажмите на кошелёк, чтобы посмотреть его операции.</p>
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
                <li key={w.name} className="cat-item cat-item--archived cat-item--clickable" onClick={() => navigate(`/wallets/${encodeURIComponent(w.name)}/edit`)}>
                  <div className="cat-item__main">
                    <span className="cat-item__name">{w.name}</span>
                    <span className="kind-badge">{w.currency}</span>
                    {isDebtWallet(w) && <span className="kind-badge">долг</span>}
                  </div>
                  <div className="cat-item__right">
                    <span className="wallet-balance">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
