import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { formatAmount } from '../utils/currencies';
import { monthLabel } from '../utils/format';
import { NO_BUDGET, autoBudget, budgetMonth, budgetMonthKey, budgetsOf } from '../utils/budgets';

// Конверт расхода в форме операции: по умолчанию — выбранный автоматически (по
// категории и тегам), в списке можно указать другой или «Без конверта». Конверты —
// месяца операции; на него бюджета нет — поля тоже нет.
// value — tx.budget ('' — автоматически). Под списком — сколько осталось.
export default function BudgetField({ value, onChange, category, tags, date }) {
  const { budgets, budgetShift, transactions, baseCurrency } = useApp();
  const { toBase } = useBaseRates(baseCurrency);
  const month = budgetMonthKey(date, budgetShift);
  const list = useMemo(() => budgetsOf(budgets, month), [budgets, month]);
  const { byId } = useMemo(
    () => budgetMonth(budgets, transactions, month, toBase, baseCurrency, budgetShift),
    [budgets, transactions, month, toBase, baseCurrency, budgetShift],
  );
  if (!month || list.length === 0) return null;

  // Выбранный конверт удалён или из другого месяца — считается автоматически.
  const picked = list.find((b) => b.id === value);
  const selected = value === NO_BUDGET || picked ? value : '';
  // Пока категории нет, автоматический выбор ещё не известен.
  const auto = category ? autoBudget({ type: 'expense', category, tags }, list) : null;
  const budget = picked || (selected === NO_BUDGET ? null : auto);
  const state = budget && byId.get(budget.id);

  return (
    <label className="field">
      <span className="field__label">Конверт</span>
      <select className="field__input field__input--select" value={selected} onChange={(e) => onChange(e.target.value)}>
        <option value="">{category ? `${auto?.name || 'Без конверта'} (автоматически)` : 'Автоматически'}</option>
        {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        <option value={NO_BUDGET}>Без конверта</option>
      </select>
      {state && (
        <span className={`budget-edit__note ${state.left < -0.005 ? 'budget-row__left--over' : 'muted'}`}>
          {monthLabel(month).replace(/\s*г\.?$/, '')}: {state.left < -0.005 ? 'перерасход' : 'осталось'} {formatAmount(Math.abs(state.left), budget.currency)}{state.left >= -0.005 && ` из ${formatAmount(state.available, budget.currency)}`}
        </span>
      )}
    </label>
  );
}
