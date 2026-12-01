import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedLatest, getLatestRates, getRate, getRateInfo, getRatesMap, toBaseAmount } from './rates';
import { todayIso } from '../utils/format';

// Простой localStorage для node-окружения тестов.
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

describe('getLatestRates', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('офлайн — отдаёт последние сохранённые курсы с их датой', async () => {
    localStorage.setItem('freemoney:rates:latest:rub', JSON.stringify({ date: '2026-09-28', map: { usd: 0.0125 } }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await getLatestRates('RUB')).toEqual({ date: '2026-09-28', map: { usd: 0.0125 } });
  });

  it('офлайн без кэша — null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await getLatestRates('RUB')).toBeNull();
  });

  it('онлайн — сохраняет свежие курсы, повторно сеть не дёргает', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rub: { usd: 0.012 } }) });
    vi.stubGlobal('fetch', fetch);
    expect(await getLatestRates('RUB')).toEqual({ date: todayIso(), map: { usd: 0.012 } });
    expect(await getLatestRates('RUB')).toEqual({ date: todayIso(), map: { usd: 0.012 } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('понимает старый формат кэша (курсы под датой) — берёт самый свежий', () => {
    localStorage.setItem('freemoney:rates:2026-09-01:rub', JSON.stringify({ usd: 0.011 }));
    localStorage.setItem('freemoney:rates:2026-09-20:rub', JSON.stringify({ usd: 0.012 }));
    localStorage.setItem('freemoney:rates:2026-09-25:usd', JSON.stringify({ rub: 80 }));
    expect(getCachedLatest('RUB')).toEqual({ date: '2026-09-20', map: { usd: 0.012 } });
  });
});

describe('getRatesMap / getRate', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Ответ API по url: архив по дате или «latest».
  const api = (byDate) => vi.fn(async (url) => {
    const date = /@([^/]+)\/v1|\/\/([^.]+)\.currency-api/.exec(url);
    const key = date[1] || date[2];
    return byDate[key] ? { ok: true, json: async () => byDate[key] } : { ok: false };
  });

  it('сегодняшняя дата — текущие курсы (архива на сегодня ещё может не быть)', async () => {
    const fetch = api({ latest: { usd: { eur: 0.9 } } });
    vi.stubGlobal('fetch', fetch);
    expect(await getRate('USD', 'EUR', todayIso())).toBe(0.9);
    expect(fetch.mock.calls.every(([u]) => u.includes('latest'))).toBe(true);
  });

  it('будущая дата — текущие курсы', async () => {
    vi.stubGlobal('fetch', api({ latest: { usd: { eur: 0.9 } } }));
    expect(await getRate('USD', 'EUR', '2999-01-01')).toBe(0.9);
  });

  it('прошлая дата — исторический курс, кэшируется', async () => {
    const fetch = api({ '2026-01-10': { usd: { eur: 0.8 } }, latest: { usd: { eur: 0.9 } } });
    vi.stubGlobal('fetch', fetch);
    expect(await getRate('USD', 'EUR', '2026-01-10')).toBe(0.8);
    expect(await getRate('USD', 'EUR', '2026-01-10')).toBe(0.8);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('архива на прошлую дату нет (офлайн) — последние сохранённые текущие', async () => {
    localStorage.setItem('freemoney:rates:latest:usd', JSON.stringify({ date: todayIso(), map: { eur: 0.9 } }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await getRatesMap('USD', '2026-01-10')).toEqual({ eur: 0.9 });
  });

  it('коды без учёта регистра; одна валюта — 1', async () => {
    vi.stubGlobal('fetch', api({ latest: { usd: { eur: 0.9 } } }));
    expect(await getRate('usd', 'EUR')).toBe(0.9);
    expect(await getRate('USD', 'usd')).toBe(1);
  });

  it('курса нет — null, а не 1:1', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await getRate('USD', 'EUR')).toBeNull();
    expect(await getRate('USD', '')).toBeNull();
    vi.stubGlobal('fetch', api({ latest: { usd: { eur: 0 } } }));
    expect(await getRate('USD', 'EUR')).toBeNull();
  });
});

describe('toBaseAmount', () => {
  const map = { usd: 0.0125, eur: 0.01 };
  it('делит на курс базы', () => {
    expect(toBaseAmount(10, 'USD', 'RUB', map)).toBe(800);
    expect(toBaseAmount(-10, 'eur', 'RUB', map)).toBe(-1000);
  });
  it('та же валюта (любой регистр) — без пересчёта, даже без курсов', () => {
    expect(toBaseAmount(10, 'rub', 'RUB', null)).toBe(10);
  });
  it('курса нет — null (не 1:1)', () => {
    expect(toBaseAmount(10, 'GBP', 'RUB', map)).toBeNull();
    expect(toBaseAmount(10, 'USD', 'RUB', null)).toBeNull();
    expect(toBaseAmount(10, 'USD', 'RUB', { usd: 0 })).toBeNull();
  });
});

describe('getRateInfo — день курса', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('архив — запрошенная дата; текущие — дата из ответа; фолбэк — день текущих', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('2026-01-10')) return { ok: true, json: async () => ({ date: '2026-01-10', usd: { eur: 0.8 } }) };
      if (url.includes('latest')) return { ok: true, json: async () => ({ date: '2026-12-01', usd: { eur: 0.9 } }) };
      return { ok: false };
    }));
    expect(await getRateInfo('USD', 'EUR', '2026-01-10')).toEqual({ rate: 0.8, date: '2026-01-10' });
    expect(await getRateInfo('USD', 'EUR', todayIso())).toEqual({ rate: 0.9, date: '2026-12-01' });
    expect(await getRateInfo('USD', 'EUR', '2026-01-11')).toEqual({ rate: 0.9, date: '2026-12-01' });
    expect(await getRateInfo('USD', 'usd')).toEqual({ rate: 1, date: null });
  });
});
