import { describe, it, expect } from 'vitest';
import {
  normalizeTemplate, sortTemplates, templatePrefill, templateFromForm, renameInTemplates, templateCurrency,
} from './templates';

describe('normalizeTemplate', () => {
  it('пустые поля — не заданы, сумма — величина, тип по умолчанию — расход', () => {
    const t = normalizeTemplate({ id: 'a', name: ' Кофе ', amount: '-250', tags: ['x', ' x', ''] });
    expect(t).toMatchObject({
      id: 'a', name: 'Кофе', type: 'expense', wallet: '', currency: '', amount: 250,
      category: '', tags: ['x'], note: '', order: 0,
    });
    expect(normalizeTemplate({ id: 'b', name: 'n', amount: '' }).amount).toBeNull();
    expect(normalizeTemplate({ id: 'b', name: 'n', amount: 0 }).amount).toBeNull();
    expect(normalizeTemplate({ id: 'b', name: 'n', type: 'transfer' }).type).toBe('expense');
  });
  it('идемпотентна и сохраняет служебные поля (extra, updatedAt)', () => {
    const once = normalizeTemplate({ id: 'a', name: 'n', type: 'income', amount: 5, extra: ['z'], updatedAt: 7 });
    expect(normalizeTemplate(once)).toEqual(once);
    expect(once.extra).toEqual(['z']);
  });
});

describe('sortTemplates', () => {
  it('без удалённых, по order, затем по имени', () => {
    const l = sortTemplates([
      { id: '1', name: 'Б', order: 1 }, { id: '2', name: 'А', order: 1 },
      { id: '3', name: 'В', order: 0 }, { id: '4', name: 'Г', order: 0, deleted: true },
    ]);
    expect(l.map((t) => t.id)).toEqual(['3', '2', '1']);
  });
});

describe('templatePrefill', () => {
  const ctx = {
    wallets: [{ name: 'Карта', currency: 'RUB' }, { name: 'Старый', currency: 'USD', archived: true }],
    categories: [
      { name: 'Кафе', kind: 'expense' }, { name: 'Зарплата', kind: 'income' },
      { name: 'Разное', kind: 'both' }, { name: 'Архив', kind: 'expense', archived: true },
    ],
    tags: [{ name: 'работа' }, { name: 'старый', archived: true }],
  };
  it('подставляет только заданные и применимые поля', () => {
    const p = templatePrefill({
      name: 'Обед', type: 'expense', wallet: 'Карта', currency: 'USD', amount: 12.5,
      category: 'Кафе', tags: ['работа', 'старый', 'нет'], note: 'обед',
    }, ctx);
    expect(p).toEqual({ wallet: 'Карта', currency: 'USD', amount: '12.5', category: 'Кафе', tags: ['работа'], note: 'обед' });
  });
  it('незаданное — undefined; архивный кошелёк и чужая по типу категория пропускаются', () => {
    expect(templatePrefill({ name: 'x', type: 'expense' }, ctx)).toEqual({});
    expect(templatePrefill({ name: 'x', type: 'income', wallet: 'Старый', category: 'Кафе' }, ctx)).toEqual({});
    expect(templatePrefill({ name: 'x', type: 'income', category: 'Разное' }, ctx)).toEqual({ category: 'Разное' });
  });
});

describe('templateFromForm', () => {
  const form = { type: 'income', wallet: 'Карта', currency: 'USD', amount: '1 000,5'.replace(' ', ''), category: 'Зарплата', tags: ['a'], note: ' n ' };
  it('берёт только отмеченные поля', () => {
    const t = templateFromForm(form, { wallet: true, amount: true }, { id: 'i', name: 'ЗП', order: 3 });
    expect(t).toMatchObject({
      id: 'i', name: 'ЗП', type: 'income', wallet: 'Карта', currency: '', amount: 1000.5,
      category: '', tags: [], note: '', order: 3,
    });
    const all = templateFromForm(form, { wallet: true, currency: true, amount: true, category: true, tags: true, note: true }, { name: 'x' });
    expect(all).toMatchObject({ currency: 'USD', category: 'Зарплата', tags: ['a'], note: 'n' });
  });
  it('чужая валюта едет вместе с суммой; курса и суммы в валюте кошелька нет', () => {
    const f = { type: 'expense', wallet: 'Драмы', currency: 'EUR', walletCurrency: 'AMD', amount: '12', in: '5040', rate: '420' };
    const t = templateFromForm(f, { amount: true }, { name: '12 EUR' });
    expect(t).toMatchObject({ amount: 12, currency: 'EUR', wallet: '' });
    expect(t).not.toHaveProperty('rate');
    expect(t).not.toHaveProperty('in');
    expect(templateFromForm({ ...f, currency: 'AMD' }, { amount: true }, { name: 'x' }).currency).toBe('');
  });
});

describe('renameInTemplates', () => {
  const l = [
    { id: '1', wallet: 'Карта', category: 'Кафе', tags: ['a', 'b'] },
    { id: '2', wallet: 'Нал', category: 'Еда', tags: ['b'] },
  ];
  it('возвращает только изменившиеся', () => {
    expect(renameInTemplates(l, 'wallet', 'Карта', 'Visa')).toEqual([{ ...l[0], wallet: 'Visa' }]);
    expect(renameInTemplates(l, 'category', 'Нет', 'X')).toEqual([]);
    expect(renameInTemplates(l, 'tags', 'b', 'a').map((t) => t.tags)).toEqual([['a'], ['a']]);
  });
});

describe('templateCurrency', () => {
  it('своя валюта или валюта кошелька', () => {
    const wallets = [{ name: 'Карта', currency: 'RUB' }];
    expect(templateCurrency({ currency: 'USD', wallet: 'Карта' }, wallets)).toBe('USD');
    expect(templateCurrency({ currency: '', wallet: 'Карта' }, wallets)).toBe('RUB');
    expect(templateCurrency({ currency: '', wallet: '' }, wallets)).toBe('');
  });
});
