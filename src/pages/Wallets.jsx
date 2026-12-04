import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance, isDebtWallet, signedDelta } from '../utils/finance';
import { todayIso } from '../utils/format';
import { balanceSeries, BALANCE_SPANS, DEFAULT_BALANCE_SPAN } from '../utils/balanceSeries';
import { useNetWorth } from '../hooks/useNetWorth';
import SectionHeader from '../components/SectionHeader';
import SwipeRow from '../components/SwipeRow';
import BottomSheet from '../components/BottomSheet';
import BalanceHistory from '../components/BalanceHistory';
import Sparkline from '../components/Sparkline';
import { confirmArchiveWallet } from '../utils/walletArchive';

// Период графиков (общего, мини-линий и шторки) — один, переживает перезапуск.
const LS_SPAN = 'freemoney:balanceSpan';
function readSpan() {
  try {
    const v = localStorage.getItem(LS_SPAN);
    return v && Object.hasOwn(BALANCE_SPANS, v) ? v : DEFAULT_BALANCE_SPAN;
  } catch {
    return DEFAULT_BALANCE_SPAN;
  }
}

export default function Wallets() {
  const { wallets, transactions, baseCurrency, setWalletArchived, showUndo } = useApp();
  const { sum: netWorth, ratesNote, archived: leftover, toBase } = useNetWorth();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const archived = useMemo(() => wallets.filter((w) => w.archived), [wallets]);

  const [span, setSpanState] = useState(readSpan);
  const setSpan = (v) => {
    setSpanState(v);
    try { localStorage.setItem(LS_SPAN, v); } catch { /* просто не запомнится */ }
  };
  const today = todayIso();

  // Общий график: прошлое — по текущим курсам (линию двигают операции, а не
  // курсы). Архивные кошельки учтены: иначе перевод со старого счёта выглядел бы
  // доходом. Валюта без курса не учитывается целиком — как и в «Всего».
  const totalSeries = useMemo(() => {
    const currencyOf = new Map(wallets.map((w) => [w.name, w.currency]));
    const valueOf = (t) => (currencyOf.has(t.wallet) ? toBase(signedDelta(t), currencyOf.get(t.wallet)) : null);
    return balanceSeries(transactions, valueOf, span, today);
  }, [transactions, wallets, toBase, span, today]);

  // Графики кошельков — в их валюте.
  const seriesByWallet = useMemo(() => {
    const byWallet = new Map(wallets.map((w) => [w.name, []]));
    for (const t of transactions) byWallet.get(t.wallet)?.push(t);
    return new Map([...byWallet].map(([name, list]) => [name, balanceSeries(list, signedDelta, span, today)]));
  }, [transactions, wallets, span, today]);

  // Кошелёк, чей график открыт в шторке (тап по строке).
  const [openName, setOpenName] = useState(null);
  const opened = wallets.find((w) => w.name === openName);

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

  // Тап по строке — график кошелька, поэтому редактирование — в свайпе.
  const editAction = (w) => ({
    label: 'Изменить', icon: '✏️', tone: 'info',
    onAction: () => navigate(`/wallets/${encodeURIComponent(w.name)}/edit`),
  });

  return (
    <div className="page">
      <SectionHeader id="wallets" title="Кошельки" />

      <section className={`balance-card wallets-total ${netWorth < 0 ? 'balance-card--negative' : 'balance-card--positive'}`}>
        <div className="muted">Всего на всех кошельках</div>
        <div className="balance-card__value">{formatAmount(netWorth, baseCurrency)}</div>
        {transactions.length > 0 && (
          <BalanceHistory data={totalSeries} formatValue={(v) => formatAmount(v, baseCurrency)} span={span} onSpan={setSpan} />
        )}
        {transactions.length > 0 && leftover.count > 0 && (
          <div className="muted wallets-total__note">На графике — вместе с архивными счетами</div>
        )}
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
              className="cat-item cat-item--clickable wallet-row"
              onClick={() => setOpenName(w.name)}
              actions={[editAction(w), { label: 'В архив', icon: '🗄️', tone: 'neutral', onAction: () => archive(w) }]}
              full
            >
              <div className="cat-item__main">
                <span className="cat-item__name">{w.name}</span>
                <span className="kind-badge">{w.currency}</span>
                {isDebtWallet(w) && <span className="kind-badge">долг</span>}
              </div>
              <div className="cat-item__right">
                <Sparkline data={seriesByWallet.get(w.name)} />
                <span className="wallet-balance">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
              </div>
            </SwipeRow>
          ))}
        </ul>
        <p className="muted hint">Нажмите на кошелёк, чтобы увидеть его график и операции; смахните влево — «Изменить» и «В архив».</p>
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
                  className="cat-item cat-item--archived cat-item--clickable wallet-row"
                  onClick={() => setOpenName(w.name)}
                  actions={[editAction(w), { label: 'Восстановить', icon: '↩️', tone: 'accent', onAction: () => restore(w) }]}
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

      {opened && (
        <BottomSheet title={opened.name} onClose={() => setOpenName(null)}>
          <div className="wallet-chart">
            <div className="wallet-chart__value">{formatAmount(walletBalance(transactions, opened.name), opened.currency)}</div>
            <BalanceHistory
              data={seriesByWallet.get(opened.name)}
              formatValue={(v) => formatAmount(v, opened.currency)}
              span={span}
              onSpan={setSpan}
              height={200}
            />
            <button className="btn btn--block" onClick={() => navigate(`/transactions?wallet=${encodeURIComponent(opened.name)}`, { replace: true })}>
              📊 Операции
            </button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
