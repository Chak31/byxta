import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { PREVIEW_ISLANDS } from "@buhta/shared/island";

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
    expect((res.json() as TutorialBody).step).toBe("build_warehouse");
  });

  it("повторный GET не сдвигает шаг сам по себе", async () => {
    const token = await registerPlayer();
    const first = (await call("GET", "/tutorial", token)).json() as TutorialBody;
    const second = (await call("GET", "/tutorial", token)).json() as TutorialBody;
    expect(second).toEqual(first);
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
