/**
 * Прогресс туториала на сервере (этап 1.8).
 *
 * Состояние принадлежит серверу, клиент только показывает подсказку. Шаг двигается
 * там, где действие уже произошло: выбор острова, постановка постройки, заказ корабля,
 * получение награды. Шаг можно пропустить — интерфейс при этом не блокируется.
 *
 * Запись создаётся лениво при первом чтении. Если игрок успел что-то сделать раньше
 * (старые аккаунты, релиз посреди игры), состояние догоняется по данным в базе.
 */
import { eq, sql } from "drizzle-orm";
import {
  TUTORIAL_SKIPPED,
  advanceTutorial,
  columnFromStep,
  isTutorialStep,
  reconcileTutorial,
  stateFromColumn,
  tutorialEventName,
  type TutorialColumn,
  type TutorialSignal,
  type TutorialState,
  type TutorialStep,
} from "@buhta/shared/tutorial";
import type { Db } from "./db";
import { tutorialProgress } from "./schema";
import { trackEvent } from "./analytics";

const FIRST_STEP: TutorialStep = "choose_island";

/** Что из туториальных действий уже сделано в игре. Порядок шагов важен. */
async function satisfiedSignals(db: Db, userId: string): Promise<TutorialSignal[]> {
  const rows = (
    await db.execute(sql`
      SELECT
        ((SELECT u.island_id FROM app.users u WHERE u.id = ${userId}) IS NOT NULL) AS island,
        EXISTS (SELECT 1 FROM app.buildings b WHERE b.user_id = ${userId} AND b.kind = 'townhall') AS townhall,
        EXISTS (SELECT 1 FROM app.buildings b WHERE b.user_id = ${userId} AND b.kind = 'warehouse') AS warehouse,
        EXISTS (SELECT 1 FROM app.buildings b WHERE b.user_id = ${userId} AND b.kind = 'shipyard') AS shipyard,
        EXISTS (SELECT 1 FROM app.ship_builds s WHERE s.user_id = ${userId}) AS ship,
        EXISTS (SELECT 1 FROM app.contracts c WHERE c.user_id = ${userId} AND c.claimed_at IS NOT NULL) AS claimed
    `)
  ).rows as Array<{
    island: boolean;
    townhall: boolean;
    warehouse: boolean;
    shipyard: boolean;
    ship: boolean;
    claimed: boolean;
  }>;

  const row = rows[0];
  if (!row) return [];
  const signals: TutorialSignal[] = [];
  if (row.island) signals.push({ type: "island_chosen" });
  if (row.townhall) signals.push({ type: "building_placed", kind: "townhall" });
  if (row.warehouse) signals.push({ type: "building_placed", kind: "warehouse" });
  if (row.shipyard) signals.push({ type: "building_placed", kind: "shipyard" });
  if (row.ship) signals.push({ type: "ship_ordered" });
  if (row.claimed) signals.push({ type: "contract_claimed" });
  return signals;
}

/**
 * Догоняет шаг по уже сделанному. События аналитики при этом не пишутся: неизвестно,
 * когда действие случилось, а воронку новичков нельзя наполнять задним числом.
 */
async function catchUp(db: Db, userId: string, step: TutorialStep, now: Date): Promise<TutorialState> {
  const next = reconcileTutorial(step, await satisfiedSignals(db, userId));
  if (next === step) return stateFromColumn(step);

  const column = columnFromStep(next);
  await db
    .update(tutorialProgress)
    .set({ step: column, updatedAt: now, finishedAt: next === null ? now : null })
    .where(eq(tutorialProgress.userId, userId));
  return stateFromColumn(column);
}

/** Текущее состояние туториала. Запись создаётся при первом обращении. */
export async function getTutorialState(db: Db, userId: string, now: Date = new Date()): Promise<TutorialState> {
  const [row] = await db
    .select({ step: tutorialProgress.step })
    .from(tutorialProgress)
    .where(eq(tutorialProgress.userId, userId))
    .limit(1);

  if (!row) {
    await db.insert(tutorialProgress).values({ userId, step: FIRST_STEP }).onConflictDoNothing();
    return catchUp(db, userId, FIRST_STEP, now);
  }
  if (!isTutorialStep(row.step)) return stateFromColumn(row.step as TutorialColumn);
  return catchUp(db, userId, row.step, now);
}

/**
 * Двигает туториал на действие игрока. Чужое действие (постройка не того типа,
 * корабль до верфи) ничего не меняет — подсказка просто остаётся на месте.
 */
export async function tutorialSignal(
  db: Db,
  userId: string,
  signal: TutorialSignal,
  now: Date = new Date(),
): Promise<TutorialState> {
  const current = await getTutorialState(db, userId, now);
  if (current.step === null) return current;

  const next = advanceTutorial(current.step, signal);
  if (next === current.step) return current;

  const column = columnFromStep(next);
  await db
    .update(tutorialProgress)
    .set({ step: column, updatedAt: now, finishedAt: next === null ? now : null })
    .where(eq(tutorialProgress.userId, userId));

  // Событие пишем для закрытого шага: так воронка считает дошедших до каждого шага.
  await trackEvent(db, userId, tutorialEventName(current.step), now);
  return stateFromColumn(column);
}

/** Пропустить туториал целиком. Повторный вызов ничего не ломает. */
export async function skipTutorial(db: Db, userId: string, now: Date = new Date()): Promise<TutorialState> {
  await db
    .insert(tutorialProgress)
    .values({ userId, step: TUTORIAL_SKIPPED, finishedAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: tutorialProgress.userId,
      set: { step: TUTORIAL_SKIPPED, finishedAt: now, updatedAt: now },
    });
  return stateFromColumn(TUTORIAL_SKIPPED);
}
