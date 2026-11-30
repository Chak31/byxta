/**
 * Здания: виды, размеры, лимиты, уровни, время и стоимость.
 *
 * Один источник правды для клиента и сервера. Клиент рисует и показывает
 * панели по этим числам, сервер по ним же проверяет запросы. Расхождение
 * между ними — самая частая причина «на клиенте ставится, а сервер отбил».
 *
 * Полное описание системы: docs/buildings.md
 */

// --- виды ---

export const BUILDING_KINDS = [
  "townhall",
  "warehouse",
  "lighthouse",
  "shipyard",
  "tavern",
  "port",
  "tower",
  "battery",
  "mortar",
  "fort",
  "admiralty",
  "decor_palm",
  "decor_statue",
  "decor_fountain",
  "decor_lamp",
] as const;

export type BuildingKind = (typeof BUILDING_KINDS)[number];

/**
 * Виды из старых данных. Вышли из палитры, но записи в базе остались:
 * без них старые постройки перестали бы рисоваться и терять форму.
 * В панели строительства не показываются, лимиты на них не действуют.
 */
export const LEGACY_KINDS = ["house", "dock"] as const;
export type LegacyKind = (typeof LEGACY_KINDS)[number];

/** Любой вид, который может встретиться в базе. */
export type AnyBuildingKind = BuildingKind | LegacyKind;

// --- ресурсы ---

export const RESOURCES = ["wood", "cloth", "metal", "provisions", "gold"] as const;
export type Resource = (typeof RESOURCES)[number];

/** Дублоны отдельно: премиальная валюта, не ресурс склада. */
export const PREMIUM = "dubloons";

// --- формы ---

/**
 * Размер постройки в клетках.
 * along — вдоль направления поворота, across — поперёк.
 */
export interface BuildingShape {
  along: number;
  across: number;
}

/** Категории в панели строительства. */
export const BUILDING_CATEGORIES = ["production", "fleet", "defense", "scouting", "decor"] as const;
export type BuildingCategory = (typeof BUILDING_CATEGORIES)[number];

export interface BuildingDef {
  readonly kind: BuildingKind;
  /** Название для интерфейса. */
  readonly name: string;
  readonly shape: BuildingShape;
  /** Высота меша в клетках. */
  readonly height: number;
  /** Максимальный уровень. */
  readonly maxLevel: number;
  /** Уровень ратуши, на котором вид открывается. 0 — доступен сразу. */
  readonly unlockAt: number;
  /** Ставить можно только у воды. */
  readonly needsWater: boolean;
  /** Можно убрать в панель. Остальные — только переносить. */
  readonly removable: boolean;
  readonly category: BuildingCategory;
}

const def = (
  kind: BuildingKind,
  name: string,
  shape: BuildingShape,
  height: number,
  maxLevel: number,
  unlockAt: number,
  category: BuildingCategory,
  opts: { needsWater?: boolean; removable?: boolean } = {},
): BuildingDef => ({
  kind,
  name,
  shape,
  height,
  maxLevel,
  unlockAt,
  needsWater: opts.needsWater ?? false,
  removable: opts.removable ?? false,
  category,
});

export const BUILDING_DEFS: Record<BuildingKind, BuildingDef> = {
  townhall: def("townhall", "Ратуша", { along: 3, across: 3 }, 3.2, 30, 0, "production"),
  // Склад один и открывается только когда ратуша достроена (уровень 1), а не при заложенной.
  warehouse: def("warehouse", "Склад", { along: 2, across: 2 }, 1.8, 30, 1, "production"),
  lighthouse: def("lighthouse", "Маяк", { along: 1, across: 1 }, 5.5, 30, 2, "scouting", {
    removable: true,
  }),
  // Верфь стоит у воды и открыта сразу, как только поставлена ратуша: иначе первый корабль
  // в первую сессию недостижим (ратуша 3 — это часы прокачки и ресурсы, которых на старте нет).
  shipyard: def("shipyard", "Верфь", { along: 3, across: 2 }, 1.4, 30, 1, "fleet", { needsWater: true }),
  tavern: def("tavern", "Таверна", { along: 2, across: 2 }, 2.0, 30, 4, "fleet"),
  port: def("port", "Порт", { along: 2, across: 2 }, 0.6, 30, 5, "fleet", { needsWater: true }),
  tower: def("tower", "Башня", { along: 1, across: 1 }, 4.0, 15, 5, "defense"),
  battery: def("battery", "Пушечная батарея", { along: 2, across: 2 }, 1.6, 15, 6, "defense"),
  mortar: def("mortar", "Мортира", { along: 2, across: 2 }, 1.9, 15, 7, "defense"),
  admiralty: def("admiralty", "Адмиралтейство", { along: 2, across: 2 }, 2.8, 30, 8, "fleet"),
  fort: def("fort", "Форт", { along: 3, across: 3 }, 3.6, 15, 15, "defense"),
  decor_palm: def("decor_palm", "Пальма", { along: 1, across: 1 }, 2.2, 1, 0, "decor", { removable: true }),
  decor_statue: def("decor_statue", "Статуя", { along: 1, across: 1 }, 1.8, 1, 0, "decor", { removable: true }),
  decor_fountain: def("decor_fountain", "Фонтан", { along: 1, across: 1 }, 1.2, 1, 0, "decor", { removable: true }),
  decor_lamp: def("decor_lamp", "Фонарный столб", { along: 1, across: 1 }, 2.4, 1, 0, "decor", { removable: true }),
};

/** Формы старых видов: нужны, чтобы существующие постройки не потеряли размер. */
const LEGACY_SHAPES: Record<LegacyKind, BuildingShape> = {
  house: { along: 2, across: 1 },
  dock: { along: 3, across: 1 },
};

/** Высоты старых видов. */
const LEGACY_HEIGHTS: Record<LegacyKind, number> = {
  house: 1.2,
  dock: 0.35,
};

/** Форма любого вида из базы. Неизвестный вид — как дом, чтобы не падать. */
export function shapeOf(kind: string): BuildingShape {
  if (kind in BUILDING_DEFS) return BUILDING_DEFS[kind as BuildingKind].shape;
  if (kind in LEGACY_SHAPES) return LEGACY_SHAPES[kind as LegacyKind];
  return LEGACY_SHAPES.house;
}

/** Высота меша для любого вида из базы. */
export function heightOf(kind: string): number {
  if (kind in BUILDING_DEFS) return BUILDING_DEFS[kind as BuildingKind].height;
  if (kind in LEGACY_HEIGHTS) return LEGACY_HEIGHTS[kind as LegacyKind];
  return LEGACY_HEIGHTS.house;
}

/** Сколько клеток занимает форма. */
export function shapeCells(shape: BuildingShape): number {
  return shape.along * shape.across;
}

/** Описание вида или null, если вид старый. */
export function defOf(kind: string): BuildingDef | null {
  return (BUILDING_DEFS as Record<string, BuildingDef>)[kind] ?? null;
}

// --- лимиты количества ---

/**
 * Лимиты, которые растут с уровнем ратуши.
 * Пары «с какого уровня ратуши — сколько разрешено»; действует последняя
 * подходящая ступень. До первой ступени — ноль, то есть строить нельзя.
 */
const STEP_LIMITS: Partial<Record<BuildingKind, ReadonlyArray<readonly [number, number]>>> = {
  tower: [
    [5, 2],
    [8, 3],
    [10, 5],
    [12, 7],
    [14, 8],
  ],
  battery: [
    [6, 1],
    [8, 2],
    [10, 3],
    [14, 4],
  ],
  mortar: [
    [7, 1],
    [10, 2],
    [15, 3],
  ],
  fort: [[15, 1]],
};

/** Постоянные лимиты. */
const FIXED_LIMITS: Partial<Record<BuildingKind, number>> = {
  townhall: 1,
  warehouse: 1,
  lighthouse: 2,
  shipyard: 1,
  tavern: 1,
  port: 3,
  admiralty: 1,
  // Декор не ограничен по количеству: место на острове ограничивает сам игрок.
  decor_palm: Number.POSITIVE_INFINITY,
  decor_statue: Number.POSITIVE_INFINITY,
  decor_fountain: Number.POSITIVE_INFINITY,
  decor_lamp: Number.POSITIVE_INFINITY,
};

/**
 * Сколько зданий этого вида разрешено при данном уровне ратуши.
 * Для старых видов лимита нет — они остались от прошлых версий.
 */
export function maxCountFor(kind: string, townhallLevel: number): number {
  const steps = STEP_LIMITS[kind as BuildingKind];
  if (steps) {
    let allowed = 0;
    for (const [level, count] of steps) {
      if (townhallLevel >= level) allowed = count;
    }
    return allowed;
  }
  const fixed = FIXED_LIMITS[kind as BuildingKind];
  return fixed ?? Number.POSITIVE_INFINITY;
}

// --- время постройки ---

/**
 * Опорные точки времени для обычного здания: уровень → секунды.
 * Между ними — логарифмическая интерполяция, поэтому рост плавный.
 * Числа согласованы с docs/buildings.md.
 */
const TIME_ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [1, 10],
  [10, 30 * 60],
  [15, 3.5 * 3600],
  [20, 28 * 3600],
  [25, 7 * 86400],
  [30, 14 * 86400],
];

function interpolateTime(level: number): number {
  const first = TIME_ANCHORS[0]!;
  const last = TIME_ANCHORS[TIME_ANCHORS.length - 1]!;
  if (level <= first[0]) return first[1];
  if (level >= last[0]) return last[1];
  for (let i = 1; i < TIME_ANCHORS.length; i++) {
    const [hiLevel, hiValue] = TIME_ANCHORS[i]!;
    if (level <= hiLevel) {
      const [loLevel, loValue] = TIME_ANCHORS[i - 1]!;
      const f = (level - loLevel) / (hiLevel - loLevel);
      return Math.exp(Math.log(loValue) + f * (Math.log(hiValue) - Math.log(loValue)));
    }
  }
  return last[1];
}

/** Множители для крупных зданий: они и должны строиться долго. */
const TIME_MULT: Partial<Record<BuildingKind, number>> = {
  townhall: 2.5,
  warehouse: 1.5,
  shipyard: 2.0,
  admiralty: 1.5,
};

/**
 * Оборона строится по своей кривой: рост ×1,9 на уровень от 10 секунд.
 * По общей кривой последний уровень башни занимал бы 3,5 часа — слишком
 * дёшево для того, что защищает остров.
 */
const DEFENSE_BASE_SECONDS = 10;
const DEFENSE_GROWTH = 1.9;
const DEFENSE_MULT: Partial<Record<BuildingKind, number>> = {
  tower: 1,
  battery: 1.3,
  mortar: 1.7,
  fort: 5,
};

/** Сколько секунд занимает постройка или улучшение до указанного уровня. */
export function buildSeconds(kind: string, level: number): number {
  const defenseMult = DEFENSE_MULT[kind as BuildingKind];
  if (defenseMult !== undefined) {
    return Math.round(DEFENSE_BASE_SECONDS * Math.pow(DEFENSE_GROWTH, level - 1) * defenseMult);
  }
  return Math.round(interpolateTime(level) * (TIME_MULT[kind as BuildingKind] ?? 1));
}

// --- стоимость ---

/**
 * Рост цены за уровень. Раньше было 1.35 при росте склада 1.17 — на 30 уровне
 * ратуша стоила 2 408 460 дерева при лимите склада 40 570, в 59 раз больше.
 * 1.19 против 1.20 у склада: улучшение всегда влезает, но требует прокачки склада.
 */
const COST_GROWTH = 1.19;

/** Цена первого уровня. Дальше растёт на 35% за уровень. */
const COST_BASE: Record<BuildingKind, Partial<Record<Resource, number>>> = {
  townhall: { wood: 400, cloth: 150, metal: 100 },
  warehouse: { wood: 100, cloth: 30 },
  lighthouse: { wood: 60, cloth: 20 },
  shipyard: { wood: 300, cloth: 120, metal: 40 },
  tavern: { wood: 250, cloth: 100, gold: 100 },
  port: { wood: 200, cloth: 80 },
  tower: { wood: 80, metal: 30 },
  battery: { wood: 200, metal: 120 },
  mortar: { wood: 250, metal: 180 },
  admiralty: { wood: 400, cloth: 150, metal: 100, gold: 200 },
  fort: { wood: 600, metal: 400, gold: 300 },
  // Декор не строится за ресурсы: он покупается в магазине (см. DECOR_PRICES).
  decor_palm: {},
  decor_statue: {},
  decor_fountain: {},
  decor_lamp: {},
};

export type Cost = Partial<Record<Resource, number>>;

/**
 * Стоимость постройки или улучшения до указанного уровня.
 * islandMultiplier — бонус острова «Дорогая стройка» (+10%).
 */
export function costFor(kind: string, level: number, islandMultiplier = 1): Cost {
  const base = (COST_BASE as Record<string, Partial<Record<Resource, number>>>)[kind];
  if (!base) return {};
  const factor = Math.pow(COST_GROWTH, level - 1) * islandMultiplier;
  const out: Cost = {};
  for (const [resource, amount] of Object.entries(base)) {
    // Округление до 10, чтобы в интерфейсе не было «1 237».
    out[resource as Resource] = Math.round((amount * factor) / 10) * 10;
  }
  return out;
}

// --- декор ---

/** Виды, которые покупаются в магазине, а не строятся. */
export const DECOR_KINDS = ["decor_palm", "decor_statue", "decor_fountain", "decor_lamp"] as const;
export type DecorKind = (typeof DECOR_KINDS)[number];

/** Цена одной штуки в магазине. */
export const DECOR_PRICES: Record<DecorKind, number> = {
  decor_palm: 40,
  decor_statue: 120,
  decor_fountain: 300,
  decor_lamp: 90,
};

/** Покупается ли вид в магазине. */
export function isDecor(kind: string): kind is DecorKind {
  return (DECOR_KINDS as readonly string[]).includes(kind);
}

// --- склад ---

/**
 * Лимит каждого ресурса. Зависит только от уровня склада: ратуша на
 * хранение не влияет.
 */
export function storageLimit(warehouseLevel: number): number {
  // Рост 1.22 против цены 1.19: запас растёт, и даже форт влезает к 30 уровню.
  return Math.round((600 * Math.pow(1.22, warehouseLevel - 1)) / 10) * 10;
}

// --- открытия ---

/** Что открывается на каждом уровне ратуши. */
export interface Unlock {
  readonly level: number;
  readonly kinds: readonly BuildingKind[];
  readonly note?: string;
}

export const TOWNHALL_UNLOCKS: readonly Unlock[] = [
  { level: 1, kinds: ["townhall", "warehouse", "shipyard"] },
  { level: 2, kinds: ["lighthouse"] },
  { level: 3, kinds: [] },
  { level: 4, kinds: ["tavern"] },
  { level: 5, kinds: ["port", "tower"], note: "исследования, башня ×2" },
  { level: 6, kinds: ["battery"], note: "бой" },
  { level: 7, kinds: ["mortar"], note: "маяк 2-й" },
  { level: 8, kinds: ["admiralty"], note: "порт 2-й, башня ×3, батарея ×2" },
  { level: 10, kinds: [], note: "башня ×5, батарея ×3, мортира ×2" },
  { level: 12, kinds: [], note: "башня ×7" },
  { level: 14, kinds: [], note: "башня ×8, батарея ×4" },
  { level: 15, kinds: ["fort"], note: "мортира ×3" },
];

/** Можно ли ставить этот вид при таком уровне ратуши. */
export function isUnlocked(kind: BuildingKind, townhallLevel: number): boolean {
  return BUILDING_DEFS[kind].unlockAt <= townhallLevel;
}

/** Следующее открытие для вида: уровень ратуши или null, если уже открыт. */
export function unlockLevelOf(kind: BuildingKind): number {
  return BUILDING_DEFS[kind].unlockAt;
}

/** Сколько источников света (PointLight) одновременно — для слабых компьютеров. */
export const MAX_LIGHTS = 8;

/** Радиус освещения фонарного столба, в клетках. */
export const LAMP_RADIUS = 3;
