import { useSyncExternalStore } from 'react';

// Как вводить сумму в форме расхода/дохода — настройка этого устройства (на
// телефоне удобнее калькулятор, на компьютере — обычная клавиатура), поэтому
// localStorage, а не синхронизируемые настройки.
//   form — обычное поле суммы (системная клавиатура);
//   calc — своя клавиатура-калькулятор внизу экрана.
export const ENTRY_MODES = { form: 'Обычный', calc: 'Калькулятор' };
const LS_KEY = 'freemoney:entryMode';
const listeners = new Set();

function read() {
  try {
    const v = localStorage.getItem(LS_KEY);
    return Object.hasOwn(ENTRY_MODES, v) ? v : 'form';
  } catch {
    return 'form';
  }
}

export function setEntryMode(mode) {
  try { localStorage.setItem(LS_KEY, mode); } catch { /* приватный режим — только на сессию */ }
  listeners.forEach((fn) => fn());
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useEntryMode() {
  return useSyncExternalStore(subscribe, read);
}
