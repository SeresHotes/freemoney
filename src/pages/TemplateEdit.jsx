import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import CollapsibleChips from '../components/CollapsibleChips';
import { sortByUsage } from '../utils/chipRows';
import { todayIso } from '../utils/format';
import CategoryIcon from '../components/CategoryIcon';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { CURRENCIES } from '../utils/currencies';
import { confirmDialog } from '../utils/confirm';

// Создание / правка шаблона операции. Обязательны только название и тип;
// любое другое поле можно оставить «не задано» — тогда форма операции возьмёт
// своё значение по умолчанию (кошелёк — последний/выбранный, валюта — кошелька).
export default function TemplateEdit() {
  const { id: idParam } = useParams();
  const navigate = useNavigate();
  const { templates, wallets, categories, transactions, tags: knownTags, saveTemplate, deleteTemplate } = useApp();

  const editing = idParam != null;
  const current = editing ? templates.find((t) => t.id === decodeURIComponent(idParam)) : null;

  const [name, setName] = useState(current?.name || '');
  const [type, setType] = useState(current?.type || 'expense');
  const [wallet, setWallet] = useState(current?.wallet || '');
  const [currency, setCurrency] = useState(current?.currency || '');
  const [amount, setAmount] = useState(current?.amount ? String(current.amount) : '');
  const [category, setCategory] = useState(current?.category || '');
  const [tags, setTags] = useState(current?.tags || []);
  const [note, setNote] = useState(current?.note || '');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  // Архивный кошелёк, на который уже ссылается шаблон, оставляем в списке, чтобы
  // правка других полей не сбросила его молча.
  const walletOptions = useMemo(
    () => wallets.filter((w) => !w.archived || w.name === current?.wallet),
    [wallets, current],
  );
  const available = useMemo(
    () => categories.filter((c) => !c.archived && (c.kind === type || c.kind === 'both')),
    [categories, type],
  );
  // Чипы категорий: частые — первыми (видно три строки, остальное под «Ещё N»).
  const categoryItems = useMemo(
    () => sortByUsage(available, transactions, todayIso()).map((c) => ({
      key: c.name,
      label: <><CategoryIcon icon={c.icon} color={c.color} className="category-chip__icon" />{c.name}</>,
    })),
    [available, transactions],
  );
  const selectedCategory = useMemo(() => (category ? [category] : []), [category]);
  const allTags = useMemo(
    () => [...new Set([...tags, ...knownTags.filter((t) => !t.archived).map((t) => t.name)])]
      .sort((a, b) => a.localeCompare(b, 'ru')),
    [knownTags, tags],
  );
  const walletCurrency = wallets.find((w) => w.name === wallet)?.currency || '';

  if (editing && !current) {
    return (
      <div className="page">
        <header className="page__header page__header--with-back">
          <BackButton fallback="/templates" />
          <h1>Шаблон</h1>
        </header>
        <p className="muted">Шаблон не найден.</p>
      </div>
    );
  }

  const changeType = (next) => {
    setType(next);
    // Категория другого типа шаблону больше не подходит.
    const c = categories.find((x) => x.name === category);
    if (c && c.kind !== next && c.kind !== 'both') setCategory('');
  };

  const toggleTag = (t) => setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) { setFormError('Введите название'); return; }
    const raw = amount.trim();
    const value = raw ? Number(raw.replace(',', '.')) : null;
    if (raw && (!value || value <= 0)) { setFormError('Сумма — число больше нуля (или оставьте пустой)'); return; }
    setBusy(true);
    try {
      await saveTemplate({
        ...(current || {}),
        name: trimmed, type, wallet, currency, amount: value, category, tags, note: note.trim(),
      });
      navigate(-1);
    } catch {
      setFormError('Не удалось сохранить');
      setBusy(false);
    }
  };

  // Удаление — с подтверждением; после него — плашка «Шаблон удалён · Отменить»
  // (см. deleteTemplate в AppContext), отмена вернёт шаблон на его место.
  const remove = async () => {
    if (!(await confirmDialog({ title: `Удалить шаблон «${current.name}»?` }))) return;
    setBusy(true);
    try {
      await deleteTemplate(current.id);
      navigate(-1);
    } catch {
      setFormError('Не удалось удалить');
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/templates" />
        <h1>{editing ? 'Шаблон' : 'Новый шаблон'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <input className="field__input" type="text" placeholder="Название, например «Кофе»" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!editing} />

        <div className="seg" role="radiogroup" aria-label="Тип">
          {[['expense', 'Расход'], ['income', 'Доход']].map(([k, label]) => (
            <button
              type="button"
              key={k}
              role="radio"
              aria-checked={type === k}
              className={`seg__btn${type === k ? ' seg__btn--active' : ''}`}
              onClick={() => changeType(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="muted tpl-edit__hint">Все поля ниже необязательны: незаданное заполните при вводе операции.</p>

        <label className="field">
          <span className="field__label">Кошелёк</span>
          <select className="field__input field__input--select" value={wallet} onChange={(e) => setWallet(e.target.value)}>
            <option value="">— не задан —</option>
            {walletOptions.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Сумма</span>
          <AmountInput
            value={amount}
            onChange={setAmount}
            placeholder="не задана"
            trailing={(
              <select
                className={`field__input field__input--select amount-row__cur${currency && walletCurrency && currency !== walletCurrency ? ' amount-row__cur--foreign' : ''}`}
                aria-label="Валюта"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
              >
                {/* не задана — валюта кошелька операции */}
                <option value="">{wallet ? walletCurrency : 'авто'}</option>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            )}
          />
        </label>

        <div className="field">
          <span className="field__label">Категория {category ? '' : '· не задана'}</span>
          {available.length === 0 ? (
            <p className="muted">Нет активных категорий этого типа.</p>
          ) : (
            <CollapsibleChips
              className="category-grid"
              chipClass="category-chip"
              items={categoryItems}
              selected={selectedCategory}
              // повторный тап снимает выбор — категория «не задана»
              onPick={(picked) => setCategory((v) => (v === picked ? '' : picked))}
              collapseOnPick
            />
          )}
        </div>

        <div className="field">
          <span className="field__label">Теги</span>
          {allTags.length === 0 ? (
            <p className="muted">Тегов пока нет.</p>
          ) : (
            <div className="tag-picker">
              {allTags.map((t) => (
                <button
                  type="button"
                  key={t}
                  className={`tag-chip tag-chip--pick${tags.includes(t) ? ' tag-chip--active' : ''}`}
                  onClick={() => toggleTag(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>

        <label className="field">
          <span className="field__label">Заметка</span>
          <input className="field__input" type="text" placeholder="не задана" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        {formError && <p className="form-error">{formError}</p>}

        <button className="btn btn--block btn--primary" type="submit" disabled={busy}>Сохранить</button>
        {editing && (
          <button type="button" className="btn btn--block btn--danger" onClick={remove} disabled={busy}>
            🗑️ Удалить шаблон
          </button>
        )}
      </form>
    </div>
  );
}
