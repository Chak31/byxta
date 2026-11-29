/**
 * Где стоит корабль у причала.
 *
 * Считается одинаково на клиенте и на сервере и зависит только от расстановки зданий:
 * сервер не хранит позицию корабля в воде, а выводит её из порта и верфи. Так не бывает
 * состояния «в базе одна точка, на экране другая».
 *
 * Правило простое:
 * 1. Причал — клетки порта (порт открывается раньше верфи и ставится у воды).
 * 2. Если порта нет — верфь.
 * 3. От выбранного здания идём к ближайшей глубокой воде и ставим корабль там.
 * 4. Несколько кораблей расходятся вдоль берега, чтобы не налезать друг на друга.
 *
 * Координаты — в клетках острова, как и у зданий. Точка ставится в центр клетки воды.
 */

import { isCellBuildable, waterDepth, type IslandSpec } from "./island";
import type { Cell } from "./build";

/** Полоса мелководья за берегом, в клетках. Корабль стоит за ней, а не на пляже. */
const SHIP_OFFSET_BAND = 1.6;

export interface DockedShip {
  /** Позиция в клетках острова: центр клетки воды. */
  i: number;
  j: number;
  /** Поворот корабля в радианах: нос от берега. */
  yaw: number;
}

/** Насколько глубоко должна стоять клетка, чтобы корабль не сел на мель. */
export function isDeepEnough(i: number, j: number, size: number, spec: IslandSpec, minDepth = SHIP_OFFSET_BAND): boolean {
  if (i < 0 || j < 0 || i >= size || j >= size) return false;
  return waterDepth(i, j, size, spec) >= minDepth;
}

/**
 * Ближайшая к точке глубокая вода. Обход кольцами: сначала соседние клетки, потом дальше.
 * Возвращает null, если воды рядом нет — тогда корабль остаётся «в списке», но не в воде.
 */
export function nearestWater(from: Cell, size: number, spec: IslandSpec, minDepth = SHIP_OFFSET_BAND): Cell | null {
  const maxRadius = 12;
  for (let r = 0; r <= maxRadius; r++) {
    let best: Cell | null = null;
    let bestDist = Infinity;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        // Только контур кольца: внутренность уже проверена на прошлых шагах.
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = from.i + di;
        const j = from.j + dj;
        if (!isDeepEnough(i, j, size, spec, minDepth)) continue;
        const dist = Math.hypot(di, dj);
        if (dist < bestDist) {
          bestDist = dist;
          best = { i, j };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/** Центр набора клеток: от него ищем воду. */
function centerOf(cells: readonly Cell[]): Cell {
  if (cells.length === 0) return { i: 0, j: 0 };
  const sumI = cells.reduce((s, c) => s + c.i, 0);
  const sumJ = cells.reduce((s, c) => s + c.j, 0);
  return { i: sumI / cells.length, j: sumJ / cells.length };
}

export interface BerthSource {
  /** Клетки порта. Пусто — причалом считается верфь. */
  portCells: readonly Cell[];
  /** Клетки верфи: запасной вариант причала. */
  shipyardCells: readonly Cell[];
}

/**
 * Точка причала: вода рядом с портом, иначе рядом с верфью, иначе null.
 * Поворот считается от берега: нос смотрит в море.
 */
export function berthPoint(source: BerthSource, size: number, spec: IslandSpec): DockedShip | null {
  const candidates: Cell[] = [];
  if (source.portCells.length > 0) candidates.push(centerOf(source.portCells));
  if (source.shipyardCells.length > 0) candidates.push(centerOf(source.shipyardCells));

  for (const from of candidates) {
    const water = nearestWater(from, size, spec);
    if (!water) continue;
    return { i: water.i + 0.5, j: water.j + 0.5, yaw: yawAwayFromShore(water, size, spec) };
  }
  return null;
}

/** Нос от берега: считаем градиент глубины и разворачиваем корабль в сторону большей воды. */
export function yawAwayFromShore(at: Cell, size: number, spec: IslandSpec): number {
  const step = 1;
  const dI = waterDepth(at.i + step, at.j, size, spec) - waterDepth(at.i - step, at.j, size, spec);
  const dJ = waterDepth(at.i, at.j + step, size, spec) - waterDepth(at.i, at.j - step, size, spec);
  // В системе клеток ось j растёт «в глубину экрана». atan2(dI, dJ) даёт поворот вокруг Y.
  return Math.atan2(dI, dJ);
}

/** Расстояние между двумя точками причала — в клетках, они же мировые единицы. */
function gap(a: { i: number; j: number }, b: { i: number; j: number }): number {
  return Math.hypot(a.i - b.i, a.j - b.j);
}

/**
 * Ближайшая к `from` глубокая клетка, на которой ещё никто не стоит.
 * `minGap` — минимальный зазор до уже поставленных корпусов: без него поиск
 * возвращал соседнюю клетку, и корабли вставали бортом в борт.
 */
function nearestFreeWater(
  from: Cell,
  size: number,
  spec: IslandSpec,
  taken: readonly { i: number; j: number }[],
  minGap: number,
  maxRadius = 12,
): Cell | null {
  for (let r = 0; r <= maxRadius; r++) {
    let best: Cell | null = null;
    let bestDist = Infinity;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = from.i + di;
        const j = from.j + dj;
        if (!isDeepEnough(i, j, size, spec)) continue;
        const at = { i: i + 0.5, j: j + 0.5 };
        if (taken.some((t) => gap(at, t) < minGap)) continue;
        const dist = Math.hypot(di, dj);
        if (dist < bestDist) {
          bestDist = dist;
          best = { i, j };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Разложить корабли вдоль берега от точки причала.
 * Каждый следующий сдвигается на шаг по касательной к берегу и снова ищет воду:
 * так цепочка идёт вдоль берега, а не в море.
 *
 * Касательная обязана быть перпендикулярна носу, иначе на косом берегу сдвиг
 * уводит корабль ещё и вперёд и корпуса наезжают друг на друга. Нос смотрит
 * в (sin yaw, cos yaw), значит борт вдоль берега — это (cos yaw, -sin yaw).
 */
export function layOutFleet(
  berth: DockedShip,
  count: number,
  size: number,
  spec: IslandSpec,
  spacing = 2,
  minGap = 2.4,
): DockedShip[] {
  const out: DockedShip[] = [];
  if (count <= 0) return out;
  out.push(berth);
  if (count === 1) return out;

  const tangent = { i: Math.cos(berth.yaw), j: -Math.sin(berth.yaw) };
  const home: Cell = { i: Math.round(berth.i - 0.5), j: Math.round(berth.j - 0.5) };

  for (let k = 1; k < count; k++) {
    // Чередуем стороны: первый вправо, второй влево, третий ещё дальше вправо.
    const side = k % 2 === 1 ? 1 : -1;
    const step = Math.ceil(k / 2) * spacing * side;
    const want: Cell = {
      i: Math.round(berth.i + tangent.i * step - 0.5),
      j: Math.round(berth.j + tangent.j * step - 0.5),
    };

    // Целевая клетка, иначе ближайшая к ней свободная вода, иначе — рядом с причалом.
    let cell: Cell | null = null;
    if (isDeepEnough(want.i, want.j, size, spec)) {
      const at = { i: want.i + 0.5, j: want.j + 0.5 };
      if (out.every((o) => gap(at, o) >= minGap)) cell = want;
    }
    // Радиус — на весь остров: иначе при полном причале корабль не получал место.
    cell ??= nearestFreeWater(want, size, spec, out, minGap, size);
    cell ??= nearestFreeWater(home, size, spec, out, minGap, size);
    // Места нет: меньше кораблей на воде лучше, чем два в одном корпусе.
    if (!cell) break;
    out.push({ i: cell.i + 0.5, j: cell.j + 0.5, yaw: yawAwayFromShore(cell, size, spec) });
  }
  return out;
}

/** Клетки воды рядом с берегом — для отладки и проверок в тестах. */
export function isWaterCell(i: number, j: number, size: number, spec: IslandSpec): boolean {
  return !isCellBuildable(i, j, size, spec) && waterDepth(i, j, size, spec) > 0;
}
