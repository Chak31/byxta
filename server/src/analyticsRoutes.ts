/**
 * HTTP-часть аналитики (этап 1.10).
 *
 * POST /analytics/events — клиентские события сессии, нужен вход в игру.
 * GET  /admin/funnel и /admin/funnel/dashboard — воронка, только при заданном ANALYTICS_ADMIN_TOKEN;
 * без токена маршруты не регистрируются и отвечают 404.
 */

import type { FastifyInstance } from "fastify";
import { CLIENT_EVENTS } from "@buhta/shared/analytics";
import type { Db } from "./db";
import { makeCurrentUser } from "./currentUser";
import { trackEvent, loadFunnel, loadTutorialFunnel } from "./analytics";
import { bearerMatches } from "./adminAuth";
import { FUNNEL_DASHBOARD_HTML } from "./funnelDashboard";

export interface AnalyticsRouteDeps {
  db: Db;
  jwtSecret: string;
  adminToken?: string;
}

export function registerAnalyticsRoutes(app: FastifyInstance, { db, jwtSecret, adminToken }: AnalyticsRouteDeps): void {
  const currentUserId = makeCurrentUser(jwtSecret);

  app.post<{ Body: { event: (typeof CLIENT_EVENTS)[number] } }>(
    "/analytics/events",
    {
      schema: {
        body: {
          type: "object",
          required: ["event"],
          additionalProperties: false,
          properties: { event: { type: "string", enum: [...CLIENT_EVENTS] } },
        },
      },
    },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      await trackEvent(db, userId, req.body.event);
      return reply.code(204).send();
    },
  );

  if (!adminToken) return;

  app.get<{ Querystring: { days?: number } }>(
    "/admin/funnel",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { days: { type: "integer", minimum: 1, maximum: 365, default: 30 } },
        },
      },
    },
    async (req, reply) => {
      if (!bearerMatches(req.headers.authorization, adminToken)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      return loadFunnel(db, req.query.days ?? 30);
    },
  );

  app.get<{ Querystring: { days?: number } }>(
    "/admin/tutorial-funnel",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { days: { type: "integer", minimum: 1, maximum: 365, default: 30 } },
        },
      },
    },
    async (req, reply) => {
      if (!bearerMatches(req.headers.authorization, adminToken)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      return loadTutorialFunnel(db, req.query.days ?? 30);
    },
  );

  app.get("/admin/funnel/dashboard", async (_req, reply) => {
    reply.header(
      "content-security-policy",
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    );
    reply.header("x-robots-tag", "noindex, nofollow");
    return reply.type("text/html; charset=utf-8").send(FUNNEL_DASHBOARD_HTML);
  });
}
