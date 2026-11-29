import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, resources, shipBuilds, ships, users } from "../src/schema";

/*
 * Верфь и корабли через HTTP и настоящую базу.
 *
 * Проверяем правила этапа 1.6: без верфи заказать нельзя, верфь должна быть достроена,
 * лимит флота считается по ратуше, ресурсы списываются, заказ закрывается сам по времени,
 * отмена возвращает половину, корабль встаёт у причала.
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

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });

beforeAll(async () => {
  await redis.connect();
  await app.ready();
});

afterAll(async () => {
  await app.close();
  redis.disconnect();
  await pool.end();
});

function ip(): string {
  return `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
}

async function call(method: string, url: string, token?: string, body?: unknown): Promise<LightMyRequestResponse> {
  return await app.inject({
    method: method as "GET",
    url,
    payload: body as Record<string, unknown> | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    remoteAddress: ip(),
  });
}

interface Player {
  token: string;
  userId: string;
}

async function player(): Promise<Player> {
  const email = `s-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "ship-password-123",
    nickname: `s${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = await call("GET", "/auth/me", token);
  const userId = (me.json() as { id: string }).id;
  // Стартовый шлюп (этап 1.7) проверяет contracts.integration.test.ts. Здесь убираем его,
  // чтобы тесты очереди и лимита считали флот от пустого места, как и задумано.
  await db.delete(ships).where(eq(ships.userId, userId));
  await db.update(users).set({ starterShipId: null }).where(eq(users.id, userId));
  return { token, userId };
}

/** Ратуша нужного уровня, минуя таймеры. */
async function setTownhall(p: Player, level: number): Promise<void> {
  const rows = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
  const hall = rows.find((r) => r.kind === "townhall");
  if (hall) {
    await db.update(buildings).set({ level, status: "ready" }).where(eq(buildings.id, hall.id));
    return;
  }
  await db.insert(buildings).values({
    id: randomUUID(),
    userId: p.userId,
    islandId: "classic",
    kind: "townhall",
    anchorI: 18,
    anchorJ: 18,
    rot: 0,
    level,
    status: "ready",
  });
}

/** Построенная верфь у воды. */
async function giveShipyard(p: Player, anchorI = 20, anchorJ = 24, status: "ready" | "building" = "ready"): Promise<string> {
  await db.delete(buildings).where(and(eq(buildings.userId, p.userId), eq(buildings.kind, "shipyard")));
  const id = randomUUID();
  await db.insert(buildings).values({
    id,
    userId: p.userId,
    islandId: "classic",
    kind: "shipyard",
    anchorI,
    anchorJ,
    rot: 0,
    level: 1,
    status,
  });
  return id;
}

/** Порт у воды: от него считается причал. */
async function givePort(p: Player, anchorI = 24, anchorJ = 26): Promise<void> {
  await db.delete(buildings).where(and(eq(buildings.userId, p.userId), eq(buildings.kind, "port")));
  await db.insert(buildings).values({
    id: randomUUID(),
    userId: p.userId,
    islandId: "classic",
    kind: "port",
    anchorI,
    anchorJ,
    rot: 0,
    level: 1,
    status: "ready",
  });
}

async function fund(p: Player, amount = 1_000_000): Promise<void> {
  await db
    .update(resources)
    .set({ wood: amount, cloth: amount, metal: amount, provisions: amount, gold: amount })
    .where(eq(resources.userId, p.userId));
}

async function gold(p: Player): Promise<number> {
  const [row] = await db.select().from(resources).where(eq(resources.userId, p.userId));
  return row!.wood;
}

/** Досрочно закрыть стройку: ждать 5 минут в тестах нельзя. */
async function finishBuild(p: Player): Promise<void> {
  await db
    .update(shipBuilds)
    .set({ finishesAt: new Date(Date.now() - 1000) })
    .where(eq(shipBuilds.userId, p.userId));
}

interface FleetBody {
  ships: Array<{ id: string; kind: string; status: string; hp: number; cargo: number; name: string | null }>;
  build: { id: string; kind: string; finishesAt: string } | null;
  limit: number;
  berth: { i: number; j: number; yaw: number } | null;
  docked: Array<{ i: number; j: number; yaw: number }>;
}

async function fleet(p: Player): Promise<FleetBody> {
  return (await call("GET", "/me/ships", p.token)).json() as FleetBody;
}

describe("верфь: условия заказа", () => {
  it("без ратуши флот пуст и заказать нельзя", async () => {
    const p = await player();
    await fund(p);
    const state = await fleet(p);
    expect(state.ships).toEqual([]);
    expect(state.build).toBeNull();
    expect(state.limit).toBe(0);

    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "needs_townhall" });
  });

  it("на 2 уровне ратуши корабль ещё закрыт", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 2);
    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_unlocked" });
  });

  it("на 3 уровне без верфи — no_shipyard", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "no_shipyard" });
  });

  it("недостроенная верфь не принимает заказ", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p, 20, 24, "building");
    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "shipyard_building" });
  });

  it("без ресурсов — not_enough_resources", async () => {
    const p = await player();
    await setTownhall(p, 3);
    await giveShipyard(p);
    await db.update(resources).set({ wood: 0, cloth: 0, metal: 0 }).where(eq(resources.userId, p.userId));
    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(402);
    expect(res.json()).toEqual({ error: "not_enough_resources" });
  });

  it("неизвестный вид отклоняется схемой", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    await giveShipyard(p);
    const res = await call("POST", "/me/ships", p.token, { kind: "galleon" });
    expect(res.statusCode).toBe(400);
  });

  it("заказ списывает ресурсы и создаёт очередь", async () => {
    const p = await player();
    await fund(p, 1000);
    await setTownhall(p, 3);
    await giveShipyard(p);

    const before = await gold(p);
    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(201);

    const after = await gold(p);
    expect(after).toBeLessThan(before);

    const state = await fleet(p);
    expect(state.build).not.toBeNull();
    expect(state.build!.kind).toBe("sloop");
    expect(state.ships).toEqual([]);
  });

  it("вторая стройка на занятой верфи отклоняется", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    await giveShipyard(p);
    expect((await call("POST", "/me/ships", p.token, { kind: "sloop" })).statusCode).toBe(201);

    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "shipyard_busy" });
  });
});

describe("верфь: завершение стройки", () => {
  it("по истечении времени корабль появляется сам", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });

    // Первое чтение до срока: заказ ещё висит.
    expect((await fleet(p)).ships.length).toBe(0);

    await finishBuild(p);

    const state = await fleet(p);
    expect(state.build).toBeNull();
    expect(state.ships.length).toBe(1);
    expect(state.ships[0]!.kind).toBe("sloop");
    expect(state.ships[0]!.status).toBe("docked");
    expect(state.ships[0]!.hp).toBeGreaterThan(0);
  });

  it("корабль не появляется дважды", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);

    await fleet(p);
    await fleet(p);
    const rows = await db.select().from(ships).where(eq(ships.userId, p.userId));
    expect(rows.length).toBe(1);
  });

  it("после освобождения верфи можно заказать следующий", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);
    await fleet(p);
    expect((await call("POST", "/me/ships", p.token, { kind: "sloop" })).statusCode).toBe(201);
  });
});

describe("верфь: лимит флота", () => {
  it("на 3 уровне больше одного корабля не заказать", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);
    expect((await fleet(p)).ships.length).toBe(1);

    const res = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "limit_reached" });
  });

  it("на 5 уровне лимит равен двум", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    await giveShipyard(p);
    expect((await fleet(p)).limit).toBe(2);
  });
});

describe("верфь: отмена заказа", () => {
  it("отмена возвращает половину и убирает заказ", async () => {
    const p = await player();
    await fund(p, 1000);
    await setTownhall(p, 3);
    await giveShipyard(p);

    const created = await call("POST", "/me/ships", p.token, { kind: "sloop" });
    const buildId = (created.json() as { build: { id: string } }).build.id;
    // Тратим ещё ресурсы, чтобы было видно прибавку от возврата.
    await db.update(resources).set({ wood: 0, cloth: 0, metal: 0 }).where(eq(resources.userId, p.userId));

    const res = await call("DELETE", `/me/ships/builds/${buildId}`, p.token);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { refunded: Record<string, number> };
    expect(body.refunded.wood).toBeGreaterThan(0);

    const state = await fleet(p);
    expect(state.build).toBeNull();
    expect(await gold(p)).toBe(body.refunded.wood);
  });

  it("отмена чужого заказа — 404", async () => {
    const a = await player();
    await fund(a);
    await setTownhall(a, 3);
    await giveShipyard(a);
    const created = await call("POST", "/me/ships", a.token, { kind: "sloop" });
    const buildId = (created.json() as { build: { id: string } }).build.id;

    const b = await player();
    const res = await call("DELETE", `/me/ships/builds/${buildId}`, b.token);
    expect(res.statusCode).toBe(404);
  });
});

describe("верфь: причал", () => {
  it("без порта причалом служит верфь, корабль в воде", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);

    const state = await fleet(p);
    expect(state.berth).not.toBeNull();
    expect(state.docked.length).toBe(1);
    expect(Number.isFinite(state.berth!.i)).toBe(true);
  });

  it("с портом причал считается от порта", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    await giveShipyard(p, 20, 24);
    await givePort(p, 24, 26);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);
    await fleet(p);

    const state = await fleet(p);
    expect(state.berth).not.toBeNull();
    expect(state.docked.length).toBeGreaterThanOrEqual(1);
  });

  it("без верфи и порта причала нет", async () => {
    const p = await player();
    await setTownhall(p, 3);
    const state = await fleet(p);
    expect(state.berth).toBeNull();
    expect(state.docked).toEqual([]);
  });
});

describe("верфь: переименование", () => {
  it("имя сохраняется", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);
    const shipId = (await fleet(p)).ships[0]!.id;

    const res = await call("PUT", `/me/ships/${shipId}/name`, p.token, { name: "Бухта" });
    expect(res.statusCode).toBe(200);
    expect((await fleet(p)).ships[0]!.name).toBe("Бухта");
  });

  it("пустое имя отклоняется", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 3);
    await giveShipyard(p);
    await call("POST", "/me/ships", p.token, { kind: "sloop" });
    await finishBuild(p);
    const shipId = (await fleet(p)).ships[0]!.id;

    const res = await call("PUT", `/me/ships/${shipId}/name`, p.token, { name: "" });
    expect(res.statusCode).toBe(400);
  });
});

describe("верфь: доступ", () => {
  it("без токена — 401", async () => {
    expect((await call("GET", "/me/ships")).statusCode).toBe(401);
    expect((await call("POST", "/me/ships", undefined, { kind: "sloop" })).statusCode).toBe(401);
  });

  it("чужой корабль не виден", async () => {
    const a = await player();
    const b = await player();
    await fund(a);
    await setTownhall(a, 3);
    await giveShipyard(a);
    await call("POST", "/me/ships", a.token, { kind: "sloop" });
    await finishBuild(a);
    const shipId = (await fleet(a)).ships[0]!.id;

    const res = await call("DELETE", `/me/ships/${shipId}`, b.token);
    expect(res.statusCode).toBe(404);
  });
});
