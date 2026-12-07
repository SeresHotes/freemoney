import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BackButton from '../components/BackButton';
import BottomSheet from '../components/BottomSheet';
import {
  DateSheetBody, EntryPage, EntryTitle, PadRow, PadTag, PickList, WalletButton, WhenButton,
} from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { todayIso, nowTime } from '../utils/format';
import { formatAmount } from '../utils/currencies';
import { walletBalance, walletBalanceAsOf } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';
import { useAdjustFields } from '../hooks/useAdjustFields';

const parse = (s) => Number(String(s).replace(',', '.'));

// Быстрая корректировка с главной: «±» (изменение) и «итог» — правка одного
// пересчитывает второе — от баланса кошелька на выбранный момент (по
// умолчанию — сейчас). Числа — клавиатурой-калькулятором, как в форме расхода.
export default function NewAdjustment() {
  const navigate = useNavigate();
  const { wallets, transactions, setWalletBalance } = useApp();

  const activeWallets = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const [walletId, setWalletId] = useState(() => activeWallets[0]?.name || '');
  const wallet = wallets.find((w) => w.name === walletId);
  const currency = wallet?.currency || '';
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const base = useMemo(
    () => (wallet ? walletBalanceAsOf(transactions, wallet.name, `${date} ${time || '99:99'}`, null) : 0),
    [wallet, transactions, date, time],
  );

  const f = useAdjustFields(base);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  const formRef = useRef(null);
  const calc = useEntryPad({
    change: usePadField(f.changeStr, f.setChange),
    final: usePadField(f.finalStr, f.setFinal),
  }, { initial: 'change' });
  const quick = calc.target === 'final' && wallet
    ? { title: 'Сейчас', value: base, label: formatAmount(base, currency) }
    : null;
  const sheetRef = useRef(null);
  const [sheet, setSheet] = useState(null); // 'wallet' | 'date'
  const closeSheet = () => sheetRef.current?.close();

  const target = parse(f.finalStr);
  const hasTarget = f.finalStr.trim() !== '' && !Number.isNaN(target);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!wallet) { setFormError('Выберите кошелёк'); return; }
    if (!hasTarget) { setFormError('Введите изменение или итоговый баланс'); return; }
    if (Math.abs(target - base) < 0.005) { setFormError('Баланс не изменился'); return; }

    setSaving(true);
    try {
      await setWalletBalance(wallet, target, { date, time, base });
      navigate(-1);
    } catch {
      setFormError('Не удалось сохранить. Попробуйте снова.');
      setSaving(false);
    }
  };

  if (activeWallets.length === 0) {
    return (
      <div className="page">
        <header className="page__header page__header--with-back">
          <BackButton />
          <h1>Корректировка баланса</h1>
        </header>
        <p className="muted">
          Нет активных кошельков. <button type="button" className="link-btn-inline" onClick={() => navigate('/wallets')}>Добавить</button>
        </p>
      </div>
    );
  }

  return (
    <EntryPage
      header={<EntryTitle>Корректировка</EntryTitle>}
      formRef={formRef}
      onSubmit={handleSubmit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={sheet && (
        <BottomSheet ref={sheetRef} title={sheet === 'wallet' ? 'Кошелёк' : 'Дата и время'} onClose={() => setSheet(null)}>
          <div className="entry-sheet">
            {sheet === 'wallet' && (
              <PickList
                items={activeWallets.map((w) => ({ key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === walletId }))}
                onPick={(n) => { setWalletId(n); f.reset(); closeSheet(); }}
              />
            )}
            {sheet === 'date' && <DateSheetBody date={date} time={time} setDate={setDate} setTime={setTime} close={closeSheet} />}
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton name={walletId} currency={currency} balance={wallet ? base : null} onClick={() => setSheet('wallet')} />
        <div className="fx">
          <PadRow calc={calc} field="change" left={<PadTag>±</PadTag>} label={`Изменение баланса, ${currency}`} auto={f.last === 'final'} />
          <PadRow calc={calc} field="final" left={<PadTag>Итог</PadTag>} label={`Итоговый баланс, ${currency}`} auto={f.last === 'change'} />
        </div>
      </div>

      <WhenButton wide date={date} time={time} onClick={() => setSheet('date')} />

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
