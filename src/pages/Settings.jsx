import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { ENTRY_MODES, setEntryMode, useEntryMode } from '../hooks/useEntryMode';
import CategoryIcon from '../components/CategoryIcon';
import { ICON_STYLES } from '../utils/emojiArt';
import { moreSections } from '../utils/navTabs';
import { CURRENCIES, formatAmount } from '../utils/currencies';
import { APP_VERSION, CHANNEL, IS_DEV_CHANNEL, SPREADSHEET_TITLE } from '../config';
import { agoLabel, monthLabel, shortDay, todayIso } from '../utils/format';
import { MAX_SHIFT, budgetMonthKey, budgetMonthRange } from '../utils/budgets';
import { downloadTemplateXlsx, downloadTemplateCsv } from '../api/tableImport';
import { forceUpdate } from '../components/UpdatePrompt';
import { DATA_VERSION, DataTooNewError } from '../api/dataVersion';
import { confirmDialog } from '../utils/confirm';

// Версию подставляет сборка (vite define). Локально без vite — 'dev'.

// Сдвиг бюджетного месяца; под списком — что получилось для текущего.
const SHIFTS = Array.from({ length: 2 * MAX_SHIFT + 1 }, (_, i) => i - MAX_SHIFT);
const shiftLabel = (n) => (n === 0 ? 'Без сдвига' : `${n > 0 ? '+' : '−'}${Math.abs(n)} дн.`);
function BudgetShift() {
  const { budgetShift, setBudgetShiftPref } = useApp();
  const month = budgetMonthKey(todayIso(), budgetShift);
  const { from, to } = budgetMonthRange(month, budgetShift);
  return (
    <section>
      <h2 className="section-title">Бюджет</h2>
      <label className="field">
        <span className="field__label">Сдвиг начала месяца</span>
        <select className="field__input field__input--select" value={budgetShift} onChange={(e) => setBudgetShiftPref(e.target.value)}>
          {SHIFTS.map((n) => <option key={n} value={n}>{shiftLabel(n)}</option>)}
        </select>
        {budgetShift !== 0 && (
          <span className="muted budget-edit__note">{monthLabel(month).replace(/\s*г\.?$/, '')}: {shortDay(from)} — {shortDay(to)}</span>
        )}
      </label>
    </section>
  );
}

// Кнопка «Обновить принудительно» — загрузить последнюю версию, не дожидаясь баннера.
function ForceUpdateButton() {
  const [state, setState] = useState(null); // null | 'busy' | 'offline'
  const onClick = async () => {
    if (state === 'busy') return;
    setState('busy');
    if (!(await forceUpdate())) setState('offline');
  };
  return (
    <>
      <button className="btn btn--block" style={{ marginTop: '0.75rem' }} onClick={onClick} disabled={state === 'busy'}>
        {state === 'busy' ? 'Обновляем…' : '🔄 Обновить принудительно'}
      </button>
      {state === 'offline' && <p className="muted hint">Нет сети — обновиться сейчас не получится.</p>}
    </>
  );
}

// Извлекает spreadsheetId из вставленной ссылки или id.
function parseSpreadsheetId(input) {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : trimmed;
}

const SYNC_STATUS_TEXT = {
  syncing: 'Синхронизация…',
  idle: 'Синхронизировано',
  error: 'Ошибка синхронизации',
};

// Секция «Синхронизация с Google» — включение/выключение, выбор таблицы, статус.
function SyncSection() {
  const {
    mode, syncEnabled, syncStatus, lastSyncAt, syncError, syncNeedsUpdate, needsSignIn, isClientConfigured,
    syncSetup, clearSyncSetup, hasBackup, restoreLocalBackup,
    beginSync, listSyncSheets, createSyncSheet, connectSyncSheet, disableSync, disconnectSync,
    syncNow,
  } = useApp();

  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [sheets, setSheets] = useState([]);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [sheetName, setSheetName] = useState(SPREADSHEET_TITLE);
  const [manualId, setManualId] = useState('');
  const [localError, setLocalError] = useState(null);

  // Вернулись из входа в Google (redirect) — сразу открываем выбор таблицы.
  useEffect(() => {
    if (syncSetup) {
      setChoosing(true);
      clearSyncSetup();
    }
  }, [syncSetup, clearSyncSetup]);

  // Подтянуть список ранее созданных таблиц, когда открыт выбор.
  useEffect(() => {
    if (!choosing) return undefined;
    let cancelled = false;
    setLoadingSheets(true);
    setSheets([]);
    setLocalError(null);
    listSyncSheets()
      .then((f) => { if (!cancelled) setSheets(f); })
      .catch((err) => {
        // Не глушим молча: иначе сбой запроса выглядит как «таблиц нет» и
        // приходится вводить ссылку вручную. Показываем причину.
        console.error('Не удалось получить список таблиц:', err);
        if (!cancelled) setLocalError('Не удалось загрузить список ваших таблиц. Введите ссылку вручную ниже или откройте выбор ещё раз.');
      })
      .finally(() => { if (!cancelled) setLoadingSheets(false); });
    return () => { cancelled = true; };
  }, [choosing, listSyncSheets]);

  const run = async (fn) => {
    setBusy(true);
    setLocalError(null);
    try {
      await fn();
    } catch {
      setLocalError('Не удалось. Проверьте вход в Google и доступ к таблице.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnable = () => run(async () => {
    const needSheet = await beginSync();
    if (needSheet) setChoosing(true);
  });

  const handleRestore = () => run(async () => {
    const ok = await restoreLocalBackup();
    if (!ok) setLocalError('Резервный снимок не найден.');
  });

  const handleCreate = () => run(async () => {
    await createSyncSheet(sheetName);
    setChoosing(false);
  });

  const handleConnect = (id) => run(async () => {
    await connectSyncSheet(id);
    setChoosing(false);
  });

  // В нативном режиме файлов (.csv) синхронизация с Google не применяется:
  // sync работает с локальной базой IndexedDB, а не с csv-файлами устройства.
  if (mode === 'device') return null;

  if (!isClientConfigured) {
    return (
      <section>
        <h2 className="section-title">Синхронизация с Google</h2>
        <p className="muted">Недоступна в этой сборке.</p>
      </section>
    );
  }

  return (
    <section>
      <h2 className="section-title">Синхронизация с Google</h2>

      {hasBackup && (
        <div className="gate__section">
          <p className="muted" style={{ marginBottom: '0.5rem' }}>
            Есть снимок данных до первой синхронизации.
          </p>
          <button className="btn btn--block" onClick={handleRestore} disabled={busy}>
            ↩️ Восстановить данные до синхронизации
          </button>
        </div>
      )}

      {!syncEnabled && !choosing && (
        <>
          <p className="muted" style={{ marginBottom: '0.5rem' }}>
            Копия в вашей Google Таблице и общие данные на всех устройствах.
          </p>
          <button className="btn btn--primary btn--block" onClick={handleEnable} disabled={busy}>
            {busy ? 'Вход…' : '☁️ Включить синхронизацию'}
          </button>
        </>
      )}

      {!syncEnabled && choosing && (
        <>
          <p className="muted" style={{ marginBottom: '0.5rem' }}>
            Создайте новую Google Таблицу или подключите существующую.
          </p>
          <div className="gate__create">
            <input
              className="field__input"
              type="text"
              placeholder="Название таблицы"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
            />
            <button
              className="btn btn--primary btn--block"
              disabled={busy || !sheetName.trim()}
              onClick={handleCreate}
            >
              {busy ? 'Создаю…' : '➕ Создать новую таблицу'}
            </button>
          </div>

          {loadingSheets && (
            <div className="gate__section">
              <h3 className="section-title">Ваши таблицы</h3>
              <div className="cat-item">
                <div className="spinner" />
                <span className="muted">Ищем ваши таблицы, подождите…</span>
              </div>
            </div>
          )}

          {!loadingSheets && sheets.length > 0 && (
            <div className="gate__section">
              <h3 className="section-title">Ваши таблицы</h3>
              <ul className="cat-list">
                {sheets.map((f) => (
                  <li key={f.id} className="cat-item">
                    <span className="cat-item__name">{f.name}</span>
                    <button className="link-btn-inline" disabled={busy} onClick={() => handleConnect(f.id)}>
                      Подключить
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="gate__section">
            <h3 className="section-title">Или по ссылке</h3>
            <input
              className="field__input"
              type="text"
              placeholder="Ссылка на таблицу или её ID"
              value={manualId}
              onChange={(e) => setManualId(e.target.value)}
            />
            <button
              className="btn btn--block"
              disabled={busy || !manualId.trim()}
              onClick={() => handleConnect(parseSpreadsheetId(manualId))}
            >
              Подключить
            </button>
          </div>

          <button className="link-btn-inline" onClick={() => setChoosing(false)} disabled={busy}>
            ← Отмена
          </button>
        </>
      )}

      {syncEnabled && (
        <>
          <div className="cat-item">
            <span className="cat-item__name">
              {SYNC_STATUS_TEXT[syncStatus] || 'Включена'}
            </span>
            <button className="link-btn-inline" onClick={syncNow} disabled={busy || syncStatus === 'syncing'}>
              Синхронизировать
            </button>
          </div>
          <p className="muted" style={{ marginTop: '0.5rem' }}>
            Последняя синхронизация: {agoLabel(lastSyncAt)}
          </p>
          {needsSignIn && (
            <button className="btn btn--primary btn--block" style={{ marginTop: '0.5rem' }} onClick={handleEnable} disabled={busy}>
              Войти в Google
            </button>
          )}
          {syncError && <p className="form-error">{syncError}</p>}
          {syncNeedsUpdate && <ForceUpdateButton />}
          <div className="settings-actions" style={{ marginTop: '0.75rem' }}>
            <button className="btn btn--block" onClick={disableSync} disabled={busy}>Выключить</button>
            <button className="btn btn--block" onClick={disconnectSync} disabled={busy}>Отвязать таблицу</button>
          </div>
        </>
      )}

      {localError && <p className="form-error">{localError}</p>}
    </section>
  );
}

// Секция «Импорт из таблицы»: выбор .xlsx/.csv → предпросмотр → подтверждение.
function TableImportSection() {
  const { baseCurrency, previewTableImport, importTable } = useApp();
  const fileRef = useRef(null);
  const [plan, setPlan] = useState(null);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (file) => {
    if (!file) return;
    setMessage(null);
    setError(null);
    setPlan(null);
    setBusy(true);
    try {
      const next = await previewTableImport(file);
      if (!next.transactions.length && !next.problems.length) {
        setError(next.duplicates ? 'Все операции из файла уже импортированы.' : 'В файле не нашлось ни одной операции.');
        return;
      }
      setPlan(next);
    } catch (err) {
      setError(`Не удалось прочитать файл. ${err?.message || ''}`.trim());
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const r = await importTable(plan);
      setPlan(null);
      setMessage(`Импортировано: операций ${r.transactions}${r.transfers ? ` (из них переводов ${r.transfers})` : ''}, кошельков ${r.wallets}, категорий ${r.categories}, тегов ${r.tags}`);
    } catch {
      setError('Ошибка импорта. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  const list = (items, fmt) => items.map(fmt).join(', ');
  const shownProblems = plan?.problems.slice(0, 5) || [];
  // Первые операции — чтобы глазами проверить масштаб сумм и разбор дат до записи.
  const sample = plan?.transactions.filter((t) => t.type !== 'transfer' || t.amount < 0).slice(0, 3) || [];
  const describe = (t) => {
    const what = t.type === 'transfer' ? `перевод → ${plan.transactions.find((x) => x.groupId === t.groupId && x.amount > 0)?.wallet || ''}` : t.category || t.type;
    return `${t.date} · ${t.wallet} · ${formatAmount(t.amount, t.currency)} · ${what}`;
  };

  return (
    <section>
      <h2 className="section-title">Импорт из таблицы</h2>
      <p className="muted" style={{ marginBottom: '0.5rem' }}>
        .xlsx или .csv по шаблону, в том числе выгрузка Monefy.
      </p>
      <div className="settings-actions">
        <button className="btn btn--block" onClick={() => fileRef.current?.click()} disabled={busy}>📥 Загрузить файл</button>
        <button className="btn btn--block" onClick={() => downloadTemplateXlsx(baseCurrency)} disabled={busy}>📄 Шаблон .xlsx</button>
      </div>
      <p className="muted" style={{ marginTop: '0.4rem' }}>
        <button className="link-btn-inline" onClick={() => downloadTemplateCsv(baseCurrency)} disabled={busy}>Шаблон .csv</button>
      </p>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain"
        hidden
        onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ''; }}
      />

      {plan && (
        <div className="import-preview">
          <p className="muted">
            Будет добавлено операций: <b>{plan.transactions.length}</b>
            {plan.transfers ? `, из них переводов: ${plan.transfers}` : ''}
            {plan.duplicates ? `. Уже есть (пропустим): ${plan.duplicates}` : ''}
          </p>
          {sample.length > 0 && (
            <ul className="muted import-preview__problems">
              {sample.map((t) => <li key={t.id}>{describe(t)}</li>)}
              {plan.transactions.length > sample.length && <li>…</li>}
            </ul>
          )}
          {plan.newWallets.length > 0 && (
            <p className="muted">Новые кошельки: {list(plan.newWallets, (w) => `${w.name} (${w.currency})`)}</p>
          )}
          {plan.newCategories.length > 0 && (
            <p className="muted">Новые категории: {list(plan.newCategories, (c) => c.name)}</p>
          )}
          {plan.newTags.length > 0 && (
            <p className="muted">Новые теги: {plan.newTags.join(', ')}</p>
          )}
          {plan.problems.length > 0 && (
            <div className="muted">
              Пропущено строк с ошибками: {plan.problems.length}
              <ul className="import-preview__problems">
                {shownProblems.map((p) => <li key={p.line}>строка {p.line}: {p.reason}</li>)}
                {plan.problems.length > shownProblems.length && <li>…</li>}
              </ul>
            </div>
          )}
          <div className="settings-actions" style={{ marginTop: '0.5rem' }}>
            <button className="btn btn--block btn--primary" onClick={handleApply} disabled={busy || !plan.transactions.length}>
              {busy ? 'Импортируем…' : '✅ Импортировать'}
            </button>
            <button className="btn btn--block" onClick={() => setPlan(null)} disabled={busy}>Отмена</button>
          </div>
        </div>
      )}
      {message && <p className="muted" style={{ marginTop: '0.75rem' }}>{message}</p>}
      {error && <p className="muted" style={{ marginTop: '0.75rem' }}>{error}</p>}
    </section>
  );
}

const STYLE_PREVIEW = [['🛒', '#22d3ee'], ['🍔', '#fbbf24'], ['🚕', '#a78bfa'], ['🏠', '#e879f9'], ['💊', '#34d399'], ['🎁', '#f472b6']];

// Стиль иконок категорий: каким набором рисуются эмодзи (см. utils/emojiArt.js).
function IconStyleSection() {
  const { iconStyle, setIconStylePref, busy } = useApp();
  return (
    <section>
      <h2 className="section-title">Стиль иконок</h2>
      <div className="icon-styles">
        {Object.entries(ICON_STYLES).map(([id, st]) => (
          <button
            key={id}
            type="button"
            className={`icon-style${iconStyle === id ? ' icon-style--active' : ''}`}
            onClick={() => setIconStylePref(id)}
            disabled={busy}
            aria-pressed={iconStyle === id}
          >
            <span className="icon-style__label">{st.label}</span>
            <span className="icon-style__preview">
              {STYLE_PREVIEW.map(([e, color]) => <CategoryIcon key={e} icon={e} color={color} iconStyle={id} />)}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

// Ввод суммы в форме расхода/дохода — настройка этого устройства.
function EntryModeSection() {
  const mode = useEntryMode();
  return (
    <section>
      <h2 className="section-title">Ввод суммы</h2>
      <div className="type-switch" role="radiogroup" aria-label="Ввод суммы">
        {Object.entries(ENTRY_MODES).map(([id, label]) => (
          <button
            type="button"
            key={id}
            role="radio"
            aria-checked={mode === id}
            className={`type-switch__btn${mode === id ? ' type-switch__btn--active' : ''}`}
            onClick={() => setEntryMode(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="muted settings-note">
        {mode === 'calc' ? 'Своя клавиатура с + − × ÷ внизу экрана.' : 'Системная клавиатура телефона.'} Только на этом устройстве.
      </p>
    </section>
  );
}

export default function Settings() {
  const {
    transactions, categories, wallets, baseCurrency, navTabs, budgetAlert,
    setBaseCurrencyPref, exportAll, importAll, resetAllData,
  } = useApp();

  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [message, setMessage] = useState(null);
  const [resetMessage, setResetMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleImport = async (file) => {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const text = await file.text();
      const r = await importAll(text);
      setMessage(`Импортировано: кошельков ${r.wallets}, категорий ${r.categories}, тегов ${r.tags}, операций ${r.transactions}${r.deleted ? `, удалено операций ${r.deleted}` : ''}${r.templates ? `, шаблонов ${r.templates}` : ''}${r.budgets ? `, конвертов ${r.budgets}` : ''}`);
    } catch (err) {
      setMessage(err instanceof DataTooNewError
        ? `Файл создан более новой версией приложения (версия данных ${err.found ?? 'новее'}, приложение — до ${err.supported}). Обновите приложение и повторите импорт.`
        : 'Ошибка импорта. Проверьте, что это файл резервной копии FreeMoney (.json).');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    const ok = await confirmDialog({
      title: 'Удалить все данные на этом устройстве?',
      text: 'Операции, кошельки, категории, теги, шаблоны и настройки.\n\n'
      + 'Синхронизация с Google будет отключена, сама таблица не изменится. '
      + 'Отменить это нельзя — сначала сделайте экспорт резервной копии.',
      confirmLabel: 'Удалить всё',
    });
    if (!ok) return;
    setBusy(true);
    setResetMessage(null);
    try {
      await resetAllData();
      setResetMessage('Данные сброшены.');
    } catch {
      setResetMessage('Не удалось сбросить данные. Попробуйте снова.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page__header"><h1>Настройки</h1></header>

      {/* Здесь — разделы, которых нет в нижнем меню: так любой раздел доступен. */}
      <section>
        <h2 className="section-title">Разделы</h2>
        <div className="settings-actions">
          {moreSections(navTabs).map((s) => (
            <button key={s.id} className="btn btn--block" onClick={() => navigate(s.to)}>{s.icon} {s.label}{s.id === 'budgets' && budgetAlert && <span className="nav-dot" role="img" aria-label="новый месяц без бюджета" />}</button>
          ))}
        </div>
        <button className="btn btn--block" style={{ marginTop: '0.5rem' }} onClick={() => navigate('/settings/nav')}>
          🧭 Нижнее меню
        </button>
      </section>

      {/* Порядок: разделы → данные (синхронизация, копия, импорт) → как работает
          приложение → служебное. Сброс — необратимый, поэтому самый последний. */}
      <SyncSection />

      <section>
        <h2 className="section-title">Резервная копия</h2>
        <div className="settings-actions">
          <button className="btn btn--block" onClick={exportAll} disabled={busy}>⬇️ Экспорт</button>
          <button className="btn btn--block" onClick={() => fileRef.current?.click()} disabled={busy}>⬆️ Импорт</button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => { handleImport(e.target.files?.[0]); e.target.value = ''; }}
        />
        {message && <p className="muted" style={{ marginTop: '0.75rem' }}>{message}</p>}
      </section>

      <TableImportSection />

      <section>
        <h2 className="section-title">Базовая валюта</h2>
        <select
          className="field__input field__input--select"
          value={baseCurrency}
          onChange={(e) => setBaseCurrencyPref(e.target.value)}
          disabled={busy}
        >
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
        </select>
      </section>

      <BudgetShift />

      <EntryModeSection />

      <IconStyleSection />

      <section>
        <h2 className="section-title">О приложении</h2>
        <p className="muted">
          Версия: <code>{APP_VERSION}</code> · данные v{DATA_VERSION}
          {IS_DEV_CHANNEL ? ` · канал ${CHANNEL}` : ''}
        </p>
        <ForceUpdateButton />
        <p className="muted hint">
          Иконки: <a href="https://github.com/microsoft/fluentui-emoji" target="_blank" rel="noreferrer">Fluent Emoji</a> © Microsoft (MIT),{' '}
          <a href="https://github.com/joypixels/emojione" target="_blank" rel="noreferrer">EmojiOne</a> © Ranks.com (CC BY 4.0).
        </p>
      </section>

      <section>
        <h2 className="section-title">Данные</h2>
        <p className="muted">
          Кошельков: {wallets.length}, категорий: {categories.length}, операций: {transactions.length}
        </p>
        <button className="btn btn--block btn--danger" style={{ marginTop: '0.75rem' }} onClick={handleReset} disabled={busy}>
          🗑️ Сбросить данные
        </button>
        {resetMessage && <p className="muted" style={{ marginTop: '0.5rem' }}>{resetMessage}</p>}
      </section>
    </div>
  );
}
