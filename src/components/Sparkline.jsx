import { thinSeries } from '../utils/balanceSeries';

const W = 60;
const H = 26;
const PAD = 3;

// Мини-линия баланса в строке кошелька (без осей — только форма; сама сумма рядом).
export default function Sparkline({ data }) {
  const values = thinSeries(data, 60).map((p) => p.value);
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const points = values.map((v, i) => [
    PAD + (i / (values.length - 1)) * (W - 2 * PAD),
    range ? H - PAD - ((v - min) / range) * (H - 2 * PAD) : H / 2,
  ]);
  const [x, y] = points[points.length - 1];
  return (
    <svg className="sparkline" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline points={points.map((p) => p.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <circle cx={x} cy={y} r="2.5" fill="currentColor" />
    </svg>
  );
}
