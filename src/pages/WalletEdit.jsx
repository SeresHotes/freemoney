import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import AmountInput from '../components/AmountInput';
import { useApp } from '../context/AppContext';
import { CURRENCIES, formatAmount } from '../utils/currencies';
import { walletBalance, isZeroBalance } from '../utils/finance';

export default function WalletEdit() {
  const { name: nameParam } = useParams();
  const navigate = useNavigate();
  const { wallets, transactions, addWallet, updateWallet, setWalletArchived, setWalletBalance } = useApp();

  const editing = nameParam != null;
  const walletName = editing ? decodeURIComponent(nameParam) : null;
  const current = editing ? wallets.find((w) => w.name === walletName) : null;

  const [name, setName] = useState(current?.name || '');
  const [currency, setCurrency] = useState(current?.currency || CURRENCIES[0].code);
  const [kind, setKind] = useState(current?.kind || 'cash');
  const [balanceInput, setBalanceInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  if (editing && !current) {
    return (
      <div className="page">
        <header className="page__header page__header--with-back">
          <BackButton fallback="/wallets" />
          <h1>Кошелёк</h1>
        </header>
        <p className="muted">Кошелёк не найден.</p>
      </div>
    );
  }

  const currentBalance = current ? walletBalance(transactions, current.name) : 0;

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) { setFormError('Введите название'); return; }
    // Имя — идентификатор кошелька, поэтому оно должно быть уникальным.
    const clash = wallets.some((w) => w.name === trimmed && w.name !== current?.name);
    if (clash) { setFormError('Кошелёк с таким названием уже есть'); return; }
    setBusy(true);
    try {
      if (editing) {
        await updateWallet(current, { name: trimmed, currency, kind });
        const raw = balanceInput.trim();
        if (raw !== '') {
          const target = Number(raw.replace(',', '.'));
          if (!Number.isNaN(target)) await setWalletBalance(current, target);
        }
      } else {
        await addWallet({ name: trimmed, currency, kind });
      }
      navigate('/wallets');
    } catch {
      setFormError('Не удалось сохранить');
      setBusy(false);
    }
  };

  // Архивация обратима: кошелёк прячется из списков и итогов, операции остаются.
  // Если на счёте остались деньги — предупреждаем, чтобы их можно было сначала
  // перевести или обнулить корректировкой.
  const toggleArchive = async () => {
    if (!current.archived && !isZeroBalance(currentBalance)) {
      const ok = window.confirm(
        `На счёте осталось ${formatAmount(currentBalance, current.currency)} — в архиве он не будет учитываться в итогах.\n\n`
        + 'Можно сначала перевести деньги на другой кошелёк или указать реальный баланс 0. Всё равно архивировать?',
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      await setWalletArchived(current, !current.archived);
      navigate('/wallets');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/wallets" />
        <h1>{editing ? 'Кошелёк' : 'Новый кошелёк'}</h1>
      </header>

      <form className="form" onSubmit={submit}>
        <input className="field__input" type="text" placeholder="Название кошелька" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!editing} />

        <label className="field">
          <span className="field__label">Валюта</span>
          <select className="field__input field__input--select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Тип</span>
          <select className="field__input field__input--select" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="cash">Обычный</option>
            <option value="debt">Долг (кому / от кого)</option>
          </select>
        </label>

        {editing && (
          <label className="field">
            <span className="field__label">
              Реальный баланс сейчас · в приложении: {formatAmount(currentBalance, current.currency)}
            </span>
            <AmountInput
              className="field__input"
              placeholder={`оставьте пустым, чтобы не менять (${current.currency})`}
              value={balanceInput}
              onChange={setBalanceInput}
              quickAmounts={[{ label: 'В приложении', value: currentBalance, currency: current.currency }]}
            />
            <span className="muted" style={{ fontSize: '0.78rem' }}>
              Если укажете сумму, создастся операция-корректировка на разницу.
            </span>
          </label>
        )}

        {formError && <p className="form-error">{formError}</p>}

        <button className="btn btn--block btn--primary" type="submit" disabled={busy}>Сохранить</button>
        {editing && (
          <>
            <button type="button" className="btn btn--block" onClick={toggleArchive} disabled={busy}>
              {!current.archived ? '🗄️ Архивировать' : '↩️ Восстановить из архива'}
            </button>
            <p className="muted hint hint--tight">
              {current.archived
                ? 'Кошелёк в архиве: скрыт из списков и выбора, его остаток не входит в итоги. Операции сохранены.'
                : 'Архивация прячет кошелёк из списков и итогов, операции сохраняются. Вернуть можно в любой момент.'}
            </p>
          </>
        )}
      </form>
    </div>
  );
}
