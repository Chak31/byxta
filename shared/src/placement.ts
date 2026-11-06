import { isCellBuildable, type IslandSpec } from "./island";
import { cellKey, type Cell } from "./build";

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

export function footprintCells(anchor: Cell, rot: Rotation): Cell[] {
  const [dx, dz] = STEP[rot];
  return [anchor, { i: anchor.i + dx, j: anchor.j + dz }];
}

export interface Placement {
  id: string;
  anchor: Cell;
  rot: Rotation;
}

export class Layout {
  private readonly items = new Map<string, Placement>();
  private readonly owner = new Map<string, string>();

  canPlace(anchor: Cell, rot: Rotation, size: number, spec: IslandSpec, ignoreId?: string): boolean {
    return footprintCells(anchor, rot).every((c) => {
      if (c.i < 0 || c.j < 0 || c.i >= size || c.j >= size) return false;
      if (!isCellBuildable(c.i, c.j, size, spec)) return false;
      const who = this.owner.get(cellKey(c));
      return who === undefined || who === ignoreId;
    });
  }

  place(anchor: Cell, rot: Rotation, size: number, spec: IslandSpec): string | null {
    if (!this.canPlace(anchor, rot, size, spec)) return null;
    const id = newId();
    this.items.set(id, { id, anchor, rot });
    this.occupy(id, anchor, rot);
    return id;
  }

  move(id: string, anchor: Cell, rot: Rotation, size: number, spec: IslandSpec): boolean {
    const current = this.items.get(id);
    if (!current || !this.canPlace(anchor, rot, size, spec, id)) return false;
    this.release(current.anchor, current.rot);
    this.items.set(id, { id, anchor, rot });
    this.occupy(id, anchor, rot);
    return true;
  }

  /** Восстанавливает уже существующую постройку с её настоящим id (загрузка с сервера). */
  adopt(id: string, anchor: Cell, rot: Rotation): void {
    this.items.set(id, { id, anchor, rot });
    this.occupy(id, anchor, rot);
  }

  remove(id: string): void {
    const current = this.items.get(id);
    if (!current) return;
    this.release(current.anchor, current.rot);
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

  private occupy(id: string, anchor: Cell, rot: Rotation) {
    for (const c of footprintCells(anchor, rot)) this.owner.set(cellKey(c), id);
  }

  private release(anchor: Cell, rot: Rotation) {
    for (const c of footprintCells(anchor, rot)) this.owner.delete(cellKey(c));
  }
}
