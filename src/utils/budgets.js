// Бюджеты: «название + месячный лимит + фильтр». Каждый расход попадает ровно в
// один бюджет: выбранный в операции руками (tx.budget) либо, если выбора нет, —
// в ПЕРВЫЙ по порядку списка, под фильтр которого он подходит. Порядок бюджетов
// — это приоритет: «Путешествия» (по тегу) выше «Базы» (по категориям).
//
//   { id, name,
//     currency          — валюта лимита,
//     limits            — [{ month: 'YYYY-MM', amount }] по возрастанию: с какого
//                         месяца действует какой лимит (правка лимита не меняет
//                         прошлые месяцы и накопленный остаток),
//     categories: [], tags: [] — фильтр по именам; пустой список = любые; заданы
//                         оба — должны совпасть оба (как фильтры в «Операциях»),
//     rolloverFrom      — 'YYYY-MM': остаток копится с этого месяца (перерасход
//                         тоже переносится); '' — каждый месяц с нуля,
//     order, updatedAt, deleted }
//
// Автоматический выбор в операции НЕ сохраняется (tx.budget = ''): он считается
// на лету, поэтому правка фильтра применяется и к прошлым расходам.

import { isExpense, flowValue, txAmountInBase } from './finance';
import { monthKey, monthRange, shiftMonth } from './format';

// tx.budget: '' — автоматически, id бюджета — выбран руками, NO_BUDGET — вне бюджетов.
export const NO_BUDGET = 'none';

// Сдвиг бюджетного месяца в днях (настройка budgetShift, одна на все бюджеты):
// «декабрь» при −5 — с 26 ноября по 26 декабря, при +9 — с 10 декабря по 9 января.
// Сдвигаются обе границы, поэтому при минусе число начала плавает с длиной месяца
// (за 5 дней до 1-го: 26 ноября, 27 декабря, 24 февраля).
// Ключи месяцев (limits, rolloverFrom) — имена месяцев, от сдвига не зависят.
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

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const names = (list) => (Array.isArray(list)
  ? [...new Set(list.map((x) => String(x).trim()).filter(Boolean))] : []);

// Привести запись к канонической форме (идемпотентно).
export function normalizeBudget(b) {
  const byMonth = new Map();
  for (const l of Array.isArray(b?.limits) ? b.limits : []) {
    const amount = Number(l?.amount);
    if (MONTH_RE.test(l?.month) && amount >= 0) byMonth.set(l.month, { month: l.month, amount });
  }
  return {
    ...b,
    id: b?.id || '',
    name: String(b?.name ?? '').trim(),
    currency: b?.currency || '',
    limits: [...byMonth.values()].sort((x, y) => (x.month < y.month ? -1 : 1)),
    categories: names(b?.categories),
    tags: names(b?.tags),
    rolloverFrom: MONTH_RE.test(b?.rolloverFrom) ? b.rolloverFrom : '',
    order: Number(b?.order) || 0,
  };
}

// Ячейки таблицы/CSV: список — по строке на значение (в именах бывают запятые),
// лимиты — строками «2026-12: 800».
export const encodeList = (list) => (list || []).join('\n');
export const decodeList = (cell) => String(cell ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
export const encodeLimits = (limits) => (limits || []).map((l) => `${l.month}: ${l.amount}`).join('\n');
export const decodeLimits = (cell) => decodeList(cell).map((line) => {
  const [month, amount] = line.split(':');
  return { month: month.trim(), amount: Number(String(amount ?? '').trim().replace(',', '.') || NaN) };
});

// Лимит, действующий в месяце. До первой записи — первый известный.
export function limitAt(budget, month) {
  let amount = budget.limits[0]?.amount ?? 0;
  for (const l of budget.limits) if (l.month <= month) amount = l.amount;
  return amount;
}

// Новый лимит начиная с месяца month; прежние месяцы сохраняют свой.
export function withLimit(limits, month, amount) {
  const past = (limits || []).filter((l) => l.month < month);
  return past.at(-1)?.amount === amount ? past : [...past, { month, amount }];
}

function matchesBudget(b, t) {
  if (b.categories.length && !b.categories.includes(t.category)) return false;
  if (b.tags.length && !(t.tags || []).some((x) => b.tags.includes(x))) return false;
  return true;
}

// Бюджет по фильтрам (без учёта ручного выбора) или null. budgets — по порядку.
export function autoBudget(t, budgets) {
  return isExpense(t) ? budgets.find((b) => matchesBudget(b, t)) || null : null;
}

// Бюджет операции с учётом ручного выбора. Выбранный бюджет удалён — снова автоматически.
export function budgetOf(t, budgets) {
  if (!isExpense(t) || t.budget === NO_BUDGET) return null;
  return (t.budget && budgets.find((b) => b.id === t.budget)) || autoBudget(t, budgets);
}

// Состояние бюджетов в бюджетном месяце (shift — его сдвиг). toBase(amount, cur) — курсы к базовой валюте base.
//   byId: Map id → { limit, carry, available, spent, left } в валюте бюджета
//         (carry — перенесённый остаток, available = limit + carry);
//   outside — расходы месяца вне бюджетов, в базовой валюте;
//   skipped — есть расходы, для которых нет курса (в суммы не вошли).
export function budgetMonth(budgets, transactions, month, toBase, base, shift = 0) {
  const acc = new Map(budgets.map((b) => [b.id, { spent: 0, before: 0 }]));
  let outside = 0;
  let skipped = false;
  for (const t of transactions) {
    if (!isExpense(t)) continue;
    const m = budgetMonthKey(t.date, shift);
    if (!m || m > month) continue;
    const b = budgetOf(t, budgets);
    const current = m === month;
    if (!current && !(b?.rolloverFrom && m >= b.rolloverFrom)) continue;
    const cur = b?.currency || base;
    const unit = toBase(1, cur);
    const value = unit ? flowValue(t, txAmountInBase(t, (a, c) => {
      if (c === cur) return a;
      const v = toBase(a, c);
      return v == null ? null : v / unit;
    }, cur)) : null;
    if (value == null) { skipped = true; continue; }
    if (!b) outside += value;
    else if (current) acc.get(b.id).spent += value;
    else acc.get(b.id).before += value;
  }
  const byId = new Map(budgets.map((b) => {
    const { spent, before } = acc.get(b.id);
    const limit = limitAt(b, month);
    let carry = -before;
    if (b.rolloverFrom) for (let m = b.rolloverFrom; m < month; m = shiftMonth(m, 1)) carry += limitAt(b, m);
    if (!b.rolloverFrom || b.rolloverFrom >= month) carry = 0;
    const available = limit + carry;
    return [b.id, { limit, carry, available, spent, left: available - spent }];
  }));
  return { byId, outside, skipped };
}

// Переименовать категорию/тег в фильтрах. field: 'categories' | 'tags'.
// Возвращает только изменившиеся бюджеты.
export function renameInBudgets(list, field, oldName, newName) {
  return (list || []).filter((b) => (b[field] || []).includes(oldName))
    .map((b) => ({ ...b, [field]: names(b[field].map((x) => (x === oldName ? newName : x))) }));
}
