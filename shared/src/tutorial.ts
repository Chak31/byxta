/**
 * Туториал-капитан (этап 1.8).
 *
 * Пять шагов от первого острова до первой награды. Шаг закрывается игровым событием,
 * а не кнопкой «далее»: сервер двигает прогресс только когда действие реально произошло.
 * Состояние живёт на сервере, поэтому туториал продолжается в новой вкладке и на другом
 * устройстве. Шаг всегда можно пропустить — интерфейс при этом не блокируется.
 */
import type { BuildingKind } from "./buildingKinds";

export const TUTORIAL_STEPS = [
  "choose_island",
  "build_warehouse",
  "build_shipyard",
  "build_ship",
  "claim_contract",
] as const;

export type TutorialStep = (typeof TUTORIAL_STEPS)[number];

/** Значения колонки step, кроме самих шагов: туториал закончен или пропущен. */
export const TUTORIAL_DONE = "done";
export const TUTORIAL_SKIPPED = "skipped";

export type TutorialColumn = TutorialStep | typeof TUTORIAL_DONE | typeof TUTORIAL_SKIPPED;

export interface TutorialState {
  /** Текущий шаг. null — туториал закончен или пропущен: подсказок больше нет. */
  step: TutorialStep | null;
  /** Все шаги пройдены по-настоящему (не пропуском). */
  done: boolean;
  skipped: boolean;
}

/** Действие игрока, которым закрывается шаг. */
export type TutorialSignal =
  | { type: "island_chosen" }
  | { type: "building_placed"; kind: BuildingKind }
  | { type: "ship_ordered" }
  | { type: "contract_claimed" };

export function isTutorialStep(value: unknown): value is TutorialStep {
  return typeof value === "string" && (TUTORIAL_STEPS as readonly string[]).includes(value);
}

export function stepIndex(step: TutorialStep): number {
  return TUTORIAL_STEPS.indexOf(step);
}

/** Следующий шаг или null, если текущий был последним. */
export function nextStep(step: TutorialStep): TutorialStep | null {
  return TUTORIAL_STEPS[stepIndex(step) + 1] ?? null;
}

/** Закрывает ли действие именно этот шаг. Порядок шагов строгий, поэтому совпадение точное. */
export function stepSatisfiedBy(step: TutorialStep, signal: TutorialSignal): boolean {
  switch (step) {
    case "choose_island":
      return signal.type === "island_chosen";
    case "build_warehouse":
      return signal.type === "building_placed" && signal.kind === "warehouse";
    case "build_shipyard":
      return signal.type === "building_placed" && signal.kind === "shipyard";
    case "build_ship":
      return signal.type === "ship_ordered";
    case "claim_contract":
      return signal.type === "contract_claimed";
  }
}

/**
 * Двигает туториал на одно действие. Чужое или уже пройденное действие ничего не меняет:
 * игрок может строить что угодно, подсказка просто останется на месте.
 */
export function advanceTutorial(step: TutorialStep | null, signal: TutorialSignal): TutorialStep | null {
  if (step === null) return null;
  if (!stepSatisfiedBy(step, signal)) return step;
  return nextStep(step);
}

/**
 * Догоняет туториал по уже сделанному: нужно новым игрокам старых версий и при первом
 * открытии, когда действия успели произойти раньше, чем появилась запись прогресса.
 * Сигналы передаются в порядке шагов.
 */
export function reconcileTutorial(step: TutorialStep | null, signals: readonly TutorialSignal[]): TutorialStep | null {
  let current = step;
  for (const signal of signals) current = advanceTutorial(current, signal);
  return current;
}

/** Имя серверного события аналитики для закрытого шага. */
export function tutorialEventName(step: TutorialStep): `tutorial_${TutorialStep}` {
  return `tutorial_${step}`;
}

/** Состояние из значения колонки. */
export function stateFromColumn(value: TutorialColumn): TutorialState {
  if (value === TUTORIAL_DONE) return { step: null, done: true, skipped: false };
  if (value === TUTORIAL_SKIPPED) return { step: null, done: false, skipped: true };
  return { step: value, done: false, skipped: false };
}

/** Обратное преобразование: что записать в колонку после шага. */
export function columnFromStep(step: TutorialStep | null): TutorialColumn {
  return step ?? TUTORIAL_DONE;
}
