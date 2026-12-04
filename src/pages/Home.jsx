import { DEFAULT_ICON } from '../api/defaults';
import { useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { monthKey, monthLabel, monthRange, shiftMonth, todayIso } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance, isIncome, isExpense, txAmountInBase, flowValue } from '../utils/finance';
import { categoryInsight } from '../utils/categoryInsight';
import { useNetWorth } from '../hooks/useNetWorth';
import { IS_DEV_CHANNEL } from '../config';
import CategoryRing from '../components/CategoryRing';
import CategorySheet from '../components/CategorySheet';
import BottomSheet from '../components/BottomSheet';
import TemplateStrip from '../components/TemplateStrip';
import CategoryIcon from '../components/CategoryIcon';
import { templateCurrency } from '../utils/templates';
import { confirmDialog } from '../utils/confirm';

// Иконка-контур 24×24 (стрелки, плюс/минус): в отличие от символов шрифта
// («‹», «−»), всегда ровно по центру по вертикали.
function Icon({ d }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

// Настройки главной, переживают перезапуск: выбранный кошелёк (пусто — все)
// и период кольца.
const LS_HOME_WALLET = 'freemoney:homeWallet';
const LS_HOME_PERIOD = 'freemoney:homePeriod';
function lsRead(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}
function lsWrite(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* без хранилища выбор просто не переживёт перезапуск */
  }
}

const PERIODS = { month: 'Месяц', year: 'Год', all: 'Всё время' };

export default function Home() {
  const { transactions, wallets, categories, templates, baseCurrency, deleteTemplate } = useApp();
  const navigate = useNavigate();
  const { sum: netWorth, ratesNote, toBase } = useNetWorth();

  const activeWallets = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);

  // Кошельки в шторке — недавно использованные первыми (остальные — в их обычном
  // порядке): нужные почти всегда под рукой.
  const recentWallets = useMemo(() => {
    const last = new Map();
    for (const t of transactions) {
      const at = `${t.date} ${t.time || ''}`;
      if (!last.has(t.wallet) || at > last.get(t.wallet)) last.set(t.wallet, at);
    }
    return activeWallets
      .map((w, i) => ({ w, i, at: last.get(w.name) || '' }))
      .sort((a, b) => (a.at === b.at ? a.i - b.i : a.at < b.at ? 1 : -1))
      .map((x) => x.w);
  }, [activeWallets, transactions]);

  // Выбранный кошелёк: кольцо и суммы — только по нему; '' — все кошельки.
  // Архивный кошелёк — как «все».
  const [storedWallet, setStoredWallet] = useState(() => lsRead(LS_HOME_WALLET));
  const selWallet = activeWallets.some((w) => w.name === storedWallet) ? storedWallet : '';
  const selectWallet = (name) => {
    setStoredWallet(name);
    lsWrite(LS_HOME_WALLET, name);
  };
  const walletQuery = selWallet ? `wallet=${encodeURIComponent(selWallet)}` : '';

  // Шторка «что показывать»: период и кошелёк. Тап по плашке периода.
  const [sheetOpen, setSheetOpen] = useState(false);

  // Период кольца: месяц / год / всё время (запоминается). Какой именно месяц
  // или год — в адресе (?month=YYYY-MM / ?year=YYYY), чтобы не сбрасывался
  // после возврата с формы операции; без параметра — текущий.
  const [period, setPeriodState] = useState(() => (lsRead(LS_HOME_PERIOD) in PERIODS ? lsRead(LS_HOME_PERIOD) : 'month'));
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const curMonth = monthKey(todayIso());
  const curYear = curMonth.slice(0, 4);
  const param = period === 'month' ? 'month' : 'year';
  const cur = period === 'month' ? curMonth : curYear;
  const raw = searchParams.get(param) || '';
  const valid = period === 'month' ? /^\d{4}-\d{2}$/.test(raw) : /^\d{4}$/.test(raw);
  const periodKey = period === 'all' ? '' : valid && raw < cur ? raw : cur;
  const isCurrent = periodKey === (period === 'all' ? '' : cur);
  const setPeriodKey = (key) => {
    setSearchParams(key && key < cur ? { [param]: key } : {}, { replace: true, state: location.state });
  };
  const shiftPeriod = (delta) => {
    if (period === 'month') setPeriodKey(shiftMonth(periodKey, delta));
    else if (period === 'year') setPeriodKey(String(Number(periodKey) + delta));
  };
  const setPeriod = (p) => {
    setPeriodState(p);
    lsWrite(LS_HOME_PERIOD, p === 'month' ? '' : p);
    setSearchParams({}, { replace: true, state: location.state });
  };
  // Название периода по ключу: «Ноябрь 2026» / «2026 год».
  const keyTitle = (key) => (period === 'month'
    ? monthLabel(key).replace(/\s*г\.?$/, '').replace(/^./, (c) => c.toUpperCase()) : `${key} год`);
  const periodTitle = period === 'all' ? 'Всё время' : keyTitle(periodKey);
  const inPeriod = (date) => (period === 'month' ? monthKey(date) === periodKey
    : period === 'year' ? (date || '').slice(0, 4) === periodKey : true);

  // Свайп по карточке влево/вправо — следующий/предыдущий период.
  const touchRef = useRef(null);
  const onTouchStart = (e) => {
    const t = e.touches[0];
    touchRef.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start || period === 'all') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    if (Math.abs(dx) < 50 || Math.abs(dx) < 1.5 * Math.abs(t.clientY - start.y)) return;
    if (dx < 0 && !isCurrent) shiftPeriod(1);
    if (dx > 0) shiftPeriod(-1);
  };

  // Данные за выбранный период: суммы и расходы по категориям (в базовой валюте).
  const { income, expense, byCategory, skipped } = useMemo(() => {
    let inc = 0;
    let exp = 0;
    let skipped = false;
    const catMap = new Map();
    for (const t of transactions) {
      if (!inPeriod(t.date)) continue;
      if (selWallet && t.wallet !== selWallet) continue;
      const inBase = txAmountInBase(t, toBase, baseCurrency);
      // Курса нет (ещё не загружен / офлайн без кэша) — операция не попадает в
      // суммы; не молча: под кольцом будет пометка.
      if (inBase == null) { skipped = true; continue; }
      // Вклад в итог своего вида: возврат расхода уменьшает расходы, доход с
      // минусом — доходы (знак суммы у расхода/дохода свободный).
      const flow = flowValue(t, inBase);
      if (isIncome(t)) inc += flow;
      else if (isExpense(t)) {
        exp += flow;
        const cat = t.category || 'Без категории';
        catMap.set(cat, (catMap.get(cat) || 0) + flow);
      }
    }
    const catOf = new Map(categories.map((c) => [c.name, c]));
    // все категории — что не поместится рядом со своим сектором, кольцо само
    // соберёт в «Другое»; цвет — свой у категории (у «Без категории» его нет —
    // его раздаст кольцо)
    // На кольце — только категории с расходом: целиком «вернувшаяся» категория
    // (возвраты ≥ трат) сектора не даёт.
    const cats = [...catMap.entries()].filter(([, value]) => value > 0.005).map(([name, value]) => ({
      name, value, icon: catOf.get(name)?.icon || DEFAULT_ICON, color: catOf.get(name)?.color || '',
    }));
    return { income: inc, expense: exp, byCategory: cats, skipped };
  }, [transactions, categories, toBase, baseCurrency, period, periodKey, selWallet]);

  // Переход в статистику/операции: тот же период и кошелёк, что на главной;
  // key — другой месяц/год (столбик, выбранный в шторке категории).
  const periodQuery = (extra = {}, key = periodKey) => {
    const q = new URLSearchParams({ ...extra, mode: period === 'all' && key ? 'year' : period });
    if (selWallet) q.set('wallet', selWallet);
    const range = period === 'month' ? monthRange(key)
      : key ? { from: `${key}-01-01`, to: `${key}-12-31` } : {};
    Object.entries(range).forEach(([k, v]) => q.set(k, v));
    return q.toString();
  };

  // Шторка категории (удержать на кольце и довести до центра). Категория и
  // выбранный столбик — в шаге истории (state.details): вернулся из операции или
  // статистики — шторка на месте. shownDetails держит их, пока шторка уезжает вниз.
  const routeDetails = location.state?.details || null; // { name, at }
  const [shownDetails, setShownDetails] = useState(routeDetails);
  if (routeDetails && routeDetails !== shownDetails) setShownDetails(routeDetails);
  const details = routeDetails || shownDetails;
  const detailsCat = details ? byCategory.find((c) => c.name === details.name) : null;
  const detailsAt = details?.at || '';
  const setDetails = (name, at = '', replace = false) => {
    navigate(location.pathname + location.search, { replace, state: { sheet: true, details: { name, at } } });
  };
  const insight = useMemo(() => detailsCat && categoryInsight(
    selWallet ? transactions.filter((t) => t.wallet === selWallet) : transactions,
    {
      name: detailsCat.name,
      period,
      periodKey,
      at: detailsAt,
      today: todayIso(),
      toValue: (t) => flowValue(t, txAmountInBase(t, toBase, baseCurrency)),
    },
  ), [detailsCat, transactions, selWallet, period, periodKey, detailsAt, toBase, baseCurrency]);

  const emptyText = period === 'all' ? 'Пока нет расходов'
    : period === 'year' ? (isCurrent ? 'Пока нет расходов в этом году' : 'В этом году расходов нет')
      : isCurrent ? 'Пока нет расходов в этом месяце' : 'В этом месяце расходов нет';

  // Строки шторки: «Всего» и кошельки (недавние первыми). Балансы видны только
  // здесь — на самой главной их нет.
  const walletItems = [
    {
      key: '',
      name: `Всего${ratesNote ? ' *' : ''}`,
      balance: formatAmount(netWorth, baseCurrency),
      negative: netWorth < 0,
      title: ratesNote ? `Все кошельки (${ratesNote})` : 'Все кошельки',
    },
    ...recentWallets.map((w) => {
      const bal = walletBalance(transactions, w.name);
      return {
        key: w.name,
        name: w.name,
        balance: formatAmount(bal, w.currency),
        negative: bal < 0,
        title: w.name,
      };
    }),
  ];

  // Новая операция — в выбранном кошельке (и с категорией, если задана).
  const addUrl = (type, extra = '') => {
    const q = [extra, walletQuery].filter(Boolean).join('&');
    return `/add/${type}${q ? `?${q}` : ''}`;
  };

  // Шаблоны: тап — форма операции, заполненная по шаблону (сохранять всё равно
  // кнопкой «Сохранить»), удержание — меню шаблона. Кошелёк шаблона важнее
  // выбранного на главной; не задан — берётся выбранный.
  const [heldTpl, setHeldTpl] = useState(null);
  const tplSheetRef = useRef(null);
  const tplUrl = (t) => addUrl(t.type, `tpl=${encodeURIComponent(t.id)}`);
  const heldCat = heldTpl && categories.find((c) => c.name === heldTpl.category);
  const heldCur = heldTpl && templateCurrency(heldTpl, wallets);
  // Тот же путь, что в редакторе шаблона: подтверждение и плашка «Отменить».
  const removeHeld = async () => {
    if (!(await confirmDialog({ title: `Удалить шаблон «${heldTpl.name}»?` }))) return;
    await deleteTemplate(heldTpl.id);
    tplSheetRef.current?.close();
  };

  // Главный экран всегда помещается в окно без прокрутки: сверху — плашка
  // периода, кольцо расходов с подписями категорий (тянется на свободное
  // место), ниже — кнопки.
  return (
    <div className="page home">
      <header className="home__head">
        <h1 className="home__title">FreeMoney{IS_DEV_CHANNEL && <span className="channel-badge">DEV</span>}</h1>
      </header>

      {/* Плашка периода: стрелки листают месяц/год, тап по середине — шторка
          с выбором периода и кошелька. */}
      <section className="home__month" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <button
          className={`home__month-btn${period === 'all' ? ' home__month-btn--hidden' : ''}`}
          aria-label="Назад"
          onClick={() => shiftPeriod(-1)}
        >
          <Icon d="M15 5l-7 7 7 7" />
        </button>
        <button className="home__month-title home__period" title="Период и кошелёк" onClick={() => setSheetOpen(true)}>
          <span className="home__period-title">{periodTitle} <span className="home__period-caret">▾</span></span>
          <span className="home__period-wallet">{selWallet || 'Все кошельки'}{skipped && ' · без части операций: нет курса'}</span>
        </button>
        <button
          className={`home__month-btn${period === 'all' ? ' home__month-btn--hidden' : ''}`}
          aria-label="Вперёд"
          disabled={isCurrent}
          onClick={() => shiftPeriod(1)}
        >
          <Icon d="M9 5l7 7-7 7" />
        </button>
      </section>

      <section className="home__stats" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {byCategory.length === 0 ? (
          <div className="home__empty">
            <p className="muted">{emptyText}</p>
            {income > 0 && <span className="chip chip--income">↑ {formatAmount(income, baseCurrency)}</span>}
          </div>
        ) : (
          <CategoryRing
            data={byCategory}
            center={{ expense, income }}
            formatValue={(v) => formatAmount(v, baseCurrency)}
            memoryKey={`${period}:${periodKey}|${selWallet}`}
            onDetails={(c) => setDetails(c.name)}
            onCenterTap={() => navigate(`/stats?${periodQuery()}`)}
            // тап по «Другому» — ничего (это не категория): только удержание с суммой
            onSelect={(c) => !c.other && navigate(addUrl('expense', `category=${encodeURIComponent(c.name)}`))}
          />
        )}
      </section>

      {templates.length > 0 && (
        <TemplateStrip
          templates={templates}
          categories={categories}
          wallets={wallets}
          onTap={(t) => navigate(tplUrl(t))}
          onHold={setHeldTpl}
        />
      )}

      <section className="home__actions">
        <button className="btn btn--expense" onClick={() => navigate(addUrl('expense'))}>
          <Icon d="M5 12h14" /> Расход
        </button>
        <button className="btn btn--income" onClick={() => navigate(addUrl('income'))}>
          <Icon d="M5 12h14M12 5v14" /> Доход
        </button>
      </section>
      <section className="home__tiles">
        {[
          ['/transfer', '⇄', 'Перевод'],
          ['/debt', '🤝', 'Долг'],
          ['/interest', '📈', 'Проценты'],
          ['/adjust', '⚖️', 'Коррекция', 'Корректировка'],
        ].map(([to, icon, label, title]) => (
          <button key={to} className="home__tile" title={title || label} onClick={() => navigate(to)}>
            <span className="home__tile-icon">{icon}</span>
            <span className="home__tile-label">{label}</span>
          </button>
        ))}
      </section>

      {insight && (
        <CategorySheet
          cat={detailsCat}
          insight={insight}
          period={period}
          title={insight.at ? keyTitle(insight.at) : periodTitle}
          formatValue={(v) => formatAmount(v, baseCurrency)}
          onClose={() => setShownDetails(null)}
          onPick={(key) => setDetails(detailsCat.name, key, true)}
          onOps={() => navigate(`/transactions?${periodQuery({ type: 'expense', category: detailsCat.name }, insight.at || periodKey)}`)}
          onStats={() => navigate(`/stats?${periodQuery({ category: detailsCat.name }, insight.at || periodKey)}`)}
          onOpen={(t) => navigate(`/edit/${t.id}`)}
        />
      )}

      {heldTpl && (
        <BottomSheet ref={tplSheetRef} title="Шаблон" onClose={() => setHeldTpl(null)}>
          <div className="tpl-sheet__head">
            <span className="tpl-sheet__icon">
              <CategoryIcon icon={heldCat?.icon || DEFAULT_ICON} color={heldCat?.color} />
            </span>
            <div className="tpl-sheet__info">
              <div className="tpl-sheet__name">{heldTpl.name}</div>
              <div className="muted tpl-sheet__meta">
                {heldTpl.type === 'income' ? 'Доход' : 'Расход'} · {heldTpl.category || 'категория при вводе'} · {heldTpl.wallet || 'любой кошелёк'}
                {heldTpl.tags.length > 0 && ` · #${heldTpl.tags.join(' #')}`}
              </div>
            </div>
            <span className="tpl-sheet__amount">
              {heldTpl.amount ? formatAmount(heldTpl.amount, heldCur) : 'сумма при вводе'}
            </span>
          </div>
          <div className="tpl-sheet__actions">
            <button className="btn btn--block btn--primary" onClick={() => navigate(tplUrl(heldTpl), { replace: true })}>📝 Открыть в форме</button>
            <button className="btn btn--block" onClick={() => navigate(`/templates/${encodeURIComponent(heldTpl.id)}/edit`, { replace: true })}>✏️ Изменить шаблон</button>
            <button className="btn btn--block btn--danger" onClick={removeHeld}>🗑️ Удалить шаблон</button>
          </div>
        </BottomSheet>
      )}

      {sheetOpen && (
        <BottomSheet title="Что показывать" onClose={() => setSheetOpen(false)}>
          <div className="home-sheet__period">
            <div className="seg" role="radiogroup" aria-label="Период">
              {Object.entries(PERIODS).map(([p, label]) => (
                <button
                  key={p}
                  role="radio"
                  aria-checked={period === p}
                  className={`seg__btn${period === p ? ' seg__btn--active' : ''}`}
                  onClick={() => setPeriod(p)}
                >
                  {label}
                </button>
              ))}
            </div>
            {!isCurrent && (
              <button className="home-sheet__now" onClick={() => setPeriodKey('')}>
                ↺ {period === 'month' ? 'Текущий месяц' : 'Текущий год'}
              </button>
            )}
          </div>
          <ul className="wallet-sheet__list">
            {walletItems.map((c) => (
              <li key={c.key}>
                <button
                  className={`wallet-sheet__row${c.key === selWallet ? ' wallet-sheet__row--selected' : ''}${c.negative ? ' wallet-sheet__row--negative' : ''}`}
                  title={c.title}
                  onClick={() => selectWallet(c.key)}
                >
                  <span className="wallet-sheet__name">{c.name}</span>
                  <span className="wallet-sheet__bal">{c.balance}</span>
                </button>
              </li>
            ))}
          </ul>
          {ratesNote && <p className="home__rates-note">* {ratesNote}</p>}
        </BottomSheet>
      )}
    </div>
  );
}
