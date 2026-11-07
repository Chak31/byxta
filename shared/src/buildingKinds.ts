/**
 * Виды построек и их размеры в клетках.
 *
 * Один источник правды для клиента и сервера: сцена рисует по этим числам,
 * сервер по ним же проверяет, что постройка влезает и не налезает на чужую.
 * Раньше размер был общий на все виды — 2 клетки вдоль поворота.
 */

export const BUILDING_KINDS = ["house", "dock", "tower", "warehouse"] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

/**
 * Размер постройки в клетках.
 * along — вдоль направления поворота, across — поперёк.
 */
export interface BuildingShape {
  along: number;
  across: number;
}

export const BUILDING_SHAPES: Record<BuildingKind, BuildingShape> = {
  /** Дом: две клетки в ряд. */
  house: { along: 2, across: 1 },
  /** Причал: длинный и узкий, три клетки. */
  dock: { along: 3, across: 1 },
  /** Башня: одна клетка. */
  tower: { along: 1, across: 1 },
  /** Склад: квадрат два на два. */
  warehouse: { along: 2, across: 2 },
};

/** Сколько клеток занимает постройка. */
export function shapeCells(shape: BuildingShape): number {
  return shape.along * shape.across;
}

/** Форма вида постройки. Неизвестный вид — как дом, чтобы не падать. */
export function shapeOf(kind: string): BuildingShape {
  return BUILDING_SHAPES[kind as BuildingKind] ?? BUILDING_SHAPES.house;
}

/** Высота постройки в клетках — для меша и подсветки. */
export const BUILDING_HEIGHTS: Record<BuildingKind, number> = {
  house: 1.2,
  dock: 0.35,
  tower: 3.4,
  warehouse: 1.6,
};
