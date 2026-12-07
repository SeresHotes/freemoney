import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, DeleteButton, EntryPage, EntryTitle, FxBlock, HeadSwitch, NoteInput, PadDisplay,
  PadTag, PickList, WalletButton, WhenButton, quickKey,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance, isDebtWallet } from '../utils/finance';
import { useBalanceChip } from '../hooks/useBalanceChip';
import { useRateFields } from '../hooks/useRateFields';
import { useEntryPad, usePadField, useRateLock } from '../hooks/useEntryPad';
import { parsePositive, stateFromLegs } from '../utils/transferRate';
import { confirmDialog } from '../utils/confirm';

// Долг — в стиле формы расхода: куда ушли / откуда пришли деньги — переключателем,
// человек и кошелёк — в карточке суммы (шторками), сумма — калькулятором.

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
  const { amounts, setAmounts, different } = rf;
  const lock = useRateLock(rf);
  const calc = useEntryPad({
    out: usePadField(amounts.out, lock.edit('out')),
    rate: usePadField(amounts.rate, lock.edit('rate')),
    in: usePadField(amounts.in, lock.edit('in')),
  }, { initial: 'out', enabled: different ? ['out', 'rate', 'in'] : ['out'] });
  const formRef = useRef(null);
  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null); // 'who' | 'wallet' | 'date'
  const closeSheet = () => sheetRef.current?.close();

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

  // «Весь долг» (в валюте активной строки), а если долга нет и деньги уходят — весь баланс.
  const quick = calc.target === 'in' ? quickKey(debtDebt[0], 'Весь долг')
    : calc.target === 'out' ? (quickKey(debtWork[0], 'Весь долг') || (direction === 'out' ? quickKey(workBalance[0]) : null))
    : null;
  const whoBalance = !isNew && counterparty ? walletBalance(transactions, counterparty.name) : null;
  const whoItems = [
    ...debtWallets.map((w) => ({
      key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: !isNew && w.name === counterpartyName,
    })),
    { key: NEW, name: '➕ Новый…', on: isNew },
  ];
  const walletItems = cashWallets.map((w) => ({
    key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === workWallet,
  }));

  return (
    <EntryPage
      header={(
        <>
          <EntryTitle>{editing ? 'Правка долга' : 'Долг'}</EntryTitle>
          {editing && <DeleteButton label="Удалить запись долга" onClick={remove} disabled={saving} />}
        </>
      )}
      formRef={formRef}
      onSubmit={submit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={sheet && (
        <BottomSheet ref={sheetRef} title={{ who: 'Кому / от кого', wallet: 'Кошелёк', date: 'Дата и время' }[sheet]} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'who' && <PickList items={whoItems} onPick={(n) => { setCounterpartyName(n); closeSheet(); }} />}
            {sheet === 'wallet' && <PickList items={walletItems} onPick={(n) => { setWorkWallet(n); closeSheet(); }} />}
            {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={closeSheet} />}
          </div>
        </BottomSheet>
      )}
    >
      <HeadSwitch
        label="Что произошло"
        value={direction}
        onChange={setDirection}
        options={[['out', 'Деньги ушли', 'expense'], ['in', 'Деньги пришли', 'income']]}
      />

      <div className="entry-card">
        <WalletButton
          icon="👤"
          name={isNew ? '' : counterpartyName}
          placeholder="Новый человек"
          currency={counterparty?.currency}
          balance={whoBalance}
          onClick={editing ? undefined : () => setSheet('who')}
        />
        {isNew && (
          <input className="field__input entry-name" type="text" placeholder="Имя" aria-label="Имя" value={newName} onChange={(e) => setNewName(e.target.value)} />
        )}
        <WalletButton name={workWallet} currency={work?.currency} balance={work ? walletBalance(transactions, work.name) : null} onClick={() => setSheet('wallet')} />
        {different ? (
          <FxBlock
            calc={calc}
            rf={rf}
            lock={lock}
            top={{ left: <PadTag>{work?.currency}</PadTag>, label: `Сумма, ${work?.currency}` }}
            bottom={{ left: <PadTag>{debtCurrency}</PadTag>, label: `Сумма в валюте долга, ${debtCurrency}` }}
          />
        ) : (
          <PadDisplay calc={calc} field="out" right={<span className="entry-display__unit">{work?.currency}</span>} />
        )}
      </div>

      <NoteInput value={note} onChange={setNote} placeholder="За что" />
      <WhenButton wide date={date} time={time} onClick={() => setSheet('date')} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
