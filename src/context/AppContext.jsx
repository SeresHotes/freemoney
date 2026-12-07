import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { initAuth, signIn, signOut, ensureToken, isSignedIn, consumeAuthError } from '../auth/googleAuth';
import { AuthError } from '../api/sheets';
import { initSpreadsheet, findExistingSpreadsheets } from '../api/store';
import { syncNow } from '../api/sync';
import { DataTooNewError } from '../api/dataVersion';
import { checkForUpdate } from '../components/UpdatePrompt';
import {
  createLocalBackend, initLocalStore, requestPersistentStorage,
  prepareWalletKeyMigration, hasPreSyncBackup, restorePreSyncBackup,
} from '../api/localBackend';
import { createDeviceBackend, isDeviceStoreReady, initDeviceStore } from '../api/deviceBackend';
import { exportBackup, importBackup } from '../api/backup';
import { readTableFile, parseTableRows, planTableImport, applyTableImport } from '../api/tableImport';
import {
  LS_SPREADSHEET_ID, LS_MODE, LS_SYNC_ENABLED, LS_SYNC_PENDING, LS_LAST_SYNC,
  DEFAULT_BASE_CURRENCY, IS_CLIENT_ID_CONFIGURED,
} from '../config';
import { newId, todayIso, nowTime } from '../utils/format';
import { walletBalance, isDebtWallet } from '../utils/finance';
import { assignMissingColors, pickColor } from '../utils/categoryColors';
import { migrateIcon } from '../utils/legacyIcons';
import { DEFAULT_ICON_STYLE, SERVICE_ICONS, ensureArt, iconStyleOf } from '../utils/emojiArt';
import { normalizeTemplate, placeTemplate, renameInTemplates, sortTemplates } from '../utils/templates';
import {
  budgetEnded, budgetMonthKey, budgetsOf, copyBudgets, normalizeBudget, normalizeShift, renameInBudgets,
} from '../utils/budgets';
import { normalizeNavTabs, serializeNavTabs } from '../utils/navTabs';

const AppContext = createContext(null);

const SYNC_DEBOUNCE_MS = 1500;

// Заменить в списке записи с теми же id (каскад переименования в шаблоны).
const replaceIn = (list, changed) => {
  if (!changed.length) return list;
  const byId = new Map(changed.map((t) => [t.id, t]));
  return list.map((t) => byId.get(t.id) || t);
};

export function AppProvider({ children }) {
  const [status, setStatus] = useState('loading');
  // Режим хранения источника правды: 'local' (IndexedDB) или 'device' (.csv на нативе).
  const [mode, setMode] = useState('local');
  const [categories, setCategories] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [tags, setTags] = useState([]);
  const [templates, setTemplates] = useState([]);
  // Свежий список шаблонов — для «Отменить» удаление (колбэк живёт дольше рендера).
  const templatesRef = useRef(templates);
  templatesRef.current = templates;
  const [budgets, setBudgets] = useState([]); // конверты всех месяцев, по порядку (utils/budgets.js)
  const budgetsRef = useRef(budgets);
  budgetsRef.current = budgets;
  // Плашка «… · Отменить» (UndoToast): { id, text, undo } | null.
  const [undoToast, setUndoToast] = useState(null);
  const [baseCurrency, setBaseCurrency] = useState(DEFAULT_BASE_CURRENCY);
  const [iconStyle, setIconStyle] = useState(DEFAULT_ICON_STYLE);
  const [budgetShift, setBudgetShift] = useState(0); // сдвиг бюджетного месяца, дней
  const [budgetSeen, setBudgetSeen] = useState(''); // месяц, в котором последний раз видели, что бюджет закончился
  // Разделы нижнего меню (см. utils/navTabs.js).
  const [navTabs, setNavTabs] = useState(() => normalizeNavTabs());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // --- Состояние синхронизации с Google ------------------------------------
  const [syncEnabled, setSyncEnabled] = useState(false);
  // 'disabled' | 'idle' | 'syncing' | 'error'
  const [syncStatus, setSyncStatus] = useState('disabled');
  const [lastSyncAt, setLastSyncAt] = useState(Number(localStorage.getItem(LS_LAST_SYNC)) || null);
  const [syncError, setSyncError] = useState(null);
  // Локальные данные новее приложения (DataTooNewError при открытии хранилища):
  // показывать нечего — экран «Нужно обновить приложение». Таблица новее —
  // это лишь ошибка синхронизации (см. doSync), приложение работает дальше.
  const [dataTooNew, setDataTooNew] = useState(null);
  // Синхронизация остановлена, потому что таблица новее приложения.
  const [syncNeedsUpdate, setSyncNeedsUpdate] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  // Вошли в Google, но таблица ещё не выбрана — нужно показать выбор таблицы
  // (в т.ч. после возврата из редиректа входа в backend-режиме).
  const [syncSetup, setSyncSetup] = useState(false);
  // Есть страховочный снимок локальных данных (сделан перед adopt-синком) —
  // значит можно предложить откат, если синхронизация заменила данные.
  const [hasBackup, setHasBackup] = useState(false);

  const backendRef = useRef(null);
  const spreadsheetIdRef = useRef(localStorage.getItem(LS_SPREADSHEET_ID) || null);
  const syncEnabledRef = useRef(false);
  const syncingRef = useRef(false);
  const rerunRef = useRef(false);
  const syncTimer = useRef(null);

  // Индикатор загрузки: показываем, только если операция длится дольше секунды.
  const inflight = useRef(0);
  const busyTimer = useRef(null);
  const track = useCallback(async (fn) => {
    inflight.current += 1;
    if (inflight.current === 1) {
      busyTimer.current = setTimeout(() => setBusy(true), 1000);
    }
    try {
      return await fn();
    } finally {
      inflight.current -= 1;
      if (inflight.current === 0) {
        clearTimeout(busyTimer.current);
        setBusy(false);
      }
    }
  }, []);

  // Загрузка всех данных с нормализацией операций (кошелёк/валюта по умолчанию).
  const loadData = useCallback(async (backend) => {
    const { categories: fetchedCats, transactions: txs, wallets: wls, tags: tgs, settings, templates: tpls, budgets: bdg } =
      await backend.fetchAll();
    // Категориям без цвета (старые данные, импорт, чужое устройство) — раздаём
    // случайные свободные цвета и сохраняем, чтобы цвет больше не менялся.
    // Иконки 'lucide:…' (недолго жили на dev-канале) переводим обратно в эмодзи.
    const patches = new Map(assignMissingColors(fetchedCats).map(({ id, color }) => [id, { id, color }]));
    for (const c of fetchedCats) {
      const icon = migrateIcon(c.icon);
      if (icon !== c.icon) patches.set(c.id, { ...patches.get(c.id), id: c.id, icon });
    }
    let cats = fetchedCats;
    if (patches.size) {
      await backend.patchCategories([...patches.values()]);
      cats = cats.map((c) => (patches.has(c.id) ? { ...c, ...patches.get(c.id) } : c));
    }
    // Рисовки иконок категорий грузим заранее — чтобы экран не мигал пустыми местами.
    const style = iconStyleOf(settings.iconStyle);
    await ensureArt(style, [...cats.map((c) => c.icon), ...SERVICE_ICONS]);
    setIconStyle(style);
    setNavTabs(normalizeNavTabs(settings.navTabs));
    setBudgetShift(normalizeShift(settings.budgetShift));
    setBudgetSeen(settings.budgetSeen || '');
    const base = settings.baseCurrency || DEFAULT_BASE_CURRENCY;
    const defaultWallet = wls.find((w) => !w.archived) || wls[0];
    const walletCurrency = Object.fromEntries(wls.map((w) => [w.name, w.currency]));
    const normalized = txs.map((t) => {
      const wallet = t.wallet || defaultWallet?.name || '';
      // Валюта операции — валюта её кошелька (amount записан в ней; так же
      // считает баланс). Сохранённое t.currency могло отстать после смены валюты
      // кошелька — тогда суммы пересчитывались бы по курсу прежней валюты.
      const currency = walletCurrency[wallet] || t.currency || base;
      return { ...t, wallet, currency };
    });

    setCategories(cats);
    setWallets(wls);
    setTags(tgs);
    setTemplates(tpls || []);
    setBudgets(bdg || []);
    setBaseCurrency(base);
    setTransactions(normalized);
  }, []);

  // --- Синхронизация --------------------------------------------------------
  // Один полный проход. Не блокирует UI: локальные данные уже на экране.
  const doSync = useCallback(async () => {
    const id = spreadsheetIdRef.current;
    if (!syncEnabledRef.current || !id || !IS_CLIENT_ID_CONFIGURED) return;
    if (syncingRef.current) { rerunRef.current = true; return; }
    syncingRef.current = true;
    setSyncStatus('syncing');
    setSyncError(null);
    setSyncNeedsUpdate(false);
    try {
      await ensureToken();
      const res = await syncNow(id);
      if (backendRef.current) await loadData(backendRef.current);
      if (res.adopted) setHasBackup(true); // синк заменил локальные данные — есть откат
      setLastSyncAt(res.at);
      localStorage.setItem(LS_LAST_SYNC, String(res.at));
      setNeedsSignIn(false);
      setSyncStatus('idle');
    } catch (err) {
      if (err instanceof DataTooNewError) {
        // Таблицу обновила более новая версия приложения: из неё ничего не читаем
        // и в неё не пишем, локальные данные работают как обычно. Сразу проверяем,
        // нет ли новой версии — если есть, внизу появится плашка «Обновить».
        setSyncError(
          `Синхронизация остановлена: Google-таблицу обновила более новая версия приложения ` +
          `(версия данных ${err.found}, это приложение — до ${err.supported}). ` +
          'Обновите приложение — плашкой «Доступна новая версия» внизу или кнопкой ниже.',
        );
        setSyncNeedsUpdate(true);
        checkForUpdate();
      } else if (err instanceof AuthError || /session|token|no_session/i.test(err?.message || '')) {
        setNeedsSignIn(true);
        setSyncError('Нужен вход в Google, чтобы синхронизировать.');
      } else {
        setSyncError('Не удалось синхронизировать. Попробуем позже.');
      }
      setSyncStatus('error');
    } finally {
      syncingRef.current = false;
      if (rerunRef.current) {
        rerunRef.current = false;
        doSync();
      }
    }
  }, [loadData]);

  // Отложенная синхронизация после правок (батчим частые изменения).
  const scheduleSync = useCallback(() => {
    if (!syncEnabledRef.current) return;
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => doSync(), SYNC_DEBOUNCE_MS);
  }, [doSync]);

  // Ручная синхронизация «сейчас».
  const syncNowManual = useCallback(() => {
    clearTimeout(syncTimer.current);
    return doSync();
  }, [doSync]);

  const activateLocal = useCallback(async () => {
    // Разовая подготовка миграции кошельков на ключ-имя (до открытия БД v4).
    await prepareWalletKeyMigration();
    // Посев дефолтов идемпотентен (проверка и запись — одна транзакция IndexedDB):
    // повторный/параллельный вызов (StrictMode, вторая вкладка) ничего не задвоит.
    await initLocalStore();
    const backend = createLocalBackend();
    await backend.ensureSchema();
    await loadData(backend);
    backendRef.current = backend;
    setMode('local');
  }, [loadData]);

  const activateDevice = useCallback(async () => {
    if (!(await isDeviceStoreReady())) await initDeviceStore();
    const backend = createDeviceBackend();
    await backend.ensureSchema();
    await loadData(backend);
    backendRef.current = backend;
    setMode('device');
  }, [loadData]);

  // --- Инициализация --------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      requestPersistentStorage();
      const legacyMode = localStorage.getItem(LS_MODE);

      // Нативный режим .csv-файлов сохраняем как есть (без синхронизации).
      if (legacyMode === 'device') {
        try {
          await activateDevice();
          if (!cancelled) { setSyncStatus('disabled'); setStatus('ready'); }
        } catch (err) {
          if (!cancelled) {
            if (err instanceof DataTooNewError) setDataTooNew(err);
            setStatus('ready');
          }
        }
        return;
      }

      // Единый режим: источник правды — локальный стор.
      try {
        await activateLocal();
      } catch (err) {
        console.error('Не удалось открыть локальное хранилище:', err);
        if (!cancelled) {
          if (err instanceof DataTooNewError) setDataTooNew(err);
          else setError('Не удалось открыть локальное хранилище.');
          setStatus('ready');
        }
        return;
      }
      if (cancelled) return;

      // Восстановить состояние синхронизации + миграция бывших google-пользователей.
      let enabled = localStorage.getItem(LS_SYNC_ENABLED) === '1';
      if (!enabled && legacyMode === 'google' && localStorage.getItem(LS_SPREADSHEET_ID)) {
        enabled = true;
        localStorage.setItem(LS_SYNC_ENABLED, '1');
      }
      spreadsheetIdRef.current = localStorage.getItem(LS_SPREADSHEET_ID) || null;

      // Возврат из входа в Google (backend-режим — полный редирект). Если Google
      // отказал — показываем причину, а не молчим.
      const authErr = consumeAuthError();
      if (authErr && !cancelled) {
        setSyncError('Google не выдал доступ. Попробуйте включить синхронизацию ещё раз.');
      }
      // Мы намеренно начинали вход (LS_SYNC_PENDING) и теперь вошли — доводим
      // включение до конца: либо синк на уже привязанной таблице, либо выбор новой.
      const pending = localStorage.getItem(LS_SYNC_PENDING) === '1';
      const resuming = pending && isSignedIn() && IS_CLIENT_ID_CONFIGURED;
      if (pending) {
        // Снимаем намерение в любом исходе: либо доводим сейчас, либо вход не
        // удался (нет сессии) — чтобы флаг не залипал до следующего входа.
        localStorage.removeItem(LS_SYNC_PENDING);
      }
      if (resuming && spreadsheetIdRef.current) {
        enabled = true;
        localStorage.setItem(LS_SYNC_ENABLED, '1');
      }

      // UI показываем сразу — локальные данные уже загружены.
      setStatus('ready');
      hasPreSyncBackup().then((v) => { if (!cancelled) setHasBackup(v); }).catch(() => {});

      if (enabled && spreadsheetIdRef.current && IS_CLIENT_ID_CONFIGURED) {
        syncEnabledRef.current = true;
        setSyncEnabled(true);
        setSyncStatus('syncing');
        initAuth().catch(() => {});
        doSync();
      } else {
        setSyncStatus('disabled');
        // Вошли, но таблицы ещё нет — предложить выбрать/создать её.
        if (resuming && !spreadsheetIdRef.current && !cancelled) setSyncSetup(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activateLocal, activateDevice, doSync]);

  // Досинхронизировать при возврате связи и при возвращении на вкладку.
  useEffect(() => {
    const onOnline = () => scheduleSync();
    const onVisible = () => { if (document.visibilityState === 'visible') scheduleSync(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [scheduleSync]);

  // --- Управление синхронизацией из настроек --------------------------------
  const listSyncSheets = useCallback(() => findExistingSpreadsheets(), []);

  const finalizeSync = useCallback(
    async (id) => {
      spreadsheetIdRef.current = id;
      localStorage.setItem(LS_SPREADSHEET_ID, id);
      localStorage.setItem(LS_SYNC_ENABLED, '1');
      localStorage.removeItem(LS_SYNC_PENDING);
      syncEnabledRef.current = true;
      setSyncEnabled(true);
      setSyncSetup(false);
      await syncNowManual();
    },
    [syncNowManual],
  );

  // Шаг 1: вход в Google. Если таблица уже привязана — сразу включает синк и
  // возвращает false. Иначе возвращает true — нужно выбрать/создать таблицу.
  const beginSync = useCallback(async () => {
    setError(null);
    setSyncError(null);

    // Довести включение до конца при действующем токене: таблица привязана —
    // включаем синк (false = выбор таблицы не нужен), иначе просим выбрать (true).
    const finishWithToken = async () => {
      await ensureToken();
      if (spreadsheetIdRef.current) {
        await finalizeSync(spreadsheetIdRef.current);
        return false;
      }
      return true;
    };

    // Уже вошли в Google — пробуем без редиректа: после «Выключить» повторное
    // включение становится одним кликом (сессия сохранена). Если сессия
    // недействительна (refresh-токен протух/отозван) — падаем в полноценный вход.
    if (isSignedIn()) {
      try {
        await initAuth();
        return await finishWithToken();
      } catch {
        /* сессия недействительна — ниже полноценный вход */
      }
    }

    // Полноценный вход. Флаг LS_SYNC_PENDING выставляем ДО входа: в backend-режиме
    // signIn уводит в редирект и не возвращается, поэтому продолжение подхватит
    // маунт-эффект после возврата. В GIS-режиме signIn резолвится здесь же.
    localStorage.setItem(LS_SYNC_PENDING, '1');
    await initAuth();
    await signIn();
    localStorage.removeItem(LS_SYNC_PENDING);
    return finishWithToken();
  }, [finalizeSync]);

  const createSyncSheet = useCallback(
    async (title) => {
      const id = await initSpreadsheet(title);
      await finalizeSync(id);
    },
    [finalizeSync],
  );

  const connectSyncSheet = useCallback((id) => finalizeSync(id), [finalizeSync]);

  // Выключить синхронизацию (данные и вход сохраняются — можно включить снова).
  const disableSync = useCallback(() => {
    clearTimeout(syncTimer.current);
    localStorage.removeItem(LS_SYNC_ENABLED);
    localStorage.removeItem(LS_SYNC_PENDING);
    localStorage.removeItem(LS_MODE); // снимаем legacy 'google', чтобы не включалось заново
    syncEnabledRef.current = false;
    setSyncEnabled(false);
    setSyncStatus('disabled');
    setSyncError(null);
    setNeedsSignIn(false);
    setSyncSetup(false);
  }, []);

  // Полностью отключить и выйти из Google (забыть таблицу).
  const disconnectSync = useCallback(() => {
    signOut();
    localStorage.removeItem(LS_SPREADSHEET_ID);
    spreadsheetIdRef.current = null;
    disableSync();
  }, [disableSync]);

  const refresh = useCallback(
    () => track(async () => {
      if (backendRef.current) await loadData(backendRef.current);
      scheduleSync();
    }),
    [loadData, track, scheduleSync],
  );

  // Показать плашку «text · Отменить» (~5 с, см. UndoToast); undo — что сделать по «Отменить».
  const showUndo = useCallback((text, undo) => setUndoToast({ id: newId(), text, undo }), []);
  const dismissUndo = useCallback((id) => setUndoToast((cur) => (!id || cur?.id === id ? null : cur)), []);

  // Обёртка мутаций: индикатор загрузки + планирование фоновой синхронизации.
  const mutate = useCallback(
    (fn) =>
      track(async () => {
        const res = await fn();
        scheduleSync();
        return res;
      }),
    [track, scheduleSync],
  );

  // --- Операции -------------------------------------------------------------
  // Теги создаются и удаляются только на странице «Теги»; операции лишь
  // проставляют уже существующие теги, новые здесь не заводятся.
  const addTransaction = useCallback(
    (tx) =>
      mutate(async () => {
        await backendRef.current.addTransaction(tx);
        setTransactions((prev) => [...prev, tx]);
      }),
    [mutate],
  );

  const addTransfer = useCallback(
    ({ fromWallet, toWallet, amountOut, amountIn, date, note, time }) =>
      mutate(async () => {
        const from = wallets.find((w) => w.name === fromWallet);
        const to = wallets.find((w) => w.name === toWallet);
        const groupId = newId();
        const legTime = time || nowTime();
        // Знаковый amount: нога-источник < 0, нога-получатель > 0. Тип обеих — transfer.
        const out = {
          id: newId(), date, type: 'transfer', amount: -Math.abs(amountOut), category: '',
          note: note || '', tags: [], wallet: fromWallet, currency: from?.currency || '',
          origAmount: null, origCurrency: '', groupId, time: legTime,
        };
        const inc = {
          id: newId(), date, type: 'transfer', amount: Math.abs(amountIn), category: '',
          note: note || '', tags: [], wallet: toWallet, currency: to?.currency || '',
          origAmount: null, origCurrency: '', groupId, time: legTime,
        };
        await backendRef.current.addTransactions([out, inc]);
        setTransactions((prev) => [...prev, out, inc]);
      }),
    [mutate, wallets],
  );

  // Долг = движение денег между рабочим и долговым кошельком (пара transfer-ног).
  const recordDebt = useCallback(
    ({ counterparty, newCounterpartyName, cashDirection, workWallet, amountWork, amountDebt, date, note, time }) =>
      mutate(async () => {
        const work = wallets.find((w) => w.name === workWallet);
        let debtName = counterparty;
        let debtWallet = wallets.find((w) => w.name === debtName);
        if (!debtName && newCounterpartyName) {
          await backendRef.current.addWallet({
            name: newCounterpartyName,
            currency: work?.currency || DEFAULT_BASE_CURRENCY,
            kind: 'debt',
          });
          const fresh = await backendRef.current.fetchWallets();
          setWallets(fresh);
          debtWallet = fresh.find((w) => w.kind === 'debt' && w.name === newCounterpartyName);
          debtName = debtWallet?.name;
        }
        if (!debtName || !workWallet) throw new Error('Нужны контрагент и кошелёк');

        const workCurrency = work?.currency || '';
        const debtCurrency = debtWallet?.currency || workCurrency;
        const amtWork = Number(amountWork);
        // Сумма в валюте долга = сумме в валюте кошелька только при одной валюте;
        // при разных без явной суммы не пишем (раньше молча выходило 1:1).
        const amtDebt = Number(amountDebt) || (debtCurrency === workCurrency ? amtWork : 0);
        if (!amtDebt) throw new Error('Нужна сумма в валюте долга');
        const groupId = newId();
        const legTime = time || nowTime();
        // sign: −1 — деньги уходят со счёта, +1 — приходят. Тип обеих ног — transfer.
        const leg = (sign, wallet, currency, amount) => ({
          id: newId(), date, type: 'transfer', amount: sign * Math.abs(amount), category: '', note: note || '',
          tags: [], wallet, currency, origAmount: null, origCurrency: '', groupId, time: legTime,
        });
        const legs = cashDirection === 'out'
          ? [leg(-1, workWallet, workCurrency, amtWork),
             leg(+1, debtName, debtCurrency, amtDebt)]
          : [leg(-1, debtName, debtCurrency, amtDebt),
             leg(+1, workWallet, workCurrency, amtWork)];
        await backendRef.current.addTransactions(legs);
        setTransactions((prev) => [...prev, ...legs]);
      }),
    [mutate, wallets],
  );

  // Правка перевода/долга: переписываем обе ноги пары одним действием.
  const updateTransfer = useCallback(
    ({ groupId, outWallet, inWallet, amountOut, amountIn, date, note, time }) =>
      mutate(async () => {
        const legs = transactions.filter((t) => t.groupId === groupId);
        // Ноги различаем по знаку amount: источник < 0, получатель > 0.
        const outLeg = legs.find((t) => t.amount < 0);
        const inLeg = legs.find((t) => t.amount > 0);
        if (!outLeg || !inLeg) throw new Error('Перевод не найден');
        const outW = wallets.find((w) => w.name === outWallet);
        const inW = wallets.find((w) => w.name === inWallet);
        const legTime = time || outLeg.time;
        const newOut = {
          ...outLeg, wallet: outWallet, currency: outW?.currency || outLeg.currency,
          amount: -Math.abs(Number(amountOut)), date, note: note || '', time: legTime,
        };
        const newIn = {
          ...inLeg, wallet: inWallet, currency: inW?.currency || inLeg.currency,
          amount: Math.abs(Number(amountIn)), date, note: note || '', time: legTime,
        };
        await backendRef.current.updateTransaction(newOut);
        await backendRef.current.updateTransaction(newIn);
        setTransactions((prev) =>
          prev.map((t) => (t.id === newOut.id ? newOut : t.id === newIn.id ? newIn : t)),
        );
      }),
    [mutate, transactions, wallets],
  );

  // Начислить/списать проценты — тип interest, знак amount задаёт направление.
  const accrueInterest = useCallback(
    ({ wallet, base, rate, date, time, direction = 'add', note = '' }) =>
      mutate(async () => {
        const r = Number(rate) || 0;
        const magnitude = Math.abs((Number(base) * r) / 100);
        if (magnitude < 0.005) return null;
        const subtract = direction === 'subtract';
        const amount = subtract ? -magnitude : magnitude;
        const tx = {
          id: newId(), date: date || todayIso(), time: time || nowTime(),
          type: 'interest',
          amount, category: '', note: note || '', tags: [],
          wallet: wallet.name, currency: wallet.currency,
          origAmount: null, origCurrency: '', groupId: '', rate: r,
        };
        await backendRef.current.addTransaction(tx);
        setTransactions((prev) => [...prev, tx]);
        return { amount: magnitude, direction: subtract ? 'subtract' : 'add' };
      }),
    [mutate],
  );

  const updateTransaction = useCallback(
    (tx) =>
      mutate(async () => {
        await backendRef.current.updateTransaction(tx);
        setTransactions((prev) => prev.map((t) => (t.id === tx.id ? tx : t)));
      }),
    [mutate],
  );

  // Удаление операции; для перевода удаляются обе связанные ноги.
  const deleteTransaction = useCallback(
    (id) =>
      mutate(async () => {
        const tx = transactions.find((t) => t.id === id);
        const ids = tx?.groupId
          ? transactions.filter((t) => t.groupId === tx.groupId).map((t) => t.id)
          : [id];
        for (const legId of ids) await backendRef.current.deleteTransaction(legId);
        setTransactions((prev) => prev.filter((t) => !ids.includes(t.id)));
      }),
    [mutate, transactions],
  );

  // Вернуть удалённые операции (все ноги группы) — «Отменить» после удаления.
  // addTransactions пишет записи заново с deleted:false и свежей меткой, так что
  // tombstone перекрывается и при синхронизации.
  const restoreTransactions = useCallback(
    (txs) =>
      mutate(async () => {
        await backendRef.current.addTransactions(txs);
        const ids = new Set(txs.map((t) => t.id));
        setTransactions((prev) => [...prev.filter((t) => !ids.has(t.id)), ...txs]);
      }),
    [mutate],
  );

  // Удаление из списка (свайп; подтверждение спрашивает сам список) — с плашкой
  // «… удалена · Отменить». Перевод/долг удаляется вместе со второй ногой.
  const deleteTransactionWithUndo = useCallback(
    async (id) => {
      const tx = transactions.find((t) => t.id === id);
      if (!tx) return;
      const legs = tx.groupId ? transactions.filter((t) => t.groupId === tx.groupId) : [tx];
      await deleteTransaction(id);
      let text = 'Операция удалена';
      if (legs.length > 1) {
        const debt = legs.some((t) => isDebtWallet(wallets.find((w) => w.name === t.wallet)));
        text = debt ? 'Долг удалён' : 'Перевод удалён';
      }
      showUndo(text, () => restoreTransactions(legs));
    },
    [transactions, wallets, deleteTransaction, showUndo, restoreTransactions],
  );

  // --- Категории ------------------------------------------------------------
  const addCategory = useCallback(
    (cat) =>
      mutate(async () => {
        const color = cat.color || pickColor(categories.map((c) => c.color));
        await backendRef.current.addCategory({ ...cat, color });
        setCategories(await backendRef.current.fetchCategories());
      }),
    [mutate, categories],
  );

  const setCategoryArchived = useCallback(
    (id, archived) =>
      mutate(async () => {
        await backendRef.current.setCategoryArchived(id, archived);
        setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, archived } : c)));
      }),
    [mutate],
  );

  const updateCategory = useCallback(
    (id, patch) =>
      mutate(async () => {
        const current = categories.find((c) => c.id === id);
        const oldName = current?.name;
        await backendRef.current.updateCategory(id, patch);
        if (patch.name && oldName && patch.name !== oldName) {
          await backendRef.current.renameCategory(oldName, patch.name);
          setTransactions((prev) =>
            prev.map((t) => (t.category === oldName ? { ...t, category: patch.name } : t)),
          );
          setTemplates((prev) => replaceIn(prev, renameInTemplates(prev, 'category', oldName, patch.name)));
          setBudgets((prev) => replaceIn(prev, renameInBudgets(prev, 'categories', oldName, patch.name)));
        }
        setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      }),
    [mutate, categories],
  );

  // --- Кошельки -------------------------------------------------------------
  const reloadWallets = async () => setWallets(await backendRef.current.fetchWallets());

  const addWallet = useCallback(
    (w) => mutate(async () => { await backendRef.current.addWallet(w); await reloadWallets(); }),
    [mutate],
  );
  // Кошелёк идентифицируется по имени. Смена имени = переименование с каскадом
  // в операции (t.wallet) и tombstone старого имени; остальные поля правятся
  // по имени-ключу.
  const updateWallet = useCallback(
    (wallet, patch) => mutate(async () => {
      const oldName = wallet.name;
      const newName = patch.name?.trim() || oldName;
      if (newName !== oldName) {
        await backendRef.current.renameWallet(oldName, newName);
        setTransactions((prev) =>
          prev.map((t) => (t.wallet === oldName ? { ...t, wallet: newName } : t)),
        );
        setTemplates((prev) => replaceIn(prev, renameInTemplates(prev, 'wallet', oldName, newName)));
      }
      await backendRef.current.updateWallet(newName, {
        currency: patch.currency, kind: patch.kind,
      });
      // Сменили валюту — операции кошелька теперь в ней же (как и его баланс);
      // иначе до перезапуска кольцо и статистика считали бы их в старой валюте.
      if (patch.currency && patch.currency !== wallet.currency) {
        setTransactions((prev) =>
          prev.map((t) => (t.wallet === newName ? { ...t, currency: patch.currency } : t)),
        );
      }
      await reloadWallets();
    }),
    [mutate],
  );
  const setWalletArchived = useCallback(
    (wallet, archived) => mutate(async () => { await backendRef.current.setWalletArchived(wallet.name, archived); await reloadWallets(); }),
    [mutate],
  );

  // Задать реальный баланс кошелька — создаёт операцию-корректировку на разницу.
  // Корректировка: довести баланс до actual. date/time — момент корректировки
  // (по умолчанию — сейчас), base — баланс на этот момент (по умолчанию — текущий).
  const setWalletBalance = useCallback(
    (wallet, actual, { date, time, base } = {}) =>
      mutate(async () => {
        const current = base ?? walletBalance(transactions, wallet.name);
        const diff = actual - current;
        if (Math.abs(diff) < 0.005) return; // уже совпадает
        const tx = {
          id: newId(),
          date: date || todayIso(),
          time: time || nowTime(),
          type: 'adjust',
          amount: diff,
          category: '',
          note: 'Корректировка баланса',
          tags: [],
          wallet: wallet.name,
          currency: wallet.currency,
          origAmount: null,
          origCurrency: '',
          groupId: '',
        };
        await backendRef.current.addTransaction(tx);
        setTransactions((prev) => [...prev, tx]);
      }),
    [mutate, transactions],
  );

  // --- Теги -----------------------------------------------------------------
  const addTag = useCallback(
    (name) => mutate(async () => { await backendRef.current.addTag(name); setTags(await backendRef.current.fetchTags()); }),
    [mutate],
  );
  // Архивирование тега (archived): убираем из подсказок, но храним и
  // можем вернуть. Историю операций не трогаем.
  const setTagArchived = useCallback(
    (name, archived) => mutate(async () => {
      await backendRef.current.setTagArchived(name, archived);
      setTags((prev) => prev.map((t) => (t.name === name ? { ...t, archived } : t)));
    }),
    [mutate],
  );
  // Переименование тега применяется и к списку, и ко всем операциям.
  const renameTag = useCallback(
    (oldName, newName) => mutate(async () => {
      await backendRef.current.renameTag(oldName, newName);
      setTags((prev) => prev.map((t) => (t.name === oldName ? { ...t, name: newName } : t)));
      setTransactions((prev) =>
        prev.map((t) => (
          (t.tags || []).includes(oldName)
            ? { ...t, tags: [...new Set(t.tags.map((x) => (x === oldName ? newName : x)))] }
            : t
        )),
      );
      setTemplates((prev) => replaceIn(prev, renameInTemplates(prev, 'tags', oldName, newName)));
      setBudgets((prev) => replaceIn(prev, renameInBudgets(prev, 'tags', oldName, newName)));
    }),
    [mutate],
  );

  // --- Шаблоны операций -----------------------------------------------------
  // Создать (без id) или перезаписать шаблон. Новый встаёт в конец списка.
  const saveTemplate = useCallback(
    (tpl) =>
      mutate(async () => {
        const isNew = !tpl.id;
        const order = isNew
          ? templates.reduce((m, t) => Math.max(m, (t.order ?? 0) + 1), 0)
          : tpl.order ?? templates.find((t) => t.id === tpl.id)?.order ?? 0;
        const rec = normalizeTemplate({ ...tpl, id: tpl.id || newId(), order });
        await backendRef.current.saveTemplate(rec);
        setTemplates((prev) => sortTemplates(isNew ? [...prev, rec] : prev.map((t) => (t.id === rec.id ? rec : t))));
        return rec;
      }),
    [mutate, templates],
  );


  // Вернуть удалённый шаблон на прежнее место в списке (index) — «Отменить».
  const restoreTemplate = useCallback(
    (rec, index) =>
      mutate(async () => {
        const alive = { ...rec, deleted: false };
        const { list, changed } = placeTemplate(
          [...templatesRef.current.filter((t) => t.id !== rec.id), alive], rec.id, index,
        );
        const restored = list.find((t) => t.id === rec.id);
        for (const t of changed) if (t !== restored) await backendRef.current.saveTemplate(t);
        await backendRef.current.saveTemplate(restored);
        setTemplates(list);
      }),
    [mutate],
  );

  // Удаление шаблона (из редактора и из меню чипа на главной) — с плашкой
  // «Шаблон удалён · Отменить».
  const deleteTemplate = useCallback(
    (id) =>
      mutate(async () => {
        const list = sortTemplates(templatesRef.current);
        const index = list.findIndex((t) => t.id === id);
        const rec = list[index];
        await backendRef.current.deleteTemplate(id);
        setTemplates((prev) => prev.filter((t) => t.id !== id));
        if (rec) showUndo('Шаблон удалён', () => restoreTemplate(rec, index));
      }),
    [mutate, showUndo, restoreTemplate],
  );

  // Поставить шаблон на место index (перетаскивание в списке): порядок на
  // главной и в форме. Порядок перенумеровываем подряд, сохраняем только изменившиеся.
  const placeTemplateAt = useCallback(
    (id, index) =>
      mutate(async () => {
        const { list, changed } = placeTemplate(templatesRef.current, id, index);
        if (!changed.length) return;
        // Сразу показываем новый порядок, сохраняем следом.
        setTemplates(list);
        for (const t of changed) await backendRef.current.saveTemplate(t);
      }),
    [mutate],
  );

  // --- Бюджет: конверты по месяцам ------------------------------------------
  // Порядок и «Отменить» — как у шаблонов (sortTemplates/placeTemplate смотрят
  // только на order, name и deleted), но внутри своего месяца.
  const upsertBudgets = (recs) => {
    const ids = new Set(recs.map((b) => b.id));
    setBudgets((prev) => sortTemplates([...prev.filter((b) => !ids.has(b.id)), ...recs]));
  };

  // Новый конверт (без id) встаёт в конец своего месяца.
  const saveBudget = useCallback(
    (budget) =>
      mutate(async () => {
        const list = budgetsOf(budgetsRef.current, budget.month);
        const order = budget.id ? budget.order : list.reduce((m, b) => Math.max(m, (b.order ?? 0) + 1), 0);
        const rec = normalizeBudget({ ...budget, id: budget.id || newId(), order });
        await backendRef.current.saveBudget(rec);
        upsertBudgets([rec]);
        return rec;
      }),
    [mutate],
  );

  const placeBudgetAt = useCallback(
    (id, index) =>
      mutate(async () => {
        const month = budgetsRef.current.find((b) => b.id === id)?.month;
        const { changed } = placeTemplate(budgetsOf(budgetsRef.current, month), id, index);
        if (!changed.length) return;
        upsertBudgets(changed);
        for (const b of changed) await backendRef.current.saveBudget(b);
      }),
    [mutate],
  );

  const restoreBudget = useCallback(
    (rec, index) =>
      mutate(async () => {
        const { list, changed } = placeTemplate(
          [...budgetsOf(budgetsRef.current, rec.month).filter((b) => b.id !== rec.id), { ...rec, deleted: false }],
          rec.id, index,
        );
        const restored = list.find((b) => b.id === rec.id);
        for (const b of changed) if (b !== restored) await backendRef.current.saveBudget(b);
        await backendRef.current.saveBudget(restored);
        upsertBudgets(list);
      }),
    [mutate],
  );

  // Операции с этим конвертом, выбранным руками, не трогаем: без него они считаются
  // автоматически, а «Отменить» вернёт всё как было.
  const deleteBudget = useCallback(
    (id) =>
      mutate(async () => {
        const rec = budgetsRef.current.find((b) => b.id === id);
        if (!rec) return;
        const index = budgetsOf(budgetsRef.current, rec.month).indexOf(rec);
        await backendRef.current.deleteBudget(id);
        setBudgets((prev) => prev.filter((b) => b.id !== id));
        showUndo(`Конверт «${rec.name}» удалён`, () => restoreBudget(rec, index));
      }),
    [mutate, showUndo, restoreBudget],
  );

  // Скопировать конверты месяца from в ПУСТОЙ месяц to.
  const copyBudgetMonth = useCallback(
    (from, to) =>
      mutate(async () => {
        if (budgetsOf(budgetsRef.current, to).length) return;
        const copies = copyBudgets(budgetsRef.current, from, to).map(normalizeBudget);
        upsertBudgets(copies);
        for (const b of copies) await backendRef.current.saveBudget(b);
        showUndo('Бюджет скопирован', () => mutate(async () => {
          const ids = new Set(copies.map((b) => b.id));
          setBudgets((prev) => prev.filter((b) => !ids.has(b.id)));
          for (const id of ids) await backendRef.current.deleteBudget(id);
        }));
      }),
    [mutate, showUndo],
  );

  // Значок «прошлый бюджет закончился, новый месяц без бюджета» (меню, «Ещё»).
  // Гаснет, как только зашли в раздел; синхронизируется.
  const budgetAlert = budgetEnded(budgets, budgetMonthKey(todayIso(), budgetShift), budgetSeen);
  const dismissBudgetAlert = useCallback(
    () =>
      mutate(async () => {
        const month = budgetMonthKey(todayIso(), budgetShift);
        setBudgetSeen(month);
        await backendRef.current.setSetting('budgetSeen', month);
      }),
    [mutate, budgetShift],
  );

  // --- Настройки ------------------------------------------------------------
  const setBaseCurrencyPref = useCallback(
    (currency) =>
      mutate(async () => {
        await backendRef.current.setSetting('baseCurrency', currency);
        setBaseCurrency(currency);
      }),
    [mutate],
  );

  // Стиль иконок категорий (см. utils/emojiArt.js). Рисовки нового стиля
  // грузим до переключения — иначе иконки на миг пропадут.
  const setIconStylePref = useCallback(
    (style) =>
      mutate(async () => {
        await ensureArt(style, [...categories.map((c) => c.icon), ...SERVICE_ICONS]);
        await backendRef.current.setSetting('iconStyle', style);
        setIconStyle(style);
      }),
    [mutate, categories],
  );

  const setBudgetShiftPref = useCallback(
    (days) =>
      mutate(async () => {
        const next = normalizeShift(days);
        await backendRef.current.setSetting('budgetShift', String(next));
        setBudgetShift(next);
      }),
    [mutate],
  );

  // Разделы нижнего меню: порядок и выбор (синхронизируется, как iconStyle).
  const setNavTabsPref = useCallback(
    (ids) =>
      mutate(async () => {
        const next = normalizeNavTabs(ids);
        await backendRef.current.setSetting('navTabs', serializeNavTabs(next));
        setNavTabs(next);
      }),
    [mutate],
  );

  // --- Резервная копия (единый JSON) ----------------------------------------
  const exportAll = useCallback(
    () => exportBackup({ baseCurrency, wallets, categories, tags, transactions, templates, budgets, budgetShift }),
    [baseCurrency, wallets, categories, tags, transactions, templates, budgets, budgetShift],
  );

  const importAll = useCallback(
    (text) =>
      track(async () => {
        const result = await importBackup(text, backendRef.current, { wallets, categories, tags, transactions });
        await loadData(backendRef.current);
        scheduleSync();
        return result;
      }),
    [wallets, categories, tags, transactions, track, loadData, scheduleSync],
  );

  // --- Импорт из таблицы (.xlsx / .csv) --------------------------------------
  // Два шага: предпросмотр (чтение и разбор, ничего не пишет) и применение плана.
  const previewTableImport = useCallback(
    async (file) => {
      const rows = await readTableFile(file);
      const { records, problems } = parseTableRows(rows);
      const plan = planTableImport(records, { wallets, categories, tags, transactions }, baseCurrency);
      return { ...plan, problems: [...problems, ...plan.problems].sort((a, b) => a.line - b.line) };
    },
    [wallets, categories, tags, transactions, baseCurrency],
  );

  const importTable = useCallback(
    (plan) =>
      track(async () => {
        const result = await applyTableImport(plan, backendRef.current);
        await loadData(backendRef.current);
        scheduleSync();
        return result;
      }),
    [track, loadData, scheduleSync],
  );

  // Сбросить все данные на устройстве и начать с чистого листа. Синхронизация
  // отключается и таблица забывается: иначе первый же синк вернул бы всё обратно
  // (adopt). Сама Google-таблица не трогается.
  const resetAllData = useCallback(
    () => track(async () => {
      disconnectSync();
      localStorage.removeItem(LS_LAST_SYNC);
      setLastSyncAt(null);
      setHasBackup(false);
      await backendRef.current.resetAll();
      await backendRef.current.ensureSchema();
      await loadData(backendRef.current);
    }),
    [track, disconnectSync, loadData],
  );

  const clearSyncSetup = useCallback(() => setSyncSetup(false), []);

  // Откатить локальные данные к снимку, сделанному перед adopt-синком. После
  // восстановления отправляем данные в таблицу (scheduleSync), чтобы реплика
  // тоже пришла в согласованное состояние.
  const restoreLocalBackup = useCallback(
    () => track(async () => {
      const ok = await restorePreSyncBackup();
      if (ok && backendRef.current) {
        await loadData(backendRef.current);
        setHasBackup(false);
        scheduleSync();
      }
      return ok;
    }),
    [track, loadData, scheduleSync],
  );

  const value = {
    dataTooNew,
    syncNeedsUpdate,
    status,
    mode,
    categories,
    transactions,
    wallets,
    tags,
    templates,
    budgets,
    budgetShift,
    setBudgetShiftPref,
    baseCurrency,
    iconStyle,
    setIconStylePref,
    navTabs,
    setNavTabsPref,
    error,
    busy,
    // синхронизация
    syncEnabled,
    syncStatus,
    lastSyncAt,
    syncError,
    needsSignIn,
    syncSetup,
    clearSyncSetup,
    hasBackup,
    restoreLocalBackup,
    isClientConfigured: IS_CLIENT_ID_CONFIGURED,
    beginSync,
    listSyncSheets,
    createSyncSheet,
    connectSyncSheet,
    disableSync,
    disconnectSync,
    syncNow: syncNowManual,
    refresh,
    // операции
    addTransaction,
    addTransfer,
    updateTransfer,
    recordDebt,
    accrueInterest,
    updateTransaction,
    deleteTransaction,
    deleteTransactionWithUndo,
    addCategory,
    setCategoryArchived,
    updateCategory,
    addWallet,
    updateWallet,
    setWalletArchived,
    setWalletBalance,
    addTag,
    setTagArchived,
    renameTag,
    saveTemplate,
    deleteTemplate,
    placeTemplateAt,
    saveBudget,
    deleteBudget,
    placeBudgetAt,
    copyBudgetMonth,
    budgetAlert,
    dismissBudgetAlert,
    undoToast,
    showUndo,
    dismissUndo,
    setBaseCurrencyPref,
    exportAll,
    importAll,
    previewTableImport,
    importTable,
    resetAllData,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp должен использоваться внутри AppProvider');
  return ctx;
}
