// Вспомогательные функции форматирования.

const moneyFormatter = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

export function formatMoney(value) {
  return moneyFormatter.format(value || 0);
}

// Дата в формате YYYY-MM-DD (для input[type=date] и хранения).
export function todayIso() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

// Текущее локальное время в формате HH:MM:SS (секунды — чтобы операции, созданные
// в одну минуту, сохраняли порядок при сортировке).
export function nowTime() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// Нормализует время к «HH:MM:SS» (дополняет секундами и нулями, если их нет).
// Пустое значение превращается в «00:00:00».
export function normalizeTime(time) {
  const [h = '', m = '', s = ''] = String(time || '').split(':');
  const p = (n) => n.padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

// Единый формат даты-времени для хранения в таблице: «YYYY-MM-DD HH:MM:SS».
// Колонка datetime всегда содержит и дату, и время — чтобы таблица была
// единообразной и легко читаемой (см. правило в CLAUDE.md).
export function toDatetime(date, time) {
  return date ? `${date} ${normalizeTime(time)}` : '';
}

// Ключ месяца YYYY-MM из ISO-даты.
export function monthKey(isoDate) {
  return (isoDate || '').slice(0, 7);
}

// Диапазон дат месяца по ключу "YYYY-MM": { from: '...-01', to: '...-31' }.
export function monthRange(key) {
  if (!key) return { from: '', to: '' };
  const [year, month] = key.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return { from: `${key}-01`, to: `${key}-${String(lastDay).padStart(2, '0')}` };
}

// Сдвиг ключа месяца на delta месяцев: shiftMonth("2026-01", -1) -> "2025-12".
export function shiftMonth(key, delta) {
  if (!key) return key;
  const [year, month] = key.split('-').map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

// Человекочитаемое название месяца: "2026-08" -> "август 2026".
export function monthLabel(key) {
  if (!key) return '';
  const [year, month] = key.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
}

// Подпись дня для разделителей в списке операций: «Сегодня», «Вчера»,
// иначе «4 октября, суббота». today — ISO-дата «сегодня» (для тестов).
export function dayHeading(iso, today = todayIso()) {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return iso || '';
  if (iso === today) return 'Сегодня';
  const date = new Date(y, m - 1, d);
  const [ty, tm, td] = today.split('-').map(Number);
  const yesterday = new Date(ty, tm - 1, td - 1);
  if (date.getTime() === yesterday.getTime()) return 'Вчера';
  const label = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' });
  // «суббота, 4 октября» -> «4 октября, суббота»
  const [weekday, ...rest] = label.split(', ');
  return rest.length ? `${rest.join(', ')}, ${weekday}` : label;
}

// Дата "2026-08-21" -> "21.08.2026".
export function dateLabel(iso) {
  const [y, m, d] = (iso || '').split('-');
  return d && m && y ? `${d}.${m}.${y}` : iso || '';
}

// Человекочитаемая подпись диапазона дат для заголовков.
// Ровно один календарный месяц -> название месяца; открытые границы -> "с …"/"по …".
export function rangeLabel(from, to) {
  if (!from && !to) return 'всё время';
  if (from && to) {
    const mr = monthRange(monthKey(from));
    if (mr.from === from && mr.to === to) return monthLabel(monthKey(from));
    if (from === to) return dateLabel(from);
    return `${dateLabel(from)} — ${dateLabel(to)}`;
  }
  return from ? `с ${dateLabel(from)}` : `по ${dateLabel(to)}`;
}

// Дата N дней назад в формате YYYY-MM-DD.
export function daysAgoIso(n) {
  const now = new Date();
  now.setDate(now.getDate() - n);
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

// «26 нояб.»
export function shortDay(iso) {
  return new Date(`${iso}T00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

// Короткая подпись дня: "2026-08-21" -> "21.08".
export function dayLabel(iso) {
  const [, m, d] = (iso || '').split('-');
  return d && m ? `${d}.${m}` : iso;
}

// Компактное число для оси графика: 1500 -> «1,5 тыс.», 20000 -> «20 тыс.».
const compactFormatter = new Intl.NumberFormat('ru-RU', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
export function compactNumber(value) {
  return compactFormatter.format(value || 0);
}

export function newId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
}

// Монотонная (по стенным часам) метка изменения записи в мс — для LWW-мерджа
// при синхронизации. Разные устройства сравнивают её, «последняя правка побеждает».
export function nowStamp() {
  return Date.now();
}

// Человекочитаемое «сколько назад» для отметки последней синхронизации.
export function agoLabel(ms) {
  if (!ms) return 'никогда';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'только что';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} мин назад`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ч назад`;
  return `${Math.floor(diff / 86_400_000)} дн назад`;
}
