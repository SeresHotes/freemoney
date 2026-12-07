import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, EntryTitle, NoteInput, PadRow, PadTag, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { useAdjustFields } from '../hooks/useAdjustFields';
import { confirmDialog } from '../utils/confirm';

const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const parse = (s) => Number(String(s).replace(',', '.'));

// Правка корректировки — как новая (NewAdjustment.jsx): «±» и «итог» от баланса
// кошелька на момент корректировки без неё самой, плюс заметка. Кошелёк не меняется.
export default function EditAdjustment({ tx }) {
  const navigate = useNavigate();
  const { wallets, transactions, updateTransaction, deleteTransaction } = useApp();

  const wallet = wallets.find((w) => w.name === tx.wallet);
  const currency = wallet?.currency || tx.currency;

  const [date, setDate] = useState(tx.date);
  const [time, setTime] = useState(tx.time || '');
  const [note, setNote] = useState(tx.note || '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const base = useMemo(
    () => walletBalanceAsOf(transactions, tx.wallet, `${date} ${time || '99:99'}`, tx.id),
    [transactions, tx.wallet, tx.id, date, time],
  );
  const f = useAdjustFields(base, fmt(tx.amount));

  const formRef = useRef(null);
  const calc = useEntryPad({
    change: usePadField(f.changeStr, f.setChange),
    final: usePadField(f.finalStr, f.setFinal),
  }, { initial: 'change' });
  const sheetRef = useRef(null);
  const [dateSheet, setDateSheet] = useState(false);

  const change = parse(f.changeStr);
  const hasChange = f.changeStr.trim() !== '' && !Number.isNaN(change);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!hasChange) { setFormError('Введите изменение или итоговый баланс'); return; }
    if (Math.abs(change) < 0.005) { setFormError('Изменение равно нулю — удалите корректировку'); return; }

    const next = {
      ...tx,
      type: 'adjust',
      amount: change,
      date, time, note: note.trim(),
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
    if (!(await confirmDialog({ title: 'Удалить корректировку?' }))) return;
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
          <EntryTitle>Корректировка</EntryTitle>
          <DeleteButton label="Удалить корректировку" onClick={handleDelete} disabled={saving} />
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
          <PadRow calc={calc} field="change" left={<PadTag>±</PadTag>} label={`Изменение баланса, ${currency}`} auto={f.last === 'final'} />
          <PadRow calc={calc} field="final" left={<PadTag>Итог</PadTag>} label={`Итоговый баланс, ${currency}`} auto={f.last === 'change'} />
        </div>
      </div>

      <NoteInput value={note} onChange={setNote} />
      <WhenButton wide date={date} time={time} onClick={() => setDateSheet(true)} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
