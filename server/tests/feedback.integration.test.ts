import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { feedback, users } from "../src/schema";
import { REPORTS_PER_DAY } from "@buhta/shared/feedback";

/*
 * Обратная связь закрытого теста (этап 1.11) через HTTP и настоящую базу.
 *
 * Проверяем:
 * — опрос не навязывается: без единого входа в игру его нет, даже если человек зарегистрировался;
 * — после входа в игру показывается первый опрос, второй — только на третий день;
 * — на один опрос отвечают один раз, повтор не создаёт вторую строку;
 * — мусор в ответе отклоняется кодами, которые есть в словаре, а не общим invalid_input;
 * — жалоба без текста не принимается, а поток жалоб упирается в суточный лимит;
 * — сводка для админа закрыта токеном и показывает ровно то, что прислали тестеры.
 *
 * В базе могут быть данные от других тестов, поэтому в сводке ищем свои записи по тексту,
 * а не сравниваем абсолютные числа.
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
    sent.set(to, link);
  },
};

const ADMIN_TOKEN = "feedback-admin-token-0123456789abcdef";

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });
const adminApp = buildApp({
  db,
  redis,
  mailer,
  jwtSecret: config.jwtSecret,
  exposeCode: false,
  analyticsAdminToken: ADMIN_TOKEN,
});

beforeAll(async () => {
  await redis.connect();
  await app.ready();
  await adminApp.ready();
});

afterAll(async () => {
  await app.close();
  await adminApp.close();
  redis.disconnect();
  await pool.end();
});

function ip(): string {
  return `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
}

async function call(
  target: typeof app,
  method: string,
  url: string,
  token?: string,
  body?: unknown,
): Promise<LightMyRequestResponse> {
  return await target.inject({
    method: method as "GET",
    url,
    payload: body as Record<string, unknown> | undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    remoteAddress: ip(),
  });
}

interface Player {
  token: string;
  userId: string;
}

async function registerPlayer(): Promise<Player> {
  const email = `fb-${randomUUID()}@example.test`;
  await call(app, "POST", "/auth/register", undefined, {
    email,
    password: "feedback-password-123",
    nickname: `f${randomUUID().slice(0, 8)}`,
  });
  const verify = await call(app, "POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  const me = await call(app, "GET", "/auth/me", token);
  return { token, userId: (me.json() as { id: string }).id };
}

/** Игрок, который уже заходил в игру: без `session_start` опрос не показывается. */
async function playedPlayer(): Promise<Player> {
  const p = await registerPlayer();
  await call(app, "POST", "/analytics/events", p.token, { event: "session_start" });
  return p;
}

async function prompt(p: Player): Promise<string | null> {
  const res = await call(app, "GET", "/feedback/prompt", p.token);
  expect(res.statusCode).toBe(200);
  return (res.json() as { survey: string | null }).survey;
}

/** Ответ на первый опрос в том виде, в каком его отправляет клиент. */
function firstSessionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "survey_first_session",
    stars: 4,
    answers: { understood: 4, obstacle: "waiting" },
    comment: "непонятно, сколько ждать верфь",
    screen: "island",
    clientVersion: "test",
    ...overrides,
  };
}

async function feedbackRows(userId: string) {
  return await db.select().from(feedback).where(eq(feedback.userId, userId));
}

describe("когда показывать опрос", () => {
  it("без токена состояние не читается", async () => {
    const res = await call(app, "GET", "/feedback/prompt");
    expect(res.statusCode).toBe(401);
  });

  it("только что зарегистрированному опрос не показывается", async () => {
    const p = await registerPlayer();
    expect(await prompt(p)).toBeNull();
  });

  it("после первого входа в игру показывается опрос после первого сеанса", async () => {
    const p = await playedPlayer();
    expect(await prompt(p)).toBe("survey_first_session");
  });

  it("второй опрос не показывается на следующий день", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, firstSessionBody());
    expect(res.statusCode).toBe(201);
    expect(await prompt(p)).toBeNull();
  });

  it("второй опрос показывается, когда игрок зашёл на третий день", async () => {
    const p = await playedPlayer();
    const fourDaysAgo = new Date(Date.now() - 4 * 86_400_000);
    await db.update(users).set({ createdAt: fourDaysAgo }).where(eq(users.id, p.userId));

    // Первый опрос он прошёл в день регистрации, а не сейчас: иначе сервер справедливо
    // решит, что человек только что зашёл, и второго вопроса не будет.
    await db.insert(feedback).values({
      userId: p.userId,
      kind: "survey_first_session",
      stars: 3,
      answers: { understood: 3, obstacle: "nothing" },
      createdAt: fourDaysAgo,
    });

    expect(await prompt(p)).toBe("survey_day3");
  });
});

describe("ответ на опрос", () => {
  it("ответ сохраняется и привязывается к владельцу токена", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, firstSessionBody());
    expect(res.statusCode).toBe(201);
    expect((res.json() as { status: string }).status).toBe("saved");

    const rows = await feedbackRows(p.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("survey_first_session");
    expect(rows[0]?.stars).toBe(4);
    expect(rows[0]?.answers).toEqual({ understood: 4, obstacle: "waiting" });
  });

  it("повторный ответ не считается ошибкой и не создаёт вторую строку", async () => {
    const p = await playedPlayer();
    await call(app, "POST", "/feedback", p.token, firstSessionBody());
    const again = await call(app, "POST", "/feedback", p.token, firstSessionBody({ stars: 1 }));
    expect(again.statusCode).toBe(200);
    expect((again.json() as { status: string }).status).toBe("already_answered");
    expect(await feedbackRows(p.userId)).toHaveLength(1);
  });

  it("без токена ответ не принимается", async () => {
    const res = await call(app, "POST", "/feedback", undefined, firstSessionBody());
    expect(res.statusCode).toBe(401);
  });

  it("оценка вне шкалы отклоняется своим кодом", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, firstSessionBody({ stars: 7 }));
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("invalid_stars");
    expect(await feedbackRows(p.userId)).toHaveLength(0);
  });

  it("опрос без оценки не принимается: галочки без впечатления ничего не говорят", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, firstSessionBody({ stars: undefined }));
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("invalid_stars");
  });

  it("пропущенный обязательный вопрос отклоняется", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, firstSessionBody({ answers: { understood: 4 } }));
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("missing_answer");
  });

  it("вариант не из списка отклоняется: клиент не придумывает ответы за игрока", async () => {
    const p = await playedPlayer();
    const res = await call(
      app,
      "POST",
      "/feedback",
      p.token,
      firstSessionBody({ answers: { understood: 4, obstacle: "плохо" } }),
    );
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("invalid_answers");
  });

  it("вопрос, которого нет в опросе, отклоняется", async () => {
    const p = await playedPlayer();
    const res = await call(
      app,
      "POST",
      "/feedback",
      p.token,
      firstSessionBody({ answers: { understood: 4, obstacle: "waiting", hacker: 1 } }),
    );
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("invalid_answers");
  });
});

describe("жалоба о проблеме", () => {
  it("жалоба сохраняется без оценки и без вопросов", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, {
      kind: "report",
      answers: { problem: "cant_proceed" },
      comment: "верфь не строит корабль, кнопка серая",
      screen: "island",
    });
    expect(res.statusCode).toBe(201);

    const rows = await feedbackRows(p.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("report");
    expect(rows[0]?.comment).toContain("верфь");
  });

  it("жалоба без текста отклоняется: по «всё сломалось» ничего не починить", async () => {
    const p = await playedPlayer();
    const res = await call(app, "POST", "/feedback", p.token, {
      kind: "report",
      answers: { problem: "bug" },
      comment: "  ",
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("comment_required");
  });

  it("поток жалоб упирается в суточный лимит", async () => {
    const p = await playedPlayer();
    for (let i = 0; i < REPORTS_PER_DAY; i += 1) {
      const ok = await call(app, "POST", "/feedback", p.token, {
        kind: "report",
        comment: `проблема номер ${i}`,
      });
      expect(ok.statusCode).toBe(201);
    }
    const over = await call(app, "POST", "/feedback", p.token, { kind: "report", comment: "и ещё одна" });
    expect(over.statusCode).toBe(429);
    expect((over.json() as { error: string }).error).toBe("too_many_reports");
  });
});

describe("сводка для админа", () => {
  it("без токена админ-маршрутов не существует", async () => {
    const res = await call(app, "GET", "/admin/feedback");
    expect(res.statusCode).toBe(404);
  });

  it("с неправильным токеном сводка не отдаётся", async () => {
    const res = await call(adminApp, "GET", "/admin/feedback", "wrong-token-0123456789abcdefghij");
    expect(res.statusCode).toBe(401);
  });

  it("сводка считает ответы и показывает текст жалоб", async () => {
    const p = await playedPlayer();
    const marker = `маячок-${randomUUID()}`;
    await call(app, "POST", "/feedback", p.token, firstSessionBody({ stars: 5, comment: marker }));
    await call(app, "POST", "/feedback", p.token, {
      kind: "report",
      answers: { problem: "lag" },
      comment: `тормозит ${marker}`,
    });

    const res = await call(adminApp, "GET", "/admin/feedback?days=30", ADMIN_TOKEN);
    expect(res.statusCode).toBe(200);

    const body = res.json() as {
      surveys: Array<{ kind: string; answers: number; averageStars: number | null; choices: Record<string, unknown[]> }>;
      reports: { count: number; problems: Array<{ value: string; count: number }>; latest: Array<{ comment: string | null }> };
      answerLag: { averageDays: number | null };
    };

    const first = body.surveys.find((s) => s.kind === "survey_first_session");
    expect(first?.answers ?? 0).toBeGreaterThan(0);
    expect(first?.averageStars).not.toBeNull();
    expect(first?.choices.obstacle?.length ?? 0).toBeGreaterThan(0);

    expect(body.reports.count).toBeGreaterThan(0);
    expect(body.reports.problems.some((x) => x.value === "lag")).toBe(true);
    expect(body.reports.latest.some((r) => (r.comment ?? "").includes(marker))).toBe(true);
  });

  it("точка проверки этапа отдаёт воронку, шаги туториала и сводку одним запросом", async () => {
    const res = await call(adminApp, "GET", "/admin/report?days=30", ADMIN_TOKEN);
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.days).toBe(30);
    expect(body.funnel).toBeTruthy();
    expect(body.tutorialFunnel).toBeTruthy();
    expect(body.feedback).toBeTruthy();
  });
});
