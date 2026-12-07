import { describe, it, expect } from 'vitest';
import {
  applyLoadedRate,
  lockedCalcField,
  lockedOrder,
  applyRate,
  createRequestGate,
  rateReloadReason,
  rateSourceLabel,
  setMainAmount,
  shortDate,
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

const EUR_AMD = { from: 'EUR', to: 'AMD' };

describe('режим курса: auto / manual', () => {
  it('рыночный курс — auto с днём курса; пустая форма — auto', () => {
    expect(initialState().mode).toBe('auto');
    const s = applyRate(initialState(), 420, EUR_AMD, { rateDate: '2026-11-02' });
    expect(s).toMatchObject({ mode: 'auto', rateDate: '2026-11-02' });
    expect(rateSourceLabel(s)).toBe('курс на 02.11');
  });

  it('курс введён руками — manual', () => {
    const s = editField(applyRate(initialState(), 420, EUR_AMD), 'rate', '400', EUR_AMD);
    expect(s).toMatchObject({ mode: 'manual', rateDate: null, k: 400 });
    expect(rateSourceLabel(s)).toBe('вручную');
  });

  it('курс пересчитан из двух введённых сумм — manual', () => {
    let s = applyRate(initialState(), 420, EUR_AMD);
    s = editField(s, 'out', '12', EUR_AMD); // пересчитается in
    expect(s.mode).toBe('auto');
    s = editField(s, 'in', '5000', EUR_AMD); // пересчитается курс
    expect(s).toMatchObject({ mode: 'manual', in: '5000' });
    expect(s.k).toBeCloseTo(5000 / 12);
  });

  it('правка суммы при рыночном курсе курс не трогает — режим остаётся auto', () => {
    let s = applyRate(initialState(), 420, EUR_AMD);
    s = editField(s, 'in', '5040', EUR_AMD); // пересчитается out
    expect(s).toMatchObject({ mode: 'auto', out: '12', k: 420 });
  });

  it('сохранённая операция — manual (курс из её сумм)', () => {
    expect(stateFromLegs(12, 5040).mode).toBe('manual');
  });

  it('«Восстановить курс» возвращает auto', () => {
    let s = editField(applyRate(initialState(), 420, EUR_AMD), 'rate', '400', EUR_AMD);
    s = applyRate(s, 430, EUR_AMD, { rateDate: '2026-12-01' });
    expect(s).toMatchObject({ mode: 'auto', k: 430, rateDate: '2026-12-01' });
  });
});

describe('курс следует за датой', () => {
  it('новый курс на дату пересчитывает давнее из двух сумм, а не только что введённую', () => {
    let s = applyRate(initialState(), 420, EUR_AMD, { rateDate: '2026-12-02' });
    s = editField(s, 'out', '12', EUR_AMD);
    expect(s.in).toBe('5040');
    // сменили дату — курс на месяц назад
    s = applyLoadedRate(s, 410, EUR_AMD, { onlyIfAuto: true, rateDate: '2026-11-02' });
    expect(s).toMatchObject({ out: '12', in: '4920', k: 410, mode: 'auto' });

    // пользователь ввёл сумму в валюте кошелька — она свежее, пересчитается out
    s = editField(s, 'in', '4100', EUR_AMD);
    s = applyLoadedRate(s, 400, EUR_AMD, { onlyIfAuto: true, rateDate: '2026-10-02' });
    expect(s).toMatchObject({ in: '4100', out: '10.25', k: 400 });
  });

  it('ручной курс ответ «по дате» не затирает', () => {
    const s = editField(applyRate(initialState(), 420, EUR_AMD), 'rate', '400', EUR_AMD);
    expect(applyLoadedRate(s, 410, EUR_AMD, { onlyIfAuto: true })).toBe(s);
    // а «Восстановить курс» (без onlyIfAuto) — ставит
    expect(applyLoadedRate(s, 410, EUR_AMD).k).toBe(410);
  });

  it('rateReloadReason: дата — только в auto, пара — всегда, первая пара правки — нет', () => {
    const a = { pair: 'EUR>AMD', date: '2026-12-02' };
    const d = { pair: 'EUR>AMD', date: '2026-11-02' };
    const p = { pair: 'USD>AMD', date: '2026-12-02' };
    expect(rateReloadReason(null, a)).toBe('pair');
    expect(rateReloadReason(null, a, { keepFirstPair: true })).toBeNull();
    expect(rateReloadReason(a, d, { mode: 'auto' })).toBe('date');
    expect(rateReloadReason(a, d, { mode: 'manual' })).toBeNull();
    expect(rateReloadReason(a, p, { mode: 'manual' })).toBe('pair');
    expect(rateReloadReason(a, { ...a })).toBeNull();
    expect(rateReloadReason(a, { pair: '', date: 'x' })).toBeNull();
  });

  it('гонки: применяется только ответ на последний запрос', () => {
    const gate = createRequestGate();
    const first = gate.start(); // курс на 02.11
    const second = gate.start(); // быстро сменили дату на 03.11
    expect(gate.isLatest(first)).toBe(false);
    expect(gate.isLatest(second)).toBe(true);
    gate.cancel(); // пара стала одной валютой — ждать нечего
    expect(gate.isLatest(second)).toBe(false);
  });

  it('shortDate', () => {
    expect(shortDate('2026-11-02')).toBe('02.11');
    expect(shortDate('')).toBe('');
  });
});

describe('шаблон', () => {
  it('сумма шаблона пересчитывает сумму в валюте кошелька, а не курс', () => {
    let s = applyRate(initialState(), 420, EUR_AMD);
    s = editField(s, 'out', '10', EUR_AMD);
    s = editField(s, 'in', '4300', EUR_AMD); // курс пересчитан → manual, in свежее всех
    s = setMainAmount(s, '12', EUR_AMD);
    expect(s.out).toBe('12');
    expect(s.in).toBe('5160'); // по прежнему курсу, до подгрузки рыночного
    // следом — рыночный курс на дату формы, режим auto
    s = applyRate(s, 420, EUR_AMD, { rateDate: '2026-12-02' });
    expect(s).toMatchObject({ out: '12', in: '5040', mode: 'auto' });
  });
});

describe('замок курса', () => {
  const cur = { from: 'EUR', to: 'RUB' };
  const base = () => ({ ...initialState(), out: '100', in: '9000', rate: '90', k: 90 });

  it('закреплён: суммы считаются друг из друга', () => {
    expect(lockedCalcField('out', true)).toBe('in');
    expect(lockedCalcField('in', true)).toBe('out');
    expect(lockedCalcField('rate', true)).toBe('in');
    let s = { ...base(), order: lockedOrder('in', true) };
    s = editField(s, 'in', '9200', cur);
    expect(s.rate).toBe('90');
    expect(Number(s.out)).toBeCloseTo(102.22, 2);
  });

  it('открыт: правка суммы пересчитывает курс', () => {
    expect(lockedCalcField('out', false)).toBe('rate');
    expect(lockedCalcField('in', false)).toBe('rate');
    let s = { ...base(), order: lockedOrder('in', false) };
    s = editField(s, 'in', '9200', cur);
    expect(s.out).toBe('100');
    expect(Number(s.rate)).toBeCloseTo(92, 6);
  });
});
