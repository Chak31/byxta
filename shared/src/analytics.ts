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
  const start = counts.registered ?? 0;
  const rows: FunnelRow[] = [];
  let previous: number | null = null;
  for (const step of FUNNEL_STEPS) {
    const users = counts[step] ?? 0;
    const fromPrevious = previous === null ? null : previous === 0 ? 0 : users / previous;
    const fromStart = start === 0 ? 0 : users / start;
    rows.push({ step, users, fromPrevious, fromStart });
    previous = users;
  }
  return rows;
}
