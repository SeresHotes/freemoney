// Настраиваемое нижнее меню. Центральная кнопка (главная) и «Ещё» (настройки)
// фиксированы; остальные слоты пользователь выбирает из разделов ниже и
// упорядочивает. Выбор хранится настройкой `navTabs` (синхронизируется, как
// остальные пользовательские настройки) — строкой id через запятую.
//
// Разделы, которых нет внизу, показываются ссылками в «Ещё» — так ни один
// раздел не становится недоступным.

export const NAV_SECTIONS = [
  { id: 'transactions', to: '/transactions', label: 'Операции', icon: '📋' },
  { id: 'wallets', to: '/wallets', label: 'Кошельки', icon: '👛' },
  { id: 'templates', to: '/templates', label: 'Шаблоны', icon: '⚡' },
  { id: 'stats', to: '/stats', label: 'Статистика', icon: '📊' },
  { id: 'categories', to: '/categories', label: 'Категории', icon: '🏷️' },
  { id: 'tags', to: '/tags', label: 'Теги', icon: '🔖' },
];

// Сколько слотов помещается: 3 + «Ещё» вокруг центральной кнопки (2 | ● | 2).
// Четыре слота на 360px не влезают без обрезки подписей («Статистика») и
// сдвигают центральную кнопку с середины.
export const NAV_MAX_SLOTS = 3;

export const DEFAULT_NAV_TABS = ['transactions', 'wallets', 'templates'];

const BY_ID = Object.fromEntries(NAV_SECTIONS.map((s) => [s.id, s]));

// Привести сохранённое значение (строка «a,b,c», массив или мусор) к списку
// id: незнакомые (от более новой версии) и повторы выкидываются, лишнее
// обрезается до лимита. Пустой/битый список → дефолт.
export function normalizeNavTabs(value) {
  let raw = value;
  if (typeof raw === 'string') raw = raw.split(',');
  if (!Array.isArray(raw)) return [...DEFAULT_NAV_TABS];
  const ids = [];
  for (const v of raw) {
    const id = typeof v === 'string' ? v.trim() : '';
    if (BY_ID[id] && !ids.includes(id)) ids.push(id);
  }
  return ids.length ? ids.slice(0, NAV_MAX_SLOTS) : [...DEFAULT_NAV_TABS];
}

// Значение для хранения в настройках.
export const serializeNavTabs = (ids) => normalizeNavTabs(ids).join(',');

// Разделы нижнего меню (по порядку).
export const navItems = (ids) => normalizeNavTabs(ids).map((id) => BY_ID[id]);

// Разделы для «Ещё» — все, кого нет внизу, в каноническом порядке.
export function moreSections(ids) {
  const shown = new Set(normalizeNavTabs(ids));
  return NAV_SECTIONS.filter((s) => !shown.has(s.id));
}

// Включить/выключить раздел. Включённый дописывается в конец; сверх лимита
// и выключение последнего — без изменений (хоть один слот должен остаться).
export function toggleNavTab(ids, id) {
  const cur = normalizeNavTabs(ids);
  if (cur.includes(id)) return cur.length > 1 ? cur.filter((x) => x !== id) : cur;
  if (!BY_ID[id] || cur.length >= NAV_MAX_SLOTS) return cur;
  return [...cur, id];
}

// Сдвинуть раздел на dir (−1 — левее, +1 — правее).
export function moveNavTab(ids, id, dir) {
  const cur = normalizeNavTabs(ids);
  const i = cur.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= cur.length) return cur;
  const next = [...cur];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// Раскладка вокруг центральной кнопки: слоты + «Ещё» поровну по сторонам,
// при нечётном числе лишний — слева (как было: 2 | ● | 1 + «Ещё»).
export function splitAroundCenter(items) {
  const left = Math.ceil(items.length / 2);
  return [items.slice(0, left), items.slice(left)];
}
