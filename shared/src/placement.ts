import { isCellBuildable, isCellForWaterBuilding, type IslandSpec } from "./island";
import { cellKey, type Cell } from "./build";
import type { BuildingShape } from "./buildingKinds";

export type Rotation = 0 | 1 | 2 | 3;

/** Идентификатор постройки — UUID, как в базе, чтобы клиент и сервер не расходились. */
function newId(): string {
  return globalThis.crypto.randomUUID();
}

const STEP: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/**
 * Клетки, которые занимает постройка.
 *
 * along — сколько клеток вдоль направления поворота, across — поперёк.
 * Раньше форма была одна на все виды (две клетки), поэтому причал и башня
 * занимали столько же места, сколько дом.
 */
export function footprintCells(anchor: Cell, rot: Rotation, shape: BuildingShape): Cell[] {
  const [di, dj] = STEP[rot];
  // Перпендикуляр к направлению: поворот на 90° против часовой.
  const [pi, pj] = [-dj, di];
  const cells: Cell[] = [];
  for (let a = 0; a < shape.along; a++) {
    for (let c = 0; c < shape.across; c++) {
      cells.push({ i: anchor.i + a * di + c * pi, j: anchor.j + a * dj + c * pj });
    }
  }
  return cells;
}

export interface Placement {
  id: string;
  anchor: Cell;
  rot: Rotation;
  /** Форма хранится вместе с постройкой: при переносе её не нужно спрашивать заново. */
  shape: BuildingShape;
}

export class Layout {
  private readonly items = new Map<string, Placement>();
  private readonly owner = new Map<string, string>();

  canPlace(
    anchor: Cell,
    rot: Rotation,
    size: number,
    spec: IslandSpec,
    shape: BuildingShape,
    ignoreId?: string,
    opts: { needsWater?: boolean } = {},
  ): boolean {
    const fits = opts.needsWater ? isCellForWaterBuilding : isCellBuildable;
    return footprintCells(anchor, rot, shape).every((c) => {
      if (c.i < 0 || c.j < 0 || c.i >= size || c.j >= size) return false;
      if (!fits(c.i, c.j, size, spec)) return false;
      const who = this.owner.get(cellKey(c));
      return who === undefined || who === ignoreId;
    });
  }

  place(
    anchor: Cell,
    rot: Rotation,
    size: number,
    spec: IslandSpec,
    shape: BuildingShape,
    opts: { needsWater?: boolean } = {},
  ): string | null {
    if (!this.canPlace(anchor, rot, size, spec, shape, undefined, opts)) return null;
    const id = newId();
    this.items.set(id, { id, anchor, rot, shape });
    this.occupy(id, anchor, rot, shape);
    return id;
  }

  move(
    id: string,
    anchor: Cell,
    rot: Rotation,
    size: number,
    spec: IslandSpec,
    opts: { needsWater?: boolean } = {},
  ): boolean {
    const current = this.items.get(id);
    // Форма берётся у самой постройки: перенос не должен менять её размер.
    if (!current || !this.canPlace(anchor, rot, size, spec, current.shape, id, opts)) return false;
    this.release(current.anchor, current.rot, current.shape);
    this.items.set(id, { id, anchor, rot, shape: current.shape });
    this.occupy(id, anchor, rot, current.shape);
    return true;
  }

  /** Восстанавливает уже существующую постройку с её настоящим id (загрузка с сервера). */
  adopt(id: string, anchor: Cell, rot: Rotation, shape: BuildingShape): void {
    this.items.set(id, { id, anchor, rot, shape });
    this.occupy(id, anchor, rot, shape);
  }

  remove(id: string): void {
    const current = this.items.get(id);
    if (!current) return;
    this.release(current.anchor, current.rot, current.shape);
    this.items.delete(id);
  }

  clear(): void {
    this.items.clear();
    this.owner.clear();
  }

  get(id: string): Placement | undefined {
    return this.items.get(id);
  }

  list(): Placement[] {
    return [...this.items.values()];
  }

  private occupy(id: string, anchor: Cell, rot: Rotation, shape: BuildingShape) {
    for (const c of footprintCells(anchor, rot, shape)) this.owner.set(cellKey(c), id);
  }

  private release(anchor: Cell, rot: Rotation, shape: BuildingShape) {
    for (const c of footprintCells(anchor, rot, shape)) this.owner.delete(cellKey(c));
  }
}
