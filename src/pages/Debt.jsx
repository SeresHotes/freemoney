import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { convertInput, walletBalance, isDebtWallet } from '../utils/finance';
import { useRate } from '../hooks/useRate';
import { useBalanceChip } from '../hooks/useBalanceChip';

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
  const [amountWork, setAmountWork] = useState('');
  const [amountDebt, setAmountDebt] = useState('');
  const [amountDebtTouched, setAmountDebtTouched] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [ready, setReady] = useState(false);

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
      setAmountWork(String(Math.abs(cashLeg.amount)));
      setDate(outLeg.date);
      setTime(outLeg.time || nowTime());
      setNote(outLeg.note || '');
    } else {
      setCounterpartyName(debtWallets[0]?.name || NEW);
      setWorkWallet(cashWallets[0]?.name || '');
    }
    setReady(true);
  }, [editing, legs, wallets, debtWallets, cashWallets, ready]);

  const isNew = !editing && (counterpartyName === NEW || debtWallets.length === 0);
  const work = cashWallets.find((w) => w.name === workWallet);
  const counterparty = wallets.find((w) => w.name === counterpartyName);
  const debtCurrency = isNew ? work?.currency : counterparty?.currency;
  const different = work && debtCurrency && work.currency !== debtCurrency;

  // Быстрые суммы: весь долг (по модулю, по курсу в валюту кошелька) и — если
  // деньги уходят — весь баланс кошелька.
  const debtWork = useBalanceChip(isNew ? '' : counterpartyName, work?.currency, { label: 'Весь долг', abs: true });
  const debtDebt = useBalanceChip(isNew ? '' : counterpartyName, debtCurrency, { label: 'Весь долг', abs: true });
  const workBalance = useBalanceChip(workWallet, work?.currency);
  const quickWork = [...debtWork, ...(direction === 'out' ? workBalance : [])];

  // Сумма в валюте долга, пока её не вписали руками, считается из суммы в
  // валюте кошелька прямо при рендере — по курсу на дату. Пока курс грузится или
  // его нет — поле пустое (раньше молча записывалось 1:1). При правке, пока
  // валюты те же, — по курсу, с которым долг записали.
  const stored = useMemo(() => {
    if (!editing || legs.length < 2) return null;
    const debtLeg = legs.find((t) => isDebtWallet(wallets.find((w) => w.name === t.wallet)));
    const cashLeg = legs.find((t) => t !== debtLeg);
    if (!debtLeg || !cashLeg || !cashLeg.amount) return null;
    if (work?.currency !== cashLeg.currency || debtCurrency !== debtLeg.currency) return null;
    return { work: Math.abs(cashLeg.amount), debt: Math.abs(debtLeg.amount) };
  }, [editing, legs, wallets, work, debtCurrency]);
  const storedRate = stored ? stored.debt / stored.work : null;
  const market = useRate(different && !storedRate ? work.currency : '', debtCurrency, date);
  const rate = storedRate || market.rate;
  // Сумму в кошельке не меняли — сумма долга та же, что записана (без округления).
  const unchangedEdit = stored && Number(String(amountWork).replace(',', '.')) === stored.work;
  const shownDebt = amountDebtTouched ? amountDebt
    : unchangedEdit ? String(stored.debt) : convertInput(amountWork, rate);

  // Кошелёк в другой валюте — вписанная руками сумма долга пересчитывается.
  const pickWork = (name) => {
    if (cashWallets.find((w) => w.name === name)?.currency !== work?.currency) setAmountDebtTouched(false);
    setWorkWallet(name);
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!workWallet) { setFormError('Выберите кошелёк'); return; }
    if (isNew && !newName.trim()) { setFormError('Введите имя'); return; }
    const work_ = Number(String(amountWork).replace(',', '.'));
    if (!work_ || work_ <= 0) { setFormError('Введите сумму'); return; }
    // Та же валюта — суммы равны; разные — только явная сумма в валюте долга.
    const debt_ = different ? Number(String(shownDebt).replace(',', '.')) : work_;
    if (!debt_ || debt_ <= 0) {
      setFormError(market.loading ? 'Курс ещё загружается — подождите секунду'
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
    if (!window.confirm('Удалить эту запись долга?')) return;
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
            onChange={(e) => { setCounterpartyName(e.target.value); setAmountDebtTouched(false); }}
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
          <select className="field__input field__input--select" value={workWallet} onChange={(e) => pickWork(e.target.value)}>
            {cashWallets.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Сумма{work ? `, ${work.currency}` : ''}</span>
          <AmountInput value={amountWork} onChange={setAmountWork} autoFocus={!editing} quickAmounts={quickWork} />
        </label>

        {different && (
          <label className="field">
            <span className="field__label">
              Сумма в валюте долга, {debtCurrency}
              {rate && <span className="muted"> · курс 1 {work.currency} ≈ {rate.toFixed(4)} {debtCurrency}</span>}
              {market.loading && !amountDebtTouched && <span className="muted"> · загружаю курс…</span>}
              {market.error && !storedRate && <span className="form-error"> · курс не загрузился, впишите вручную</span>}
              <span className="muted"> · можно поправить</span>
            </span>
            <AmountInput value={shownDebt} onChange={(v) => { setAmountDebt(v); setAmountDebtTouched(true); }} quickAmounts={debtDebt} />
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
