import BottomSheet from './BottomSheet';
import CategoryIcon from './CategoryIcon';
import { compactNumber, dateLabel, dayLabel, monthLabel } from '../utils/format';

// Шторка «почему так много» с главной: категория за период против прошлых
// периодов, все её операции (прокручиваются, сначала крупные) и переходы в операции и статистику.
// Тап по столбику — операции за этот месяц (год); ещё раз — обратно к периоду главной.
// cat: { name, icon, color }; insight — categoryInsight(...).
export default function CategorySheet({ cat, insight, period, title, formatValue, onClose, onPick, onOps, onStats, onOpen }) {
  const { at, total, ops, bars, avg, trend } = insight;
  const max = Math.max(...bars.map((b) => b.value), 1);
  const color = cat.color || 'var(--accent)';
  // высота списка — по самому длинному периоду: шторка не прыгает под пальцем,
  // когда переключаешь столбики
  const rows = Math.min(8, Math.max(...bars.map((b) => b.count)));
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
        </div>
        <strong className="cat-sheet__sum">{formatValue(total)}</strong>
      </div>
      {note && <div className="muted cat-sheet__note">{note}</div>}
      {bars.length > 1 && (
        <div className="cat-sheet__bars">
          {bars.map((b) => (
            <button
              key={b.key}
              className={`cat-sheet__col${b.selected ? ' is-selected' : ''}`}
              aria-pressed={b.selected}
              onClick={() => onPick(b.key === at ? '' : b.key)}
            >
              <span>{compactNumber(b.value)}</span>
              <span className="cat-sheet__bar" style={{ height: `${Math.max(2, (Math.max(0, b.value) / max) * 64)}px`, background: color }} />
              <span>{period === 'month' ? monthLabel(b.key).slice(0, 3) : b.key}</span>
            </button>
          ))}
        </div>
      )}
      {ops.length > 0 && <div className="muted cat-sheet__title">Операции, сначала крупные</div>}
      {/* прокручиваются только операции; другой столбик — список с начала */}
      <div className="cat-sheet__body" key={at}>
        <div className="cat-sheet__ops" style={{ minHeight: `${rows * 2.75}rem` }}>
          {ops.length === 0 && <p className="muted">Операций нет</p>}
          {ops.map(({ t, value }) => (
            <button key={t.id} className="cat-sheet__op" onClick={() => onOpen(t)}>
              <span className="muted">{period === 'all' ? dateLabel(t.date) : dayLabel(t.date)}</span>
              <span className="cat-sheet__op-note">{t.note || t.wallet}</span>
              <strong>{formatValue(value)}</strong>
            </button>
          ))}
        </div>
      </div>
      <div className="cat-sheet__actions">
        <button className="btn" onClick={onOps}>Операции · {ops.length}</button>
        <button className="btn btn--primary" onClick={onStats}>Статистика</button>
      </div>
    </BottomSheet>
  );
}
