import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, EntryTitle, NoteInput, PadRow, PadTag, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { confirmDialog } from '../utils/confirm';

// Аккуратно печатаем число в поле: округляем до копеек и убираем хвостовые нули.
const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const parse = (s) => Number(String(s).replace(',', '.'));

// Корректировку правим двумя связанными полями: «итоговый баланс» и «изменение».
// Правка одного пересчитывает второе. Валюта берётся от кошелька — без выбора.
// Вид — как у новой корректировки (NewAdjustment.jsx) плюс дата и заметка.
export default function EditAdjustment({ tx }) {
  const navigate = useNavigate();
  const { wallets, transactions, updateTransaction, deleteTransaction } = useApp();

  const wallet = wallets.find((w) => w.name === tx.wallet);
  const currency = wallet?.currency || tx.currency;

  // Текущая корректировка (amount уже знаковый) и баланс кошелька БЕЗ неё.
  const signedThis = tx.amount;
  const base = walletBalance(transactions, tx.wallet) - signedThis;

  const [finalStr, setFinalStr] = useState(() => fmt(base + signedThis));
  const [changeStr, setChangeStr] = useState(() => fmt(signedThis));
  const [date, setDate] = useState(tx.date);
  const [time, setTime] = useState(tx.time || '');
  const [note, setNote] = useState(tx.note || '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const onFinalChange = (v) => {
    setFinalStr(v);
    const n = parse(v);
    setChangeStr(v.trim() === '' || Number.isNaN(n) ? '' : fmt(n - base));
  };
  const onChangeChange = (v) => {
    setChangeStr(v);
    const n = parse(v);
    setFinalStr(v.trim() === '' || Number.isNaN(n) ? '' : fmt(base + n));
  };

  const change = parse(changeStr);
  const hasChange = changeStr.trim() !== '' && !Number.isNaN(change);

  const formRef = useRef(null);
  const calc = useEntryPad({
    final: usePadField(finalStr, onFinalChange),
    change: usePadField(changeStr, onChangeChange),
  }, { initial: 'final' });
  const quick = calc.target === 'final'
    ? { title: 'Без неё', value: base, label: formatAmount(base, currency) }
    : null;
  const sheetRef = useRef(null);
  const [dateSheet, setDateSheet] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!hasChange) { setFormError('Введите итоговый баланс или изменение'); return; }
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

  const target = parse(finalStr);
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
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={dateSheet && (
        <BottomSheet ref={sheetRef} title="Дата и время" onClose={() => setDateSheet(false)}>
          <div className="entry-sheet">
            <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={() => sheetRef.current?.close()} />
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton name={wallet?.name || tx.wallet} currency={currency} balance={walletBalance(transactions, tx.wallet)} />
        <div className="fx">
          <PadRow calc={calc} field="final" left={<PadTag>Итог</PadTag>} label={`Итоговый баланс, ${currency}`} auto={calc.target === 'change'} />
          <PadRow calc={calc} field="change" left={<PadTag>±</PadTag>} label={`Изменение баланса, ${currency}`} auto={calc.target === 'final'} />
          {finalStr.trim() !== '' && !Number.isNaN(target) && (
            <p className="entry-summary">
              Без неё <b>{formatAmount(base, currency)}</b> → станет <b>{formatAmount(target, currency)}</b>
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
