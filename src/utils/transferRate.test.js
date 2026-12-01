import { describe, it, expect } from 'vitest';
import {
  applyRate,
  currencyDecimals,
  editField,
  effectiveRate,
  flipRate,
  formatAmount,
  formatRate,
  initialState,
  parsePositive,
  stateFromLegs,
  targetFor,
} from './transferRate';

const USD_RUB = { from: 'USD', to: 'RUB' };
const RUB_USD = { from: 'RUB', to: 'USD' };

// Новая форма USD → RUB с подгруженным курсом 92.5.
const fresh = () => applyRate(initialState(), 92.5, USD_RUB, { resetDirection: true });

describe('parsePositive', () => {
  it('понимает запятую и пробелы', () => {
    expect(parsePositive('12,5')).toBe(12.5);
    expect(parsePositive('1 000.5')).toBe(1000.5);
  });
  it('пусто, ноль, мусор, бесконечность — null', () => {
    for (const v of ['', '  ', '0', '-3', 'abc', 'Infinity', null, undefined]) {
      expect(parsePositive(v)).toBeNull();
    }
  });
});

describe('округление', () => {
  it('точность по валюте', () => {
    expect(currencyDecimals('RUB')).toBe(2);
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals('KWD')).toBe(3);
    expect(currencyDecimals('XXX-нет')).toBe(2);
  });
  it('суммы — до копеек, без хвостовых нулей', () => {
    expect(formatAmount(10 * 92.5, 'RUB')).toBe('925');
    expect(formatAmount(1 / 3, 'RUB')).toBe('0.33');
    expect(formatAmount(1234.5678, 'JPY')).toBe('1235');
    expect(formatAmount(0, 'RUB')).toBe('');
    expect(formatAmount(NaN, 'RUB')).toBe('');
    expect(formatAmount(Infinity, 'RUB')).toBe('');
  });
  it('курс — 6 значащих цифр, без экспоненты', () => {
    expect(formatRate(92.5)).toBe('92.5');
    expect(formatRate(1 / 92.5)).toBe('0.0108108');
    expect(formatRate(1e-7)).toBe('0.0000001');
    expect(formatRate(0)).toBe('');
  });
});

describe('очередь правок', () => {
  it('начало: курс свежий, правка суммы пересчитывает другую сумму', () => {
    expect(targetFor(initialState().order, 'out')).toBe('in');
    expect(targetFor(initialState().order, 'in')).toBe('out');
    expect(targetFor(initialState().order, 'rate')).toBe('in');
  });

  it('правлю «Списать» → пересчитывается «Зачислить»', () => {
    const s = editField(fresh(), 'out', '10', USD_RUB);
    expect(s).toMatchObject({ out: '10', rate: '92.5', in: '925' });
  });

  it('правлю «Зачислить» → пересчитывается «Списать»', () => {
    const s = editField(fresh(), 'in', '185', USD_RUB);
    expect(s).toMatchObject({ out: '2', rate: '92.5', in: '185' });
  });

  it('правлю «Списать», потом «Зачислить» → пересчитывается курс', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB);
    s = editField(s, 'in', '900', USD_RUB);
    expect(s).toMatchObject({ out: '10', rate: '90', in: '900' });
    // Дальше курс — самый давний: снова правлю «Списать» → опять курс.
    s = editField(s, 'out', '20', USD_RUB);
    expect(s).toMatchObject({ out: '20', rate: '45', in: '900' });
  });

  it('правлю курс → пересчитывается давнее из сумм', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB); // in — давнее
    s = editField(s, 'rate', '100', USD_RUB);
    expect(s).toMatchObject({ out: '10', rate: '100', in: '1000' });
    s = editField(s, 'in', '500', USD_RUB); // out — давнее
    expect(s).toMatchObject({ out: '5', in: '500', rate: '100' });
    s = editField(s, 'rate', '50', USD_RUB); // теперь давнее — out
    expect(s).toMatchObject({ out: '10', in: '500', rate: '50' });
  });

  it('очередь хранит порядок от давнего к свежему', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB);
    s = editField(s, 'in', '900', USD_RUB);
    expect(s.order).toEqual(['rate', 'out', 'in']);
  });
});

describe('пустые и нулевые значения', () => {
  it('пустая сумма — пересчитанная сумма пустая, без NaN', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB);
    s = editField(s, 'out', '', USD_RUB);
    expect(s.in).toBe('');
    s = editField(s, 'out', '0', USD_RUB);
    expect(s.in).toBe('');
  });
  it('нулевой/пустой курс — суммы не становятся Infinity', () => {
    let s = editField(fresh(), 'in', '100', USD_RUB); // out пересчитан
    s = editField(s, 'rate', '0', USD_RUB); // давнее — out
    expect(s.out).toBe('');
    s = editField(s, 'rate', '', USD_RUB);
    expect(s.out).toBe('');
  });
  it('курс при нехватке данных сохраняется', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB);
    s = editField(s, 'in', '900', USD_RUB); // курс 90, теперь он давний
    s = editField(s, 'in', '', USD_RUB);
    expect(s.rate).toBe('90');
  });
  it('без курса суммы не считаются', () => {
    const s = editField(initialState(), 'out', '10', USD_RUB);
    expect(s.in).toBe('');
  });
});

describe('направление курса', () => {
  it('слабая валюта-источник — курс показываем перевёрнутым (≥ 1)', () => {
    let s = applyRate(initialState(), 1 / 92.5, RUB_USD, { resetDirection: true });
    expect(s.inverted).toBe(true);
    expect(s.rate).toBe('92.5');
    s = editField(s, 'out', '925', RUB_USD);
    expect(s.in).toBe('10');
    s = editField(s, 'in', '20', RUB_USD); // давнее — курс
    expect(s.rate).toBe('46.25');
    expect(effectiveRate(s)).toBeCloseTo(20 / 925, 10);
  });
  it('flipRate переворачивает число и не трогает очередь', () => {
    const s = editField(fresh(), 'out', '10', USD_RUB);
    const f = flipRate(s);
    expect(f.inverted).toBe(true);
    expect(f.rate).toBe('0.0108108');
    expect(f.order).toEqual(s.order);
    expect(f.in).toBe('925');
    expect(flipRate(f).rate).toBe('92.5'); // туда-обратно без потери точности
  });
  it('расчёты идут по точному курсу, а не по округлённому показу', () => {
    let s = applyRate(initialState(), 1 / 92.5, RUB_USD, { resetDirection: true });
    s = editField(s, 'in', '1000', RUB_USD);
    expect(s.out).toBe('92500');
  });
  it('flipRate с пустым курсом не ломается', () => {
    expect(flipRate(initialState()).rate).toBe('');
  });
});

describe('applyRate («Восстановить курс»)', () => {
  it('считается правкой курса и пересчитывает давнее из сумм', () => {
    let s = editField(fresh(), 'out', '10', USD_RUB);
    s = editField(s, 'in', '900', USD_RUB); // курс 90 пересчитан
    s = applyRate(s, 92.5, USD_RUB); // давнее — out
    expect(s).toMatchObject({ out: '9.73', rate: '92.5', in: '900' });
    expect(s.order[2]).toBe('rate');
  });
  it('некорректный курс игнорируется', () => {
    const s = fresh();
    expect(applyRate(s, null, USD_RUB)).toBe(s);
    expect(applyRate(s, 0, USD_RUB)).toBe(s);
    expect(applyRate(s, NaN, USD_RUB)).toBe(s);
  });
  it('сохраняет выбранное направление, если не просили сбросить', () => {
    const s = applyRate(flipRate(fresh()), 92.5, USD_RUB);
    expect(s.inverted).toBe(true);
    expect(s.rate).toBe('0.0108108');
  });
});

describe('stateFromLegs (правка сохранённого перевода)', () => {
  it('курс = зачисление / списание', () => {
    const s = stateFromLegs(-10, 925);
    expect(s).toMatchObject({ out: '10', in: '925', rate: '92.5', inverted: false });
  });
  it('направление выбирается удобным', () => {
    const s = stateFromLegs(-925, 10);
    expect(s).toMatchObject({ out: '925', in: '10', rate: '92.5', inverted: true });
  });
  it('нулевые ноги — без NaN', () => {
    expect(stateFromLegs(0, 0)).toMatchObject({ out: '', in: '', rate: '' });
  });
});
