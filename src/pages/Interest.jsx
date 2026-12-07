import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, EntryPage, HeadSwitch, PadRow, PadTag, PickList, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance, walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { useInterestFields } from '../hooks/useInterestFields';

// Проценты — балансовая операция (не доход/расход, без категории). Считаются от
// баланса кошелька на выбранную дату (он — в строке кошелька). Вводится процент
// или сразу «станет» — второе пересчитывается (useInterestFields). Числа —
// клавиатурой-калькулятором, как в форме расхода.
export default function Interest() {
  const { wallets, transactions, accrueInterest } = useApp();
  const navigate = useNavigate();

  const active = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);

  const [walletId, setWalletId] = useState(active[0]?.name || '');
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const wallet = active.find((w) => w.name === walletId);
  // Баланс на выбранный момент (все операции с этим временем и раньше).
  const base = useMemo(
    () => (wallet ? walletBalanceAsOf(transactions, wallet.name, `${date} ${time || '99:99'}`, null) : 0),
    [wallet, transactions, date, time],
  );
  const f = useInterestFields(base, { percent: '', mode: 'add' });

  const formRef = useRef(null);
  const calc = useEntryPad({
    percent: usePadField(f.percentStr, f.setPercent),
    result: usePadField(f.resultStr, f.setResult),
  }, { initial: 'percent' });

  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null); // 'wallet' | 'date'
  const closeSheet = () => sheetRef.current?.close();

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!wallet) { setFormError('Выберите счёт'); return; }
    if (!f.rate) { setFormError(Math.abs(base) < 0.005 ? 'Баланс на эту дату нулевой — считать не от чего' : 'Введите процент или сколько станет'); return; }
    if (f.amount < 0.005) { setFormError('Считать нечего — сумма нулевая'); return; }
    setSaving(true);
    try {
      await accrueInterest({ wallet, base, rate: f.rate, date, time, direction: f.mode });
      navigate('/');
    } catch {
      setFormError('Не удалось выполнить');
      setSaving(false);
    }
  };

  return (
    <EntryPage
      header={(
        <HeadSwitch
          label="Что сделать"
          value={f.mode}
          onChange={f.setMode}
          options={[['add', 'Начислить', 'income'], ['subtract', 'Списать', 'expense']]}
        />
      )}
      formRef={formRef}
      onSubmit={submit}
      pad={calc.padProps({ formRef, disabled: saving })}
      after={sheet && (
        <BottomSheet ref={sheetRef} title={sheet === 'wallet' ? 'Счёт' : 'Дата и время'} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'wallet' && (
              <PickList
                items={active.map((w) => ({ key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === walletId }))}
                onPick={(n) => { setWalletId(n); closeSheet(); }}
              />
            )}
            {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={closeSheet} />}
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton name={walletId} currency={wallet?.currency} balance={wallet ? base : null} onClick={() => setSheet('wallet')} />
        <div className="fx">
          <PadRow calc={calc} field="percent" left={<PadTag>%</PadTag>} label="Процент" auto={f.last === 'result'} format={f.formatPercent} />
          <PadRow calc={calc} field="result" left={<PadTag>Станет</PadTag>} label={`Станет, ${wallet?.currency || ''}`} auto={f.last === 'percent'} />
          {wallet && f.amount >= 0.005 && (
            <p className="entry-summary">
              {f.mode === 'subtract' ? 'Списать' : 'Начислить'} <b>{f.mode === 'subtract' ? '−' : '+'}{formatAmount(f.amount, wallet.currency)}</b>
            </p>
          )}
        </div>
      </div>

      <WhenButton wide date={date} time={time} onClick={() => setSheet('date')} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
