import { loadOAuthClients, type OAuthClient } from "./oauth/providers";
import type { OAuthProvider } from "@buhta/shared/oauth";

export interface Config {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  exposeCode: boolean;
  smtp: { host: string; port: number; user?: string; pass?: string; from: string } | null;
  mailFrom: string;
  webOrigin: string;
  /** Внешний адрес сервера. Из него строятся redirect_uri для OAuth-провайдеров. */
  publicUrl: string;
  /**
   * Включённые внешние входы (этап 1.2). Провайдер попадает сюда, только если заданы
   * OAUTH_<PROVIDER>_CLIENT_ID и OAUTH_<PROVIDER>_CLIENT_SECRET. Остальные просто выключены.
   */
  oauthClients: Partial<Record<OAuthProvider, OAuthClient>>;
  /** Уровень логов pino: trace/debug/info/warn/error/silent. */
  logLevel: string;
  /** Токен для /metrics. Не задан — эндпоинт открыт (только для локальной разработки). */
  metricsToken?: string;
  /** Токен для /admin/funnel. Не задан — админ-эндпоинты отвечают 404. */
  analyticsAdminToken?: string;
  /** DSN Sentry. Не задан — отчёты об ошибках отключены. */
  sentryDsn?: string;
  /** Адрес OTLP/HTTP коллектора. Не задан — трассировка отключена. */
  otelEndpoint?: string;
  serviceName: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  const redisUrl = env.REDIS_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  if (!redisUrl) throw new Error("REDIS_URL is required");
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT is invalid: ${env.PORT}`);
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

  const exposeCode = env.DEV_EXPOSE_CODE === "1";
  if (exposeCode && env.NODE_ENV === "production") {
    throw new Error("DEV_EXPOSE_CODE must not be set in production");
  }

  const mailFrom = env.SMTP_FROM ?? "noreply@buhta.local";
  let smtp: Config["smtp"] = null;
  if (env.SMTP_HOST) {
    const smtpPort = Number(env.SMTP_PORT ?? 1025);
    if (!Number.isInteger(smtpPort) || smtpPort <= 0) throw new Error(`SMTP_PORT is invalid: ${env.SMTP_PORT}`);
    smtp = { host: env.SMTP_HOST, port: smtpPort, user: env.SMTP_USER, pass: env.SMTP_PASS, from: mailFrom };
  } else if (!exposeCode) {
    throw new Error("SMTP_HOST is required (or set DEV_EXPOSE_CODE=1 for local development)");
  }

  const webOrigin = env.WEB_ORIGIN ?? "http://localhost:5173";
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, "");

  const logLevel = env.LOG_LEVEL ?? "info";
  const LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal", "silent"];
  if (!LOG_LEVELS.includes(logLevel)) throw new Error(`LOG_LEVEL is invalid: ${logLevel}`);

  const optional = (value: string | undefined): string | undefined => (value && value.trim() ? value.trim() : undefined);
  const metricsToken = optional(env.METRICS_TOKEN);
  const analyticsAdminToken = optional(env.ANALYTICS_ADMIN_TOKEN);
  if (analyticsAdminToken && analyticsAdminToken.length < 32) {
    throw new Error("ANALYTICS_ADMIN_TOKEN must be at least 32 characters");
  }

  return {
    port,
    databaseUrl,
    redisUrl,
    jwtSecret,
    exposeCode,
    smtp,
    mailFrom,
    webOrigin,
    publicUrl,
    oauthClients: loadOAuthClients(env, publicUrl),
    logLevel,
    metricsToken,
    analyticsAdminToken,
    sentryDsn: optional(env.SENTRY_DSN),
    otelEndpoint: optional(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    serviceName: optional(env.OTEL_SERVICE_NAME) ?? "buhta-server",
  };
}
