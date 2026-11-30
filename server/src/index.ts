import { Redis } from "ioredis";
import { buildApp } from "./app";
import { createDb } from "./db";
import { loadConfig } from "./config";
import { loadDotEnv } from "./env";
import { createMailer } from "./mailer";
import { flushErrorReporting, initErrorReporting, reportError } from "./telemetry/sentry";
import { startTracing } from "./telemetry/tracing";

// Читаем .env до loadConfig(): иначе переменные из файла не попадают в process.env.
loadDotEnv();

const config = loadConfig();

// Отчёты об ошибках и трассировка включаются только при наличии SENTRY_DSN и OTEL_EXPORTER_OTLP_ENDPOINT.
initErrorReporting({ dsn: config.sentryDsn, environment: process.env.NODE_ENV ?? "development" });
const tracing = await startTracing({ endpoint: config.otelEndpoint, serviceName: config.serviceName });

process.on("unhandledRejection", (err) => {
  reportError(err);
  console.error("unhandled_rejection", String(err));
});

const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
redis.on("error", (err) => console.error("redis error:", String(err)));
const app = buildApp({
  db,
  redis,
  mailer: createMailer(config),
  jwtSecret: config.jwtSecret,
  exposeCode: config.exposeCode,
  webOrigin: config.webOrigin,
  oauthClients: config.oauthClients,
  logLevel: config.logLevel,
  metricsToken: config.metricsToken,
  analyticsAdminToken: config.analyticsAdminToken,
});

const shutdown = async () => {
  await app.close();
  redis.disconnect();
  await pool.end();
  await tracing?.shutdown();
  await flushErrorReporting();
};
process.on("SIGINT", () => void shutdown().then(() => process.exit(0)));
process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)));

await app.listen({ port: config.port, host: "0.0.0.0" });
console.log(`server listening on :${config.port}`);
