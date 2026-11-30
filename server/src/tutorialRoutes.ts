/**
 * HTTP-часть туториала-капитана (этап 1.8).
 *
 * GET  /tutorial      — текущий шаг, флаги «закончен» и «пропущен».
 * POST /tutorial/skip — пропустить туториал целиком. Интерфейс при этом не блокируется,
 *                       поэтому пропуск это только про подсказки, а не про доступ к игре.
 *
 * Правила переходов и тексты живут в shared/src/tutorial.ts и на сервере: клиент не может
 * продвинуть шаг, просто попросив об этом, — шаг закрывается игровым действием.
 */

import type { FastifyInstance } from "fastify";
import { AuthError } from "./auth/service";
import { verifyAccessToken } from "./auth/tokens";
import type { Db } from "./db";
import { getTutorialState, skipTutorial } from "./tutorial";

export interface TutorialRouteDeps {
  db: Db;
  jwtSecret: string;
}

export function registerTutorialRoutes(app: FastifyInstance, { db, jwtSecret }: TutorialRouteDeps) {
  async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  }

  app.get("/tutorial", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await getTutorialState(db, userId);
  });

  app.post("/tutorial/skip", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await skipTutorial(db, userId);
  });
}
