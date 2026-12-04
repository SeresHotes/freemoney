import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { moveItem, useDragSort } from '../hooks/useDragSort';
import { formatAmount } from '../utils/currencies';
import { monthKey, monthLabel, monthRange, shiftMonth, todayIso } from '../utils/format';
import { NO_BUDGET, budgetMonth } from '../utils/budgets';

// Бюджеты за месяц. Порядок строк = приоритет: расход идёт в первый подходящий
// бюджет (utils/budgets.js), меняется перетаскиванием за ⠿. Тап по строке —
// операции этого бюджета за месяц, правка и удаление — в свайпе (как у кошельков).
export default function Budgets() {
  const { budgets, transactions, baseCurrency, placeBudgetAt, deleteBudget } = useApp();
  const { toBase } = useBaseRates(baseCurrency);
  const navigate = useNavigate();

  // Месяц — в адресе, чтобы пережить переход к операциям и назад.
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayIso();
  const curMonth = monthKey(today);
  const raw = searchParams.get('month') || '';
  const month = /^\d{4}-\d{2}$/.test(raw) && raw < curMonth ? raw : curMonth;
  const isCurrent = month === curMonth;
  const setMonth = (m) => setSearchParams(m < curMonth ? { month: m } : {}, { replace: true });
  const daysLeft = Number(monthRange(month).to.slice(8)) - Number(today.slice(8)) + 1;

  const { byId, outside, skipped } = useMemo(
    () => budgetMonth(budgets, transactions, month, toBase, baseCurrency),
    [budgets, transactions, month, toBase, baseCurrency],
  );

  const ids = budgets.map((b) => b.id);
  const arrange = (d) => (d ? moveItem(ids, ids.indexOf(d.id), d.target) : ids);
  const { drag, rowRef, handleProps } = useDragSort({
    rowKeys: arrange,
    startTarget: (id) => ids.indexOf(id),
    targetFor: (above) => above.length,
    onDrop: (id, target) => { if (target !== ids.indexOf(id)) placeBudgetAt(id, target); },
    onStep: (id, dir) => {
      const to = ids.indexOf(id) + dir;
      if (to >= 0 && to < ids.length) placeBudgetAt(id, to);
    },
  });
  const budgetById = new Map(budgets.map((b) => [b.id, b]));
  const openOps = (id) => {
    const { from, to } = monthRange(month);
    navigate(`/transactions?${new URLSearchParams({ budget: id, mode: 'month', from, to })}`);
  };

  return (
    <div className="page">
      <SectionHeader id="budgets" title="Бюджеты" />

      {budgets.length > 0 && (
        <div className="budget-month">
          <button className="home__month-btn" aria-label="Предыдущий месяц" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <div className="budget-month__title">
            <span className="budget-month__name">{monthLabel(month).replace(/\s*г\.?$/, '')}</span>
            {isCurrent && <span className="muted">до конца месяца, дней: {daysLeft}</span>}
          </div>
          <button className="home__month-btn" aria-label="Следующий месяц" disabled={isCurrent} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
      )}

      {budgets.length === 0 ? (
        <p className="muted hint">
          Бюджет — это название, лимит на месяц и фильтр по категориям или тегам. Расход сам попадает
          в первый подходящий бюджет, а в форме расхода бюджет можно сменить. Например: «Путешествия»
          по тегу, ниже «База» по категориям и «Остальное» без фильтра.
        </p>
      ) : (
        <ul className="tpl-list">
          {arrange(drag).map((id) => {
            const b = budgetById.get(id);
            const s = byId.get(id);
            const over = s.left < -0.005;
            const share = s.available > 0 ? Math.max(0, Math.min(1, s.spent / s.available)) : Number(s.spent > 0 || over);
            return (
              <SwipeRow
                key={id}
                rowRef={rowRef(id)}
                rowClassName={drag?.id === id ? 'drag-row--active' : ''}
                className="tpl-row"
                actions={[
                  { label: 'Изменить', icon: '✏️', tone: 'info', onAction: () => navigate(`/budgets/${encodeURIComponent(id)}/edit`) },
                  { label: 'Удалить', icon: '🗑️', tone: 'danger', onAction: () => deleteBudget(id) },
                ]}
                full
              >
                <button {...handleProps(id)} className="drag-handle" aria-label={`Переместить «${b.name}» (стрелки вверх и вниз)`}>⠿</button>
                <button className="budget-row" onClick={() => openOps(id)}>
                  <span className="budget-row__line">
                    <span className="budget-row__name">{b.name}</span>
                    <span className={`budget-row__left${over ? ' budget-row__left--over' : ''}`}>
                      {over ? 'перерасход ' : 'осталось '}{formatAmount(Math.abs(s.left), b.currency)}
                    </span>
                  </span>
                  <span className="budget-bar"><span className={`budget-bar__fill${over ? ' budget-bar__fill--over' : ''}`} style={{ width: `${share * 100}%` }} /></span>
                  <span className="muted budget-row__meta">
                    {formatAmount(s.spent, b.currency)} из {formatAmount(s.available, b.currency)}
                    {Math.abs(s.carry) > 0.005 && `, перенос ${s.carry > 0 ? '+' : '−'}${formatAmount(Math.abs(s.carry), b.currency)}`}
                  </span>
                </button>
              </SwipeRow>
            );
          })}
        </ul>
      )}

      {budgets.length > 0 && Math.abs(outside) > 0.005 && (
        <button className="budget-outside" onClick={() => openOps(NO_BUDGET)}>
          <span>Вне бюджетов</span>
          <span>{formatAmount(outside, baseCurrency)}</span>
        </button>
      )}
      {skipped && <p className="muted hint hint--tight">Без части операций: нет курса валюты.</p>}

      <button className="btn btn--block btn--primary budget-add" onClick={() => navigate('/budgets/new')}>+ Новый бюджет</button>

      {budgets.length > 0 && (
        <p className="muted hint">
          Расход идёт в первый подходящий бюджет сверху — порядок меняется за ⠿. Нажмите на бюджет, чтобы
          увидеть его операции; смахните влево — «Изменить» и «Удалить».
        </p>
      )}
    </div>
  );
}
