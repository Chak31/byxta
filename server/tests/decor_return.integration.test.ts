import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, resources } from "../src/schema";

/* Декор, снятый с острова, возвращается в панель и ставится снова. */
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
    remoteAddress: `10.30.${Math.floor(Math.random()*250)}.${Math.floor(Math.random()*250)}`,
  });
}

async function player() {
  const email = `dr-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, { email, password: "dr-password-123", nickname: `d${randomUUID().slice(0,8)}` });
  const v = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (v.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = (await call("GET", "/auth/me", token)).json() as { id: string };
  return { token, userId: me.id };
}

beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); redis.disconnect(); await pool.end(); });

describe("декор на хранении", () => {
  it("снятый с острова декор снова доступен в панели и ставится", async () => {
    const p = await player();
    await db.update(resources).set({ gold: 5000 }).where(eq(resources.userId, p.userId));
    await call("POST", "/me/shop/decor", p.token, { kind: "decor_palm", count: 1 });
    const placed = (await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 25, anchorJ: 25, rot: 0 })).json() as { id: string };

    // на острове — в панели ноль
    let shop = (await call("GET", "/me/shop", p.token)).json() as { items: Array<{ kind: string; inPanel: number }> };
    expect(shop.items.find(i => i.kind === "decor_palm")!.inPanel).toBe(0);

    // сняли на панель
    expect((await call("DELETE", `/me/buildings/${placed.id}`, p.token)).statusCode).toBe(204);
    shop = (await call("GET", "/me/shop", p.token)).json() as { items: Array<{ kind: string; inPanel: number }> };
    expect(shop.items.find(i => i.kind === "decor_palm")!.inPanel).toBe(1);

    // поставили снова — в другом месте
    const again = await call("POST", "/me/buildings", p.token, { kind: "decor_palm", anchorI: 21, anchorJ: 21, rot: 0 });
    if (again.statusCode !== 201) throw new Error("ANSWER " + again.statusCode + " " + again.body);
    expect(again.statusCode).toBe(201);
    const left = (await db.select().from(buildings).where(eq(buildings.userId, p.userId))).filter(b => b.kind === "decor_palm");
    expect(left.length).toBe(1);
  });

  it("здания, кроме декора и маяка, со стройки не снимаются", async () => {
    const p = await player();
    await db.insert(buildings).values({
      id: randomUUID(), userId: p.userId, islandId: "classic", kind: "townhall",
      anchorI: 15, anchorJ: 15, rot: 0, level: 1, status: "ready",
    });
    const hall = (await db.select().from(buildings).where(eq(buildings.userId, p.userId))).find(b => b.kind === "townhall")!;
    expect((await call("DELETE", `/me/buildings/${hall.id}`, p.token)).statusCode).toBe(409);
  });
});
