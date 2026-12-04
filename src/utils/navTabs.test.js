import { describe, it, expect } from 'vitest';
import {
  DEFAULT_NAV_TABS, NAV_MAX_SLOTS, NAV_SECTIONS, normalizeNavTabs, serializeNavTabs, navItems,
  moreSections, placeNavTab, evictedNavTabs, stepNavTab, splitAroundCenter,
} from './navTabs';

describe('normalizeNavTabs', () => {
  it('дефолт — Операции, Кошельки, Шаблоны', () => {
    expect(DEFAULT_NAV_TABS).toEqual(['transactions', 'wallets', 'templates']);
    expect(normalizeNavTabs(undefined)).toEqual(DEFAULT_NAV_TABS);
  });
  it('пустой или битый список → дефолт', () => {
    for (const v of [null, '', ' , ,', [], {}, 42, 'foo,bar', [1, null]]) {
      expect(normalizeNavTabs(v)).toEqual(DEFAULT_NAV_TABS);
    }
  });
  it('читает строку из настроек, пробелы не мешают', () => {
    expect(normalizeNavTabs('stats, tags')).toEqual(['stats', 'tags']);
  });
  it('незнакомые id (от более новой версии) и повторы игнорирует', () => {
    expect(normalizeNavTabs('future,stats,stats,wallets')).toEqual(['stats', 'wallets']);
  });
  it('обрезает до лимита слотов', () => {
    expect(normalizeNavTabs(NAV_SECTIONS.map((s) => s.id))).toHaveLength(NAV_MAX_SLOTS);
  });
  it('идемпотентна; сериализация — через запятую', () => {
    const once = normalizeNavTabs('tags,categories');
    expect(normalizeNavTabs(once)).toEqual(once);
    expect(serializeNavTabs(once)).toBe('tags,categories');
    expect(normalizeNavTabs(serializeNavTabs(once))).toEqual(once);
  });
});

describe('moreSections — что попадает в «Ещё»', () => {
  it('по умолчанию — статистика, бюджеты, категории, теги (кошельков нет)', () => {
    expect(moreSections(DEFAULT_NAV_TABS).map((s) => s.id)).toEqual(['stats', 'budgets', 'categories', 'tags']);
  });
  it('каждый раздел доступен ровно в одном месте: внизу или в «Ещё»', () => {
    const tabs = 'tags,stats';
    const all = [...navItems(tabs), ...moreSections(tabs)].map((s) => s.id).sort();
    expect(all).toEqual(NAV_SECTIONS.map((s) => s.id).sort());
  });
  it('битое значение — как дефолт', () => {
    expect(moreSections('???')).toEqual(moreSections(DEFAULT_NAV_TABS));
  });
});

describe('placeNavTab — перестановка, перенос, вытеснение', () => {
  const D = DEFAULT_NAV_TABS; // transactions, wallets, templates
  it('перестановка внутри нижнего меню', () => {
    expect(placeNavTab(D, 'templates', 0)).toEqual(['templates', 'transactions', 'wallets']);
    expect(placeNavTab(D, 'transactions', 2)).toEqual(['wallets', 'templates', 'transactions']);
    expect(placeNavTab(D, 'wallets', 1)).toEqual(D);
  });
  it('индекс за краем — в конец / в начало', () => {
    expect(placeNavTab(D, 'transactions', 99)).toEqual(['wallets', 'templates', 'transactions']);
    expect(placeNavTab(D, 'templates', -5)).toEqual(['templates', 'transactions', 'wallets']);
    expect(placeNavTab(['stats'], 'tags', Infinity)).toEqual(['stats', 'tags']);
  });
  it('из «Ещё» в неполное меню — вставка без вытеснения', () => {
    expect(placeNavTab(['stats', 'tags'], 'wallets', 1)).toEqual(['stats', 'wallets', 'tags']);
  });
  it('в полное меню — последний из остальных уезжает в «Ещё»', () => {
    expect(placeNavTab(D, 'stats', 0)).toEqual(['stats', 'transactions', 'wallets']);
    expect(placeNavTab(D, 'stats', 1)).toEqual(['transactions', 'stats', 'wallets']);
    expect(placeNavTab(D, 'stats', 2)).toEqual(['transactions', 'wallets', 'stats']);
    // В конец — вытесняется стоявший последним, а не сам новый.
    expect(placeNavTab(D, 'stats', 3)).toEqual(['transactions', 'wallets', 'stats']);
    expect(placeNavTab(D, 'stats', Infinity)).toEqual(['transactions', 'wallets', 'stats']);
  });
  it('в «Ещё» (null) — убирает из меню, но последний остаётся', () => {
    expect(placeNavTab(D, 'wallets', null)).toEqual(['transactions', 'templates']);
    expect(placeNavTab(['stats'], 'stats', null)).toEqual(['stats']);
    expect(placeNavTab(D, 'stats', null)).toEqual(D); // уже в «Ещё»
  });
  it('незнакомый id — без изменений; результат всегда нормализован', () => {
    expect(placeNavTab(D, 'future', 0)).toEqual(D);
    for (const id of NAV_SECTIONS.map((s) => s.id)) {
      for (const k of [null, 0, 1, 2, 3]) {
        const r = placeNavTab(D, id, k);
        expect(normalizeNavTabs(r)).toEqual(r);
        expect(r.length).toBeGreaterThan(0);
        expect(r.length).toBeLessThanOrEqual(NAV_MAX_SLOTS);
      }
    }
  });
  it('evictedNavTabs называет вытесненный раздел', () => {
    expect(evictedNavTabs(D, placeNavTab(D, 'stats', 0), 'stats')).toEqual(['templates']);
    expect(evictedNavTabs(D, placeNavTab(D, 'templates', 0), 'templates')).toEqual([]);
    expect(evictedNavTabs(D, placeNavTab(D, 'wallets', null), 'wallets')).toEqual([]);
  });
});

describe('stepNavTab — клавиатура', () => {
  const D = DEFAULT_NAV_TABS;
  it('внутри меню — обмен с соседом, верхний край — без изменений', () => {
    expect(stepNavTab(D, 'wallets', -1)).toEqual(['wallets', 'transactions', 'templates']);
    expect(stepNavTab(D, 'wallets', 1)).toEqual(['transactions', 'templates', 'wallets']);
    expect(stepNavTab(D, 'transactions', -1)).toEqual(D);
  });
  it('с последнего места вниз — в «Ещё», но не последний раздел', () => {
    expect(stepNavTab(D, 'templates', 1)).toEqual(['transactions', 'wallets']);
    expect(stepNavTab(['stats'], 'stats', 1)).toEqual(['stats']);
  });
  it('из «Ещё» вверх — в конец меню с вытеснением; вниз — без изменений', () => {
    expect(stepNavTab(['stats'], 'tags', -1)).toEqual(['stats', 'tags']);
    expect(stepNavTab(D, 'tags', -1)).toEqual(['transactions', 'wallets', 'tags']);
    expect(stepNavTab(D, 'tags', 1)).toEqual(D);
  });
});

describe('splitAroundCenter', () => {
  it('поровну по сторонам, лишний — слева', () => {
    expect(splitAroundCenter([1, 2, 3, 4])).toEqual([[1, 2], [3, 4]]);
    expect(splitAroundCenter([1, 2, 3])).toEqual([[1, 2], [3]]);
    expect(splitAroundCenter([1, 2])).toEqual([[1], [2]]);
  });
});
