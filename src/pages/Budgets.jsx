import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SectionHeader from '../components/SectionHeader';
import SwipeRow from '../components/SwipeRow';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { moveItem, useDragSort } from '../hooks/useDragSort';
import { formatAmount } from '../utils/currencies';
import { monthLabel, shiftMonth, todayIso } from '../utils/format';
import {
  MAX_SHIFT, MONTH_RE, budgetMonth, budgetMonthKey, budgetMonthRange, budgetsOf, lastBudgetMonth,
} from '../utils/budgets';

const SHIFTS = Array.from({ length: 2 * MAX_SHIFT + 1 }, (_, i) => i - MAX_SHIFT);
const shiftLabel = (n) => (n === 0 ? 'Без сдвига' : `${n > 0 ? '+' : '−'}${Math.abs(n)} дн.`);
// «26 нояб.»
const shortDay = (iso) => new Date(`${iso}T00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

// «ноября»
const monthGenitive = (month) => new Date(`${month}-01T00:00`)
  .toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }).replace(/^\d+\s*/, '');

// Бюджет месяца — его конверты. Порядок строк = приоритет: расход идёт в первый
// подходящий (utils/budgets.js). Тап по строке — операции конверта за месяц, правка и
// удаление — в свайпе (как у кошельков). Пустой месяц: создать или скопировать прошлый.
export default function Budgets() {
  const {
    budgets: allBudgets, transactions, baseCurrency, budgetShift, setBudgetShiftPref,
    placeBudgetAt, deleteBudget, copyBudgetMonth, budgetAlert, dismissBudgetAlert,
  } = useApp();
  const { toBase } = useBaseRates(baseCurrency);
  const navigate = useNavigate();

  // Месяц — в адресе, чтобы пережить переход к операциям и назад.
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayIso();
  const curMonth = budgetMonthKey(today, budgetShift);
  const raw = searchParams.get('month') || '';
  const month = MONTH_RE.test(raw) && raw < curMonth ? raw : curMonth;
  const isCurrent = month === curMonth;
  const setMonth = (m) => setSearchParams(m < curMonth ? { month: m } : {}, { replace: true });
  const { from, to } = budgetMonthRange(month, budgetShift);
  const daysLeft = Math.round((Date.parse(to) - Date.parse(today)) / 86400000) + 1;

  // Зашли — значок «новый месяц без бюджета» больше не нужен.
  useEffect(() => { if (budgetAlert) dismissBudgetAlert(); }, [budgetAlert, dismissBudgetAlert]);

  const budgets = useMemo(() => budgetsOf(allBudgets, month), [allBudgets, month]);
  const source = budgets.length ? '' : lastBudgetMonth(allBudgets, month);
  const [carry, setCarry] = useState(true); // переносить остатки при копировании
  const canCarry = source && budgetsOf(allBudgets, source).some((b) => b.rollover);

  const { byId, outside, skipped } = useMemo(
    () => budgetMonth(allBudgets, transactions, month, toBase, baseCurrency, budgetShift),
    [allBudgets, transactions, month, toBase, baseCurrency, budgetShift],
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
  const openOps = (name) => {
    navigate(`/transactions?${new URLSearchParams({ budget: name, mode: budgetShift ? 'custom' : 'month', from, to })}`);
  };

  return (
    <div className="page">
      <SectionHeader id="budgets" title="Бюджет" />

      <div className="budget-month">
        <button className="home__month-btn" aria-label="Предыдущий месяц" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <div className="budget-month__title">
          <span className="budget-month__name">{monthLabel(month).replace(/\s*г\.?$/, '')}</span>
          {budgetShift !== 0 && <span className="muted">{shortDay(from)} — {shortDay(to)}</span>}
          {isCurrent && <span className="muted">до конца месяца, дней: {daysLeft}</span>}
        </div>
        <button className="home__month-btn" aria-label="Следующий месяц" disabled={isCurrent} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>

      {source && (
        <div className="budget-copy">
          <button className="btn btn--block" onClick={() => copyBudgetMonth(source, month, carry)}>
            Скопировать бюджет {source === shiftMonth(month, -1) ? 'прошлого месяца' : monthGenitive(source)}
          </button>
          {canCarry && (
            <label className="tpl-save__row">
              <input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} />
              <span>Перенести остатки</span>
            </label>
          )}
        </div>
      )}

      {budgets.length > 0 && (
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
                <button className="budget-row" onClick={() => openOps(b.name)}>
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
        <button className="budget-outside" onClick={() => openOps('')}>
          <span>Вне конвертов</span>
          <span>{formatAmount(outside, baseCurrency)}</span>
        </button>
      )}
      {skipped && <p className="muted hint hint--tight">Без части операций: нет курса валюты.</p>}

      <button className="btn btn--block btn--primary budget-add" onClick={() => navigate(`/budgets/new?month=${month}`)}>+ Новый конверт</button>

      <label className="field budget-shift">
        <span className="field__label">Сдвиг начала месяца</span>
        <select className="field__input field__input--select" value={budgetShift} onChange={(e) => setBudgetShiftPref(e.target.value)}>
          {SHIFTS.map((n) => <option key={n} value={n}>{shiftLabel(n)}</option>)}
        </select>
      </label>

      {budgets.length > 0 && <p className="muted hint">Расход попадает в первый конверт, подходящий по фильтру.</p>}
    </div>
  );
}
