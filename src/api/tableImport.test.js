import { describe, it, expect } from 'vitest';
import { parseTableRows, planTableImport } from './tableImport';

const current = (wallets) => ({ wallets, categories: [], tags: [], transactions: [] });
const plan = (rows, wallets) => planTableImport(parseTableRows(rows).records, current(wallets), 'RUB');

describe('planTableImport — переводы между валютами', () => {
  const wallets = [{ name: 'Карта', currency: 'RUB' }, { name: 'Доллары', currency: 'USD' }];
  const head = ['date', 'wallet', 'amount', 'transfer_to', 'transfer_amount'];

  it('без transfer_amount при разных валютах — ошибка строки, а не зачисление 1:1', () => {
    const p = plan([head, ['2026-09-01', 'Карта', '-8000', 'Доллары', '']], wallets);
    expect(p.transactions).toHaveLength(0);
    expect(p.problems[0].reason).toMatch(/transfer_amount/);
  });

  it('с transfer_amount — зачисляется указанная сумма', () => {
    const p = plan([head, ['2026-09-01', 'Карта', '-8000', 'Доллары', '100']], wallets);
    expect(p.problems).toHaveLength(0);
    const legIn = p.transactions.find((t) => t.wallet === 'Доллары');
    expect(legIn).toMatchObject({ amount: 100, currency: 'USD' });
  });

  it('одна валюта — сумма зачисления по умолчанию равна списанию', () => {
    const p = plan([head, ['2026-09-01', 'Карта', '-500', 'Наличные', '']], [...wallets, { name: 'Наличные', currency: 'RUB' }]);
    expect(p.problems).toHaveLength(0);
    expect(p.transactions.find((t) => t.wallet === 'Наличные').amount).toBe(500);
  });
});
