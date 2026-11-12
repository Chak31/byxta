import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, resources } from "../src/schema";

/*
 * Уровень растёт по окончании стройки. Без этого ратуша навсегда оставалась
 * нулевой, и всё остальное было закрыто.
 */
const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
const sent = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) { sent.set(to, code); },
  async sendPasswordReset(to, code) { sent.set(`reset:${to}`, code); },
} as Mailer;
const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: true });

async function call(method: string, url: string, token?: string, body?: unknown) {
  return app.inject({
    method: method as "GET",
    url,
    payload: body as object | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    remoteAddress: `10.50.${Math.floor(Math.random()*250)}.${Math.floor(Math.random()*250)}`,
  });
}

async function player() {
  const email = `lv-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, { email, password: "lv-password-123", nickname: `l${randomUUID().slice(0,8)}` });
  const v = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (v.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = (await call("GET", "/auth/me", token)).json() as { id: string };
  await db.update(resources).set({ wood: 1e6, cloth: 1e6, metal: 1e6, provisions: 1e6, gold: 1e6 }).where(eq(resources.userId, me.id));
  return { token, userId: me.id };
}

/** Стройка закончилась: срок в прошлое и перечитать список. */
async function finish(token: string, userId: string) {
  await db.update(buildings).set({ finishesAt: new Date(Date.now() - 1000) }).where(eq(buildings.userId, userId));
  return (await call("GET", "/me/buildings", token)).json() as { buildings: Array<{ kind: string; level: number; status: string }> };
}

beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); redis.disconnect(); await pool.end(); });

describe("уровни построек", () => {
  it("новая постройка после стройки становится первого уровня", async () => {
    const p = await player();
    const placed = await call("POST", "/me/buildings", p.token, { kind: "townhall", anchorI: 15, anchorJ: 15, rot: 0 });
    expect(placed.statusCode).toBe(201);
    expect((placed.json() as { level: number }).level).toBe(0);

    const list = await finish(p.token, p.userId);
    const hall = list.buildings.find(b => b.kind === "townhall")!;
    expect(hall.level).toBe(1);
    expect(hall.status).toBe("ready");
  });

  it("склад ставится при ратуше первого уровня", async () => {
    const p = await player();
    await call("POST", "/me/buildings", p.token, { kind: "townhall", anchorI: 15, anchorJ: 15, rot: 0 });
    await finish(p.token, p.userId);
    expect((await call("POST", "/me/buildings", p.token, { kind: "warehouse", anchorI: 20, anchorJ: 20, rot: 0 })).statusCode).toBe(201);
  });

  it("склад закрыт, пока ратуша ещё строится", async () => {
    const p = await player();
    await call("POST", "/me/buildings", p.token, { kind: "townhall", anchorI: 15, anchorJ: 15, rot: 0 });
    // Склад открывается на 1 уровне ратуши, а заложенная ратуша — это уровень 0.
    const res = await call("POST", "/me/buildings", p.token, { kind: "warehouse", anchorI: 20, anchorJ: 20, rot: 0 });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_unlocked" });
  });

  it("улучшение поднимает уровень на один", async () => {
    const p = await player();
    await call("POST", "/me/buildings", p.token, { kind: "townhall", anchorI: 15, anchorJ: 15, rot: 0 });
    await finish(p.token, p.userId);
    const hall = (await db.select().from(buildings).where(and(eq(buildings.userId, p.userId), eq(buildings.kind, "townhall"))))[0]!;
    expect(hall.level).toBe(1);
    expect((await call("POST", `/me/buildings/${hall.id}/upgrade`, p.token)).statusCode).toBe(200);
    expect((await finish(p.token, p.userId)).buildings.find(b => b.kind === "townhall")!.level).toBe(2);
  });

  it("башня закрыта на первом уровне ратуши и открыта на пятом", async () => {
    const p = await player();
    await call("POST", "/me/buildings", p.token, { kind: "townhall", anchorI: 15, anchorJ: 15, rot: 0 });
    await finish(p.token, p.userId);
    expect((await call("POST", "/me/buildings", p.token, { kind: "tower", anchorI: 25, anchorJ: 25, rot: 0 })).statusCode).toBe(403);
    await db.update(buildings).set({ level: 5 }).where(and(eq(buildings.userId, p.userId), eq(buildings.kind, "townhall")));
    expect((await call("POST", "/me/buildings", p.token, { kind: "tower", anchorI: 25, anchorJ: 25, rot: 0 })).statusCode).toBe(201);
  });
});
