import BottomSheet from './BottomSheet';
import CategoryIcon from './CategoryIcon';
import { compactNumber, dateLabel, dayLabel, monthLabel } from '../utils/format';

// Шторка «почему так много» с главной: категория за период против прошлых
// периодов, крупнейшие траты и переходы в операции и статистику.
// cat: { name, icon, color }; insight — categoryInsight(...).
export default function CategorySheet({ cat, insight, period, title, formatValue, onClose, onOps, onStats, onOpen }) {
  const { total, count, top, bars, avg, trend } = insight;
  const max = Math.max(...bars.map((b) => b.value), 1);
  const color = cat.color || 'var(--accent)';
  const round = (v) => formatValue(Math.round(v));
  const note = trend === 'same' ? 'как обычно'
    : trend ? `на ${round(Math.abs(total - avg))} ${trend === 'more' ? 'больше' : 'меньше'} обычного`
      : avg > 0 ? `обычно ${round(avg)} за ${period === 'month' ? 'месяц' : 'год'}` : '';
  return (
    <BottomSheet title={title} onClose={onClose}>
      <div className="cat-sheet__head">
        <span className="cat-sheet__icon"><CategoryIcon icon={cat.icon} color={cat.color} /></span>
        <div className="cat-sheet__info">
          <div className="cat-sheet__name">{cat.name}</div>
          {note && <div className="muted cat-sheet__note">{note}</div>}
        </div>
        <strong className="cat-sheet__sum">{formatValue(total)}</strong>
      </div>
      <div className="cat-sheet__body">
        {bars.length > 1 && (
          <div className="cat-sheet__bars">
            {bars.map((b) => (
              <div key={b.key} className={`cat-sheet__col${b.current ? ' is-current' : ''}`}>
                <span>{compactNumber(b.value)}</span>
                <span className="cat-sheet__bar" style={{ height: `${Math.max(2, (Math.max(0, b.value) / max) * 64)}px`, background: color }} />
                <span>{period === 'month' ? monthLabel(b.key).slice(0, 3) : b.key}</span>
              </div>
            ))}
          </div>
        )}
        {top.length > 0 && <div className="muted cat-sheet__title">Самые крупные</div>}
        {top.map(({ t, value }) => (
          <button key={t.id} className="cat-sheet__op" onClick={() => onOpen(t)}>
            <span className="muted">{period === 'all' ? dateLabel(t.date) : dayLabel(t.date)}</span>
            <span className="cat-sheet__op-note">{t.note || t.wallet}</span>
            <strong>{formatValue(value)}</strong>
          </button>
        ))}
      </div>
      <div className="cat-sheet__actions">
        <button className="btn" onClick={onOps}>Операции · {count}</button>
        <button className="btn btn--primary" onClick={onStats}>Статистика</button>
      </div>
    </BottomSheet>
  );
}
