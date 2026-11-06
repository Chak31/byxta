export interface Config {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  exposeCode: boolean;
  smtp: { host: string; port: number; user?: string; pass?: string; from: string } | null;
  mailFrom: string;
  webOrigin: string;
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
  return { port, databaseUrl, redisUrl, jwtSecret, exposeCode, smtp, mailFrom, webOrigin };
}
