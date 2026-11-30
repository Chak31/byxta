import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { createDb } from "../src/db";
import { loadConfig } from "../src/config";
import type { Mailer } from "../src/mailer";
import { buildings, builders, resources } from "../src/schema";

/*
 * Здания через HTTP и настоящую базу.
 *
 * Правила из docs/buildings.md: уровни открытия, лимиты количества,
 * требование воды, строители, списание ресурсов, запрет убирать
 * ратушу и другие несущие здания.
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

const app = buildApp({ db, redis, mailer, jwtSecret: config.jwtSecret, exposeCode: false });

beforeAll(async () => {
  await redis.connect();
  await app.ready();
});

afterAll(async () => {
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

interface Player {
  token: string;
  userId: string;
}

/** Новый игрок с выбранным островом. */
async function player(): Promise<Player> {
  const email = `b-${randomUUID()}@example.test`;
  await call("POST", "/auth/register", undefined, {
    email,
    password: "build-password-123",
    nickname: `b${randomUUID().slice(0, 8)}`,
  });
  const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
  const token = (verify.json() as { accessToken: string }).accessToken;
  await call("PUT", "/me/island", token, { islandId: "classic" });
  const me = await call("GET", "/auth/me", token);
  return { token, userId: (me.json() as { id: string }).id };
}

async function place(p: Player, kind: string, anchorI: number, anchorJ: number, rot = 0) {
  return await call("POST", "/me/buildings", p.token, { kind, anchorI, anchorJ, rot });
}

/** Завершить все стройки: в тестах ждать 30 минут нельзя. */
async function freeBuilders(p: Player): Promise<void> {
  await db
    .update(buildings)
    .set({ status: "ready", startedAt: null, finishesAt: null })
    .where(eq(buildings.userId, p.userId));
}

/** Сделать ратушу нужного уровня, минуя таймеры. */
async function setTownhall(p: Player, level: number): Promise<void> {
  const rows = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
  const hall = rows.find((r) => r.kind === "townhall");
  if (hall) {
    await db
      .update(buildings)
      .set({ level, status: "ready", startedAt: null, finishesAt: null })
      .where(eq(buildings.id, hall.id));
    return;
  }
  // Ратуша занимает 3×3 клетки. Координаты 15,15 выбраны так, чтобы не
  // перекрывать 18–25, куда ставят здания остальные проверки.
  await db.insert(buildings).values({
    id: randomUUID(),
    userId: p.userId,
    islandId: "classic",
    kind: "townhall",
    anchorI: 15,
    anchorJ: 15,
    rot: 0,
    level,
    status: "ready",
  });
}

/**
 * Ратуша уровня 5 на острове: без неё по новому правилу ничего строить нельзя.
 * Ставится прямо в базу, чтобы не ждать таймера.
 */
async function withTownhall(p: Player, level = 5): Promise<void> {
  const rows = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
  if (rows.some((r) => r.kind === "townhall")) return;
  await db.insert(buildings).values({
    id: randomUUID(),
    userId: p.userId,
    islandId: "classic",
    kind: "townhall",
    anchorI: 15,
    anchorJ: 15,
    rot: 0,
    level,
    status: "ready",
  });
}

/**
 * Выдать ресурсов с запасом. Строителей не трогаем: иначе проверка
 * «больше трёх строек не начать» ничего не проверяет.
 */
/** Только ресурсы, без ратуши: нужно тестам «без ратуши». */
async function fundOnly(p: Player, amount = 1_000_000): Promise<void> {
  await db
    .update(resources)
    .set({ wood: amount, cloth: amount, metal: amount, provisions: amount, gold: amount })
    .where(eq(resources.userId, p.userId));
}

async function fund(p: Player, amount = 1_000_000): Promise<void> {
  await withTownhall(p);
  await db
    .update(resources)
    .set({ wood: amount, cloth: amount, metal: amount, provisions: amount, gold: amount })
    .where(eq(resources.userId, p.userId));
}

describe("список и каталог", () => {
  it("список требует авторизации", async () => {
    expect((await call("GET", "/me/buildings")).statusCode).toBe(401);
  });

  it("каталог требует авторизации", async () => {
    expect((await call("GET", "/me/buildings/catalog")).statusCode).toBe(401);
  });

  it("каталог отдаёт все виды зданий с ценами и лимитами", async () => {
    const p = await player();
    const res = await call("GET", "/me/buildings/catalog", p.token);
    expect(res.statusCode).toBe(200);
    const items = (res.json() as { items: Array<Record<string, unknown>> }).items;
    // 11 обычных зданий и 4 вида декора (включая фонарный столб).
    expect(items.length).toBe(15);
    const hall = items.find((i) => i.kind === "townhall")!;
    expect(hall.unlocked).toBe(true);
    expect(hall.limit).toBe(1);
    expect(hall.maxLevel).toBe(30);
  });

  it("на первом уровне ратуши открыты ратуша, склад и верфь", async () => {
    const p = await player();
    // Ратуша 1 уровня: открывает склад и верфь (иначе первый корабль недостижим), но не больше.
    await setTownhall(p, 1);
    const body = (await call("GET", "/me/buildings/catalog", p.token)).json() as {
      items: Array<{ kind: string; unlocked: boolean }>;
    };
    // Декор не строится на острове, а покупается в магазине — исключаем.
    const open = body.items
      .filter((i) => i.unlocked && !i.kind.startsWith("decor_"))
      .map((i) => i.kind);
    expect(open.sort()).toEqual(["shipyard", "townhall", "warehouse"]);
  });

  it("список отдаёт строителей", async () => {
    const p = await player();
    const body = (await call("GET", "/me/buildings", p.token)).json() as {
      buildings: unknown[];
      builders: { used: number; total: number; nextFreeAt: string | null };
    };
    expect(body.buildings).toEqual([]);
    expect(body.builders).toEqual({ used: 0, total: 3, nextFreeAt: null });
  });
});

describe("без ратуши", () => {
  it("склад без ратуши отклоняется", async () => {
    const p = await player();
    await fundOnly(p);
    const res = await place(p, "warehouse", 20, 20);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "needs_townhall" });
  });

  it("ратушу можно поставить первой", async () => {
    const p = await player();
    await fundOnly(p);
    const res = await place(p, "townhall", 15, 15);
    expect(res.statusCode).toBe(201);
  });

  it("при недостроенной ратуше (уровень 0) склад отклоняется", async () => {
    const p = await player();
    await fundOnly(p);
    expect((await place(p, "townhall", 15, 15)).statusCode).toBe(201);
    await freeBuilders(p);
    // Ратуша заложена, но уровень 0: склад ещё закрыт, открывается только на 1 уровне.
    const res = await place(p, "warehouse", 20, 20);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_unlocked" });
  });

  it("после постройки ратуши 1 уровня склад строится", async () => {
    const p = await player();
    await fundOnly(p);
    expect((await place(p, "townhall", 15, 15)).statusCode).toBe(201);
    await freeBuilders(p);
    await setTownhall(p, 1);
    expect((await place(p, "warehouse", 20, 20)).statusCode).toBe(201);
  });

  it("второй склад не ставится", async () => {
    const p = await player();
    await fundOnly(p);
    await setTownhall(p, 5);
    expect((await place(p, "warehouse", 20, 20)).statusCode).toBe(201);
    await freeBuilders(p);
    const res = await place(p, "warehouse", 30, 30);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "limit_reached" });
  });

  it("каталог без ратуши: открыта ратуша и декор", async () => {
    const p = await player();
    const body = (await call("GET", "/me/buildings/catalog", p.token)).json() as {
      items: Array<{ kind: string; unlocked: boolean }>;
    };
    const open = body.items.filter((i) => i.unlocked).map((i) => i.kind);
    expect(open).toEqual(["townhall", "decor_palm", "decor_statue", "decor_fountain", "decor_lamp"]);
  });
});

describe("постановка", () => {
  it("без выбранного острова отклоняется", async () => {
    const email = `n-${randomUUID()}@example.test`;
    await call("POST", "/auth/register", undefined, {
      email,
      password: "no-island-123",
      nickname: `n${randomUUID().slice(0, 8)}`,
    });
    const verify = await call("POST", "/auth/verify", undefined, { email, code: sent.get(email) });
    const token = (verify.json() as { accessToken: string }).accessToken;

    const res = await call("POST", "/me/buildings", token, { kind: "warehouse", anchorI: 20, anchorJ: 20, rot: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "island_not_chosen" });
  });

  it("склад ставится и начинает строиться", async () => {
    const p = await player();
    await fund(p);

    const res = await place(p, "warehouse", 20, 20);
    expect(res.statusCode).toBe(201);
    const body = res.json() as { status: string; level: number; finishesAt: string | null };
    expect(body.status).toBe("building");
    // Уровень 0: здание станет первым, когда стройка закончится.
    expect(body.level).toBe(0);
    expect(body.finishesAt).toBeTruthy();
  });

  it("закрытое по уровню здание отклоняется", async () => {
    const p = await player();
    // Ратуша 1 уровня: башня открывается только на 5 — должна быть закрыта.
    await fund(p);
    await setTownhall(p, 1);
    const res = await place(p, "tower", 20, 20);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_unlocked" });
  });

  it("после повышения ратуши здание открывается", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    expect((await place(p, "tower", 21, 21)).statusCode).toBe(201);
  });

  it("второй склад отклоняется по лимиту", async () => {
    const p = await player();
    await fund(p);
    expect((await place(p, "warehouse", 20, 20)).statusCode).toBe(201);
    await freeBuilders(p);

    const second = await place(p, "warehouse", 25, 25);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: "limit_reached" });
  });

  it("нет ресурсов — отказ", async () => {
    const p = await player();
    await setTownhall(p, 5);
    await db.update(resources).set({ wood: 0, cloth: 0, metal: 0 }).where(eq(resources.userId, p.userId));

    const res = await place(p, "warehouse", 20, 20);
    expect(res.statusCode).toBe(402);
    expect(res.json()).toEqual({ error: "not_enough_resources" });
  });

  it("ресурсы списываются при постановке", async () => {
    const p = await player();
    await fund(p, 5000);
    const before = (await db.select().from(resources).where(eq(resources.userId, p.userId)).limit(1))[0]!;

    await place(p, "warehouse", 20, 20);
    const after = (await db.select().from(resources).where(eq(resources.userId, p.userId)).limit(1))[0]!;
    // Склад 1 уровня: дерево 100, ткань 30.
    expect(after.wood).toBe(before.wood - 100);
    expect(after.cloth).toBe(before.cloth - 30);
  });

  it("на занятую клетку не ставится", async () => {
    const p = await player();
    await fund(p);
    expect((await place(p, "warehouse", 20, 20)).statusCode).toBe(201);
    await freeBuilders(p);
    await setTownhall(p, 5);

    const second = await place(p, "tower", 20, 20);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: "cell_occupied" });
  });

  it("клетка за пределами острова отклоняется", async () => {
    const p = await player();
    await fund(p);
    expect((await place(p, "warehouse", 40, 20)).statusCode).toBe(400);
    expect((await place(p, "warehouse", -1, 20)).statusCode).toBe(400);
  });

  it("неизвестный вид отклоняется", async () => {
    const p = await player();
    await fund(p);
    const res = await call("POST", "/me/buildings", p.token, { kind: "castle", anchorI: 20, anchorJ: 20, rot: 0 });
    expect(res.statusCode).toBe(400);
  });
});

describe("строители", () => {
  it("больше трёх строек одновременно не начать", async () => {
    const p = await player();
    await fund(p);
    // На 5 уровне ратуши башен разрешено ровно две, поэтому третье действие —
    // склад. Иначе проверка упиралась бы в лимит башен, а не в строителей.
    await setTownhall(p, 5);

    expect((await place(p, "warehouse", 25, 25)).statusCode).toBe(201);
    expect((await place(p, "tower", 18, 18)).statusCode).toBe(201);
    // Маяк открыт с 2 уровня, лимит два — берём его, чтобы не упереться
    // в лимит башен раньше, чем в строителей.
    expect((await place(p, "lighthouse", 20, 20)).statusCode).toBe(201);

    // Все трое заняты: четвёртое действие отклоняется строителями.
    const fourth = await place(p, "lighthouse", 22, 22);
    expect(fourth.statusCode).toBe(409);
    expect(fourth.json()).toEqual({ error: "no_builders" });
  });

  it("после завершения стройки строитель освобождается", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);

    // Три действия: склад и две башни (на 5 уровне их разрешено две).
    await place(p, "warehouse", 25, 25);
    await place(p, "tower", 18, 18);
    await place(p, "tower", 20, 20);
    expect((await place(p, "warehouse", 27, 27)).statusCode).toBe(409);

    // Стройки завершились — строители свободны, но лимит башен остался.
    await freeBuilders(p);
    // Склад уже стоит, второй нельзя; ставим маяк — он открыт с 2 уровня.
    expect((await place(p, "lighthouse", 24, 24)).statusCode).toBe(201);
  });

  it("истёкшая стройка закрывается сама при чтении", async () => {
    const p = await player();
    await fund(p);
    await place(p, "warehouse", 20, 20);

    // Окончание в прошлом — так проверяем settleFinished.
    await db
      .update(buildings)
      .set({ finishesAt: new Date(Date.now() - 1000) })
      .where(eq(buildings.userId, p.userId));

    const body = (await call("GET", "/me/buildings", p.token)).json() as {
      buildings: Array<{ status: string }>;
      builders: { used: number };
    };
    expect(body.buildings[0]!.status).toBe("ready");
    expect(body.builders.used).toBe(0);
  });
});

describe("требование воды", () => {
  it("верфь не ставится в центр острова", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);

    const res = await place(p, "shipyard", 20, 20);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "needs_water" });
  });

  it("верфь ставится у воды", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);

    let placed = false;
    for (let d = 0; d < 20 && !placed; d++) {
      for (const [i, j] of [
        [d, 20],
        [39 - d, 20],
        [20, d],
        [20, 39 - d],
      ]) {
        const res = await place(p, "shipyard", i!, j!, 0);
        if (res.statusCode === 201) {
          placed = true;
          break;
        }
      }
    }
    expect(placed).toBe(true);
  });

  it("складу вода не нужна", async () => {
    const p = await player();
    await fund(p);
    expect((await place(p, "warehouse", 20, 20)).statusCode).toBe(201);
  });
});

describe("перенос и удаление", () => {
  it("постройку можно перенести", async () => {
    const p = await player();
    await fund(p);
    const created = (await place(p, "warehouse", 20, 20)).json() as { id: string };
    await freeBuilders(p);

    const moved = await call("PATCH", `/me/buildings/${created.id}`, p.token, {
      anchorI: 25,
      anchorJ: 25,
      rot: 0,
    });
    expect(moved.statusCode).toBe(200);
    expect((moved.json() as { anchorI: number }).anchorI).toBe(25);
  });

  it("ратушу нельзя убрать, только перенести", async () => {
    const p = await player();
    await setTownhall(p, 5);
    const rows = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
    const hall = rows.find((r) => r.kind === "townhall")!;

    const removed = await call("DELETE", `/me/buildings/${hall.id}`, p.token);
    expect(removed.statusCode).toBe(409);
    expect(removed.json()).toEqual({ error: "not_removable" });

    const moved = await call("PATCH", `/me/buildings/${hall.id}`, p.token, {
      anchorI: 22,
      anchorJ: 22,
      rot: 0,
    });
    expect(moved.statusCode).toBe(200);
  });

  it("склад нельзя убрать", async () => {
    const p = await player();
    await fund(p);
    const created = (await place(p, "warehouse", 20, 20)).json() as { id: string };
    const res = await call("DELETE", `/me/buildings/${created.id}`, p.token);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "not_removable" });
  });

  it("маяк можно убрать", async () => {
    const p = await player();
    await fund(p);
    await setTownhall(p, 5);
    const created = (await place(p, "lighthouse", 20, 20)).json() as { id: string };
    await freeBuilders(p);

    const res = await call("DELETE", `/me/buildings/${created.id}`, p.token);
    // Тело печатаем при отказе: без логгера причина иначе не видна.
    if (res.statusCode !== 204) console.log("DELETE lighthouse:", res.statusCode, res.body);
    expect(res.statusCode).toBe(204);
    const left = await db.select().from(buildings).where(eq(buildings.userId, p.userId));
    expect(left.map((r) => r.kind)).not.toContain("lighthouse");
  });

  it("чужую постройку не тронуть", async () => {
    const owner = await player();
    const stranger = await player();
    await fund(owner);
    const created = (await place(owner, "warehouse", 20, 20)).json() as { id: string };
    await freeBuilders(owner);

    const moved = await call("PATCH", `/me/buildings/${created.id}`, stranger.token, {
      anchorI: 5,
      anchorJ: 5,
      rot: 0,
    });
    expect([404, 409]).toContain(moved.statusCode);

    const removed = await call("DELETE", `/me/buildings/${created.id}`, stranger.token);
    expect(removed.statusCode).toBe(404);

    const rows = await db.select().from(buildings).where(eq(buildings.userId, owner.userId));
    expect(rows.some((r) => r.id === created.id)).toBe(true);
  });

  it("список показывает только свои", async () => {
    const a = await player();
    const b = await player();
    await fund(a);
    await place(a, "warehouse", 20, 20);

    const body = (await call("GET", "/me/buildings", b.token)).json() as { buildings: unknown[] };
    expect(body.buildings).toEqual([]);
  });
});

describe("новый игрок", () => {
  it("получает стартовые ресурсы и трёх строителей", async () => {
    const p = await player();
    const [res] = await db.select().from(resources).where(eq(resources.userId, p.userId)).limit(1);
    const [bld] = await db.select().from(builders).where(eq(builders.userId, p.userId)).limit(1);

    expect(res).toBeTruthy();
    expect(res!.wood).toBeGreaterThan(0);
    expect(bld!.total).toBe(3);
  });
});

describe("порядок открытия: сначала ратуша", () => {
  it("без ратуши склад не ставится", async () => {
    const p = await player();
    await db.update(resources).set({ wood: 1_000_000, cloth: 1_000_000 }).where(eq(resources.userId, p.userId));
    const res = await place(p, "warehouse", 20, 20);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "needs_townhall" });
  });

  it("без ратуши ратуша ставится", async () => {
    const p = await player();
    await db.update(resources).set({ wood: 1_000_000, cloth: 1_000_000, metal: 1_000_000 }).where(eq(resources.userId, p.userId));
    const res = await place(p, "townhall", 15, 15);
    expect(res.statusCode).toBe(201);
  });

  it("без ратуши в каталоге открыта только ратуша", async () => {
    const p = await player();
    const body = (await call("GET", "/me/buildings/catalog", p.token)).json() as {
      items: Array<{ kind: string; unlocked: boolean }>;
    };
    const open = body.items.filter((i) => i.unlocked).map((i) => i.kind);
    expect(open).toEqual(["townhall", "decor_palm", "decor_statue", "decor_fountain", "decor_lamp"]);
  });

  it("после удаления всех зданий ратушу снова можно поставить", async () => {
    const p = await player();
    await db.update(resources).set({ wood: 1_000_000, cloth: 1_000_000, metal: 1_000_000 }).where(eq(resources.userId, p.userId));
    expect((await place(p, "townhall", 15, 15)).statusCode).toBe(201);
    await db.delete(buildings).where(eq(buildings.userId, p.userId));
    expect((await place(p, "townhall", 15, 15)).statusCode).toBe(201);
  });
});
