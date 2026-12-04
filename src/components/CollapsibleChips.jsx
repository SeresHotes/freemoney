import { useLayoutEffect, useRef, useState } from 'react';
import { COLLAPSED_ROWS, visibleChips } from '../utils/chipRows';

// Чипы в несколько строк: сначала видно COLLAPSED_ROWS строк и «Ещё N», по тапу —
// всё. Выбранные видны и в свёрнутом виде.
//   items — [{ key, label }] в нужном порядке; selected — массив ключей;
//   chipClass — класс чипа (активный — с --active); lead — элемент перед чипами («Все»);
//   collapseOnPick — свернуть после выбора (когда выбирают одно).
// Скрытые чипы остаются в разметке (невидимые, вне потока): по ним меряется ширина.
export default function CollapsibleChips({ className, chipClass, items, selected, onPick, lead, collapseOnPick = false }) {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(null); // ключи по порядку; null — ещё не мерили
  const box = useRef(null);

  const measure = () => {
    const el = box.current;
    if (!el?.clientWidth) return;
    const widths = new Map();
    for (const chip of el.querySelectorAll('[data-chip]')) widths.set(chip.dataset.chip, chip.getBoundingClientRect().width);
    const leadEl = el.querySelector('[data-lead]');
    const next = visibleChips(items.map((i) => i.key), new Set(selected), (k) => widths.get(k) || 0, {
      rows: COLLAPSED_ROWS,
      more: el.querySelector('[data-more]').getBoundingClientRect().width,
      lead: leadEl ? [leadEl.getBoundingClientRect().width] : [],
      width: el.clientWidth,
      gap: parseFloat(getComputedStyle(el).columnGap) || 0,
    });
    setVisible((prev) => (prev && prev.length === next.length && prev.every((k, i) => k === next[i]) ? prev : next));
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;

  useLayoutEffect(() => { measureRef.current(); }, [items, selected, open]);
  // Свернули длинный список — он не должен остаться выше экрана.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open) box.current.scrollIntoView({ block: 'nearest' });
    wasOpen.current = open;
  }, [open]);
  // Поворот экрана, смена ширины окна, подгрузка шрифта.
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => measureRef.current());
    ro.observe(box.current);
    document.fonts?.ready.then(() => measureRef.current());
    return () => ro.disconnect();
  }, []);

  const byKey = new Map(items.map((i) => [i.key, i]));
  const shown = visible ? visible.filter((k) => byKey.has(k)) : items.map((i) => i.key);
  const hiddenCount = items.length - shown.length;
  const collapsed = !open && hiddenCount > 0;
  const shownSet = new Set(shown);
  const order = collapsed ? [...shown.map((k) => byKey.get(k)), ...items.filter((i) => !shownSet.has(i.key))] : items;

  const pick = (key) => {
    onPick(key);
    if (collapseOnPick) setOpen(false);
  };

  return (
    <div className={`${className} chips-collapse`} ref={box}>
      {lead && <span data-lead className="chips-collapse__lead">{lead}</span>}
      {order.map((i) => {
        const active = selected.includes(i.key);
        return (
          <button
            type="button"
            key={i.key}
            data-chip={i.key}
            aria-pressed={active}
            className={`${chipClass}${active ? ` ${chipClass}--active` : ''}${collapsed && !shownSet.has(i.key) ? ' chips-collapse__hidden' : ''}`}
            onClick={() => pick(i.key)}
          >
            {i.label}
          </button>
        );
      })}
      <button
        type="button"
        data-more
        aria-expanded={open}
        className={`${chipClass} chips-collapse__more${hiddenCount > 0 ? '' : ' chips-collapse__hidden'}`}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? 'Свернуть ▴' : `Ещё ${hiddenCount} ▾`}
      </button>
    </div>
  );
}
