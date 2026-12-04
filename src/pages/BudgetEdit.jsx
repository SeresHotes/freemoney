import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import CategoryIcon from '../components/CategoryIcon';
import ChipMultiSelect from '../components/ChipMultiSelect';
import { useApp } from '../context/AppContext';
import { useBaseRates } from '../hooks/useBaseRates';
import { CURRENCIES, formatAmount } from '../utils/currencies';
import { sortByUsage } from '../utils/chipRows';
import { monthLabel, todayIso } from '../utils/format';
import { MONTH_RE, budgetMonth, budgetMonthKey, budgetsOf, normalizeBudget } from '../utils/budgets';

// Создание / правка конверта (см. utils/budgets.js). ?month=YYYY-MM — на какой месяц новый.
export default function BudgetEdit() {
  const { id: idParam } = useParams();
  const navigate = useNavigate();
  const { budgets, categories, tags: knownTags, transactions, baseCurrency, budgetShift, saveBudget } = useApp();

  const editing = idParam != null;
  const current = editing ? budgets.find((b) => b.id === decodeURIComponent(idParam)) : null;
  const [searchParams] = useSearchParams();
  const monthParam = searchParams.get('month');
  const month = current?.month || (MONTH_RE.test(monthParam) ? monthParam : budgetMonthKey(todayIso(), budgetShift));

  const [name, setName] = useState(current?.name || '');
  const [amount, setAmount] = useState(current ? String(current.amount) : '');
  const [currency, setCurrency] = useState(current?.currency || baseCurrency);
  const [cats, setCats] = useState(current?.categories || []);
  const [tags, setTags] = useState(current?.tags || []);
  const [rollover, setRollover] = useState(Boolean(current?.rollover));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  // Сколько прибавит (или отнимет) остаток прошлого месяца при нынешних полях формы.
  const { toBase } = useBaseRates(baseCurrency);
  const carry = useMemo(() => {
    if (!rollover) return 0;
    const draft = normalizeBudget({ ...current, id: current?.id || 'draft', name, month, currency, rollover });
    const list = [...budgets.filter((b) => b.id !== draft.id), draft];
    return budgetMonth(list, transactions, month, toBase, baseCurrency, budgetShift).byId.get(draft.id).carry;
  }, [rollover, current, name, month, currency, budgets, transactions, toBase, baseCurrency, budgetShift]);

  // Архивные категории и теги остаются в выборе, если бюджет на них уже ссылается.
  const catOptions = useMemo(
    () => sortByUsage(
      categories.filter((c) => (!c.archived && c.kind !== 'income') || current?.categories.includes(c.name)),
      transactions, todayIso(),
    ).map((c) => ({ value: c.name, label: <><CategoryIcon icon={c.icon} color={c.color} /> {c.name}</> })),
    [categories, transactions, current],
  );
  const tagOptions = useMemo(
    () => knownTags.filter((t) => !t.archived || current?.tags.includes(t.name))
      .map((t) => t.name).sort((a, b) => a.localeCompare(b, 'ru')).map((t) => ({ value: t, label: t })),
    [knownTags, current],
  );

  if (editing && !current) {
    return (
      <div className="page">
        <header className="page__header page__header--with-back">
          <BackButton fallback="/budgets" />
          <h1>Конверт</h1>
        </header>
        <p className="muted">Конверт не найден.</p>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const title = name.trim();
    if (!title) { setFormError('Введите название'); return; }
    // По имени конверты разных месяцев сходятся в фильтре «Операций».
    if (budgetsOf(budgets, month).some((b) => b.name === title && b.id !== current?.id)) {
      setFormError('Такой конверт в этом месяце уже есть');
      return;
    }
    const value = Number(amount.trim().replace(',', '.'));
    if (!amount.trim() || !(value >= 0)) { setFormError('Введите сумму'); return; }
    setBusy(true);
    try {
      await saveBudget({
        ...(current || {}),
        name: title, month, amount: value, currency, categories: cats, tags, rollover,
      });
      navigate(-1);
    } catch {
      setFormError('Не удалось сохранить');
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/budgets" />
        <h1>{editing ? 'Конверт' : 'Новый конверт'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <input className="field__input" type="text" aria-label="Название" placeholder="Название, например «Путешествия»" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!editing} />

        <label className="field">
          <span className="field__label">Сумма на {monthLabel(month).replace(/\s*г\.?$/, '')}</span>
          <AmountInput
            value={amount}
            onChange={setAmount}
            trailing={(
              <select className="field__input field__input--select amount-row__cur" aria-label="Валюта" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            )}
          />
        </label>

        <div className="field">
          <span className="field__label">Какие расходы сюда попадают</span>
          <ChipMultiSelect collapsible label="Категории" options={catOptions} selected={cats} onChange={setCats} />
          {tagOptions.length > 0 && <ChipMultiSelect label="Теги" options={tagOptions} selected={tags} onChange={setTags} />}
          {cats.length > 0 && tags.length > 0 && (
            <span className="muted budget-edit__note">Должны совпасть и категория, и хотя бы один тег.</span>
          )}
        </div>

        <div className="field">
          <label className="tpl-save__row">
            <input type="checkbox" checked={rollover} onChange={(e) => setRollover(e.target.checked)} />
            <span>Добавлять остаток прошлого месяца</span>
          </label>
          {Math.abs(carry) > 0.005 && (
            <span className="muted budget-edit__note">Сейчас: {carry > 0 ? '+' : '−'}{formatAmount(Math.abs(carry), currency)}</span>
          )}
        </div>

        {formError && <p className="form-error">{formError}</p>}
        <button className="btn btn--block btn--primary" type="submit" disabled={busy}>Сохранить</button>
      </form>
    </div>
  );
}
