import { describe, it, expect } from 'vitest';
import {
  normalizeType, signedAmount, normalizeTx, legacySignedAmount, normalizeLegacyTx,
  isArchived, normalizeArchivable, duplicateCategoryIds,
} from './model';

describe('normalizeType', () => {
  it('срезает суффикс направления', () => {
    expect(normalizeType('transfer_out')).toBe('transfer');
    expect(normalizeType('transfer_in')).toBe('transfer');
    expect(normalizeType('adjust_out')).toBe('adjust');
    expect(normalizeType('interest_in')).toBe('interest');
  });
  it('оставляет слитые типы и доход/расход как есть', () => {
    for (const t of ['expense', 'income', 'transfer', 'adjust', 'interest']) {
      expect(normalizeType(t)).toBe(t);
    }
  });
});

describe('signedAmount', () => {
  it('старый формат: суффикс _in/_out задаёт знак', () => {
    expect(signedAmount('transfer_out', 50)).toBe(-50);
    expect(signedAmount('transfer_in', 50)).toBe(50);
    expect(signedAmount('adjust_out', 7)).toBe(-7);
    expect(signedAmount('interest_in', 3)).toBe(3);
  });
  it('новый формат: знаковый amount у слитых типов сохраняется', () => {
    expect(signedAmount('transfer', -50)).toBe(-50);
    expect(signedAmount('transfer', 50)).toBe(50);
    expect(signedAmount('adjust', -7)).toBe(-7);
    expect(signedAmount('interest', -3)).toBe(-3);
  });
  it('у расхода и дохода знак свободный: возврат и доход с минусом сохраняются', () => {
    expect(signedAmount('expense', -100)).toBe(-100);
    expect(signedAmount('expense', 100)).toBe(100); // возврат расхода
    expect(signedAmount('income', 100)).toBe(100);
    expect(signedAmount('income', -100)).toBe(-100); // доход с минусом
  });
});

describe('legacySignedAmount / normalizeLegacyTx (данные до свободного знака)', () => {
  it('знак расхода/дохода — по типу', () => {
    expect(legacySignedAmount('expense', 100)).toBe(-100);
    expect(legacySignedAmount('expense', -100)).toBe(-100);
    expect(legacySignedAmount('income', -100)).toBe(100);
    expect(legacySignedAmount('transfer_out', 50)).toBe(-50);
    expect(legacySignedAmount('adjust', -7)).toBe(-7);
  });
  it('normalizeLegacyTx сливает тип и чинит знак', () => {
    expect(normalizeLegacyTx({ type: 'expense', amount: 30 })).toEqual({ type: 'expense', amount: -30 });
    expect(normalizeLegacyTx({ type: 'interest_out', amount: 3 })).toEqual({ type: 'interest', amount: -3 });
  });
});

describe('normalizeTx (идемпотентность)', () => {
  it('старый transfer_out → transfer со знаком', () => {
    const out = normalizeTx({ type: 'transfer_out', amount: 50 });
    expect(out.type).toBe('transfer');
    expect(out.amount).toBe(-50);
  });
  it('положительный расход — возврат, остаётся положительным', () => {
    expect(normalizeTx({ type: 'expense', amount: 30 }).amount).toBe(30);
  });
  it('повторное применение ничего не меняет', () => {
    const once = normalizeTx({ type: 'transfer_out', amount: 50 });
    const twice = normalizeTx(once);
    expect(twice).toEqual(once);
    const exp1 = normalizeTx({ type: 'expense', amount: 30 });
    expect(normalizeTx(exp1)).toEqual(exp1);
    const leg = normalizeLegacyTx({ type: 'expense', amount: 30 });
    expect(normalizeLegacyTx(leg)).toEqual(leg);
  });
  it('сохраняет прочие поля', () => {
    const t = normalizeTx({ type: 'income', amount: 10, id: 'x', wallet: 'W', updatedAt: 5, deleted: true });
    expect(t).toMatchObject({ id: 'x', wallet: 'W', updatedAt: 5, deleted: true, amount: 10 });
  });
});

describe('archived', () => {
  it('isArchived понимает булев и старый строковый status', () => {
    expect(isArchived({ archived: true })).toBe(true);
    expect(isArchived({ archived: false })).toBe(false);
    expect(isArchived({ status: 'archived' })).toBe(true);
    expect(isArchived({ status: 'active' })).toBe(false);
    expect(isArchived({})).toBe(false);
  });
  it('normalizeArchivable проставляет archived и убирает status', () => {
    const w = normalizeArchivable({ name: 'W', status: 'archived', kind: 'cash' });
    expect(w.archived).toBe(true);
    expect(w.status).toBeUndefined();
    expect(w.name).toBe('W');
    expect(w.kind).toBe('cash');
  });
});

describe('duplicateCategoryIds', () => {
  const cat = (id, extra = {}) => ({ id, name: 'Продукты', kind: 'expense', icon: '🛒', archived: false, ...extra });

  it('точные копии: убирает всё, кроме записи с наименьшим id', () => {
    expect(duplicateCategoryIds([cat('b'), cat('a'), cat('c')]).sort()).toEqual(['b', 'c']);
  });
  it('цвет, порядок, регистр и пробелы в имени не мешают признать копию', () => {
    expect(duplicateCategoryIds([
      cat('a', { color: '#111111', order: 1 }), cat('b', { name: ' продукты ', color: '#222222', order: 5 }),
    ])).toEqual(['b']);
  });
  it('отличающиеся иконка, тип или архив — не копии', () => {
    expect(duplicateCategoryIds([cat('a'), cat('b', { icon: '🍎' })])).toEqual([]);
    expect(duplicateCategoryIds([cat('a'), cat('b', { kind: 'both' })])).toEqual([]);
    expect(duplicateCategoryIds([cat('a'), cat('b', { archived: true })])).toEqual([]);
  });
  it('tombstone-ы не считаются и не трогаются', () => {
    expect(duplicateCategoryIds([cat('a', { deleted: true }), cat('b')])).toEqual([]);
  });
  it('старый строковый status приравнивается к archived', () => {
    expect(duplicateCategoryIds([cat('a', { archived: undefined, status: 'active' }), cat('b')])).toEqual(['b']);
  });
  it('пустая иконка = иконка по умолчанию', () => {
    expect(duplicateCategoryIds([cat('a', { icon: '' }), cat('b', { icon: '🏷️' })], '🏷️')).toEqual(['b']);
  });
  it('выбор выжившего не зависит от порядка (одинаково на всех устройствах)', () => {
    const list = [cat('x2'), cat('x1'), cat('x3')];
    expect(duplicateCategoryIds(list).sort()).toEqual(duplicateCategoryIds([...list].reverse()).sort());
  });
});
