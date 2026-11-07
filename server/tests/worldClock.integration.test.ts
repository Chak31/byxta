import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { worldClock } from "../src/schema";

/*
 * Мировые часы через HTTP и настоящую базу.
 *
 * Проверяем то, что нельзя проверить чистой функцией: запись в таблицу,
 * сохранение дней между сменами скорости и права доступа к записи.
 * Чтение /world/time открыто всем — от него зависит стартовый экран до входа.
 */

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const mailer: Mailer = {
  async sendCode() {},
  async sendPasswordReset() {},
};

// Запись времени разрешена только в разработке, то есть при exposeCode.
// Здесь включаем его — тесты проверяют саму логику часов.
const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: true });
// То же приложение, но как на проде: панель отладки выключена.
const prodApp = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });

/** Исходное состояние строки — вернём после каждого теста, чтобы не портить мир. */
let original: { startedAt: Date; startHours: number; speed: number };

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  const [row] = await db.select().from(worldClock).where(eq(worldClock.id, 1)).limit(1);
  if (!row) throw new Error("world_clock is not initialised: примените миграции");
  original = { startedAt: row.startedAt, startHours: row.startHours, speed: row.speed };
});

afterEach(async () => {
  await db
    .update(worldClock)
    .set({ startedAt: original.startedAt, startHours: original.startHours, speed: original.speed })
    .where(eq(worldClock.id, 1));
});

afterAll(async () => {
  await app.close();
  await prodApp.close();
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

interface WorldTimeBody {
  hours: number;
  days: number;
  worldHours: number;
  speed: number;
}

/** Войти и получить токен доступа. */
async function userToken(): Promise<string> {
  const email = `clock-${randomUUID()}@example.test`;
  const sent: { code?: string } = {};
  const app2 = buildApp({
    db,
    redis,
    mailer: {
      async sendCode(_to, code) {
        sent.code = code;
      },
      async sendPasswordReset() {},
    },
    jwtSecret: config.jwtSecret,
    exposeCode: true,
  });
  await app2.ready();
  await app2.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email, password: "clock-password-123", nickname: `clock-${randomUUID().slice(0, 8)}` },
    remoteAddress: ip(),
  });
  const verify = await app2.inject({
    method: "POST",
    url: "/auth/verify",
    payload: { email, code: sent.code },
    remoteAddress: ip(),
  });
  await app2.close();
  return (verify.json() as { accessToken: string }).accessToken;
}

describe("GET /world/time", () => {
  it("доступен без авторизации", async () => {
    const res = await call("GET", "/world/time");
    expect(res.statusCode).toBe(200);
  });

  it("возвращает часы, дни, часы от начала мира и скорость", async () => {
    const res = await call("GET", "/world/time");
    const body = res.json() as WorldTimeBody;
    expect(body).toEqual({
      hours: expect.any(Number),
      days: expect.any(Number),
      worldHours: expect.any(Number),
      speed: expect.any(Number),
    });
    // Часы суток всегда в пределах суток.
    expect(body.hours).toBeGreaterThanOrEqual(0);
    expect(body.hours).toBeLessThan(24);
    // Часы от начала мира согласованы с днями.
    expect(body.worldHours).toBeCloseTo(body.days * 24 + body.hours, 6);
  });

  it("время идёт само: два запроса подряд дают разное время при скорости больше нуля", async () => {
    await db.update(worldClock).set({ speed: 300, startedAt: new Date() }).where(eq(worldClock.id, 1));
    const first = (await call("GET", "/world/time")).json() as WorldTimeBody;
    await new Promise((r) => setTimeout(r, 60));
    const second = (await call("GET", "/world/time")).json() as WorldTimeBody;
    expect(second.worldHours).toBeGreaterThan(first.worldHours);
  });

  it("при нулевой скорости время не меняется", async () => {
    await db.update(worldClock).set({ speed: 0, startedAt: new Date() }).where(eq(worldClock.id, 1));
    const first = (await call("GET", "/world/time")).json() as WorldTimeBody;
    await new Promise((r) => setTimeout(r, 60));
    const second = (await call("GET", "/world/time")).json() as WorldTimeBody;
    expect(second.worldHours).toBe(first.worldHours);
  });
});

describe("PUT /world/speed", () => {
  it("без токена отклоняется", async () => {
    const res = await call("PUT", "/world/speed", undefined, { speed: 10 });
    expect(res.statusCode).toBe(401);
  });

  it("с негодным токеном отклоняется", async () => {
    const res = await call("PUT", "/world/speed", "not-a-real-token", { speed: 10 });
    expect(res.statusCode).toBe(401);
  });

  it("недопустимая скорость отклоняется", async () => {
    const token = await userToken();
    const res = await call("PUT", "/world/speed", token, { speed: 7 });
    expect(res.statusCode).toBe(400);
  });

  it("скорость без тела запроса отклоняется", async () => {
    const token = await userToken();
    const res = await call("PUT", "/world/speed", token, {});
    expect(res.statusCode).toBe(400);
  });

  it("допустимая скорость сохраняется", async () => {
    const token = await userToken();
    const res = await call("PUT", "/world/speed", token, { speed: 60 });
    expect(res.statusCode).toBe(200);
    expect((res.json() as WorldTimeBody).speed).toBe(60);

    const [row] = await db.select().from(worldClock).where(eq(worldClock.id, 1)).limit(1);
    expect(row!.speed).toBe(60);
  });

  it("смена скорости не сбрасывает номер дня", async () => {
    // Ставим мир на 5-е сутки, 6 часов от начала.
    await db
      .update(worldClock)
      .set({ startedAt: new Date(), startHours: 5 * 24 + 6, speed: 1 })
      .where(eq(worldClock.id, 1));

    const before = (await call("GET", "/world/time")).json() as WorldTimeBody;
    expect(before.days).toBe(5);

    const token = await userToken();
    const res = await call("PUT", "/world/speed", token, { speed: 60 });
    expect(res.statusCode).toBe(200);

    const after = (await call("GET", "/world/time")).json() as WorldTimeBody;
    // Это и был баг: дни обнулялись, потому что сохранялись часы суток.
    expect(after.days).toBe(5);
    expect(after.hours).toBeGreaterThanOrEqual(before.hours);
  });

  it("при смене скорости время не прыгает назад", async () => {
    await db
      .update(worldClock)
      .set({ startedAt: new Date(Date.now() - 5000), startHours: 3, speed: 1 })
      .where(eq(worldClock.id, 1));

    const before = (await call("GET", "/world/time")).json() as WorldTimeBody;
    const token = await userToken();
    await call("PUT", "/world/speed", token, { speed: 300 });
    const after = (await call("GET", "/world/time")).json() as WorldTimeBody;

    // Допускаем ход вперёд, но не откат.
    expect(after.worldHours).toBeGreaterThanOrEqual(before.worldHours - 1e-6);
  });
});

describe("PUT /world/hours", () => {
  it("без токена отклоняется", async () => {
    const res = await call("PUT", "/world/hours", undefined, { hours: 12 });
    expect(res.statusCode).toBe(401);
  });

  it("часы вне 0-24 отклоняются", async () => {
    const token = await userToken();
    expect((await call("PUT", "/world/hours", token, { hours: 25 })).statusCode).toBe(400);
    expect((await call("PUT", "/world/hours", token, { hours: -1 })).statusCode).toBe(400);
  });

  it("перемотка ставит нужный час и не трогает дни", async () => {
    await db
      .update(worldClock)
      .set({ startedAt: new Date(), startHours: 7 * 24 + 2, speed: 0 })
      .where(eq(worldClock.id, 1));

    const token = await userToken();
    const res = await call("PUT", "/world/hours", token, { hours: 18 });
    expect(res.statusCode).toBe(200);
    const body = res.json() as WorldTimeBody;
    expect(body.hours).toBe(18);
    expect(body.days).toBe(7);

    const read = (await call("GET", "/world/time")).json() as WorldTimeBody;
    expect(read.days).toBe(7);
    expect(read.hours).toBeCloseTo(18, 6);
  });

  it("после перемотки время продолжает идти от нового часа", async () => {
    await db.update(worldClock).set({ startedAt: new Date(), startHours: 0, speed: 300 }).where(eq(worldClock.id, 1));
    const token = await userToken();
    await call("PUT", "/world/hours", token, { hours: 20 });
    await new Promise((r) => setTimeout(r, 80));
    const read = (await call("GET", "/world/time")).json() as WorldTimeBody;
    // Прошло немного реального времени на скорости 300 — часы ушли за 20.
    expect(read.hours).toBeGreaterThanOrEqual(20);
  });

  it("дробные часы сохраняются", async () => {
    await db.update(worldClock).set({ startedAt: new Date(), startHours: 0, speed: 0 }).where(eq(worldClock.id, 1));
    const token = await userToken();
    const res = await call("PUT", "/world/hours", token, { hours: 17.35 });
    expect(res.statusCode).toBe(200);
    expect((res.json() as WorldTimeBody).hours).toBeCloseTo(17.35, 6);
  });
});

describe("доступ к записи времени", () => {
  it("в разработке вошедший игрок может менять общее время", async () => {
    const token = await userToken();
    expect((await call("PUT", "/world/speed", token, { speed: 1 })).statusCode).toBe(200);
    expect((await call("PUT", "/world/hours", token, { hours: 10 })).statusCode).toBe(200);
  });

  it("на проде запись закрыта, даже с верным токеном", async () => {
    // Часы общие на весь мир: если пускать любого игрока, один перемотает
    // солнце всем. Поэтому запись требует признака разработки.
    const token = await userToken();
    const speed = await prodApp.inject({
      method: "PUT",
      url: "/world/speed",
      payload: { speed: 300 },
      headers: { authorization: `Bearer ${token}` },
      remoteAddress: ip(),
    });
    expect(speed.statusCode).toBe(403);
    expect(speed.json()).toEqual({ error: "world_time_read_only" });

    const hours = await prodApp.inject({
      method: "PUT",
      url: "/world/hours",
      payload: { hours: 3 },
      headers: { authorization: `Bearer ${token}` },
      remoteAddress: ip(),
    });
    expect(hours.statusCode).toBe(403);
  });

  it("на проде запись без токена отклоняется как неавторизованная, а не как запрещённая", async () => {
    // Порядок важен: сначала аутентификация, потом права. Иначе ответ
    // подсказывает, что эндпоинт существует и защищён иначе.
    const res = await prodApp.inject({
      method: "PUT",
      url: "/world/speed",
      payload: { speed: 1 },
      remoteAddress: ip(),
    });
    expect(res.statusCode).toBe(401);
  });

  it("на проде чтение времени по-прежнему открыто", async () => {
    const res = await prodApp.inject({ method: "GET", url: "/world/time", remoteAddress: ip() });
    expect(res.statusCode).toBe(200);
  });
});
