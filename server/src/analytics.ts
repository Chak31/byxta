import { sql } from "drizzle-orm";
import {
  TUTORIAL_FUNNEL_STEPS,
  computeFunnel,
  computeStepTable,
  type AnalyticsEvent,
  type FunnelRow,
  type FunnelStep,
} from "@buhta/shared/analytics";
import type { Db } from "./db";
import { analyticsEvents } from "./schema";
import { analyticsEventsTotal } from "./telemetry/metrics";
import { reportError } from "./telemetry/sentry";

const DAY_MS = 24 * 60 * 60 * 1000;

/** День в UTC в формате YYYY-MM-DD: так же, как в колонке day и в миграции 0011. */
export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Записывает событие игроку. Повтор за тот же день ничего не меняет (ON CONFLICT DO NOTHING).
 * Ошибка аналитики не должна ломать игровое действие, поэтому она уходит в отчёт, а не наружу.
 */
export async function trackEvent(db: Db, userId: string, event: AnalyticsEvent, now: Date = new Date()): Promise<void> {
  try {
    await db.insert(analyticsEvents).values({ userId, event, day: utcDay(now) }).onConflictDoNothing();
    analyticsEventsTotal.inc({ event });
  } catch (err) {
    reportError(err);
    console.error("analytics_write_failed", event, String(err));
  }
}

export interface FunnelReport {
  from: string;
  to: string;
  days: number;
  /** Сколько игроков зарегистрировалось за период: это входная когорта воронки. */
  cohortSize: number;
  funnel: FunnelRow[];
}

export interface StepFunnelReport {
  from: string;
  to: string;
  days: number;
  cohortSize: number;
  funnel: Array<{ step: string; users: number; fromPrevious: number | null; fromStart: number }>;
}

/**
 * Воронка по шагам туториала (этап 1.8). Считается по той же когорте, что и общая:
 * регистрации за период, поэтому доли сопоставимы между собой.
 */
export async function loadTutorialFunnel(db: Db, days: number, now: Date = new Date()): Promise<StepFunnelReport> {
  const to = utcDay(now);
  const from = utcDay(new Date(now.getTime() - (days - 1) * DAY_MS));

  const stepRows = (
    await db.execute(sql`
      WITH cohort AS (
        SELECT user_id FROM app.analytics_events WHERE event = 'registered' AND day >= ${from}
      )
      SELECT e.event AS event, count(DISTINCT e.user_id)::int AS users
      FROM app.analytics_events e
      JOIN cohort c ON c.user_id = e.user_id
      WHERE e.event LIKE 'tutorial_%'
      GROUP BY e.event
    `)
  ).rows as Array<{ event: string; users: number }>;

  const counts: Partial<Record<string, number>> = {};
  for (const row of stepRows) counts[row.event] = row.users;

  const registered = (
    await db.execute(sql`
      SELECT count(DISTINCT user_id)::int AS users
      FROM app.analytics_events
      WHERE event = 'registered' AND day >= ${from}
    `)
  ).rows as Array<{ users: number }>;
  counts.registered = registered[0]?.users ?? 0;

  return {
    from,
    to,
    days,
    cohortSize: counts.registered ?? 0,
    funnel: computeStepTable(TUTORIAL_FUNNEL_STEPS, counts),
  };
}

/**
 * Воронка по когорте: игроки, зарегистрированные за последние `days` дней (включая сегодня).
 * Каждый шаг считается по уникальным игрокам из этой когорты, в любой момент после регистрации.
 * returned_next_day: есть сессия в день, который позже дня регистрации.
 */
export async function loadFunnel(db: Db, days: number, now: Date = new Date()): Promise<FunnelReport> {
  const to = utcDay(now);
  const from = utcDay(new Date(now.getTime() - (days - 1) * DAY_MS));

  const stepRows = (
    await db.execute(sql`
      WITH cohort AS (
        SELECT user_id, day AS registered_day
        FROM app.analytics_events
        WHERE event = 'registered' AND day >= ${from}
      )
      SELECT e.event AS event, count(DISTINCT e.user_id)::int AS users
      FROM app.analytics_events e
      JOIN cohort c ON c.user_id = e.user_id
      GROUP BY e.event
    `)
  ).rows as Array<{ event: string; users: number }>;

  const returned = (
    await db.execute(sql`
      WITH cohort AS (
        SELECT user_id, day AS registered_day
        FROM app.analytics_events
        WHERE event = 'registered' AND day >= ${from}
      )
      SELECT count(DISTINCT s.user_id)::int AS users
      FROM app.analytics_events s
      JOIN cohort c ON c.user_id = s.user_id
      WHERE s.event = 'session_start' AND s.day > c.registered_day
    `)
  ).rows as Array<{ users: number }>;

  const counts: Partial<Record<FunnelStep, number>> = {};
  for (const row of stepRows) {
    counts[row.event as FunnelStep] = row.users;
  }
  counts.returned_next_day = returned[0]?.users ?? 0;

  const funnel = computeFunnel(counts);
  return { from, to, days, cohortSize: counts.registered ?? 0, funnel };
}
