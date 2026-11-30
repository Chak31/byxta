/**
 * HTTP-часть контрактов (этап 1.7).
 *
 * Только разбор запроса и коды ответов: правила — в `contracts.ts`,
 * чтобы их можно было тестировать без HTTP и чтобы клиент не мог обойти проверку.
 */

import type { FastifyInstance } from "fastify";
import { AuthError } from "./auth/service";
import { verifyAccessToken } from "./auth/tokens";
import type { ContractService } from "./contracts";
import type { Db } from "./db";
import { tutorialSignal } from "./tutorial";
import { STARTER_CONTRACTS } from "@buhta/shared/contracts";

const kindParam = {
  type: "string",
  enum: STARTER_CONTRACTS.map((c) => c.kind),
};

export function registerContractRoutes(
  app: FastifyInstance,
  deps: { contracts: ContractService; jwtSecret: string; db: Db },
) {
  const { contracts, jwtSecret, db } = deps;

  async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  }

  /** Что выполнено, что забрано. Состояние считается на сервере, клиент ничего не решает. */
  app.get("/me/contracts", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return await contracts.state(userId);
  });

  /** Забрать награду. Повторный запрос — 409, а не двойная выдача. */
  app.post<{ Params: { kind: string } }>(
    "/me/contracts/:kind/claim",
    {
      schema: {
        params: {
          type: "object",
          required: ["kind"],
          properties: { kind: kindParam },
        },
      },
    },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      const result = await contracts.claim(userId, req.params.kind);
      // Награда получена — туториал закрывает последний шаг.
      await tutorialSignal(db, userId, { type: "contract_claimed" });
      return result;
    },
  );
}
