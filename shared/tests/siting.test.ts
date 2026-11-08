import { check } from "./check";
import { getIsland } from "../src/island";
import { buildableSetOf, sitingProblem, touchesWater } from "../src/siting";
import type { BuildingShape } from "../src/buildingKinds";

/*
 * Правила размещения: вода, край острова, угол не считается.
 * Эти же функции использует сервер — проверка здесь защищает от расхождения.
 */

const SIZE = 40;
const spec = getIsland("classic");
const buildable = buildableSetOf(SIZE, spec);
const ONE: BuildingShape = { along: 1, across: 1 };
const SHIPYARD: BuildingShape = { along: 3, across: 2 };

// Центр острова — суша.
check("центр острова — суша", buildable.has("20,20"));

// Край карты — за пределами острова.
check("клетка за краем карты отклоняется",
  sitingProblem({ anchor: { i: 40, j: 20 }, rot: 0, shape: ONE, needsWater: false, size: SIZE, buildable }) === "out_of_bounds");

// Вода в углу острова — не под застройку.
check("вода не застраивается",
  sitingProblem({ anchor: { i: 0, j: 0 }, rot: 0, shape: ONE, needsWater: false, size: SIZE, buildable }) === "not_buildable");

// Верфь в центре — нужна вода.
check("верфь в центре: нужна вода",
  sitingProblem({ anchor: { i: 20, j: 20 }, rot: 0, shape: SHIPYARD, needsWater: true, size: SIZE, buildable }) === "needs_water");

// Верфь у воды — проходит. Ищем такую клетку перебором, как и сервер.
let found: { i: number; j: number; rot: 0 | 1 | 2 | 3 } | null = null;
outer: for (let j = 0; j < SIZE; j++) {
  for (let i = 0; i < SIZE; i++) {
    for (const rot of [0, 1, 2, 3] as const) {
      if (sitingProblem({ anchor: { i, j }, rot, shape: SHIPYARD, needsWater: true, size: SIZE, buildable }) === null) {
        found = { i, j, rot };
        break outer;
      }
    }
  }
}
check("верфь у воды находится", found !== null);

// Угол не считается: форма, касающаяся воды только углом, не у воды.
// Одноклеточная постройка на суше, у которой все соседи суша — не у воды.
check("клетка внутри суши не у воды",
  !touchesWater({ i: 20, j: 20 }, 0, ONE, SIZE, buildable));

// Одноклеточная у самого края острова — у воды.
const edgeCell = [...buildable].map((k) => k.split(",").map(Number) as [number, number])
  .find(([i, j]) => !buildable.has(`${i + 1},${j}`) && buildable.has(`${i},${j}`));
check("клетка у кромки острова — у воды",
  edgeCell !== undefined && touchesWater({ i: edgeCell[0], j: edgeCell[1] }, 0, ONE, SIZE, buildable));

// Правило одно и то же для клиента и сервера: сервер импортирует те же функции.
check("buildableSetOf не пустой", buildable.size > 100);
