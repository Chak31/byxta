import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, decorInventory, resources } from "../src/schema";

/*
 * Ресурсы, магазин декора и отладочные действия.
 *
 * Отладочные маршруты (/me/dev/*) выключены, если не передан
 * DEV_EXPOSE_CODE. Здесь проверяются оба режима.
 */

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const sent = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) {
    sent.set(to, code);
  },
  async sendPasswordReset(to, link) {
    sent.set(to, link);
  },
};

// allowDevTools = true: проверяем, что кнопки работают в разработке.
const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: true });
// Отдельное приложение без отладочных прав: маршруты должны отказывать.
const prodApp = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  await prodApp.ready();
});

afterAll(async () => {
  await app.close();
  await prodApp.close();
  redis.disconnect();
  await pool.end();
});

const ip = () => `10.2.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;

async function call(
  target: typeof app,
  method: string,
  url: string,
  token?: string,
  body?: unknown,
) {
  return await target.inject({
    method: method as "GET",
    url,
    payload: body as Record<string, unknown> | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    remoteAddress: ip(),
  });
}

async function player(): Promise<{ token: string; userId: string }> {
  const email = `p-${randomUUID()}@example.test`;
  await call(app, "POST", "/auth/register", undefined, {
    email,
    password: "player-password-123",
    nickname: `p${randomUUID().slice(0, 8)}`,
  });
  const verify = await call(app, "POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  await call(app, "PUT", "/me/island", token, { islandId: "classic" });
  const me = await call(app, "GET", "/auth/me", token);
  return { token, userId: (me.json() as { id: string }).id };
}

describe("ресурсы", () => {
  it("требуют авторизации", async () => {
    expect((await call(app, "GET", "/me/player")).statusCode).toBe(401);
  });

  it("отдают ресурсы, лимит склада и строителей", async () => {
    const p = await player();
    const res = await call(app, "GET", "/me/player", p.token);
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      resources: Record<string, number>;
      limit: number;
      storageLevel: number;
      builders: { used: number; total: number };
    };
    expect(body.resources.wood).toBeGreaterThan(0);
    expect(body.limit).toBe(600); // склад 1 уровня
    expect(body.storageLevel).toBe(1);
    expect(body.builders.total).toBe(3);
  });

  it("лимит растёт от уровня склада", async () => {
    const p = await player();
    await db.insert(buildings).values({
      id: randomUUID(),
      userId: p.userId,
      islandId: "classic",
      kind: "warehouse",
      anchorI: 20,
      anchorJ: 20,
      rot: 0,
      level: 10,
      status: "ready",
    });
    const body = (await call(app, "GET", "/me/player", p.token)).json() as { limit: number; storageLevel: number };
    expect(body.storageLevel).toBe(10);
    expect(body.limit).toBeGreaterThan(1500);
  });
});

describe("магазин декора", () => {
  it("отдаёт три вида с ценами", async () => {
    const p = await player();
    const body = (await call(app, "GET", "/me/shop", p.token)).json() as {
      gold: number;
      items: Array<{ kind: string; price: number; purchased: number; inPanel: number }>;
    };
    expect(body.items.length).toBe(4);
    expect(body.items.map((i) => i.kind).sort()).toEqual(["decor_fountain", "decor_lamp", "decor_palm", "decor_statue"]);
    expect(body.items.every((i) => i.price > 0)).toBe(true);
    expect(body.gold).toBeGreaterThan(0);
  });

  it("покупка списывает золото и добавляет в инвентарь", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 1000 }).where(eq(resources.userId, p.userId));

    const before = (await call(app, "GET", "/me/shop", p.token)).json() as { gold: number };
    const buy = await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 2 });
    expect(buy.statusCode).toBe(200);

    const after = (await call(app, "GET", "/me/shop", p.token)).json() as {
      gold: number;
      items: Array<{ kind: string; purchased: number; inPanel: number }>;
    };
    const palm = after.items.find((i) => i.kind === "decor_palm")!;
    // Пальма стоит 40, купили две.
    expect(after.gold).toBe(before.gold - 80);
    expect(palm.purchased).toBe(2);
    expect(palm.inPanel).toBe(2); // на острове ещё ничего нет
  });

  it("без золота покупка отклоняется", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 0 }).where(eq(resources.userId, p.userId));
    const res = await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 1 });
    expect(res.statusCode).toBe(402);
    expect(res.json()).toEqual({ error: "not_enough_gold" });
  });

  it("чужой вид декора отклоняется", async () => {
    const p = await player();
    const res = await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_castle", count: 1 });
    expect(res.statusCode).toBe(400);
  });

  it("количество вне диапазона отклоняется", async () => {
    const p = await player();
    expect((await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 0 })).statusCode).toBe(400);
    expect((await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 100 })).statusCode).toBe(400);
  });

  it("купленное в панели уменьшается, когда декор стоит на острове", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 5000 }).where(eq(resources.userId, p.userId));
    await call(app, "POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 3 });
    // Декор ставится только при ратуше: без неё на острове ничего не строится.
    await db.insert(buildings).values({
      id: randomUUID(),
      userId: p.userId,
      islandId: "classic",
      kind: "townhall",
      anchorI: 15,
      anchorJ: 15,
      rot: 0,
      level: 1,
      status: "ready",
    });

    // Две пальмы поставили на остров.
    for (const [i, j] of [[21, 21], [22, 22]]) {
      const res = await call(app, "POST", "/me/buildings", p.token, {
        kind: "decor_palm",
        anchorI: i,
        anchorJ: j,
        rot: 0,
      });
      expect(res.statusCode).toBe(201);
    }

    const items = ((await call(app, "GET", "/me/shop", p.token)).json() as {
      items: Array<{ kind: string; purchased: number; placed: number; inPanel: number }>;
    }).items;
    const palm = items.find((i) => i.kind === "decor_palm")!;
    expect(palm.purchased).toBe(3);
    expect(palm.placed).toBe(2);
    expect(palm.inPanel).toBe(1);
  });
});

describe("отладочное удаление", () => {
  it("удаляет все здания", async () => {
    const p = await player();
    await db.insert(buildings).values({
      id: randomUUID(),
      userId: p.userId,
      islandId: "classic",
      kind: "warehouse",
      anchorI: 20,
      anchorJ: 20,
      rot: 0,
      level: 1,
      status: "ready",
    });

    const res = await call(app, "DELETE", "/me/dev/buildings", p.token);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { removed: number }).removed).toBe(1);

    const left = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
    expect(left).toEqual([]);
  });

  it("удаляет декор, но не трогает остальные постройки", async () => {
    const p = await player();
    await db.insert(buildings).values([
      {
        id: randomUUID(),
        userId: p.userId,
        islandId: "classic",
        kind: "warehouse",
        anchorI: 20,
        anchorJ: 20,
        rot: 0,
        level: 1,
        status: "ready",
      },
      {
        id: randomUUID(),
        userId: p.userId,
        islandId: "classic",
        kind: "decor_palm",
        anchorI: 22,
        anchorJ: 22,
        rot: 0,
        level: 1,
        status: "ready",
      },
    ]);
    await db.insert(decorInventory).values({ userId: p.userId, kind: "decor_palm", purchased: 5 });

    const res = await call(app, "DELETE", "/me/dev/decor", p.token);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { removed: number }).removed).toBe(1);

    const left = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
    expect(left.map((b) => b.kind)).toEqual(["warehouse"]);

    const inv = await db.select().from(decorInventory).where(eq(decorInventory.userId, p.userId));
    expect(inv).toEqual([]);
  });

  it("в продакшене отладочные маршруты выключены", async () => {
    const p = await player();
    const res = await call(prodApp, "DELETE", "/me/dev/buildings", p.token);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dev_tools_disabled" });

    const decor = await call(prodApp, "DELETE", "/me/dev/decor", p.token);
    expect(decor.statusCode).toBe(403);
  });

  it("без авторизации не работают", async () => {
    expect((await call(app, "DELETE", "/me/dev/buildings")).statusCode).toBe(401);
    expect((await call(app, "DELETE", "/me/dev/decor")).statusCode).toBe(401);
  });
});
