import { AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { compactNumber, dateLabel, dayLabel } from '../utils/format';
import { thinSeries } from '../utils/balanceSeries';

const TICK = { fill: '#94a3b8', fontSize: 11 };
const fullNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

// «окт. 26» — подпись оси на длинных периодах.
function monthTick(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `${new Date(y, m - 1, 1).toLocaleDateString('ru-RU', { month: 'short' })} ${String(y).slice(2)}`;
}

// Линия баланса по дням. data: [{ date, value }] (utils/balanceSeries.js).
// Тянет recharts — подключать через lazy().
export default function BalanceChart({ data, formatValue, height }) {
  const points = thinSeries(data, 370);
  const values = points.map((p) => p.value);
  const range = Math.max(...values) - Math.min(...values);
  // При малом размахе «18 тыс.» повторилось бы на всех делениях — пишем целиком.
  const formatAxis = range < 1000 ? (v) => fullNumber.format(v) : compactNumber;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
        <XAxis
          dataKey="date"
          tick={TICK}
          tickLine={false}
          axisLine={false}
          minTickGap={36}
          tickFormatter={data.length > 100 ? monthTick : dayLabel}
        />
        <YAxis tick={TICK} tickLine={false} axisLine={false} width={62} tickCount={4} domain={['auto', 'auto']} tickFormatter={formatAxis} />
        <Tooltip
          formatter={(v) => [formatValue(v), 'Баланс']}
          separator=": "
          labelFormatter={dateLabel}
          isAnimationActive={false}
          contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8 }}
          labelStyle={{ color: '#94a3b8' }}
          itemStyle={{ color: '#f1f5f9' }}
        />
        <Area
          dataKey="value"
          type="linear"
          stroke="#60a5fa"
          strokeWidth={2}
          fill="#60a5fa"
          fillOpacity={0.12}
          baseValue="dataMin"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
