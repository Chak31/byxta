import { pgSchema, uuid, text, timestamp, integer, doublePrecision, index, primaryKey } from "drizzle-orm/pg-core";

export const app = pgSchema("app");

export const users = app.table("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  // Ник виден другим игрокам. Уникальность без учёта регистра — отдельным
  // индексом lower(nickname) в миграции 0005.
  nickname: text("nickname").notNull(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  islandId: text("island_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailCodes = app.table(
  "email_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("email_codes_email_idx").on(t.email)],
);

export const passwordResets = app.table(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_resets_email_idx").on(t.email)],
);

export const buildings = app.table(
  "buildings",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    islandId: text("island_id").notNull(),
    kind: text("kind").notNull(),
    anchorI: integer("anchor_i").notNull(),
    anchorJ: integer("anchor_j").notNull(),
    rot: integer("rot").notNull(),
    /** Уровень здания. 1 — только что построено. */
    level: integer("level").notNull().default(1),
    /** "building" — идёт стройка или улучшение, "ready" — готово. */
    status: text("status").notNull().default("ready"),
    /** Когда началось действие. null, если ничего не идёт. */
    startedAt: timestamp("started_at", { withTimezone: true }),
    /** Когда закончится. Время храним точкой, а не счётчиком: перезапуск
     *  сервера и закрытый браузер не должны его останавливать. */
    finishesAt: timestamp("finishes_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("buildings_user_idx").on(t.userId)],
);

/** Ресурсы игрока. Одна строка на игрока: список фиксирован. */
export const resources = app.table("resources", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  wood: integer("wood").notNull().default(0),
  cloth: integer("cloth").notNull().default(0),
  metal: integer("metal").notNull().default(0),
  provisions: integer("provisions").notNull().default(0),
  gold: integer("gold").notNull().default(0),
  /** Дублоны — премиальная валюта, не ресурс склада. */
  dubloons: integer("dubloons").notNull().default(0),
});

/** Сколько строителей у игрока. По умолчанию 3, докупаются до 5. */
export const builders = app.table("builders", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  total: integer("total").notNull().default(3),
});

/**
 * Купленный декор. Отдельно от buildings, потому что купленное может
 * лежать в панели и нигде на острове не стоять.
 * purchased только растёт: продажи нет.
 */
export const decorInventory = app.table(
  "decor_inventory",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    purchased: integer("purchased").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

/** Открытые ступени исследований: по строке на купленную. */
export const research = app.table(
  "research",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    branch: text("branch").notNull(),
    step: integer("step").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branch, t.step] })],
);

export const refreshTokens = app.table(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("refresh_tokens_family_idx").on(t.familyId)],
);

/** Мировые часы. Одна строка: момент начала мира и стартовое время суток. */
export const worldClock = app.table("world_clock", {
  id: integer("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  startHours: doublePrecision("start_hours").notNull(),
  speed: doublePrecision("speed").notNull(),
});
