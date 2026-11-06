import Fastify from "fastify";
import type { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import type { Db } from "./db";

export interface Deps {
  db: Db;
  redis: Redis;
}

export function buildApp({ db, redis }: Deps) {
  const app = Fastify({ logger: false });

  app.get("/health", async (_req, reply) => {
    const checks = {
      postgres: await check(() => db.execute(sql`select 1`)),
      redis: await check(() => redis.ping()),
    };
    const ok = Object.values(checks).every((v) => v === "ok");
    reply.code(ok ? 200 : 503);
    return { status: ok ? "ok" : "degraded", checks };
  });

  return app;
}

async function check(fn: () => Promise<unknown>): Promise<"ok" | "error"> {
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000)),
    ]);
    return "ok";
  } catch {
    return "error";
  }
}
