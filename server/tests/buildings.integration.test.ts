import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const sent = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) {
    sent.set(to, code);
  },
  async sendPasswordReset(to, link) {
    sent.set(`${to}:reset`, link);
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

/** Пользователь с выбранным островом. */
async function islandUser(): Promise<{ token: string; islandId: string }> {
  const email = `build-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "build-password-123",
    nickname: `build-${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;

  const islands = await call("GET", "/auth/me", token);
  expect((islands.json() as { islandId: string | null }).islandId).toBeNull();

  const pick = await call("PUT", "/me/island", token, { islandId: "classic" });
  expect(pick.statusCode).toBe(200);
  return { token, islandId: "classic" };
}

/** Ищет пару соседних клеток, подходящих под застройку. */
async function findSpot(token: string): Promise<{ anchorI: number; anchorJ: number }> {
  for (let i = 15; i < 25; i++) {
    for (let j = 15; j < 25; j++) {
      const res = await call("POST", "/me/buildings", token, { kind: "house", anchorI: i, anchorJ: j, rot: 0 });
      if (res.statusCode === 201) {
        await call("DELETE", `/me/buildings/${(res.json() as { id: string }).id}`, token);
        return { anchorI: i, anchorJ: j };
      }
    }
  }
  throw new Error("нет свободной клетки");
}

describe("buildings", () => {
  it("требует авторизации", async () => {
    const res = await call("GET", "/me/buildings");
    expect(res.statusCode).toBe(401);
  });

  it("без выбранного острова постройка отклоняется", async () => {
    const email = `noisland-${randomUUID()}@example.test`;
    await call("POST", "/auth/register", undefined, {
    email,
    password: "build-password-123",
    nickname: `build-${randomUUID().slice(0, 8)}`,
  });
    const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
    const token = (verify.json() as { accessToken: string }).accessToken;

    const res = await call("POST", "/me/buildings", token, { kind: "house", anchorI: 20, anchorJ: 20, rot: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "island_not_chosen" });
  });

  it("ставит, читает, двигает и удаляет постройку", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    const created = await call("POST", "/me/buildings", token, { kind: "house", ...spot, rot: 0 });
    expect(created.statusCode).toBe(201);
    const building = created.json() as { id: string; kind: string; anchorI: number };
    expect(building.kind).toBe("house");

    const list = await call("GET", "/me/buildings", token);
    expect((list.json() as { buildings: unknown[] }).buildings).toHaveLength(1);

    const other = await findSpot(token);
    const moved = await call("PATCH", `/me/buildings/${building.id}`, token, { ...other, rot: 1 });
    expect(moved.statusCode).toBe(200);

    const removed = await call("DELETE", `/me/buildings/${building.id}`, token);
    expect(removed.statusCode).toBe(204);

    const empty = await call("GET", "/me/buildings", token);
    expect((empty.json() as { buildings: unknown[] }).buildings).toHaveLength(0);
  });

  it("не даёт поставить две постройки на одну клетку", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    const first = await call("POST", "/me/buildings", token, { kind: "house", ...spot, rot: 0 });
    expect(first.statusCode).toBe(201);

    const second = await call("POST", "/me/buildings", token, { kind: "dock", ...spot, rot: 0 });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: "cell_occupied" });
  });

  it("отклоняет клетку за пределами острова и выдумку вместо типа", async () => {
    const { token } = await islandUser();
    const outside = await call("POST", "/me/buildings", token, { kind: "house", anchorI: 39, anchorJ: 39, rot: 0 });
    expect([400, 409]).toContain(outside.statusCode);

    const badKind = await call("POST", "/me/buildings", token, { kind: "castle", anchorI: 20, anchorJ: 20, rot: 0 });
    expect(badKind.statusCode).toBe(400);
  });

  it("разные виды занимают разное число клеток", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    // Склад занимает квадрат 2x2, башня — одну клетку.
    const warehouse = await call("POST", "/me/buildings", token, { kind: "warehouse", ...spot, rot: 0 });
    expect(warehouse.statusCode).toBe(201);
    const w = warehouse.json() as { id: string; kind: string };

    // Соседняя по диагонали клетка входит в квадрат склада — должна быть занята.
    const diag = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: spot.anchorI + 1,
      anchorJ: spot.anchorJ + 1,
      rot: 0,
    });
    expect(diag.statusCode).toBe(409);

    // А клетка через одну по прямой — свободна.
    const far = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: spot.anchorI + 3,
      anchorJ: spot.anchorJ,
      rot: 0,
    });
    expect(far.statusCode).toBe(201);

    await call("DELETE", `/me/buildings/${w.id}`, token);
  });

  it("причал занимает три клетки, башня одна", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    const dock = await call("POST", "/me/buildings", token, { kind: "dock", ...spot, rot: 0 });
    expect(dock.statusCode).toBe(201);
    const d = dock.json() as { id: string };

    // Вторая и третья клетки причала заняты, четвёртая свободна.
    const second = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: spot.anchorI + 1,
      anchorJ: spot.anchorJ,
      rot: 0,
    });
    expect(second.statusCode).toBe(409);

    const fourth = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: spot.anchorI + 3,
      anchorJ: spot.anchorJ,
      rot: 0,
    });
    expect(fourth.statusCode).toBe(201);

    await call("DELETE", `/me/buildings/${d.id}`, token);
  });

  it("башня занимает одну клетку: рядом помещается другая постройка", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    const tower = await call("POST", "/me/buildings", token, { kind: "tower", ...spot, rot: 0 });
    expect(tower.statusCode).toBe(201);
    const t = tower.json() as { id: string };

    // Соседняя клетка свободна — прежде дом занимал две, и она была бы занята.
    const next = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: spot.anchorI + 1,
      anchorJ: spot.anchorJ,
      rot: 0,
    });
    expect(next.statusCode).toBe(201);

    await call("DELETE", `/me/buildings/${t.id}`, token);
  });

  it("вид постройки сохраняется и возвращается", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    for (const kind of ["house", "dock", "tower", "warehouse"]) {
      const res = await call("POST", "/me/buildings", token, { kind, ...spot, rot: 0 });
      if (res.statusCode !== 201) continue;
      const created = res.json() as { id: string; kind: string };
      expect(created.kind).toBe(kind);

      const list = await call("GET", "/me/buildings", token);
      const found = (list.json() as { buildings: { id: string; kind: string }[] }).buildings.find((b) => b.id === created.id);
      expect(found?.kind).toBe(kind);

      await call("DELETE", `/me/buildings/${created.id}`, token);
    }
  });

  it("при переносе форма постройки не меняется", async () => {
    const { token } = await islandUser();
    const spot = await findSpot(token);

    const warehouse = await call("POST", "/me/buildings", token, { kind: "warehouse", ...spot, rot: 0 });
    expect(warehouse.statusCode).toBe(201);
    const w = warehouse.json() as { id: string };

    const other = await findSpot(token);
    const moved = await call("PATCH", `/me/buildings/${w.id}`, token, { ...other, rot: 0 });
    expect(moved.statusCode).toBe(200);

    // После переноса склад по-прежнему занимает квадрат: диагональ занята.
    const diag = await call("POST", "/me/buildings", token, {
      kind: "tower",
      anchorI: other.anchorI + 1,
      anchorJ: other.anchorJ + 1,
      rot: 0,
    });
    expect(diag.statusCode).toBe(409);

    await call("DELETE", `/me/buildings/${w.id}`, token);
  });

  it("не даёт трогать чужую постройку", async () => {
    const owner = await islandUser();
    const spot = await findSpot(owner.token);
    const created = await call("POST", "/me/buildings", owner.token, { kind: "house", ...spot, rot: 0 });
    const id = (created.json() as { id: string }).id;

    const stranger = await islandUser();
    const res = await call("DELETE", `/me/buildings/${id}`, stranger.token);
    expect(res.statusCode).toBe(404);
  });
});
