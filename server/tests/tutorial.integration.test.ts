import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { PREVIEW_ISLANDS, getIsland } from "@buhta/shared/island";
import { buildableSetOf, sitingProblem } from "@buhta/shared/siting";
import { footprintCells } from "@buhta/shared/placement";
import { shapeOf } from "@buhta/shared/buildingKinds";
import { and, eq, sql } from "drizzle-orm";
import { buildings, resources, shipBuilds } from "../src/schema";

/*
 * Туториал-капитан (этап 1.8) через HTTP и настоящую базу.
 *
 * Проверяем:
 * — без токена состояние не читается и пропуск не работает;
 * — новый игрок начинает с первого шага;
 * — выбор острова двигает шаг вперёд, и это делает сервер, а не клиент;
 * — пропуск отключает подсказки и не возвращается;
 * — повторный вызов пропуска ничего не ломает.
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

async function call(
  method: string,
  url: string,
  token?: string,
  body?: unknown,
): Promise<LightMyRequestResponse> {
  return await app.inject({
    method: method as "GET",
    url,
    payload: body as Record<string, unknown> | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    remoteAddress: ip(),
  });
}

interface TutorialBody {
  step: string | null;
  done: boolean;
  skipped: boolean;
}

async function registerPlayer(): Promise<string> {
  const email = `t-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "tutorial-password-123",
    nickname: `t${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  return (verify.json() as { accessToken: string }).accessToken;
}

describe("туториал-капитан: доступ", () => {
  it("без токена состояние не читается", async () => {
    expect((await call("GET", "/tutorial")).statusCode).toBe(401);
  });

  it("без токена пропуск не работает", async () => {
    expect((await call("POST", "/tutorial/skip")).statusCode).toBe(401);
  });
});

describe("туториал-капитан: прохождение", () => {
  it("новый игрок начинает с выбора острова", async () => {
    const token = await registerPlayer();
    const res = await call("GET", "/tutorial", token);
    expect(res.statusCode).toBe(200);
    expect(res.json() as TutorialBody).toMatchObject({ step: "choose_island", done: false, skipped: false });
  });

  it("выбор острова сервер засчитывает и двигает шаг", async () => {
    const token = await registerPlayer();
    await call("GET", "/tutorial", token);

    const island = PREVIEW_ISLANDS[0]!.id;
    const put = await call("PUT", "/me/island", token, { islandId: island });
    expect(put.statusCode).toBeLessThan(300);

    const res = await call("GET", "/tutorial", token);
    expect((res.json() as TutorialBody).step).toBe("build_townhall");
  });

  it("повторный GET не сдвигает шаг сам по себе", async () => {
    const token = await registerPlayer();
    const first = (await call("GET", "/tutorial", token)).json() as TutorialBody;
    const second = (await call("GET", "/tutorial", token)).json() as TutorialBody;
    expect(second).toEqual(first);
  });
});

/** Стройка в тестах не ждёт 30 минут: помечаем постройку готовой прямо в базе. */
async function finishBuildings(userId: string): Promise<void> {
  await db
    .update(buildings)
    .set({ status: "ready", level: 1, startedAt: null, finishesAt: null })
    .where(eq(buildings.userId, userId));
}

/**
 * Стартового набора хватает ровно на ратушу, склад и верфь. На шлюп ресурсов уже нет, а их добыча
 * в тесте не моделируется, поэтому пополняем запасы напрямую в базе.
 */
async function topUpResources(userId: string): Promise<void> {
  await db
    .update(resources)
    .set({ wood: sql`${resources.wood} + 5000`, cloth: sql`${resources.cloth} + 2000`, metal: sql`${resources.metal} + 2000` })
    .where(eq(resources.userId, userId));
}

/**
 * Шлюп открывается с ратуши 3 уровня, но флот на 3 уровне вмещает 1 корабль, а стартовый шлюп
 * уже его занимает. Второй шлюп доступен с ратуши 5 (shared/shipKinds: FLEET_LIMITS). Туториал
 * этого не выдаёт, поэтому в тесте поднимаем уровень ратуши напрямую в базе.
 */
async function upgradeTownhallTo(userId: string, level: number): Promise<void> {
  await db
    .update(buildings)
    .set({ level })
    .where(and(eq(buildings.userId, userId), eq(buildings.kind, "townhall")));
}

async function finishShipBuilds(userId: string): Promise<void> {
  await db
    .update(shipBuilds)
    .set({ finishesAt: new Date(Date.now() - 1000) })
    .where(eq(shipBuilds.userId, userId));
}

async function userIdOf(token: string): Promise<string> {
  const me = await call("GET", "/auth/me", token);
  return (me.json() as { id: string }).id;
}

async function stepOf(token: string): Promise<string | null> {
  return ((await call("GET", "/tutorial", token)).json() as TutorialBody).step;
}

const ISLAND_SIZE = 40;

/**
 * Первая точка, где верфь ставится по тем же правилам, что и сервер (вода + песок),
 * и не пересекается с уже занятыми клетками. Пустая строка в тесте не годится:
 * верфь требует берега.
 */
function shipyardAnchor(islandId: string, taken: Array<{ i: number; j: number }>): { anchorI: number; anchorJ: number } {
  const spec = getIsland(islandId);
  const buildable = buildableSetOf(ISLAND_SIZE, spec);
  const busy = new Set(taken.map((c) => `${c.i},${c.j}`));
  const shape = shapeOf("shipyard");
  for (let j = 0; j < ISLAND_SIZE; j++) {
    for (let i = 0; i < ISLAND_SIZE; i++) {
      const cells = footprintCells({ i, j }, 0, shape);
      if (cells.some((c) => busy.has(`${c.i},${c.j}`))) continue;
      const problem = sitingProblem({ anchor: { i, j }, rot: 0, shape, needsWater: true, size: ISLAND_SIZE, spec, buildable });
      if (problem === null) return { anchorI: i, anchorJ: j };
    }
  }
  throw new Error("на острове нет места для верфи");
}

/** Клетки уже поставленных ратуши и склада, чтобы верфь их не задевала. */
const TOWNHALL_AT = { anchorI: 10, anchorJ: 10 };
const WAREHOUSE_AT = { anchorI: 14, anchorJ: 14 };
function occupiedByStarters(): Array<{ i: number; j: number }> {
  return [
    ...footprintCells({ i: TOWNHALL_AT.anchorI, j: TOWNHALL_AT.anchorJ }, 0, shapeOf("townhall")),
    ...footprintCells({ i: WAREHOUSE_AT.anchorI, j: WAREHOUSE_AT.anchorJ }, 0, shapeOf("warehouse")),
  ];
}

describe("туториал-капитан: полный путь через игровые действия", () => {
  it("склад → верфь → корабль → награда двигают шаги по одному", async () => {
    const token = await registerPlayer();
    const userId = await userIdOf(token);
    expect(await stepOf(token)).toBe("choose_island");

    const island = await call("PUT", "/me/island", token, { islandId: PREVIEW_ISLANDS[0]!.id });
    expect(island.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_townhall");

    // Стартового набора ратуши нет: её строит игрок первым шагом.
    const townhall = await call("POST", "/me/buildings", token, {
      kind: "townhall",
      anchorI: 10,
      anchorJ: 10,
      rot: 0,
    });
    expect(townhall.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_warehouse");
    await finishBuildings(userId);

    const warehouse = await call("POST", "/me/buildings", token, {
      kind: "warehouse",
      anchorI: 14,
      anchorJ: 14,
      rot: 0,
    });
    expect(warehouse.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_shipyard");

    await finishBuildings(userId);
    const yard = await call("POST", "/me/buildings", token, {
      kind: "shipyard",
      ...shipyardAnchor(PREVIEW_ISLANDS[0]!.id, occupiedByStarters()),
      rot: 0,
    });
    expect(yard.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_ship");

    await finishBuildings(userId);
    await upgradeTownhallTo(userId, 5);
    await topUpResources(userId);
    const order = await call("POST", "/me/ships", token, { kind: "sloop" });
    expect(order.statusCode).toBe(201);
    expect(await stepOf(token)).toBe("claim_contract");

    await finishShipBuilds(userId);
    const claim = await call("POST", "/me/contracts/first_ship/claim", token);
    expect(claim.statusCode).toBeLessThan(300);

    const state = (await call("GET", "/tutorial", token)).json() as TutorialBody;
    expect(state).toMatchObject({ step: null, done: true, skipped: false });
  });

  it("действие не из текущего шага не двигает туториал", async () => {
    const token = await registerPlayer();
    const userId = await userIdOf(token);
    await call("PUT", "/me/island", token, { islandId: PREVIEW_ISLANDS[0]!.id });
    expect(await stepOf(token)).toBe("build_townhall");
    const townhall = await call("POST", "/me/buildings", token, {
      kind: "townhall",
      anchorI: 10,
      anchorJ: 10,
      rot: 0,
    });
    expect(townhall.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_warehouse");
    await finishBuildings(userId);

    // Верфь раньше склада: шаг остаётся на складе.
    const early = await call("POST", "/me/buildings", token, {
      kind: "shipyard",
      ...shipyardAnchor(PREVIEW_ISLANDS[0]!.id, occupiedByStarters()),
      rot: 0,
    });
    expect(early.statusCode).toBeLessThan(300);
    expect(await stepOf(token)).toBe("build_warehouse");

    // Даже когда верфь построена, склад всё ещё впереди.
    await finishBuildings(userId);
    expect(await stepOf(token)).toBe("build_warehouse");
  });
});

describe("туториал-капитан: пропуск", () => {
  it("пропуск ставит skipped и убирает шаг", async () => {
    const token = await registerPlayer();
    const res = await call("POST", "/tutorial/skip", token);
    expect(res.statusCode).toBe(200);
    expect(res.json() as TutorialBody).toMatchObject({ step: null, skipped: true });
  });

  it("после пропуска выбор острова не возвращает подсказки", async () => {
    const token = await registerPlayer();
    await call("POST", "/tutorial/skip", token);
    await call("PUT", "/me/island", token, { islandId: PREVIEW_ISLANDS[0]!.id });

    const res = await call("GET", "/tutorial", token);
    expect(res.json() as TutorialBody).toMatchObject({ step: null, skipped: true });
  });

  it("повторный пропуск безопасен", async () => {
    const token = await registerPlayer();
    await call("POST", "/tutorial/skip", token);
    const res = await call("POST", "/tutorial/skip", token);
    expect(res.statusCode).toBe(200);
    expect(res.json() as TutorialBody).toMatchObject({ step: null, skipped: true });
  });
});
