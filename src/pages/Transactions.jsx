import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import CategoryIcon from '../components/CategoryIcon';
import SwipeRow from '../components/SwipeRow';
import { DEFAULT_ICON } from '../api/defaults';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { sortByUsage } from '../utils/chipRows';
import { monthKey, monthLabel, dayHeading, todayIso } from '../utils/format';
import { matchesFilters, isDebtWallet, debtBalanceBefore, debtRowLabel } from '../utils/finance';
import { budgetResolver } from '../utils/budgets';
import { usePeriod } from '../hooks/usePeriod';
import ChipMultiSelect from '../components/ChipMultiSelect';
import PeriodPicker from '../components/PeriodPicker';
import { confirmDialog } from '../utils/confirm';

const TYPE_OPTIONS = [
  { value: 'expense', label: 'Расходы' },
  { value: 'income', label: 'Доходы' },
  { value: 'transfer', label: 'Переводы' },
  { value: 'adjust', label: 'Корректировки' },
  { value: 'interest', label: 'Проценты' },
];

export default function Transactions() {
  const { transactions, categories, wallets, tags, budgets, budgetShift, deleteTransactionWithUndo } = useApp();
  const navigate = useNavigate();
  // Фильтры храним в URL, чтобы они сохранялись при переходе к операции и назад.
  const [searchParams, setSearchParams] = useSearchParams();

  const types = searchParams.getAll('type');
  const cats = searchParams.getAll('category');
  const wals = searchParams.getAll('wallet');
  const tagSel = searchParams.getAll('tag');
  const budgetSel = searchParams.getAll('budget'); // имена конвертов (в разных месяцах — одно имя); '' — вне конвертов
  const query = searchParams.get('q') || '';

  // Период по умолчанию — всё время (без фильтра по датам).
  const period = usePeriod({ searchParams, setSearchParams, transactions, defaultMode: 'all' });
  const { from, to, mode } = period;
  const periodActive = mode !== 'all';

  const update = (mutate) => {
    const next = new URLSearchParams(searchParams);
    mutate(next);
    setSearchParams(next, { replace: true });
  };
  const setArr = (key, arr) => update((n) => { n.delete(key); arr.forEach((v) => n.append(key, v)); });
  const setSingle = (key, val) => update((n) => { if (val) n.set(key, val); else n.delete(key); });

  // Панель фильтров по умолчанию свёрнута; активные фильтры видны счётчиком на кнопке.
  const [showFilters, setShowFilters] = useState(false);

  const catByName = useMemo(() => new Map(categories.map((c) => [c.name, c])), [categories]);
  const walletById = useMemo(() => new Map(wallets.map((w) => [w.name, w])), [wallets]);

  // Пары ног перевода/долга по groupId — берём из полного списка, чтобы
  // показать обе стороны (A → B) даже когда фильтр по кошельку оставил одну ногу.
  const pairs = useMemo(() => {
    const m = new Map();
    for (const t of transactions) {
      if (!t.groupId) continue;
      if (!m.has(t.groupId)) m.set(t.groupId, {});
      const p = m.get(t.groupId);
      // Ноги пары различаем по знаку amount: источник < 0, получатель > 0.
      if (t.amount < 0) p.out = t;
      else p.in = t;
    }
    return m;
  }, [transactions]);

  const catOptions = useMemo(
    () => sortByUsage(categories, transactions, todayIso())
      .map((c) => ({ value: c.name, label: <><CategoryIcon icon={c.icon} color={c.color} /> {c.name}</> })),
    [categories, transactions],
  );
  const walletOptions = useMemo(
    () => wallets.filter((w) => !w.archived).map((w) => ({ value: w.name, label: w.name })),
    [wallets],
  );
  const tagOptions = useMemo(() => {
    const set = new Set(tags.filter((t) => !t.archived).map((t) => t.name));
    for (const t of transactions) (t.tags || []).forEach((x) => set.add(x));
    return [...set].sort().map((t) => ({ value: t, label: t }));
  }, [tags, transactions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qNum = q.replace(',', '.');
    const isNumeric = q !== '' && !Number.isNaN(Number(qNum));
    const f = { types, categories: cats, tags: tagSel, wallets: wals, from, to };
    const envelope = budgetResolver(budgets, budgetShift);
    return transactions
      .filter((t) => matchesFilters(t, f))
      .filter((t) => !budgetSel.length
        || (t.type === 'expense' && budgetSel.includes(envelope(t)?.name || '')))
      .filter((t) => {
        if (!q) return true;
        const noteHit = (t.note || '').toLowerCase().includes(q);
        const amountHit =
          isNumeric && (String(t.amount).includes(qNum) || String(t.origAmount ?? '').includes(qNum));
        return noteHit || amountHit;
      })
      .sort((a, b) => {
        const ka = `${a.date} ${a.time || ''}`;
        const kb = `${b.date} ${b.time || ''}`;
        return ka < kb ? 1 : ka > kb ? -1 : 0;
      });
  }, [transactions, query, types, cats, tagSel, wals, budgetSel, budgets, budgetShift, from, to]);

  const activeCount = types.length + cats.length + tagSel.length + wals.length + budgetSel.length + (periodActive ? 1 : 0);
  const clear = () => setSearchParams({}, { replace: true });

  // Число видимых строк: пара ног перевода/долга считается как одна.
  const displayedCount = useMemo(() => {
    const seen = new Set();
    let n = 0;
    for (const t of filtered) {
      if (t.type === 'transfer' && t.groupId) {
        if (seen.has(t.groupId)) continue;
        seen.add(t.groupId);
      }
      n += 1;
    }
    return n;
  }, [filtered]);

  // Группировка по месяцам, внутри — по дням (filtered уже отсортирован по
  // убыванию даты): [[month, [[date, items], ...]], ...].
  const groups = useMemo(() => {
    const months = new Map();
    for (const t of filtered) {
      const mk = monthKey(t.date) || '—';
      if (!months.has(mk)) months.set(mk, new Map());
      const days = months.get(mk);
      const dk = t.date || '—';
      if (!days.has(dk)) days.set(dk, []);
      days.get(dk).push(t);
    }
    return [...months.entries()].map(([mk, days]) => [mk, [...days.entries()]]);
  }, [filtered]);

  // Перевод/долг — одна строка на пару. Обычный перевод: «A → B» нейтрально.
  // Долг: своя иконка и подпись (дал/взял/возврат/погашение), сумма — со стороны
  // моего кошелька (ушло «−», пришло «+»).
  // Свайп влево по строке — «Удалить»: с подтверждением (what — что именно
  // удаляем) и плашкой «Отменить»; у перевода и долга удаляются обе ноги.
  const deleteAction = (t, what) => [{
    label: 'Удалить', icon: '🗑️', tone: 'danger',
    onAction: async () => {
      if (await confirmDialog({ title: 'Удалить операцию?', text: what })) await deleteTransactionWithUndo(t.id);
    },
  }];

  const renderPairRow = (t) => {
    const pair = pairs.get(t.groupId) || {};
    const outLeg = pair.out;
    const inLeg = pair.in;
    const outW = outLeg ? walletById.get(outLeg.wallet) : null;
    const inW = inLeg ? walletById.get(inLeg.wallet) : null;
    const isDebt = isDebtWallet(outW) || isDebtWallet(inW);

    let icon;
    let title;
    let subtitle;
    let amountText;
    let amountClass = null;
    let to;

    if (isDebt) {
      const cashOut = isDebtWallet(inW); // деньги ушли из кошелька (out) в долг (in)
      const debtLeg = cashOut ? inLeg : outLeg;
      const debtW = cashOut ? inW : outW;
      const cashLeg = cashOut ? outLeg : inLeg;
      const balBefore = debtLeg ? debtBalanceBefore(transactions, debtW.name, debtLeg) : 0;
      const amt = Math.abs(cashLeg ? cashLeg.amount : debtLeg?.amount || 0);
      const cur = cashLeg ? cashLeg.currency : debtLeg?.currency;
      icon = '🤝';
      title = debtRowLabel(cashOut, balBefore);
      subtitle = debtW?.name || '';
      amountClass = cashOut ? 'expense' : 'income';
      amountText = `${cashOut ? '−' : '+'}${formatAmount(amt, cur)}`;
      to = `/debt/${t.groupId}`;
    } else {
      const sameVal = outLeg && inLeg && outLeg.currency === inLeg.currency && Math.abs(outLeg.amount) === Math.abs(inLeg.amount);
      icon = '⇄';
      title = 'Перевод';
      subtitle = `${outW?.name || '—'} → ${inW?.name || '—'}`;
      amountText = sameVal
        ? formatAmount(Math.abs(outLeg.amount), outLeg.currency)
        : `${formatAmount(Math.abs(outLeg?.amount || 0), outLeg?.currency)} → ${formatAmount(Math.abs(inLeg?.amount || 0), inLeg?.currency)}`;
      to = `/transfer/${t.groupId}`;
    }

    return (
      <SwipeRow key={t.groupId} className="tx-item tx-item--clickable" onClick={() => navigate(to)} actions={deleteAction(t, `${title}${subtitle ? ` (${subtitle})` : ''}: ${amountText}`)}>
        <CategoryIcon icon={icon} className="tx-item__cat-icon" />
        <div className="tx-item__main">
          <span className="tx-item__category">{title}</span>
          <span className="tx-item__note">{subtitle}{t.note ? ` · ${t.note}` : ''}</span>
        </div>
        <div className="tx-item__right">
          <span className={`tx-item__amount${amountClass ? ` tx-item__amount--${amountClass}` : ''}`}>{amountText}</span>
          {t.time && <span className="tx-item__date">{t.time.slice(0, 5)}</span>}
        </div>
      </SwipeRow>
    );
  };

  const renderRow = (t, shown) => {
    if (t.type === 'transfer' && t.groupId) {
      if (shown.has(t.groupId)) return null; // вторую ногу пары не показываем
      shown.add(t.groupId);
      return renderPairRow(t);
    }
    const adjust = t.type === 'adjust';
    const interest = t.type === 'interest';
    const positive = t.amount >= 0;
    const cat = interest || adjust ? null : catByName.get(t.category);
    const icon = interest ? '📈' : adjust ? '⚖️' : cat?.icon || DEFAULT_ICON;
    // Расход с плюсом — возврат: помечаем, чтобы «+» не путался с доходом.
    const refund = t.type === 'expense' && t.amount > 0;
    const title = interest
      ? (t.rate != null ? `Проценты · ${t.rate}%` : 'Проценты')
      : adjust ? 'Корректировка' : `${t.category || 'Без категории'}${refund ? ' · возврат' : ''}`;
    const amountText = `${positive ? '+' : '−'}${formatAmount(Math.abs(t.amount), t.currency)}`;
    return (
      <SwipeRow key={t.id} className="tx-item tx-item--clickable" onClick={() => navigate(`/edit/${t.id}`)} actions={deleteAction(t, `${title}: ${amountText}`)}>
        <CategoryIcon icon={icon} color={cat?.color} className="tx-item__cat-icon" />
        <div className="tx-item__main">
          <span className="tx-item__category">{title}</span>
          <span className="tx-item__note">
            {walletById.get(t.wallet)?.name}
            {t.origAmount ? ` · ${formatAmount(t.origAmount, t.origCurrency)}` : ''}
            {t.note ? ` · ${t.note}` : ''}
          </span>
          {t.tags?.length > 0 && (
            <span className="tx-item__tags">{t.tags.map((x) => <span key={x} className="tag-chip tag-chip--mini">{x}</span>)}</span>
          )}
        </div>
        <div className="tx-item__right">
          <span className={`tx-item__amount tx-item__amount--${positive ? 'income' : 'expense'}`}>{amountText}</span>
          {t.time && <span className="tx-item__date">{t.time.slice(0, 5)}</span>}
        </div>
      </SwipeRow>
    );
  };

  return (
    <div className="page">
      {/* Кнопка «Назад» — только когда пришли сюда по фильтру (тап по категории
          или кошельку с главной/из списков) или раздела нет в нижнем меню. */}
      <SectionHeader id="transactions" title="Операции" back={activeCount > 0} fallback={activeCount > 0 ? '/' : '/settings'} />

      <input
        className="field__input"
        type="text"
        placeholder="Поиск по заметке или сумме"
        value={query}
        onChange={(e) => setSingle('q', e.target.value)}
      />

      <button className="link-btn-inline" style={{ marginTop: '0.6rem' }} onClick={() => setShowFilters((v) => !v)}>
        {showFilters ? 'Скрыть фильтры' : `Фильтры${activeCount ? ` (${activeCount})` : ''}`}
      </button>

      {showFilters && (
        <div className="filters">
          <ChipMultiSelect label="Тип" options={TYPE_OPTIONS} selected={types} onChange={(a) => setArr('type', a)} />
          <ChipMultiSelect collapsible label="Категории" options={catOptions} selected={cats} onChange={(a) => setArr('category', a)} />
          <ChipMultiSelect label="Кошельки" options={walletOptions} selected={wals} onChange={(a) => setArr('wallet', a)} />
          {tagOptions.length > 0 && (
            <ChipMultiSelect label="Теги" options={tagOptions} selected={tagSel} onChange={(a) => setArr('tag', a)} />
          )}
          {(budgets.length > 0 || budgetSel.length > 0) && (
            <ChipMultiSelect
              label="Конверты"
              options={[...new Set(budgets.map((b) => b.name))].map((n) => ({ value: n, label: n })).concat({ value: '', label: 'Вне конвертов' })}
              selected={budgetSel}
              onChange={(a) => setArr('budget', a)}
            />
          )}
          <PeriodPicker period={period} />
          {activeCount > 0 && <button className="link-btn-inline" onClick={clear}>Сбросить фильтры</button>}
        </div>
      )}

      <p className="muted" style={{ margin: '0.5rem 0' }}>Найдено: {displayedCount}</p>

      {filtered.length === 0 ? (
        <p className="muted empty">Ничего не найдено</p>
      ) : (
        (() => {
          const shown = new Set();
          return groups.map(([month, days]) => (
            <section key={month} className="tx-group">
              <h3 className="tx-month">{month === '—' ? 'Без даты' : monthLabel(month)}</h3>
              {days.map(([day, items]) => (
                <div key={day} className="tx-day">
                  {day !== '—' && <h4 className="tx-day__title">{dayHeading(day)}</h4>}
                  <ul className="tx-list">{items.map((t) => renderRow(t, shown))}</ul>
                </div>
              ))}
            </section>
          ));
        })()
      )}
    </div>
  );
}
