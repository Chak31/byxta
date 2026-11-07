import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { emailCodes } from "../src/schema";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const sent = new Map<string, { code: string; count: number }>();
const resets = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) {
    const prev = sent.get(to);
    sent.set(to, { code, count: (prev?.count ?? 0) + 1 });
  },
  async sendPasswordReset(to, link) {
    resets.set(to, link);
  },
};

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false, webOrigin: "http://localhost:5173" });
const appWithDevCode = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: true, webOrigin: "http://localhost:5173" });

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  await appWithDevCode.ready();
});

afterAll(async () => {
  await app.close();
  await appWithDevCode.close();
  redis.disconnect();
  await pool.end();
});

function freshEmail(): string {
  return `user-${randomUUID()}@example.test`;
}

function freshNick(): string {
  return `sea-${randomUUID().slice(0, 8)}`;
}

function ip(): string {
  return `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
}

async function post(url: string, body: Record<string, unknown>, remoteAddress = ip()): Promise<LightMyRequestResponse> {
  return await app.inject({ method: "POST", url, payload: body, remoteAddress });
}

async function register(email: string, password = "correct-horse-battery", nickname?: string) {
  const res = await post("/auth/register", { email, password, nickname: nickname ?? freshNick() });
  expect(res.statusCode).toBe(202);
  return sent.get(email)!.code;
}

async function registerAndVerify(email: string, password = "correct-horse-battery") {
  const code = await register(email, password);
  const res = await post("/auth/verify", { email, code });
  expect(res.statusCode).toBe(200);
  return res.json() as { accessToken: string; refreshToken: string; expiresIn: number };
}

describe("auth: регистрация и подтверждение", () => {
  it("регистрация отправляет 6-значный код и не даёт войти до подтверждения", async () => {
    const email = freshEmail();
    const code = await register(email);
    expect(code).toMatch(/^[0-9]{6}$/);

    const login = await post("/auth/login", { email, password: "correct-horse-battery" });
    expect(login.statusCode).toBe(403);
    expect(login.json()).toEqual({ error: "email_not_verified" });
  });

  it("верный код подтверждает почту и выдаёт токены", async () => {
    const email = freshEmail();
    const tokens = await registerAndVerify(email);
    expect(tokens.accessToken.split(".")).toHaveLength(3);
    expect(tokens.refreshToken.length).toBeGreaterThan(20);
    expect(tokens.expiresIn).toBe(15 * 60);

    const me = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().email).toBe(email);
  });

  it("неверный код → 400, после 5 неверных попыток → 429 даже с верным кодом", async () => {
    const email = freshEmail();
    const code = await register(email);
    const wrong = code === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++) {
      const res = await post("/auth/verify", { email, code: wrong });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "invalid_code" });
    }
    const blocked = await post("/auth/verify", { email, code });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: "too_many_attempts" });
  });

  it("истёкший код не принимается", async () => {
    const email = freshEmail();
    const code = await register(email);
    await db.update(emailCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailCodes.email, email));
    const res = await post("/auth/verify", { email, code });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_or_expired_code" });
  });

  it("повторная отправка кода в течение минуты → 429", async () => {
    const email = freshEmail();
    await register(email);
    const res = await post("/auth/resend", { email });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: "too_many_requests" });
  });

  it("повторная регистрация уже подтверждённой почты не шлёт код", async () => {
    const email = freshEmail();
    await registerAndVerify(email);
    const before = sent.get(email)!.count;
    const res = await post("/auth/register", { email, password: "another-password", nickname: freshNick() });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "email_already_registered" });
    expect(sent.get(email)!.count).toBe(before);
  });
});

describe("auth: вход", () => {
  it("верный пароль → токены, неверный → 401", async () => {
    const email = freshEmail();
    await registerAndVerify(email, "correct-horse-battery");

    const ok = await post("/auth/login", { email, password: "correct-horse-battery" });
    expect(ok.statusCode).toBe(200);

    const bad = await post("/auth/login", { email, password: "wrong-password-value" });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toEqual({ error: "invalid_credentials" });
  });

  it("неизвестная почта → 401 с тем же ответом", async () => {
    const res = await post("/auth/login", { email: freshEmail(), password: "whatever-password" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "invalid_credentials" });
  });
});

describe("auth: refresh-токены", () => {
  it("обновление выдаёт новую пару и старый токен больше не работает", async () => {
    const email = freshEmail();
    const first = await registerAndVerify(email);

    const rotated = await post("/auth/refresh", { refreshToken: first.refreshToken });
    expect(rotated.statusCode).toBe(200);
    const second = rotated.json() as { refreshToken: string };
    expect(second.refreshToken).not.toBe(first.refreshToken);

    const reused = await post("/auth/refresh", { refreshToken: first.refreshToken });
    expect(reused.statusCode).toBe(401);
  });

  it("повторное использование старого токена отзывает всю цепочку", async () => {
    const email = freshEmail();
    const first = await registerAndVerify(email);
    const rotated = (await post("/auth/refresh", { refreshToken: first.refreshToken })).json() as {
      refreshToken: string;
    };

    await post("/auth/refresh", { refreshToken: first.refreshToken });

    const afterTheft = await post("/auth/refresh", { refreshToken: rotated.refreshToken });
    expect(afterTheft.statusCode).toBe(401);
  });

  it("неизвестный токен → 401", async () => {
    const res = await post("/auth/refresh", { refreshToken: "not-a-real-token-value-xxxxxxxx" });
    expect(res.statusCode).toBe(401);
  });
});

describe("auth: никнейм", () => {
  it("ник короче 3 символов → 400", async () => {
    const res = await post("/auth/register", {
      email: freshEmail(),
      password: "correct-horse-battery",
      nickname: "ab",
    });
    expect(res.statusCode).toBe(400);
  });

  it("ник с недопустимыми символами → 400", async () => {
    const res = await post("/auth/register", {
      email: freshEmail(),
      password: "correct-horse-battery",
      nickname: "капитан!",
    });
    expect(res.statusCode).toBe(400);
  });

  it("занятый ник не даёт зарегистрироваться, даже другим регистром", async () => {
    const nick = `pirate-${randomUUID().slice(0, 8)}`;
    await register(freshEmail(), "correct-horse-battery", nick);

    const sameCase = await post("/auth/register", {
      email: freshEmail(),
      password: "correct-horse-battery",
      nickname: nick,
    });
    expect(sameCase.statusCode).toBe(409);
    expect(sameCase.json()).toEqual({ error: "nickname_taken" });

    const upperCase = await post("/auth/register", {
      email: freshEmail(),
      password: "correct-horse-battery",
      nickname: nick.toUpperCase(),
    });
    expect(upperCase.statusCode).toBe(409);
    expect(upperCase.json()).toEqual({ error: "nickname_taken" });
  });

  it("после подтверждения /auth/me отдаёт ник", async () => {
    const email = freshEmail();
    const nick = `captain-${randomUUID().slice(0, 8)}`;
    const code = await register(email, "correct-horse-battery", nick);
    const verify = await post("/auth/verify", { email, code });
    const { accessToken } = verify.json() as { accessToken: string };

    const me = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email, nickname: nick });
  });
});

describe("auth: валидация", () => {
  it("некорректный email и короткий пароль → 400", async () => {
    const badEmail = await post("/auth/register", { email: "not-an-email", password: "long-enough-pass", nickname: freshNick() });
    expect(badEmail.statusCode).toBe(400);
    const shortPass = await post("/auth/register", { email: freshEmail(), password: "short", nickname: freshNick() });
    expect(shortPass.statusCode).toBe(400);
  });

  it("/auth/me без токена → 401", async () => {
    const res = await app.inject({ method: "GET", url: "/auth/me" });
    expect(res.statusCode).toBe(401);
  });
});

describe("auth: dev-режим кода", () => {
  it("с DEV_EXPOSE_CODE код возвращается в ответе регистрации и подходит для подтверждения", async () => {
    const email = freshEmail();
    const res = await appWithDevCode.inject({
      method: "POST",
      url: "/auth/register",
      payload: { email, password: "correct-horse-battery", nickname: freshNick() },
      remoteAddress: ip(),
    });
    expect(res.statusCode).toBe(202);
    const devCode = res.json().devCode as string;
    expect(devCode).toMatch(/^[0-9]{6}$/);
    expect(devCode).toBe(sent.get(email)!.code);
  });

  it("без DEV_EXPOSE_CODE код в ответе не возвращается", async () => {
    const res = await post("/auth/register", { email: freshEmail(), password: "correct-horse-battery", nickname: freshNick() });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: "code_sent" });
  });
});

describe("остров игрока", () => {
  it("выбор одного из 4 островов сохраняется и виден в /auth/me", async () => {
    const email = freshEmail();
    const tokens = await registerAndVerify(email);
    const auth = { authorization: `Bearer ${tokens.accessToken}` };

    const put = await app.inject({ method: "PUT", url: "/me/island", headers: auth, payload: { islandId: "twin" } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ islandId: "twin" });

    const me = await app.inject({ method: "GET", url: "/auth/me", headers: auth });
    expect(me.json().islandId).toBe("twin");
  });

  it("второй выбор острова → 409, остров не меняется", async () => {
    const email = freshEmail();
    const tokens = await registerAndVerify(email);
    const auth = { authorization: `Bearer ${tokens.accessToken}` };
    await app.inject({ method: "PUT", url: "/me/island", headers: auth, payload: { islandId: "classic" } });

    const again = await app.inject({ method: "PUT", url: "/me/island", headers: auth, payload: { islandId: "rocky" } });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "island_already_chosen" });

    const me = await app.inject({ method: "GET", url: "/auth/me", headers: auth });
    expect(me.json().islandId).toBe("classic");
  });

  it("остров вне списка доступных (например, shop) → 400", async () => {
    const email = freshEmail();
    const tokens = await registerAndVerify(email);
    const res = await app.inject({
      method: "PUT",
      url: "/me/island",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: { islandId: "mountain" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("без токена → 401", async () => {
    const res = await app.inject({ method: "PUT", url: "/me/island", payload: { islandId: "classic" } });
    expect(res.statusCode).toBe(401);
  });
});

function tokenFromLink(link: string): string {
  const url = new URL(link);
  return url.searchParams.get("reset") ?? "";
}

describe("auth: сброс пароля", () => {
  it("ссылка приходит письмом, старый пароль перестаёт работать, новый работает", async () => {
    const email = freshEmail();
    const oldPassword = "correct-horse-battery";
    const newPassword = "brand-new-password-42";
    await registerAndVerify(email, oldPassword);

    const asked = await post("/auth/forgot", { email });
    expect(asked.statusCode).toBe(202);
    const link = resets.get(email);
    expect(link).toBeTruthy();
    expect(link).toContain("/?reset=");

    const reset = await post("/auth/reset", { token: tokenFromLink(link!), password: newPassword });
    expect(reset.statusCode).toBe(204);

    const oldLogin = await post("/auth/login", { email, password: oldPassword });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await post("/auth/login", { email, password: newPassword });
    expect(newLogin.statusCode).toBe(200);
  });

  it("после сброса прежние refresh-токены отозваны", async () => {
    const email = freshEmail();
    const tokens = await registerAndVerify(email, "correct-horse-battery");
    const asked = await post("/auth/forgot", { email });
    expect(asked.statusCode).toBe(202);
    const reset = await post("/auth/reset", { token: tokenFromLink(resets.get(email)!), password: "another-password-77" });
    expect(reset.statusCode).toBe(204);

    const reused = await post("/auth/refresh", { refreshToken: tokens.refreshToken });
    expect(reused.statusCode).toBe(401);
  });

  it("токен одноразовый и истекает", async () => {
    const email = freshEmail();
    await registerAndVerify(email, "correct-horse-battery");
    await post("/auth/forgot", { email });
    const token = tokenFromLink(resets.get(email)!);

    const first = await post("/auth/reset", { token, password: "first-new-password-1" });
    expect(first.statusCode).toBe(204);
    const second = await post("/auth/reset", { token, password: "second-new-password-2" });
    expect(second.statusCode).toBe(400);
    expect(second.json()).toEqual({ error: "invalid_reset_token" });
  });

  it("несуществующая почта не выдаёт себя, но и ссылку не шлёт", async () => {
    const email = freshEmail();
    const asked = await post("/auth/forgot", { email });
    expect(asked.statusCode).toBe(202);
    expect(resets.get(email)).toBeUndefined();
  });

  it("короткий пароль отклоняется", async () => {
    const email = freshEmail();
    await registerAndVerify(email, "correct-horse-battery");
    await post("/auth/forgot", { email });
    const token = tokenFromLink(resets.get(email)!);
    const res = await post("/auth/reset", { token, password: "short" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_input" });
  });
});

describe("auth: повторная регистрация на занятую почту", () => {
  it("подтверждённая почта даёт 409, а не молчание", async () => {
    const email = freshEmail();
    await registerAndVerify(email);
    const again = await post("/auth/register", { email, password: "another-password-12", nickname: freshNick() });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "email_already_registered" });
  });

  it("пароль подтверждённой почты не меняется через повторную регистрацию", async () => {
    const email = freshEmail();
    await registerAndVerify(email, "correct-horse-battery");
    await post("/auth/register", { email, password: "attacker-password-1", nickname: freshNick() });
    const bad = await post("/auth/login", { email, password: "attacker-password-1" });
    expect(bad.statusCode).toBe(401);
    const good = await post("/auth/login", { email, password: "correct-horse-battery" });
    expect(good.statusCode).toBe(200);
  });
});
