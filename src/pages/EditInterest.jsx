import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, EntryTitle, HeadSwitch, NoteInput, PadRow, PadTag, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance, walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { confirmDialog } from '../utils/confirm';

const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const parse = (s) => Number(String(s).replace(',', '.'));

// Правка процентной операции своим экраном (не общей формой дохода/расхода):
// «было» (по умолчанию — баланс на дату операции, редактируемо), процент, режим
// и строка «станет». Смена даты пересчитывает «было» из баланса на тот момент.
// Вид — как у нового начисления (Interest.jsx), кошелёк не меняется.
export default function EditInterest({ tx }) {
  const navigate = useNavigate();
  const { wallets, transactions, updateTransaction, deleteTransaction } = useApp();

  const wallet = wallets.find((w) => w.name === tx.wallet);
  const currency = wallet?.currency || tx.currency;

  const [date, setDate] = useState(tx.date);
  const [time, setTime] = useState(tx.time || '');
  const [mode, setMode] = useState(tx.amount < 0 ? 'subtract' : 'add');
  const [percent, setPercent] = useState(tx.rate != null ? String(tx.rate) : '');
  const [baseStr, setBaseStr] = useState('');
  const [baseTouched, setBaseTouched] = useState(false);
  const [note, setNote] = useState(tx.note || '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  // Баланс кошелька на момент операции без неё самой.
  const balanceAsOf = useMemo(
    () => walletBalanceAsOf(transactions, tx.wallet, `${date} ${time || '99:99'}`, tx.id),
    [transactions, tx.wallet, tx.id, date, time],
  );

  // Пока «было» не тронули руками — держим равным балансу на дату.
  useEffect(() => {
    if (!baseTouched) setBaseStr(fmt(balanceAsOf));
  }, [balanceAsOf, baseTouched]);

  const base = parse(baseStr);
  const hasBase = baseStr.trim() !== '' && !Number.isNaN(base);
  const rate = parse(percent) || 0;
  const amount = hasBase ? Math.abs((base * rate) / 100) : 0;
  const subtract = mode === 'subtract';
  const newBalance = base + (subtract ? -amount : amount);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!hasBase) { setFormError('Введите сумму «было»'); return; }
    if (!rate) { setFormError('Введите процент'); return; }
    if (amount < 0.005) { setFormError('Считать нечего — сумма нулевая'); return; }

    const next = {
      ...tx,
      type: 'interest',
      amount: subtract ? -amount : amount,
      rate,
      category: '',
      date,
      time,
      note: note.trim(),
    };
    setSaving(true);
    try {
      await updateTransaction(next);
      navigate(-1);
    } catch {
      setFormError('Не удалось сохранить. Попробуйте снова.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!(await confirmDialog({ title: 'Удалить операцию?' }))) return;
    setSaving(true);
    try {
      await deleteTransaction(tx.id);
      navigate(-1);
    } catch {
      setFormError('Не удалось удалить.');
      setSaving(false);
    }
  };

  const formRef = useRef(null);
  const calc = useEntryPad({
    percent: usePadField(percent, setPercent),
    base: usePadField(baseStr, (v) => { setBaseStr(v); setBaseTouched(true); }),
  }, { initial: 'percent' });
  const quick = calc.target === 'base'
    ? { title: 'Баланс на дату', value: balanceAsOf, label: formatAmount(balanceAsOf, currency) }
    : null;

  const sheetRef = useRef(null);
  const [dateSheet, setDateSheet] = useState(false);
  const closeSheet = () => sheetRef.current?.close();

  return (
    <EntryPage
      header={(
        <>
          <EntryTitle>Проценты</EntryTitle>
          <DeleteButton label="Удалить операцию" onClick={handleDelete} disabled={saving} />
        </>
      )}
      formRef={formRef}
      onSubmit={handleSubmit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={dateSheet && (
        <BottomSheet ref={sheetRef} title="Дата и время" onClose={() => setDateSheet(false)}>
          <div className="entry-sheet">
            <DateSheetBody
              date={date}
              time={time}
              setDate={(v) => { setDate(v); setBaseTouched(false); }}
              setTime={(v) => { setTime(v); setBaseTouched(false); }}
              close={closeSheet}
            />
          </div>
        </BottomSheet>
      )}
    >
      <HeadSwitch
        label="Что сделать"
        value={mode}
        onChange={setMode}
        options={[['add', 'Начислить', 'income'], ['subtract', 'Списать', 'expense']]}
      />

      <div className="entry-card">
        <WalletButton name={wallet?.name || tx.wallet} currency={currency} balance={walletBalance(transactions, tx.wallet)} />
        <div className="fx">
          <PadRow calc={calc} field="percent" left={<PadTag>%</PadTag>} label="Процент" />
          <PadRow calc={calc} field="base" left={<PadTag>Было</PadTag>} label={`Было, ${currency}`} />
          {hasBase && rate > 0 && (
            <p className="entry-summary">
              {subtract ? 'Списать' : 'Начислить'} <b>{subtract ? '−' : '+'}{formatAmount(amount, currency)}</b>
              {' · станет '}<b>{formatAmount(newBalance, currency)}</b>
            </p>
          )}
        </div>
      </div>

      <NoteInput value={note} onChange={setNote} />
      <WhenButton wide date={date} time={time} onClick={() => setDateSheet(true)} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
