// Нормализация записей к актуальной модели данных. Все функции ИДЕМПОТЕНТНЫ:
// применение к уже-новой записи ничего не меняет, к старой — приводит к новой.
// Поэтому их безопасно звать на каждом чтении из любого бэкенда (миграция «на
// лету») и повторно — двойного применения бояться не нужно.
//
// Что меняется относительно старой схемы:
//   • Тип операции: transfer_in/out → transfer, adjust_in/out → adjust,
//     interest_in/out → interest; expense/income остаются. Направление теперь
//     живёт в ЗНАКЕ amount, а не в суффиксе типа.
//   • amount — знаковый вклад в баланс кошелька. У расхода и дохода знак
//     СВОБОДНЫЙ: обычный расход < 0, возврат/компенсация расхода > 0; обычный
//     доход > 0, доход с минусом < 0. Тип (расход/доход) и знак — независимы.
//   • Метки-контейнеры (кошелёк/категория/тег): строковый status active/archived
//     заменён булевым archived. deleted (tombstone) остаётся отдельным флагом.

// Укрупнённый тип без суффикса направления.
export function normalizeType(type) {
  return String(type || 'expense').replace(/_(in|out)$/, '');
}

// Знаковая величина операции по (возможно, старому) type+amount. Не аллоцирует —
// годится для горячих циклов расчёта баланса. Суффиксы _in/_out старого формата
// задают знак; у слитых типов, расхода и дохода amount уже знаковый.
export function signedAmount(type, amount) {
  const raw = String(type || '');
  const num = Number(amount) || 0;
  if (raw.endsWith('_out')) return -Math.abs(num);
  if (raw.endsWith('_in')) return Math.abs(num);
  return num;
}

// Привести операцию к новой модели: слитый тип + знаковый amount.
export function normalizeTx(t) {
  return { ...t, type: normalizeType(t.type), amount: signedAmount(t.type, t.amount) };
}

// Знак по ТИПУ — только для данных, записанных до свободного знака расхода/дохода
// (тогда расход всегда < 0, доход > 0, а старый формат хранил их положительными).
// Применяется разово: миграция хранилищ и импорт старых бэкапов/CSV. На свежих
// данных звать нельзя — превратит возврат (расход > 0) в обычный расход.
export function legacySignedAmount(type, amount) {
  const raw = String(type || '');
  const num = Number(amount) || 0;
  if (raw === 'expense') return -Math.abs(num);
  if (raw === 'income') return Math.abs(num);
  return signedAmount(raw, num);
}

// normalizeTx для данных старого формата (см. legacySignedAmount).
export function normalizeLegacyTx(t) {
  return { ...t, type: normalizeType(t.type), amount: legacySignedAmount(t.type, t.amount) };
}

// Флаг «в архиве»: новый булев archived, либо старый status === 'archived'.
export function isArchived(rec) {
  if (typeof rec.archived === 'boolean') return rec.archived;
  return rec.status === 'archived';
}

// Привести метку-контейнер к новой модели: булев archived вместо строки status.
export function normalizeArchivable(rec) {
  const { status, ...rest } = rec;
  return { ...rest, archived: isArchived(rec) };
}

// Точные копии категорий — следы задвоенного посева дефолтов (две параллельные
// инициализации пустого стора). Возвращает id копий, которые нужно убрать
// (tombstone), оставив по одной записи на группу.
//
// Копия = живая категория с тем же именем (без учёта регистра/пробелов), типом,
// иконкой и признаком архива. Цвет и порядок НЕ сравниваем: цвет каждой копии
// раздавался случайно при загрузке. Если копии чем-то отличаются (иконку или тип
// поправили у одной из них) — это уже не очевидный дубль, не трогаем.
//
// Операции и шаблоны ссылаются на категорию по ИМЕНИ, а оно у копий общее:
// удаление копии ни одну операцию не отвязывает. Выживает запись с наименьшим id —
// выбор детерминированный, поэтому разные устройства с одними и теми же дублями
// (через синхронизацию) оставляют одну и ту же запись, а не гасят друг другу разные.
export function duplicateCategoryIds(categories, defaultIcon = '') {
  const groups = new Map();
  for (const raw of categories || []) {
    if (!raw || raw.deleted || !raw.id) continue;
    const c = normalizeArchivable(raw);
    const key = JSON.stringify([
      (c.name || '').trim().toLowerCase(), c.kind || '', c.icon || defaultIcon, c.archived,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c.id);
  }
  const drop = [];
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const keep = ids.reduce((a, b) => (String(b) < String(a) ? b : a));
    for (const id of ids) if (id !== keep) drop.push(id);
  }
  return drop;
}
