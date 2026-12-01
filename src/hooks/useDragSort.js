import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Перетаскивание строк списка за ручку ⠿ (pointer events: мышь, палец, перо);
// с клавиатуры — стрелками ↑/↓ на ручке, Escape отменяет перетаскивание.
// Общая механика для «Нижнего меню» (NavSettings) и списка шаблонов.
//
// Что такое «цель» (target), решает страница — хук только двигает строку и
// спрашивает, где она сейчас:
//   rowKeys(drag)             — ключи строк в том порядке, как они отрисованы
//                               при этом состоянии перетаскивания (drag —
//                               {id, target} | null; можно с разделителями);
//   startTarget(id)           — цель в момент захвата (текущее место строки);
//   targetFor(above, id)      — цель по ключам строк, стоящих выше центра
//                               перетаскиваемой (сама строка не входит);
//   onDrop(id, target)        — отпустили: применить перестановку;
//   onStep(id, dir)           — стрелка на ручке (dir = -1 | 1);
//   onStart()                 — начало перетаскивания (сбросить подсказки и т. п.).
// Возвращает { drag: {id, target} | null, rowRef(key), handleProps(key) }.
//
// Перетаскиваемая строка остаётся в потоке на месте цели (это и есть «дырка»),
// а сдвигом translateY следует за пальцем. Слушатели — на window, а не только
// на ручке: при перестановке React двигает строки в DOM, и захват указателя
// (setPointerCapture) может сброситься.
export function useDragSort({ rowKeys, startTarget, targetFor, onDrop, onStep, onStart }) {
  const [drag, setDrag] = useState(null);
  const rows = useRef({});
  const ptr = useRef(null); // { pointerId, grab, y, h }
  const dragRef = useRef(null);
  const focusId = useRef(null);
  const handlers = useRef(null);
  // Свежие колбэки и порядок строк — для слушателей на window.
  const opts = useRef(null);
  opts.current = { rowKeys, startTarget, targetFor, onDrop, onStep, onStart };

  const positionDragged = () => {
    const d = dragRef.current;
    const p = ptr.current;
    const el = d && rows.current[d.id];
    if (!el || !p) return;
    el.style.transform = 'none';
    const top = el.getBoundingClientRect().top;
    // Строка не уезжает за пределы списка (на заголовок и подсказку).
    const list = el.parentElement.getBoundingClientRect();
    const want = Math.min(Math.max(p.y - p.grab, list.top - p.h / 2), list.bottom - p.h / 2);
    el.style.transform = `translateY(${want - top}px)`;
  };

  // Цель — по центру перетаскиваемой строки относительно остальных строк
  // (как они стоят сейчас).
  const targetAt = () => {
    const d = dragRef.current;
    const p = ptr.current;
    const list = rows.current[d.id]?.parentElement?.getBoundingClientRect();
    let center = p.y - p.grab + p.h / 2;
    if (list) center = Math.min(Math.max(center, list.top), list.bottom);
    const above = [];
    for (const key of opts.current.rowKeys(d)) {
      if (key === d.id) continue;
      const el = rows.current[key];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top + r.height / 2 >= center) break;
      above.push(key);
    }
    return opts.current.targetFor(above, d.id);
  };

  useLayoutEffect(() => {
    if (drag) positionDragged();
    if (focusId.current) {
      rows.current[focusId.current]?.querySelector('[data-drag-handle]')?.focus();
      focusId.current = null;
    }
  });

  const unlisten = () => {
    const h = handlers.current;
    if (h) {
      window.removeEventListener('pointermove', h.move);
      window.removeEventListener('pointerup', h.up);
      window.removeEventListener('pointercancel', h.cancel);
      window.removeEventListener('touchmove', h.touch);
    }
    handlers.current = null;
    document.body.classList.remove('dragging');
  };

  const endDrag = (drop) => {
    const d = dragRef.current;
    if (!d) return;
    const el = rows.current[d.id];
    if (el) el.style.transform = '';
    ptr.current = null;
    dragRef.current = null;
    setDrag(null);
    unlisten();
    if (drop) opts.current.onDrop(d.id, d.target);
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

  const onPointerDown = (e, id) => {
    if (dragRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = rows.current[id];
    if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    ptr.current = { pointerId: e.pointerId, grab: e.clientY - r.top, y: e.clientY, h: r.height };
    const d = { id, target: opts.current.startTarget(id) };
    dragRef.current = d;
    setDrag(d);
    opts.current.onStart?.();
    const mine = (ev) => ptr.current && ev.pointerId === ptr.current.pointerId;
    const h = {
      move: onPointerMove,
      up: (ev) => mine(ev) && endDrag(true),
      cancel: (ev) => mine(ev) && endDrag(false),
      // Страховка для iOS: пока тянем, страница не скроллится.
      touch: (ev) => ev.cancelable && ev.preventDefault(),
    };
    handlers.current = h;
    window.addEventListener('pointermove', h.move, { passive: false });
    window.addEventListener('pointerup', h.up);
    window.addEventListener('pointercancel', h.cancel);
    window.addEventListener('touchmove', h.touch, { passive: false });
    document.body.classList.add('dragging');
    navigator.vibrate?.(10);
  };

  useEffect(() => () => unlisten(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e, id) => {
    if (e.key === 'Escape' && dragRef.current) { endDrag(false); return; }
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir || !opts.current.onStep) return;
    e.preventDefault();
    focusId.current = id;
    opts.current.onStep(id, dir);
  };

  return {
    drag,
    rowRef: (key) => (el) => { rows.current[key] = el; },
    handleProps: (key) => ({
      type: 'button',
      'data-drag-handle': '',
      onPointerDown: (e) => onPointerDown(e, key),
      onContextMenu: (e) => e.preventDefault(),
      onKeyDown: (e) => onKeyDown(e, key),
    }),
  };
}

// Переставить элемент массива с места from на место to (чистая функция).
export function moveItem(list, from, to) {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}
