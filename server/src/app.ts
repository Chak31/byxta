import Fastify, { type FastifyError } from "fastify";
import cors from "@fastify/cors";
import type { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import type { Db } from "./db";
import type { Mailer } from "./mailer";
import { AuthError, createAuthService } from "./auth/service";
import { registerAuthRoutes } from "./auth/routes";
import { BuildError, createBuildService } from "./buildings";
import { registerBuildRoutes } from "./buildRoutes";
import { createShipService, ShipError } from "./ships";
import { registerShipRoutes } from "./shipRoutes";
import { ContractError, createContractService } from "./contracts";
import { registerContractRoutes } from "./contractRoutes";
import { createPlayerService, registerPlayerRoutes } from "./playerRoutes";
import { makeCurrentUser } from "./currentUser";
import { createWorldClock } from "./worldClock";
import { registerWorldRoutes } from "./worldRoutes";

export interface Deps {
  db: Db;
  redis: Redis;
  mailer: Mailer;
  jwtSecret: string;
  exposeCode: boolean;
  webOrigin?: string;
}

export function buildApp({ db, redis, mailer, jwtSecret, exposeCode, webOrigin }: Deps) {
  const app = Fastify({ logger: false });

  // Клиент в разработке ходит через прокси Vite, но после выкладки он будет
  // обращаться к API напрямую с того же домена. Разрешаем ровно один
  // источник из конфига, а не "*": иначе чужой сайт сможет читать ответы
  // от имени вошедшего игрока.
  app.register(cors, {
    origin: webOrigin ?? false,
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    if (
      err instanceof AuthError ||
      err instanceof BuildError ||
      err instanceof ShipError ||
      err instanceof ContractError
    ) {
      return reply.code(err.status).send({ error: err.code });
    }
    if (err.validation) {
      return reply.code(400).send({ error: "invalid_input" });
    }
    return reply.code(err.statusCode ?? 500).send({ error: err.statusCode ? err.message : "internal_error" });
  });

  app.get("/health", async (_req, reply) => {
    const checks = {
      postgres: await check(() => db.execute(sql`select 1`)),
      redis: await check(() => redis.ping()),
    };
    const ok = Object.values(checks).every((v) => v === "ok");
    reply.code(ok ? 200 : 503);
    return { status: ok ? "ok" : "degraded", checks };
  });

  const auth = createAuthService({ db, redis, mailer, jwtSecret, exposeCode, webOrigin });
  registerAuthRoutes(app, { auth, db, jwtSecret });

  const build = createBuildService(db);
  registerWorldRoutes(app, { clock: createWorldClock(db), jwtSecret, allowWrite: exposeCode });
  registerBuildRoutes(app, { build, db, jwtSecret });

  // Верфь и корабли (этап 1.6). Таймер стройки проверяется при каждом чтении флота.
  const ships = createShipService(db);
  registerShipRoutes(app, { ships, jwtSecret });

  // Контракты (этап 1.7): что просят сделать и что за это дают. Выполнение считается
  // по постройкам и кораблям, награда выдаётся один раз.
  const contracts = createContractService(db);
  registerContractRoutes(app, { contracts, jwtSecret });

  // Ресурсы, магазин декора, отладочные действия. allowDevTools привязан к
  // DEV_EXPOSE_CODE: в продакшене разрушительные маршруты отвечают 403.
  const player = createPlayerService(db);
  registerPlayerRoutes(
    app,
    { db, jwtSecret, allowDevTools: exposeCode },
    player,
    makeCurrentUser(jwtSecret),
  );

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
