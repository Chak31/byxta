/**
 * Обратная связь закрытого теста (этап 1.11): запись ответов, состояние опроса и сводка.
 *
 * Правила («кому и когда показывать опрос», «что считается ответом») живут в shared/src/feedback.ts,
 * здесь только база. Так отчёт по тесту и клиентская форма опираются на одно описание вопросов,
 * а не на два.
 *
 * Ошибки чтения/записи обратной связи не должны ломать игру: клиент вызывает эти функции из
 * фоновых запросов, и обработчик на его стороне молчит.
 */

import { and, count, eq, gte, inArray, desc } from "drizzle-orm";
import {
  REPORTS_PER_DAY,
  SURVEY_KINDS,
  daysBetweenDays,
  nextSurvey,
  summarizeFeedback,
  utcDayOf,
  validateFeedback,
  type FeedbackRecord,
  type FeedbackSummary,
  type SurveyKind,
  type SurveyState,
} from "@buhta/shared/feedback";
import type { Db } from "./db";
import { analyticsEvents, feedback, users } from "./schema";

/** Ошибка обратной связи: как у остальных сервисов, код уходит клиенту как есть (error.* в словаре). */
export class FeedbackError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface SubmitResult {
  /** saved — запись легла в базу, already_answered — на этот опрос игрок уже отвечал. */
  status: "saved" | "already_answered";
  id: string | null;
}

/**
 * Записать ответ игрока.
 *
 * Жалоба (`report`) пишется сколько угодно раз, но не чаще REPORTS_PER_DAY в сутки: иначе один
 * раздосадованный тестер за минуту накрутит сотню строк и утопит сводку.
 * Опрос пишется один раз на игрока — за это отвечает частичный уникальный индекс, а не проверка
 * перед вставкой: две вкладки, отправленные одновременно, проверку обошли бы.
 */
export async function submitFeedback(
  db: Db,
  userId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<SubmitResult> {
  const parsed = validateFeedback(raw);
  if (!parsed.ok) throw new FeedbackError(400, parsed.error);
  const value = parsed.value;

  if (value.kind === "report") {
    const dayStart = new Date(Date.parse(`${utcDayOf(now)}T00:00:00Z`));
    const [row] = await db
      .select({ value: count() })
      .from(feedback)
      .where(and(eq(feedback.userId, userId), eq(feedback.kind, "report"), gte(feedback.createdAt, dayStart)));
    if (Number(row?.value ?? 0) >= REPORTS_PER_DAY) throw new FeedbackError(429, "too_many_reports");
  }

  const inserted = await db
    .insert(feedback)
    .values({
      userId,
      kind: value.kind,
      stars: value.stars,
      answers: value.answers,
      comment: value.comment,
      contact: value.contact,
      screen: value.screen,
      requestId: value.requestId,
      clientVersion: value.clientVersion,
    })
    .onConflictDoNothing()
    .returning({ id: feedback.id });

  const id = inserted[0]?.id ?? null;
  return { status: id ? "saved" : "already_answered", id };
}

export interface SurveyPrompt {
  /** Какой опрос показать сейчас. null — никакой. */
  survey: SurveyKind | null;
}

/**
 * Что показать этому игроку: опрос или ничего.
 *
 * `hasSession` берём из событий воронки, а не из «есть ли постройки»: событие 'session_start'
 * пишет клиент при входе в игру, и это единственный признак, что человек действительно играл,
 * а не просто зарегистрировался и ушёл.
 */
export async function loadSurveyPrompt(db: Db, userId: string, now: Date = new Date()): Promise<SurveyPrompt> {
  const [player] = await db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId)).limit(1);
  if (!player) return { survey: null };

  const [session] = await db
    .select({ userId: analyticsEvents.userId })
    .from(analyticsEvents)
    .where(and(eq(analyticsEvents.userId, userId), eq(analyticsEvents.event, "session_start")))
    .limit(1);

  const answeredRows = await db
    .select({ kind: feedback.kind, createdAt: feedback.createdAt })
    .from(feedback)
    .where(and(eq(feedback.userId, userId), inArray(feedback.kind, [...SURVEY_KINDS])));

  // Если вдруг ответов несколько (база знала лучшие времена), берём самый ранний: он и есть ответ.
  const answered: Partial<Record<SurveyKind, string>> = {};
  for (const row of answeredRows) {
    if (row.kind !== "survey_first_session" && row.kind !== "survey_day3") continue;
    const day = utcDayOf(row.createdAt);
    const previous = answered[row.kind];
    if (!previous || day < previous) answered[row.kind] = day;
  }

  const state: SurveyState = {
    answered,
    hasSession: Boolean(session),
    registeredDay: utcDayOf(player.createdAt),
    today: utcDayOf(now),
  };
  return { survey: nextSurvey(state) };
}

export interface FeedbackReport extends FeedbackSummary {
  from: string;
  to: string;
  days: number;
  /** Сколько дней прошло от регистрации до ответа — видно, доходит ли опрос «на третий день». */
  answerLag: { averageDays: number | null };
}

function toRecord(row: {
  kind: string;
  stars: number | null;
  answers: Record<string, string | number | boolean> | null;
  comment: string | null;
  createdAt: Date;
}): FeedbackRecord {
  return {
    kind: row.kind,
    stars: row.stars,
    answers: row.answers ?? {},
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Сводка для точки проверки этапа 1.11: «сводка по метрикам и жалобам».
 * Метрики воронки считаются отдельно (analytics.loadFunnel), здесь — только ответы и жалобы.
 */
export async function loadFeedbackReport(db: Db, days: number, now: Date = new Date()): Promise<FeedbackReport> {
  const to = utcDayOf(now);
  const from = utcDayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
  const fromDate = new Date(Date.parse(`${from}T00:00:00Z`));

  // Регистрация нужна рядом с ответом: по ней видно, сколько дней человек думал, прежде чем ответить.
  const rows = await db
    .select({
      kind: feedback.kind,
      stars: feedback.stars,
      answers: feedback.answers,
      comment: feedback.comment,
      createdAt: feedback.createdAt,
      registeredAt: users.createdAt,
    })
    .from(feedback)
    .innerJoin(users, eq(users.id, feedback.userId))
    .where(gte(feedback.createdAt, fromDate))
    .orderBy(desc(feedback.createdAt));

  const summary = summarizeFeedback(rows.map(toRecord));

  // Лаг ответа считаем только по первому опросу: у него дата ответа сопоставима с датой регистрации,
  // а у опроса «на третий день» ожидание заранее задано и своей цифры не добавляет.
  let lagSum = 0;
  let lagCount = 0;
  for (const row of rows) {
    if (row.kind !== "survey_first_session") continue;
    lagSum += daysBetweenDays(utcDayOf(row.registeredAt), utcDayOf(row.createdAt));
    lagCount += 1;
  }

  return {
    ...summary,
    from,
    to,
    days,
    answerLag: { averageDays: lagCount > 0 ? Math.round((lagSum / lagCount) * 100) / 100 : null },
  };
}
