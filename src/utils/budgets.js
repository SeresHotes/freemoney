// Бюджет на месяц — набор конвертов: «название + сумма + фильтр». В интерфейсе
// «бюджет» — всё вместе, «конверт» — одна запись; в коде запись зовётся budget.
//
// Конверт принадлежит ОДНОМУ месяцу. Сами по себе конверты на новый месяц не
// появляются: их создают руками или копируют из прошлого (copyBudgets), поэтому
// правка конверта не меняет другие месяцы.
//
// Расход попадает ровно в один конверт СВОЕГО месяца: выбранный в операции руками
// (tx.budget) либо в ПЕРВЫЙ по порядку, под фильтр которого он подходит.
//
//   { id, name, month: 'YYYY-MM', amount, currency,
//     categories: [], tags: [] — фильтр по именам; пустой список = любые; заданы
//                         оба — должны совпасть оба (как фильтры в «Операциях»),
//     rollover          — добавлять остаток (или перерасход) прошлого месяца. Это
//                         связь, а не разовое действие: считается на лету, поздняя
//                         запись расхода прошлого месяца поправит и этот,
//     carryFrom         — id конверта, с которого скопирован: от него и остаток (имя
//                         могли поменять). Нет такого — одноимённый в последнем
//                         месяце с бюджетом,
//     order, updatedAt, deleted }
//
// Автоматический выбор в операции НЕ сохраняется (tx.budget = ''): считается на лету.

import { isExpense, flowValue, txAmountInBase } from './finance';
import { monthKey, monthRange } from './format';

// tx.budget: '' — автоматически, id конверта — выбран руками, NO_BUDGET — вне конвертов.
export const NO_BUDGET = 'none';

// Сдвиг бюджетного месяца в днях (настройка budgetShift, одна на все месяцы):
// «декабрь» при −5 — с 26 ноября по 26 декабря, при +9 — с 10 декабря по 9 января.
// Сдвигаются обе границы, поэтому при минусе число начала плавает с длиной месяца
// (за 5 дней до 1-го: 26 ноября, 27 декабря, 24 февраля).
export const MAX_SHIFT = 15;
export const normalizeShift = (v) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, Math.round(Number(v)) || 0));

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
// Бюджетный месяц, в который попадает дата.
export const budgetMonthKey = (date, shift = 0) => monthKey(date && shift ? addDays(date, -shift) : date);
// Границы бюджетного месяца (включительно).
export function budgetMonthRange(month, shift = 0) {
  const { from, to } = monthRange(month);
  return { from: addDays(from, shift), to: addDays(to, shift) };
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const names = (list) => (Array.isArray(list)
  ? [...new Set(list.map((x) => String(x).trim()).filter(Boolean))] : []);

// Привести запись к канонической форме (идемпотентно). Первый формат (версия
// данных 3, только dev-канал) был бессрочным: limits [{ month, amount }] и
// rolloverFrom — он становится конвертом месяца последнего лимита.
export function normalizeBudget(b) {
  const { limits, rolloverFrom, ...rest } = b || {};
  const last = !rest.month && Array.isArray(limits) && limits.length
    ? limits.reduce((a, l) => (l.month > a.month ? l : a)) : null;
  return {
    ...rest,
    id: rest.id || '',
    name: String(rest.name ?? '').trim(),
    month: [rest.month, last?.month].find((m) => MONTH_RE.test(m)) || '',
    amount: Math.max(0, Number(last ? last.amount : rest.amount) || 0),
    currency: rest.currency || '',
    categories: names(rest.categories),
    tags: names(rest.tags),
    rollover: last ? Boolean(rolloverFrom) : Boolean(rest.rollover),
    carryFrom: rest.carryFrom || '',
    order: Number(rest.order) || 0,
  };
}

// Списки в ячейках таблицы/CSV — по строке на значение (в именах бывают запятые).
export const encodeList = (list) => (list || []).join('\n');
export const decodeList = (cell) => String(cell ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
// Ячейка limits первого формата: строки «2026-12: 800».
export const decodeLimits = (cell) => decodeList(cell).map((line) => {
  const [month, amount] = line.split(':');
  return { month: month.trim(), amount: Number(amount) || 0 };
});

export const budgetsOf = (budgets, month) => budgets.filter((b) => b.month === month);

// Последний месяц с конвертами раньше month ('' — нет).
export const lastBudgetMonth = (budgets, month) => budgets
  .reduce((last, b) => (b.month && b.month < month && b.month > last ? b.month : last), '');

// Пора напомнить: прошлый бюджет закончился, на текущий месяц конвертов нет, и в
// раздел в этом месяце ещё не заходили (seen — месяц последнего захода).
export const budgetEnded = (budgets, month, seen) => !budgetsOf(budgets, month).length
  && Boolean(lastBudgetMonth(budgets, month)) && !(seen >= month);

// Копии конвертов месяца from для месяца to. id копии выводится из исходного:
// скопировали на двух устройствах до синхронизации — конверты не задвоятся.
export function copyBudgets(budgets, from, to) {
  return budgetsOf(budgets, from).map(({ id, name, amount, currency, categories, tags, rollover, order }) => ({
    id: `${id.split('@')[0]}@${to}`, name, month: to, amount, currency, categories, tags, rollover, order,
    carryFrom: id,
  }));
}

function matchesBudget(b, t) {
  if (b.categories.length && !b.categories.includes(t.category)) return false;
  if (b.tags.length && !(t.tags || []).some((x) => b.tags.includes(x))) return false;
  return true;
}

// Конверт по фильтрам (без учёта ручного выбора) или null. list — конверты месяца операции.
export const autoBudget = (t, list) => (isExpense(t) ? list.find((b) => matchesBudget(b, t)) || null : null);

// Функция t → конверт операции или null, с учётом месяца и ручного выбора. Выбранный
// конверт удалён или из другого месяца (у операции сменили дату) — снова автоматически.
export function budgetResolver(budgets, shift = 0) {
  const byMonth = new Map();
  for (const b of budgets) byMonth.set(b.month, [...(byMonth.get(b.month) || []), b]);
  return (t) => {
    if (!isExpense(t) || t.budget === NO_BUDGET) return null;
    const list = byMonth.get(budgetMonthKey(t.date, shift));
    if (!list) return null;
    return (t.budget && list.find((b) => b.id === t.budget)) || autoBudget(t, list);
  };
}

// Состояние конвертов месяца. toBase(amount, cur) — курсы к базовой валюте base.
//   byId: Map id → { carry, available, spent, left } в валюте конверта
//         (carry — перенесённый остаток, available = amount + carry);
//   outside — расходы месяца вне конвертов, в базовой валюте;
//   skipped — есть суммы, для которых нет курса (не вошли).
export function budgetMonth(budgets, transactions, month, toBase, base, shift = 0) {
  const all = new Map(budgets.map((b) => [b.id, b]));
  // Чей остаток добавляется. Только из более раннего месяца (заодно исключает циклы).
  const prevOf = (b) => {
    if (!b.rollover) return null;
    const p = all.get(b.carryFrom);
    if (p && p.month < b.month) return p;
    const last = lastBudgetMonth(budgets, b.month);
    return budgets.find((x) => last && x.month === last && x.name === b.name) || null;
  };
  const spent = new Map(); // нужные конверты: этого месяца и все, откуда тянется перенос
  for (const b of budgetsOf(budgets, month)) for (let x = b; x; x = prevOf(x)) spent.set(x.id, 0);

  let outside = 0;
  let skipped = false;
  const convert = (amount, from, to) => {
    if (from === to) return amount;
    const v = toBase(amount, from);
    const unit = toBase(1, to);
    return v == null || !unit ? null : v / unit;
  };
  const resolve = budgetResolver(budgets, shift);
  for (const t of transactions) {
    if (!isExpense(t)) continue;
    const b = resolve(t);
    if (b ? !spent.has(b.id) : budgetMonthKey(t.date, shift) !== month) continue;
    const cur = b?.currency || base;
    const value = flowValue(t, txAmountInBase(t, (a, c) => convert(a, c, cur), cur));
    if (value == null) skipped = true;
    else if (b) spent.set(b.id, spent.get(b.id) + value);
    else outside += value;
  }

  const stateOf = (b) => {
    const prev = prevOf(b);
    let carry = prev ? convert(stateOf(prev).left, prev.currency || base, b.currency || base) : 0;
    if (carry == null) { skipped = true; carry = 0; }
    const available = b.amount + carry;
    return { carry, available, spent: spent.get(b.id), left: available - spent.get(b.id) };
  };
  const byId = new Map(budgetsOf(budgets, month).map((b) => [b.id, stateOf(b)]));
  return { byId, outside, skipped };
}

// Переименовать категорию/тег в фильтрах. field: 'categories' | 'tags'.
// Возвращает только изменившиеся конверты.
export function renameInBudgets(list, field, oldName, newName) {
  return (list || []).filter((b) => (b[field] || []).includes(oldName))
    .map((b) => ({ ...b, [field]: names(b[field].map((x) => (x === oldName ? newName : x))) }));
}
