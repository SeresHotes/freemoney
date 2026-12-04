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

// Сдвиг строки для «сырого» положения пальца raw (= сдвиг в начале жеста + dx).
// Вправо дальше закрытого положения не едет, влево за шириной кнопок — «резинка».
export function swipeOffset(raw, actionsW) {
  if (raw >= 0) return 0;
  const m = -raw;
  if (m <= actionsW) return raw;
  return -(actionsW + (m - actionsW) * 0.25);
}

// Чем закончился жест: 'open' — оставить кнопки открытыми, 'closed' — закрыть.
// velocity — px/мс, < 0 — движение влево. Действие свайп не выполняет никогда —
// только нажатие на кнопку.
export function settleSwipe({ offset, velocity = 0, actionsW }) {
  if (velocity <= -FLING_SPEED) return 'open';
  if (velocity >= FLING_SPEED) return 'closed';
  return -offset >= actionsW / 2 ? 'open' : 'closed';
}
