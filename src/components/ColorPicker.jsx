import { GRAY_COLORS, HUE_COLORS, PALETTE_COLUMNS, nearestColor } from '../utils/categoryColors';

// Палитра цветов категории (раскрывается по квадратику-кнопке с текущим цветом):
// тона и отдельно серая шкала. Цвет не из палитры (выбран до её смены) отмечается
// ближайшим.
export default function ColorPicker({ value, onChange }) {
  const marked = nearestColor(value);
  return (
    <div className="color-palette" role="listbox" aria-label="Палитра">
      {[HUE_COLORS, GRAY_COLORS].map((colors, i) => (
        <div key={i} className="color-palette__grid" style={{ gridTemplateColumns: `repeat(${PALETTE_COLUMNS}, 1fr)` }}>
          {colors.map((c) => (
            <button
              key={c}
              type="button"
              role="option"
              aria-label={c}
              aria-selected={c === marked}
              className={`color-palette__item${c === marked ? ' color-palette__item--active' : ''}`}
              style={{ background: c }}
              onClick={() => onChange(c)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
