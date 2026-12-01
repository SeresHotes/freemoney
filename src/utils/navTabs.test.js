import { describe, it, expect } from 'vitest';
import {
  DEFAULT_NAV_TABS, NAV_MAX_SLOTS, NAV_SECTIONS, normalizeNavTabs, serializeNavTabs, navItems,
  moreSections, toggleNavTab, moveNavTab, splitAroundCenter,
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
    expect(normalizeNavTabs('budget,stats,stats,wallets')).toEqual(['stats', 'wallets']);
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
  it('по умолчанию — статистика, категории, теги (кошельков нет)', () => {
    expect(moreSections(DEFAULT_NAV_TABS).map((s) => s.id)).toEqual(['stats', 'categories', 'tags']);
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

describe('toggleNavTab / moveNavTab', () => {
  it('включение дописывает в конец, сверх лимита — без изменений', () => {
    expect(toggleNavTab(['stats'], 'tags')).toEqual(['stats', 'tags']);
    expect(toggleNavTab(DEFAULT_NAV_TABS, 'stats')).toEqual(DEFAULT_NAV_TABS);
  });
  it('выключение убирает, но последний слот остаётся', () => {
    expect(toggleNavTab(DEFAULT_NAV_TABS, 'wallets')).toEqual(['transactions', 'templates']);
    expect(toggleNavTab(['stats'], 'stats')).toEqual(['stats']);
  });
  it('незнакомый id не включается', () => {
    expect(toggleNavTab(['stats'], 'budget')).toEqual(['stats']);
  });
  it('перестановка соседей и края', () => {
    expect(moveNavTab(DEFAULT_NAV_TABS, 'templates', -1)).toEqual(['transactions', 'templates', 'wallets']);
    expect(moveNavTab(DEFAULT_NAV_TABS, 'transactions', -1)).toEqual(DEFAULT_NAV_TABS);
    expect(moveNavTab(DEFAULT_NAV_TABS, 'templates', 1)).toEqual(DEFAULT_NAV_TABS);
    expect(moveNavTab(DEFAULT_NAV_TABS, 'stats', 1)).toEqual(DEFAULT_NAV_TABS);
  });
});

describe('splitAroundCenter', () => {
  it('поровну по сторонам, лишний — слева', () => {
    expect(splitAroundCenter([1, 2, 3, 4])).toEqual([[1, 2], [3, 4]]);
    expect(splitAroundCenter([1, 2, 3])).toEqual([[1, 2], [3]]);
    expect(splitAroundCenter([1, 2])).toEqual([[1], [2]]);
  });
});
