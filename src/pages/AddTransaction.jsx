import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import { sortByUsage } from '../utils/chipRows';
import CategoryIcon from '../components/CategoryIcon';
import AmountInput from '../components/AmountInput';
import CalcPad from '../components/CalcPad';
import { useApp } from '../context/AppContext';
import { newId, todayIso, nowTime, daysAgoIso, shortDay } from '../utils/format';
import { CURRENCIES, formatAmount } from '../utils/currencies';
import { walletBalance } from '../utils/finance';
import { isExpression } from '../utils/calc';
import { padAmount, pressKey } from '../utils/calcPad';
import { BudgetChoiceList, budgetLeftText, useBudgetChoice } from '../components/BudgetChoice';
import RateField from '../components/RateField';
import { useRateFields } from '../hooks/useRateFields';
import { useEntryMode } from '../hooks/useEntryMode';
import { initialState, parsePositive, stateFromLegs } from '../utils/transferRate';
import BottomSheet from '../components/BottomSheet';
import { templatePrefill, templateFromForm } from '../utils/templates';
import { useBalanceChip } from '../hooks/useBalanceChip';
import EditAdjustment from './EditAdjustment';
import EditInterest from './EditInterest';
import { confirmDialog } from '../utils/confirm';

// Значки строк формы — эмодзи, рисуются выбранным стилем иконок (CategoryIcon).
const MUTED = '#94a3b8';
const RowIcon = ({ icon }) => <CategoryIcon icon={icon} color={MUTED} className="entry-ic" />;

// «Сегодня, 14:30» / «Вчера, 09:05» / «26 нояб., 18:00» (другой год — с годом).
function whenLabel(date, time) {
  const t = (time || '').slice(0, 5);
  let d;
  if (date === todayIso()) d = 'Сегодня';
  else if (date === daysAgoIso(1)) d = 'Вчера';
  else {
    d = shortDay(date);
    if (date.slice(0, 4) !== todayIso().slice(0, 4)) d += ` ${date.slice(0, 4)}`;
  }
  return t ? `${d}, ${t}` : d;
}

// Сумма для показа на клавиатуре-калькуляторе: «1250.5» → «1250,5», знак — «−».
const rateFmt = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 4 });
const toPad = (text) => String(text ?? '').replace('.', ',').replace(/^[-–—]/, '−');
// Поле, которое набирается клавиатурой-калькулятором: строка («1200+350», «−240»)
// и её значение для формы (padAmount). Если значение поменяла сама форма
// (пересчёт по курсу), показывается уже оно — в том же рендере, без отставания.
function usePadField(value, onChange) {
  const [typed, setTyped] = useState(() => ({ expr: toPad(value), source: value }));
  const expr = value === typed.source ? typed.expr : toPad(value);
  const set = (next) => {
    const out = padAmount(next);
    setTyped({ expr: next, source: out });
    onChange(out);
  };
  return { expr, set, isExpr: isExpression(expr) };
}

// Разряды на экране калькулятора: «143900+1200» → «143 900+1 200».
const groupDigits = (text) => text.replace(/(^|[^0-9,])(\d{4,})/g, (_, pre, d) => pre + d.replace(/\B(?=(\d{3})+$)/g, '\u2009'));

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

  // Порядок в шторке тегов: недавние, затем остальные по алфавиту; выбранные —
  // на своих местах (иначе чип прыгал бы при нажатии). Выбранный архивный — в конце.
  const tagOrder = useMemo(
    () => [...new Set([...recentTags, ...allTags, ...tags])],
    [recentTags, allTags, tags],
  );

  const toggleTag = (tag) =>
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const mode = useEntryMode();
  const calcMode = mode === 'calc';
  const formRef = useRef(null);

  // Шторки выбора: 'wallet' | 'category' | 'date' | 'tags' | 'budget'.
  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null);
  const closeSheet = () => sheetRef.current?.close();

  // Другая валюта: курс и сумма в валюте кошелька свёрнуты в строку, «изменить» — поля.
  const [rateOpen, setRateOpen] = useState(false);

  const budgetChoice = useBudgetChoice({ value: budget, category, tags, date });

  // Клавиатура-калькулятор набирает одно из полей: сумму (out), а при другой
  // валюте — ещё курс (rate) и сумму в валюте кошелька (in). Активное поле
  // выбирается нажатием на него и подсвечено.
  const pads = {
    out: usePadField(neg + amount, setAmount),
    rate: usePadField(amounts.rate, edit('rate')),
    in: usePadField(amounts.in, edit('in')),
  };
  const [padTarget, setPadTarget] = useState('out');
  const target = crossCurrency && rateOpen ? padTarget : 'out';
  const pad = pads[target];
  const pickPad = (field) => {
    setPadTarget(field);
    focusProps(field).onFocus(); // подсветка «пересчитается» — как у поля в фокусе
  };
  const quickOf = (chip) => (chip
    ? { value: chip.value, label: `${chip.approx ? '≈ ' : ''}${formatAmount(Math.round(chip.value), chip.currency)}` }
    : null);
  // «Весь баланс»: для суммы — в валюте ввода, для суммы кошелька — в его валюте.
  const padQuick = target === 'out' ? quickOf(balanceInEntry[0]) : target === 'in' ? quickOf(balanceInWallet[0]) : null;
  const padKey = (k) => pad.set(k === 'value' ? pressKey(pad.expr, 'value', padQuick?.value) : pressKey(pad.expr, k));
  const padGo = () => {
    if (pad.isExpr) pad.set(pressKey(pad.expr, '='));
    else formRef.current?.requestSubmit();
  };
  const toggleRate = () => {
    if (rateOpen) { setPadTarget('out'); focusProps('out').onBlur(); }
    setRateOpen(!rateOpen);
  };
  // Поле-«экран» для клавиатуры (курс, сумма кошелька): нажатие делает его активным.
  const padField = (field, className, label) => {
    const p = pads[field];
    return (
      <button
        type="button"
        className={`${className} entry-pad-field${calcClass(field)}${target === field ? ' entry-pad-field--on' : ''}`}
        onClick={() => pickPad(field)}
        aria-label={label}
        aria-pressed={target === field}
      >
        {groupDigits(p.expr) || '0'}
        {p.isExpr && <span className="entry-pad-field__res"> = {padAmount(p.expr) ? groupDigits(toPad(padAmount(p.expr))) : '…'}</span>}
      </button>
    );
  };

  // В режиме калькулятора своя клавиатура прижата к низу экрана (над нижним
  // меню). Пока набирают текст (заметка, курс) — она спрятана.
  const [typing, setTyping] = useState(false);
  const isTextField = (el) => el?.matches?.('input:not([type=date]):not([type=time]), textarea');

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
        setRateOpen(true);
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
  const inWallet = parsePositive(amounts.in);
  const { budget: budgetObj, state: budgetState, list: budgetList } = budgetChoice;
  // Пока категории нет, автоматический конверт ещё не известен — строки нет.
  const showBudget = isExpense && budgetList.length > 0 && Boolean(category || budget);
  const budgetLabel = budgetObj ? budgetObj.name : 'Без конверта';
  const budgetNote = budgetObj ? budgetLeftText(budgetState, budgetObj.currency) : '';
  const budgetOver = budgetState && budgetState.left < -0.005;

  const typeSwitch = (
    <div className="type-switch entry-type" role="radiogroup" aria-label="Тип операции">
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
  );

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
  const walletRow = (
    <button type="button" className="entry-wallet" onClick={() => setSheet('wallet')}>
      <RowIcon icon="💳" />
      <span className="entry-wallet__name">{walletId || 'Кошелёк'}</span>
      <span className="entry-caret">▾</span>
      {walletId && <span className="entry-wallet__bal">{formatAmount(walletBal, walletCurrency)}</span>}
    </button>
  );

  // Другая валюта: «= 40 424 ₽ · курс 89,83» (в валюте кошелька), поля — по «изменить».
  const rateNum = parsePositive(amounts.rate);
  const rateBlock = crossCurrency && (
    <>
      {/* Раскрыто — сумма и курс видны в самих полях, строку не дублируем. */}
      <div className={`entry-rate${rateOpen ? ' entry-rate--open' : ''}`}>
        {!rateOpen && (
          <span className={rf.rateError ? 'rate-field__note--error' : undefined}>
            {rf.rateStatus === 'loading' && !inWallet
              ? 'Загружаю курс…'
              : rf.rateError && !inWallet
                ? rf.rateError
                : <>= {inWallet ? formatAmount(inWallet, walletCurrency) : '…'}{rateNum && ` · курс ${rateFmt.format(rateNum)}`}</>}
          </span>
        )}
        <button type="button" className="link-btn-inline" onClick={toggleRate}>
          {rateOpen ? 'свернуть' : 'изменить'}
        </button>
      </div>
      {rateOpen && (
        <div className="entry-rate__fields">
          <RateField rf={rf} input={calcMode ? padField('rate', 'field__input rate-row__input', `Курс: ${rf.rateQuote} за 1 ${rf.rateBase}`) : null} />
          <div className="field">
            <span className="field__label">
              {moneyIn ? 'Зачислить на кошелёк' : 'Списать с кошелька'}, {walletCurrency}{calcHint('in')}
            </span>
            {calcMode
              ? padField('in', 'field__input field__input--amount', `Сумма в валюте кошелька, ${walletCurrency}`)
              : <AmountInput className={`field__input field__input--amount${calcClass('in')}`} value={amounts.in} onChange={edit('in')} {...focusProps('in')} quickAmounts={balanceInWallet} />}
          </div>
        </div>
      )}
    </>
  );

  const noteInput = (
    <input
      className="field__input entry-note"
      type="text"
      placeholder="Заметка"
      aria-label="Заметка"
      value={note}
      onChange={(e) => setNote(e.target.value)}
      enterKeyHint="done"
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
    />
  );

  const categoryField = (
    <button type="button" className={`entry-field entry-field--category${cat ? '' : ' entry-field--empty'}`} onClick={() => setSheet('category')}>
      {cat
        ? <><CategoryIcon icon={cat.icon} color={cat.color} className="entry-field__icon" />{cat.name}</>
        : 'Категория'}
      <span className="entry-chev">›</span>
    </button>
  );

  const tagsText = tags.length ? tags.join(', ') : '';

  const sheetTitle = { wallet: 'Кошелёк', category: 'Категория', date: 'Дата и время', tags: 'Теги', budget: 'Конверт' }[sheet];

  return (
    <div className={`page entry${calcMode ? ' page--fill entry--calc' : ''}`}>
      <header className="page__header page__header--with-back entry-head">
        <BackButton />
        {typeSwitch}
        {calcMode && (
          <button type="button" className="entry-icon-btn" onClick={openTplSheet} disabled={saving} aria-label="Сохранить как шаблон" title="Сохранить как шаблон">☆</button>
        )}
        {calcMode && editing && (
          <button type="button" className="entry-icon-btn entry-icon-btn--danger" onClick={handleDelete} disabled={saving} aria-label="Удалить операцию" title="Удалить операцию"><CategoryIcon icon="🗑" color="#f87171" /></button>
        )}
      </header>

      <form
        ref={formRef}
        className="form entry__form"
        onSubmit={handleSubmit}
        onFocus={(e) => { if (isTextField(e.target)) setTyping(true); }}
        onBlur={(e) => { if (isTextField(e.target)) setTyping(false); }}
      >
        <div className="entry-card">
          {walletRow}
          {calcMode ? (
            <div className="entry-display">
              <button
                type="button"
                className={`entry-display__nums${crossCurrency && rateOpen && target === 'out' ? ' entry-display__nums--on' : ''}`}
                onClick={() => pickPad('out')}
                aria-label="Сумма"
                aria-live="polite"
              >
                <span className={`entry-display__expr${pads.out.isExpr ? ' entry-display__expr--small' : ''}${pads.out.expr ? '' : ' entry-display__expr--empty'}`}>{groupDigits(pads.out.expr) || '0'}</span>
                {pads.out.isExpr && <span className="entry-display__res">= {padAmount(pads.out.expr) ? groupDigits(toPad(padAmount(pads.out.expr))) : '…'}</span>}
              </button>
              {currencySelect('entry-display__cur')}
            </div>
          ) : (
            <AmountInput
              className={`field__input field__input--amount${calcClass('out')}`}
              value={neg + amount}
              onChange={setAmount}
              {...focusProps('out')}
              autoFocus={!editing}
              aria-label="Сумма"
              quickAmounts={balanceInEntry}
              trailing={currencySelect('field__input field__input--select amount-row__cur')}
            />
          )}
          {rateBlock}
        </div>

        {noteInput}

        {available.length === 0 ? (
          <p className="muted">Нет активных категорий этого типа. <button type="button" className="link-btn-inline" onClick={() => navigate('/categories')}>Добавить</button></p>
        ) : categoryField}

        {calcMode ? (
          <>
            {showBudget && (
              <button type="button" className="entry-budget" onClick={() => setSheet('budget')}>
                <RowIcon icon="✉" />
                <span>{budgetLabel}</span>
                {budgetNote && <span className={budgetOver ? 'budget-row__left--over' : 'muted'}>· {budgetNote}</span>}
                <span className="entry-chev">›</span>
              </button>
            )}
            <div className="entry-fields">
              <button type="button" className="entry-field entry-field--sm" onClick={() => setSheet('date')}>
                <RowIcon icon="📅" />{whenLabel(date, time)}<span className="entry-caret">▾</span>
              </button>
              <button type="button" className={`entry-field entry-field--sm${tagsText ? '' : ' entry-field--empty'}`} onClick={() => setSheet('tags')}>
                <span className="entry-hash">#</span>{tagsText || 'теги'}<span className="entry-caret">▾</span>
              </button>
            </div>
          </>
        ) : (
          <div className="entry-rows">
            <button type="button" className="entry-row" onClick={() => setSheet('date')}>
              <RowIcon icon="📅" /><span className="entry-row__label">Дата</span>
              <span className="entry-row__value">{whenLabel(date, time)}</span><span className="entry-chev">›</span>
            </button>
            <button type="button" className="entry-row" onClick={() => setSheet('tags')}>
              <span className="entry-hash">#</span><span className="entry-row__label">Теги</span>
              <span className={`entry-row__value${tagsText ? '' : ' entry-row__value--empty'}`}>{tagsText || 'нет'}</span><span className="entry-chev">›</span>
            </button>
            {showBudget && (
              <button type="button" className="entry-row" onClick={() => setSheet('budget')}>
                <RowIcon icon="✉" /><span className="entry-row__label">Конверт</span>
                <span className="entry-row__value">
                  {budgetLabel}
                  {budgetNote && <span className={budgetOver ? 'budget-row__left--over' : 'muted'}> · {budgetNote}</span>}
                </span>
                <span className="entry-chev">›</span>
              </button>
            )}
          </div>
        )}

        {formError && <p className="form-error">{formError}</p>}

        {calcMode ? (
          !typing && (
            <div className="entry-dock">
              <CalcPad onKey={padKey} isExpr={pad.isExpr} onGo={padGo} quick={padQuick} disabled={saving} />
            </div>
          )
        ) : (
          <>
            <div className="entry-save">
              <button type="submit" className="btn btn--block btn--primary" disabled={saving}>
                {saving ? 'Сохраняю…' : 'Сохранить'}
              </button>
              <button type="button" className="btn entry-star" onClick={openTplSheet} disabled={saving} aria-label="Сохранить как шаблон" title="Сохранить как шаблон">☆</button>
            </div>
            {editing && (
              <button type="button" className="btn btn--block btn--danger" onClick={handleDelete} disabled={saving}>
                Удалить операцию
              </button>
            )}
          </>
        )}
      </form>

      {sheet && (
        <BottomSheet ref={sheetRef} title={sheetTitle} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'wallet' && (
              <ul className="entry-list">
                {activeWallets.map((w) => (
                  <li key={w.name}>
                    <button type="button" className={`entry-list__row${w.name === walletId ? ' entry-list__row--on' : ''}`} onClick={() => { changeWallet(w.name); closeSheet(); }}>
                      <span>{w.name}</span>
                      <span className="muted">{formatAmount(walletBalance(transactions, w.name), w.currency)}</span>
                    </button>
                  </li>
                ))}
              </ul>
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
            {sheet === 'date' && (
              <div className="entry-date">
                <div className="tag-picker">
                  {['Сегодня', 'Вчера', 'Позавчера'].map((label, i) => (
                    <button
                      type="button"
                      key={label}
                      className={`tag-chip tag-chip--pick${date === daysAgoIso(i) ? ' tag-chip--active' : ''}`}
                      onClick={() => { setDate(daysAgoIso(i)); closeSheet(); }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="datetime-row">
                  <input className="field__input" type="date" aria-label="Дата" value={date} onChange={(e) => setDate(e.target.value)} />
                  <input className="field__input datetime-row__time" type="time" aria-label="Время" value={(time || '').slice(0, 5)} onChange={(e) => setTime(e.target.value)} />
                </div>
              </div>
            )}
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
      )}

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
