import { check } from "./check";
import { getIsland } from "../src/island";
import { footprintCells, Layout, type Rotation } from "../src/placement";
import {
  BUILDING_DEFS,
  BUILDING_KINDS,
  DECOR_PRICES,
  isDecor,
  type DecorKind,
  buildSeconds,
  costFor,
  isUnlocked,
  maxCountFor,
  shapeCells,
  shapeOf,
  storageLimit,
} from "../src/buildingKinds";
import { researchEffects, storageLimitBonus, storageBonusPercent } from "../src/research";

/*
 * Конфиг зданий: формы, лимиты, уровни, время, стоимость.
 * Числа сверяются с docs/buildings.md — если разойдутся, тест упадёт.
 */

const SIZE = 40;
const spec = getIsland("classic");
const key = (cells: { i: number; j: number }[]) =>
  cells
    .map((c) => `${c.i},${c.j}`)
    .sort()
    .join(" ");

const townhall = BUILDING_DEFS.townhall.shape;
const warehouse = BUILDING_DEFS.warehouse.shape;
const shipyard = BUILDING_DEFS.shipyard.shape;
const tower = BUILDING_DEFS.tower.shape;
const fort = BUILDING_DEFS.fort.shape;

// --- формы ---

check("ратуша 3×3", shapeCells(townhall) === 9);
check("склад 2×2", shapeCells(warehouse) === 4);
check("верфь 3×2", shapeCells(shipyard) === 6);
check("башня 1×1", shapeCells(tower) === 1);
check("форт 3×3", shapeCells(fort) === 9);
check("маяк 1×1", shapeCells(BUILDING_DEFS.lighthouse.shape) === 1);
check("порт 2×2", shapeCells(BUILDING_DEFS.port.shape) === 4);

check("у каждого вида есть описание", BUILDING_KINDS.every((k) => BUILDING_DEFS[k] !== undefined));

// Старые виды остались в данных: они должны получать форму, а не падать.
check("старый дом получает форму", shapeOf("house").along === 2);
check("старый причал получает форму", shapeOf("dock").along === 3);
check("неизвестный вид не падает", shapeOf("castle").along > 0);

// --- требование воды ---

check("верфь требует воду", BUILDING_DEFS.shipyard.needsWater);
check("порт требует воду", BUILDING_DEFS.port.needsWater);
check("ратуша не требует воду", !BUILDING_DEFS.townhall.needsWater);
check("башня не требует воду", !BUILDING_DEFS.tower.needsWater);

// --- убирать можно только маяк и декор ---

const removable = BUILDING_KINDS.filter((k) => BUILDING_DEFS[k].removable);
// Маяк и три вида декора.
check("убирать можно пять видов", removable.length === 5);
check("убирать можно маяк", removable.includes("lighthouse"));
check("убирать можно пальму", removable.includes("decor_palm"));
check("убирать можно статую", removable.includes("decor_statue"));
check("убирать можно фонтан", removable.includes("decor_fountain"));
check("убирать можно фонарь", removable.includes("decor_lamp"));
check("убирать можно фонарь", removable.includes("decor_lamp"));
check("ратушу убирать нельзя", !BUILDING_DEFS.townhall.removable);

// --- лимиты количества ---

check("ратуша одна", maxCountFor("townhall", 30) === 1);
check("склад один", maxCountFor("warehouse", 30) === 1);
check("маяков два", maxCountFor("lighthouse", 30) === 2);
check("портов три", maxCountFor("port", 30) === 3);
check("верфь одна", maxCountFor("shipyard", 30) === 1);
check("пальмы не ограничены", maxCountFor("decor_palm", 30) === Number.POSITIVE_INFINITY);

// Башни: ступени 5→2, 8→3, 10→5, 12→7, 14→8
check("башен на 4 уровне ратуши нет", maxCountFor("tower", 4) === 0);
check("башен на 5 уровне две", maxCountFor("tower", 5) === 2);
check("башен на 8 уровне три", maxCountFor("tower", 8) === 3);
check("башен на 10 уровне пять", maxCountFor("tower", 10) === 5);
check("башен на 12 уровне семь", maxCountFor("tower", 12) === 7);
check("башен на 14 уровне восемь", maxCountFor("tower", 14) === 8);
check("башен на 30 уровне восемь", maxCountFor("tower", 30) === 8);

check("батарей на 6 уровне одна", maxCountFor("battery", 6) === 1);
check("батарей на 30 уровне четыре", maxCountFor("battery", 30) === 4);
check("мортир на 7 уровне одна", maxCountFor("mortar", 7) === 1);
check("мортир на 30 уровне три", maxCountFor("mortar", 30) === 3);
check("форт только с 15", maxCountFor("fort", 14) === 0 && maxCountFor("fort", 15) === 1);

// --- открытия по уровню ратуши ---

check("ратуша открыта с начала", isUnlocked("townhall", 1));
check("склад открыт с начала", isUnlocked("warehouse", 1));
check("маяк закрыт на 1 уровне", !isUnlocked("lighthouse", 1));
check("маяк открыт на 2", isUnlocked("lighthouse", 2));
// Верфь открыта сразу с ратушей 1 ур.: иначе первый корабль в первую сессию недостижим.
check("верфь открыта с 1 уровня ратуши", isUnlocked("shipyard", 1));
check("на 3 уровне верфь больше не открывается", isUnlocked("shipyard", 3));
check("таверна на 4", isUnlocked("tavern", 4) && !isUnlocked("tavern", 3));
check("порт на 5", isUnlocked("port", 5) && !isUnlocked("port", 4));
check("башня на 5", isUnlocked("tower", 5));
check("батарея на 6", isUnlocked("battery", 6) && !isUnlocked("battery", 5));
check("мортира на 7", isUnlocked("mortar", 7));
check("адмиралтейство на 8", isUnlocked("admiralty", 8) && !isUnlocked("admiralty", 7));
check("форт на 15", isUnlocked("fort", 15) && !isUnlocked("fort", 14));

// --- время: опорные точки из документа ---

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

check("10 уровень — 30 минут", Math.abs(buildSeconds("tavern", 10) - 30 * MIN) <= 1);
check("15 уровень — 3,5 часа", Math.abs(buildSeconds("tavern", 15) - 3.5 * HOUR) <= 1);
check("20 уровень — 28 часов", Math.abs(buildSeconds("tavern", 20) - 28 * HOUR) <= 1);
check("25 уровень — 7 суток", Math.abs(buildSeconds("tavern", 25) - 7 * DAY) <= 1);
check("30 уровень — 14 суток", Math.abs(buildSeconds("tavern", 30) - 14 * DAY) <= 1);
check("первый уровень — 10 секунд", buildSeconds("tavern", 1) === 10);

// Время только растёт.
check(
  "время растёт с уровнем",
  Array.from({ length: 29 }, (_, i) => buildSeconds("tavern", i + 2) > buildSeconds("tavern", i + 1)).every(Boolean),
);

// Ратуша в 2,5 раза дольше обычного здания.
check(
  "ратуша дольше обычного здания",
  Math.abs(buildSeconds("townhall", 20) / buildSeconds("tavern", 20) - 2.5) < 0.01,
);

// Оборона по своей кривой: башня 15 около 22 часов.
check("башня 15 — около 22 часов", Math.abs(buildSeconds("tower", 15) / HOUR - 22.2) < 0.5);
check("форт 15 — около 4,6 суток", Math.abs(buildSeconds("fort", 15) / DAY - 4.6) < 0.2);
check("башня растёт быстрее обычной кривой", buildSeconds("tower", 15) / buildSeconds("tower", 1) > 1000);

// --- склад ---

// Склад растёт на 22% за уровень при цене 19%: улучшение всегда влезает в лимит.
check("склад 1 уровня — 600", storageLimit(1) === 600);
check("склад 10 уровня — около 3590", Math.abs(storageLimit(10) - 3590) < 100);
check("склад растёт", storageLimit(20) > storageLimit(10));
check("склад 30 уровня — около 191 680", Math.abs(storageLimit(30) - 191680) < 1000);

// --- стоимость ---

check("склад 1 уровня стоит дерево и ткань", costFor("warehouse", 1).wood === 100);
check("стоимость растёт", (costFor("warehouse", 10).wood ?? 0) > (costFor("warehouse", 1).wood ?? 0));
check("округление до 10", (costFor("warehouse", 10).wood ?? 0) % 10 === 0);
check("бонус острова дороже", (costFor("warehouse", 5, 1.1).wood ?? 0) > (costFor("warehouse", 5).wood ?? 0));
check("у пальмы цены постройки нет", Object.keys(costFor("decor_palm", 1)).length === 0);

// --- формы при повороте ---

{
  const anchor = { i: 20, j: 20 };
  check("башня — одна клетка при любом повороте",
    [0, 1, 2, 3].every((r) => footprintCells(anchor, r as Rotation, tower).length === 1));

  check("ратуша 3×3 — девять клеток",
    footprintCells(anchor, 0, townhall).length === 9);

  check("верфь вдоль +i — шесть клеток",
    key(footprintCells(anchor, 0, shipyard)) ===
      key([
        { i: 20, j: 20 }, { i: 21, j: 20 }, { i: 22, j: 20 },
        { i: 20, j: 21 }, { i: 21, j: 21 }, { i: 22, j: 21 },
      ]));
}

// --- раскладка с новыми формами ---

{
  const layout = new Layout();
  const hallId = layout.place({ i: 18, j: 18 }, 0, SIZE, spec, townhall);
  check("ратуша ставится", hallId !== null);
  check("место под ратушей занято",
    layout.place({ i: 20, j: 20 }, 0, SIZE, spec, tower) === null);
  check("рядом с ратушей можно ставить",
    layout.place({ i: 21, j: 18 }, 0, SIZE, spec, warehouse) !== null);

  const layout2 = new Layout();
  const t = layout2.place({ i: 20, j: 20 }, 0, SIZE, spec, tower);
  check("башня ставится", t !== null);
  check("рядом с башней можно ставить",
    layout2.place({ i: 21, j: 20 }, 0, SIZE, spec, tower) !== null);
}

// --- сколько клеток займёт полная застройка ---

{
  let total = 0;
  for (const k of BUILDING_KINDS) {
    if (BUILDING_DEFS[k].category === "decor") continue;
    const limit = maxCountFor(k, 30);
    if (Number.isFinite(limit)) total += shapeCells(BUILDING_DEFS[k].shape) * limit;
  }
  // 9+4+2+6+4+12+8+16+12+4+9 = 86 по документу
  check("полная застройка — 86 клеток", total === 86, `получилось ${total}`);
  check("остаётся место под декор", total < 461 / 2);
}

// --- декор покупается в магазине ---

{
  const decor = BUILDING_KINDS.filter((k) => BUILDING_DEFS[k].category === "decor");
  check("видов декора четыре", decor.length === 4, `получилось ${decor.length}`);
  check("у каждого декора есть цена", decor.every((k) => DECOR_PRICES[k as DecorKind] > 0));
  check("декор опознаётся", decor.every((k) => isDecor(k)));
  check("ратуша не декор", !isDecor("townhall"));
  check("декор занимает одну клетку", decor.every((k) => shapeCells(BUILDING_DEFS[k].shape) === 1));
  check("у декора нет уровней", decor.every((k) => BUILDING_DEFS[k].maxLevel === 1));
  check("декор можно убирать", decor.every((k) => BUILDING_DEFS[k].removable));
}

// --- склад ---

check("склад открывается с 1 уровня ратуши", isUnlocked("warehouse", 1) === true);
check("при заложенной ратуше (уровень 0) склад закрыт", isUnlocked("warehouse", 0) === false);
check("склад один", maxCountFor("warehouse", 30) === 1);

// --- исследования: эффекты ---

check("без исследований бонуса склада нет", storageLimitBonus(0) === 1 && storageBonusPercent(0) === 0);
check("ступень 1 «Хранения» даёт +10%", storageBonusPercent(1) === 10);
check("ступень 2 «Хранения» лимит не меняет", storageBonusPercent(2) === 10);
check("ступень 3 «Хранения» даёт +15%", storageBonusPercent(3) === 25);
check("ступень 4 «Хранения» даёт +20%", storageBonusPercent(4) === 45);
check("все ступени «Хранения» дают +45%", storageBonusPercent(5) === 45);

const noResearch = researchEffects({});
check("без исследований все множители — 1", noResearch.shipBuildTime === 1 && noResearch.lighthouseRadius === 1 && noResearch.fleetSpeed === 1 && noResearch.repairCost === 1 && noResearch.crewProvisions === 1);
check("без исследований слотов экипажа 0", noResearch.crewSlots === 0);

const fullShip = researchEffects({ shipbuild: 5 });
check("кораблестроение 1: −10% времени постройки", fullShip.shipBuildTime === 0.9);
check("кораблестроение 2: +1 слот экипажа", fullShip.crewSlots === 1);
check("кораблестроение 3: −15% стоимости ремонта", fullShip.repairCost === 0.85);
check("кораблестроение 4: +10% скорости флотилии", fullShip.fleetSpeed === 1.1);

const scouting1 = researchEffects({ scouting: 1 });
check("разведка 1: +15% радиуса маяка", scouting1.lighthouseRadius === 1.15);

const storage2 = researchEffects({ storage: 2 });
check("хранение 2: −10% расхода провизии", storage2.crewProvisions === 0.9);
