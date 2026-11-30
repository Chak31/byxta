import type { FastifyInstance } from "fastify";
import type { Db } from "./db";
import { AuthError } from "./auth/service";
import { verifyAccessToken } from "./auth/tokens";
import { trackEvent } from "./analytics";
import { tutorialSignal } from "./tutorial";
import { BUILDING_KINDS, BuildError, type BuildingKind, type BuildService } from "./buildings";
import type { Rotation } from "@buhta/shared/placement";

const cellSchema = { type: "integer", minimum: 0, maximum: 39 };
const rotSchema = { type: "integer", minimum: 0, maximum: 3 };
const kindSchema = { type: "string", enum: [...BUILDING_KINDS] };
const idParam = { type: "string", minLength: 1, maxLength: 64 };

export function registerBuildRoutes(app: FastifyInstance, deps: { build: BuildService; db: Db; jwtSecret: string }) {
  const { build, db, jwtSecret } = deps;

  async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  }

  app.get("/me/buildings", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    // list уже отдаёт { buildings, builders } — оборачивать второй раз нельзя.
    return await build.list(userId);
  });

  /** Каталог: что открыто, сколько стоит, сколько уже построено. */
  app.get("/me/buildings/catalog", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    return { items: await build.catalog(userId) };
  });

  app.post<{
    Body: { id?: string; kind: BuildingKind; anchorI: number; anchorJ: number; rot: Rotation };
  }>(
    "/me/buildings",
    {
      schema: {
        body: {
          type: "object",
          required: ["kind", "anchorI", "anchorJ", "rot"],
          properties: {
            id: { type: "string", minLength: 8, maxLength: 64 },
            kind: kindSchema,
            anchorI: cellSchema,
            anchorJ: cellSchema,
            rot: rotSchema,
          },
        },
      },
    },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      const created = await build.place(userId, req.body);
      await trackEvent(db, userId, "first_building");
      // Туториал двигается только на нужный шаг: любая другая постройка подсказку не сбивает.
      await tutorialSignal(db, userId, { type: "building_placed", kind: req.body.kind });
      return reply.code(201).send(created);
    },
  );

  app.patch<{ Params: { id: string }; Body: { anchorI: number; anchorJ: number; rot: Rotation } }>(
    "/me/buildings/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: idParam } },
        body: {
          type: "object",
          required: ["anchorI", "anchorJ", "rot"],
          properties: { anchorI: cellSchema, anchorJ: cellSchema, rot: rotSchema },
        },
      },
    },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      return build.move(userId, req.params.id, req.body);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/me/buildings/:id/upgrade",
    { schema: { params: { type: "object", required: ["id"], properties: { id: idParam } } } },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      return build.upgrade(userId, req.params.id);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/me/buildings/:id/speedup",
    { schema: { params: { type: "object", required: ["id"], properties: { id: idParam } } } },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      return build.speedup(userId, req.params.id);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/me/buildings/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: idParam } } } },
    async (req, reply) => {
      const userId = await currentUserId(req.headers.authorization);
      await build.remove(userId, req.params.id);
      return reply.code(204).send();
    },
  );
}

export { BuildError };
