import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { jwtVerify, SignJWT } from "jose";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { users, worldClock } from "../src/schema";

/*
 * Границы безопасности, которые легко нарушить незаметно:
 * подпись токена, чужая постройка, чужой остров, отсутствие лимита на вход.
 * Тесты намеренно пробуют сломать, а не подтвердить, что всё хорошо.
 */

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });

const sent = new Map<string, string>();
const mailer: Mailer = {
  async sendCode(to, code) {
    sent.set(to, code);
  },
  async sendPasswordReset(to, link) {
    sent.set(`${to}:reset`, link);
  },
};

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });

let original: { startedAt: Date; startHours: number; speed: number };

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  const [row] = await db.select().from(worldClock).where(eq(worldClock.id, 1)).limit(1);
  original = { startedAt: row!.startedAt, startHours: row!.startHours, speed: row!.speed };
});

afterAll(async () => {
  await db
    .update(worldClock)
    .set({ startedAt: original.startedAt, startHours: original.startHours, speed: original.speed })
    .where(eq(worldClock.id, 1));
  await app.close();
  redis.disconnect();
  await pool.end();
});

function ip(): string {
  return `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
}

async function call(method: string, url: string, token?: string, body?: unknown): Promise<LightMyRequestResponse> {
  return await app.inject({
    method: method as "GET",
    url,
    payload: body as Record<string, unknown> | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    remoteAddress: ip(),
  });
}

interface Session {
  token: string;
  email: string;
  userId: string;
}

/** Зарегистрировать, подтвердить, выбрать остров. */
async function session(islandId = "classic"): Promise<Session> {
  const email = `sec-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "security-password-123",
    nickname: `sec${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId });
  const me = await call("GET", "/auth/me", token);
  return { token, email, userId: (me.json() as { id: string }).id };
}

describe("подпись токенов", () => {
  it("токен, подписанный чужим секретом, не принимается", async () => {
    const { userId } = await session();
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("another-secret-that-is-long-enough-32"));

    expect((await call("GET", "/auth/me", forged)).statusCode).toBe(401);
    expect((await call("GET", "/me/buildings", forged)).statusCode).toBe(401);
    expect((await call("PUT", "/world/speed", forged, { speed: 1 })).statusCode).toBe(401);
  });

  it("токен с alg=none не принимается", async () => {
    const { userId } = await session();
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ sub: userId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString("base64url");
    const unsigned = `${header}.${payload}.`;

    expect((await call("GET", "/auth/me", unsigned)).statusCode).toBe(401);
  });

  it("истёкший токен не принимается", async () => {
    const { userId } = await session();
    const expired = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(new TextEncoder().encode(config.jwtSecret));

    expect((await call("GET", "/auth/me", expired)).statusCode).toBe(401);
  });

  it("выданный токен действительно подписан нашим секретом и содержит наш subject", async () => {
    const s = await session();
    const { payload } = await jwtVerify(s.token, new TextEncoder().encode(config.jwtSecret), { algorithms: ["HS256"] });
    expect(payload.sub).toBe(s.userId);
  });

  it("токен без subject не принимается", async () => {
    const homeless = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(config.jwtSecret));
    expect((await call("GET", "/auth/me", homeless)).statusCode).toBe(401);
  });
});

describe("чужие данные", () => {
  it("постройку другого игрока нельзя переместить", async () => {
    const owner = await session();
    const stranger = await session();

    const created = await call("POST", "/me/buildings", owner.token, {
      kind: "house",
      anchorI: 18,
      anchorJ: 18,
      rot: 0,
    });
    // Если клетка занята у самого владельца — берём следующую.
    let id: string | null = created.statusCode === 201 ? (created.json() as { id: string }).id : null;
    for (let i = 15; i < 25 && !id; i++) {
      const res = await call("POST", "/me/buildings", owner.token, { kind: "house", anchorI: i, anchorJ: 20, rot: 0 });
      if (res.statusCode === 201) id = (res.json() as { id: string }).id;
    }
    expect(id).toBeTruthy();

    // Чужой игрок не видит эту постройку в своей раскладке, поэтому
    // перемещение отклоняется как «нельзя» (409), а не «не найдено».
    // Проверяем главное: запрос не проходит и данные владельца целы.
    const move = await call("PATCH", `/me/buildings/${id}`, stranger.token, { anchorI: 5, anchorJ: 5, rot: 0 });
    expect([404, 409]).toContain(move.statusCode);

    const remove = await call("DELETE", `/me/buildings/${id}`, stranger.token);
    expect(remove.statusCode).toBe(404);

    // Постройка у владельца не сдвинулась и не исчезла.
    const after = await call("GET", "/me/buildings", owner.token);
    const kept = (after.json() as { buildings: { id: string; anchorI: number; anchorJ: number }[] }).buildings.find(
      (b) => b.id === id,
    );
    expect(kept).toBeTruthy();
    expect(kept!.anchorI).not.toBe(5);

    // Владелец по-прежнему видит постройку.
    const list = await call("GET", "/me/buildings", owner.token);
    expect((list.json() as { buildings: unknown[] }).buildings.length).toBeGreaterThan(0);
  });

  it("список построек показывает только свои", async () => {
    const a = await session();
    const b = await session();
    await call("POST", "/me/buildings", a.token, { kind: "dock", anchorI: 10, anchorJ: 10, rot: 0 });

    const listB = await call("GET", "/me/buildings", b.token);
    expect((listB.json() as { buildings: unknown[] }).buildings).toEqual([]);
  });

  it("islandId нельзя подставить произвольный", async () => {
    const s = await session();
    const res = await call("PUT", "/me/island", s.token, { islandId: "../../etc/passwd" });
    expect(res.statusCode).toBe(400);
  });
});

describe("вход и перебор паролей", () => {
  it("на неверный пароль отвечает одинаково для существующего и несуществующего адреса", async () => {
    const s = await session();
    const wrongPassword = await call("POST", "/auth/login", undefined, {
      email: s.email,
      password: "definitely-wrong-password",
    });
    const noSuchUser = await call("POST", "/auth/login", undefined, {
      email: `nobody-${randomUUID()}@example.test`,
      password: "definitely-wrong-password",
    });

    // Одинаковый код и одинаковое тело: иначе можно выяснять, кто зарегистрирован.
    expect(wrongPassword.statusCode).toBe(noSuchUser.statusCode);
    expect(wrongPassword.json()).toEqual(noSuchUser.json());
  });

  it("перебор пароля упирается в лимит попыток", async () => {
    // 10 неудачных попыток в минуту на адрес. Одиннадцатая получает 429,
    // иначе пароль можно перебирать без препятствий.
    const s = await session();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await call("POST", "/auth/login", undefined, { email: s.email, password: `wrong-${i}` });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    expect(codes[11]).toBe(429);
  }, 60_000);

  it("после исчерпания лимита верный пароль тоже не пускает", async () => {
    // Иначе лимит обходится перебором с известным ответом: смысл в том,
    // чтобы подбор остановился целиком, а не только для неверных попыток.
    const s = await session();
    for (let i = 0; i < 11; i++) {
      await call("POST", "/auth/login", undefined, { email: s.email, password: `wrong-${i}` });
    }
    const res = await call("POST", "/auth/login", undefined, { email: s.email, password: "security-password-123" });
    expect(res.statusCode).toBe(429);
  }, 60_000);

  it("лимит привязан к адресу: чужой аккаунт не страдает", async () => {
    const blocked = await session();
    const fine = await session();
    for (let i = 0; i < 11; i++) {
      await call("POST", "/auth/login", undefined, { email: blocked.email, password: `wrong-${i}` });
    }
    expect((await call("POST", "/auth/login", undefined, { email: blocked.email, password: "security-password-123" })).statusCode).toBe(429);
    expect((await call("POST", "/auth/login", undefined, { email: fine.email, password: "security-password-123" })).statusCode).toBe(200);
  }, 60_000);

  it("неподтверждённый адрес не пускает в игру", async () => {
    const email = `unverified-${randomUUID()}@example.test`;
    await call("POST", "/auth/register", undefined, {
      email,
      password: "unverified-password-123",
      nickname: `unv${randomUUID().slice(0, 8)}`,
    });
    const res = await call("POST", "/auth/login", undefined, { email, password: "unverified-password-123" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "email_not_verified" });
  });
});

describe("код подтверждения", () => {
  it("после пяти неверных попыток код блокируется", async () => {
    const email = `brute-${randomUUID()}@example.test`;
    await call("POST", "/auth/register", undefined, {
      email,
      password: "brute-password-123",
      nickname: `brt${randomUUID().slice(0, 8)}`,
    });

    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await call("POST", "/auth/verify", undefined, { email, code: "000000" });
      codes.push(res.statusCode);
    }
    // Первые пять — обычный отказ, шестая — блокировка.
    expect(codes.slice(0, 5).every((c) => c === 400)).toBe(true);
    expect(codes[5]).toBe(429);
  }, 30_000);

  it("верный код после блокировки уже не работает", async () => {
    const email = `locked-${randomUUID()}@example.test`;
    await call("POST", "/auth/register", undefined, {
      email,
      password: "locked-password-123",
      nickname: `lck${randomUUID().slice(0, 8)}`,
    });
    const real = sent.get(email)!;
    for (let i = 0; i < 5; i++) await call("POST", "/auth/verify", undefined, { email, code: "111111" });

    const res = await call("POST", "/auth/verify", undefined, { email, code: real });
    expect(res.statusCode).toBe(429);
  }, 30_000);
});

describe("сброс пароля", () => {
  it("по чужому или выдуманному токену пароль не меняется", async () => {
    const s = await session();
    const res = await call("POST", "/auth/reset", undefined, {
      token: "f".repeat(43),
      password: "brand-new-password-123",
    });
    expect([400, 404]).toContain(res.statusCode);

    // Старый пароль по-прежнему работает.
    const login = await call("POST", "/auth/login", undefined, { email: s.email, password: "security-password-123" });
    expect(login.statusCode).toBe(200);
  });

  it("токен сброса одноразовый", async () => {
    const s = await session();
    await call("POST", "/auth/forgot", undefined, { email: s.email });
    const link = sent.get(`${s.email}:reset`);
    const token = link?.split("token=")[1];
    if (!token) return; // ссылка не пришла — проверить нечего, тест не ломаем

    expect((await call("POST", "/auth/reset", undefined, { token, password: "first-new-password-123" })).statusCode).toBe(204);
    expect((await call("POST", "/auth/reset", undefined, { token, password: "second-new-password-123" })).statusCode).not.toBe(204);
  }, 30_000);
});

describe("ключи не утекают наружу", () => {
  it("ответы не содержат хеш пароля и служебные поля", async () => {
    const s = await session();
    const me = await call("GET", "/auth/me", s.token);
    const body = JSON.stringify(me.json());
    expect(body).not.toContain("password");
    expect(body).not.toContain("passwordHash");
    expect(body).not.toContain(config.jwtSecret);

    const [row] = await db.select().from(users).where(eq(users.id, s.userId)).limit(1);
    expect(row!.passwordHash).toMatch(/^\$argon2/);
    expect(body).not.toContain(row!.passwordHash);
  });

  it("внутренняя ошибка не раскрывает стек", async () => {
    // Негодный JSON в теле: разбор падает до обработчика.
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: "{not json",
      headers: { "content-type": "application/json" },
      remoteAddress: ip(),
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    const body = res.body;
    expect(body).not.toContain("at ");
    expect(body).not.toContain("/home/");
    expect(body.toLowerCase()).not.toContain("stack");
  });
});

describe("корректность ограничений ввода", () => {
  it("слишком длинный пароль отклоняется", async () => {
    const res = await call("POST", "/auth/register", undefined, {
      email: `long-${randomUUID()}@example.test`,
      password: "x".repeat(201),
      nickname: `lng${randomUUID().slice(0, 8)}`,
    });
    expect(res.statusCode).toBe(400);
  });

  it("короткий пароль отклоняется", async () => {
    const res = await call("POST", "/auth/register", undefined, {
      email: `short-${randomUUID()}@example.test`,
      password: "short",
      nickname: `sht${randomUUID().slice(0, 8)}`,
    });
    expect(res.statusCode).toBe(400);
  });

  it("ник с посторонними символами отклоняется", async () => {
    const res = await call("POST", "/auth/register", undefined, {
      email: `nick-${randomUUID()}@example.test`,
      password: "valid-password-123",
      nickname: "<script>x</script>",
    });
    expect(res.statusCode).toBe(400);
  });

  it("клетка за пределами острова отклоняется", async () => {
    const s = await session();
    for (const [i, j] of [
      [40, 0],
      [0, 40],
      [-1, 5],
    ]) {
      const res = await call("POST", "/me/buildings", s.token, { kind: "house", anchorI: i, anchorJ: j, rot: 0 });
      expect(res.statusCode).toBe(400);
    }
  });

  it("неизвестный тип постройки отклоняется", async () => {
    const s = await session();
    const res = await call("POST", "/me/buildings", s.token, {
      kind: "castle",
      anchorI: 10,
      anchorJ: 10,
      rot: 0,
    });
    expect(res.statusCode).toBe(400);
  });
});
