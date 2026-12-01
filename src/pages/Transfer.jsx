import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { getRate } from '../api/rates';
import { useBalanceChip } from '../hooks/useBalanceChip';
import { convertInput } from '../utils/finance';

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
  const [amountOut, setAmountOut] = useState('');
  const [amountIn, setAmountIn] = useState('');
  const [amountInTouched, setAmountInTouched] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [ready, setReady] = useState(false);

  // Инициализация полей: из пары (правка) либо дефолтами (создание).
  useEffect(() => {
    if (ready) return;
    if (editing) {
      if (!outLeg || !inLeg) return; // ждём загрузки операций
      setFromWallet(outLeg.wallet);
      setToWallet(inLeg.wallet);
      setAmountOut(String(Math.abs(outLeg.amount)));
      setAmountIn(String(Math.abs(inLeg.amount)));
      setAmountInTouched(true);
      setDate(outLeg.date);
      setTime(outLeg.time || nowTime());
      setNote(outLeg.note || '');
    } else {
      setFromWallet(active[0]?.name || '');
      setToWallet(active[1]?.name || active[0]?.name || '');
    }
    setReady(true);
  }, [editing, outLeg, inLeg, active, ready]);

  const from = active.find((w) => w.name === fromWallet);
  const to = active.find((w) => w.name === toWallet);
  const different = from && to && from.currency !== to.currency;

  // Быстрые суммы: весь баланс источника — в валюте списания и (по курсу) зачисления.
  const quickOut = useBalanceChip(fromWallet, from?.currency);
  const quickIn = useBalanceChip(fromWallet, to?.currency, { label: 'Весь баланс источника' });

  // Подсказка суммы получения по текущему курсу, если валюты разные.
  useEffect(() => {
    if (!different || !amountOut || amountInTouched) return;
    let cancelled = false;
    getRate(from.currency, to.currency, date).then((rate) => {
      if (cancelled || amountInTouched) return;
      // Курса нет — поле пустым (а не копией суммы списания 1:1 из той же валюты).
      setAmountIn(convertInput(amountOut, rate));
    });
    return () => { cancelled = true; };
  }, [different, amountOut, from, to, date, amountInTouched]);

  useEffect(() => {
    if (!different && !amountInTouched) setAmountIn(amountOut);
  }, [different, amountOut, amountInTouched]);

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!fromWallet || !toWallet || fromWallet === toWallet) {
      setFormError('Выберите два разных кошелька');
      return;
    }
    const out = Number(String(amountOut).replace(',', '.'));
    const inc = Number(String(amountIn).replace(',', '.'));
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
    if (!window.confirm('Удалить перевод?')) return;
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
          <span className="field__label">Списать{from ? `, ${from.currency}` : ''}</span>
          <AmountInput value={amountOut} onChange={setAmountOut} autoFocus={!editing} quickAmounts={quickOut} />
        </label>

        <label className="field">
          <span className="field__label">Куда</span>
          <select className="field__input field__input--select" value={toWallet} onChange={(e) => setToWallet(e.target.value)}>
            {active.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">
            Зачислить{to ? `, ${to.currency}` : ''}
            {different && <span className="muted"> · можно поправить с учётом комиссии</span>}
          </span>
          <AmountInput value={amountIn} onChange={(v) => { setAmountIn(v); setAmountInTouched(true); }} quickAmounts={quickIn} />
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
