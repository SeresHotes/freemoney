// Единая резервная копия: весь набор данных в одном JSON-файле.

import { downloadFile } from '../utils/csv';
import { isArchived, normalizeLegacyTx } from '../utils/model';
import { normalizeShift } from '../utils/budgets';
import { DATA_VERSION, FREE_SIGN_DATA_VERSION, checkDataVersion } from './dataVersion';

// Формат файла. v3: операция с deleted: true — удаление (старые версии приложения,
// не знающие удаления, добавили бы её как обычную — поэтому они v3 не принимают:
// checkDataVersion(data.version, …, VERSION) ниже).
const VERSION = 3;

export function exportBackup({ baseCurrency, wallets, categories, tags, transactions, templates = [], budgets = [], budgetShift = 0 }) {
  const payload = {
    app: 'freemoney',
    version: VERSION,
    dataVersion: DATA_VERSION,
    baseCurrency,
    budgetShift,
    wallets: wallets.map((w) => ({ name: w.name, currency: w.currency, archived: !!w.archived, kind: w.kind || 'cash' })),
    categories: categories.map((c) => ({ name: c.name, kind: c.kind, archived: !!c.archived, icon: c.icon, color: c.color || '' })),
    tags: tags.map((t) => (typeof t === 'string' ? { name: t, archived: false } : { name: t.name, archived: !!t.archived })),
    transactions: transactions.map((t) => ({
      id: t.id, date: t.date, type: t.type, amount: t.amount, category: t.category,
      note: t.note, tags: t.tags, wallet: t.wallet, currency: t.currency,
      origAmount: t.origAmount, origCurrency: t.origCurrency, groupId: t.groupId,
      time: t.time || '', rate: t.rate ?? null, budget: t.budget || '',
    })),
    templates: templates.map((t) => ({
      id: t.id, name: t.name, type: t.type, wallet: t.wallet, currency: t.currency, amount: t.amount,
      category: t.category, tags: t.tags, note: t.note, order: t.order ?? 0,
    })),
    budgets: budgets.map((b) => ({
      id: b.id, name: b.name, month: b.month, amount: b.amount, currency: b.currency, categories: b.categories,
      tags: b.tags, rollover: b.rollover, carryFrom: b.carryFrom, order: b.order ?? 0,
    })),
  };
  downloadFile('freemoney-backup.json', JSON.stringify(payload, null, 2), 'application/json');
}

// Импорт бэкапа: перезаписывает данные из файла (upsert). Кошельки/категории/теги
// сопоставляются по имени, операции — по id; существующие обновляются, отсутствующие
// добавляются. Возвращает счётчики обработанных записей.
export async function importBackup(text, backend, current) {
  // Убираем BOM (наш экспорт добавляет его для Excel) перед разбором JSON.
  const data = JSON.parse(text.replace(/^﻿/, ''));
  if (data.app !== 'freemoney') throw new Error('Не файл резервной копии FreeMoney');
  // Файл от более новой версии приложения — не загружаем ни одной записи.
  checkDataVersion(data.dataVersion, 'backup');
  checkDataVersion(data.version, 'backup', VERSION);
  // Бэкап до свободного знака расхода/дохода — знак приводим по типу.
  const legacySign = (Number(data.dataVersion) || 0) < FREE_SIGN_DATA_VERSION;

  const result = { wallets: 0, categories: 0, tags: 0, transactions: 0, deleted: 0, templates: 0, budgets: 0 };

  // Кошельки — по имени (upsert). Для старых бэкапов (с полем id и t.wallet=id)
  // строим карту old.id → имя, чтобы перевести ссылки операций на имя кошелька.
  const walletNames = new Set(current.wallets.map((w) => w.name));
  const oldIdToName = new Map();

  for (const w of data.wallets || []) {
    if (walletNames.has(w.name)) {
      await backend.updateWallet(w.name, { currency: w.currency, kind: w.kind });
    } else {
      await backend.addWallet({ name: w.name, currency: w.currency, kind: w.kind });
      walletNames.add(w.name);
    }
    await backend.setWalletArchived(w.name, isArchived(w));
    if (w.id) oldIdToName.set(w.id, w.name);
    result.wallets += 1;
  }

  // Категории — по имени (upsert). Обновление правит поля по id, поэтому сперва
  // дозаводим недостающие, затем берём свежую карту имя→id (включая новые).
  const catNames = new Set(current.categories.map((c) => c.name.toLowerCase()));
  for (const c of data.categories || []) {
    if (!catNames.has(c.name.toLowerCase())) {
      await backend.addCategory({ name: c.name, kind: c.kind, icon: c.icon, color: c.color });
      catNames.add(c.name.toLowerCase());
    }
  }
  const catIdByName = new Map((await backend.fetchCategories()).map((c) => [c.name.toLowerCase(), c.id]));
  for (const c of data.categories || []) {
    const id = catIdByName.get(c.name.toLowerCase());
    if (!id) continue;
    await backend.updateCategory(id, { name: c.name, kind: c.kind, icon: c.icon, color: c.color });
    await backend.setCategoryArchived(id, isArchived(c));
    result.categories += 1;
  }

  // Теги — по имени (upsert). Старые бэкапы: строки или {name,status}; новые — {name,archived}.
  const tagName = (t) => (typeof t === 'string' ? t : t.name);
  const tagArchived = (t) => (typeof t === 'string' ? false : isArchived(t));
  const tagSet = new Set((current.tags || []).map(tagName));
  for (const t of data.tags || []) {
    const name = tagName(t);
    if (!name) continue;
    if (!tagSet.has(name)) {
      await backend.addTag(name);
      tagSet.add(name);
    }
    await backend.setTagArchived(name, tagArchived(t));
    result.tags += 1;
  }

  // Операции — по id: новые добавляем, уже существующие ПЕРЕЗАПИСЫВАЕМ данными из
  // бэкапа (upsert). Так повторный импорт правит уже загруженные операции — напр.,
  // проставляет groupId связанным ногам перевода. Кошелёк: в новых бэкапах t.wallet
  // уже имя, в старых — переводим со старого id на имя.
  // Операция с deleted: true — удаление: существующая удаляется (tombstone, уедет
  // в синхронизацию как обычное удаление), отсутствующая пропускается.
  const existingIds = new Set(current.transactions.map((t) => t.id));
  const toAdd = [];
  const toUpdate = [];
  const toDelete = [];
  for (const t of data.transactions || []) {
    if (t.deleted === true) {
      if (existingIds.has(t.id)) { toDelete.push(t.id); existingIds.delete(t.id); }
      continue;
    }
    // Старые бэкапы хранят объединяющий id под именем transferId — переносим в groupId.
    const { transferId, ...rest } = legacySign ? normalizeLegacyTx(t) : t;
    const tx = { ...rest, groupId: t.groupId ?? transferId ?? '', wallet: oldIdToName.get(t.wallet) || t.wallet };
    if (existingIds.has(t.id)) {
      toUpdate.push(tx);
    } else {
      toAdd.push(tx);
      existingIds.add(t.id);
    }
  }
  if (toAdd.length) await backend.addTransactions(toAdd);
  // updateTransaction — корректный upsert во всех бэкендах (localBackend: put,
  // deviceBackend: замена по id), в отличие от addTransactions (в device дописывает).
  for (const tx of toUpdate) await backend.updateTransaction(tx);
  for (const id of toDelete) await backend.deleteTransaction(id);
  result.transactions = toAdd.length + toUpdate.length;
  result.deleted = toDelete.length;

  // Шаблоны — по id (upsert). В бэкапах до появления шаблонов поля нет.
  for (const t of data.templates || []) {
    if (!t?.id || !t.name) continue;
    await backend.saveTemplate(t);
    result.templates += 1;
  }

  // Бюджеты — по id (upsert). В бэкапах до появления бюджетов поля нет.
  for (const b of data.budgets || []) {
    if (!b?.id || !b.name) continue;
    await backend.saveBudget(b);
    result.budgets += 1;
  }

  // Базовая валюта.
  if (data.baseCurrency) await backend.setSetting('baseCurrency', data.baseCurrency);
  if (data.budgetShift != null) await backend.setSetting('budgetShift', String(normalizeShift(data.budgetShift)));

  return result;
}
