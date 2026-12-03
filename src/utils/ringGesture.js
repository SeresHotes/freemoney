// Жест «внутрь» на кольце категорий: удержал категорию, довёл палец до центра,
// отпустил — подробности по ней (см. CategoryRing).

const CONE = Math.PI / 6; // отклонение от направления на центр, рад

// Точка в отверстии кольца? g — раскладка { cx, cy, r0 }.
export function inCenter(p, g) {
  return Math.hypot(p.x - g.cx, p.y - g.cy) < g.r0;
}

// Палец идёт от start прямо к центру? Тогда чужие сектора по дороге подсветку не
// перехватывают: у мелкой категории из «Другого» своего сектора нет, и иначе до
// центра её было бы не довести. Сдвиг меньше slop — направления ещё нет, считаем «да».
export function headsToCenter(start, p, g, slop = 10) {
  const dx = p.x - start.x;
  const dy = p.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= slop) return true;
  const cx = g.cx - start.x;
  const cy = g.cy - start.y;
  const toCenter = Math.hypot(cx, cy);
  return dx * cx + dy * cy >= Math.cos(CONE) * dist * toCenter;
}
