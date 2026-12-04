import { describe, it, expect, vi, beforeEach } from 'vitest';

// Таблица в памяти вместо Google Sheets API.
const sheets = {};
vi.mock('./sheets', () => ({
  getValuesBatch: vi.fn(async (_id, ranges) => ranges.map((r) => sheets[r] || [])),
  clearValues: vi.fn(async (_id, range) => {
    const [, name, last] = range.match(/^(\w+)!A2:([A-Z]+)$/);
    const width = [...last].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    sheets[name] = (sheets[name] || []).map((row, i) => (i === 0 ? row : row.map((c, j) => (j < width ? '' : c))));
  }),
  updateValues: vi.fn(async (_id, range, values) => {
    const name = range.split('!')[0];
    const rows = sheets[name] || [];
    values.forEach((v, i) => {
      const cur = rows[i + 1] || [];
      rows[i + 1] = v.map((c, j) => c).concat(cur.slice(v.length));
    });
    sheets[name] = rows;
  }),
  getValues: vi.fn(), batchUpdateValues: vi.fn(), createSpreadsheet: vi.fn(),
  getSpreadsheetMeta: vi.fn(), addSheet: vi.fn(), listAppSpreadsheets: vi.fn(),
}));

const { fetchAllForSync, overwriteEntity, hydrateExtra } = await import('./store');

const CAT_HEAD = ['name', 'kind', 'archived', 'icon', 'id', 'order', 'updatedAt', 'deleted', 'color', 'budget'];

beforeEach(() => {
  for (const k of Object.keys(sheets)) delete sheets[k];
});

describe('store: колонки более новой схемы', () => {
  it('неизвестные колонки читаются в extra и пишутся обратно на свои строки', async () => {
    sheets.Categories = [
      CAT_HEAD,
      ['Еда', 'expense', '', '🍔', 'c1', '0', '2026-01-01 10:00:00', '', '#ff0000', '500'],
      ['Кафе', 'expense', '', '☕', 'c2', '1', '2026-01-01 10:00:00', '', '#00ff00', '200'],
    ];
    const { categories } = await fetchAllForSync('id');
    expect(categories.map((c) => c.extra)).toEqual([['500'], ['200']]);

    // Перезапись в другом порядке и с новой записью без extra: значения
    // неизвестной колонки не должны съехать на чужие строки.
    const fresh = { name: 'Такси', kind: 'expense', id: 'c3', order: 2, updatedAt: 0 };
    await overwriteEntity('id', 'categories', [categories[1], fresh, categories[0]]);
    const rows = sheets.Categories.slice(1);
    expect(rows.map((r) => [r[0], r[9] ?? ''])).toEqual([['Кафе', '200'], ['Такси', ''], ['Еда', '500']]);
    expect(sheets.Categories[0]).toEqual(CAT_HEAD);
  });

  it('hydrateExtra разбирает сохранённые ячейки, когда версия узнала колонку', () => {
    // Запись сохранила старая версия, знавшая 8 колонок (без color).
    const rec = { name: 'Еда', kind: 'expense', id: 'c1', order: 0, updatedAt: 1234, extra: ['#ff0000', '500'], extraFrom: 8 };
    const out = hydrateExtra('categories', rec);
    expect(out.color).toBe('#ff0000');
    expect(out.extra).toEqual(['500']);
    expect(out.extraFrom).toBe(9);
    expect(out.updatedAt).toBe(1234);
    expect(out.id).toBe('c1');
  });

  it('запись без extra не меняется', () => {
    const rec = { name: 'Еда', id: 'c1', updatedAt: 1 };
    expect(hydrateExtra('categories', rec)).toBe(rec);
  });
});

describe('store: лист Templates', () => {
  it('пустые ячейки — незаданные поля; круг чтение → запись сохраняет строку', async () => {
    const HEAD = ['id', 'name', 'type', 'wallet', 'currency', 'amount', 'category', 'tags', 'note', 'order', 'updatedAt', 'deleted'];
    sheets.Templates = [
      HEAD,
      ['t1', 'Кофе', 'expense', '', '', '250', 'Кафе', '', '', '0', '2026-01-01 10:00:00', ''],
      ['t2', 'ЗП', 'income', 'Карта', 'USD', '', '', 'работа, бонус', 'аванс', '1', '2026-01-01 10:00:00', '', 'будущее'],
    ];
    const { templates } = await fetchAllForSync('id');
    expect(templates[0]).toMatchObject({ id: 't1', type: 'expense', wallet: '', currency: '', amount: 250, category: 'Кафе', tags: [] });
    expect(templates[1]).toMatchObject({ id: 't2', type: 'income', wallet: 'Карта', currency: 'USD', amount: null, tags: ['работа', 'бонус'], note: 'аванс', order: 1 });
    expect(templates[1].extra).toEqual(['будущее']);

    await overwriteEntity('id', 'templates', templates);
    expect(sheets.Templates.slice(1)).toEqual([
      ['t1', 'Кофе', 'expense', '', '', 250, 'Кафе', '', '', 0, '2026-01-01 10:00:00', ''],
      ['t2', 'ЗП', 'income', 'Карта', 'USD', '', '', 'работа, бонус', 'аванс', 1, '2026-01-01 10:00:00', '', 'будущее'],
    ]);
  });
});

describe('store: лист Budgets и колонка budget', () => {
  it('круг чтение → запись сохраняет строки', async () => {
    const budget = ['b1', 'Путешествия', 'USD', '2026-10: 800\n2026-12: 950', 'Аренда, коммуналка\nЕда', 'поездка', '2026-10', 0, '2026-01-01 10:00:00', ''];
    const tx = (id, b) => [id, '2026-12-01 10:00:00', 'expense', -5, 'Еда', '', '', 'Карта', 'USD', '', '', '', '', '2026-01-01 10:00:00', '', b];
    sheets.Budgets = [['id'], budget];
    sheets.Transactions = [['id'], tx('t1', 'b1'), tx('t2', '').slice(0, 14)];
    const data = await fetchAllForSync('id');
    expect(data.budgets[0]).toMatchObject({
      limits: [{ month: '2026-10', amount: 800 }, { month: '2026-12', amount: 950 }],
      categories: ['Аренда, коммуналка', 'Еда'], tags: ['поездка'], rolloverFrom: '2026-10',
    });
    expect(data.transactions.map((t) => t.budget)).toEqual(['b1', '']);
    await overwriteEntity('id', 'budgets', data.budgets);
    await overwriteEntity('id', 'transactions', data.transactions);
    expect(sheets.Budgets[1]).toEqual(budget);
    expect(sheets.Transactions.slice(1)).toEqual([tx('t1', 'b1'), tx('t2', '')]);
  });
});
