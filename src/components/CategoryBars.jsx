import { useLayoutEffect, useRef, useState } from 'react';
import { compactNumber, monthLabel } from '../utils/format';
import { lowContrast } from '../utils/categoryColors';

const BAR_H = 64; // px, высота самого высокого столбика на виду

// Столбики категории по месяцам (byMonth) или годам. Не поместились все —
// пролистываются вбок (пальцем, колёсиком мыши), открываются на выбранном; край
// соседнего столбика выглядывает — видно, что есть ещё. Высота — относительно
// самого большого из тех, что на виду: давний рекорд не сплющивает остальные.
// bars: [{ key, value, selected }]; onPick(key).
export default function CategoryBars({ bars, byMonth, color, onPick }) {
  const ref = useRef(null);
  const [view, setView] = useState([0, bars.length]); // столбики на виду: [с, до)

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    // на виду — те, у кого видна хотя бы половина
    const mids = [...el.children].map((c) => c.offsetLeft + c.offsetWidth / 2 - el.scrollLeft);
    const from = mids.findIndex((x) => x >= 0);
    const after = mids.findIndex((x) => x > el.clientWidth);
    const to = after < 0 ? mids.length : after;
    setView((v) => (v[0] === from && v[1] === to ? v : [from, to]));
  };

  // При открытии — к выбранному столбику; последний остаётся у правого края.
  useLayoutEffect(() => {
    const el = ref.current;
    const i = bars.findLastIndex((b) => b.selected);
    const col = el.children[i];
    el.scrollLeft = i === bars.length - 1 ? el.scrollWidth : col.offsetLeft - (el.clientWidth - col.offsetWidth) / 2;
    measure();
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault(); // не passive: обычное колёсико листает вбок
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', measure);
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', measure);
    };
  }, []);

  const max = Math.max(...bars.slice(...view).map((b) => b.value), 1);
  const years = new Set(bars.map((b) => b.key.slice(0, 4))).size > 1;
  // январь — с годом: по нему видно, до какого года долистали
  const label = (key) => {
    if (!byMonth) return key;
    const m = monthLabel(key).slice(0, 3);
    return years && key.endsWith('-01') ? `${m} ’${key.slice(2, 4)}` : m;
  };
  return (
    <div className="cat-sheet__bars" ref={ref} onScroll={measure}>
      {bars.map((b) => (
        <button
          key={b.key}
          className={`cat-sheet__col${b.selected ? ' is-selected' : ''}`}
          aria-pressed={b.selected}
          title={byMonth ? monthLabel(b.key) : b.key}
          onClick={() => onPick(b.key)}
        >
          <span>{compactNumber(b.value)}</span>
          <span
            className="cat-sheet__bar"
            style={{ height: `${Math.max(2, Math.min(1, Math.max(0, b.value) / max) * BAR_H)}px`, background: color, boxShadow: lowContrast(color) ? 'inset 0 0 0 1px var(--muted)' : undefined }}
          />
          <span>{label(b.key)}</span>
        </button>
      ))}
    </div>
  );
}
