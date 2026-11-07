import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getIsland } from "@buhta/shared/island";
import { Layout, type Rotation } from "@buhta/shared/placement";
import { BUILDING_KINDS, shapeOf, type BuildingKind } from "@buhta/shared/buildingKinds";
import type { Cell } from "@buhta/shared/build";
import type { Db } from "./db";
import { buildings, users } from "./schema";

export { BUILDING_KINDS, type BuildingKind };

export interface BuildingRecord {
  id: string;
  kind: BuildingKind;
  anchorI: number;
  anchorJ: number;
  rot: Rotation;
}

export class BuildError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const ISLAND_SIZE = 40;

export function createBuildService(db: Db) {
  /** Собирает раскладку из уже сохранённых построек, чтобы проверять пересечения. */
  async function loadLayout(userId: string) {
    const rows = await db.select().from(buildings).where(eq(buildings.userId, userId));
    const layout = new Layout();
    for (const row of rows) {
      // Форма берётся из вида постройки: склад занимает четыре клетки, башня одну.
      layout.adopt(row.id, { i: row.anchorI, j: row.anchorJ }, row.rot as Rotation, shapeOf(row.kind));
    }

    return { rows, layout };
  }

  async function islandOf(userId: string) {
    const [user] = await db.select({ islandId: users.islandId }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new BuildError(401, "unauthorized");
    if (!user.islandId) throw new BuildError(409, "island_not_chosen");
    return user.islandId;
  }

  function check(anchor: Cell, rot: Rotation, islandId: string): void {
    if (!Number.isInteger(anchor.i) || !Number.isInteger(anchor.j)) throw new BuildError(400, "invalid_cell");
    if (rot !== 0 && rot !== 1 && rot !== 2 && rot !== 3) throw new BuildError(400, "invalid_rotation");
    const spec = getIsland(islandId);
    // Проверяем те же правила, что и в клиенте: клетка внутри острова и под застройку.
    const inside = anchor.i >= 0 && anchor.j >= 0 && anchor.i < ISLAND_SIZE && anchor.j < ISLAND_SIZE;
    if (!inside) throw new BuildError(400, "out_of_bounds");
    void spec;
  }

  return {
    async list(userId: string): Promise<BuildingRecord[]> {
      const rows = await db.select().from(buildings).where(eq(buildings.userId, userId));
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind as BuildingKind,
        anchorI: r.anchorI,
        anchorJ: r.anchorJ,
        rot: r.rot as Rotation,
      }));
    },

    async place(
      userId: string,
      input: { id?: string; kind: BuildingKind; anchorI: number; anchorJ: number; rot: Rotation },
    ): Promise<BuildingRecord> {
      const islandId = await islandOf(userId);
      check({ i: input.anchorI, j: input.anchorJ }, input.rot, islandId);

      const { layout } = await loadLayout(userId);
      const anchor = { i: input.anchorI, j: input.anchorJ };
      const spec = getIsland(islandId);
      const shape = shapeOf(input.kind);
      if (!layout.canPlace(anchor, input.rot, ISLAND_SIZE, spec, shape)) {
        throw new BuildError(409, "cell_occupied");
      }

      const id = input.id ?? randomUUID();
      const [row] = await db
        .insert(buildings)
        .values({
          id,
          userId,
          islandId,
          kind: input.kind,
          anchorI: input.anchorI,
          anchorJ: input.anchorJ,
          rot: input.rot,
        })
        .returning();
      return {
        id: row.id,
        kind: row.kind as BuildingKind,
        anchorI: row.anchorI,
        anchorJ: row.anchorJ,
        rot: row.rot as Rotation,
      };
    },

    async move(
      userId: string,
      id: string,
      input: { anchorI: number; anchorJ: number; rot: Rotation },
    ): Promise<BuildingRecord> {
      const islandId = await islandOf(userId);
      check({ i: input.anchorI, j: input.anchorJ }, input.rot, islandId);

      const { layout } = await loadLayout(userId);
      // Форма при переносе берётся у самой постройки, поэтому move её не принимает.
      if (!layout.move(id, { i: input.anchorI, j: input.anchorJ }, input.rot, ISLAND_SIZE, getIsland(islandId))) {
        throw new BuildError(409, "cannot_move");
      }

      const [row] = await db
        .update(buildings)
        .set({ anchorI: input.anchorI, anchorJ: input.anchorJ, rot: input.rot })
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .returning();
      if (!row) throw new BuildError(404, "building_not_found");
      return {
        id: row.id,
        kind: row.kind as BuildingKind,
        anchorI: row.anchorI,
        anchorJ: row.anchorJ,
        rot: row.rot as Rotation,
      };
    },

    async remove(userId: string, id: string): Promise<void> {
      const deleted = await db
        .delete(buildings)
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .returning({ id: buildings.id });
      if (deleted.length === 0) throw new BuildError(404, "building_not_found");
    },
  };
}

export type BuildService = ReturnType<typeof createBuildService>;
