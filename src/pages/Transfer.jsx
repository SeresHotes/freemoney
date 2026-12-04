import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import RateField from '../components/RateField';
import { useBalanceChip } from '../hooks/useBalanceChip';
import { useRateFields } from '../hooks/useRateFields';
import { parsePositive, stateFromLegs } from '../utils/transferRate';
import { confirmDialog } from '../utils/confirm';

export default function Transfer() {
  const { wallets, transactions, addTransfer, updateTransfer, deleteTransaction } = useApp();
  const navigate = useNavigate();
  const { groupId } = useParams();
  const editing = Boolean(groupId);

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);

  // В режиме правки достаём обе ноги пары.
  const legs = useMemo(
    () => (editing ? transactions.filter((t) => t.groupId === groupId) : []),
    [editing, groupId, transactions],
  );
  // Ноги пары различаем по знаку amount: источник < 0, получатель > 0.
  const outLeg = legs.find((t) => t.amount < 0);
  const inLeg = legs.find((t) => t.amount > 0);

  const [fromWallet, setFromWallet] = useState('');
  const [toWallet, setToWallet] = useState('');
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [ready, setReady] = useState(false);

  const from = wallets.find((w) => w.name === fromWallet);
  const to = wallets.find((w) => w.name === toWallet);

  // Списать / курс / зачислить — очередь правок (utils/transferRate.js). При
  // правке сохранённого перевода первая пара валют — из ног, курс уже посчитан
  // из сумм.
  const rf = useRateFields({
    from: from?.currency, to: to?.currency, date, ready, keepFirstPair: editing,
  });
  const { amounts, setAmounts, edit, different, calcClass, calcHint, focusProps } = rf;

  // Инициализация полей: из пары (правка) либо дефолтами (создание).
  useEffect(() => {
    if (ready) return;
    if (editing) {
      if (!outLeg || !inLeg) return; // ждём загрузки операций
      setFromWallet(outLeg.wallet);
      setToWallet(inLeg.wallet);
      setAmounts(stateFromLegs(outLeg.amount, inLeg.amount));
      setDate(outLeg.date);
      setTime(outLeg.time || nowTime());
      setNote(outLeg.note || '');
    } else {
      setFromWallet(active[0]?.name || '');
      setToWallet(active[1]?.name || active[0]?.name || '');
    }
    setReady(true);
  }, [editing, outLeg, inLeg, active, ready, setAmounts]);

  // Быстрые суммы: весь баланс источника — в «Списать», и он же по курсу формы
  // (с учётом вписанной комиссии) — в «Зачислить»; пока курса в форме нет — по
  // рыночному.
  const quickOut = useBalanceChip(fromWallet, from?.currency);
  const quickInMarket = useBalanceChip(fromWallet, to?.currency, { label: 'Весь баланс источника' });
  const quickIn = quickOut.length && amounts.k
    ? [{ label: 'Весь баланс источника', value: quickOut[0].value * amounts.k, currency: to?.currency, approx: different }]
    : quickInMarket;

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!fromWallet || !toWallet || fromWallet === toWallet) {
      setFormError('Выберите два разных кошелька');
      return;
    }
    const out = parsePositive(amounts.out);
    const inc = parsePositive(amounts.in);
    if (!out || out <= 0) { setFormError('Введите сумму списания'); return; }
    if (!inc || inc <= 0) { setFormError('Введите сумму зачисления'); return; }
    setSaving(true);
    try {
      if (editing) {
        await updateTransfer({ groupId, outWallet: fromWallet, inWallet: toWallet, amountOut: out, amountIn: inc, date, time, note: note.trim() });
      } else {
        await addTransfer({ fromWallet, toWallet, amountOut: out, amountIn: inc, date, time, note: note.trim() });
      }
      navigate('/');
    } catch {
      setFormError('Не удалось сохранить перевод');
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirmDialog({ title: 'Удалить перевод?' }))) return;
    setSaving(true);
    try {
      await deleteTransaction(outLeg?.id || inLeg?.id);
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
        <h1>{editing ? 'Правка перевода' : 'Перевод'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <label className="field">
          <span className="field__label">Откуда</span>
          <select className="field__input field__input--select" value={fromWallet} onChange={(e) => setFromWallet(e.target.value)}>
            {active.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Куда</span>
          <select className="field__input field__input--select" value={toWallet} onChange={(e) => setToWallet(e.target.value)}>
            {active.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Списать{from ? `, ${from.currency}` : ''}{calcHint('out')}</span>
          <AmountInput className={`field__input field__input--amount${calcClass('out')}`} value={amounts.out} onChange={edit('out')} {...focusProps('out')} autoFocus={!editing} quickAmounts={quickOut} />
        </label>

        {different && <RateField rf={rf} />}

        <label className="field">
          <span className="field__label">
            Зачислить{to ? `, ${to.currency}` : ''}{calcHint('in')}
          </span>
          <AmountInput className={`field__input field__input--amount${calcClass('in')}`} value={amounts.in} onChange={edit('in')} {...focusProps('in')} quickAmounts={quickIn} />
        </label>

        <div className="field">
          <span className="field__label">Дата и время</span>
          <div className="datetime-row">
            <input className="field__input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <input className="field__input datetime-row__time" type="time" value={(time || '').slice(0, 5)} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>

        <label className="field">
          <span className="field__label">Заметка (необязательно)</span>
          <input className="field__input" type="text" placeholder="Например: пополнение" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        {formError && <p className="form-error">{formError}</p>}
        <button type="submit" className="btn btn--block btn--primary" disabled={saving}>{saving ? 'Сохраняю…' : editing ? 'Сохранить' : 'Перевести'}</button>
        {editing && (
          <button type="button" className="btn btn--block" style={{ marginTop: '0.5rem' }} onClick={remove} disabled={saving}>
            🗑️ Удалить перевод
          </button>
        )}
      </form>
    </div>
  );
}
