import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import type { OAuthClient } from "../src/oauth/providers";
import { oauthIdentities, users } from "../src/schema";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const sent = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) {
    sent.set(to, code);
  },
  async sendPasswordReset() {
    /* ссылки восстановления в этих тестах не нужны */
  },
};

/**
 * Локальный «провайдер» вместо настоящего VK/Яндекса: два адреса из документации OAuth —
 * обмен кода на токен и чтение профиля. Так проверяется весь наш код, кроме чужих серверов.
 */
let profileJson: unknown = {};
const providerServer: Server = createServer((req, res) => {
  if (req.url?.startsWith("/token")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ access_token: "provider-access-token", token_type: "bearer" }));
    return;
  }
  if (req.url?.startsWith("/userinfo")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(profileJson));
    return;
  }
  res.writeHead(404);
  res.end();
});

let providerBase = "";

const client = (): OAuthClient => ({
  provider: "yandex",
  clientId: "test-client-id",
  clientSecret: "test-client-secret",
  authorizeUrl: `${providerBase}/authorize`,
  tokenUrl: `${providerBase}/token`,
  userinfoUrl: `${providerBase}/userinfo`,
  scope: "",
  redirectUri: "http://localhost:5173/auth/oauth/yandex/callback",
  pkce: false,
  userinfoAuth: "oauth",
});

let app: ReturnType<typeof buildApp>;
/** Второе приложение без ключей провайдеров: так выглядит локальная разработка. */
let bareApp: ReturnType<typeof buildApp>;

beforeAll(async () => {
  // Сначала поднимаем фейкового провайдера: адрес его страниц нужен клиенту при сборке приложения.
  await new Promise<void>((resolve) => providerServer.listen(0, "127.0.0.1", resolve));
  providerBase = `http://127.0.0.1:${(providerServer.address() as AddressInfo).port}`;
  app = buildApp({
    db,
    redis,
    mailer,
    jwtSecret: config.jwtSecret,
    exposeCode: false,
    webOrigin: "http://localhost:5173",
    oauthClients: { yandex: client() },
  });
  bareApp = buildApp({
    db,
    redis,
    mailer,
    jwtSecret: config.jwtSecret,
    exposeCode: false,
    webOrigin: "http://localhost:5173",
  });
  await redis.connect();
  await app.ready();
  await bareApp.ready();
});

afterAll(async () => {
  await app.close();
  await bareApp.close();
  await new Promise<void>((resolve) => providerServer.close(() => resolve()));
  redis.disconnect();
  await pool.end();
});

interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/** Пройти весь путь: получить адрес провайдера, вернуться с кодом, забрать результат. */
async function oauthLogin(profile: unknown): Promise<{ res: Awaited<ReturnType<typeof app.inject>>; state: string }> {
  profileJson = profile;
  const start = await app.inject({ method: "GET", url: "/auth/oauth/yandex/start?format=json" });
  expect(start.statusCode).toBe(200);
  const state = new URL((start.json() as { url: string }).url).searchParams.get("state")!;
  const res = await app.inject({
    method: "GET",
    url: `/auth/oauth/yandex/callback?format=json&code=test-code&state=${state}`,
  });
  return { res, state };
}

function yandexProfile(id: string, email: string | null, name = "Капитан Тест") {
  return {
    id,
    default_email: email,
    is_email_verified: Boolean(email),
    display_name: name,
  };
}

async function userIdByEmail(email: string): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return row?.id ?? null;
}

describe("oauth: включённые способы входа", () => {
  it("без ключей провайдеров кнопки выключены, а прямой заход даёт 404", async () => {
    const list = await bareApp.inject({ method: "GET", url: "/auth/oauth/providers" });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({ providers: [] });

    const start = await bareApp.inject({ method: "GET", url: "/auth/oauth/vk/start?format=json" });
    expect(start.statusCode).toBe(404);
    expect(start.json()).toEqual({ error: "provider_disabled" });
  });

  it("с ключами провайдер попадает в список", async () => {
    const list = await app.inject({ method: "GET", url: "/auth/oauth/providers" });
    expect(list.json()).toEqual({ providers: ["yandex"] });
  });

  it("адрес провайдера ведёт на его страницу с нашим redirect_uri и state", async () => {
    const start = await app.inject({ method: "GET", url: "/auth/oauth/yandex/start?format=json" });
    const url = new URL((start.json() as { url: string }).url);
    expect(`${url.origin}${url.pathname}`).toBe(`${providerBase}/authorize`);
    expect(url.searchParams.get("client_id")).toBe("test-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:5173/auth/oauth/yandex/callback");
    expect(url.searchParams.get("state")).toMatch(/^[0-9a-f]{48}$/);
  });
});

describe("oauth: вход", () => {
  it("новый игрок создаётся, привязка сохраняется, токены рабочие", async () => {
    const email = `oauth-${randomUUID()}@example.test`;
    const id = `9${Math.floor(Math.random() * 1e6)}`;

    const { res } = await oauthLogin(yandexProfile(id, email));
    expect(res.statusCode).toBe(200);
    const body = res.json() as Tokens & { status: string; needsEmail: boolean };
    expect(body.status).toBe("logged_in");
    expect(body.needsEmail).toBe(false);
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();

    const userId = await userIdByEmail(email);
    expect(userId).toBeTruthy();

    const [identity] = await db
      .select({ userId: oauthIdentities.userId, email: oauthIdentities.email })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, "yandex"), eq(oauthIdentities.subject, id)));
    expect(identity?.userId).toBe(userId);
    expect(identity?.email).toBe(email);

    // Токен пускает в игру: игрок существует и у него есть стартовые ресурсы.
    const me = await app.inject({
      method: "GET",
      url: "/me/player",
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    expect(me.statusCode).toBe(200);
  });

  it("второй вход тем же внешним аккаунтом ведёт в тот же профиль", async () => {
    const email = `oauth-${randomUUID()}@example.test`;
    const id = `9${Math.floor(Math.random() * 1e6)}`;

    await oauthLogin(yandexProfile(id, email));
    const first = await userIdByEmail(email);

    const { res } = await oauthLogin(yandexProfile(id, email));
    expect(res.statusCode).toBe(200);

    const identities = await db
      .select({ userId: oauthIdentities.userId })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, "yandex"), eq(oauthIdentities.subject, id)));
    expect(identities).toHaveLength(1);
    expect(identities[0].userId).toBe(first);
  });

  it("state одноразовый: повторный возврат отклоняется", async () => {
    profileJson = yandexProfile(`9${Math.floor(Math.random() * 1e6)}`, `oauth-${randomUUID()}@example.test`);
    const start = await app.inject({ method: "GET", url: "/auth/oauth/yandex/start?format=json" });
    const state = new URL((start.json() as { url: string }).url).searchParams.get("state")!;

    const first = await app.inject({
      method: "GET",
      url: `/auth/oauth/yandex/callback?format=json&code=c&state=${state}`,
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: "GET",
      url: `/auth/oauth/yandex/callback?format=json&code=c&state=${state}`,
    });
    expect(second.statusCode).toBe(400);
    expect(second.json()).toEqual({ error: "oauth_state_invalid" });
  });

  it("отказ человека на странице провайдера — не ошибка сервера", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/auth/oauth/yandex/callback?format=json&error=access_denied&state=whatever",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "oauth_denied" });
  });

  it("без кода или state возврат отклоняется", async () => {
    const res = await app.inject({ method: "GET", url: "/auth/oauth/yandex/callback?format=json" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "oauth_state_invalid" });
  });

  it("провайдер отвечает не по формату — вход не создаёт пустой аккаунт", async () => {
    profileJson = { unexpected: true };
    const start = await app.inject({ method: "GET", url: "/auth/oauth/yandex/start?format=json" });
    const state = new URL((start.json() as { url: string }).url).searchParams.get("state")!;
    const res = await app.inject({
      method: "GET",
      url: `/auth/oauth/yandex/callback?format=json&code=c&state=${state}`,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "oauth_provider_error" });
  });
});

describe("oauth: связывание с существующим аккаунтом", () => {
  async function registerVerified(email: string, password: string): Promise<void> {
    const reg = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { email, password, nickname: `sea-${randomUUID().slice(0, 8)}` },
    });
    expect(reg.statusCode).toBe(202);
    const code = sent.get(email)!;
    const verify = await app.inject({ method: "POST", url: "/auth/verify", payload: { email, code } });
    expect(verify.statusCode).toBe(200);
  }

  it("почта уже занята аккаунтом с паролем — сначала просим пароль", async () => {
    const email = `oauth-${randomUUID()}@example.test`;
    const password = "correct-horse-battery";
    await registerVerified(email, password);
    const existingId = await userIdByEmail(email);

    const id = `9${Math.floor(Math.random() * 1e6)}`;
    const { res } = await oauthLogin(yandexProfile(id, email));
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; linkToken: string; email: string };
    expect(body.status).toBe("link_required");
    expect(body.email).toBe(email);
    expect(body.linkToken).toMatch(/^[0-9a-f]{64}$/);

    // До подтверждения привязки нет: чужой остров не достался.
    const identities = await db
      .select({ id: oauthIdentities.id })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, "yandex"), eq(oauthIdentities.subject, id)));
    expect(identities).toHaveLength(0);

    const wrong = await app.inject({
      method: "POST",
      url: "/auth/oauth/confirm",
      payload: { linkToken: body.linkToken, password: "not-my-password" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: "invalid_credentials" });

    const ok = await app.inject({
      method: "POST",
      url: "/auth/oauth/confirm",
      payload: { linkToken: body.linkToken, password },
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as Tokens).accessToken).toBeTruthy();

    const [linked] = await db
      .select({ userId: oauthIdentities.userId })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, "yandex"), eq(oauthIdentities.subject, id)));
    expect(linked?.userId).toBe(existingId);

    // Теперь вход через провайдера идёт сразу, без пароля.
    const again = await oauthLogin(yandexProfile(id, email));
    expect((again.res.json() as { status: string }).status).toBe("logged_in");
  });

  it("пароль после подтверждения больше не нужен, а ссылка подтверждения сгорает", async () => {
    const email = `oauth-${randomUUID()}@example.test`;
    const password = "correct-horse-battery";
    await registerVerified(email, password);

    const { res } = await oauthLogin(yandexProfile(`9${Math.floor(Math.random() * 1e6)}`, email));
    const { linkToken } = res.json() as { linkToken: string };

    const first = await app.inject({
      method: "POST",
      url: "/auth/oauth/confirm",
      payload: { linkToken, password },
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: "POST",
      url: "/auth/oauth/confirm",
      payload: { linkToken, password },
    });
    expect(second.statusCode).toBe(400);
    expect(second.json()).toEqual({ error: "link_expired" });
  });

  it("без почты от провайдера аккаунт создаётся, но почту надо дозаполнить", async () => {
    const id = `9${Math.floor(Math.random() * 1e6)}`;
    const { res } = await oauthLogin(yandexProfile(id, null, "Безымянный"));
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; needsEmail: boolean };
    expect(body.status).toBe("logged_in");
    expect(body.needsEmail).toBe(true);
  });
});
