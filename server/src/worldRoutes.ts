import type { FastifyInstance } from "fastify";
import { verifyAccessToken } from "./auth/tokens";
import { AuthError } from "./auth/service";
import type { WorldClock } from "./worldClock";

/**
 * Мировое время. Читать может любой — от этого зависит стартовый экран
 * до входа. Менять — только при включённой отладочной панели.
 *
 * Часы общие на весь мир: смена скорости или перемотка видны всем игрокам
 * сразу. Поэтому запись закрыта: крутить солнце должен только разработчик
 * на своей машине, а не любой вошедший игрок. Признак разработки — тот же,
 * что открывает код подтверждения в письме: DEV_EXPOSE_CODE=1.
 */
export function registerWorldRoutes(
  app: FastifyInstance,
  deps: { clock: WorldClock; jwtSecret: string; allowWrite: boolean },
) {
  const { clock, jwtSecret, allowWrite } = deps;

  async function requireUser(authorization: string | undefined): Promise<void> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
  }

  /** Запись времени: сначала права, потом проверка, что это разработка. */
  async function requireWriteAccess(authorization: string | undefined): Promise<void> {
    await requireUser(authorization);
    if (!allowWrite) throw new AuthError(403, "world_time_read_only");
  }

  app.get("/world/time", async () => clock.now());

  app.put<{ Body: { speed: number } }>(
    "/world/speed",
    {
      schema: {
        body: {
          type: "object",
          required: ["speed"],
          properties: { speed: { type: "number", enum: [0, 1, 10, 60, 300] } },
        },
      },
    },
    async (req) => {
      await requireWriteAccess(req.headers.authorization);
      return clock.setSpeed(req.body.speed);
    },
  );

  app.put<{ Body: { hours: number } }>(
    "/world/hours",
    {
      schema: {
        body: {
          type: "object",
          required: ["hours"],
          properties: { hours: { type: "number", minimum: 0, maximum: 24 } },
        },
      },
    },
    async (req) => {
      await requireWriteAccess(req.headers.authorization);
      return clock.setHours(req.body.hours);
    },
  );
}
