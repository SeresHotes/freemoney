import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import CategoryIcon from '../components/CategoryIcon';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { newId, todayIso, nowTime } from '../utils/format';
import { CURRENCIES } from '../utils/currencies';
import { useRate } from '../hooks/useRate';
import { convertInput } from '../utils/finance';
import BottomSheet from '../components/BottomSheet';
import TemplateStrip from '../components/TemplateStrip';
import { templatePrefill, templateFromForm } from '../utils/templates';
import { useBalanceChip } from '../hooks/useBalanceChip';
import EditAdjustment from './EditAdjustment';
import EditInterest from './EditInterest';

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
  const type = editing ? editingTx?.type : params.type; // 'expense' | 'income'
  const isExpense = type === 'expense';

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

  // amount в сторе знаковый (расход < 0) — в поле показываем ВЕЛИЧИНУ.
  const [amount, setAmount] = useState(() =>
    editingTx ? String(editingTx.origAmount ?? Math.abs(editingTx.amount)) : prefill.amount || '',
  );
  // Валюта ввода по умолчанию — валюта кошелька; другая — из шаблона или руками.
  const [entryCurrency, setEntryCurrency] = useState(
    () => editingTx?.origCurrency || editingTx?.currency || prefill.currency || currencyOf(walletId),
  );
  // Валюту выбрали руками (или её задал шаблон) — при смене кошелька не трогаем.
  const [entryCurrencyTouched, setEntryCurrencyTouched] = useState(editing || Boolean(prefill.currency));
  // Сумма в валюте кошелька, вписанная руками (walletAmountTouched); иначе она
  // считается из суммы ввода по курсу прямо при рендере — без отставания от
  // последних введённых цифр и без курса прежней пары валют.
  const [walletAmount, setWalletAmount] = useState('');
  const [walletAmountTouched, setWalletAmountTouched] = useState(false);

  // Новая операция может прийти с предвыбранной категорией (?category=… —
  // тап по категории на кольце главного экрана), если она доступна для типа.
  const [category, setCategory] = useState(() => {
    if (editingTx) return editingTx.category || '';
    if (prefill.category) return prefill.category;
    const preset = searchParams.get('category');
    return preset && available.some((c) => c.name === preset) ? preset : '';
  });
  const [date, setDate] = useState(() => editingTx?.date || todayIso());
  const [time, setTime] = useState(() => editingTx?.time || nowTime());
  const [note, setNote] = useState(() => editingTx?.note || prefill.note || '');
  const [tags, setTags] = useState(() => editingTx?.tags || prefill.tags || []);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const changeWallet = (id) => {
    // Валюту ввода, выбранную руками, не сбрасываем; иначе — валюта нового
    // кошелька. Сумму списания пересчитаем заново под его валюту.
    setWalletId(id);
    if (!entryCurrencyTouched) setEntryCurrency(currencyOf(id));
    setWalletAmountTouched(false);
  };

  // Шаблоны этого типа — чипами над формой (только для новой операции).
  const typeTemplates = useMemo(
    () => (editing ? [] : templates.filter((t) => t.type === type)),
    [editing, templates, type],
  );
  // Применить шаблон к уже открытой форме: заданные в нём поля заменяют
  // текущие, незаданные остаются как есть (введённую сумму не теряем).
  const applyTemplate = (tpl) => {
    const p = templatePrefill(tpl, { wallets, categories, tags: knownTags });
    if (p.wallet) setWalletId(p.wallet);
    if (p.currency) {
      setEntryCurrency(p.currency);
      setEntryCurrencyTouched(true);
    } else if (p.wallet && !entryCurrencyTouched) {
      setEntryCurrency(currencyOf(p.wallet));
    }
    if (p.wallet || p.currency) setWalletAmountTouched(false);
    if (p.amount) setAmount(p.amount);
    if (p.category) setCategory(p.category);
    if (p.tags) setTags(p.tags);
    if (p.note) setNote(p.note);
  };

  // «Сохранить как шаблон»: шторка с именем и галочками — какие поля формы
  // запомнить. Незаполненные поля не предлагаются; валюта — только если она
  // отличается от валюты кошелька (иначе шаблон и так возьмёт валюту кошелька).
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
        { type, wallet: walletId, currency: entryCurrency, amount, category, tags, note },
        tplSheet.pick,
        { name },
      ));
      setTplSheet(null);
    } catch {
      setTplSheet((s) => ({ ...s, busy: false, error: 'Не удалось сохранить шаблон' }));
    }
  };

  const crossCurrency = entryCurrency && walletCurrency && entryCurrency !== walletCurrency;

  // Быстрые суммы: весь баланс кошелька — в валюте ввода (по курсу) и в валюте кошелька.
  const balanceInEntry = useBalanceChip(walletId, entryCurrency);
  const balanceInWallet = useBalanceChip(walletId, walletCurrency);

  // Правка операции в чужой валюте: пока валюты те же, действует курс, по
  // которому её записали (сумма списания могла быть вписана руками), — при
  // изменении суммы ввода списание пересчитывается по нему, а не остаётся старым.
  const storedRate = editingTx?.origCurrency && editingTx.origAmount
    && entryCurrency === editingTx.origCurrency && walletCurrency === editingTx.currency
    ? Math.abs(editingTx.amount) / Math.abs(editingTx.origAmount) : null;
  const market = useRate(crossCurrency && !storedRate ? entryCurrency : '', walletCurrency, date);
  const rate = storedRate || market.rate;
  // Сумму ввода не меняли — списание то же, что записано (без округления курса).
  const unchangedEdit = storedRate && Number(String(amount).replace(',', '.')) === Math.abs(editingTx.origAmount);
  const shownWalletAmount = walletAmountTouched ? walletAmount
    : unchangedEdit ? String(Math.abs(editingTx.amount)) : convertInput(amount, rate);

  // Теги — управляемый словарь: выбираем готовые чипами, новые заводятся на странице «Теги».
  // Удалённые (archived) теги в подсказки не попадают.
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
              onClick={async () => { await deleteTransaction(editingTx.id); navigate(-1); }}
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
    const value = Number(String(amount).replace(',', '.'));
    if (!value || value <= 0) { setFormError('Введите сумму больше нуля'); return; }
    if (!category) { setFormError('Выберите категорию'); return; }

    let finalAmount = value;
    let origAmount = null;
    let origCurrency = '';
    if (crossCurrency) {
      finalAmount = Number(String(shownWalletAmount).replace(',', '.'));
      if (!finalAmount || finalAmount <= 0) {
        setFormError(market.loading
          ? 'Курс ещё загружается — подождите секунду'
          : `Укажите сумму в валюте кошелька (${walletCurrency})`);
        return;
      }
      origAmount = value;
      origCurrency = entryCurrency;
    }

    // amount знаковый: расход < 0, доход > 0. При кросс-валютной операции всегда
    // пишем курс rate = сумма в валюте кошелька / сумма в валюте ввода.
    const finalSigned = type === 'expense' ? -finalAmount : finalAmount;
    const rate = origAmount ? finalAmount / origAmount : null;
    const tx = {
      id: editingTx?.id || newId(),
      date, time, type, amount: finalSigned, category, note: note.trim(), tags,
      wallet: walletId, currency: walletCurrency, origAmount, origCurrency,
      groupId: '', rate,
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
    if (!window.confirm('Удалить операцию?')) return;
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
        <label className="field">
          <span className="field__label">Кошелёк</span>
          <select className="field__input field__input--select" value={walletId} onChange={(e) => changeWallet(e.target.value)}>
            {activeWallets.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Сумма</span>
          <AmountInput
            value={amount}
            onChange={setAmount}
            autoFocus={!editing}
            quickAmounts={balanceInEntry}
            trailing={(
              <select className={`field__input field__input--select amount-row__cur${crossCurrency ? ' amount-row__cur--foreign' : ''}`} title={crossCurrency ? `Не валюта кошелька (${walletCurrency})` : undefined} value={entryCurrency} onChange={(e) => { setEntryCurrency(e.target.value); setEntryCurrencyTouched(true); setWalletAmountTouched(false); }}>
                {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            )}
          />
        </label>

        {crossCurrency && (
          <label className="field conversion">
            <span className="field__label">
              Списать с кошелька, {walletCurrency}
              {rate && <span className="muted"> · курс 1 {entryCurrency} ≈ {rate.toFixed(4)} {walletCurrency}</span>}
              {market.loading && !walletAmountTouched && <span className="muted"> · загружаю курс…</span>}
              {market.error && !storedRate && <span className="form-error"> · курс не загрузился, впишите вручную</span>}
            </span>
            <AmountInput className="field__input" placeholder={`Сумма в ${walletCurrency}`} value={shownWalletAmount} onChange={(v) => { setWalletAmount(v); setWalletAmountTouched(true); }} quickAmounts={balanceInWallet} />
          </label>
        )}

        <label className="field">
          <span className="field__label">Категория</span>
          {available.length === 0 ? (
            <p className="muted">Нет активных категорий этого типа. <button type="button" className="link-btn-inline" onClick={() => navigate('/categories')}>Добавить</button></p>
          ) : (
            <div className="category-grid">
              {available.map((c) => (
                <button type="button" key={c.name} className={`category-chip${category === c.name ? ' category-chip--active' : ''}`} onClick={() => setCategory(c.name)}>
                  <CategoryIcon icon={c.icon} color={c.color} className="category-chip__icon" />{c.name}
                </button>
              ))}
            </div>
          )}
        </label>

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
        <BottomSheet title="Новый шаблон" onClose={() => setTplSheet(null)}>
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
