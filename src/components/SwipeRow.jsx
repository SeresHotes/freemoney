import { useEffect, useRef, useState } from 'react';
import { ACTION_WIDTH, fullSwipeAt, settleSwipe, swipeAxis, swipeOffset } from '../utils/swipe';

// Строка списка со свайпом влево: строка уезжает и открывает справа кнопки
// действий (операции / в архив / восстановить / удалить). Pointer events — палец,
// мышь, перо.
//
//   actions   — [{ label, icon?, tone: 'danger' | 'neutral' | 'accent' | 'info', onAction }],
//               слева направо; кнопок одна или две (на 360px больше не влезет);
//   full      — длинный свайп до конца сразу выполняет КРАЙНЮЮ ПРАВУЮ кнопку
//               (как в iOS). Только для обратимых действий (есть «Отменить» или
//               подтверждение); навигацию («Операции») ставьте левее — её длинный
//               свайп не вызывает;
//   className — классы самой строки (tx-item, cat-item …): фон и рамка — на ней;
//   rowClassName, rowRef — для внешнего <li> (useDragSort двигает именно его);
//   onClick   — тап по строке (как раньше: переход/редактирование).
//
// Как устроен жест. Пока палец сдвинулся меньше SWIPE_SLOP — это тап. Дальше
// направление решается один раз: горизонтально (|dx| ≥ 1.5·|dy|) — свайп, иначе
// жест отпускается и браузер прокручивает список (touch-action: pan-y на строке:
// вертикаль браузер забирает себе и шлёт pointercancel, горизонталь оставляет нам).
// После свайпа «клик» по строке гасится — тап срабатывает только без сдвига.
// Открытая строка закрывается тапом мимо кнопок, свайпом обратно, прокруткой и
// открытием другой строки; тап по другой строке при этом только закрывает.
//
// Ручка перетаскивания ⠿ (data-drag-handle) свайп не начинает.

let openRow = null; // { close } — открытая сейчас строка (одна на всё приложение)
let swallowClickUntil = 0; // тап, закрывший чужую строку, не должен её «нажать»

// Насколько может сдвинуться палец на кнопке действия, чтобы это ещё был тап.
const ACTION_TAP_SLOP = 24; // px

// После срабатывания по pointerup браузер ещё пришлёт click в ту же точку — уже
// по тому, что там окажется (строка на новом экране после «Операции»). Гасим его.
function swallowNextClick() {
  const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  document.addEventListener('click', swallow, true);
  setTimeout(() => document.removeEventListener('click', swallow, true), 600);
}

export default function SwipeRow({
  actions, full = false, className = '', rowClassName = '', rowRef, onClick, children,
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const outer = useRef(null);
  const g = useRef(null); // текущий жест
  const offsetRef = useRef(0);
  const suppressClick = useRef(false);
  const me = useRef(null);
  const mounted = useRef(true);
  const opts = useRef(null);
  opts.current = { actions, full };
  // Нажатие на кнопку действия: { id, x, y, i } — пока палец на кнопке.
  const press = useRef(null);
  const handledAt = useRef(0); // когда кнопка сработала по pointerup (клик после — дубль)

  const actionsW = ACTION_WIDTH * actions.length;

  const move = (x) => { offsetRef.current = x; setOffset(x); };
  const close = () => {
    move(0);
    if (openRow === me.current) openRow = null;
  };
  if (!me.current) me.current = { close };
  me.current.close = close;

  const claim = () => {
    if (openRow && openRow !== me.current) openRow.close();
    openRow = me.current;
  };

  const run = async (action) => {
    handledAt.current = Date.now();
    press.current = null;
    close();
    await action.onAction();
  };

  // Кнопки действий срабатывают по pointerup сами, не дожидаясь click: на
  // телефоне клик теряется, если палец чуть сдвинулся (браузер счёл это началом
  // прокрутки) или строка успела закрыться. click остаётся для клавиатуры.
  const onActionDown = (e, i) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, i };
  };
  const onActionUp = (e, i) => {
    const p = press.current;
    press.current = null;
    if (!p || p.id !== e.pointerId || p.i !== i) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > ACTION_TAP_SLOP) return;
    e.preventDefault();
    swallowNextClick();
    run(opts.current.actions[i]);
  };
  const onActionClick = (i) => {
    if (Date.now() - handledAt.current < 800) return; // уже сработала по pointerup
    run(opts.current.actions[i]);
  };

  // Кнопка под точкой касания (строка могла ещё не доехать и накрыть её).
  const actionAt = (x, y) => {
    const btns = outer.current?.querySelectorAll('.swipe-row__action') || [];
    for (let i = 0; i < btns.length; i++) {
      const r = btns[i].getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i;
    }
    return -1;
  };

  // Пока строка открыта: касание мимо неё или прокрутка — закрыть.
  const isOpen = offset !== 0 && !dragging;
  useEffect(() => {
    if (!isOpen) return undefined;
    const down = (e) => {
      if (outer.current?.contains(e.target)) return; // свой жест решит сам
      close();
      if (e.target.closest?.('.swipe-row')) swallowClickUntil = Date.now() + 600;
    };
    // Палец на кнопке действия — мелкий сдвиг прокрутки строку не закрывает.
    const scroll = () => { if (!press.current) close(); };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('scroll', scroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('scroll', scroll, { capture: true });
    };
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const unlisten = () => {
    const h = g.current?.h;
    if (h) {
      window.removeEventListener('pointermove', h.move);
      window.removeEventListener('pointerup', h.up);
      window.removeEventListener('pointercancel', h.cancel);
      window.removeEventListener('touchmove', h.touch);
    }
    document.body.classList.remove('swiping');
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      unlisten();
      if (openRow === me.current) openRow = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (cancelled) => {
    const s = g.current;
    unlisten();
    g.current = null;
    if (!s) return;
    if (!s.axis) {
      // Тап без сдвига: по открытой строке — только закрыть.
      if (s.wasOpen && !cancelled) {
        suppressClick.current = true;
        const i = actionAt(s.lastX, s.lastY);
        if (i >= 0) { swallowNextClick(); run(opts.current.actions[i]); }
        else close();
      }
      return;
    }
    if (s.axis !== 'x') return;
    setDragging(false);
    suppressClick.current = true;
    const { full: allowFull, actions: acts } = opts.current;
    const res = settleSwipe({
      offset: offsetRef.current, velocity: cancelled ? 0 : s.v, actionsW: s.actionsW, width: s.width, full: allowFull,
    });
    if (res === 'full') {
      // Доезжаем до края и выполняем; если действие отказалось (confirm «Нет»)
      // или строка осталась в списке — возвращаем на место.
      move(-s.width);
      setTimeout(async () => {
        try { await acts[acts.length - 1].onAction(); } finally {
          if (mounted.current) close();
        }
      }, 180);
    } else if (res === 'open') {
      move(-s.actionsW);
      claim();
    } else {
      close();
    }
  };

  const onPointerMove = (e) => {
    const s = g.current;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (!s.axis) {
      const axis = swipeAxis(dx, dy);
      if (!axis) return;
      // Вертикаль — это прокрутка; вправо по закрытой строке — двигать нечего.
      if (axis === 'y' || (s.base === 0 && dx > 0)) {
        s.axis = 'y';
        finish(true);
        return;
      }
      s.axis = 'x';
      s.x0 = e.clientX; // без скачка на величину порога
      claim();
      setDragging(true);
      document.body.classList.add('swiping');
      window.addEventListener('touchmove', s.h.touch, { passive: false });
      return;
    }
    if (e.cancelable) e.preventDefault();
    const now = e.timeStamp || performance.now();
    const wasFull = -offsetRef.current >= s.fullAt;
    const x = swipeOffset(s.base + dx, { actionsW: s.actionsW, width: s.width, full: opts.current.full });
    // Скорость — сглаженная по последним движениям.
    const dt = now - s.t;
    if (dt > 0) s.v = 0.6 * ((x - offsetRef.current) / dt) + 0.4 * s.v;
    s.t = now;
    move(x);
    if (opts.current.full && wasFull !== (-x >= s.fullAt)) navigator.vibrate?.(10);
  };

  const onPointerDown = (e) => {
    suppressClick.current = false;
    if (g.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest('[data-drag-handle], input, textarea, select, .swipe-row__actions')) return;
    const width = outer.current?.offsetWidth || 360;
    const s = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, lastX: e.clientX, lastY: e.clientY, axis: null,
      base: offsetRef.current, wasOpen: offsetRef.current !== 0,
      width, actionsW, fullAt: fullSwipeAt(width, actionsW),
      t: e.timeStamp || performance.now(), v: 0,
    };
    s.h = {
      move: onPointerMove,
      up: (ev) => { if (ev.pointerId !== s.id) return; s.lastX = ev.clientX; s.lastY = ev.clientY; finish(false); },
      cancel: (ev) => ev.pointerId === s.id && finish(true),
      // Страховка для iOS: пока тянем вбок, страница не прокручивается.
      touch: (ev) => ev.cancelable && ev.preventDefault(),
    };
    g.current = s;
    window.addEventListener('pointermove', s.h.move, { passive: false });
    window.addEventListener('pointerup', s.h.up);
    window.addEventListener('pointercancel', s.h.cancel);
  };

  const onClickCapture = (e) => {
    if (e.target.closest('.swipe-row__actions')) return;
    if (suppressClick.current || Date.now() < swallowClickUntil) {
      suppressClick.current = false;
      swallowClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const fullNow = full && -offset >= fullSwipeAt(outer.current?.offsetWidth || 360, actionsW);
  const shown = offset !== 0;

  return (
    <li
      ref={(el) => { outer.current = el; if (rowRef) rowRef(el); }}
      className={`swipe-row${dragging ? ' swipe-row--dragging' : ''}${fullNow ? ' swipe-row--full' : ''}${rowClassName ? ` ${rowClassName}` : ''}`}
      onClickCapture={onClickCapture}
    >
      <div
        className="swipe-row__actions"
        role="group"
        aria-label="Действия"
        style={{ width: `calc(${Math.max(actionsW, -offset)}px + var(--radius))`, visibility: shown ? 'visible' : 'hidden' }}
        aria-hidden={!shown}
      >
        {actions.map((a, i) => (
          <button
            key={a.label}
            type="button"
            tabIndex={shown ? 0 : -1}
            className={`swipe-row__action swipe-row__action--${a.tone || 'neutral'}${fullNow && i === actions.length - 1 ? ' swipe-row__action--full' : ''}`}
            onPointerDown={(e) => onActionDown(e, i)}
            onPointerUp={(e) => onActionUp(e, i)}
            onPointerCancel={() => { press.current = null; }}
            onClick={() => onActionClick(i)}
          >
            {a.icon && <span className="swipe-row__action-icon" aria-hidden="true">{a.icon}</span>}
            <span className="swipe-row__action-label">{a.label}</span>
          </button>
        ))}
      </div>
      <div
        className={`swipe-row__content ${className}`}
        style={offset ? { transform: `translateX(${offset}px)` } : undefined}
        onPointerDown={onPointerDown}
        onClick={onClick}
      >
        {children}
      </div>
    </li>
  );
}
