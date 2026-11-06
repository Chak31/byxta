import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";

import { loadConfig } from "../src/config";
import { createMailer } from "../src/mailer";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
const mailer = createMailer(config);
const deps = { db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false };

beforeAll(async () => {
  await redis.connect();
});

afterAll(async () => {
  redis.disconnect();
  await pool.end();
});

describe("GET /health", () => {
  it("returns 200 when PostgreSQL and Redis are reachable", async () => {
    const app = buildApp(deps);
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", checks: { postgres: "ok", redis: "ok" } });
    await app.close();
  });

  it("returns 503 when Redis is unreachable", async () => {
    const broken = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: 0, lazyConnect: true, retryStrategy: () => null });
    broken.on("error", () => {});
    const app = buildApp({ ...deps, redis: broken });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks).toEqual({ postgres: "ok", redis: "error" });
    await app.close();
    broken.disconnect();
  });
});
