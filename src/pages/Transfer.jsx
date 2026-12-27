import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, EntryTitle, FxBlock, NoteInput, PadDisplay, PadTag,
  PickList, WalletButton, WhenButton, quickKey,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance } from '../utils/finance';
import { useBalanceChip } from '../hooks/useBalanceChip';
import { useRateFields } from '../hooks/useRateFields';
import { useEntryPad, usePadField, useRateLock } from '../hooks/useEntryPad';
import { parsePositive, stateFromLegs } from '../utils/transferRate';
import { confirmDialog } from '../utils/confirm';

// Перевод между кошельками — в стиле формы расхода: «Из» и «В» в карточке
// суммы, сумма — клавиатурой-калькулятором; разные валюты — FxBlock с замком.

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
  const { amounts, setAmounts, different } = rf;
  const lock = useRateLock(rf);
  const calc = useEntryPad({
    out: usePadField(amounts.out, lock.edit('out')),
    rate: usePadField(amounts.rate, lock.edit('rate')),
    in: usePadField(amounts.in, lock.edit('in')),
  }, { initial: 'out', enabled: different ? ['out', 'rate', 'in'] : ['out'] });
  const formRef = useRef(null);
  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null); // 'from' | 'to' | 'date'
  const closeSheet = () => sheetRef.current?.close();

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

  const quick = calc.target === 'out' ? quickKey(quickOut[0])
    : calc.target === 'in' ? quickKey(quickIn[0], 'Весь баланс источника') : null;
  const walletItems = (selected) => active.map((w) => ({
    key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === selected,
  }));

  return (
    <EntryPage
      header={(
        <>
          <EntryTitle>{editing ? 'Правка перевода' : 'Перевод'}</EntryTitle>
          {editing && <DeleteButton label="Удалить перевод" onClick={remove} disabled={saving} />}
        </>
      )}
      formRef={formRef}
      onSubmit={submit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={sheet && (
        <BottomSheet ref={sheetRef} title={{ from: 'Откуда', to: 'Куда', date: 'Дата и время' }[sheet]} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'from' && <PickList items={walletItems(fromWallet)} onPick={(n) => { setFromWallet(n); closeSheet(); }} />}
            {sheet === 'to' && <PickList items={walletItems(toWallet)} onPick={(n) => { setToWallet(n); closeSheet(); }} />}
            {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={closeSheet} />}
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton prefix="Из" name={fromWallet} currency={from?.currency} balance={from ? walletBalance(transactions, from.name) : null} onClick={() => setSheet('from')} />
        {different ? (
          <FxBlock
            calc={calc}
            rf={rf}
            lock={lock}
            hint={false}
            top={{ left: <PadTag>{from?.currency}</PadTag>, label: `Списать, ${from?.currency}` }}
            bottom={{ left: <PadTag>{to?.currency}</PadTag>, label: `Зачислить, ${to?.currency}` }}
          />
        ) : (
          <PadDisplay calc={calc} field="out" right={<span className="entry-display__unit">{from?.currency}</span>} />
        )}
        <WalletButton prefix="В" name={toWallet} currency={to?.currency} balance={to ? walletBalance(transactions, to.name) : null} onClick={() => setSheet('to')} />
      </div>

      <NoteInput value={note} onChange={setNote} />
      <WhenButton wide date={date} time={time} onClick={() => setSheet('date')} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
