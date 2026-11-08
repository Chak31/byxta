/**
 * Правила размещения, общие для клиента и сервера.
 *
 * Клиент подсвечивает призрак по этим правилам, сервер проверяет запрос
 * по тем же. Если тут расходятся — игрок видит «можно», а сервер отказывает.
 */

import { footprintCells, type Rotation } from "./placement";
import { isCellBuildable, type IslandSpec } from "./island";
import type { BuildingShape } from "./buildingKinds";

export interface SitingCell {
  i: number;
  j: number;
}

/** Причина, по которой нельзя поставить. null — можно. */
export type SitingProblem = "out_of_bounds" | "not_buildable" | "needs_water" | "occupied" | null;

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
  buildable: Set<string>;
}): SitingProblem {
  const { anchor, rot, shape, needsWater, size, buildable } = args;
  const cells = footprintCells(anchor, rot, shape);
  for (const c of cells) {
    if (c.i < 0 || c.j < 0 || c.i >= size || c.j >= size) return "out_of_bounds";
    if (!buildable.has(`${c.i},${c.j}`)) return "not_buildable";
  }
  if (needsWater && !touchesWater(anchor, rot, shape, size, buildable)) return "needs_water";
  return null;
}

/** Текст для игрока по причине отказа. */
export const SITING_TEXT: Record<Exclude<SitingProblem, null>, string> = {
  occupied: "Здесь уже стоит другое здание",
  out_of_bounds: "Здесь нет места: край острова",
  not_buildable: "Здесь нельзя строить: вода или склон",
  needs_water: "Нужна вода рядом: поставьте у берега",
};
