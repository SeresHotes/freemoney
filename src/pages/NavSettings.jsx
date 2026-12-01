import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import BackButton from '../components/BackButton';
import { useApp } from '../context/AppContext';
import {
  DEFAULT_NAV_TABS, NAV_MAX_SLOTS, NAV_SECTIONS, evictedNavTabs, moreSections, navItems,
  normalizeNavTabs, placeNavTab, splitAroundCenter, stepNavTab,
} from '../utils/navTabs';

// Настройка нижнего меню. Один список с разделителем: над ним — разделы в
// нижнем меню (сверху вниз = слева направо), под ним — в «Ещё». Строки
// перетаскиваются за ручку ⠿ (pointer events: мышь, палец, перо), а без
// перетаскивания — кнопкой «В меню» / «В „Ещё“» или стрелками ↑/↓ на ручке.
// Вся логика перестановки — чистые функции в utils/navTabs.js.

const DIVIDER = '|';
const LABEL = Object.fromEntries(NAV_SECTIONS.map((s) => [s.id, s]));
const sameTabs = (a, b) => a.join(',') === b.join(',');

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
  // Перетаскивание: id и цель (номер места внизу или null — «Ещё»).
  const [drag, setDrag] = useState(null);
  const [note, setNote] = useState(null);
  const rowRefs = useRef({});
  const ptr = useRef(null); // { pointerId, grab, y, h }
  const dragRef = useRef(null);
  const focusId = useRef(null);
  const baseRef = useRef(base);
  baseRef.current = base;
  const handlers = useRef(null); // слушатели на window на время перетаскивания

  useEffect(() => setLocal(null), [navTabs]);

  const view = drag ? placeNavTab(base, drag.id, drag.target) : normalizeNavTabs(base);
  const rows = arrangement(view);
  const shownCount = view.length;
  const isDefault = sameTabs(normalizeNavTabs(base), DEFAULT_NAV_TABS);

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

  // Перетаскиваемая строка остаётся в потоке на месте цели (это и есть
  // «дырка»), а сдвигом translateY следует за пальцем.
  const positionDragged = () => {
    const d = dragRef.current;
    const p = ptr.current;
    const el = d && rowRefs.current[d.id];
    if (!el || !p) return;
    el.style.transform = 'none';
    const top = el.getBoundingClientRect().top;
    // Строка не уезжает за пределы списка (на заголовок и подсказку).
    const list = el.parentElement.getBoundingClientRect();
    const want = Math.min(Math.max(p.y - p.grab, list.top - p.h / 2), list.bottom - p.h / 2);
    el.style.transform = `translateY(${want - top}px)`;
  };

  // Цель — по центру перетаскиваемой строки относительно остальных строк
  // (как они стоят сейчас): сколько разделов меню выше; разделитель выше — «Ещё».
  const targetAt = () => {
    const d = dragRef.current;
    const p = ptr.current;
    const list = rowRefs.current[d.id]?.parentElement?.getBoundingClientRect();
    let center = p.y - p.grab + p.h / 2;
    if (list) center = Math.min(Math.max(center, list.top), list.bottom);
    let k = 0;
    for (const key of arrangement(placeNavTab(baseRef.current, d.id, d.target))) {
      if (key === d.id) continue;
      const el = rowRefs.current[key];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top + r.height / 2 >= center) break;
      if (key === DIVIDER) return null;
      k += 1;
    }
    return k;
  };

  useLayoutEffect(() => {
    if (drag) positionDragged();
    if (focusId.current) {
      rowRefs.current[focusId.current]?.querySelector('.nav-row__handle')?.focus();
      focusId.current = null;
    }
  });

  const endDrag = (commitIt) => {
    const d = dragRef.current;
    if (!d) return;
    const el = rowRefs.current[d.id];
    if (el) el.style.transform = '';
    ptr.current = null;
    dragRef.current = null;
    setDrag(null);
    unlisten();
    if (commitIt) commit(placeNavTab(baseRef.current, d.id, d.target), d.id);
  };

  // Слушаем на window, а не только на ручке: при перестановке React двигает
  // строки в DOM, и захват указателя (setPointerCapture) может сброситься.
  const unlisten = () => {
    const h = handlers.current;
    if (h) {
      window.removeEventListener('pointermove', h.move);
      window.removeEventListener('pointerup', h.up);
      window.removeEventListener('pointercancel', h.cancel);
      window.removeEventListener('touchmove', h.touch);
    }
    handlers.current = null;
    document.body.classList.remove('nav-dragging');
  };

  const onPointerDown = (e, id) => {
    if (dragRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = rowRefs.current[id];
    if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    ptr.current = { pointerId: e.pointerId, grab: e.clientY - r.top, y: e.clientY, h: r.height };
    const cur = normalizeNavTabs(baseRef.current);
    const d = { id, target: cur.includes(id) ? cur.indexOf(id) : null };
    dragRef.current = d;
    setDrag(d);
    setNote(null);
    const h = {
      move: (ev) => onPointerMove(ev),
      up: (ev) => onPointerUp(ev),
      cancel: (ev) => onPointerCancel(ev),
      // Страховка для iOS: пока тянем, страница не скроллится.
      touch: (ev) => ev.cancelable && ev.preventDefault(),
    };
    handlers.current = h;
    window.addEventListener('pointermove', h.move, { passive: false });
    window.addEventListener('pointerup', h.up);
    window.addEventListener('pointercancel', h.cancel);
    window.addEventListener('touchmove', h.touch, { passive: false });
    document.body.classList.add('nav-dragging');
    navigator.vibrate?.(10);
  };
  const onPointerMove = (e) => {
    const p = ptr.current;
    if (!dragRef.current || !p || e.pointerId !== p.pointerId) return;
    e.preventDefault();
    p.y = e.clientY;
    positionDragged();
    const t = targetAt();
    if (t !== dragRef.current.target) {
      const d = { ...dragRef.current, target: t };
      dragRef.current = d;
      setDrag(d);
    }
  };
  const onPointerUp = (e) => {
    if (ptr.current && e.pointerId === ptr.current.pointerId) endDrag(true);
  };
  const onPointerCancel = (e) => {
    if (ptr.current && e.pointerId === ptr.current.pointerId) endDrag(false);
  };
  useEffect(() => () => unlisten(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e, id) => {
    if (e.key === 'Escape' && dragRef.current) return endDrag(false);
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    focusId.current = id;
    commit(stepNavTab(baseRef.current, id, dir), id);
  };

  let inMenu = true;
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
            inMenu = false;
            return (
              <li key={DIVIDER} ref={(el) => { rowRefs.current[DIVIDER] = el; }} className="nav-divider">
                <h2 className="section-title">В «Ещё»</h2>
              </li>
            );
          }
          const s = LABEL[key];
          const here = inMenu;
          const isLast = here && shownCount <= 1;
          return (
            <li
              key={key}
              ref={(el) => { rowRefs.current[key] = el; }}
              className={`tpl-row nav-row${drag?.id === key ? ' nav-row--drag' : ''}`}
            >
              <button
                type="button"
                className="nav-row__handle"
                aria-label={`Переместить «${s.label}» (стрелки вверх и вниз)`}
                aria-describedby="nav-dnd-hint"
                onPointerDown={(e) => onPointerDown(e, key)}
                onContextMenu={(e) => e.preventDefault()}
                onKeyDown={(e) => onKeyDown(e, key)}
              >
                ⠿
              </button>
              <span className="nav-row__name">{s.icon} {s.label}</span>
              <button
                type="button"
                className="nav-row__action"
                disabled={busy || isLast}
                onClick={() => commit(placeNavTab(base, key, here ? null : Infinity), key)}
              >
                {here ? 'В «Ещё»' : 'В меню'}
              </button>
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
