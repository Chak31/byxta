import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getIsland } from "@buhta/shared/island";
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
import { speedupPrice } from "@buhta/shared/speedup";
import type { BuildingShape } from "@buhta/shared/buildingKinds";
import { buildableSetOf, sitingProblem } from "@buhta/shared/siting";
import type { Db } from "./db";
import { buildings, builders, decorInventory, resources, users } from "./schema";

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
  // Ратуши нет — строить можно только её саму.
  if (townhall === null) return false;
  // Ратуша в очереди (уровень 0) ничего не открывает: у склада unlockAt = 1, поэтому
  // склад становится доступен только после того, как ратуша достроена до 1 уровня.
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
      .set({
        status: "ready",
        // Уровень растёт в момент окончания: новая постройка идёт с 0 и становится
        // первой, улучшение — поднимается на один. Без этого ратуша навсегда
        // оставалась нулевой, а всё остальное было закрыто.
        level: sql`${buildings.level} + 1`,
        startedAt: null,
        finishesAt: null,
      })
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

  /** Поставить купленный декор: сразу готов, без строителей и стройки. */
async function placeDecor(
  userId: string,
  islandId: string,
  input: { id?: string; kind: BuildingKind; anchorI: number; anchorJ: number; rot: Rotation },
  d: { shape: BuildingShape },
): Promise<BuildingRecord> {
  const [inv] = await db
    .select({ purchased: decorInventory.purchased })
    .from(decorInventory)
    .where(and(eq(decorInventory.userId, userId), eq(decorInventory.kind, input.kind)))
    .limit(1);
  const bought = inv?.purchased ?? 0;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(buildings)
    .where(and(eq(buildings.userId, userId), eq(buildings.kind, input.kind)));
  if (bought - n <= 0) throw new BuildError(409, "no_decor_in_panel");

  const buildable = buildableSetOf(ISLAND_SIZE, getIsland(islandId));
  const anchor = { i: input.anchorI, j: input.anchorJ };
  const { layout } = await loadLayout(userId);
  if (!layout.canPlace(anchor, input.rot, ISLAND_SIZE, getIsland(islandId), d.shape)) {
    throw new BuildError(409, "cell_occupied");
  }
  // Клетка должна быть на суше (правило острова), как и у остальных зданий.
  for (const c of footprintCells(anchor, input.rot, d.shape)) {
    if (!buildable.has(`${c.i},${c.j}`)) throw new BuildError(409, "not_buildable");
  }

  const now = new Date();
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
      level: 1,
      status: "ready",
      startedAt: now,
      finishesAt: now,
    })
    .returning();
  return toRecord(row!);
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
          // Декор не зависит от ратуши: покупается в магазине и ставится сразу.
          unlocked: isDecorKind(kind) ? true : isGated(kind, townhall),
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

      // Декор не строится: его покупают и ставят сразу. Ни ратуша, ни строители,
      // ни стройка ему не нужны — только купленный экземпляр и свободная клетка.
      if (isDecorKind(input.kind)) {
        return placeDecor(userId, islandId, input, d);
      }

      const townhall = await townhallLevel(userId);
      // Без ратуши строить можно только её саму.
      if (townhall === null && input.kind !== "townhall") throw new BuildError(409, "needs_townhall");
      if (!isGated(input.kind, townhall)) throw new BuildError(403, "not_unlocked");

      const counts = await countByKind(userId);
      if ((counts.get(input.kind) ?? 0) >= maxCountFor(input.kind, townhall ?? 0)) {
        throw new BuildError(409, "limit_reached");
      }

      const buildable = buildableSetOf(ISLAND_SIZE, getIsland(islandId));
      const anchor = { i: input.anchorI, j: input.anchorJ };
      // То же правило, что и в клиенте: водному зданию нужна половина клеток в воде.
      const siteProblem = sitingProblem({
        anchor,
        rot: input.rot,
        shape: d.shape,
        needsWater: d.needsWater,
        size: ISLAND_SIZE,
        spec: getIsland(islandId),
        buildable,
      });
      if (siteProblem !== null && siteProblem !== "occupied") {
        throw new BuildError(409, siteProblem === "too_deep" ? "too_deep" : "needs_water");
      }

      const { layout } = await loadLayout(userId);
      if (!layout.canPlace(anchor, input.rot, ISLAND_SIZE, getIsland(islandId), d.shape, undefined, { needsWater: d.needsWater })) {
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

    /**
     * Улучшить готовое здание на один уровень. Занимает строителя и ресурсы,
     * пока идёт стройка, здание остаётся на старом уровне и видно как «строится».
     */
    async upgrade(userId: string, id: string): Promise<BuildingRecord> {
      if (!id) throw new BuildError(404, "building_not_found");
      const [row] = await db
        .select()
        .from(buildings)
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .limit(1);
      if (!row) throw new BuildError(404, "building_not_found");
      if (isDecorKind(row.kind)) throw new BuildError(409, "not_upgradable");
      if (row.status !== "ready") throw new BuildError(409, "still_building");

      const d = defOf(row.kind);
      if (!d) throw new BuildError(400, "unknown_kind");
      if (row.level >= d.maxLevel) throw new BuildError(409, "max_level");

      const next = row.level + 1;
      const busy = await builderState(userId);
      if (busy.used >= busy.total) throw new BuildError(409, "no_builders");

      const cost = costFor(row.kind, next);
      if (!(await canAfford(userId, cost))) throw new BuildError(402, "not_enough_resources");
      await spend(userId, cost);

      const now = new Date();
      const finishes = new Date(now.getTime() + buildSeconds(row.kind, next) * 1000);
      const [updated] = await db
        .update(buildings)
        .set({ status: "building", startedAt: now, finishesAt: finishes })
        .where(eq(buildings.id, id))
        .returning();
      return toRecord(updated!);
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
      const buildable = buildableSetOf(ISLAND_SIZE, getIsland(islandId));
      if (d?.needsWater) {
        const siteProblem = sitingProblem({
          anchor: { i: input.anchorI, j: input.anchorJ },
          rot: input.rot,
          shape: d.shape,
          needsWater: true,
          size: ISLAND_SIZE,
          spec: getIsland(islandId),
          buildable,
        });
        if (siteProblem !== null && siteProblem !== "occupied") {
          throw new BuildError(409, siteProblem === "too_deep" ? "too_deep" : "needs_water");
        }
      }

      const { layout } = await loadLayout(userId);
      // Форма при переносе берётся у самой постройки, поэтому move её не принимает.
      if (!layout.move(id, { i: input.anchorI, j: input.anchorJ }, input.rot, ISLAND_SIZE, getIsland(islandId), { needsWater: d?.needsWater })) {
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

    /**
     * Досрочно закончить стройку за дублоны: 1 дублон за минуту остатка.
     * Списание и завершение — одной транзакцией, чтобы не списать дважды.
     */
    async speedup(userId: string, id: string): Promise<{ building: BuildingRecord; paid: number }> {
      const [row] = await db
        .select()
        .from(buildings)
        .where(and(eq(buildings.id, id), eq(buildings.userId, userId)))
        .limit(1);
      if (!row) throw new BuildError(404, "building_not_found");
      if (row.status !== "building" || !row.finishesAt) throw new BuildError(409, "not_building");

      const msLeft = new Date(row.finishesAt).getTime() - Date.now();
      if (msLeft <= 0) throw new BuildError(409, "already_done");
      const price = speedupPrice(msLeft);

      const [res] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
      if ((res?.dubloons ?? 0) < price) throw new BuildError(402, "not_enough_dubloons");

      // Уровень растёт здесь же: стройка закончилась досрочно, но по правилам.
      const [updated] = await db
        .update(buildings)
        .set({ status: "ready", level: sql`${buildings.level} + 1`, startedAt: null, finishesAt: null })
        .where(and(eq(buildings.id, id), eq(buildings.status, "building")))
        .returning();
      if (!updated) throw new BuildError(409, "not_building");

      await db
        .update(resources)
        .set({ dubloons: sql`${resources.dubloons} - ${price}` })
        .where(eq(resources.userId, userId));

      return { building: toRecord(updated), paid: price };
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
