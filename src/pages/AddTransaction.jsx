import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import CollapsibleChips from '../components/CollapsibleChips';
import { sortByUsage } from '../utils/chipRows';
import CategoryIcon from '../components/CategoryIcon';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { newId, todayIso, nowTime } from '../utils/format';
import { CURRENCIES } from '../utils/currencies';
import BudgetField from '../components/BudgetField';
import RateField from '../components/RateField';
import { useRateFields } from '../hooks/useRateFields';
import { initialState, parsePositive, setMainAmount, stateFromLegs } from '../utils/transferRate';
import BottomSheet from '../components/BottomSheet';
import TemplateStrip from '../components/TemplateStrip';
import { templatePrefill, templateFromForm } from '../utils/templates';
import { useBalanceChip } from '../hooks/useBalanceChip';
import EditAdjustment from './EditAdjustment';
import EditInterest from './EditInterest';
import { confirmDialog } from '../utils/confirm';

export default function AddTransaction() {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    categories, transactions, wallets, tags: knownTags, templates,
    addTransaction, updateTransaction, deleteTransaction, saveTemplate,
  } = useApp();

  const editing = Boolean(params.id);
  const editingTx = editing ? transactions.find((t) => t.id === params.id) : null;
  // 'expense' | 'income' — переключается прямо в форме (в т.ч. при правке).
  const [type, setType] = useState(() => (editing ? editingTx?.type : params.type));
  const isExpense = type === 'expense';
  // Минус в начале суммы — операция уменьшает итог своего вида: расход с
  // минусом — возврат/компенсация (деньги пришли на кошелёк), доход с минусом —
  // деньги ушли. Поля курса работают с величиной, знак живёт отдельно: neg —
  // текст введённого префикса («−», «-»), чтобы поле показывало ровно набранное.
  const [neg, setNeg] = useState(() => (editingTx && (
    editingTx.type === 'expense' ? editingTx.amount > 0 : editingTx.amount < 0
  ) ? '−' : ''));
  const moneyIn = isExpense === Boolean(neg); // возврат расхода или обычный доход

  const activeWallets = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const currencyOf = (name) => wallets.find((w) => w.name === name)?.currency || '';

  // Последний использованный кошелёк — из самой свежей операции с активным кошельком.
  const lastUsedWalletId = useMemo(() => {
    const activeIds = new Set(activeWallets.map((w) => w.name));
    let latest = null;
    for (const tx of transactions) {
      if (!activeIds.has(tx.wallet)) continue;
      const key = `${tx.date} ${tx.time || ''}`;
      if (!latest || key > latest.key) latest = { key, wallet: tx.wallet };
    }
    return latest?.wallet || '';
  }, [transactions, activeWallets]);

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

  // ?tpl=… — новая операция по шаблону: заданные в нём поля подставляются в
  // форму, остальные — как обычно. Сохраняет всё равно кнопка «Сохранить».
  const [prefill] = useState(() => {
    const tpl = !editing && templates.find((t) => t.id === searchParams.get('tpl'));
    return tpl && tpl.type === type ? templatePrefill(tpl, { wallets, categories, tags: knownTags }) : {};
  });

  const [walletId, setWalletId] = useState(
    () => {
      if (prefill.wallet) return prefill.wallet;
      // ?wallet=… — кошелёк, выбранный на главной (если он активен)
      const preset = editingTx ? null : searchParams.get('wallet');
      if (preset && activeWallets.some((w) => w.name === preset)) return preset;
      if (editingTx?.wallet) return editingTx.wallet;
      return lastUsedWalletId || activeWallets[0]?.name || '';
    },
  );
  const walletCurrency = currencyOf(walletId);

  // Валюта ввода по умолчанию — валюта кошелька; другая — из шаблона или руками.
  const [entryCurrency, setEntryCurrency] = useState(
    () => editingTx?.origCurrency || editingTx?.currency || prefill.currency || currencyOf(walletId),
  );
  // Валюту выбрали руками (или её задал шаблон) — при смене кошелька не трогаем.
  const [entryCurrencyTouched, setEntryCurrencyTouched] = useState(editing || Boolean(prefill.currency));

  // Новая операция может прийти с предвыбранной категорией (?category=… —
  // тап по категории на кольце главного экрана), если она доступна для типа.
  const [category, setCategory] = useState(() => {
    if (editingTx) return editingTx.category || '';
    if (prefill.category) return prefill.category;
    const preset = searchParams.get('category');
    return preset && available.some((c) => c.name === preset) ? preset : '';
  });
  const selectedCategory = useMemo(() => (category ? [category] : []), [category]);
  const [date, setDate] = useState(() => editingTx?.date || todayIso());
  const [time, setTime] = useState(() => editingTx?.time || nowTime());
  const [note, setNote] = useState(() => editingTx?.note || prefill.note || '');
  const [tags, setTags] = useState(() => editingTx?.tags || prefill.tags || []);
  const [budget, setBudget] = useState(() => editingTx?.budget || ''); // '' — автоматически
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const changeType = (next) => {
    if (next === type) return;
    setType(next);
    // Категория другого типа к новому не подходит — выбрать заново.
    const cat = categories.find((c) => c.name === category);
    if (cat && cat.kind !== next && cat.kind !== 'both') setCategory('');
  };

  const changeWallet = (id) => {
    // Валюту ввода, выбранную руками, не сбрасываем; иначе — валюта нового
    // кошелька. Сумму в валюте кошелька пересчитает смена пары валют.
    setWalletId(id);
    if (!entryCurrencyTouched) setEntryCurrency(currencyOf(id));
  };

  // Шаблоны этого типа — чипами над формой (только для новой операции).
  const typeTemplates = useMemo(
    () => (editing ? [] : templates.filter((t) => t.type === type)),
    [editing, templates, type],
  );
  // Применить шаблон к уже открытой форме: заданные в нём поля заменяют
  // текущие, незаданные остаются как есть (введённую сумму не теряем). Курса в
  // шаблоне нет: каждый раз — рыночный на дату формы (режим 'auto'), сумма в
  // валюте кошелька считается заново. Если шаблон сменил пару валют, курс
  // новой пары подгрузит смена пары (более поздний запрос побеждает).
  const applyTemplate = (tpl) => {
    const p = templatePrefill(tpl, { wallets, categories, tags: knownTags });
    if (p.wallet) setWalletId(p.wallet);
    if (p.currency) {
      setEntryCurrency(p.currency);
      setEntryCurrencyTouched(true);
    } else if (p.wallet && !entryCurrencyTouched) {
      setEntryCurrency(currencyOf(p.wallet));
    }
    if (p.amount) rf.setAmounts((s) => setMainAmount(s, p.amount, { from: entryCurrency, to: walletCurrency }));
    rf.restoreRate();
    if (p.category) setCategory(p.category);
    if (p.tags) setTags(p.tags);
    if (p.note) setNote(p.note);
  };

  // «Сохранить как шаблон»: шторка с именем и галочками — какие поля формы
  // запомнить. Незаполненные поля не предлагаются; валюта — только если она
  // отличается от валюты кошелька (иначе шаблон и так возьмёт валюту кошелька).
  const tplSheetRef = useRef(null);
  const [tplSheet, setTplSheet] = useState(null); // { name, pick, error } | null
  const openTplSheet = () => {
    const has = {
      wallet: Boolean(walletId),
      currency: Boolean(entryCurrency) && entryCurrency !== walletCurrency,
      amount: Number(String(amount).replace(',', '.')) > 0,
      category: Boolean(category),
      tags: tags.length > 0,
      note: Boolean(note.trim()),
    };
    setTplSheet({ name: category || '', pick: has, has, error: null, busy: false });
  };
  const submitTemplate = async () => {
    const name = tplSheet.name.trim();
    if (!name) { setTplSheet((s) => ({ ...s, error: 'Введите название шаблона' })); return; }
    setTplSheet((s) => ({ ...s, busy: true, error: null }));
    try {
      await saveTemplate(templateFromForm(
        { type, wallet: walletId, currency: entryCurrency, walletCurrency, amount, category, tags, note },
        tplSheet.pick,
        { name },
      ));
      tplSheetRef.current?.close();
    } catch {
      setTplSheet((s) => ({ ...s, busy: false, error: 'Не удалось сохранить шаблон' }));
    }
  };

  const crossCurrency = entryCurrency && walletCurrency && entryCurrency !== walletCurrency;

  // Сумма в валюте ввода (out) — курс — сумма в валюте кошелька (in): та же
  // очередь пересчёта, что у перевода (utils/transferRate.js). Поля курса и
  // суммы в валюте кошелька видны, только когда валюты разные; иначе in = out.
  // amount в сторе знаковый (расход < 0) — в полях ВЕЛИЧИНЫ. При правке курс —
  // из сохранённых сумм (origAmount → amount), рыночный не подставляется.
  const rf = useRateFields({
    from: entryCurrency,
    to: walletCurrency,
    date,
    keepFirstPair: editing,
    resetOrderOnPairChange: true,
    initial: () => {
      if (!editingTx) return { ...initialState(), out: prefill.amount || '' };
      const inWallet = Math.abs(editingTx.amount);
      return stateFromLegs(editingTx.origCurrency ? editingTx.origAmount : inWallet, inWallet);
    },
  });
  const { amounts, edit, calcClass, calcHint, focusProps } = rf;
  const amount = amounts.out;
  const setMagnitude = edit('out');
  const setAmount = (text) => {
    const m = String(text ?? '').match(/^\s*[-−–—]\s*/);
    setNeg(m ? m[0] : '');
    setMagnitude(m ? text.slice(m[0].length) : text);
  };

  // Быстрые суммы: весь баланс кошелька — в валюте кошелька и (по курсу формы,
  // пока его нет — по рыночному) в валюте ввода.
  const balanceInWallet = useBalanceChip(walletId, walletCurrency);
  const balanceInEntryMarket = useBalanceChip(walletId, entryCurrency);
  const balanceInEntry = crossCurrency && balanceInWallet.length && amounts.k
    ? [{ ...balanceInWallet[0], value: balanceInWallet[0].value / amounts.k, currency: entryCurrency, approx: true }]
    : balanceInEntryMarket;

  // Теги — управляемый словарь: выбираем готовые чипами, новые заводятся на странице «Теги».
  // Архивные (archived) теги в подсказки не попадают.
  const allTags = useMemo(
    () =>
      knownTags
        .filter((t) => !t.archived)
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b, 'ru')),
    [knownTags],
  );

  // Порядок недавнего использования: тег, засветившийся в свежих операциях, идёт раньше.
  const recentTags = useMemo(() => {
    const sorted = [...transactions].sort((a, b) => {
      const ka = `${a.date} ${a.time || ''}`;
      const kb = `${b.date} ${b.time || ''}`;
      return ka < kb ? 1 : ka > kb ? -1 : 0;
    });
    const seen = new Set();
    const order = [];
    for (const tx of sorted) {
      for (const t of tx.tags || []) {
        if (!seen.has(t) && allTags.includes(t)) { seen.add(t); order.push(t); }
      }
    }
    return order;
  }, [transactions, allTags]);

  const RECENT_LIMIT = 10;
  // Свёрнутый вид: выбранные всегда видны, дальше — недавние (или весь словарь, если истории нет).
  const dedup = (list) => {
    const seen = new Set();
    const out = [];
    for (const t of list) { if (!seen.has(t)) { seen.add(t); out.push(t); } }
    return out;
  };
  const collapsedTags = useMemo(() => {
    const base = recentTags.length ? recentTags : allTags;
    const merged = dedup([...tags, ...base]);
    return merged.slice(0, Math.max(RECENT_LIMIT, tags.length));
  }, [recentTags, allTags, tags]);
  const expandedTags = useMemo(() => dedup([...tags, ...allTags]), [allTags, tags]);

  const [showAllTags, setShowAllTags] = useState(false);
  const shownTags = showAllTags ? expandedTags : collapsedTags;
  const hasMoreTags = expandedTags.length > collapsedTags.length;

  const toggleTag = (tag) =>
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  // Корректировку и проценты правим отдельными формами; перевод — только удаляем.
  if (editing && editingTx?.type === 'adjust') {
    return <EditAdjustment tx={editingTx} />;
  }
  if (editing && editingTx?.type === 'interest') {
    return <EditInterest tx={editingTx} />;
  }
  const special = editingTx && editingTx.type === 'transfer';
  if (editing && (!editingTx || special)) {
    return (
      <div className="page">
        <header className="page__header page__header--with-back">
          <BackButton />
          <h1>Операция</h1>
        </header>
        {!editingTx ? (
          <p className="muted">Операция не найдена.</p>
        ) : (
          <>
            <p className="muted">
              Перевод между кошельками нельзя отредактировать — только удалить.
            </p>
            <button
              className="btn btn--block btn--expense"
              onClick={async () => { if (!(await confirmDialog({ title: 'Удалить операцию?' }))) return; await deleteTransaction(editingTx.id); navigate(-1); }}
            >
              Удалить
            </button>
          </>
        )}
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!walletId) { setFormError('Выберите кошелёк'); return; }
    const value = parsePositive(amount);
    if (!value) { setFormError('Введите сумму'); return; }
    if (!category) { setFormError('Выберите категорию'); return; }

    let finalAmount = value;
    let origAmount = null;
    let origCurrency = '';
    if (crossCurrency) {
      finalAmount = parsePositive(amounts.in);
      if (!finalAmount) {
        setFormError(rf.rateStatus === 'loading'
          ? 'Курс ещё загружается — подождите секунду'
          : `Укажите сумму в валюте кошелька (${walletCurrency})`);
        return;
      }
      origAmount = value;
      origCurrency = entryCurrency;
    }

    // amount — знаковый вклад в баланс: обычный расход < 0, с минусом (возврат) > 0;
    // обычный доход > 0, с минусом < 0. При кросс-валютной операции всегда пишем курс
    // rate = сумма в валюте кошелька / сумма в валюте ввода.
    const finalSigned = moneyIn ? finalAmount : -finalAmount;
    const rate = origAmount ? finalAmount / origAmount : null;
    const tx = {
      id: editingTx?.id || newId(),
      date, time, type, amount: finalSigned, category, note: note.trim(), tags,
      wallet: walletId, currency: walletCurrency, origAmount, origCurrency,
      groupId: '', rate, budget: isExpense ? budget : '',
    };
    setSaving(true);
    try {
      if (editing) await updateTransaction(tx);
      else await addTransaction(tx);
      navigate(-1);
    } catch (err) {
      setFormError('Не удалось сохранить. Попробуйте снова.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!(await confirmDialog({ title: 'Удалить операцию?' }))) return;
    setSaving(true);
    try {
      await deleteTransaction(editingTx.id);
      navigate(-1);
    } catch {
      setFormError('Не удалось удалить.');
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton />
        <h1>{editing ? 'Редактировать' : isExpense ? 'Новый расход' : 'Новый доход'}</h1>
      </header>

      {typeTemplates.length > 0 && (
        <TemplateStrip
          className="tpl-strip--form"
          templates={typeTemplates}
          categories={categories}
          wallets={wallets}
          onTap={applyTemplate}
        />
      )}

      <form className="form" onSubmit={handleSubmit}>
        <div className="type-switch" role="radiogroup" aria-label="Тип операции">
          {[['expense', 'Расход'], ['income', 'Доход']].map(([value, label]) => (
            <button
              type="button"
              key={value}
              role="radio"
              aria-checked={type === value}
              className={`type-switch__btn type-switch__btn--${value}${type === value ? ' type-switch__btn--active' : ''}`}
              onClick={() => changeType(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="field">
          <span className="field__label">Кошелёк</span>
          <select className="field__input field__input--select" value={walletId} onChange={(e) => changeWallet(e.target.value)}>
            {activeWallets.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Сумма{calcHint('out')}</span>
          <AmountInput
            className={`field__input field__input--amount${calcClass('out')}`}
            value={neg + amount}
            onChange={setAmount}
            {...focusProps('out')}
            autoFocus={!editing}
            quickAmounts={balanceInEntry}
            trailing={(
              <select className={`field__input field__input--select amount-row__cur${crossCurrency ? ' amount-row__cur--foreign' : ''}`} title={crossCurrency ? `Не валюта кошелька (${walletCurrency})` : undefined} value={entryCurrency} onChange={(e) => { setEntryCurrency(e.target.value); setEntryCurrencyTouched(true); }}>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            )}
          />
        </label>

        {crossCurrency && <RateField rf={rf} />}

        {crossCurrency && (
          <label className="field">
            <span className="field__label">
              {moneyIn ? 'Зачислить на кошелёк' : 'Списать с кошелька'}, {walletCurrency}{calcHint('in')}
            </span>
            <AmountInput className={`field__input field__input--amount${calcClass('in')}`} value={amounts.in} onChange={edit('in')} {...focusProps('in')} quickAmounts={balanceInWallet} />
          </label>
        )}

        <div className="field">
          <span className="field__label">Категория</span>
          {available.length === 0 ? (
            <p className="muted">Нет активных категорий этого типа. <button type="button" className="link-btn-inline" onClick={() => navigate('/categories')}>Добавить</button></p>
          ) : (
            <CollapsibleChips
              className="category-grid"
              chipClass="category-chip"
              items={categoryItems}
              selected={selectedCategory}
              onPick={setCategory}
              collapseOnPick
            />
          )}
        </div>

        <div className="field">
          <span className="field__label">Дата и время</span>
          <div className="datetime-row">
            <input className="field__input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <input className="field__input datetime-row__time" type="time" value={(time || '').slice(0, 5)} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>

        <div className="field">
          <span className="field__label">Теги (необязательно)</span>
          {expandedTags.length === 0 ? (
            <p className="muted">Тегов пока нет. <button type="button" className="link-btn-inline" onClick={() => navigate('/tags')}>Создать</button></p>
          ) : (
            <>
              <div className="tag-picker">
                {shownTags.map((t) => (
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
              {hasMoreTags && (
                <button type="button" className="link-btn-inline tag-picker__toggle" onClick={() => setShowAllTags((v) => !v)}>
                  {showAllTags ? 'Свернуть' : 'Показать все теги'}
                </button>
              )}
            </>
          )}
        </div>

        {isExpense && (
          <BudgetField value={budget} onChange={setBudget} category={category} tags={tags} date={date} />
        )}

        <label className="field">
          <span className="field__label">Заметка (необязательно)</span>
          <input className="field__input" type="text" placeholder="Например: обед с коллегами" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        {formError && <p className="form-error">{formError}</p>}

        <button type="submit" className="btn btn--block btn--primary" disabled={saving}>
          {saving ? 'Сохраняю…' : 'Сохранить'}
        </button>
        <button type="button" className="btn btn--block tpl-save-btn" onClick={openTplSheet} disabled={saving}>
          ☆ Сохранить как шаблон
        </button>
        {editing && (
          <button type="button" className="btn btn--block btn--danger" onClick={handleDelete} disabled={saving}>
            Удалить операцию
          </button>
        )}
      </form>

      {tplSheet && (
        <BottomSheet ref={tplSheetRef} title="Новый шаблон" onClose={() => setTplSheet(null)}>
          <div className="form tpl-save">
            <input
              className="field__input"
              type="text"
              placeholder="Название шаблона, например «Кофе»"
              value={tplSheet.name}
              onChange={(e) => setTplSheet((s) => ({ ...s, name: e.target.value }))}
              autoFocus
            />
            <div className="field">
              <span className="field__label">Запомнить в шаблоне ({isExpense ? 'расход' : 'доход'})</span>
              {[
                ['wallet', 'Кошелёк', walletId],
                ['currency', 'Валюта', entryCurrency],
                ['amount', 'Сумма', amount],
                ['category', 'Категория', category],
                ['tags', 'Теги', tags.join(', ')],
                ['note', 'Заметка', note.trim()],
              ].filter(([k]) => tplSheet.has[k]).map(([k, label, value]) => (
                <label key={k} className="tpl-save__row">
                  <input
                    type="checkbox"
                    checked={tplSheet.pick[k]}
                    onChange={(e) => setTplSheet((s) => ({ ...s, pick: { ...s.pick, [k]: e.target.checked } }))}
                  />
                  <span>{label}</span>
                  <span className="muted tpl-save__value">{value}</span>
                </label>
              ))}
              <span className="muted hint">Не отмеченное останется пустым — его заполните при вводе.</span>
            </div>
            {tplSheet.error && <p className="form-error">{tplSheet.error}</p>}
            <button type="button" className="btn btn--block btn--primary" onClick={submitTemplate} disabled={tplSheet.busy}>
              Сохранить шаблон
            </button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
