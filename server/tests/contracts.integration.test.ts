import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { STARTING_RESOURCES } from "../src/auth/service";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, resources, shipBuilds, ships } from "../src/schema";

/*
 * Контракты и стартовый набор через HTTP и настоящую базу (этап 1.7).
 *
 * Проверяем правила, которые игрок замечает сразу, если они сломаны:
 * — при выборе острова приходит один шлюп и бонус острова, и только один раз;
 * — награду нельзя забрать за невыполненный контракт;
 * — награда выдаётся ровно один раз, повторный запрос получает отказ;
 * — стартовый шлюп не засчитывается как «первый заказ».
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

async function player(islandId = "classic"): Promise<Player> {
  const email = `c-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "contract-password-123",
    nickname: `c${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId });
  const me = await call("GET", "/auth/me", token);
  return { token, userId: (me.json() as { id: string }).id };
}

/** Готовая постройка: контракту важен факт наличия, а не таймер стройки. */
async function giveBuilding(p: Player, kind: string): Promise<string> {
  const id = randomUUID();
  await db.insert(buildings).values({
    id,
    userId: p.userId,
    islandId: "classic",
    kind,
    anchorI: 18,
    anchorJ: 18,
    rot: 0,
    level: 1,
    status: "ready",
  });
  return id;
}

async function res(p: Player): Promise<Record<string, number>> {
  const [row] = await db.select().from(resources).where(eq(resources.userId, p.userId));
  return row as unknown as Record<string, number>;
}

interface ContractDto {
  kind: string;
  done: boolean;
  claimed: boolean;
  claimable: boolean;
  reward: Record<string, number>;
}

async function contractsOf(p: Player): Promise<Record<string, ContractDto>> {
  const r = await call("GET", "/me/contracts", p.token);
  expect(r.statusCode).toBe(200);
  const body = r.json() as { contracts: ContractDto[]; daily: unknown };
  expect(body.daily).toBeTruthy();
  return Object.fromEntries(body.contracts.map((c) => [c.kind, c]));
}

describe("стартовый набор", () => {
  it("даёт один шлюп и бонус острова, и только один раз", async () => {
    const p = await player("classic");

    const fleet = await call("GET", "/me/ships", p.token);
    expect(fleet.statusCode).toBe(200);
    const shipsList = (fleet.json() as { ships: Array<{ kind: string }> }).ships;
    expect(shipsList).toHaveLength(1);
    expect(shipsList[0]!.kind).toBe("sloop");

    // classic даёт +100 дерева к стартовому набору.
    expect((await res(p)).wood).toBe(STARTING_RESOURCES.wood + 100);

    // Остров второй раз не выбирают — значит и набор второй раз не выдаётся.
    const again = await call("PUT", "/me/island", p.token, { islandId: "rocky" });
    expect(again.statusCode).toBe(409);

    const fleet2 = await call("GET", "/me/ships", p.token);
    expect((fleet2.json() as { ships: unknown[] }).ships).toHaveLength(1);
    const rows = await db.select().from(ships).where(eq(ships.userId, p.userId));
    expect(rows).toHaveLength(1);
  });

  it("бонус зависит от острова", async () => {
    const rocky = await player("rocky");
    // rocky: +60 металла и +60 дерева.
    const r = await res(rocky);
    expect(r.metal).toBe(STARTING_RESOURCES.metal + 60);
    expect(r.wood).toBe(STARTING_RESOURCES.wood + 60);
  });
});

describe("контракты", () => {
  it("новый игрок видит три контракта и ни одного выполненного", async () => {
    const p = await player();
    const list = await contractsOf(p);
    expect(Object.keys(list).sort()).toEqual(["first_ship", "shipyard", "warehouse"]);
    for (const c of Object.values(list)) {
      expect(c.done).toBe(false);
      expect(c.claimed).toBe(false);
      expect(c.claimable).toBe(false);
    }
  });

  it("награду за невыполненный контракт не выдают", async () => {
    const p = await player();
    const before = await res(p);
    const r = await call("POST", "/me/contracts/warehouse/claim", p.token);
    expect(r.statusCode).toBe(409);
    expect((r.json() as { error: string }).error).toBe("not_done");
    // Ресурсы не тронуты.
    expect((await res(p)).wood).toBe(before.wood);
  });

  it("склад: выполнение по постройке, награда ровно один раз", async () => {
    const p = await player();
    await giveBuilding(p, "warehouse");

    const done = await contractsOf(p);
    expect(done.warehouse!.done).toBe(true);
    expect(done.warehouse!.claimable).toBe(true);

    const before = await res(p);
    const reward = done.warehouse!.reward;

    const claim = await call("POST", "/me/contracts/warehouse/claim", p.token);
    expect(claim.statusCode).toBe(200);
    const body = claim.json() as { resources: Record<string, number> };
    expect(body.resources.wood).toBe(before.wood + (reward.wood ?? 0));
    expect(body.resources.gold).toBe(before.gold + (reward.gold ?? 0));

    const after = await res(p);
    expect(after.wood).toBe(before.wood + (reward.wood ?? 0));
    expect(after.gold).toBe(before.gold + (reward.gold ?? 0));

    // Вторая попытка — отказ и никакой прибавки.
    const twice = await call("POST", "/me/contracts/warehouse/claim", p.token);
    expect(twice.statusCode).toBe(409);
    expect((twice.json() as { error: string }).error).toBe("already_claimed");

    const state = await contractsOf(p);
    expect(state.warehouse!.claimed).toBe(true);
    expect(state.warehouse!.claimable).toBe(false);
    expect((await res(p)).wood).toBe(after.wood);
  });

  it("верфь: контракт закрывается постройкой верфи", async () => {
    const p = await player();
    expect((await contractsOf(p)).shipyard!.done).toBe(false);
    await giveBuilding(p, "shipyard");
    expect((await contractsOf(p)).shipyard!.done).toBe(true);
  });

  it("стартовый шлюп не считается первым заказом", async () => {
    const p = await player();
    // Шлюп от стартового набора уже есть — но контракт про свой заказ.
    const fleet = await call("GET", "/me/ships", p.token);
    expect((fleet.json() as { ships: unknown[] }).ships).toHaveLength(1);
    expect((await contractsOf(p)).first_ship!.done).toBe(false);

    const yard = await giveBuilding(p, "shipyard");
    await db.insert(shipBuilds).values({
      id: randomUUID(),
      userId: p.userId,
      shipyardId: yard,
      kind: "sloop",
      startedAt: new Date(),
      finishesAt: new Date(Date.now() + 60_000),
    });

    const after = await contractsOf(p);
    expect(after.first_ship!.done).toBe(true);
    expect(after.first_ship!.claimable).toBe(true);
  });

  it("неизвестный контракт отклоняется, чужие токены не проходят", async () => {
    const p = await player();
    const bad = await call("POST", "/me/contracts/treasure/claim", p.token);
    expect(bad.statusCode).toBe(400);

    const noAuth = await call("GET", "/me/contracts");
    expect(noAuth.statusCode).toBe(401);

    const noClaim = await call("POST", "/me/contracts/warehouse/claim");
    expect(noClaim.statusCode).toBe(401);
  });
});
