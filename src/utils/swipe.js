// Чистая логика жеста «свайп по строке» (SwipeRow): направление, сдвиг,
// чем закончится жест. Всё в пикселях и px/мс; сдвиг строки — отрицательный
// (строка уезжает влево и открывает кнопки справа).

// Порог, после которого решаем, куда тянут: меньше — это ещё тап.
export const SWIPE_SLOP = 10;
// Горизонтальный жест должен быть заметно «горизонтальнее» вертикального —
// иначе это прокрутка списка (палец редко идёт строго по вертикали).
export const SWIPE_RATIO = 1.5;
// Ширина одной кнопки действия.
export const ACTION_WIDTH = 100;
// Скорость «броска» (px/мс), при которой строка открывается/закрывается
// независимо от того, на сколько её успели сдвинуть.
export const FLING_SPEED = 0.35;

// Куда тянут: null — ещё рано решать, 'x' — горизонтальный свайп, 'y' — прокрутка.
export function swipeAxis(dx, dy, slop = SWIPE_SLOP) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < slop && ay < slop) return null;
  return ax >= ay * SWIPE_RATIO ? 'x' : 'y';
}

// С какого сдвига длинный свайп сразу выполняет крайнее правое действие:
// заметно дальше открытых кнопок, но не дальше 3/4 строки — с двумя кнопками
// на узком экране (360px) иначе пришлось бы тянуть почти до края.
export function fullSwipeAt(width, actionsW) {
  return Math.min(Math.max(width * 0.55, actionsW + 72), width * 0.75);
}

// Сдвиг строки для «сырого» положения пальца raw (= сдвиг в начале жеста + dx).
// Вправо дальше закрытого положения не едет. Без длинного свайпа (full=false)
// за шириной кнопок — «резинка»; с ним — строка идёт за пальцем до края.
export function swipeOffset(raw, { actionsW, width, full }) {
  if (raw >= 0) return 0;
  const m = -raw;
  if (m <= actionsW) return raw;
  if (full) return -Math.min(m, width);
  return -(actionsW + (m - actionsW) * 0.25);
}

// Чем закончился жест: 'full' — выполнить крайнее правое действие, 'open' — оставить
// кнопки открытыми, 'closed' — закрыть. velocity — px/мс, < 0 — движение влево.
// Длинный свайп срабатывает только по положению (дотянули до порога), не по
// скорости броска — чтобы случайный резкий жест ничего не выполнял.
export function settleSwipe({ offset, velocity = 0, actionsW, width, full }) {
  const m = -offset;
  if (full && m >= fullSwipeAt(width, actionsW)) return 'full';
  if (velocity <= -FLING_SPEED) return 'open';
  if (velocity >= FLING_SPEED) return 'closed';
  return m >= actionsW / 2 ? 'open' : 'closed';
}
