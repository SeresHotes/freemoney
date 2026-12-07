import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, EntryPage, EntryTitle, HeadSwitch, PadRow, PadTag, PickList, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance, walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';

const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const parse = (s) => Number(String(s).replace(',', '.'));

// Проценты — балансовая операция (не доход/расход, без категории). Считаем от
// «было» (по умолчанию — баланс кошелька на выбранную дату, можно поправить
// вручную) и ставки; что получится — строкой под ними. Смена даты подставляет
// баланс на тот момент. Числа — клавиатурой-калькулятором, как в форме расхода.
export default function Interest() {
  const { wallets, transactions, accrueInterest } = useApp();
  const navigate = useNavigate();

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);

  const [walletId, setWalletId] = useState(active[0]?.name || '');
  const [percent, setPercent] = useState('');
  const [mode, setMode] = useState('add'); // 'add' — начислить, 'subtract' — списать
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [baseStr, setBaseStr] = useState('');
  const [baseTouched, setBaseTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const wallet = active.find((w) => w.name === walletId);
  // Баланс на выбранный момент (все операции с этим временем и раньше).
  const balanceAsOf = useMemo(
    () => (wallet ? walletBalanceAsOf(transactions, wallet.name, `${date} ${time || '99:99'}`, null) : 0),
    [wallet, transactions, date, time],
  );

  // Пока «было» не тронули руками — держим его равным балансу на момент.
  useEffect(() => {
    if (!baseTouched) setBaseStr(fmt(balanceAsOf));
  }, [balanceAsOf, baseTouched]);

  const base = parse(baseStr);
  const hasBase = baseStr.trim() !== '' && !Number.isNaN(base);
  const rate = parse(percent) || 0;
  const amount = hasBase ? Math.abs((base * rate) / 100) : 0;
  const subtract = mode === 'subtract';
  const newBalance = base + (subtract ? -amount : amount);

  const formRef = useRef(null);
  const calc = useEntryPad({
    percent: usePadField(percent, setPercent),
    base: usePadField(baseStr, (v) => { setBaseStr(v); setBaseTouched(true); }),
  }, { initial: 'percent' });
  const quick = calc.target === 'base' && wallet
    ? { title: 'Баланс на дату', value: balanceAsOf, label: formatAmount(balanceAsOf, wallet.currency) }
    : null;

  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null); // 'wallet' | 'date'
  const closeSheet = () => sheetRef.current?.close();
  const setDateFresh = (v) => { setDate(v); setBaseTouched(false); };
  const setTimeFresh = (v) => { setTime(v); setBaseTouched(false); };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!wallet) { setFormError('Выберите счёт'); return; }
    if (!hasBase) { setFormError('Введите сумму «было»'); return; }
    if (!rate) { setFormError('Введите процент'); return; }
    if (amount < 0.005) { setFormError('Считать нечего — сумма нулевая'); return; }
    setSaving(true);
    try {
      await accrueInterest({ wallet, base, rate, date, time, direction: mode });
      navigate('/');
    } catch {
      setFormError('Не удалось выполнить');
      setSaving(false);
    }
  };

  return (
    <EntryPage
      header={<EntryTitle>Проценты</EntryTitle>}
      formRef={formRef}
      onSubmit={submit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={sheet && (
        <BottomSheet ref={sheetRef} title={sheet === 'wallet' ? 'Счёт' : 'Дата и время'} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'wallet' && (
              <PickList
                items={active.map((w) => ({ key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === walletId }))}
                onPick={(n) => { setWalletId(n); setBaseTouched(false); closeSheet(); }}
              />
            )}
            {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDateFresh} setTime={setTimeFresh} close={closeSheet} />}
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
        <WalletButton name={walletId} currency={wallet?.currency} balance={wallet ? walletBalance(transactions, wallet.name) : null} onClick={() => setSheet('wallet')} />
        <div className="fx">
          <PadRow calc={calc} field="percent" left={<PadTag>%</PadTag>} label="Процент" />
          <PadRow calc={calc} field="base" left={<PadTag>Было</PadTag>} label={`Было, ${wallet?.currency || ''}`} />
          {wallet && hasBase && rate > 0 && (
            <p className="entry-summary">
              {subtract ? 'Списать' : 'Начислить'} <b>{subtract ? '−' : '+'}{formatAmount(amount, wallet.currency)}</b>
              {' · станет '}<b>{formatAmount(newBalance, wallet.currency)}</b>
            </p>
          )}
        </div>
      </div>

      <WhenButton wide date={date} time={time} onClick={() => setSheet('date')} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
