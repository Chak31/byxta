import { check } from "./check";
import { getIsland } from "../src/island";
import { buildableSetOf, sitingProblem } from "../src/siting";
import { waterDepth, SHALLOW_BAND } from "../src/island";
import type { BuildingShape } from "../src/buildingKinds";
import { footprintCells } from "../src/placement";

/*
 * Правила размещения: вода, край острова, угол не считается.
 * Эти же функции использует сервер — проверка здесь защищает от расхождения.
 */

const SIZE = 40;
const spec = getIsland("classic");
const buildable = buildableSetOf(SIZE, spec);
const ONE: BuildingShape = { along: 1, across: 1 };
const SHIPYARD: BuildingShape = { along: 3, across: 2 };
const PORT: BuildingShape = { along: 2, across: 2 };

// Первая позиция у берега, где порт проходит по всем правилам.
let portSpot: { i: number; j: number; rot: 0 | 1 | 2 | 3 } | null = null;
search: for (let j = 0; j < SIZE && !portSpot; j++) {
  for (let i = 0; i < SIZE && !portSpot; i++) {
    for (const rot of [0, 1, 2, 3] as const) {
      if (sitingProblem({ anchor: { i, j }, rot, shape: PORT, needsWater: true, size: SIZE, spec, buildable }) === null) {
        portSpot = { i, j, rot };
        break search;
      }
    }
  }
}

// Центр острова — суша.
check("центр острова — суша", buildable.has("20,20"));

// Край карты — за пределами острова.
check("клетка за краем карты отклоняется",
  sitingProblem({ anchor: { i: 40, j: 20 }, rot: 0, shape: ONE, needsWater: false, size: SIZE, spec, buildable }) === "out_of_bounds");

// Вода в углу острова — не под застройку.
check("вода не застраивается",
  sitingProblem({ anchor: { i: 0, j: 0 }, rot: 0, shape: ONE, needsWater: false, size: SIZE, spec, buildable }) === "not_buildable");

// Верфь в центре — нужна вода.
check("верфь в центре: нужна вода",
  sitingProblem({ anchor: { i: 20, j: 20 }, rot: 0, shape: SHIPYARD, needsWater: true, size: SIZE, spec, buildable }) === "needs_water");

// Верфь у воды — проходит. Ищем такую клетку перебором, как и сервер.
let found: { i: number; j: number; rot: 0 | 1 | 2 | 3 } | null = null;
outer: for (let j = 0; j < SIZE; j++) {
  for (let i = 0; i < SIZE; i++) {
    for (const rot of [0, 1, 2, 3] as const) {
      if (sitingProblem({ anchor: { i, j }, rot, shape: SHIPYARD, needsWater: true, size: SIZE, spec, buildable }) === null) {
        found = { i, j, rot };
        break outer;
      }
    }
  }
}
check("верфь у воды находится", found !== null);

// Глубина: в центре суша (отрицательная), у края карты — вода.
check("центр острова — суша по глубине", waterDepth(20, 20, SIZE, spec) < 0);
check("край карты — вода по глубине", waterDepth(0, 0, SIZE, spec) > 0);
check("полоса мелководья задана", SHALLOW_BAND > 0);

// Порт полностью на суше — отказ: половина клеток должна быть в воде.
check("порт в глубине острова: нужна вода",
  sitingProblem({ anchor: { i: 20, j: 20 }, rot: 0, shape: PORT, needsWater: true, size: SIZE, spec, buildable }) === "needs_water");

// Порт на глубокой воде — отказ: там уже открытое море.
check("порт на глубине: слишком глубоко",
  sitingProblem({ anchor: { i: 0, j: 0 }, rot: 0, shape: PORT, needsWater: true, size: SIZE, spec, buildable }) === "too_deep");

// Порт у берега — проходит и у него есть клетки в воде.
check("порт у берега ставится", portSpot !== null);
if (portSpot) {
  const cells = footprintCells({ i: portSpot.i, j: portSpot.j }, portSpot.rot, PORT);
  const wet = cells.filter((c) => waterDepth(c.i, c.j, SIZE, spec) > 0).length;
  check(`у порта не меньше половины клеток в воде (${wet} из ${cells.length})`, wet * 2 >= cells.length && wet > 0);
}

// Обычное здание на воду не ставится, как и раньше: вода не застраивается.
check("обычное здание на воду не ставится",
  sitingProblem({ anchor: { i: 0, j: 0 }, rot: 0, shape: ONE, needsWater: false, size: SIZE, spec, buildable }) === "not_buildable");

// Правило одно и то же для клиента и сервера: сервер импортирует те же функции.
check("buildableSetOf не пустой", buildable.size > 100);
