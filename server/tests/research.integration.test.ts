import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, resources } from "../src/schema";

/* Исследования: открываются с 5-й ратуши, ступени строго по порядку, золото списывается. */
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
    remoteAddress: `10.40.${Math.floor(Math.random()*250)}.${Math.floor(Math.random()*250)}`,
  });
}

async function player(hallLevel: number | null, gold = 100000) {
  const email = `rs-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, { email, password: "rs-password-123", nickname: `r${randomUUID().slice(0,8)}` });
  const v = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (v.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = (await call("GET", "/auth/me", token)).json() as { id: string };
  if (hallLevel !== null) {
    await db.insert(buildings).values({
      id: randomUUID(), userId: me.id, islandId: "classic", kind: "townhall",
      anchorI: 15, anchorJ: 15, rot: 0, level: hallLevel, status: "ready",
    });
  }
  await db.update(resources).set({ gold }).where(eq(resources.userId, me.id));
  return { token, userId: me.id };
}

beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); redis.disconnect(); await pool.end(); });

describe("исследования", () => {
  it("закрыты до 5-й ратуши", async () => {
    const p = await player(3);
    const state = (await call("GET", "/me/research", p.token)).json() as { unlocked: boolean };
    expect(state.unlocked).toBe(false);
    const buy = await call("POST", "/me/research/storage", p.token);
    expect(buy.statusCode).toBe(403);
    expect(buy.json()).toEqual({ error: "research_locked" });
  });

  it("с 5-й ратуши открыты; первая ступень — следующая", async () => {
    const p = await player(5);
    const state = (await call("GET", "/me/research", p.token)).json() as { unlocked: boolean; branches: Array<{ id: string; steps: Array<{ state: string }> }> };
    expect(state.unlocked).toBe(true);
    const storage = state.branches.find(b => b.id === "storage")!;
    expect(storage.steps[0]!.state).toBe("next");
    expect(storage.steps[1]!.state).toBe("locked");
  });

  it("ступени строго по порядку, золото списывается", async () => {
    const p = await player(5, 10000);
    const first = await call("POST", "/me/research/storage", p.token);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ bought: 1 });
    const [res] = await db.select().from(resources).where(eq(resources.userId, p.userId));
    expect(res!.gold).toBe(10000 - 300);
  });

  it("нехватка золота — отказ, ничего не списано", async () => {
    const p = await player(5, 100);
    const buy = await call("POST", "/me/research/storage", p.token);
    expect(buy.statusCode).toBe(402);
    const [res] = await db.select().from(resources).where(eq(resources.userId, p.userId));
    expect(res!.gold).toBe(100);
  });

  it("неизвестная ветка — отказ", async () => {
    const p = await player(5);
    const buy = await call("POST", "/me/research/nope", p.token);
    expect(buy.statusCode).toBe(409);
    expect(buy.json()).toEqual({ error: "unknown_branch" });
  });

  it("бонус «Хранения» увеличивает лимит склада", async () => {
    const p = await player(5);
    const before = (await call("GET", "/me/player", p.token)).json() as { limit: number };
    await call("POST", "/me/research/storage", p.token);
    const after = (await call("GET", "/me/player", p.token)).json() as { limit: number };
    expect(after.limit).toBeGreaterThan(before.limit);
  });
});
