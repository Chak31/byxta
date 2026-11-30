/**
 * HTTP-часть обратной связи закрытого теста (этап 1.11).
 *
 * GET  /feedback/prompt — какой опрос показать этому игроку сейчас (или никакой).
 * POST /feedback        — ответ на опрос или жалоба «сообщить о проблеме».
 * GET  /admin/feedback  — сводка по ответам и жалобам за период. Только с ANALYTICS_ADMIN_TOKEN.
 * GET  /admin/report    — точка проверки этапа: метрики воронки и жалобы одним запросом.
 *
 * Без токена админ-маршруты не регистрируются вовсе и отвечают 404: тот же приём, что в
 * analyticsRoutes, чтобы в проде без токена не оставалось даже намёка на endpoint.
 */

import type { FastifyInstance } from "fastify";
import type { Db } from "./db";
import { makeCurrentUser } from "./currentUser";
import { bearerMatches } from "./adminAuth";
import { loadFeedbackReport, loadSurveyPrompt, submitFeedback } from "./feedback";
import { loadFunnel, loadTutorialFunnel } from "./analytics";

export interface FeedbackRouteDeps {
  db: Db;
  jwtSecret: string;
  adminToken?: string;
}

export function registerFeedbackRoutes(app: FastifyInstance, { db, jwtSecret, adminToken }: FeedbackRouteDeps): void {
  const currentUserId = makeCurrentUser(jwtSecret);

  app.get("/feedback/prompt", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return loadSurveyPrompt(db, userId);
  });

  // Тело проверяем не схемой fastify, а в shared/feedback: правила зависят от вида опроса,
  // и на каждый промах нужен свой код ошибки для словаря, а не общий invalid_input.
  app.post("/feedback", async (req, reply) => {
    const userId = await currentUserId(req.headers.authorization);
    const result = await submitFeedback(db, userId, req.body);
    // 201 — новая запись, 200 — на этот опрос уже отвечали (второй раз не считаем ошибкой).
    return reply.code(result.status === "saved" ? 201 : 200).send(result);
  });

  if (!adminToken) return;

  app.get<{ Querystring: { days?: number } }>(
    "/admin/feedback",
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
      return loadFeedbackReport(db, req.query.days ?? 30);
    },
  );

  /**
   * Всё, что нужно для точки проверки этапа 1.11, в одном ответе: воронка новичка, шаги туториала
   * и сводка по ответам и жалобам. Иначе отчёт собирается из трёх запросов и трёх копий токена.
   */
  app.get<{ Querystring: { days?: number } }>(
    "/admin/report",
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
      const days = req.query.days ?? 30;
      const [funnel, tutorialFunnel, feedback] = await Promise.all([
        loadFunnel(db, days),
        loadTutorialFunnel(db, days),
        loadFeedbackReport(db, days),
      ]);
      return { days, funnel, tutorialFunnel, feedback };
    },
  );
}
