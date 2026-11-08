import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getIsland, isCellBuildable } from "@buhta/shared/island";
import { Layout, footprintCells, type Rotation } from "@buhta/shared/placement";
import {
  BUILDING_KINDS,
  buildSeconds,
  costFor,
  defOf,
  isUnlocked,
  maxCountFor,
  shapeOf,
  type BuildingKind,
  type Cost,
  type Resource,
} from "@buhta/shared/buildingKinds";
import type { Cell } from "@buhta/shared/build";
import type { Db } from "./db";
import { buildings, builders, resources, users } from "./schema";

export { BUILDING_KINDS, type BuildingKind };

const ISLAND_SIZE = 40;

/**
 * Открыт ли вид. Без ратуши открыта только сама ратуша; с ратушей — по её уровню.
 * Ратуша без уровня (в очереди) открывает только ратушу — пока не достроена, всё ждёт.
 */
/** Декор покупается в магазине, а не строится: в каталоге строительства его нет. */
function isDecorKind(kind: string): boolean {
  return kind.startsWith("decor");
}

function isGated(kind: string, townhall: number | null): boolean {
  if (kind === "townhall") return true;
  if (townhall === null || townhall <= 0) return false;
  return isUnlocked(kind as BuildingKind, townhall);
}

export interface BuildingRecord {
  id: string;
  kind: BuildingKind;
  level: number;
  status: "building" | "ready";
  anchorI: number;
  anchorJ: number;
  rot: Rotation;
  /** Когда закончится текущая стройка. null, если готово. */
  finishesAt: string | null;
}

export interface BuilderState {
  used: number;
  total: number;
  nextFreeAt: string | null;
}

export class BuildError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function createBuildService(db: Db) {
  /** Собирает раскладку из сохранённых построек, чтобы проверять пересечения. */
  async function loadLayout(userId: string) {
    const rows = await db.select().from(buildings).where(eq(buildings.userId, userId));
    const layout = new Layout();
    for (const row of rows) {
      layout.adopt(row.id, { i: row.anchorI, j: row.anchorJ }, row.rot as Rotation, shapeOf(row.kind));
    }
    return { rows, layout };
  }

  async function islandOf(userId: string): Promise<string> {
    const [user] = await db.select({ islandId: users.islandId }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new BuildError(401, "unauthorized");
    if (!user.islandId) throw new BuildError(409, "island_not_chosen");
    return user.islandId;
  }

  /**
   * Уровень ратуши. null — ратуши нет совсем: тогда открыта только она.
   * Ратуша в очереди (level 0) тоже считается, но без уровня — значит
   * открыть ничего нельзя, пока она не достроена.
   */
  async function townhallLevel(userId: string): Promise<number | null> {
    const [row] = await db
      .select({ level: buildings.level })
      .from(buildings)
      .where(and(eq(buildings.userId, userId), eq(buildings.kind, "townhall")))
      .limit(1);
    return row ? row.level : null;
  }

  /**
   * Закрывает стройки, у которых истекло время. Нужно при каждом чтении:
   * сервер мог быть выключен, пока стройка заканчивалась.
   */
  async function settleFinished(userId: string): Promise<void> {
    await db
      .update(buildings)
      .set({ status: "ready", startedAt: null, finishesAt: null })
      .where(
        and(eq(buildings.userId, userId), eq(buildings.status, "building"), sql`${buildings.finishesAt} <= now()`),
      );
  }

  function toRecord(row: typeof buildings.$inferSelect): BuildingRecord {
    return {
      id: row.id,
      kind: row.kind as BuildingKind,
      level: row.level,
      status: row.status as "building" | "ready",
      anchorI: row.anchorI,
      anchorJ: row.anchorJ,
      rot: row.rot as Rotation,
      finishesAt: row.finishesAt ? row.finishesAt.toISOString() : null,
    };
  }

  async function countByKind(userId: string): Promise<Map<string, number>> {
    const rows = await db
      .select({ kind: buildings.kind, n: sql<number>`count(*)::int` })
      .from(buildings)
      .where(eq(buildings.userId, userId))
      .groupBy(buildings.kind);
    return new Map(rows.map((r) => [r.kind, r.n]));
  }

  /** Один строитель на каждую идущую стройку. */
  async function builderState(userId: string): Promise<BuilderState> {
    const [row] = await db.select().from(builders).where(eq(builders.userId, userId)).limit(1);
    const total = row?.total ?? 3;

    const busy = await db
      .select({ finishesAt: buildings.finishesAt })
      .from(buildings)
      .where(and(eq(buildings.userId, userId), eq(buildings.status, "building")));

    const times = busy.map((b) => b.finishesAt).filter((d): d is Date => d !== null);
    const next = times.length > 0 ? new Date(Math.min(...times.map((d) => d.getTime()))) : null;

    return { used: busy.length, total, nextFreeAt: next ? next.toISOString() : null };
  }

  async function canAfford(userId: string, cost: Cost): Promise<boolean> {
    const [row] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
    if (!row) return false;
    return Object.entries(cost).every(([key, amount]) => (row[key as Resource] ?? 0) >= (amount ?? 0));
  }

  /** Списать стоимость. Вызывать только после canAfford. */
  async function spend(userId: string, cost: Cost): Promise<void> {
    const patch: Record<string, unknown> = {};
    for (const [key, amount] of Object.entries(cost)) {
      // Вычитание в SQL: чтение-запись дало бы гонку двух одновременных запросов.
      const column = resources[key as Resource];
      patch[key] = sql`${column} - ${amount ?? 0}`;
    }
    if (Object.keys(patch).length === 0) return;
    await db.update(resources).set(patch).where(eq(resources.userId, userId));
  }

  function checkCell(anchor: Cell, rot: Rotation): void {
    if (!Number.isInteger(anchor.i) || !Number.isInteger(anchor.j)) throw new BuildError(400, "invalid_cell");
    if (rot !== 0 && rot !== 1 && rot !== 2 && rot !== 3) throw new BuildError(400, "invalid_rotation");
    const inside = anchor.i >= 0 && anchor.j >= 0 && anchor.i < ISLAND_SIZE && anchor.j < ISLAND_SIZE;
    if (!inside) throw new BuildError(400, "out_of_bounds");
  }

  /** Клетки, которые вообще можно застроить на этом острове. */
  function buildableSet(islandId: string): Set<string> {
    const spec = getIsland(islandId);
    const set = new Set<string>();
    for (let j = 0; j < ISLAND_SIZE; j++) {
      for (let i = 0; i < ISLAND_SIZE; i++) {
        if (isCellBuildable(i, j, ISLAND_SIZE, spec)) set.add(`${i},${j}`);
      }
    }
    return set;
  }

  /**
   * Стоит ли форма у воды: хотя бы одна клетка формы граничит с водой
   * стороной. Угол не считается — иначе причал встанет наискосок от моря.
   */
  function touchesWater(anchor: Cell, rot: Rotation, shape: ReturnType<typeof shapeOf>, buildable: Set<string>): boolean {
    const cells = footprintCells(anchor, rot, shape);
    for (const c of cells) {
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ni = c.i + di;
        const nj = c.j + dj;
        const inBounds = ni >= 0 && nj >= 0 && ni < ISLAND_SIZE && nj < ISLAND_SIZE;
        // За границей острова — открытое море.
        if (!inBounds) return true;
        // Внутри острова, но не под застройку — вода или склон.
        if (!buildable.has(`${ni},${nj}`)) return true;
      }
    }
    return false;
  }

  return {
    async list(userId: string): Promise<{ buildings: BuildingRecord[]; builders: BuilderState }> {
      await settleFinished(userId);
      const rows = await db.select().from(buildings).where(eq(buildings.userId, userId));
      return { buildings: rows.map(toRecord), builders: await builderState(userId) };
    },

    /** Что можно строить: открыто ли, сколько стоит, сколько уже стоит. */
    async catalog(userId: string) {
      const townhall = await townhallLevel(userId);
      const counts = await countByKind(userId);
      return BUILDING_KINDS.map((kind) => {
        const d = defOf(kind)!;
        const limit = maxCountFor(kind, townhall ?? 0);
        return {
          kind,
          name: d.name,
          shape: d.shape,
          category: d.category,
          maxLevel: d.maxLevel,
          unlockAt: d.unlockAt,
          needsWater: d.needsWater,
          removable: d.removable,
          built: counts.get(kind) ?? 0,
          limit: Number.isFinite(limit) ? limit : null,
          unlocked: isDecorKind(kind) ? false : isGated(kind, townhall),
          cost: costFor(kind, 1),
          seconds: buildSeconds(kind, 1),
        };
      });
    },

    async place(
      userId: string,
      input: { id?: string; kind: BuildingKind; anchorI: number; anchorJ: number; rot: Rotation },
    ): Promise<BuildingRecord> {
      const islandId = await islandOf(userId);
      checkCell({ i: input.anchorI, j: input.anchorJ }, input.rot);

      const d = defOf(input.kind);
      if (!d) throw new BuildError(400, "unknown_kind");

      const townhall = await townhallLevel(userId);
      // Без ратуши строить можно только её саму.
      if (townhall === null && input.kind !== "townhall") throw new BuildError(409, "needs_townhall");
      if (!isGated(input.kind, townhall)) throw new BuildError(403, "not_unlocked");

      const counts = await countByKind(userId);
      if ((counts.get(input.kind) ?? 0) >= maxCountFor(input.kind, townhall ?? 0)) {
        throw new BuildError(409, "limit_reached");
      }

      const buildable = buildableSet(islandId);
      const anchor = { i: input.anchorI, j: input.anchorJ };
      if (d.needsWater && !touchesWater(anchor, input.rot, d.shape, buildable)) {
        throw new BuildError(409, "needs_water");
      }

      const { layout } = await loadLayout(userId);
      if (!layout.canPlace(anchor, input.rot, ISLAND_SIZE, getIsland(islandId), d.shape)) {
        throw new BuildError(409, "cell_occupied");
      }

      const busy = await builderState(userId);
      if (busy.used >= busy.total) throw new BuildError(409, "no_builders");

      const cost = costFor(input.kind, 1);
      if (!(await canAfford(userId, cost))) throw new BuildError(402, "not_enough_resources");
      await spend(userId, cost);

      const now = new Date();
      const finishes = new Date(now.getTime() + buildSeconds(input.kind, 1) * 1000);

      const [row] = await db
        .insert(buildings)
        .values({
          id: input.id ?? randomUUID(),
          userId,
          islandId,
          kind: input.kind,
          anchorI: input.anchorI,
          anchorJ: input.anchorJ,
          rot: input.rot,
          // Уровень 0: здание станет первым, когда стройка закончится.
          level: 0,
          status: "building",
          startedAt: now,
          finishesAt: finishes,
        })
        .returning();
      return toRecord(row!);
    },

    async move(
      userId: string,
      id: string,
      input: { anchorI: number; anchorJ: number; rot: Rotation },
    ): Promise<BuildingRecord> {
      // Пустой id — это «такого здания нет», а не внутренняя ошибка базы.
      if (!id) throw new BuildError(404, "building_not_found");
      const islandId = await islandOf(userId);
      checkCell({ i: input.anchorI, j: input.anchorJ }, input.rot);

      const [existing] = await db
        .select({ kind: buildings.kind })
        .from(buildings)
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .limit(1);
      if (!existing) throw new BuildError(404, "building_not_found");

      const d = defOf(existing.kind);
      const buildable = buildableSet(islandId);
      if (d?.needsWater && !touchesWater({ i: input.anchorI, j: input.anchorJ }, input.rot, d.shape, buildable)) {
        throw new BuildError(409, "needs_water");
      }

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
      return toRecord(row);
    },

    async remove(userId: string, id: string): Promise<void> {
      if (!id) throw new BuildError(404, "building_not_found");
      const [row] = await db
        .select({ kind: buildings.kind })
        .from(buildings)
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .limit(1);
      if (!row) throw new BuildError(404, "building_not_found");

      const d = defOf(row.kind);
      // Убирать можно только то, что ничего не держит: маяк и декор.
      // В остальные вложены уровни — их можно двигать, но не снимать.
      if (!d || !d.removable) throw new BuildError(409, "not_removable");

      await db.delete(buildings).where(and(eq(buildings.id, id), eq(buildings.userId, userId)));
    },
  };
}

export type BuildService = ReturnType<typeof createBuildService>;
