/**
 * Правила размещения, общие для клиента и сервера.
 *
 * Клиент подсвечивает призрак по этим правилам, сервер проверяет запрос
 * по тем же. Если тут расходятся — игрок видит «можно», а сервер отказывает.
 */

import { footprintCells, type Rotation } from "./placement";
import {
  isCellBuildable,
  isCellForWaterBuilding,
  isSandCell,
  waterDepth,
  type IslandSpec,
} from "./island";
import type { BuildingShape } from "./buildingKinds";

export interface SitingCell {
  i: number;
  j: number;
}

/** Причина, по которой нельзя поставить. null — можно. */
export type SitingProblem =
  | "out_of_bounds"
  | "not_buildable"
  | "needs_water"
  | "needs_sand"
  | "too_deep"
  | "occupied"
  | null;

/** Клетки острова, которые вообще можно застроить. */
export function buildableSetOf(size: number, spec: IslandSpec): Set<string> {
  const set = new Set<string>();
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (isCellBuildable(i, j, size, spec)) set.add(`${i},${j}`);
    }
  }
  return set;
}

/**
 * Граничит ли форма с водой стороной. Угол не считается: иначе причал
 * встанет наискосок от моря. За краем острова — открытое море.
 */
export function touchesWater(
  anchor: SitingCell,
  rot: Rotation,
  shape: BuildingShape,
  size: number,
  buildable: Set<string>,
): boolean {
  for (const c of footprintCells(anchor, rot, shape)) {
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const ni = c.i + di;
      const nj = c.j + dj;
      const inBounds = ni >= 0 && nj >= 0 && ni < size && nj < size;
      if (!inBounds) return true;
      if (!buildable.has(`${ni},${nj}`)) return true;
    }
  }
  return false;
}

/**
 * Причина отказа по правилам острова (без занятости и без ресурсов).
 * Занятость клеток проверяет раскладка, ресурсы — сервер.
 */
export function sitingProblem(args: {
  anchor: SitingCell;
  rot: Rotation;
  shape: BuildingShape;
  needsWater: boolean;
  size: number;
  spec: IslandSpec;
  buildable: Set<string>;
}): SitingProblem {
  const { anchor, rot, shape, needsWater, size, spec, buildable } = args;
  const cells = footprintCells(anchor, rot, shape);
  for (const c of cells) {
    if (c.i < 0 || c.j < 0 || c.i >= size || c.j >= size) return "out_of_bounds";
  }
  if (!needsWater) {
    for (const c of cells) {
      if (!buildable.has(`${c.i},${c.j}`)) return "not_buildable";
    }
    return null;
  }
  // Водное здание: половина клеток должна стоять в воде, остальные — на берегу.
  // Глубже мелководья не пускаем: там уже открытое море.
  let wet = 0;
  // Край здания должен упираться в песок: хотя бы одна клетка суши рядом с причалом.
  let touchesSand = false;
  const own = new Set(cells.map((c) => `${c.i},${c.j}`));
  for (const c of cells) {
    if (!isCellForWaterBuilding(c.i, c.j, size, spec)) return "too_deep";
    if (waterDepth(c.i, c.j, size, spec) > 0) wet += 1;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ni = c.i + di;
      const nj = c.j + dj;
      if (own.has(`${ni},${nj}`)) continue;
      if (ni >= 0 && nj >= 0 && ni < size && nj < size && isSandCell(ni, nj, size, spec)) touchesSand = true;
    }
  }
  if (wet * 2 < cells.length) return "needs_water";
  if (!touchesSand) return "needs_sand";
  return null;
}

/** Текст для игрока по причине отказа. */
export const SITING_TEXT: Record<Exclude<SitingProblem, null>, string> = {
  occupied: "Здесь уже стоит другое здание",
  out_of_bounds: "Здесь нет места: край острова",
  not_buildable: "Здесь нельзя строить: вода или склон",
  needs_water: "Порту нужно стоять наполовину в воде: придвиньте к берегу",
  too_deep: "Здесь слишком глубоко: ставьте у самой кромки берега",
  needs_sand: "Причал должен касаться песка: сдвиньте к берегу",
};
