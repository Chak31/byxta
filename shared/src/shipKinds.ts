/**
 * Корабли: виды, характеристики, время постройки и стоимость.
 *
 * Один источник правды для клиента и сервера, как и `buildingKinds.ts`: клиент рисует
 * карточки и списки по этим числам, сервер по ним же проверяет заказ и считает таймер.
 * Расхождение между ними — самая частая причина «на клиенте строится, а сервер отбил».
 *
 * Физика лодки (тяга, осадка, качка) живёт отдельно — в `ship.ts`. Здесь только игровые
 * числа: сколько стоит, сколько строится, сколько везёт и сколько живёт в бою.
 *
 * Полное описание системы: docs/ships.md
 */

import type { Cost, Resource } from "./buildingKinds";

// --- виды ---

export const SHIP_KINDS = ["sloop"] as const;
export type ShipKind = (typeof SHIP_KINDS)[number];

/** Что корабль умеет: пока только перевозка, бой появится в фазе 3. */
export const SHIP_ROLES = ["cargo"] as const;
export type ShipRole = (typeof SHIP_ROLES)[number];

export interface ShipDef {
  kind: ShipKind;
  /** Название для интерфейса. */
  name: string;
  /** Короткое описание: одна строка под названием. */
  about: string;
  role: ShipRole;
  /** Минимальный уровень ратуши, чтобы заказать корабль. */
  unlockAt: number;
  /** Время постройки в секундах, до поправок от исследований. */
  buildSeconds: number;
  /** Стоимость постройки. */
  cost: Cost;
  /** Вместимость трюма: сколько единиц одного ресурса влезает. */
  cargo: number;
  /** Прочность. В фазе 2 не тратится, но хранится, чтобы бой не переделывал схему. */
  hp: number;
  /** Скорость по карте, клеток в минуту. */
  speed: number;
  /** Слотов экипажа без исследований. */
  crewSlots: number;
}

const DEFS: Record<ShipKind, ShipDef> = {
  sloop: {
    kind: "sloop",
    name: "Шлюп",
    about: "Малый одномачтовый корабль. Первый выход в море.",
    role: "cargo",
    // Верфь открывается на 3 уровне ратуши — раньше корабль заказать негде.
    unlockAt: 3,
    // Рабочее значение: 5 минут, чтобы первый корабль не ждали впустую.
    buildSeconds: 5 * 60,
    cost: { wood: 150, cloth: 60, metal: 20 },
    cargo: 100,
    hp: 100,
    speed: 2,
    crewSlots: 2,
  },
};

export function shipDefOf(kind: string): ShipDef | null {
  return (DEFS as Record<string, ShipDef>)[kind] ?? null;
}

export function isShipKind(kind: string): kind is ShipKind {
  return (SHIP_KINDS as readonly string[]).includes(kind);
}

/** Все виды в порядке каталога — для интерфейса. */
export const SHIP_DEFS: readonly ShipDef[] = SHIP_KINDS.map((k) => DEFS[k]);

// --- лимиты ---

/**
 * Сколько кораблей разрешено при данном уровне ратуши.
 * Пары «с какого уровня — сколько»; действует последняя подходящая ступень.
 * Один корабль на верфи плюс запас: флот растёт медленнее, чем ратуша.
 */
const FLEET_LIMITS: ReadonlyArray<readonly [number, number]> = [
  [3, 1],
  [5, 2],
  [7, 3],
  [9, 4],
  [12, 5],
  [15, 6],
];

export function fleetLimitFor(townhallLevel: number): number {
  let allowed = 0;
  for (const [level, count] of FLEET_LIMITS) {
    if (townhallLevel >= level) allowed = count;
  }
  return allowed;
}

// --- время и стоимость ---

/**
 * Время постройки с поправкой от исследований («Кораблестроение», ступень 1).
 * Округляем до секунды: таймер на клиенте и на сервере должен совпадать.
 */
export function shipBuildSeconds(kind: string, timeMultiplier = 1): number {
  const def = shipDefOf(kind);
  if (!def) return 0;
  return Math.max(1, Math.round(def.buildSeconds * timeMultiplier));
}

/** Стоимость постройки с поправкой острова «Дорогая стройка» (+10%). */
export function shipCost(kind: string, islandMultiplier = 1): Cost {
  const def = shipDefOf(kind);
  if (!def) return {};
  const out: Cost = {};
  for (const [resource, amount] of Object.entries(def.cost)) {
    // Округление до 10 — как у зданий, чтобы в интерфейсе не было «1 237».
    out[resource as Resource] = Math.round(((amount ?? 0) * islandMultiplier) / 10) * 10;
  }
  return out;
}

/** Сколько вернулось бы при отмене: половина, с округлением вниз до 10. */
export function shipRefund(kind: string, fraction = 0.5): Cost {
  const def = shipDefOf(kind);
  if (!def) return {};
  const out: Cost = {};
  for (const [resource, amount] of Object.entries(def.cost)) {
    const refund = Math.floor(((amount ?? 0) * fraction) / 10) * 10;
    if (refund > 0) out[resource as Resource] = refund;
  }
  return out;
}
