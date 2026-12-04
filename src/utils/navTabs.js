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
  { id: 'budgets', to: '/budgets', label: 'Бюджеты', icon: '🎯' },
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

// Поставить раздел `id` в нижнее меню на позицию `index` (0 — левее всех;
// больше длины — в конец) или, при `index === null`, убрать в «Ещё».
// Раздел, уже стоящий внизу, переезжает (перестановка). Если внизу уже полно
// и туда ставят новый, последний из остальных уезжает в «Ещё» (вытеснение).
// Последний раздел внизу в «Ещё» не уходит — хоть один слот должен остаться.
export function placeNavTab(ids, id, index) {
  const cur = normalizeNavTabs(ids);
  if (!BY_ID[id]) return cur;
  const others = cur.filter((x) => x !== id);
  if (index === null || index === undefined) {
    return cur.includes(id) && others.length ? others : cur;
  }
  const k = Math.max(0, Math.min(Number.isFinite(index) ? Math.trunc(index) : others.length, others.length));
  const next = [...others.slice(0, k), id, ...others.slice(k)];
  if (next.length > NAV_MAX_SLOTS) {
    // Вытесняем последний раздел, кроме только что поставленного.
    let drop = next.length - 1;
    if (next[drop] === id) drop -= 1;
    next.splice(drop, 1);
  }
  return next;
}

// Разделы, которые ушли из нижнего меню при переходе prev → next (для
// подсказки «… уехал в „Ещё“»).
export function evictedNavTabs(prev, next, movedId) {
  const after = new Set(normalizeNavTabs(next));
  return normalizeNavTabs(prev).filter((x) => x !== movedId && !after.has(x));
}

// Шаг с клавиатуры (↑/↓ на ручке) по общему списку «внизу | разделитель |
// в „Ещё“»: внутри нижнего меню — перестановка с соседом, с края нижнего
// меню вниз — в «Ещё», из «Ещё» вверх — в конец нижнего меню (с вытеснением).
// Порядок в «Ещё» фиксированный (как у ссылок в настройках).
export function stepNavTab(ids, id, dir) {
  const cur = normalizeNavTabs(ids);
  const i = cur.indexOf(id);
  if (i < 0) return dir < 0 ? placeNavTab(cur, id, cur.length) : cur;
  if (dir < 0) return i > 0 ? placeNavTab(cur, id, i - 1) : cur;
  return i < cur.length - 1 ? placeNavTab(cur, id, i + 1) : placeNavTab(cur, id, null);
}

// Раскладка вокруг центральной кнопки: слоты + «Ещё» поровну по сторонам,
// при нечётном числе лишний — слева (как было: 2 | ● | 1 + «Ещё»).
export function splitAroundCenter(items) {
  const left = Math.ceil(items.length / 2);
  return [items.slice(0, left), items.slice(left)];
}
