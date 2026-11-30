import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { analyticsEvents } from "../src/schema";

/*
 * Воронка новичка (этап 1.10) через HTTP и настоящую базу.
 *
 * Проверяем:
 * — клиентские события session_start / exit принимаются, сохраняются за сегодня и не дублируются;
 * — неизвестное событие и запрос без токена отклоняются;
 * — /admin/funnel закрыт без правильного токена и отдаёт шаги воронки;
 * — регистрация попадает в когорту воронки, а возврат на следующий день считается отдельно.
 *
 * В базе могут быть данные от других тестов, поэтому сравниваем дельты, а не абсолютные числа.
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

const ADMIN_TOKEN = "analytics-admin-token-0123456789abcdef";

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });
const adminApp = buildApp({
  db,
  redis,
  mailer,
  jwtSecret: config.jwtSecret,
  exposeCode: false,
  analyticsAdminToken: ADMIN_TOKEN,
});

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  await adminApp.ready();
});

afterAll(async () => {
  await app.close();
  await adminApp.close();
  redis.disconnect();
  await pool.end();
});

function ip(): string {
  return `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
}

async function call(
  target: typeof app,
  method: string,
  url: string,
  token?: string,
  body?: unknown,
): Promise<LightMyRequestResponse> {
  return await target.inject({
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

async function registerPlayer(): Promise<Player> {
  const email = `a-${randomUUID()}@example.test`;
  await call(app, "POST", "/auth/register", undefined, {
    email,
    password: "analytics-password-123",
    nickname: `a${randomUUID().slice(0, 8)}`,
  });
  const verify = await call(app, "POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  const me = await call(app, "GET", "/auth/me", token);
  return { token, userId: (me.json() as { id: string }).id };
}

async function eventsOf(userId: string, event: string): Promise<string[]> {
  const rows = await db
    .select({ day: analyticsEvents.day })
    .from(analyticsEvents)
    .where(and(eq(analyticsEvents.userId, userId), eq(analyticsEvents.event, event)));
  return rows.map((r) => r.day);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

interface FunnelBody {
  cohortSize: number;
  funnel: Array<{ step: string; users: number }>;
}

async function funnel(days = 30): Promise<FunnelBody> {
  const res = await call(adminApp, "GET", `/admin/funnel?days=${days}`, ADMIN_TOKEN);
  expect(res.statusCode).toBe(200);
  return res.json() as FunnelBody;
}

describe("клиентские события сессии", () => {
  it("session_start сохраняется за сегодня", async () => {
    const p = await registerPlayer();
    const res = await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });
    expect(res.statusCode).toBe(204);
    expect(await eventsOf(p.userId, "session_start")).toEqual([todayUtc()]);
  });

  it("повторный session_start в тот же день не создаёт дубль", async () => {
    const p = await registerPlayer();
    await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });
    await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });
    expect(await eventsOf(p.userId, "session_start")).toHaveLength(1);
  });

  it("exit принимается с токеном (тот же путь, что шлёт keepalive-запрос)", async () => {
    const p = await registerPlayer();
    const res = await call(app, "POST", "/analytics/events", p.token, { event: "exit" });
    expect(res.statusCode).toBe(204);
    expect(await eventsOf(p.userId, "exit")).toEqual([todayUtc()]);
  });

  it("серверное событие нельзя подделать с клиента", async () => {
    const p = await registerPlayer();
    const res = await call(app, "POST", "/analytics/events", p.token, { event: "registered" });
    expect(res.statusCode).toBe(400);
  });

  it("чужой userId в теле игнорируется: событие пишется на владельца токена", async () => {
    const p = await registerPlayer();
    const victim = await registerPlayer();
    const res = await call(app, "POST", "/analytics/events", p.token, {
      event: "exit",
      userId: victim.userId,
    });
    expect(res.statusCode).toBe(204);
    expect(await eventsOf(p.userId, "exit")).toEqual([todayUtc()]);
    expect(await eventsOf(victim.userId, "exit")).toEqual([]);
  });

  it("без токена событие не принимается", async () => {
    const res = await call(app, "POST", "/analytics/events", undefined, { event: "session_start" });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).not.toBe(204);
  });
});

describe("/admin/funnel", () => {
  it("без токена администратора закрыт", async () => {
    const res = await call(adminApp, "GET", "/admin/funnel");
    expect(res.statusCode).toBe(401);
  });

  it("с неверным токеном закрыт", async () => {
    const res = await call(adminApp, "GET", "/admin/funnel", "wrong-token");
    expect(res.statusCode).toBe(401);
  });

  it("без ANALYTICS_ADMIN_TOKEN маршрут не регистрируется", async () => {
    const res = await call(app, "GET", "/admin/funnel", ADMIN_TOKEN);
    expect(res.statusCode).toBe(404);
  });

  it("регистрация попадает в когорту, шаги отдаются в порядке воронки", async () => {
    const before = await funnel(30);
    const registeredBefore = before.funnel.find((r) => r.step === "registered")?.users ?? 0;

    await registerPlayer();

    const after = await funnel(30);
    expect(after.cohortSize).toBe(before.cohortSize + 1);
    const registeredAfter = after.funnel.find((r) => r.step === "registered")?.users ?? 0;
    expect(registeredAfter).toBe(registeredBefore + 1);
    expect(after.funnel.map((r) => r.step)).toEqual([
      "registered",
      "island_chosen",
      "first_building",
      "first_ship",
      "contract_completed",
      "returned_next_day",
    ]);
  });

  it("возврат на следующий день засчитывается в шаг returned_next_day", async () => {
    const before = await funnel(30);
    const retBefore = before.funnel.find((r) => r.step === "returned_next_day")?.users ?? 0;

    // Игрок зарегистрирован «вчера» (сдвигаем дату регистрации напрямую в таблице),
    // а сегодня заходит в игру: это и есть возврат на следующий день.
    const p = await registerPlayer();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await db
      .delete(analyticsEvents)
      .where(and(eq(analyticsEvents.userId, p.userId), eq(analyticsEvents.event, "registered")));
    await db.insert(analyticsEvents).values({ userId: p.userId, event: "registered", day: yesterday });
    await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });

    const after = await funnel(30);
    expect(after.funnel.find((r) => r.step === "returned_next_day")?.users ?? 0).toBe(retBefore + 1);
  });

  it("вход в день регистрации возврата не даёт", async () => {
    const before = await funnel(30);
    const retBefore = before.funnel.find((r) => r.step === "returned_next_day")?.users ?? 0;

    const p = await registerPlayer();
    await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });

    const after = await funnel(30);
    expect(after.funnel.find((r) => r.step === "returned_next_day")?.users ?? 0).toBe(retBefore);
  });

});
