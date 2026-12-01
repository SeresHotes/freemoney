// Калькулятор для полей суммы: «1200 + 350,5», «3 × 450», «(1000 − 120) / 2».
// Свой небольшой парсер (рекурсивный спуск) — без eval.
//
// Грамматика:
//   expr   := term (('+' | '-') term)*
//   term   := factor (('*' | '/') factor)*
//   factor := ('+' | '-') factor | number | '(' expr ')'
//
// Ввод «прощающий» — пока человек набирает, выражение часто недописано:
// висящий в конце оператор («100+») отбрасывается, незакрытые скобки
// закрываются. Мусор и деление на ноль дают null — форма просто не получит
// числа, но не сломается.

// Варианты написания операторов: ASCII, типографские (− × ÷) и привычные
// с клавиатуры (x, х, :). Пробелы (в т.ч. неразрывные) игнорируются.
const OPS = {
  '+': '+',
  '-': '-', '−': '-', '–': '-', '—': '-',
  '*': '*', '×': '*', '·': '*', 'x': '*', 'X': '*', 'х': '*', 'Х': '*',
  '/': '/', '÷': '/', ':': '/',
};
const SPACE = /[\s  ]/;

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (SPACE.test(ch)) { i += 1; continue; }
    if (/[0-9.,]/.test(ch)) {
      let num = '';
      // Пробелы внутри числа («1 000») — разделители разрядов, пропускаем.
      while (i < text.length && (/[0-9.,]/.test(text[i]) || (SPACE.test(text[i]) && /[0-9]/.test(text[i + 1] || '')))) {
        if (!SPACE.test(text[i])) num += text[i];
        i += 1;
      }
      const norm = num.replace(',', '.');
      // Больше одной десятичной точки, «.» без цифр — мусор.
      if (/[.,].*[.,]/.test(num) || !/[0-9]/.test(num)) return null;
      tokens.push({ type: 'num', value: Number(norm) });
      continue;
    }
    if (OPS[ch]) { tokens.push({ type: 'op', value: OPS[ch] }); i += 1; continue; }
    if (ch === '(' || ch === ')') { tokens.push({ type: ch }); i += 1; continue; }
    return null;
  }
  return tokens;
}

// Подчищаем недописанный хвост: висящие операторы и «(» в конце.
function trimTail(tokens) {
  const out = [...tokens];
  while (out.length && (out[out.length - 1].type === 'op' || out[out.length - 1].type === '(')) out.pop();
  return out;
}

function parse(tokens) {
  let pos = 0;
  const peek = () => tokens[pos];

  function expr() {
    let left = term();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = tokens[pos++].value;
      const right = term();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function term() {
    let left = factor();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = tokens[pos++].value;
      const right = factor();
      if (op === '/' && right === 0) throw new Error('div0');
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }
  function factor() {
    const t = tokens[pos++];
    if (!t) throw new Error('eof');
    if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
      const v = factor();
      return t.value === '-' ? -v : v;
    }
    if (t.type === 'num') return t.value;
    if (t.type === '(') {
      const v = expr();
      // Незакрытую скобку прощаем — закроется сама в конце ввода.
      if (peek()?.type === ')') pos += 1;
      else if (peek()) throw new Error('paren');
      return v;
    }
    throw new Error('unexpected');
  }

  const value = expr();
  if (pos !== tokens.length) throw new Error('trailing');
  return value;
}

// Значение выражения или null (пусто, мусор, деление на ноль).
export function evaluate(text) {
  if (text == null) return null;
  const tokens = tokenize(String(text));
  if (!tokens) return null;
  const trimmed = trimTail(tokens);
  if (!trimmed.length) return null;
  try {
    const v = parse(trimmed);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

// Похоже ли на выражение (а не на обычное число, возможно со знаком минус)?
// Простую сумму поле передаёт в форму как есть — поведение не меняется.
export function isExpression(text) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  return !/^[-−]?[0-9.,\s  ]*$/.test(s);
}

// Результат для формы: до копеек, без хвостовых нулей, точка — десятичный разделитель.
export function formatResult(n) {
  if (n == null || !Number.isFinite(n)) return '';
  const r = Number(n.toFixed(2));
  return String(Object.is(r, -0) ? 0 : r);
}

// Красивая запись числа для подсказок «= 1 234,5».
export function prettyNumber(n) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(n);
}
