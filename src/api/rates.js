// Курсы валют через бесплатный currency-api (fawazahmed0), без ключа и с CORS.
// Исторические курсы (по дате) кэшируются навсегда. Текущие — одна запись
// «последние известные курсы» на базовую валюту: свежие раз в день, а без сети
// (или пока идёт запрос) работаем на последних сохранённых — офлайн суммы в
// других валютах не пропадают.

import { todayIso } from '../utils/format';

const LS_PREFIX = 'freemoney:rates:';

const PRIMARY = (base, date) =>
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/${base}.json`;
const FALLBACK = (base, date) =>
  `https://${date}.currency-api.pages.dev/v1/currencies/${base}.json`;

function cacheKey(base, date) {
  return `${LS_PREFIX}${date}:${base}`;
}

function readCache(base, date) {
  try {
    const raw = localStorage.getItem(cacheKey(base, date));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(base, date, map) {
  try {
    localStorage.setItem(cacheKey(base, date), JSON.stringify(map));
  } catch {
    /* переполнение/недоступность — не критично */
  }
}

const latestKey = (base) => `${LS_PREFIX}latest:${base}`;

// Последние сохранённые текущие курсы: { date: 'YYYY-MM-DD', map } или null.
// Для обратной совместимости смотрит и старые записи «по дате» (раньше текущие
// курсы кэшировались под сегодняшней датой) — берёт самую свежую.
export function getCachedLatest(base) {
  const lower = base.toLowerCase();
  try {
    const raw = localStorage.getItem(latestKey(lower));
    if (raw) return JSON.parse(raw);
    let best = null;
    const today = todayIso();
    for (let i = 0; i < localStorage.length; i++) {
      const m = /^freemoney:rates:(\d{4}-\d{2}-\d{2}):(.+)$/.exec(localStorage.key(i) || '');
      if (m && m[2] === lower && m[1] <= today && (!best || m[1] > best)) best = m[1];
    }
    return best ? { date: best, map: readCache(lower, best) } : null;
  } catch {
    return null;
  }
}

// Курсы с сервера: { map, date } — date из ответа (на какой день курсы; у
// «latest» это может быть вчера), если сервер её прислал. null — не достали.
async function fetchRates(lower, date) {
  for (const url of [PRIMARY(lower, date), FALLBACK(lower, date)]) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data[lower]) return { map: data[lower], date: typeof data.date === 'string' ? data.date : undefined };
    } catch {
      /* пробуем следующий источник */
    }
  }
  return null;
}

async function fetchMap(lower, date) {
  return (await fetchRates(lower, date))?.map ?? null;
}

// Текущие курсы: { date, map, rateDate? }. Сегодняшние — из кэша; иначе запрос,
// а при сбое — последние сохранённые (могут быть старыми; date это показывает).
// date — когда курсы скачаны, rateDate — на какой день они (из ответа сервера).
// null — курсов нет вообще (ни сети, ни кэша).
export async function getLatestRates(base) {
  const lower = base.toLowerCase();
  const cached = getCachedLatest(lower);
  const today = todayIso();
  if (cached?.map && cached.date === today) return cached;
  const got = await fetchRates(lower, 'latest');
  if (got) {
    const fresh = { date: today, map: got.map, ...(got.date ? { rateDate: got.date } : {}) };
    try {
      localStorage.setItem(latestKey(lower), JSON.stringify(fresh));
    } catch {
      /* переполнение/недоступность — не критично */
    }
    return fresh;
  }
  return cached?.map ? cached : null;
}

// Карта курсов на дату с днём, на который они на самом деле: { map, date } либо
// null при сбое. date === 'latest' | 'YYYY-MM-DD'.
// Сегодня и будущие даты — это текущие курсы: архивной версии на сегодня ещё
// может не быть (публикуется раз в сутки), а на будущее её нет никогда. Если
// архивный курс на прошлую дату не достать (нет сети) — берём текущие, чтобы
// операция не осталась вовсе без курса (date тогда — их день, а не запрошенный).
export async function getRatesInfo(base, date = 'latest') {
  const lower = base.toLowerCase();
  const latest = async () => {
    const l = await getLatestRates(lower);
    return l?.map ? { map: l.map, date: l.rateDate || l.date } : null;
  };
  if (date === 'latest' || !date || date >= todayIso()) return latest();
  const cached = readCache(lower, date);
  if (cached) return { map: cached, date };
  const map = await fetchMap(lower, date);
  if (map) {
    writeCache(lower, date, map);
    return { map, date };
  }
  return latest();
}

// Карта курсов { код: курс } для базовой валюты на дату (или на сегодня) либо
// null при сбое. См. getRatesInfo.
export async function getRatesMap(base, date = 'latest') {
  return (await getRatesInfo(base, date))?.map ?? null;
}

// Курс с днём, на который он: { rate, date } (date — null для одной валюты)
// либо null, если курс неизвестен.
export async function getRateInfo(from, to, date = 'latest') {
  if (!from || !to) return null;
  if (from.toLowerCase() === to.toLowerCase()) return { rate: 1, date: null };
  const info = await getRatesInfo(from, date);
  const rate = info?.map?.[to.toLowerCase()];
  return typeof rate === 'number' && rate > 0 ? { rate, date: info.date } : null;
}

// Курс: сколько единиц `to` за 1 единицу `from` на дату. Коды валют — без учёта
// регистра. null — курс неизвестен (никогда не 1:1 «по умолчанию»).
export async function getRate(from, to, date = 'latest') {
  return (await getRateInfo(from, to, date))?.rate ?? null;
}

// Конвертация суммы. Возвращает null, если курс недоступен.
export async function convert(amount, from, to, date = 'latest') {
  const rate = await getRate(from, to, date);
  return rate == null ? null : amount * rate;
}

// Перевод суммы в базовую валюту по карте текущих курсов базовой валюты
// ({ код: сколько единиц кода за 1 единицу базы }). null — курса нет.
export function toBaseAmount(amount, cur, base, ratesMap) {
  if (!cur || !base || cur.toLowerCase() === base.toLowerCase()) return amount;
  const rate = ratesMap?.[cur.toLowerCase()];
  if (typeof rate !== 'number' || !(rate > 0)) return null;
  return amount / rate;
}
