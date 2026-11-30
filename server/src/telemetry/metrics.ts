import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";

/** Отдельный реестр приложения: метрики Node.js по умолчанию и метрики Buhta. */
export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "buhta_" });

export const httpRequestDuration = new Histogram({
  name: "buhta_http_request_duration_seconds",
  help: "Длительность HTTP-запросов в секундах",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const analyticsEventsTotal = new Counter({
  name: "buhta_analytics_events_total",
  help: "Принятые события аналитики по типам",
  labelNames: ["event"] as const,
  registers: [registry],
});
