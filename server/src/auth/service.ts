import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import argon2 from "argon2";
import type { Redis } from "ioredis";
import type { Db } from "../db";
import type { Mailer } from "../mailer";
import { countWithin, takeSlot } from "../ratelimit";
import { trackEvent } from "../analytics";
import { tutorialSignal } from "../tutorial";
import { builders, emailCodes, passwordResets, refreshTokens, resources, ships, users } from "../schema";
import type { Resource } from "@buhta/shared/buildingKinds";
import { islandStartBonus } from "@buhta/shared/contracts";
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  hashCode,
  hashRefreshToken,
  hashResetToken,
  newCode,
  newRefreshToken,
  newResetToken,
  signAccessToken,
} from "./tokens";

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_SECONDS = 60;
const IP_CODES_PER_HOUR = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_COOLDOWN_SECONDS = 60;
const RESET_IP_PER_HOUR = 10;
/**
 * Вход: 10 попыток в минуту на адрес и 30 в час на IP.
 * Без этого перебор пароля шёл без препятствий — Argon2 замедляет
 * каждую попытку, но не ограничивает их число. Счёт ведём только по
 * неудачным попыткам: удачный вход не должен тратить чужой лимит.
 */
const LOGIN_PER_EMAIL_PER_MINUTE = 10;
const LOGIN_PER_IP_PER_HOUR = 30;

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
  webOrigin?: string;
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
/** Стартовое состояние нового игрока: ресурсы и строители из плана (1.7). */
export const STARTING_RESOURCES = {
  wood: 800,
  cloth: 300,
  metal: 150,
  provisions: 200,
  gold: 500,
  dubloons: 50,
} as const;

export const STARTING_BUILDERS = 3;

/**
 * Стартовый набор при выборе острова (этап 1.7): один шлюп бесплатно и бонус острова
 * к ресурсам. Один раз на игрока — отметка `starter_granted_at` ставится условным
 * UPDATE внутри транзакции, поэтому двойной клик или повторный запрос ничего не выдаст.
 *
 * Корабль кладём в ту же транзакцию, что и награду: иначе при сбое игрок остался бы
 * с отметкой «выдано», но без шлюпа.
 */
export async function grantStarterKit(db: Db, userId: string, islandId: string): Promise<boolean> {
  const shipId = randomUUID();
  const granted = await db.transaction(async (tx) => {
    const marked = await tx
      .update(users)
      .set({ starterGrantedAt: new Date(), starterShipId: shipId })
      .where(and(eq(users.id, userId), isNull(users.starterGrantedAt)))
      .returning({ id: users.id });
    if (marked.length === 0) return false;

    await tx.insert(ships).values({ id: shipId, userId, islandId, kind: "sloop" });

    const patch: Record<string, unknown> = {};
    for (const [key, amount] of Object.entries(islandStartBonus(islandId))) {
      if (!amount) continue;
      patch[key] = sql`${resources[key as Resource]} + ${amount}`;
    }
    if (Object.keys(patch).length > 0) {
      await tx.update(resources).set(patch).where(eq(resources.userId, userId));
    }
    return true;
  });
  return granted;
}

/** Создать строки ресурсов и строителей. Повторный вызов ничего не ломает. */
export async function createPlayerState(db: Db, userId: string): Promise<void> {
  await db.insert(resources).values({ userId, ...STARTING_RESOURCES }).onConflictDoNothing();
  await db.insert(builders).values({ userId, total: STARTING_BUILDERS }).onConflictDoNothing();
}

/**
 * Выдать пару токенов. Вынесено из сервиса, потому что та же пара нужна входу через
 * OAuth (этап 1.2): способ входа разный, а сессия одинаковая.
 */
export async function issueTokenPair(
  db: Db,
  userId: string,
  jwtSecret: string,
  familyId?: string,
): Promise<TokenPair> {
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

function getDummyHash(): Promise<string> {
  dummyHash ??= argon2.hash(randomUUID());
  return dummyHash;
}

/** Ник занят, если есть у другого игрока. Регистр не важен. */
async function ensureNicknameFree(db: Db, nickname: string, selfId?: string): Promise<void> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.nickname}) = lower(${nickname})`)
    .limit(1);
  if (row && row.id !== selfId) throw new AuthError(409, "nickname_taken");
}

export function createAuthService({ db, redis, mailer, jwtSecret, exposeCode, webOrigin = "http://localhost:5173" }: AuthDeps) {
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

  /**
   * Считает неудачную попытку входа. Ключи живут в Redis с истечением,
   * поэтому чистить их не нужно. Превышение — 429 без подсказки, сколько
   * осталось: иначе лимит сам становится подсказкой для перебора.
   */
  async function takeLoginQuota(email: string, ip: string | undefined): Promise<void> {
    if (ip) {
      const ipCount = await countWithin(redis, `rl:ip:${ip}:login`, 3600);
      if (ipCount > LOGIN_PER_IP_PER_HOUR) throw new AuthError(429, "too_many_attempts");
    }
    const emailCount = await countWithin(redis, `rl:email:${email}:login`, 60);
    if (emailCount > LOGIN_PER_EMAIL_PER_MINUTE) throw new AuthError(429, "too_many_attempts");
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
    async register(email: string, password: string, nickname: string, ip: string): Promise<CodeSent> {
      const existing = await findUser(email);
      // Подтверждённую почту не перезаписываем: иначе любой мог бы сменить пароль чужого аккаунта.
      if (existing?.emailVerifiedAt) throw new AuthError(409, "email_already_registered");

      await ensureNicknameFree(db, nickname, existing?.id);

      const passwordHash = await argon2.hash(password);
      if (existing) {
        await db.update(users).set({ passwordHash, nickname }).where(eq(users.id, existing.id));
      } else {
        // Новому игроку сразу создаём строки ресурсов и строителей:
        // иначе первая же постройка упадёт на отсутствующей строке.
        const [created] = await db.insert(users).values({ email, passwordHash, nickname }).returning({ id: users.id });
        if (created) {
          await createPlayerState(db, created.id);
          await trackEvent(db, created.id, "registered");
        }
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

    async login(email: string, password: string, ip?: string): Promise<TokenPair> {
      await takeLoginQuota(email, ip);
      const user = await findUser(email);
      if (!user) {
        await argon2.verify(await getDummyHash(), password);
        throw new AuthError(401, "invalid_credentials");
      }
      // Аккаунт, созданный входом через провайдера, может быть без пароля: тогда вход
      // по паролю закрыт, пока пароль не задан восстановлением.
      if (!user.passwordHash || !(await argon2.verify(user.passwordHash, password))) {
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

    async requestPasswordReset(email: string, ip: string): Promise<CodeSent> {
      const ipCount = await countWithin(redis, `rl:ip:${ip}:reset`, 3600);
      if (ipCount > RESET_IP_PER_HOUR) throw new AuthError(429, "too_many_requests");

      const user = await findUser(email);
      if (!user) return {};

      const free = await takeSlot(redis, `rl:email:${email}:reset`, RESET_COOLDOWN_SECONDS);
      if (!free) throw new AuthError(429, "too_many_requests");

      const token = newResetToken();
      await db.transaction(async (tx) => {
        await tx.delete(passwordResets).where(eq(passwordResets.email, email));
        await tx.insert(passwordResets).values({
          email,
          tokenHash: hashResetToken(token),
          expiresAt: new Date(Date.now() + RESET_TTL_MS),
        });
      });
      const link = `${webOrigin}/?reset=${encodeURIComponent(token)}`;
      await mailer.sendPasswordReset(email, link);
      return exposeCode ? { devCode: token } : {};
    },

    async resetPassword(token: string, password: string): Promise<void> {
      const tokenHash = hashResetToken(token);
      const now = new Date();
      const [row] = await db
        .select()
        .from(passwordResets)
        .where(eq(passwordResets.tokenHash, tokenHash))
        .limit(1);
      if (!row || row.usedAt || row.expiresAt.getTime() < now.getTime()) {
        throw new AuthError(400, "invalid_reset_token");
      }

      const user = await findUser(row.email);
      if (!user) throw new AuthError(400, "invalid_reset_token");
      const passwordHash = await argon2.hash(password);

      await db.transaction(async (tx) => {
        await tx.update(passwordResets).set({ usedAt: now }).where(eq(passwordResets.id, row.id));
        await tx
          .update(users)
          .set({ passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? now })
          .where(eq(users.id, user.id));
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(and(eq(refreshTokens.userId, user.id), isNull(refreshTokens.revokedAt)));
      });
    },

    async setIsland(userId: string, islandId: string): Promise<void> {
      const updated = await db
        .update(users)
        .set({ islandId })
        .where(and(eq(users.id, userId), isNull(users.islandId)))
        .returning({ id: users.id });
      if (updated.length === 0) throw new AuthError(409, "island_already_chosen");
      // Остров выбран — выдаём стартовый набор: шлюп и бонус острова к ресурсам.
      // Внутри учёта один раз: повторный выбор невозможен, но защита не помешает.
      const granted = await grantStarterKit(db, userId, islandId);
      await trackEvent(db, userId, "island_chosen");
      if (granted) await trackEvent(db, userId, "first_ship");
      // Первый шаг туториала закрыт самим выбором острова.
      await tutorialSignal(db, userId, { type: "island_chosen" });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
