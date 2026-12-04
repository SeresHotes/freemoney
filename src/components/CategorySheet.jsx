import BottomSheet from './BottomSheet';
import CategoryBars from './CategoryBars';
import CategoryIcon from './CategoryIcon';
import { dateLabel, dayLabel } from '../utils/format';

// Шторка «почему так много» с главной: категория за период против прошлых
// периодов, все её операции (прокручиваются, сначала крупные) и переходы в операции и статистику.
// Тап по столбику — операции за этот месяц (год); ещё раз — обратно к периоду главной.
// cat: { name, icon, color }; insight — categoryInsight(...).
export default function CategorySheet({ cat, insight, period, title, formatValue, onClose, onPick, onOps, onStats, onOpen }) {
  const { at, total, ops, bars, avg, trend } = insight;
  const color = cat.color || 'var(--accent)';
  const round = (v) => formatValue(Math.round(v));
  const note = trend === 'same' ? 'как обычно'
    : trend ? `на ${round(Math.abs(total - avg))} ${trend === 'more' ? 'больше' : 'меньше'} обычного`
      : avg > 0 ? `обычно ${round(avg)} за ${period === 'month' ? 'месяц' : 'год'}` : '';
  const header = (
    <>
      <div className="cat-sheet__head">
        <span className="cat-sheet__icon"><CategoryIcon icon={cat.icon} color={cat.color} /></span>
        <div className="cat-sheet__info">
          <div className="cat-sheet__name">{cat.name}</div>
        </div>
        <strong className="cat-sheet__sum">{formatValue(total)}</strong>
      </div>
      {note && <div className="muted cat-sheet__note">{note}</div>}
    </>
  );
  return (
    <BottomSheet title={title} onClose={onClose} full header={header}>
      {bars.length > 1 && (
        <CategoryBars
          key={cat.name}
          bars={bars}
          byMonth={period === 'month'}
          color={color}
          onPick={(key) => onPick(key === at ? '' : key)}
        />
      )}
      {ops.length > 0 && <div className="muted cat-sheet__title">Операции, сначала крупные</div>}
      {/* прокручиваются только операции; другой столбик — список с начала */}
      <div className="cat-sheet__body" key={at}>
        <div className="cat-sheet__ops">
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
