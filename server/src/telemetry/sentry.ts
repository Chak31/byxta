import * as Sentry from "@sentry/node";

let enabled = false;

/** Включает отчёты об ошибках в Sentry. Без DSN ничего не делает. */
export function initErrorReporting(opts: { dsn?: string; environment: string }): boolean {
  if (!opts.dsn) return false;
  Sentry.init({
    dsn: opts.dsn,
    environment: opts.environment,
    // Трассировкой занимается OpenTelemetry, Sentry нужен только для ошибок.
    tracesSampleRate: 0,
    sendDefaultPii: false,
  });
  enabled = true;
  return true;
}

export function reportError(err: unknown): void {
  if (enabled) Sentry.captureException(err);
}

export async function flushErrorReporting(timeoutMs = 2000): Promise<void> {
  if (enabled) await Sentry.flush(timeoutMs);
}
