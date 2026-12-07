import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, HeadSwitch, NoteInput, PadRow, PadTag, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { useInterestFields } from '../hooks/useInterestFields';
import { confirmDialog } from '../utils/confirm';

// Правка процентной операции своим экраном (не общей формой дохода/расхода) —
// как новое начисление (Interest.jsx): «%» ⇄ «станет» от баланса на дату
// операции без неё самой; кошелёк не меняется.
export default function EditInterest({ tx }) {
  const navigate = useNavigate();
  const { wallets, transactions, updateTransaction, deleteTransaction } = useApp();

  const wallet = wallets.find((w) => w.name === tx.wallet);
  const currency = wallet?.currency || tx.currency;

  const [date, setDate] = useState(tx.date);
  const [time, setTime] = useState(tx.time || '');
  const [note, setNote] = useState(tx.note || '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  // Баланс кошелька на момент операции без неё самой.
  const base = useMemo(
    () => walletBalanceAsOf(transactions, tx.wallet, `${date} ${time || '99:99'}`, tx.id),
    [transactions, tx.wallet, tx.id, date, time],
  );
  const f = useInterestFields(base, {
    percent: tx.rate != null ? String(tx.rate) : '',
    mode: tx.amount < 0 ? 'subtract' : 'add',
  });

  const formRef = useRef(null);
  const calc = useEntryPad({
    percent: usePadField(f.percentStr, f.setPercent),
    result: usePadField(f.resultStr, f.setResult),
  }, { initial: 'percent' });
  const sheetRef = useRef(null);
  const [dateSheet, setDateSheet] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!f.rate) { setFormError(Math.abs(base) < 0.005 ? 'Баланс на эту дату нулевой — считать не от чего' : 'Введите процент или сколько станет'); return; }
    if (f.amount < 0.005) { setFormError('Считать нечего — сумма нулевая'); return; }

    const next = {
      ...tx,
      type: 'interest',
      amount: f.mode === 'subtract' ? -f.amount : f.amount,
      rate: f.rate,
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

  return (
    <EntryPage
      header={(
        <>
          <HeadSwitch
            label="Что сделать"
            value={f.mode}
            onChange={f.setMode}
            options={[['add', 'Начислить', 'income'], ['subtract', 'Списать', 'expense']]}
          />
          <DeleteButton label="Удалить операцию" onClick={handleDelete} disabled={saving} />
        </>
      )}
      formRef={formRef}
      onSubmit={handleSubmit}
      pad={calc.padProps({ formRef, disabled: saving })}
      after={dateSheet && (
        <BottomSheet ref={sheetRef} title="Дата и время" onClose={() => setDateSheet(false)}>
          <div className="entry-sheet">
            <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={() => sheetRef.current?.close()} />
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton name={wallet?.name || tx.wallet} currency={currency} balance={base} />
        <div className="fx">
          <PadRow calc={calc} field="percent" left={<PadTag>%</PadTag>} label="Процент" auto={f.last === 'result'} format={f.formatPercent} />
          <PadRow calc={calc} field="result" left={<PadTag>Станет</PadTag>} label={`Станет, ${currency}`} auto={f.last === 'percent'} />
          {f.amount >= 0.005 && (
            <p className="entry-summary">
              {f.mode === 'subtract' ? 'Списать' : 'Начислить'} <b>{f.mode === 'subtract' ? '−' : '+'}{formatAmount(f.amount, currency)}</b>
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
