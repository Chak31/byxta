/**
 * Вход через внешних провайдеров: VK ID, Яндекс ID, Google (этап 1.2).
 *
 * Порядок один и тот же для всех:
 *  1. `start` — кладём в Redis состояние (и PKCE-проверку) и уходим на страницу провайдера.
 *  2. провайдер возвращает код;
 *  3. `callback` — меняем код на токен, читаем профиль, находим или создаём игрока;
 *  4. клиент получает пару токенов тем же способом, что и после обычного входа.
 *
 * Основное решение — как связать внешний аккаунт с нашим:
 *  - привязка уже есть → входим в тот же аккаунт (по паре provider+subject);
 *  - привязки нет, но почта провайдера совпала с существующим игроком → НЕ входим автоматически,
 *    а просим подтвердить пароль от этого аккаунта. Иначе любой, кто завёл аккаунт с чужой почтой
 *    у провайдера, забрал бы чужой остров;
 *  - иначе создаём нового игрока.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import argon2 from "argon2";
import type { Redis } from "ioredis";
import type { Db } from "../db";
import type { OAuthProfile, OAuthProvider } from "@buhta/shared/oauth";
import { createPlayerState, issueTokenPair, AuthError, type TokenPair } from "../auth/service";
import { oauthIdentities, users } from "../schema";
import { trackEvent } from "../analytics";
import { parseProfile, type OAuthClient } from "./providers";

/** Сколько ждём возврата от провайдера. Дольше — состояние протухло, начинаем заново. */
const STATE_TTL_SECONDS = 10 * 60;
/** Сколько живёт ожидание подтверждения пароля при связывании. */
const LINK_TTL_SECONDS = 15 * 60;
/** Попытки ввода пароля при связывании: тот же лимит, что у кода подтверждения почты. */
const LINK_MAX_ATTEMPTS = 5;
/** Провайдеры отвечают медленно. Дольше восьми секунд — считаем, что вход не удался. */
const FETCH_TIMEOUT_MS = 8000;

export interface OAuthDeps {
  db: Db;
  redis: Redis;
  jwtSecret: string;
  clients: Partial<Record<OAuthProvider, OAuthClient>>;
}

export type OAuthOutcome =
  | { status: "logged_in"; tokens: TokenPair; needsEmail: boolean }
  | { status: "link_required"; linkToken: string; email: string };

interface PendingState {
  provider: OAuthProvider;
  verifier: string;
}

interface PendingLink {
  provider: OAuthProvider;
  subject: string;
  userId: string;
  email: string;
}

export interface OAuthService {
  /** Адрес страницы провайдера, куда отправляем браузер. */
  start(provider: OAuthProvider): Promise<string>;
  /** Обработать возврат: обменять код, найти или создать игрока. */
  callback(provider: OAuthProvider, query: { code?: string; state?: string }): Promise<OAuthOutcome>;
  /** Подтвердить связывание паролем существующего аккаунта. */
  confirmLink(linkToken: string, password: string): Promise<TokenPair>;
  /** Какие провайдеры включены — для клиента. */
  enabled(): OAuthProvider[];
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

/**
 * Ник из подсказки провайдера. Провайдеры отдают имена с пробелами, точками и эмодзи,
 * а наш ник — 3–16 символов из букв, цифр, дефиса и подчёркивания.
 * Если подсказка не годится, добавляем цифры: так ник почти всегда проходит с первой попытки.
 */
export function nicknameCandidate(hint: string | null, attempt: number): string {
  const clean = (hint ?? "").replace(/[^0-9A-Za-zА-Яа-яЁё_-]/g, "").slice(0, 16);
  if (attempt === 0 && clean.length >= 3) return clean;
  const base = clean.length >= 3 ? clean.slice(0, 11) : "captain";
  return `${base}${Math.floor(1000 + Math.random() * 9000)}`.slice(0, 16);
}

export function createOAuthService({ db, redis, jwtSecret, clients }: OAuthDeps): OAuthService {
  function clientOf(provider: OAuthProvider): OAuthClient {
    const client = clients[provider];
    // Провайдер без ключей выключен: не 500, а честный «нет такого способа входа».
    if (!client) throw new AuthError(404, "provider_disabled");
    return client;
  }

  async function start(provider: OAuthProvider): Promise<string> {
    const client = clientOf(provider);
    const state = randomBytes(24).toString("hex");
    const verifier = client.pkce ? randomBytes(32).toString("base64url") : "";
    const pending: PendingState = { provider, verifier };
    await redis.set(`oauth:state:${state}`, JSON.stringify(pending), "EX", STATE_TTL_SECONDS);

    const url = new URL(client.authorizeUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", client.clientId);
    url.searchParams.set("redirect_uri", client.redirectUri);
    url.searchParams.set("state", state);
    if (client.scope) url.searchParams.set("scope", client.scope);
    if (client.pkce) {
      url.searchParams.set("code_challenge", sha256Base64Url(verifier));
      url.searchParams.set("code_challenge_method", "S256");
    }
    return url.toString();
  }

  async function callJson(url: string, init: RequestInit): Promise<unknown> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) {
      throw new AuthError(400, "oauth_provider_error");
    }
    try {
      return await response.json();
    } catch {
      throw new AuthError(400, "oauth_provider_error");
    }
  }

  /** Обмен кода на профиль. Токен провайдера нам дальше не нужен: своя сессия уже есть. */
  async function exchange(client: OAuthClient, code: string, verifier: string): Promise<OAuthProfile> {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: client.redirectUri,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    });
    if (client.pkce) body.set("code_verifier", verifier);

    const tokenJson = (await callJson(client.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
    })) as { access_token?: unknown };

    const accessToken = typeof tokenJson.access_token === "string" ? tokenJson.access_token : "";
    if (!accessToken) throw new AuthError(400, "oauth_provider_error");

    const headers: Record<string, string> = { accept: "application/json" };
    let userinfoUrl = client.userinfoUrl;
    if (client.userinfoAuth === "bearer") {
      headers.authorization = `Bearer ${accessToken}`;
    } else if (client.userinfoAuth === "oauth") {
      headers.authorization = `OAuth ${accessToken}`;
    } else {
      const url = new URL(userinfoUrl);
      url.searchParams.set("access_token", accessToken);
      url.searchParams.set("client_id", client.clientId);
      userinfoUrl = url.toString();
    }

    const profileJson = await callJson(userinfoUrl, { headers });
    try {
      return parseProfile(client.provider, profileJson);
    } catch {
      throw new AuthError(400, "oauth_provider_error");
    }
  }

  /**
   * Свободный ли ник. Регистр не важен — так же, как при обычной регистрации,
   * иначе «Капитан» и «капитан» оказались бы разными людьми с одинаковым именем.
   */
  async function pickNickname(hint: string | null): Promise<string> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = nicknameCandidate(hint, attempt);
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.nickname}) = lower(${candidate})`)
        .limit(1);
      if (!taken) return candidate;
    }
    return `p${randomBytes(4).toString("hex")}`;
  }

  /**
   * Почта-заглушка для аккаунтов, которым провайдер не отдал адрес.
   * Колонка email обязательна и уникальна, а менять схему ради редкого случая не хочется.
   * Домен .local не может получить письмо — восстановление пароля для такого аккаунта закрыто,
   * и клиент честно просит указать почту.
   */
  function stubEmail(profile: OAuthProfile): string {
    const subject = profile.subject.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (subject) return `${profile.provider}-${subject}@players.buhta.local`;
    return `${profile.provider}-${randomUUID()}@players.buhta.local`;
  }

  async function createPlayer(profile: OAuthProfile): Promise<string> {
    const email = profile.email ?? stubEmail(profile);
    const nickname = await pickNickname(profile.nickname);

    const userId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          email,
          nickname,
          // Пароля нет: вход только через провайдера, пока игрок не задаст пароль восстановлением.
          passwordHash: null,
          emailVerifiedAt: profile.emailVerified ? new Date() : null,
        })
        .returning({ id: users.id });
      if (!created) throw new AuthError(400, "oauth_provider_error");
      await tx
        .insert(oauthIdentities)
        .values({ provider: profile.provider, subject: profile.subject, userId: created.id, email: profile.email })
        .onConflictDoNothing();
      return created.id;
    });

    await createPlayerState(db, userId);
    await trackEvent(db, userId, "registered");
    return userId;
  }

  /** Найти владельца внешнего аккаунта или решить, что делать дальше. */
  async function resolve(profile: OAuthProfile): Promise<OAuthOutcome> {
    const [identity] = await db
      .select({ userId: oauthIdentities.userId })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, profile.provider), eq(oauthIdentities.subject, profile.subject)))
      .limit(1);

    if (identity) {
      return { status: "logged_in", tokens: await issueTokenPair(db, identity.userId, jwtSecret), needsEmail: false };
    }

    if (profile.email) {
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, profile.email))
        .limit(1);

      if (existing) {
        // Требуем подтверждение паролем только если пароль вообще есть. Аккаунт без пароля
        // (созданный через другого провайдера с той же почтой) доверия по почте не заслуживает —
        // тоже просим пароль, а если его нет, игрок войдёт своим провайдером.
        const linkToken = randomBytes(32).toString("hex");
        const pending: PendingLink = {
          provider: profile.provider,
          subject: profile.subject,
          userId: existing.id,
          email: profile.email,
        };
        await redis.set(`oauth:link:${linkToken}`, JSON.stringify(pending), "EX", LINK_TTL_SECONDS);
        return { status: "link_required", linkToken, email: profile.email };
      }
    }

    const userId = await createPlayer(profile);
    return {
      status: "logged_in",
      tokens: await issueTokenPair(db, userId, jwtSecret),
      needsEmail: !profile.email,
    };
  }

  async function callback(
    provider: OAuthProvider,
    query: { code?: string; state?: string },
  ): Promise<OAuthOutcome> {
    const client = clientOf(provider);
    if (!query.code || !query.state) throw new AuthError(400, "oauth_state_invalid");

    // Состояние одноразовое: забираем и сразу удаляем, чтобы ссылку нельзя было переиграть.
    const key = `oauth:state:${query.state}`;
    const raw = await redis.get(key);
    if (!raw) throw new AuthError(400, "oauth_state_invalid");
    await redis.del(key);

    let pending: PendingState;
    try {
      pending = JSON.parse(raw) as PendingState;
    } catch {
      throw new AuthError(400, "oauth_state_invalid");
    }
    if (pending.provider !== provider) throw new AuthError(400, "oauth_state_invalid");

    const profile = await exchange(client, query.code, pending.verifier);
    return resolve(profile);
  }

  async function confirmLink(linkToken: string, password: string): Promise<TokenPair> {
    const key = `oauth:link:${linkToken}`;
    const raw = await redis.get(key);
    if (!raw) throw new AuthError(400, "link_expired");

    const attemptsKey = `${key}:attempts`;
    const attempts = await redis.incr(attemptsKey);
    if (attempts === 1) await redis.expire(attemptsKey, LINK_TTL_SECONDS);
    if (attempts > LINK_MAX_ATTEMPTS) {
      await redis.del(key, attemptsKey);
      throw new AuthError(429, "too_many_attempts");
    }

    let pending: PendingLink;
    try {
      pending = JSON.parse(raw) as PendingLink;
    } catch {
      throw new AuthError(400, "link_expired");
    }

    const [user] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, pending.userId))
      .limit(1);
    if (!user?.passwordHash) throw new AuthError(400, "link_expired");
    if (!(await argon2.verify(user.passwordHash, password))) {
      // Неверный пароль — не повод сжигать ожидание: лимит попыток уже посчитан выше.
      throw new AuthError(401, "invalid_credentials");
    }

    await db
      .insert(oauthIdentities)
      .values({
        provider: pending.provider,
        subject: pending.subject,
        userId: user.id,
        email: pending.email,
      })
      .onConflictDoNothing();
    await redis.del(key, attemptsKey);
    return issueTokenPair(db, user.id, jwtSecret);
  }

  return {
    start,
    callback,
    confirmLink,
    enabled: () => Object.keys(clients) as OAuthProvider[],
  };
}
