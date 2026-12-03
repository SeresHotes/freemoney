import { Suspense, lazy } from 'react';
import { BALANCE_SPANS, seriesDelta } from '../utils/balanceSeries';

// recharts — отдельным чанком; место под график держим сразу, чтобы не прыгало.
const BalanceChart = lazy(() => import('./BalanceChart'));

// Изменение за период + график баланса + выбор периода.
export default function BalanceHistory({ data, formatValue, span, onSpan, height = 150 }) {
  const delta = seriesDelta(data);
  return (
    <div className="balance-history">
      <div className="muted">
        {delta === 0 ? 'Без изменений' : `${delta > 0 ? '↑ +' : '↓ −'}${formatValue(Math.abs(delta))}`} {BALANCE_SPANS[span].title}
      </div>
      <div className="balance-history__chart" style={{ height }}>
        <Suspense fallback={null}>
          <BalanceChart data={data} formatValue={formatValue} height={height} />
        </Suspense>
      </div>
      <div className="seg balance-history__spans" role="radiogroup" aria-label="Период графика">
        {Object.entries(BALANCE_SPANS).map(([key, s]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={key === span}
            aria-label={s.title}
            className={`seg__btn${key === span ? ' seg__btn--active' : ''}`}
            onClick={() => onSpan(key)}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
