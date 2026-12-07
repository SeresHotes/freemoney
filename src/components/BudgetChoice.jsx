import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { formatAmount } from '../utils/currencies';
import { NO_BUDGET, autoBudget, budgetMonth, budgetMonthKey, budgetsOf } from '../utils/budgets';

// Конверт расхода в форме операции: по умолчанию — выбранный автоматически (по
// категории и тегам), в шторке можно указать другой или «Без конверта». Конверты —
// месяца операции; на него бюджета нет — строки конверта тоже нет (list пустой).
// value — tx.budget ('' — автоматически).
export function useBudgetChoice({ value, category, tags, date }) {
  const { budgets, budgetShift, transactions, baseCurrency } = useApp();
  const { toBase } = useBaseRates(baseCurrency);
  const month = budgetMonthKey(date, budgetShift);
  const list = useMemo(() => budgetsOf(budgets, month), [budgets, month]);
  const { byId } = useMemo(
    () => budgetMonth(budgets, transactions, month, toBase, baseCurrency, budgetShift),
    [budgets, transactions, month, toBase, baseCurrency, budgetShift],
  );
  // Выбранный конверт удалён или из другого месяца — считается автоматически.
  const picked = list.find((b) => b.id === value);
  const selected = value === NO_BUDGET || picked ? value : '';
  // Пока категории нет, автоматический выбор ещё не известен.
  const auto = category ? autoBudget({ type: 'expense', category, tags }, list) : null;
  const budget = picked || (selected === NO_BUDGET ? null : auto);
  return { month, list, selected, auto, budget, state: budget && byId.get(budget.id), byId };
}

// «осталось 26 150 ₽» / «перерасход 1 200 ₽» — для подписи конверта.
export function budgetLeftText(state, currency, { full = false } = {}) {
  if (!state) return '';
  if (state.left < -0.005) return `перерасход ${formatAmount(Math.abs(state.left), currency)}`;
  return `осталось ${formatAmount(state.left, currency)}${full ? ` из ${formatAmount(state.available, currency)}` : ''}`;
}

// Список выбора конверта (содержимое шторки).
export function BudgetChoiceList({ choice, category, onPick }) {
  const { list, selected, auto, byId } = choice;
  const row = (value, name, note, over) => (
    <li key={value || 'auto'}>
      <button
        type="button"
        className={`entry-list__row${selected === value ? ' entry-list__row--on' : ''}`}
        onClick={() => onPick(value)}
      >
        <span>{name}</span>
        {note && <span className={over ? 'budget-row__left--over' : 'muted'}>{note}</span>}
      </button>
    </li>
  );
  return (
    <ul className="entry-list">
      {row('', 'Автоматически', category ? (auto?.name || 'без конверта') : '')}
      {list.map((b) => {
        const s = byId.get(b.id);
        return row(b.id, b.name, budgetLeftText(s, b.currency), s && s.left < -0.005);
      })}
      {row(NO_BUDGET, 'Без конверта')}
    </ul>
  );
}
