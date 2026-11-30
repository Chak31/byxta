/**
 * HTTP-часть флота (этап 1.6).
 *
 * Только разбор запроса и коды ответов: все правила — в ships.ts, чтобы их можно было
 * тестировать без HTTP и чтобы клиент не мог обойти проверку, зная другой URL.
 */

import type { FastifyInstance } from "fastify";
import { AuthError } from "./auth/service";
import { verifyAccessToken } from "./auth/tokens";
import { ShipError, type ShipService } from "./ships";
import type { Db } from "./db";
import { tutorialSignal } from "./tutorial";
import { SHIP_KINDS } from "@buhta/shared/shipKinds";

const shipKindSchema = { type: "string", enum: [...SHIP_KINDS] };
const idParam = { type: "string", minLength: 1, maxLength: 64 };

export function registerShipRoutes(
  app: FastifyInstance,
  deps: { ships: ShipService; jwtSecret: string; db: Db },
) {
  const { ships, jwtSecret, db } = deps;

  async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  }

  /** Флот: корабли, текущий заказ, лимит и точки у причала. */
  app.get("/me/ships", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await ships.state(userId);
  });

  /** Заказать корабль на верфи. */
  app.post<{ Body: { kind: string } }>(
    "/me/ships",
    {
      schema: {
        body: {
          type: "object",
          required: ["kind"],
          properties: { kind: shipKindSchema },
        },
      },
    },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      const created = await ships.build(userId, req.body);
      // Заказ на верфи закрывает шаг «постройте первый корабль» в туториале.
      await tutorialSignal(db, userId, { type: "ship_ordered" });
      return reply.code(201).send(created);
    },
  );

  /** Отменить заказ: возвращается половина стоимости. */
  app.delete<{ Params: { id: string } }>(
    "/me/ships/builds/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: idParam } } } },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      return await ships.cancel(userId, req.params.id);
    },
  );

  /** Переименовать корабль. */
  app.put<{ Params: { id: string }; Body: { name: string } }>(
    "/me/ships/:id/name",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: idParam } },
        body: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", minLength: 1, maxLength: 32 } },
        },
      },
    },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      return await ships.rename(userId, req.params.id, req.body.name);
    },
  );

  /** Убрать корабль из порта. В игре продажи нет: только отладка. */
  app.delete<{ Params: { id: string } }>(
    "/me/ships/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: idParam } } } },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      await ships.remove(userId, req.params.id);
      return reply.code(204).send();
    },
  );
}

export { ShipError };
