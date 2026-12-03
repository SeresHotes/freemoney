import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { forceUpdate } from './UpdatePrompt';

// Экран для ЛОКАЛЬНЫХ данных новее приложения (DataTooNewError при открытии
// хранилища — открыли старую версию на данных более новой): показать нечего,
// пока не обновимся. Таблица новее — не сюда: это ошибка синхронизации. Сразу пробуем
// подтянуть новую версию (forceUpdate — без SW-кэша, из сети). Если после
// перезагрузки данные всё ещё новее — значит, новой версии на этом канале пока
// нет или нет сети: показываем ошибку, без бесконечных перезагрузок (одна
// автопопытка на сессию для данной версии данных).
const attemptKey = (err) => `freemoney:dataTooNew:${err.source}:${err.found ?? 'unknown'}`;

export default function DataTooNewScreen() {
  const { dataTooNew: err } = useApp();
  const [state, setState] = useState('checking'); // checking | updating | failed | offline

  useEffect(() => {
    const key = attemptKey(err);
    if (sessionStorage.getItem(key) || !navigator.onLine) {
      setState('failed');
      return;
    }
    sessionStorage.setItem(key, '1');
    setState('updating');
    forceUpdate().then((ok) => { if (!ok) setState('offline'); });
  }, [err]);

  const retry = async () => {
    setState('updating');
    if (!(await forceUpdate())) setState('offline');
  };

  return (
    <div className="gate">
      <div className="gate__box">
        <h1>Нужно обновить приложение</h1>
        <p className="muted">{err.message}</p>
        {state === 'updating' || state === 'checking' ? (
          <>
            <div className="spinner" />
            <p className="muted">Загружаем новую версию…</p>
          </>
        ) : (
          <>
            <p className="form-error">
              {state === 'offline'
                ? 'Нет сети — обновиться не получилось.'
                : 'Обновить не получилось: новой версии на этом канале пока нет.'}
            </p>
            <button type="button" className="btn btn--block btn--primary" onClick={retry}>
              🔄 Обновить принудительно
            </button>
          </>
        )}
      </div>
    </div>
  );
}
