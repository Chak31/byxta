import { sql } from "drizzle-orm";
import { pgSchema, uuid, text, timestamp, integer, doublePrecision, date, jsonb, index, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";

export const app = pgSchema("app");

export const users = app.table("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  // Ник виден другим игрокам. Уникальность без учёта регистра — отдельным
  // индексом lower(nickname) в миграции 0005.
  nickname: text("nickname").notNull(),
  /** null — аккаунт создан входом через OAuth (этап 1.2) и пароля ещё нет. */
  passwordHash: text("password_hash"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  islandId: text("island_id"),
  /** Когда выдан стартовый набор (шлюп и бонус острова). null — ещё не выдан. Один раз на игрока. */
  starterGrantedAt: timestamp("starter_granted_at", { withTimezone: true }),
  /** Подаренный шлюп: он есть, но контракт «первый заказ» на него не засчитывается. */
  starterShipId: uuid("starter_ship_id"),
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

/**
 * Внешний вход (этап 1.2): связка «провайдер + его идентификатор игрока» с нашим аккаунтом.
 *
 * subject — идентификатор внутри провайдера (VK user_id, Яндекс id, Google sub). Он не меняется,
 * даже если человек сменит почту у провайдера, поэтому вход опирается на него, а не на email.
 * Одна строка на пару (provider, subject); у одного аккаунта может быть несколько провайдеров.
 */
export const oauthIdentities = app.table(
  "oauth_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    /** Почта, которую провайдер отдал в момент привязки. Только для разбора спорных случаев. */
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_identities_provider_subject_key").on(t.provider, t.subject),
    index("oauth_identities_user_idx").on(t.userId),
  ],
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

/**
 * Прогресс туториала-капитана (этап 1.8). Одна строка на игрока.
 *
 * step хранит текущий шаг либо одно из терминальных значений `done` и `skipped`.
 * finished_at заполняется, когда туториал закончен или пропущен.
 */
export const tutorialProgress = app.table("tutorial_progress", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  step: text("step").notNull().default("choose_island"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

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

/**
 * Корабли. Одна строка — один построенный корабль.
 *
 * Позиция у причала здесь НЕ хранится: она выводится из расстановки порта и верфи
 * (см. shared/src/berth.ts). Так не бывает «в базе одна точка, на экране другая».
 *
 * status: "docked" — стоит в порту, "sailing" — в рейсе (появится в фазе 2),
 * "repair" — в ремонте (фаза 3).
 */
export const ships = app.table(
  "ships",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    islandId: text("island_id").notNull(),
    kind: text("kind").notNull(),
    /** Имя, которое дал игрок. null — ещё не переименован, показываем название вида. */
    name: text("name"),
    status: text("status").notNull().default("docked"),
    /** Текущая прочность. В фазе 2 не тратится, но поле нужно бою. */
    hp: integer("hp").notNull().default(100),
    /** Сколько единиц груза в трюме. В фазе 2 начнёт заполняться. */
    cargo: integer("cargo").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ships_user_idx").on(t.userId)],
);

/**
 * Очередь постройки на верфи. Отдельная таблица, а не строка в ships: пока корабль
 * строится, корабля ещё нет — есть заказ. Одна верфь держит один заказ.
 *
 * Время окончания — точка, а не счётчик: сервер мог быть выключен, пока шла стройка.
 */
export const shipBuilds = app.table(
  "ship_builds",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Верфь, на которой идёт стройка. */
    shipyardId: uuid("shipyard_id")
      .notNull()
      .references(() => buildings.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishesAt: timestamp("finishes_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ship_builds_user_idx").on(t.userId), index("ship_builds_yard_idx").on(t.shipyardId)],
);

/** Мировые часы. Одна строка: момент начала мира и стартовое время суток. */
export const worldClock = app.table("world_clock", {
  id: integer("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  startHours: doublePrecision("start_hours").notNull(),
  speed: doublePrecision("speed").notNull(),
});

/**
 * Контракты игрока (этап 1.7). Одна строка — один стартовый контракт игрока.
 *
 * Состояние «выполнен» здесь НЕ хранится: оно вычисляется по постройкам и кораблям
 * в момент чтения. Иначе пришлось бы держать в синхроне две копии правды и ловить
 * расхождение, когда игрок сносит здание.
 * Хранится только то, что нельзя пересчитать: когда забрали награду.
 */
/**
 * События воронки (этап 1.10). Одна строка на игрока, событие и день (UTC): этого достаточно,
 * чтобы считать число уникальных игроков на каждом шаге и возвраты в другой день.
 */
export const analyticsEvents = app.table(
  "analytics_events",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.event, t.day] }),
    index("analytics_events_event_day_idx").on(t.event, t.day),
  ],
);

export const contracts = app.table(
  "contracts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** null — награду ещё не забирали. */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

/**
 * Обратная связь закрытого теста (этап 1.11).
 *
 * Три вида записей в одной таблице: два опроса (`survey_first_session` — после первого сеанса,
 * `survey_day3` — через три дня) и жалоба/сообщение о проблеме (`report`, её игрок может отправить
 * в любой момент). Опрос на каждого игрока один: повторный ответ перезаписал бы картину, поэтому
 * на пары (user_id, kind) для опросов стоит частичный уникальный индекс, а `report` можно писать
 * сколько угодно (ограничение по частоте живёт в сервисе).
 *
 * `answers` — свободный набор ответов на вопросы опроса: вопросы меняются от теста к тесту,
 * и заводить под каждый отдельную колонку пришлось бы миграцией.
 */
export const feedback = app.table(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** survey_first_session | survey_day3 | report */
    kind: text("kind").notNull(),
    /** Общая оценка 1..5. null — игрок не поставил (например, в жалобе). */
    stars: integer("stars"),
    /** Ответы на вопросы опроса: { вопрос: значение }. */
    answers: jsonb("answers").$type<Record<string, string | number | boolean>>().notNull().default({}),
    /** Свободный текст: «что было непонятно», «что случилось». */
    comment: text("comment"),
    /** Как связаться с игроком, если он сам оставил. Необязательно: почта аккаунта у нас уже есть. */
    contact: text("contact"),
    /** Где игрок был в момент отправки: вкладка панели, окно, экран. Помогает сузить поиск в коде. */
    screen: text("screen"),
    /** Идентификатор запроса из ответа сервера: по нему ищется запись в логах и в Sentry. */
    requestId: text("request_id"),
    clientVersion: text("client_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("feedback_kind_created_idx").on(t.kind, t.createdAt),
    index("feedback_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("feedback_survey_once_idx")
      .on(t.userId, t.kind)
      .where(sql`kind <> 'report'`),
  ],
);
