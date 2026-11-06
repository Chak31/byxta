import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import argon2 from "argon2";
import type { Redis } from "ioredis";
import type { Db } from "../db";
import type { Mailer } from "../mailer";
import { countWithin, takeSlot } from "../ratelimit";
import { emailCodes, refreshTokens, users } from "../schema";
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  hashCode,
  hashRefreshToken,
  newCode,
  newRefreshToken,
  signAccessToken,
} from "./tokens";

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_SECONDS = 60;
const IP_CODES_PER_HOUR = 10;
const MAX_CODE_ATTEMPTS = 5;

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface AuthDeps {
  db: Db;
  redis: Redis;
  mailer: Mailer;
  jwtSecret: string;
  exposeCode: boolean;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface CodeSent {
  devCode?: string;
}

let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= argon2.hash(randomUUID());
  return dummyHash;
}

export function createAuthService({ db, redis, mailer, jwtSecret, exposeCode }: AuthDeps) {
  async function findUser(email: string) {
    const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    return row;
  }

  async function issueTokens(userId: string, familyId?: string): Promise<TokenPair> {
    const refreshToken = newRefreshToken();
    await db.insert(refreshTokens).values({
      userId,
      familyId: familyId ?? randomUUID(),
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
    });
    return {
      accessToken: await signAccessToken(userId, jwtSecret),
      refreshToken,
      expiresIn: ACCESS_TTL_SECONDS,
    };
  }

  async function takeCodeQuota(email: string, ip: string): Promise<void> {
    const ipCount = await countWithin(redis, `rl:ip:${ip}:code`, 3600);
    if (ipCount > IP_CODES_PER_HOUR) throw new AuthError(429, "too_many_requests");
    const free = await takeSlot(redis, `rl:email:${email}:code`, CODE_COOLDOWN_SECONDS);
    if (!free) throw new AuthError(429, "too_many_requests");
  }

  async function issueCode(email: string, ip: string): Promise<CodeSent> {
    await takeCodeQuota(email, ip);
    const code = newCode();
    await db.transaction(async (tx) => {
      await tx.delete(emailCodes).where(eq(emailCodes.email, email));
      await tx.insert(emailCodes).values({
        email,
        codeHash: hashCode(code, jwtSecret, email),
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      });
    });
    await mailer.sendCode(email, code);
    return exposeCode ? { devCode: code } : {};
  }

  return {
    async register(email: string, password: string, ip: string): Promise<CodeSent> {
      const existing = await findUser(email);
      if (existing?.emailVerifiedAt) return {};

      const passwordHash = await argon2.hash(password);
      if (existing) {
        await db.update(users).set({ passwordHash }).where(eq(users.id, existing.id));
      } else {
        await db.insert(users).values({ email, passwordHash });
      }
      return issueCode(email, ip);
    },

    async resendCode(email: string, ip: string): Promise<CodeSent> {
      const user = await findUser(email);
      if (user && !user.emailVerifiedAt) return issueCode(email, ip);
      await takeCodeQuota(email, ip);
      return {};
    },

    async verifyEmail(email: string, code: string): Promise<TokenPair> {
      const user = await findUser(email);
      const [row] = await db
        .select()
        .from(emailCodes)
        .where(eq(emailCodes.email, email))
        .orderBy(desc(emailCodes.createdAt))
        .limit(1);

      if (!user || !row || row.expiresAt.getTime() < Date.now()) {
        throw new AuthError(400, "invalid_or_expired_code");
      }
      if (row.attempts >= MAX_CODE_ATTEMPTS) throw new AuthError(429, "too_many_attempts");

      const expected = Buffer.from(hashCode(code, jwtSecret, email), "hex");
      const actual = Buffer.from(row.codeHash, "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await db.update(emailCodes).set({ attempts: sql`${emailCodes.attempts} + 1` }).where(eq(emailCodes.id, row.id));
        throw new AuthError(400, "invalid_code");
      }

      await db.transaction(async (tx) => {
        await tx.delete(emailCodes).where(eq(emailCodes.email, email));
        await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
      });
      return issueTokens(user.id);
    },

    async login(email: string, password: string): Promise<TokenPair> {
      const user = await findUser(email);
      if (!user) {
        await argon2.verify(await getDummyHash(), password);
        throw new AuthError(401, "invalid_credentials");
      }
      if (!(await argon2.verify(user.passwordHash, password))) {
        throw new AuthError(401, "invalid_credentials");
      }
      if (!user.emailVerifiedAt) throw new AuthError(403, "email_not_verified");
      return issueTokens(user.id);
    },

    async refresh(token: string): Promise<TokenPair> {
      const now = new Date();
      const tokenHash = hashRefreshToken(token);
      const [rotated] = await db
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt), gt(refreshTokens.expiresAt, now)))
        .returning();

      if (!rotated) {
        const [seen] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, tokenHash)).limit(1);
        if (seen?.revokedAt) {
          await db
            .update(refreshTokens)
            .set({ revokedAt: now })
            .where(and(eq(refreshTokens.familyId, seen.familyId), isNull(refreshTokens.revokedAt)));
        }
        throw new AuthError(401, "invalid_refresh_token");
      }
      return issueTokens(rotated.userId, rotated.familyId);
    },

    async setIsland(userId: string, islandId: string): Promise<void> {
      const updated = await db
        .update(users)
        .set({ islandId })
        .where(and(eq(users.id, userId), isNull(users.islandId)))
        .returning({ id: users.id });
      if (updated.length === 0) throw new AuthError(409, "island_already_chosen");
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
