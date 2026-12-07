// Проценты на балансе: процент ⇄ «станет». Начисление/списание считается от
// баланса на дату (base) — по модулю, как accrueInterest в AppContext.

// Баланс после начисления/списания percent процентов.
export function interestResult(base, percent, mode) {
  const amount = Math.abs((base * (Number(percent) || 0)) / 100);
  return base + (mode === 'subtract' ? -amount : amount);
}

// Обратно: какой процент и в какую сторону дают баланс result. null — от
// нулевого баланса процент не посчитать.
export function percentFromResult(base, result) {
  if (!Number.isFinite(base) || !Number.isFinite(result) || Math.abs(base) < 0.005) return null;
  const delta = result - base;
  return {
    percent: Number(((Math.abs(delta) / Math.abs(base)) * 100).toFixed(10)),
    mode: delta < 0 ? 'subtract' : 'add',
  };
}
