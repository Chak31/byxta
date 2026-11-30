import { describe, expect, it } from "vitest";
import {
  TUTORIAL_DONE,
  TUTORIAL_SKIPPED,
  TUTORIAL_STEPS,
  advanceTutorial,
  columnFromStep,
  isTutorialStep,
  nextStep,
  reconcileTutorial,
  stateFromColumn,
  stepIndex,
  stepSatisfiedBy,
  tutorialEventName,
  type TutorialSignal,
} from "../src/tutorial";
import { TUTORIAL_FUNNEL_STEPS, computeStepTable } from "../src/analytics";

/*
 * Правила туториала-капитана (этап 1.8).
 *
 * Здесь проверяется только логика переходов: шаг закрывается своим действием, чужое
 * действие ничего не меняет, последний шаг закрывает туториал. Сервер и клиент используют
 * эти же функции, поэтому расхождение «подсказка говорит одно, а сервер считает другое»
 * ловится тут.
 */

const island: TutorialSignal = { type: "island_chosen" };
const townhall: TutorialSignal = { type: "building_placed", kind: "townhall" };
const warehouse: TutorialSignal = { type: "building_placed", kind: "warehouse" };
const shipyard: TutorialSignal = { type: "building_placed", kind: "shipyard" };
const ship: TutorialSignal = { type: "ship_ordered" };
const claim: TutorialSignal = { type: "contract_claimed" };

describe("шаги туториала", () => {
  it("объявлены в порядке прохождения и без повторов", () => {
    expect(TUTORIAL_STEPS).toEqual([
      "choose_island",
      "build_townhall",
      "build_warehouse",
      "build_shipyard",
      "build_ship",
      "claim_contract",
    ]);
    expect(new Set(TUTORIAL_STEPS).size).toBe(TUTORIAL_STEPS.length);
  });

  it("stepIndex и nextStep идут по порядку, последний шаг ведёт в null", () => {
    expect(stepIndex("choose_island")).toBe(0);
    expect(stepIndex("claim_contract")).toBe(TUTORIAL_STEPS.length - 1);
    expect(nextStep("build_townhall")).toBe("build_warehouse");
    expect(nextStep("build_warehouse")).toBe("build_shipyard");
    expect(nextStep("claim_contract")).toBeNull();
  });

  it("служебные значения не считаются шагами", () => {
    expect(isTutorialStep("build_ship")).toBe(true);
    expect(isTutorialStep(TUTORIAL_DONE)).toBe(false);
    expect(isTutorialStep(TUTORIAL_SKIPPED)).toBe(false);
    expect(isTutorialStep("")).toBe(false);
    expect(isTutorialStep(null)).toBe(false);
    expect(isTutorialStep(7)).toBe(false);
  });
});

describe("какое действие закрывает шаг", () => {
  it("выбор острова закрывает только первый шаг", () => {
    expect(stepSatisfiedBy("choose_island", island)).toBe(true);
    expect(stepSatisfiedBy("build_townhall", island)).toBe(false);
    expect(stepSatisfiedBy("build_warehouse", island)).toBe(false);
  });

  it("нужна именно та постройка, а не любая", () => {
    expect(stepSatisfiedBy("build_townhall", townhall)).toBe(true);
    expect(stepSatisfiedBy("build_townhall", warehouse)).toBe(false);
    expect(stepSatisfiedBy("build_warehouse", warehouse)).toBe(true);
    expect(stepSatisfiedBy("build_warehouse", townhall)).toBe(false);
    expect(stepSatisfiedBy("build_warehouse", shipyard)).toBe(false);
    expect(stepSatisfiedBy("build_shipyard", shipyard)).toBe(true);
    expect(stepSatisfiedBy("build_shipyard", warehouse)).toBe(false);
  });

  it("постройка не закрывает шаги про корабль и награду", () => {
    expect(stepSatisfiedBy("build_ship", warehouse)).toBe(false);
    expect(stepSatisfiedBy("claim_contract", ship)).toBe(false);
    expect(stepSatisfiedBy("build_ship", ship)).toBe(true);
    expect(stepSatisfiedBy("claim_contract", claim)).toBe(true);
  });
});

describe("advanceTutorial", () => {
  it("чужое действие оставляет шаг на месте", () => {
    expect(advanceTutorial("build_shipyard", warehouse)).toBe("build_shipyard");
    expect(advanceTutorial("choose_island", ship)).toBe("choose_island");
  });

  it("своё действие двигает ровно на один шаг", () => {
    expect(advanceTutorial("choose_island", island)).toBe("build_townhall");
    expect(advanceTutorial("build_townhall", townhall)).toBe("build_warehouse");
    expect(advanceTutorial("build_warehouse", warehouse)).toBe("build_shipyard");
  });

  it("закрытый туториал (null) больше не двигается", () => {
    for (const signal of [island, townhall, warehouse, shipyard, ship, claim]) {
      expect(advanceTutorial(null, signal)).toBeNull();
    }
  });

  it("последний шаг закрывает туториал", () => {
    expect(advanceTutorial("claim_contract", claim)).toBeNull();
  });
});

describe("reconcileTutorial", () => {
  it("догоняет сразу несколько сделанных шагов", () => {
    expect(reconcileTutorial("choose_island", [island, townhall, warehouse, shipyard])).toBe("build_ship");
  });

  it("останавливается на первом невыполненном действии", () => {
    expect(reconcileTutorial("choose_island", [island, shipyard])).toBe("build_townhall");
    expect(reconcileTutorial("choose_island", [island, townhall, shipyard])).toBe("build_warehouse");
  });

  it("без сигналов состояние не меняется", () => {
    expect(reconcileTutorial("build_ship", [])).toBe("build_ship");
    expect(reconcileTutorial(null, [])).toBeNull();
  });

  it("полный набор действий доводит до конца", () => {
    expect(reconcileTutorial("choose_island", [island, townhall, warehouse, shipyard, ship, claim])).toBeNull();
  });
});

describe("состояние и колонка", () => {
  it("шаг — это не done и не skipped", () => {
    expect(stateFromColumn("build_ship")).toEqual({ step: "build_ship", done: false, skipped: false });
  });

  it("done — пройден по-настоящему, skipped — пропущен", () => {
    expect(stateFromColumn(TUTORIAL_DONE)).toEqual({ step: null, done: true, skipped: false });
    expect(stateFromColumn(TUTORIAL_SKIPPED)).toEqual({ step: null, done: false, skipped: true });
  });

  it("columnFromStep и stateFromColumn согласованы туда и обратно", () => {
    for (const step of TUTORIAL_STEPS) {
      expect(columnFromStep(step)).toBe(step);
      expect(stateFromColumn(columnFromStep(step))).toEqual({ step, done: false, skipped: false });
    }
    expect(columnFromStep(null)).toBe(TUTORIAL_DONE);
  });

  it("у закрытого туториала нет текущего шага", () => {
    expect(stateFromColumn(TUTORIAL_DONE).step).toBeNull();
    expect(stateFromColumn(TUTORIAL_SKIPPED).step).toBeNull();
  });
});

describe("воронка туториала", () => {
  it("на каждый шаг есть событие аналитики, и лишних событий нет", () => {
    const fromSteps = TUTORIAL_STEPS.map(tutorialEventName);
    expect([...TUTORIAL_FUNNEL_STEPS]).toEqual(["registered", ...fromSteps]);
  });

  it("имя события — tutorial_ плюс шаг", () => {
    expect(tutorialEventName("choose_island")).toBe("tutorial_choose_island");
    expect(tutorialEventName("claim_contract")).toBe("tutorial_claim_contract");
  });

  it("доли считаются от предыдущего шага и от регистраций", () => {
    const rows = computeStepTable(TUTORIAL_FUNNEL_STEPS, {
      registered: 200,
      tutorial_choose_island: 160,
      tutorial_build_townhall: 80,
    });
    expect(rows.map((r) => r.step)).toEqual([...TUTORIAL_FUNNEL_STEPS]);
    expect(rows[0].users).toBe(200);
    expect(rows[0].fromPrevious).toBeNull();
    expect(rows[1].fromStart).toBeCloseTo(0.8);
    expect(rows[2].fromPrevious).toBeCloseTo(0.5);
    expect(rows[3].users).toBe(0);
    expect(rows[3].fromPrevious).toBe(0);
  });
});
