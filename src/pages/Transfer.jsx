import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { getRate } from '../api/rates';
import { useBalanceChip } from '../hooks/useBalanceChip';
import {
  applyRate, editField, flipRate, initialState, parsePositive, stateFromLegs, targetFor,
} from '../utils/transferRate';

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
  // Списать / курс / зачислить — очередь правок, см. utils/transferRate.js.
  const [amounts, setAmounts] = useState(initialState);
  const [focused, setFocused] = useState(null);
  const [rateStatus, setRateStatus] = useState(''); // '' | 'loading' | 'error'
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
      setAmounts(stateFromLegs(outLeg.amount, inLeg.amount));
      setDate(outLeg.date);
      setTime(outLeg.time || nowTime());
      setNote(outLeg.note || '');
    } else {
      setFromWallet(active[0]?.name || '');
      setToWallet(active[1]?.name || active[0]?.name || '');
    }
    setReady(true);
  }, [editing, outLeg, inLeg, active, ready]);

  const from = wallets.find((w) => w.name === fromWallet);
  const to = wallets.find((w) => w.name === toWallet);
  const different = from && to && from.currency !== to.currency;
  const cur = { from: from?.currency, to: to?.currency };
  const pair = from && to ? `${from.currency}>${to.currency}` : '';

  // Правка поля: AmountInput отдаёт уже посчитанное число (или текст как есть).
  const edit = (field) => (value) => {
    setAmounts((s) => editField(s, field, value, cur));
  };
  const editEvent = (field) => (e) => edit(field)(e.target.value);

  // Быстрые суммы: весь баланс источника — в «Списать», и он же по курсу формы
  // (с учётом вписанной комиссии) — в «Зачислить»; пока курса в форме нет — по
  // рыночному.
  const quickOut = useBalanceChip(fromWallet, from?.currency);
  const quickInMarket = useBalanceChip(fromWallet, to?.currency, { label: 'Весь баланс источника' });
  const quickIn = quickOut.length && amounts.k
    ? [{ label: 'Весь баланс источника', value: quickOut[0].value * amounts.k, currency: to?.currency, approx: different }]
    : quickInMarket;

  // Подгрузить рыночный курс и поставить его как правку курса. Устаревший ответ
  // (пару успели сменить или нажали ещё раз) отбрасываем.
  const rateReq = useRef(0);
  const loadRate = async (opts) => {
    if (!from || !to) return;
    const req = ++rateReq.current;
    const pairCur = { from: from.currency, to: to.currency };
    setRateStatus('loading');
    // getRate сам берёт текущий курс на сегодня/будущее и, если архивного нет, — последний.
    const rate = await getRate(pairCur.from, pairCur.to, date);
    if (req !== rateReq.current) return;
    if (rate == null) { setRateStatus('error'); return; }
    setRateStatus('');
    setAmounts((s) => applyRate(s, rate, pairCur, opts));
  };

  // Смена пары валют: курс прежней пары не годится — ставим рыночный. При правке
  // сохранённого перевода первая пара — из ног, курс уже посчитан из сумм.
  const pairRef = useRef(null);
  useEffect(() => {
    if (!ready || !pair) return;
    const first = pairRef.current === null;
    if (pairRef.current === pair) return;
    pairRef.current = pair;
    if (first && editing) return;
    if (!different) {
      rateReq.current++;
      setRateStatus('');
      setAmounts((s) => applyRate(s, 1, cur, { resetDirection: true }));
      return;
    }
    loadRate({ resetDirection: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pair]);

  // Что пересчитается: при правке поля в фокусе — давнее из двух других, без
  // фокуса — самое давнее вообще. Подсвечиваем только видимые поля.
  const calcField = focused ? targetFor(amounts.order, focused) : amounts.order[0];
  const calcClass = (field) => (different && calcField === field ? ' field__input--calc' : '');
  const calcHint = (field) => (different && calcField === field
    ? <span className="field__calc-hint"> · пересчитается</span>
    : null);
  const focusProps = (field) => ({ onFocus: () => setFocused(field), onBlur: () => setFocused(null) });

  const rateBase = amounts.inverted ? to?.currency : from?.currency;
  const rateQuote = amounts.inverted ? from?.currency : to?.currency;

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
          <span className="field__label">Куда</span>
          <select className="field__input field__input--select" value={toWallet} onChange={(e) => setToWallet(e.target.value)}>
            {active.map((w) => <option key={w.name} value={w.name}>{w.name} ({w.currency})</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Списать{from ? `, ${from.currency}` : ''}{calcHint('out')}</span>
          <AmountInput className={`field__input field__input--amount${calcClass('out')}`} value={amounts.out} onChange={edit('out')} {...focusProps('out')} autoFocus={!editing} quickAmounts={quickOut} />
        </label>

        {different && (
          <div className="field">
            <div className="field__label rate-field__head">
              <span>Курс{calcHint('rate')}</span>
              <button type="button" className="link-btn-inline" onClick={() => loadRate()} disabled={rateStatus === 'loading'}>
                {rateStatus === 'loading' ? 'Загружаю курс…' : '↻ Восстановить курс'}
              </button>
            </div>
            <div className="rate-row">
              <span className="rate-row__side">1 {rateBase} =</span>
              <input className={`field__input rate-row__input${calcClass('rate')}`} type="text" inputMode="decimal" placeholder="0" value={amounts.rate} onChange={editEvent('rate')} {...focusProps('rate')} aria-label={`Курс: ${rateQuote} за 1 ${rateBase}`} />
              <span className="rate-row__side">{rateQuote}</span>
              <button type="button" className="rate-row__flip" onClick={() => setAmounts(flipRate)} title="Перевернуть направление курса" aria-label="Перевернуть направление курса">⇄</button>
            </div>
            {rateStatus === 'error' && <span className="field__calc-hint">Курс недоступен — введите вручную</span>}
          </div>
        )}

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
