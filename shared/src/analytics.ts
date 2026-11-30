/**
 * События воронки новичка (этап 1.10).
 *
 * Серверные события пишутся в местах, где действие уже произошло: регистрация, выбор острова,
 * первая постройка, первый корабль, первый выполненный контракт. Клиентские приходят через
 * POST /analytics/events: вход в сеанс и выход из игры.
 */
export const SERVER_EVENTS = [
  "registered",
  "island_chosen",
  "first_building",
  "first_ship",
  "contract_completed",
  // Шаги туториала (этап 1.8): событие пишется в момент, когда шаг закрыт.
  "tutorial_choose_island",
  "tutorial_build_townhall",
  "tutorial_build_warehouse",
  "tutorial_build_shipyard",
  "tutorial_build_ship",
  "tutorial_claim_contract",
] as const;

export const CLIENT_EVENTS = ["session_start", "exit"] as const;

export type ServerEvent = (typeof SERVER_EVENTS)[number];
export type ClientEvent = (typeof CLIENT_EVENTS)[number];
export type AnalyticsEvent = ServerEvent | ClientEvent;

/** Шаги воронки по порядку. returned_next_day считается отдельно: это вход в игру в другой день. */
export const FUNNEL_STEPS = [
  "registered",
  "island_chosen",
  "first_building",
  "first_ship",
  "contract_completed",
  "returned_next_day",
] as const;

export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/**
 * Воронка по шагам туториала-капитана (этап 1.8). Отдельно от общей: здесь видно,
 * на каком именно шаге подсказки новички отваливаются.
 */
export const TUTORIAL_FUNNEL_STEPS = [
  "registered",
  "tutorial_choose_island",
  "tutorial_build_townhall",
  "tutorial_build_warehouse",
  "tutorial_build_shipyard",
  "tutorial_build_ship",
  "tutorial_claim_contract",
] as const;

export type TutorialFunnelStep = (typeof TUTORIAL_FUNNEL_STEPS)[number];

export interface FunnelRow {
  step: FunnelStep;
  users: number;
  /** Доля от предыдущего шага, 0..1. Для первого шага null. */
  fromPrevious: number | null;
  /** Доля от регистраций когорты, 0..1. */
  fromStart: number;
}

export function isClientEvent(value: unknown): value is ClientEvent {
  return typeof value === "string" && (CLIENT_EVENTS as readonly string[]).includes(value);
}

/**
 * Собирает таблицу воронки из числа уникальных игроков на каждом шаге.
 * Шаг без игроков даёт 0, а не NaN, даже когда предыдущий шаг пуст.
 */
export function computeFunnel(counts: Partial<Record<FunnelStep, number>>): FunnelRow[] {
  return computeStepTable(FUNNEL_STEPS, counts) as FunnelRow[];
}

/**
 * Общая таблица воронки: любой список шагов в заданном порядке. Неизвестный класс шагов
 * не отличается от пустого, поэтому шаг без игроков даёт 0, а не NaN.
 */
export function computeStepTable(
  steps: readonly string[],
  counts: Partial<Record<string, number>>,
): Array<{ step: string; users: number; fromPrevious: number | null; fromStart: number }> {
  const start = counts.registered ?? 0;
  const rows: Array<{ step: string; users: number; fromPrevious: number | null; fromStart: number }> = [];
  let previous: number | null = null;
  for (const step of steps) {
    const users = counts[step] ?? 0;
    const fromPrevious = previous === null ? null : previous === 0 ? 0 : users / previous;
    const fromStart = start === 0 ? 0 : users / start;
    rows.push({ step, users, fromPrevious, fromStart });
    previous = users;
  }
  return rows;
}
