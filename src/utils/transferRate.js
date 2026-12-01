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
//   самый свежий (подставлен из текущего курса), суммы — старее.

export const FIELDS = ['out', 'rate', 'in'];
export const INITIAL_ORDER = ['in', 'out', 'rate'];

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
  return { ...state, k: rate, rate: formatRate(state.inverted ? 1 / rate : rate) };
}

// Пользователь правит поле `field` значением `value`. cur = { from, to } — коды
// валют источника и получателя (для округления сумм).
export function editField(state, field, value, cur, exactRate) {
  const target = targetFor(state.order, field);
  const next = { ...state, [field]: value, order: touch(state.order, field) };
  if (field === 'rate') next.k = exactRate ?? rateFromText(value, state.inverted);
  return recompute(next, target, cur);
}

// Поставить курс k (in за 1 out) — как правку курса: «Восстановить курс» или
// подгруженный рыночный курс. resetDirection — выбрать удобное направление заново
// (при смене пары валют).
export function applyRate(state, k, cur, { resetDirection = false } = {}) {
  if (!Number.isFinite(k) || k <= 0) return state;
  const inverted = resetDirection ? preferInverted(k) : state.inverted;
  return editField({ ...state, inverted }, 'rate', formatRate(inverted ? 1 / k : k), cur, k);
}

// Перевернуть направление курса. Это не правка — очередь не меняется.
export function flipRate(state) {
  const inverted = !state.inverted;
  return { ...state, inverted, rate: state.k == null ? state.rate : formatRate(inverted ? 1 / state.k : state.k) };
}

// Пустая форма нового перевода.
export function initialState() {
  return { out: '', rate: '', in: '', k: null, inverted: false, order: [...INITIAL_ORDER] };
}

// Форма из сохранённого перевода: суммы ног, курс = зачисление / списание.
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
  };
}
