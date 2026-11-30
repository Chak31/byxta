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
import { registerAnalyticsRoutes } from "./analyticsRoutes";
import { registerTutorialRoutes } from "./tutorialRoutes";
import { registerFeedbackRoutes } from "./feedbackRoutes";
import { FeedbackError } from "./feedback";
import { registerOAuthRoutes } from "./oauthRoutes";
import { createOAuthService } from "./oauth/service";
import type { OAuthClient } from "./oauth/providers";
import type { OAuthProvider } from "@buhta/shared/oauth";
import { bearerMatches } from "./adminAuth";
import { loggerOptions, logServerError, requestIdFrom } from "./telemetry/logging";
import { registry, httpRequestDuration } from "./telemetry/metrics";
import { reportError } from "./telemetry/sentry";
import { beginRequestSpan, endRequestSpan } from "./telemetry/tracing";

export interface Deps {
  db: Db;
  redis: Redis;
  mailer: Mailer;
  jwtSecret: string;
  exposeCode: boolean;
  webOrigin?: string;
  /** Включённые внешние входы. Пусто — раздел входа через провайдеров выключен. */
  oauthClients?: Partial<Record<OAuthProvider, OAuthClient>>;
  /** Уровень логов pino. По умолчанию silent: тесты и встраивание не пишут в stdout. */
  logLevel?: string;
  /** Токен для /metrics. Без него эндпоинт открыт, поэтому в проде его нужно задать. */
  metricsToken?: string;
  /** Токен для /admin/funnel. Без него админ-маршруты не регистрируются. */
  analyticsAdminToken?: string;
}

export function buildApp({
  db,
  redis,
  mailer,
  jwtSecret,
  exposeCode,
  webOrigin,
  oauthClients = {},
  logLevel = "silent",
  metricsToken,
  analyticsAdminToken,
}: Deps) {
  const app = Fastify({
    logger: loggerOptions(logLevel),
    // Всегда генерируем id сами, чтобы валидировать заголовок от клиента (см. requestIdFrom).
    requestIdHeader: false,
    genReqId: (req) => requestIdFrom(req.headers["x-request-id"]),
  });

  // Клиент в разработке ходит через прокси Vite, но после выкладки он будет
  // обращаться к API напрямую с того же домена. Разрешаем ровно один
  // источник из конфига, а не "*": иначе чужой сайт сможет читать ответы
  // от имени вошедшего игрока.
  app.register(cors, {
    origin: webOrigin ?? false,
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-request-id", req.id);
    beginRequestSpan(req);
  });

  app.addHook("onResponse", async (req, reply) => {
    endRequestSpan(req, reply);
    httpRequestDuration.observe(
      { method: req.method, route: req.routeOptions.url ?? "unmatched", status: String(reply.statusCode) },
      reply.elapsedTime / 1000,
    );
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (
      err instanceof AuthError ||
      err instanceof BuildError ||
      err instanceof ShipError ||
      err instanceof ContractError ||
      err instanceof FeedbackError
    ) {
      return reply.code(err.status).send({ error: err.code });
    }
    if (err.validation) {
      return reply.code(400).send({ error: "invalid_input" });
    }
    const status = err.statusCode ?? 500;
    if (status >= 500) {
      // requestId в ответе нужен, чтобы по жалобе игрока найти запись в логах и в Sentry.
      logServerError(req.log, err);
      reportError(err);
      return reply.code(status).send({ error: "internal_error", requestId: req.id });
    }
    return reply.code(status).send({ error: err.message });
  });

  app.get("/metrics", async (req, reply) => {
    if (metricsToken && !bearerMatches(req.headers.authorization, metricsToken)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    reply.header("content-type", registry.contentType);
    return registry.metrics();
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
  registerShipRoutes(app, { ships, jwtSecret, db });

  // Контракты (этап 1.7): что просят сделать и что за это дают. Выполнение считается
  // по постройкам и кораблям, награда выдаётся один раз.
  const contracts = createContractService(db);
  registerContractRoutes(app, { contracts, jwtSecret, db });

  // Ресурсы, магазин декора, отладочные действия. allowDevTools привязан к
  // DEV_EXPOSE_CODE: в продакшене разрушительные маршруты отвечают 403.
  const player = createPlayerService(db);
  registerPlayerRoutes(
    app,
    { db, jwtSecret, allowDevTools: exposeCode },
    player,
    makeCurrentUser(jwtSecret),
  );

  // Воронка новичка (этап 1.10): клиентские события и админ-дашборд.
  registerAnalyticsRoutes(app, { db, jwtSecret, adminToken: analyticsAdminToken });

  // Туториал-капитан (этап 1.8): состояние шага живёт на сервере, клиент только показывает подсказку.
  registerTutorialRoutes(app, { db, jwtSecret });

  // Обратная связь закрытого теста (этап 1.11): опросы после первого сеанса и на третий день,
  // жалобы «сообщить о проблеме» и сводка для отчёта по тесту.
  registerFeedbackRoutes(app, { db, jwtSecret, adminToken: analyticsAdminToken });

  // Вход через VK ID, Яндекс ID и Google (этап 1.2). Провайдер без ключей не зарегистрирован
  // как способ входа: /start и /callback ответят 404, кнопка в клиенте не появится.
  registerOAuthRoutes(app, {
    oauth: createOAuthService({ db, redis, jwtSecret, clients: oauthClients }),
    webOrigin: webOrigin ?? "http://localhost:5173",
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
