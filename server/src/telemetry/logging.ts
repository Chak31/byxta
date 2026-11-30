import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger, FastifyServerOptions } from "fastify";

/**
 * Настройки логгера Fastify (pino). В тестах логи выключены, чтобы не засорять вывод vitest.
 * Заголовки авторизации и секреты в теле запроса затираются ещё до записи в лог.
 */
export function loggerOptions(logLevel: string): FastifyServerOptions["logger"] {
  if (logLevel === "silent") return false;
  return {
    level: logLevel,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.body.password",
        "req.body.code",
        "req.body.refreshToken",
      ],
      censor: "[redacted]",
    },
  };
}

const REQUEST_ID_PATTERN = /^[\w.:-]{1,128}$/;

/** Берём request-id от балансировщика, если он корректный; иначе генерируем свой. */
export function requestIdFrom(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value && REQUEST_ID_PATTERN.test(value) ? value : randomUUID();
}

/** Логируем ошибку сервера с request-id, чтобы по ответу клиента можно было найти запись в логах. */
export function logServerError(log: FastifyBaseLogger, err: unknown): void {
  log.error({ err }, "request_failed");
}
