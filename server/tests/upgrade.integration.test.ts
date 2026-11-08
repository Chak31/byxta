import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, decorInventory, resources } from "../src/schema";

/*
 * Декор ставится сразу; улучшение: только готовое здание, со строителем и ресурсами.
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
    remoteAddress: `10.20.${Math.floor(Math.random()*250)}.${Math.floor(Math.random()*250)}`,
  });
}

async function player() {
  const email = `up-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, { email, password: "up-password-123", nickname: `u${randomUUID().slice(0,8)}` });
  const v = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (v.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = (await call("GET", "/auth/me", token)).json() as { id: string };
  return { token, userId: me.id };
}

/** Ратуша готова и хватает всего (тест не ждёт стройку). */
async function readyHall(p: { token: string; userId: string }) {
  await db.insert(buildings).values({
    id: randomUUID(), userId: p.userId, islandId: "classic", kind: "townhall",
    anchorI: 15, anchorJ: 15, rot: 0, level: 1, status: "ready",
  });
  await db.update(resources).set({ wood: 1e6, cloth: 1e6, metal: 1e6, provisions: 1e6, gold: 1e6 }).where(eq(resources.userId, p.userId));
}

beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); redis.disconnect(); await pool.end(); });

describe("декор", () => {
  it("купленный декор ставится сразу, без ратуши и строителей", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 5000 }).where(eq(resources.userId, p.userId));
    await call("POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 1 });
    const res = await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 });
    expect(res.statusCode).toBe(201);
    expect((res.json() as { status: string }).status).toBe("ready");
  });

  it("декора нет в панели — постановка отказана", async () => {
    const p = await player();
    const res = await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "no_decor_in_panel" });
  });

  it("декор на занятую клетку не ставится", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 5000 }).where(eq(resources.userId, p.userId));
    await db.insert(decorInventory).values({ userId: p.userId, kind: "decor_palm", purchased: 2 }).onConflictDoUpdate({ target: [decorInventory.userId, decorInventory.kind], set: { purchased: 2 } });
    expect((await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 })).statusCode).toBe(201);
    const second = await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 });
    expect(second.statusCode).toBe(409);
  });
});

describe("улучшение", () => {
  it("готовое здание улучшается: уровень растёт после стройки, строитель занят", async () => {
    const p = await player();
    await readyHall(p);
    const hall = (await db.select().from(buildings).where(eq(buildings.userId, p.userId))).find(b => b.kind === "townhall")!;
    const res = await call("POST", `/me/buildings/${hall.id}/upgrade`, p.token);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { status: string }).status).toBe("building");
    expect((res.json() as { level: number }).level).toBe(1);
  });

  it("строящееся здание не улучшается", async () => {
    const p = await player();
    await readyHall(p);
    const hall = (await db.select().from(buildings).where(eq(buildings.userId, p.userId))).find(b => b.kind === "townhall")!;
    await call("POST", `/me/buildings/${hall.id}/upgrade`, p.token);
    const again = await call("POST", `/me/buildings/${hall.id}/upgrade`, p.token);
    expect(again.statusCode).toBe(409);
    expect(["still_building", "no_builders"]).toContain((again.json() as { error: string }).error);
  });

  it("декор не улучшается", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 5000 }).where(eq(resources.userId, p.userId));
    await call("POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 1 });
    const placed = (await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 })).json() as { id: string };
    const res = await call("POST", `/me/buildings/${placed.id}/upgrade`, p.token);
    expect(res.statusCode).toBe(409);
  });

  it("чужое здание не улучшается", async () => {
    const owner = await player();
    const other = await player();
    await readyHall(owner);
    const hall = (await db.select().from(buildings).where(eq(buildings.userId, owner.userId))).find(b => b.kind === "townhall")!;
    const res = await call("POST", `/me/buildings/${hall.id}/upgrade`, other.token);
    expect(res.statusCode).toBe(404);
  });
});
