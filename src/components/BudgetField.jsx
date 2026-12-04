import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { formatAmount } from '../utils/currencies';
import { monthLabel } from '../utils/format';
import { NO_BUDGET, autoBudget, budgetMonth, budgetMonthKey, budgetOf } from '../utils/budgets';

// Бюджет расхода в форме операции: по умолчанию — выбранный автоматически (по
// категории и тегам), в списке можно указать другой или «Без бюджета».
// value — tx.budget ('' — автоматически). Под списком — сколько осталось в месяце.
export default function BudgetField({ value, onChange, category, tags, date }) {
  const { budgets, transactions, baseCurrency, budgetShift } = useApp();
  const { toBase } = useBaseRates(baseCurrency);
  const month = budgetMonthKey(date, budgetShift);
  const { byId } = useMemo(
    () => budgetMonth(budgets, transactions, month, toBase, baseCurrency, budgetShift),
    [budgets, transactions, month, toBase, baseCurrency, budgetShift],
  );

  const draft = { type: 'expense', category, tags, budget: value };
  // Выбранный бюджет удалён — операция считается автоматически.
  const selected = value === NO_BUDGET || budgets.some((b) => b.id === value) ? value : '';
  // Пока категории нет, автоматический выбор ещё не известен.
  const auto = category ? autoBudget(draft, budgets) : null;
  const budget = selected || category ? budgetOf(draft, budgets) : null;
  const state = budget && byId.get(budget.id);

  return (
    <label className="field">
      <span className="field__label">Бюджет</span>
      <select className="field__input field__input--select" value={selected} onChange={(e) => onChange(e.target.value)}>
        <option value="">{category ? `${auto?.name || 'Без бюджета'} (автоматически)` : 'Автоматически'}</option>
        {budgets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        <option value={NO_BUDGET}>Без бюджета</option>
      </select>
      {state && month && (
        <span className={`budget-edit__note ${state.left < -0.005 ? 'budget-row__left--over' : 'muted'}`}>
          {monthLabel(month).replace(/\s*г\.?$/, '')}: {state.left < -0.005 ? 'перерасход' : 'осталось'} {formatAmount(Math.abs(state.left), budget.currency)}{state.left >= -0.005 && ` из ${formatAmount(state.available, budget.currency)}`}
        </span>
      )}
    </label>
  );
}
