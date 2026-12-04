import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import CategoryIcon from '../components/CategoryIcon';
import ChipMultiSelect from '../components/ChipMultiSelect';
import { useApp } from '../context/AppContext';
import { CURRENCIES } from '../utils/currencies';
import { sortByUsage } from '../utils/chipRows';
import { monthKey, todayIso } from '../utils/format';
import { limitAt, withLimit } from '../utils/budgets';

// Создание / правка бюджета (см. utils/budgets.js). Валюта задаётся при создании:
// лимиты прошлых месяцев записаны в ней.
export default function BudgetEdit() {
  const { id: idParam } = useParams();
  const navigate = useNavigate();
  const { budgets, categories, tags: knownTags, transactions, baseCurrency, saveBudget } = useApp();

  const editing = idParam != null;
  const current = editing ? budgets.find((b) => b.id === decodeURIComponent(idParam)) : null;
  const month = monthKey(todayIso());

  const [name, setName] = useState(current?.name || '');
  const [amount, setAmount] = useState(current ? String(limitAt(current, month)) : '');
  const [currency, setCurrency] = useState(current?.currency || baseCurrency);
  const [cats, setCats] = useState(current?.categories || []);
  const [tags, setTags] = useState(current?.tags || []);
  const [rollover, setRollover] = useState(Boolean(current?.rolloverFrom));
  const [rolloverFrom, setRolloverFrom] = useState(current?.rolloverFrom || month);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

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
          <h1>Бюджет</h1>
        </header>
        <p className="muted">Бюджет не найден.</p>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) { setFormError('Введите название'); return; }
    const value = Number(amount.trim().replace(',', '.'));
    if (!amount.trim() || !(value >= 0)) { setFormError('Введите лимит на месяц'); return; }
    if (rollover && !rolloverFrom) { setFormError('Укажите, с какого месяца копить остаток'); return; }
    setBusy(true);
    try {
      await saveBudget({
        ...(current || {}),
        name, currency, categories: cats, tags,
        limits: withLimit(current?.limits, month, value),
        rolloverFrom: rollover ? rolloverFrom : '',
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
        <h1>{editing ? 'Бюджет' : 'Новый бюджет'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <input className="field__input" type="text" aria-label="Название" placeholder="Название, например «Путешествия»" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!editing} />

        <label className="field">
          <span className="field__label">Лимит на месяц</span>
          <AmountInput
            value={amount}
            onChange={setAmount}
            trailing={(
              <select className="field__input field__input--select amount-row__cur" aria-label="Валюта" value={currency} disabled={editing} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            )}
          />
          {current?.limits[0]?.month < month && <span className="muted budget-edit__note">Новый лимит действует с этого месяца, прошлые не меняются.</span>}
        </label>

        <div className="field">
          <span className="field__label">Какие расходы сюда попадают</span>
          <ChipMultiSelect collapsible label="Категории" options={catOptions} selected={cats} onChange={setCats} />
          {tagOptions.length > 0 && <ChipMultiSelect label="Теги" options={tagOptions} selected={tags} onChange={setTags} />}
          <span className="muted budget-edit__note">
            {cats.length && tags.length
              ? 'Только расходы, у которых совпали и категория, и хотя бы один тег.'
              : cats.length || tags.length
                ? 'Если расход подходит нескольким бюджетам, он идёт в тот, что выше в списке.'
                : 'Без фильтра — все расходы, которые не забрали бюджеты выше.'}
          </span>
        </div>

        <div className="field">
          <label className="tpl-save__row">
            <input type="checkbox" checked={rollover} onChange={(e) => setRollover(e.target.checked)} />
            <span>Копить остаток</span>
          </label>
          <span className="muted budget-edit__note">
            {rollover
              ? 'Неистраченное добавляется к следующему месяцу, перерасход — вычитается.'
              : 'Каждый месяц начинается с полного лимита.'}
          </span>
          {rollover && (
            <label className="field">
              <span className="field__label">Начиная с месяца</span>
              <input className="field__input" type="month" max={month} value={rolloverFrom} onChange={(e) => setRolloverFrom(e.target.value)} />
            </label>
          )}
        </div>

        {formError && <p className="form-error">{formError}</p>}
        <button className="btn btn--block btn--primary" type="submit" disabled={busy}>Сохранить</button>
      </form>
    </div>
  );
}
