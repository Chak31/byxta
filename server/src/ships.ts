/**
 * Верфь и корабли (этап 1.6).
 *
 * Правила, на которых всё держится:
 * 1. Заказ корабля живёт отдельной строкой (ship_builds), а не в ships: пока идёт
 *    стройка, корабля ещё нет.
 * 2. Время окончания — точка (finishes_at). Проверяем при каждом чтении, а не по крону:
 *    сервер мог быть выключен, пока стройка заканчивалась.
 * 3. Корабль появляется сам, как только истекло время: не нужен ни вход, ни действие.
 * 4. Позиция в воде не хранится, а считается из порта и верфи (shared/src/berth.ts).
 * 5. Ресурсы списываются одной транзакцией с записью заказа: иначе при сбое дерево
 *    уйдёт, а корабль не начнёт строиться.
 */

import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getIsland } from "@buhta/shared/island";
import { footprintCells } from "@buhta/shared/placement";
import type { Cell } from "@buhta/shared/build";
import { berthPoint, layOutFleet, type DockedShip } from "@buhta/shared/berth";
import { researchEffects, RESEARCH_BRANCHES, type ResearchBranch } from "@buhta/shared/research";
import {
  fleetLimitFor,
  shipBuildSeconds,
  shipCost,
  shipDefOf,
  shipRefund,
  type ShipKind,
} from "@buhta/shared/shipKinds";
import { defOf, shapeOf, type Cost, type Resource } from "@buhta/shared/buildingKinds";
import type { Rotation } from "@buhta/shared/placement";
import type { Db } from "./db";
import { buildings, research, resources, ships, shipBuilds, users } from "./schema";

const ISLAND_SIZE = 40;

export class ShipError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface ShipRecord {
  id: string;
  kind: ShipKind;
  name: string | null;
  status: "docked" | "sailing" | "repair";
  hp: number;
  cargo: number;
  createdAt: string;
}

export interface ShipBuildRecord {
  id: string;
  kind: ShipKind;
  shipyardId: string;
  startedAt: string;
  finishesAt: string;
}

export interface FleetState {
  ships: ShipRecord[];
  /** Текущий заказ на верфи. null — верфь свободна. */
  build: ShipBuildRecord | null;
  /** Сколько кораблей разрешено и сколько уже есть. */
  limit: number;
  /** Причал и точки, куда встанут корабли. null — нет ни порта, ни верфи. */
  berth: DockedShip | null;
  /** Куда встанет каждый корабль, по порядку. */
  docked: DockedShip[];
}

export interface BuildShipInput {
  kind: string;
}

export function createShipService(db: Db) {
  /** Уровень ратуши: от него зависят лимит флота и открытие вида. */
  async function townhallLevel(userId: string): Promise<number | null> {
    const [row] = await db
      .select({ level: buildings.level })
      .from(buildings)
      .where(and(eq(buildings.userId, userId), eq(buildings.kind, "townhall")))
      .limit(1);
    return row ? row.level : null;
  }

  async function islandOf(userId: string): Promise<string> {
    const [user] = await db.select({ islandId: users.islandId }).from(users).where(eq(users.id, userId)).limit(1);
    return user?.islandId ?? "classic";
  }

  /** Сколько ступеней какой ветки куплено — для поправок от исследований. */
  async function boughtResearch(userId: string): Promise<Partial<Record<ResearchBranch, number>>> {
    const rows = await db
      .select({ branch: research.branch, n: sql<number>`count(*)::int` })
      .from(research)
      .where(eq(research.userId, userId))
      .groupBy(research.branch);
    const out: Partial<Record<ResearchBranch, number>> = {};
    for (const row of rows) {
      if ((RESEARCH_BRANCHES as readonly string[]).includes(row.branch)) {
        out[row.branch as ResearchBranch] = row.n;
      }
    }
    return out;
  }

  /**
   * Закрыть заказы, у которых истекло время, и выдать корабли.
   * Вызывается при каждом чтении флота и при заказе: иначе «постройка» висела бы,
   * пока игрок не зайдёт в нужный экран.
   */
  async function settleFinishedBuilds(userId: string): Promise<void> {
    const now = new Date();
    const done = await db
      .select()
      .from(shipBuilds)
      .where(and(eq(shipBuilds.userId, userId), sql`${shipBuilds.finishesAt} <= ${now}`));
    if (done.length === 0) return;

    const islandId = await islandOf(userId);
    await db.transaction(async (tx) => {
      for (const build of done) {
        const def = shipDefOf(build.kind);
        // Заказ на неизвестный вид (например, вид убрали из конфига) закрываем без корабля.
        if (def) {
          await tx.insert(ships).values({
            id: randomUUID(),
            userId,
            islandId,
            kind: build.kind,
            status: "docked",
            hp: def.hp,
            cargo: 0,
          });
        }
        await tx.delete(shipBuilds).where(eq(shipBuilds.id, build.id));
      }
    });
  }

  /** Проверить, что ресурсов хватает. */
  async function canAfford(userId: string, cost: Cost): Promise<boolean> {
    const [row] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
    if (!row) return false;
    return Object.entries(cost).every(([key, amount]) => (row[key as Resource] ?? 0) >= (amount ?? 0));
  }

  /** Клетки зданий вида: нужны для причала. */
  async function cellsOfKind(userId: string, kind: string): Promise<Cell[]> {
    const rows = await db
      .select({ anchorI: buildings.anchorI, anchorJ: buildings.anchorJ, rot: buildings.rot })
      .from(buildings)
      .where(and(eq(buildings.userId, userId), eq(buildings.kind, kind)));
    const out: Cell[] = [];
    for (const row of rows) {
      const shaped = footprintCells({ i: row.anchorI, j: row.anchorJ }, row.rot as Rotation, shapeOf(kind));
      out.push(...shaped);
    }
    return out;
  }

  /** Причал и раскладка флота по нему. */
  async function layoutFor(userId: string, shipCount: number, islandId: string): Promise<{ berth: DockedShip | null; docked: DockedShip[] }> {
    const [portCells, shipyardCells] = await Promise.all([
      cellsOfKind(userId, "port"),
      cellsOfKind(userId, "shipyard"),
    ]);
    const spec = getIsland(islandId);
    const berth = berthPoint({ portCells, shipyardCells }, ISLAND_SIZE, spec);
    if (!berth) return { berth: null, docked: [] };
    return { berth, docked: layOutFleet(berth, shipCount, ISLAND_SIZE, spec) };
  }

  return {
    /** Состояние флота: корабли, текущий заказ, лимит и точки у причала. */
    async state(userId: string): Promise<FleetState> {
      await settleFinishedBuilds(userId);

      const islandId = await islandOf(userId);
      const level = (await townhallLevel(userId)) ?? 0;

      const shipRows = await db.select().from(ships).where(eq(ships.userId, userId));
      const buildRows = await db.select().from(shipBuilds).where(eq(shipBuilds.userId, userId)).limit(1);
      // Порядок кораблей на причале не должен меняться от запроса к запросу.
      shipRows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));

      const list: ShipRecord[] = shipRows.map((row) => ({
        id: row.id,
        kind: row.kind as ShipKind,
        name: row.name,
        status: row.status as ShipRecord["status"],
        hp: row.hp,
        cargo: row.cargo,
        createdAt: row.createdAt.toISOString(),
      }));

      const build: ShipBuildRecord | null = buildRows[0]
        ? {
            id: buildRows[0].id,
            kind: buildRows[0].kind as ShipKind,
            shipyardId: buildRows[0].shipyardId,
            startedAt: buildRows[0].startedAt.toISOString(),
            finishesAt: buildRows[0].finishesAt.toISOString(),
          }
        : null;

      // Корабль, который ещё строится, тоже занимает место у причала: иначе на момент
      // завершения стройки может оказаться, что места нет.
      const { berth, docked } = await layoutFor(userId, list.length + (build ? 1 : 0), islandId);

      return {
        ships: list,
        build,
        limit: fleetLimitFor(level),
        berth,
        docked,
      };
    },

    /** Заказать корабль на верфи. */
    async build(userId: string, input: BuildShipInput): Promise<{ build: ShipBuildRecord }> {
      await settleFinishedBuilds(userId);

      const def = shipDefOf(input.kind);
      if (!def) throw new ShipError(400, "unknown_kind");

      const level = await townhallLevel(userId);
      if (level === null) throw new ShipError(409, "needs_townhall");
      // Верфь открывается раньше, чем корабль разрешён по уровню: проверяем оба условия.
      if (level < def.unlockAt) throw new ShipError(403, "not_unlocked");

      // Верфь: должна быть построена. Готовая — это status "ready", иначе она в очереди.
      const yards = await db
        .select({ id: buildings.id, status: buildings.status })
        .from(buildings)
        .where(and(eq(buildings.userId, userId), eq(buildings.kind, "shipyard")));
      if (yards.length === 0) throw new ShipError(409, "no_shipyard");
      const yard = yards[0]!;
      if (yard.status !== "ready") throw new ShipError(409, "shipyard_building");

      // Один заказ на верфь.
      const busy = await db.select({ id: shipBuilds.id }).from(shipBuilds).where(eq(shipBuilds.userId, userId));
      if (busy.length > 0) throw new ShipError(409, "shipyard_busy");

      // Лимит флота. Строящийся корабль считается: иначе можно набрать очередь сверх лимита.
      const [countRow] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(ships)
        .where(eq(ships.userId, userId));
      const owned = countRow?.n ?? 0;
      if (owned + busy.length >= fleetLimitFor(level)) throw new ShipError(409, "limit_reached");

      const effects = researchEffects(await boughtResearch(userId));
      // Остров «Дорогая стройка»: пока бонусов острова у кораблей нет, множитель 1.
      const cost = shipCost(def.kind);
      if (!(await canAfford(userId, cost))) throw new ShipError(402, "not_enough_resources");

      const now = new Date();
      const finishes = new Date(now.getTime() + shipBuildSeconds(def.kind, effects.shipBuildTime) * 1000);
      const id = randomUUID();

      await db.transaction(async (tx) => {
        const patch: Record<string, unknown> = {};
        for (const [key, amount] of Object.entries(cost)) {
          patch[key] = sql`${resources[key as Resource]} - ${amount ?? 0}`;
        }
        if (Object.keys(patch).length > 0) {
          await tx.update(resources).set(patch).where(eq(resources.userId, userId));
        }
        await tx.insert(shipBuilds).values({
          id,
          userId,
          shipyardId: yard.id,
          kind: def.kind,
          startedAt: now,
          finishesAt: finishes,
        });
      });

      return {
        build: {
          id,
          kind: def.kind,
          shipyardId: yard.id,
          startedAt: now.toISOString(),
          finishesAt: finishes.toISOString(),
        },
      };
    },

    /**
     * Отменить заказ. Возвращаем половину стоимости: полностью — способ обнулить
     * риск, ничего не теряя; ничего — слишком сурово, игрок мог нажать случайно.
     */
    async cancel(userId: string, buildId: string): Promise<{ refunded: Cost }> {
      const [row] = await db
        .select()
        .from(shipBuilds)
        .where(and(eq(shipBuilds.id, buildId), eq(shipBuilds.userId, userId)))
        .limit(1);
      if (!row) throw new ShipError(404, "build_not_found");

      const back = shipRefund(row.kind);
      await db.transaction(async (tx) => {
        const patch: Record<string, unknown> = {};
        for (const [key, amount] of Object.entries(back)) {
          if (!amount) continue;
          patch[key] = sql`${resources[key as Resource]} + ${amount}`;
        }
        if (Object.keys(patch).length > 0) {
          await tx.update(resources).set(patch).where(eq(resources.userId, userId));
        }
        await tx.delete(shipBuilds).where(eq(shipBuilds.id, row.id));
      });
      return { refunded: back };
    },

    /** Переименовать корабль. */
    async rename(userId: string, shipId: string, name: string): Promise<ShipRecord> {
      const trimmed = name.trim();
      if (trimmed.length === 0 || trimmed.length > 32) throw new ShipError(400, "bad_name");
      const [row] = await db
        .update(ships)
        .set({ name: trimmed })
        .where(and(eq(ships.id, shipId), eq(ships.userId, userId)))
        .returning();
      if (!row) throw new ShipError(404, "ship_not_found");
      return {
        id: row.id,
        kind: row.kind as ShipKind,
        name: row.name,
        status: row.status as ShipRecord["status"],
        hp: row.hp,
        cargo: row.cargo,
        createdAt: row.createdAt.toISOString(),
      };
    },

    /**
     * Убрать корабль. Пока доступно только в отладочном режиме — в игре корабль
     * должен сначала вернуться в порт, а продажи нет.
     */
    async remove(userId: string, shipId: string): Promise<void> {
      const [row] = await db
        .select({ status: ships.status })
        .from(ships)
        .where(and(eq(ships.id, shipId), eq(ships.userId, userId)))
        .limit(1);
      if (!row) throw new ShipError(404, "ship_not_found");
      if (row.status !== "docked") throw new ShipError(409, "ship_not_docked");
      await db.delete(ships).where(eq(ships.id, shipId));
    },

    /** Снести все корабли и заказы. Только для тестов и отладки. */
    async wipe(userId: string): Promise<void> {
      await db.delete(shipBuilds).where(eq(shipBuilds.userId, userId));
      await db.delete(ships).where(eq(ships.userId, userId));
    },

    /** Сколько кораблей разрешено при текущем уровне ратуши — для интерфейса. */
    async limit(userId: string): Promise<number> {
      return fleetLimitFor((await townhallLevel(userId)) ?? 0);
    },
  };
}

export type ShipService = ReturnType<typeof createShipService>;

/** Пригодится роутам: проверка, что вид существует. */
export function isKnownShipKind(kind: string): boolean {
  return shipDefOf(kind) !== null;
}

/** Стоимость постройки для интерфейса: показываем до заказа. */
export function shipCostFor(kind: string): Cost {
  return shipCost(kind);
}

/** Описание вида для подсказки; null — неизвестный вид. */
export function shipHint(kind: string): { name: string; unlockAt: number; def: ReturnType<typeof shipDefOf> } | null {
  const def = shipDefOf(kind);
  if (!def) return null;
  return { name: def.name, unlockAt: def.unlockAt, def };
}

/** Пригодится тестам: сколько секунд строить. */
export function buildSecondsFor(kind: string): number {
  return shipBuildSeconds(kind);
}

/** Пригодится тестам: форма здания верфи — для проверки клеток. */
export function yardShape() {
  return defOf("shipyard")?.shape ?? null;
}
