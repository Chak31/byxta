import type { FastifyInstance } from "fastify";
import { verifyAccessToken } from "./auth/tokens";
import { AuthError } from "./auth/service";
import type { WorldClock } from "./worldClock";

/**
 * Мировое время. Читать может любой, менять — только вошедший игрок.
 * Часы общие на весь мир, поэтому смена скорости или времени видна всем.
 */
export function registerWorldRoutes(app: FastifyInstance, deps: { clock: WorldClock; jwtSecret: string }) {
  const { clock, jwtSecret } = deps;

  async function requireUser(authorization: string | undefined): Promise<void> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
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
      await requireUser(req.headers.authorization);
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
      await requireUser(req.headers.authorization);
      return clock.setHours(req.body.hours);
    },
  );
}
