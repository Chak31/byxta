import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { PREVIEW_ISLANDS } from "@buhta/shared/island";
import type { Db } from "../db";
import { users } from "../schema";
import { AuthError, type AuthService } from "./service";
import { verifyAccessToken } from "./tokens";

const emailSchema = { type: "string", maxLength: 254, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$" };
const passwordSchema = { type: "string", minLength: 8, maxLength: 200 };
// Ник: 3-16 символов, буквы, цифры, подчёркивание и дефис.
const nicknameSchema = {
  type: "string",
  minLength: 3,
  maxLength: 16,
  pattern: "^[A-Za-z0-9А-Яа-яЁё_-]+$",
};
const codeSchema = { type: "string", pattern: "^[0-9]{6}$" };
const islandIds = PREVIEW_ISLANDS.map((i) => i.id);

export function registerAuthRoutes(app: FastifyInstance, deps: { auth: AuthService; db: Db; jwtSecret: string }) {
  const { auth, db, jwtSecret } = deps;
  const normalize = (email: string) => email.trim().toLowerCase();

  async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  }

  app.post<{ Body: { email: string; password: string; nickname: string } }>(
    "/auth/register",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password", "nickname"],
          properties: { email: emailSchema, password: passwordSchema, nickname: nicknameSchema },
        },
      },
    },
    async (req, reply) => {
      const sent = await auth.register(
        normalize(req.body.email),
        req.body.password,
        req.body.nickname.trim(),
        req.ip,
      );
      return reply.code(202).send({ status: "code_sent", ...sent });
    },
  );

  app.post<{ Body: { email: string } }>(
    "/auth/resend",
    {
      schema: { body: { type: "object", required: ["email"], properties: { email: emailSchema } } },
    },
    async (req, reply) => {
      const sent = await auth.resendCode(normalize(req.body.email), req.ip);
      return reply.code(202).send({ status: "code_sent", ...sent });
    },
  );

  app.post<{ Body: { email: string; code: string } }>(
    "/auth/verify",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "code"],
          properties: { email: emailSchema, code: codeSchema },
        },
      },
    },
    async (req) => auth.verifyEmail(normalize(req.body.email), req.body.code),
  );

  app.post<{ Body: { email: string; password: string } }>(
    "/auth/login",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          properties: { email: emailSchema, password: { type: "string", minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (req) => auth.login(normalize(req.body.email), req.body.password, req.ip),
  );

  app.post<{ Body: { refreshToken: string } }>(
    "/auth/refresh",
    {
      schema: {
        body: {
          type: "object",
          required: ["refreshToken"],
          properties: { refreshToken: { type: "string", minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (req) => auth.refresh(req.body.refreshToken),
  );

  app.post<{ Body: { email: string } }>(
    "/auth/forgot",
    {
      schema: { body: { type: "object", required: ["email"], properties: { email: emailSchema } } },
    },
    async (req, reply) => {
      const sent = await auth.requestPasswordReset(normalize(req.body.email), req.ip);
      return reply.code(202).send({ status: "reset_sent", ...sent });
    },
  );

  app.post<{ Body: { token: string; password: string } }>(
    "/auth/reset",
    {
      schema: {
        body: {
          type: "object",
          required: ["token", "password"],
          properties: {
            token: { type: "string", minLength: 10, maxLength: 200 },
            password: passwordSchema,
          },
        },
      },
    },
    async (req, reply) => {
      await auth.resetPassword(req.body.token, req.body.password);
      return reply.code(204).send();
    },
  );

  app.get("/auth/me", async (req) => {
    const userId = await currentUserId(req.headers.authorization);
    const [user] = await db
      .select({ id: users.id, email: users.email, nickname: users.nickname, islandId: users.islandId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) throw new AuthError(401, "unauthorized");
    return user;
  });

  app.put<{ Body: { islandId: string } }>(
    "/me/island",
    {
      schema: {
        body: {
          type: "object",
          required: ["islandId"],
          properties: { islandId: { type: "string", enum: islandIds } },
        },
      },
    },
    async (req) => {
      const userId = await currentUserId(req.headers.authorization);
      await auth.setIsland(userId, req.body.islandId);
      return { islandId: req.body.islandId };
    },
  );
}
