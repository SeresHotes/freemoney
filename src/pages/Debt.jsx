import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import RateField from '../components/RateField';
import { walletBalance, isDebtWallet } from '../utils/finance';
import { useBalanceChip } from '../hooks/useBalanceChip';
import { useRateFields } from '../hooks/useRateFields';
import { parsePositive, stateFromLegs } from '../utils/transferRate';
import { confirmDialog } from '../utils/confirm';

const NEW = '__new__';

export default function Debt() {
  const { wallets, transactions, recordDebt, updateTransfer, deleteTransaction } = useApp();
  const navigate = useNavigate();
  const { groupId } = useParams();
  const editing = Boolean(groupId);

  const cashWallets = useMemo(
    () => wallets.filter((w) => !w.archived && !isDebtWallet(w)),
    [wallets],
  );
  const debtWallets = useMemo(
    () => wallets.filter((w) => !w.archived && isDebtWallet(w)),
    [wallets],
  );

  const legs = useMemo(
    () => (editing ? transactions.filter((t) => t.groupId === groupId) : []),
    [editing, groupId, transactions],
  );

  // 'out' — деньги ушли из кошелька (дал в долг / погасил свой);
  // 'in'  — деньги пришли в кошелёк (мне вернули / я занял).
  const [direction, setDirection] = useState('out');
  const [counterpartyName, setCounterpartyName] = useState(NEW);
  const [newName, setNewName] = useState('');
  const [workWallet, setWorkWallet] = useState('');
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [ready, setReady] = useState(false);

  const isNew = !editing && (counterpartyName === NEW || debtWallets.length === 0);
  const work = cashWallets.find((w) => w.name === workWallet);
  const counterparty = wallets.find((w) => w.name === counterpartyName);
  const debtCurrency = isNew ? work?.currency : counterparty?.currency;

  // Сумма в валюте кошелька (out) — курс — сумма в валюте долга (in): та же
  // очередь пересчёта, что у перевода (utils/transferRate.js). Курс и сумма в
  // валюте долга видны, только когда валюты разные; иначе in = out. При правке
  // первая пара валют — из сохранённых ног, курс посчитан из их сумм.
  const rf = useRateFields({
    from: work?.currency,
    to: debtCurrency,
    date,
    ready,
    keepFirstPair: editing,
    resetOrderOnPairChange: true,
  });
  const { amounts, setAmounts, edit, different, calcClass, calcHint, focusProps } = rf;

  // Инициализация: из пары (правка) либо дефолтами (создание).
  useEffect(() => {
    if (ready) return;
    if (editing) {
      if (legs.length < 2) return; // ждём загрузки операций
      // Ноги пары различаем по знаку amount: источник < 0, получатель > 0.
      const outLeg = legs.find((t) => t.amount < 0);
      const inLeg = legs.find((t) => t.amount > 0);
      const outIsDebt = wallets.find((w) => w.name === outLeg.wallet)?.kind === 'debt';
      const debtLeg = outIsDebt ? outLeg : inLeg;
      const cashLeg = outIsDebt ? inLeg : outLeg;
      setDirection(outIsDebt ? 'in' : 'out'); // долг списывает → деньги пришли
      setCounterpartyName(debtLeg.wallet);
      setWorkWallet(cashLeg.wallet);
      setAmounts(stateFromLegs(cashLeg.amount, debtLeg.amount));
      setDate(outLeg.date);
      setTime(outLeg.time || nowTime());
      setNote(outLeg.note || '');
    } else {
      setCounterpartyName(debtWallets[0]?.name || NEW);
      setWorkWallet(cashWallets[0]?.name || '');
    }
    setReady(true);
  }, [editing, legs, wallets, debtWallets, cashWallets, ready, setAmounts]);

  // Быстрые суммы: весь долг (по модулю, по курсу в валюту кошелька) и — если
  // деньги уходят — весь баланс кошелька.
  // Весь долг в валюте кошелька — по курсу формы, пока его нет — по рыночному.
  const debtDebt = useBalanceChip(isNew ? '' : counterpartyName, debtCurrency, { label: 'Весь долг', abs: true });
  const debtWorkMarket = useBalanceChip(isNew ? '' : counterpartyName, work?.currency, { label: 'Весь долг', abs: true });
  const debtWork = different && debtDebt.length && amounts.k
    ? [{ ...debtDebt[0], value: debtDebt[0].value / amounts.k, currency: work.currency, approx: true }]
    : debtWorkMarket;
  const workBalance = useBalanceChip(workWallet, work?.currency);
  const quickWork = [...debtWork, ...(direction === 'out' ? workBalance : [])];

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!workWallet) { setFormError('Выберите кошелёк'); return; }
    if (isNew && !newName.trim()) { setFormError('Введите имя'); return; }
    const work_ = parsePositive(amounts.out);
    if (!work_) { setFormError('Введите сумму'); return; }
    // Та же валюта — суммы равны; разные — только явная сумма в валюте долга.
    const debt_ = different ? parsePositive(amounts.in) : work_;
    if (!debt_) {
      setFormError(rf.rateStatus === 'loading' ? 'Курс ещё загружается — подождите секунду'
        : `Укажите сумму в валюте долга (${debtCurrency})`);
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        // out — кошелёк→долг; in — долг→кошелёк.
        const legsPayload = direction === 'out'
          ? { outWallet: workWallet, inWallet: counterpartyName, amountOut: work_, amountIn: debt_ }
          : { outWallet: counterpartyName, inWallet: workWallet, amountOut: debt_, amountIn: work_ };
        await updateTransfer({ groupId, ...legsPayload, date, time, note: note.trim() });
      } else {
        await recordDebt({
          counterparty: isNew ? null : counterpartyName,
          newCounterpartyName: isNew ? newName.trim() : null,
          cashDirection: direction,
          workWallet,
          amountWork: work_,
          amountDebt: debt_,
          date,
          time,
          note: note.trim(),
        });
      }
      navigate('/');
    } catch {
      setFormError('Не удалось записать долг');
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirmDialog({ title: 'Удалить эту запись долга?' }))) return;
    setSaving(true);
    try {
      await deleteTransaction(legs[0]?.id);
      navigate('/');
    } catch {
      setFormError('Не удалось удалить');
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton />
        <h1>{editing ? 'Правка долга' : 'Долг'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <label className="field">
          <span className="field__label">Что произошло</span>
          <select className="field__input field__input--select" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="out">Деньги ушли — дал в долг / погасил свой</option>
            <option value="in">Деньги пришли — мне вернули / я занял</option>
          </select>
        </label>

        <label className="field">
          <span className="field__label">Кому / от кого</span>
          <select
            className="field__input field__input--select"
            value={isNew ? NEW : counterpartyName}
            onChange={(e) => setCounterpartyName(e.target.value)}
            disabled={editing}
          >
            {debtWallets.map((w) => (
              <option key={w.name} value={w.name}>
                {w.name} · {formatAmount(walletBalance(transactions, w.name), w.currency)}
              </option>
            ))}
            {!editing && <option value={NEW}>➕ Новый…</option>}
          </select>
        </label>

        {isNew && (
          <label className="field">
            <span className="field__label">Имя</span>
            <input className="field__input" type="text" placeholder="Например: Петя" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
        )}

        <label className="field">
          <span className="field__label">Кошелёк</span>
          <select className="field__input field__input--select" value={workWallet} onChange={(e) => setWorkWallet(e.target.value)}>
            {cashWallets.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Сумма{work ? `, ${work.currency}` : ''}{calcHint('out')}</span>
          <AmountInput className={`field__input field__input--amount${calcClass('out')}`} value={amounts.out} onChange={edit('out')} {...focusProps('out')} autoFocus={!editing} quickAmounts={quickWork} />
        </label>

        {different && <RateField rf={rf} />}

        {different && (
          <label className="field">
            <span className="field__label">Сумма в валюте долга, {debtCurrency}{calcHint('in')}</span>
            <AmountInput className={`field__input field__input--amount${calcClass('in')}`} value={amounts.in} onChange={edit('in')} {...focusProps('in')} quickAmounts={debtDebt} />
          </label>
        )}

        <div className="field">
          <span className="field__label">Дата и время</span>
          <div className="datetime-row">
            <input className="field__input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <input className="field__input datetime-row__time" type="time" value={(time || '').slice(0, 5)} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>

        <label className="field">
          <span className="field__label">Заметка (необязательно)</span>
          <input className="field__input" type="text" placeholder="За что" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        <p className="muted" style={{ fontSize: '0.8rem' }}>
          Общий капитал не меняется — деньги переходят между кошельком и долгом.
          Баланс: «+» вам должны, «−» должны вы.
        </p>

        {formError && <p className="form-error">{formError}</p>}
        <button type="submit" className="btn btn--block btn--primary" disabled={saving}>{saving ? 'Сохраняю…' : editing ? 'Сохранить' : 'Записать'}</button>
        {editing && (
          <button type="button" className="btn btn--block" style={{ marginTop: '0.5rem' }} onClick={remove} disabled={saving}>
            🗑️ Удалить
          </button>
        )}
      </form>
    </div>
  );
}
