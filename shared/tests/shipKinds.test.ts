import { check } from "./check";
import { getIsland, waterDepth } from "../src/island";
import {
  berthPoint,
  isDeepEnough,
  layOutFleet,
  nearestWater,
  yawAwayFromShore,
} from "../src/berth";
import {
  SHIP_DEFS,
  SHIP_KINDS,
  fleetLimitFor,
  isShipKind,
  shipBuildSeconds,
  shipCost,
  shipDefOf,
  shipRefund,
} from "../src/shipKinds";

/*
 * Корабли: конфиг и расстановка у причала.
 * Числа сверяются с docs/ships.md — если разойдутся, тест упадёт.
 */

const SIZE = 40;
const spec = getIsland("classic");

// --- конфиг ---

check("известен один вид корабля", SHIP_KINDS.length === 1);
check("шлюп описан", shipDefOf("sloop") !== null);
check("неизвестный вид не описан", shipDefOf("galleon") === null);
check("isShipKind на шлюпе", isShipKind("sloop"));
check("isShipKind на мусоре", !isShipKind("decor_palm"));
check("каталог совпадает с видами", SHIP_DEFS.length === SHIP_KINDS.length);

const sloop = shipDefOf("sloop")!;
check("шлюп открывается на 3 уровне ратуши", sloop.unlockAt === 3);
check("шлюп строится 5 минут", sloop.buildSeconds === 300);
check("у шлюпа есть трюм", sloop.cargo > 0);
check("у шлюпа есть прочность", sloop.hp > 0);
check("у шлюпа есть слоты экипажа", sloop.crewSlots > 0);
check("у шлюпа есть цена в дереве", (sloop.cost.wood ?? 0) > 0);

// --- лимиты флота ---

check("до верфи флот не разрешён", fleetLimitFor(0) === 0);
check("на 2 уровне ратуши флот не разрешён", fleetLimitFor(2) === 0);
check("на 3 уровне — один корабль", fleetLimitFor(3) === 1);
check("на 5 уровне — два", fleetLimitFor(5) === 2);
check("на 7 уровне — три", fleetLimitFor(7) === 3);
check("лимит не падает с уровнем", fleetLimitFor(15) >= fleetLimitFor(12));
check("на 30 уровне лимит максимальный", fleetLimitFor(30) === 6);

// --- время и стоимость ---

check("время постройки без бонуса — 300", shipBuildSeconds("sloop") === 300);
check("исследование −10% даёт 270 секунд", shipBuildSeconds("sloop", 0.9) === 270);
check("время неизвестного вида — 0", shipBuildSeconds("galleon") === 0);

const plain = shipCost("sloop");
check("цена шлюпа округлена до 10", (plain.wood ?? 0) % 10 === 0);
check("дорогой остров повышает цену", (shipCost("sloop", 1.1).wood ?? 0) >= (plain.wood ?? 0));
check("цена неизвестного вида пуста", Object.keys(shipCost("galleon")).length === 0);

const refund = shipRefund("sloop");
check("отмена возвращает часть дерева", (refund.wood ?? 0) > 0);
check("возврат меньше цены", (refund.wood ?? 0) < (plain.wood ?? 0));

// --- вода и причал ---

check("центр острова — суша, не вода", !isDeepEnough(20, 20, SIZE, spec));
check("глубокая вода далеко от центра есть", nearestWater({ i: 20, j: 20 }, SIZE, spec) !== null);

// Угол острова заведомо в воде.
const openWater = nearestWater({ i: 1, j: 1 }, SIZE, spec);
check("у края карты вода находится", openWater !== null);
check("найденная клетка действительно глубокая", openWater !== null && isDeepEnough(openWater.i, openWater.j, SIZE, spec));

const yaw = yawAwayFromShore({ i: 20, j: 20 }, SIZE, spec);
check("поворот — конечное число", Number.isFinite(yaw));

// Причал от верфи: порта нет.
const fromYard = berthPoint({ portCells: [], shipyardCells: [{ i: 20, j: 20 }] }, SIZE, spec);
check("без порта причалом служит верфь", fromYard !== null);
check("причал стоит в воде", fromYard !== null && waterDepth(
  Math.floor(fromYard.i),
  Math.floor(fromYard.j),
  SIZE,
  spec,
) > 0);

// Без зданий причала нет.
check("без порта и верфи причала нет", berthPoint({ portCells: [], shipyardCells: [] }, SIZE, spec) === null);

// --- раскладка флота ---

const one = layOutFleet(fromYard!, 1, SIZE, spec);
check("один корабль — одна точка", one.length === 1);
check("корабль стоит там же, где причал", one[0]!.i === fromYard!.i && one[0]!.j === fromYard!.j);

const none = layOutFleet(fromYard!, 0, SIZE, spec);
check("ноль кораблей — пустой список", none.length === 0);

const three = layOutFleet(fromYard!, 3, SIZE, spec);
check("три корабля — три точки", three.length === 3);
check(
  "корабли не стоят в одной точке",
  three.every((s, idx) => three.every((o, jdx) => idx === jdx || Math.hypot(s.i - o.i, s.j - o.j) > 0.5)),
);
check(
  "все корабли в воде",
  three.every((s) => waterDepth(Math.floor(s.i), Math.floor(s.j), SIZE, spec) > 0),
);
