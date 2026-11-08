import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import {
  DECOR_KINDS,
  DECOR_PRICES,
  isDecor,
  storageLimit,
  type DecorKind,
} from "@buhta/shared/buildingKinds";
import type { Db } from "./db";
import { buildings, builders, decorInventory, resources } from "./schema";

/**
 * Ресурсы, строители и магазин декора.
 *
 * Ресурсы читаются вместе с лимитом склада: клиенту нужны оба числа, чтобы
 * показать «380 из 2000». Лимит считает сервер — клиент его только рисует.
 */

interface Deps {
  db: Db;
  jwtSecret: string;
  /** Разрешены ли разрушительные отладочные действия. */
  allowDevTools: boolean;
}

/** Проверка токена вынесена в routes.ts, здесь только работа с данными. */
export function createPlayerService(db: Db) {
  /** Ресурсы игрока. Если строки нет — создаём с нулями. */
  async function ensureResources(userId: string) {
    await db.insert(resources).values({ userId }).onConflictDoNothing();
    const [row] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
    return row!;
  }

  /** Сколько строителей всего и сколько занято. */
  async function builderState(userId: string) {
    const [row] = await db.select().from(builders).where(eq(builders.userId, userId)).limit(1);
    const total = row?.total ?? 3;
    const [busy] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(buildings)
      .where(and(eq(buildings.userId, userId), eq(buildings.status, "building")));
    return { used: busy?.n ?? 0, total };
  }

  /** Инвентарь декора: куплено и сколько стоит на острове. */
  async function decorState(userId: string) {
    const rows = await db.select().from(decorInventory).where(eq(decorInventory.userId, userId));
    const placed = await db
      .select({ kind: buildings.kind, n: sql<number>`count(*)::int` })
      .from(buildings)
      .where(eq(buildings.userId, userId))
      .groupBy(buildings.kind);

    const placedMap = new Map(placed.map((p) => [p.kind, p.n]));
    return DECOR_KINDS.map((kind) => {
      const bought = rows.find((r) => r.kind === kind)?.purchased ?? 0;
      const onIsland = placedMap.get(kind) ?? 0;
      return {
        kind,
        name: kind,
        price: DECOR_PRICES[kind],
        purchased: bought,
        placed: onIsland,
        // Сколько лежит в панели: купленное минус поставленное.
        inPanel: Math.max(0, bought - onIsland),
      };
    });
  }

  return {
    async me(userId: string) {
      const res = await ensureResources(userId);

      // Лимит склада зависит только от уровня склада. Ратуша на него
      // не влияет — так решено в docs/buildings.md.
      const [warehouse] = await db
        .select({ level: buildings.level })
        .from(buildings)
        .where(and(eq(buildings.userId, userId), eq(buildings.kind, "warehouse")))
        .limit(1);
      const level = warehouse?.level && warehouse.level > 0 ? warehouse.level : 1;
      const limit = storageLimit(level);

      return {
        resources: {
          wood: res.wood,
          cloth: res.cloth,
          metal: res.metal,
          provisions: res.provisions,
          gold: res.gold,
          dubloons: res.dubloons,
        },
        // Лимит общий для всех ресурсов склада; дублоны в него не входят.
        limit,
        storageLevel: level,
        builders: await builderState(userId),
      };
    },

    async buyDecor(userId: string, kind: string, count: number) {
      if (!isDecor(kind)) return { error: "unknown_decor" as const };
      if (!Number.isInteger(count) || count <= 0 || count > 99) return { error: "bad_count" as const };

      const cost = DECOR_PRICES[kind as DecorKind] * count;
      await ensureResources(userId);
      const [res] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
      if (!res || res.gold < cost) return { error: "not_enough_gold" as const };

      // Списываем и добавляем одной транзакцией: иначе при сбое золото
      // уйдёт, а декор не появится.
      await db.transaction(async (tx) => {
        await tx
          .update(resources)
          .set({ gold: sql`${resources.gold} - ${cost}` })
          .where(eq(resources.userId, userId));
        await tx
          .insert(decorInventory)
          .values({ userId, kind, purchased: count })
          .onConflictDoUpdate({
            target: [decorInventory.userId, decorInventory.kind],
            set: { purchased: sql`${decorInventory.purchased} + ${count}` },
          });
      });

      return { decor: await decorState(userId) };
    },

    async shop(userId: string) {
      await ensureResources(userId);
      const [res] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
      return { gold: res?.gold ?? 0, dubloons: res?.dubloons ?? 0, items: await decorState(userId) };
    },

    /** Удалить все постройки игрока. Только для отладки. */
    async wipe(userId: string) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(buildings)
        .where(eq(buildings.userId, userId));
      await db.delete(buildings).where(eq(buildings.userId, userId));
      return { removed: row?.n ?? 0 };
    },

    /** Удалить купленный декор: и с острова, и из инвентаря. Только для отладки. */
    async wipeDecor(userId: string) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(buildings)
        .where(eq(buildings.userId, userId));
      const decorRows = await db.select().from(buildings).where(eq(buildings.userId, userId));
      const decorOnIsland = decorRows.filter((b) => isDecor(b.kind)).length;

      await db.delete(decorInventory).where(eq(decorInventory.userId, userId));
      // Убираем только декор с острова, остальные постройки не трогаем.
      for (const b of decorRows) {
        if (isDecor(b.kind)) {
          await db.delete(buildings).where(eq(buildings.id, b.id));
        }
      }
      return { removed: decorOnIsland, totalBuildings: row?.n ?? 0 };
    },
  };
}

export type PlayerService = ReturnType<typeof createPlayerService>;

/** Маршруты ресурсов, магазина и отладочных действий. */
export function registerPlayerRoutes(app: FastifyInstance, deps: Deps, service: PlayerService, currentUserId: (auth?: string) => Promise<string>): void {
  app.get("/me/player", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await service.me(userId);
  });

  app.get("/me/shop", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await service.shop(userId);
  });

  app.post<{ Body: { kind: string; count: number } }>(
    "/me/shop/decor",
    {
      schema: {
        body: {
          type: "object",
          required: ["kind", "count"],
          properties: {
            kind: { type: "string", enum: [...DECOR_KINDS] },
            count: { type: "integer", minimum: 1, maximum: 99 },
          },
        },
      },
    },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      const result = await service.buyDecor(userId, req.body.kind, req.body.count);
      if ("error" in result) {
        const code = result.error === "not_enough_gold" ? 402 : 400;
        return reply.code(code).send({ error: result.error });
      }
      return result;
    },
  );

  // Отладочные действия. Отдельный префикс /me/dev: путь /me/buildings/all
  // перехватился бы маршрутом /me/buildings/:id, зарегистрированным раньше.
  // В продакшене выключены: allowDevTools = DEV_EXPOSE_CODE.
  app.delete("/me/dev/buildings", async (req, reply) => {
    if (!deps.allowDevTools) return reply.code(403).send({ error: "dev_tools_disabled" });
    const userId = await currentUserId(req.headers.authorization);
    return await service.wipe(userId);
  });

  app.delete("/me/dev/decor", async (req, reply) => {
    if (!deps.allowDevTools) return reply.code(403).send({ error: "dev_tools_disabled" });
    const userId = await currentUserId(req.headers.authorization);
    return await service.wipeDecor(userId);
  });
}
