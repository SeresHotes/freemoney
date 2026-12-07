// Перевод между валютами: три связанных поля — «Списать» (out, валюта источника),
// «Курс» (rate), «Зачислить» (in, валюта получателя). Правится любое; из двух
// других пересчитывается то, что правилось давнее всего (очередь по давности).
//
// Состояние — чистый объект, все функции его не мутируют:
//   { out, rate, in: string, k: number|null, inverted: boolean, order: string[] }
// - out / in / rate — текст полей как есть (пользователь может ввести «12,5»);
// - rate — курс в показываемом направлении: без inverted это «сколько валюты
//   получателя за 1 единицу источника» (in / out), с inverted — наоборот
//   (out / in). k — тот же курс числом (in за 1 out) без округления показа:
//   по нему идут расчёты, и переворот туда-обратно не копит ошибку. Направление выбирают так, чтобы число было ≥ 1 («1 USD = 92.5 RUB»,
//   а не «1 RUB = 0.0108 USD»), и его можно перевернуть кнопкой;
// - order — поля от самого давнего к самому свежему по правке. Изначально курс
//   самый свежий (подставлен из текущего курса), суммы — старее;
// - mode — откуда курс: 'auto' — рыночный на дату операции (следует за датой:
//   сменили дату — подгружается курс на неё), 'manual' — курс задан руками,
//   пересчитан из двух введённых сумм или взят из сохранённой операции (смена
//   даты его не трогает). «Восстановить курс» возвращает 'auto';
// - rateDate — на какой день рыночный курс ('YYYY-MM-DD'; может отличаться от
//   даты операции, если архива на неё нет) или null.

export const FIELDS = ['out', 'rate', 'in'];
export const INITIAL_ORDER = ['in', 'out', 'rate'];

// Замок курса (форма расхода/дохода): какое поле пересчитается при правке field.
//   курс закреплён — суммы считаются друг из друга (правка курса — сумма в
//   валюте кошелька);
//   курс открыт — правка суммы пересчитывает курс.
export function lockedCalcField(field, rateLocked) {
  if (field === 'rate') return 'in';
  if (!rateLocked) return 'rate';
  return field === 'out' ? 'in' : 'out';
}

// Очередь пересчёта, при которой правка field пересчитает lockedCalcField:
// пересчитывается давнее из двух других полей (targetFor), значит оно — первым.
export function lockedOrder(field, rateLocked) {
  const calc = lockedCalcField(field, rateLocked);
  return [calc, ...['out', 'rate', 'in'].filter((f) => f !== calc && f !== field), field];
}

// Число из текста поля: запятая как разделитель, пробелы игнорируются.
// Пустое/нечисловое/неположительное/бесконечное — null.
export function parsePositive(value) {
  const n = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'));
  if (!String(value ?? '').trim() || !Number.isFinite(n) || n <= 0) return null;
  return n;
}

// Сколько знаков после запятой у валюты (копейки/центы: 2, JPY: 0, KWD: 3).
export function currencyDecimals(code) {
  try {
    const d = new Intl.NumberFormat('en', { style: 'currency', currency: code })
      .resolvedOptions().maximumFractionDigits;
    return Number.isInteger(d) ? d : 2;
  } catch {
    return 2;
  }
}

// Без экспоненты и хвостовых нулей: 12.50 → «12.5», 1e-7 → «0.0000001».
function plain(n, maxDigits) {
  const s = String(n);
  if (!/e/i.test(s)) return s;
  return n.toFixed(maxDigits).replace(/\.?0+$/, '');
}

// Сумма, округлённая до точности валюты.
export function formatAmount(n, code) {
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = currencyDecimals(code);
  return plain(Number(n.toFixed(d)), d);
}

// Курс — 6 значащих цифр («92.5432», «0.0108123»).
export function formatRate(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  return plain(Number(n.toPrecision(6)), 12);
}

// Удобное направление для курса k (in за 1 out): переворачиваем, если k < 1.
export function preferInverted(k) {
  return Number.isFinite(k) && k > 0 && k < 1;
}

// Курс «in за 1 out» из текста поля (с учётом направления) или null.
function rateFromText(text, inverted) {
  const r = parsePositive(text);
  if (r == null) return null;
  return inverted ? 1 / r : r;
}

// Курс «in за 1 out» из состояния или null.
export function effectiveRate(state) {
  return state.k ?? null;
}

// Какое поле пересчитается при правке `field`: давнее из двух других.
export function targetFor(order, field) {
  return order.find((f) => f !== field);
}

// Поле в конец очереди (самое свежее).
function touch(order, field) {
  return [...order.filter((f) => f !== field), field];
}

// Пересчитать поле `target` из двух других. Если исходных данных не хватает
// (пусто/ноль), сумма очищается, а курс остаётся прежним — чтобы стирание
// цифры в сумме не теряло введённый курс.
function recompute(state, target, cur) {
  const out = parsePositive(state.out);
  const inc = parsePositive(state.in);
  const k = effectiveRate(state);
  if (target === 'in') {
    return { ...state, in: out != null && k != null ? formatAmount(out * k, cur.to) : '' };
  }
  if (target === 'out') {
    return { ...state, out: inc != null && k != null ? formatAmount(inc / k, cur.from) : '' };
  }
  if (out == null || inc == null) return state;
  const rate = inc / out;
  // Курс из двух введённых сумм — уже не рыночный: за датой не следует.
  return { ...state, k: rate, rate: formatRate(state.inverted ? 1 / rate : rate), mode: 'manual', rateDate: null };
}

// Пользователь правит поле `field` значением `value`. cur = { from, to } — коды
// валют источника и получателя (для округления сумм).
export function editField(state, field, value, cur, exactRate) {
  const target = targetFor(state.order, field);
  const next = { ...state, [field]: value, order: touch(state.order, field) };
  if (field === 'rate') {
    next.k = exactRate ?? rateFromText(value, state.inverted);
    next.mode = 'manual';
    next.rateDate = null;
  }
  return recompute(next, target, cur);
}

// Поставить рыночный курс k (in за 1 out) — как правку курса («Восстановить
// курс», подгруженный курс на дату/пару): пересчитается давнее из двух сумм, так
// что только что введённую сумму не затирает. Режим — 'auto', rateDate — день
// курса. resetDirection — выбрать удобное направление заново (смена пары валют).
export function applyRate(state, k, cur, { resetDirection = false, rateDate = null } = {}) {
  if (!Number.isFinite(k) || k <= 0) return state;
  const inverted = resetDirection ? preferInverted(k) : state.inverted;
  const next = editField({ ...state, inverted }, 'rate', formatRate(inverted ? 1 / k : k), cur, k);
  return { ...next, mode: 'auto', rateDate: rateDate || null };
}

// Подгруженный асинхронно рыночный курс. onlyIfAuto — курс грузился «сам» (смена
// даты/пары), и если пока он шёл, пользователь задал курс руками (или он
// пересчитался из сумм), ответ не применяем — ручной курс главнее.
export function applyLoadedRate(state, k, cur, { onlyIfAuto = false, ...opts } = {}) {
  if (onlyIfAuto && state.mode !== 'auto') return state;
  return applyRate(state, k, cur, opts);
}

// Почему перезагрузить курс: prev / next — { pair, date } прошлого и текущего
// рендера (prev === null — первый раз). 'pair' — сменилась пара валют (или
// форма только открылась): курс прежней пары не годится, ставим рыночный в любом
// режиме; 'date' — сменилась только дата: курс следует за ней лишь в режиме
// 'auto'; null — ничего не делать. keepFirstPair — форма правки: первая пара
// из сохранённой операции, её курс уже посчитан из сумм.
export function rateReloadReason(prev, next, { keepFirstPair = false, mode = 'auto' } = {}) {
  if (!next?.pair) return null;
  if (!prev) return keepFirstPair ? null : 'pair';
  if (prev.pair !== next.pair) return 'pair';
  if (prev.date !== next.date) return mode === 'auto' ? 'date' : null;
  return null;
}

// Очередь асинхронных запросов курса: применяем только ответ на последний
// запрос — быстрые смены даты/валют не дают старому ответу затереть свежий.
export function createRequestGate() {
  let last = 0;
  return {
    start: () => ++last,
    isLatest: (token) => token === last,
    cancel: () => { last++; },
  };
}

// 'YYYY-MM-DD' → 'ДД.ММ'.
export function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}.${m[2]}` : '';
}

// Подпись к курсу: «курс на ДД.ММ» (рыночный) или «вручную».
export function rateSourceLabel(state) {
  if (state.k == null) return '';
  if (state.mode === 'manual') return 'вручную';
  return state.rateDate ? `курс на ${shortDate(state.rateDate)}` : '';
}

// Перевернуть направление курса. Это не правка — очередь не меняется.
export function flipRate(state) {
  const inverted = !state.inverted;
  return { ...state, inverted, rate: state.k == null ? state.rate : formatRate(inverted ? 1 / state.k : state.k) };
}

// Задать главную сумму (out) заново — шаблон: пересчитается именно in (сумма
// в другой валюте), а не курс, даже если in правили недавно. Курс шаблон не
// задаёт — его следом ставит рыночный (applyRate).
export function setMainAmount(state, value, cur) {
  return editField({ ...state, order: [...INITIAL_ORDER] }, 'out', value, cur);
}

// Пустая форма нового перевода.
export function initialState() {
  return {
    out: '', rate: '', in: '', k: null, inverted: false, order: [...INITIAL_ORDER], mode: 'auto', rateDate: null,
  };
}

// Форма из сохранённого перевода: суммы ног, курс = зачисление / списание.
// Курс из сохранённых сумм — 'manual': смена даты при правке его не трогает.
export function stateFromLegs(amountOut, amountIn) {
  const out = Math.abs(Number(amountOut)) || 0;
  const inc = Math.abs(Number(amountIn)) || 0;
  const k = out > 0 && inc > 0 ? inc / out : null;
  const inverted = preferInverted(k);
  return {
    out: out > 0 ? plain(out, 12) : '',
    in: inc > 0 ? plain(inc, 12) : '',
    rate: k == null ? '' : formatRate(inverted ? 1 / k : k),
    k,
    inverted,
    order: [...INITIAL_ORDER],
    mode: k == null ? 'auto' : 'manual',
    rateDate: null,
  };
}
