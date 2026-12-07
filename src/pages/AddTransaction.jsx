import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import { sortByUsage } from '../utils/chipRows';
import CategoryIcon from '../components/CategoryIcon';
import { useApp } from '../context/AppContext';
import { newId, todayIso, nowTime } from '../utils/format';
import { CURRENCIES, formatAmount } from '../utils/currencies';
import { walletBalance } from '../utils/finance';
import { BudgetChoiceList, budgetLeftText, useBudgetChoice } from '../components/BudgetChoice';
import { useRateFields } from '../hooks/useRateFields';
import { useEntryPad, usePadField, useRateLock } from '../hooks/useEntryPad';
import { initialState, parsePositive, stateFromLegs } from '../utils/transferRate';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, FieldButton, FxBlock, HeadButton, HeadSwitch,
  NoteInput, PadDisplay, PadTag, PickList, RowIcon, WalletButton, WhenButton, quickKey,
} from '../components/EntryKit';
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

  // Категории в шторке выбора: частые — первыми.
  const sortedCategories = useMemo(
    () => sortByUsage(available, transactions, todayIso()),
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
  const { amounts } = rf;
  // Замок курса: закреплён (по умолчанию) — суммы считаются друг из друга,
  // открыт — курс считается из двух сумм (useRateLock).
  const lock = useRateLock(rf);
  const { edit } = lock;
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

  // Порядок в шторке тегов: недавние, затем остальные по алфавиту; выбранные —
  // на своих местах (иначе чип прыгал бы при нажатии). Выбранный архивный — в конце.
  const tagOrder = useMemo(
    () => [...new Set([...recentTags, ...allTags, ...tags])],
    [recentTags, allTags, tags],
  );

  const toggleTag = (tag) =>
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const formRef = useRef(null);

  // Шторки выбора: 'wallet' | 'category' | 'date' | 'tags' | 'budget'.
  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null);
  const closeSheet = () => sheetRef.current?.close();

  const budgetChoice = useBudgetChoice({ value: budget, category, tags, date });

  // Клавиатура-калькулятор набирает одно из полей: сумму (out), а при другой
  // валюте — ещё курс (rate) и сумму в валюте кошелька (in).
  const calc = useEntryPad({
    out: usePadField(neg + amount, setAmount),
    rate: usePadField(amounts.rate, edit('rate')),
    in: usePadField(amounts.in, edit('in')),
  }, { initial: 'out', enabled: crossCurrency ? ['out', 'rate', 'in'] : ['out'] });
  // «Весь баланс»: для суммы — в валюте ввода, для суммы кошелька — в его валюте.
  const padQuick = calc.target === 'out' ? quickKey(balanceInEntry[0])
    : calc.target === 'in' ? quickKey(balanceInWallet[0]) : null;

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
        calc.pick('in');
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

  const cat = categories.find((c) => c.name === category);
  const walletBal = walletBalance(transactions, walletId);
  const { budget: budgetObj, state: budgetState, list: budgetList } = budgetChoice;
  // Пока категории нет, автоматический конверт ещё не известен — строки нет.
  const showBudget = isExpense && budgetList.length > 0 && Boolean(category || budget);
  const budgetLabel = budgetObj ? budgetObj.name : 'Без конверта';
  const budgetNote = budgetObj ? budgetLeftText(budgetState, budgetObj.currency) : '';
  const budgetOver = budgetState && budgetState.left < -0.005;

  const currencySelect = (className) => (
    <select
      className={`${className}${crossCurrency ? ' amount-row__cur--foreign' : ''}`}
      title={crossCurrency ? `Не валюта кошелька (${walletCurrency})` : undefined}
      aria-label="Валюта суммы"
      value={entryCurrency}
      onChange={(e) => { setEntryCurrency(e.target.value); setEntryCurrencyTouched(true); }}
    >
      {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
    </select>
  );

  // Кошелёк — в одной карточке с суммой: откуда деньги и сколько там есть.
  const tagsText = tags.length ? tags.join(', ') : '';


  const sheetTitle = { wallet: 'Кошелёк', category: 'Категория', date: 'Дата и время', tags: 'Теги', budget: 'Конверт' }[sheet];
  const sheets = sheet && (
    <BottomSheet ref={sheetRef} title={sheetTitle} onClose={() => setSheet(null)}>
      <div className="entry-sheet">
        {sheet === 'wallet' && (
          <PickList
            items={activeWallets.map((w) => ({ key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === walletId }))}
            onPick={(name) => { changeWallet(name); closeSheet(); }}
          />
        )}
        {sheet === 'category' && (
          <div className="category-grid">
            {sortedCategories.map((c) => (
              <button
                type="button"
                key={c.name}
                className={`category-chip${c.name === category ? ' category-chip--active' : ''}`}
                onClick={() => { setCategory(c.name); closeSheet(); }}
              >
                <CategoryIcon icon={c.icon} color={c.color} className="category-chip__icon" />{c.name}
              </button>
            ))}
          </div>
        )}
        {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={closeSheet} />}
        {sheet === 'tags' && (tagOrder.length === 0 ? (
          <p className="muted">Тегов пока нет. <button type="button" className="link-btn-inline" onClick={() => navigate('/tags', { replace: true })}>Создать</button></p>
        ) : (
          <div className="tag-picker">
            {tagOrder.map((t) => (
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
        ))}
        {sheet === 'budget' && (
          <BudgetChoiceList choice={budgetChoice} category={category} onPick={(v) => { setBudget(v); closeSheet(); }} />
        )}
      </div>
    </BottomSheet>
  );

  const tplSheetEl = (
    tplSheet && (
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
    )
  );

  return (
    <EntryPage
      header={(
        <>
          <HeadSwitch
            label="Тип операции"
            value={type}
            onChange={changeType}
            options={[['expense', 'Расход', 'expense'], ['income', 'Доход', 'income']]}
          />
          <HeadButton label="Сохранить как шаблон" onClick={openTplSheet} disabled={saving}>☆</HeadButton>
          {editing && <DeleteButton label="Удалить операцию" onClick={handleDelete} disabled={saving} />}
        </>
      )}
      formRef={formRef}
      onSubmit={handleSubmit}
      pad={calc.padProps({ quick: padQuick, formRef, disabled: saving })}
      after={<>{sheets}{tplSheetEl}</>}
    >
      {/* Кошелёк — в одной карточке с суммой: откуда деньги и сколько там есть. */}
      <div className="entry-card">
        <WalletButton name={walletId} currency={walletCurrency} balance={walletBal} onClick={() => setSheet('wallet')} />
        {crossCurrency ? (
          <FxBlock
            calc={calc}
            rf={rf}
            lock={lock}
            top={{ left: currencySelect('pad-tag pad-tag--foreign'), label: `Сумма, ${entryCurrency}` }}
            bottom={{ left: <PadTag>{walletCurrency}</PadTag>, label: `Сумма в валюте кошелька, ${walletCurrency}` }}
          />
        ) : (
          <PadDisplay calc={calc} field="out" right={currencySelect('entry-display__cur')} />
        )}
      </div>

      <NoteInput value={note} onChange={setNote} />

      {available.length === 0 ? (
        <p className="muted">Нет активных категорий этого типа. <button type="button" className="link-btn-inline" onClick={() => navigate('/categories')}>Добавить</button></p>
      ) : (
        <button type="button" className={`entry-field entry-field--category${cat ? '' : ' entry-field--empty'}`} onClick={() => setSheet('category')}>
          {cat
            ? <><CategoryIcon icon={cat.icon} color={cat.color} className="entry-field__icon" />{cat.name}</>
            : 'Категория'}
          <span className="entry-chev">›</span>
        </button>
      )}

      {showBudget && (
        <button type="button" className="entry-budget" onClick={() => setSheet('budget')}>
          <RowIcon icon="✉" />
          <span>{budgetLabel}</span>
          {budgetNote && <span className={budgetOver ? 'budget-row__left--over' : 'muted'}>· {budgetNote}</span>}
          <span className="entry-chev">›</span>
        </button>
      )}
      <div className="entry-fields">
        <WhenButton date={date} time={time} onClick={() => setSheet('date')} />
        <FieldButton hash text={tagsText || 'теги'} empty={!tagsText} onClick={() => setSheet('tags')} />
      </div>

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
