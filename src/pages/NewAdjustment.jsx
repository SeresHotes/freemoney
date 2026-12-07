import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BackButton from '../components/BackButton';
import BottomSheet from '../components/BottomSheet';
import { EntryPage, EntryTitle, PadRow, PadTag, PickList, WalletButton } from '../components/EntryKit';
import { useApp } from '../context/AppContext';
import { formatAmount } from '../utils/currencies';
import { walletBalance } from '../utils/finance';
import { useEntryPad, usePadField } from '../hooks/useEntryPad';

const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(2))) : '');
const parse = (s) => Number(String(s).replace(',', '.'));

// Быстрая корректировка с главной. Два связанных поля — «итоговый баланс» и
// «изменение»: правка одного пересчитывает второе. Валюта берётся от кошелька.
// Числа — клавиатурой-калькулятором, как в форме расхода.
export default function NewAdjustment() {
  const navigate = useNavigate();
  const { wallets, transactions, setWalletBalance } = useApp();

  const activeWallets = useMemo(() => wallets.filter((w) => !w.archived), [wallets]);
  const [walletId, setWalletId] = useState(() => activeWallets[0]?.name || '');
  const wallet = wallets.find((w) => w.name === walletId);
  const currency = wallet?.currency || '';
  const base = wallet ? walletBalance(transactions, wallet.name) : 0;

  const [finalStr, setFinalStr] = useState('');
  const [changeStr, setChangeStr] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  // При смене кошелька стартуем от его текущего баланса, изменение — ноль.
  useEffect(() => {
    if (!wallet) return;
    setFinalStr(fmt(base));
    setChangeStr('0');
  }, [walletId]);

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

  const formRef = useRef(null);
  const calc = useEntryPad({
    final: usePadField(finalStr, onFinalChange),
    change: usePadField(changeStr, onChangeChange),
  }, { initial: 'final' });
  const quick = calc.target === 'final' && wallet
    ? { title: 'Сейчас', value: base, label: formatAmount(base, currency) }
    : null;
  const sheetRef = useRef(null);
  const [walletSheet, setWalletSheet] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!wallet) { setFormError('Выберите кошелёк'); return; }
    const target = parse(finalStr);
    if (finalStr.trim() === '' || Number.isNaN(target)) { setFormError('Введите итоговый баланс'); return; }
    if (Math.abs(target - base) < 0.005) { setFormError('Баланс не изменился'); return; }

    setSaving(true);
    try {
      await setWalletBalance(wallet, target);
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

  const target = parse(finalStr);
  return (
    <EntryPage
      header={<EntryTitle>Корректировка</EntryTitle>}
      formRef={formRef}
      onSubmit={handleSubmit}
      pad={calc.padProps({ quick, formRef, disabled: saving })}
      after={walletSheet && (
        <BottomSheet ref={sheetRef} title="Кошелёк" onClose={() => setWalletSheet(false)}>
          <div className="entry-sheet">
            <PickList
              items={activeWallets.map((w) => ({ key: w.name, name: w.name, note: formatAmount(walletBalance(transactions, w.name), w.currency), on: w.name === walletId }))}
              onPick={(n) => { setWalletId(n); sheetRef.current?.close(); }}
            />
          </div>
        </BottomSheet>
      )}
    >
      <div className="entry-card">
        <WalletButton name={walletId} currency={currency} balance={wallet ? base : null} onClick={() => setWalletSheet(true)} />
        <div className="fx">
          <PadRow calc={calc} field="final" left={<PadTag>Итог</PadTag>} label={`Итоговый баланс, ${currency}`} auto={calc.target === 'change'} />
          <PadRow calc={calc} field="change" left={<PadTag>±</PadTag>} label={`Изменение баланса, ${currency}`} auto={calc.target === 'final'} />
          {wallet && finalStr.trim() !== '' && !Number.isNaN(target) && (
            <p className="entry-summary">
              Было <b>{formatAmount(base, currency)}</b> → станет <b>{formatAmount(target, currency)}</b>
            </p>
          )}
        </div>
      </div>

      {formError && <p className="form-error">{formError}</p>}
    </EntryPage>
  );
}
