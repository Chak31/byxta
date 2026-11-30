import { SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import type { FastifyReply, FastifyRequest } from "fastify";

/**
 * Трассировка запросов через OpenTelemetry. Пока SDK не запущен, API возвращает no-op трейсер,
 * поэтому вызовы в приложении безопасны и без коллектора.
 */
export const tracer = trace.getTracer("buhta-server");

const requestSpans = new WeakMap<FastifyRequest, Span>();

export function beginRequestSpan(req: FastifyRequest): void {
  const span = tracer.startSpan(`${req.method} ${req.routeOptions.url ?? "unmatched"}`);
  span.setAttributes({ "http.request.method": req.method, "url.path": req.url.split("?")[0] ?? "" });
  requestSpans.set(req, span);
}

export function endRequestSpan(req: FastifyRequest, reply: FastifyReply): void {
  const span = requestSpans.get(req);
  if (!span) return;
  span.setAttribute("http.response.status_code", reply.statusCode);
  span.setAttribute("http.route", req.routeOptions.url ?? "unmatched");
  if (reply.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
  span.end();
  requestSpans.delete(req);
}

export interface TracingHandle {
  shutdown(): Promise<void>;
}

/** Запускает OTel SDK с OTLP/HTTP экспортёром. Без OTEL_EXPORTER_OTLP_ENDPOINT возвращает null. */
export async function startTracing(opts: { endpoint?: string; serviceName: string }): Promise<TracingHandle | null> {
  if (!opts.endpoint) return null;
  const { NodeSDK } = await import("@opentelemetry/sdk-node");
  const { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-http");
  const sdk = new NodeSDK({
    serviceName: opts.serviceName,
    traceExporter: new OTLPTraceExporter({ url: `${opts.endpoint.replace(/\/$/, "")}/v1/traces` }),
  });
  sdk.start();
  return { shutdown: () => sdk.shutdown() };
}
