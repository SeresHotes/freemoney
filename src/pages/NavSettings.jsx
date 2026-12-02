import { useEffect, useRef, useState } from 'react';
import { useDragSort } from '../hooks/useDragSort';
import BackButton from '../components/BackButton';
import { useApp } from '../context/AppContext';
import {
  DEFAULT_NAV_TABS, NAV_MAX_SLOTS, NAV_SECTIONS, evictedNavTabs, moreSections, navItems,
  normalizeNavTabs, placeNavTab, splitAroundCenter, stepNavTab,
} from '../utils/navTabs';

// Настройка нижнего меню. Один список с разделителем: над ним — разделы в
// нижнем меню (сверху вниз = слева направо), под ним — в «Ещё». Строки
// перетаскиваются за ручку ⠿ (общая механика — hooks/useDragSort.js); с клавиатуры —
// стрелками ↑/↓ на ручке.
// Вся логика перестановки — чистые функции в utils/navTabs.js.

const DIVIDER = '|';
const LABEL = Object.fromEntries(NAV_SECTIONS.map((s) => [s.id, s]));
const sameTabs = (a, b) => a.join(',') === b.join(',');

// Разделы внизу с учётом перетаскивания (drag — {id, target} | null).
const placed = (tabs, drag) => (drag ? placeNavTab(tabs, drag.id, drag.target) : normalizeNavTabs(tabs));

// Общий порядок строк: [...внизу, DIVIDER, ...в «Ещё»].
const arrangement = (tabs) => [...normalizeNavTabs(tabs), DIVIDER, ...moreSections(tabs).map((s) => s.id)];

// Мини-предпросмотр нижней панели — как в NavBar: 2 | ● | 2 с «Ещё».
function NavPreview({ tabs }) {
  const more = { id: 'more', label: 'Ещё', icon: '⚙️' };
  const [left, right] = splitAroundCenter([...navItems(tabs), more]);
  const cell = (s) => (
    <span key={s.id} className={`nav-preview__item${s === more ? ' nav-preview__item--more' : ''}`}>
      <span className="nav-preview__icon">{s.icon}</span>
      <span className="nav-preview__label">{s.label}</span>
    </span>
  );
  return (
    <div className="nav-preview" aria-label="Так будет выглядеть нижнее меню">
      <div className="nav-preview__side">{left.map(cell)}</div>
      <span className="nav-preview__home">🏠</span>
      <div className="nav-preview__side">{right.map(cell)}</div>
    </div>
  );
}

export default function NavSettings() {
  const { navTabs, setNavTabsPref, busy } = useApp();
  // Оптимистичное значение: пока настройка сохраняется, список не «прыгает» назад.
  const [local, setLocal] = useState(null);
  const base = local ?? navTabs;
  const [note, setNote] = useState(null);
  const baseRef = useRef(base);
  baseRef.current = base;

  useEffect(() => setLocal(null), [navTabs]);

  const commit = (next, movedId) => {
    const prev = normalizeNavTabs(baseRef.current);
    if (sameTabs(prev, next)) return;
    const ev = evictedNavTabs(prev, next, movedId);
    setNote(ev.length
      ? `«${LABEL[ev[0]].label}» ${ev.length > 1 ? 'и другие уехали' : 'уехал'} в «Ещё» — внизу помещается ${NAV_MAX_SLOTS} раздела.`
      : null);
    setLocal(next);
    Promise.resolve(setNavTabsPref(next)).catch(() => setLocal(null));
  };

  // Цель перетаскивания — номер места внизу или null («Ещё»): сколько разделов
  // меню выше центра строки; разделитель выше — значит «Ещё».
  const { drag, rowRef, handleProps } = useDragSort({
    rowKeys: (d) => arrangement(placed(baseRef.current, d)),
    startTarget: (id) => {
      const cur = normalizeNavTabs(baseRef.current);
      return cur.includes(id) ? cur.indexOf(id) : null;
    },
    targetFor: (above) => (above.includes(DIVIDER) ? null : above.length),
    onDrop: (id, target) => commit(placeNavTab(baseRef.current, id, target), id),
    onStep: (id, dir) => commit(stepNavTab(baseRef.current, id, dir), id),
    onStart: () => setNote(null),
  });

  const view = placed(base, drag);
  const rows = arrangement(view);
  const shownCount = view.length;
  const isDefault = sameTabs(normalizeNavTabs(base), DEFAULT_NAV_TABS);

  return (
    <div className="page">
      <header className="page__header page__header--with-back">
        <BackButton fallback="/settings" />
        <h1>Нижнее меню</h1>
      </header>

      <NavPreview tabs={view} />

      <h2 className="section-title nav-list__title">
        В нижнем меню · {shownCount} из {NAV_MAX_SLOTS}
      </h2>
      <ul className="nav-list">
        {rows.map((key) => {
          if (key === DIVIDER) {
            return (
              <li key={DIVIDER} ref={rowRef(DIVIDER)} className="nav-divider">
                <h2 className="section-title">В «Ещё»</h2>
              </li>
            );
          }
          const s = LABEL[key];
          return (
            <li
              key={key}
              ref={rowRef(key)}
              className={`tpl-row nav-row${drag?.id === key ? ' drag-row--active' : ''}`}
            >
              <button
                {...handleProps(key)}
                className="drag-handle"
                aria-label={`Переместить «${s.label}» (стрелки вверх и вниз)`}
                aria-describedby="nav-dnd-hint"
              >
                ⠿
              </button>
              <span className="nav-row__name">{s.icon} {s.label}</span>
            </li>
          );
        })}
      </ul>

      <p className="muted hint hint--tight nav-note" role="status" aria-live="polite">
        {note || (shownCount <= 1 ? 'Внизу должен остаться хотя бы один раздел.' : '')}
      </p>
      <p className="muted hint hint--tight" id="nav-dnd-hint">
        Перетащите строку за ⠿ — над чертой разделы стоят в нижнем меню (сверху вниз —
        это слева направо), под чертой открываются из «Ещё». Внизу помещается {NAV_MAX_SLOTS}{' '}
        раздела: если места нет, последний сам уедет в «Ещё». Кнопка «Главная» посередине
        и «Ещё» всегда на месте.
      </p>

      {!isDefault && (
        <button className="btn btn--block nav-reset" disabled={busy} onClick={() => commit([...DEFAULT_NAV_TABS], null)}>
          ↩️ Как было по умолчанию
        </button>
      )}
    </div>
  );
}
