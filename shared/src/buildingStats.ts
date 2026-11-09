/**
 * Характеристики зданий: что даёт здание и как это растёт с уровнем.
 *
 * Часть показателей уже работает (склад, оборона). Остальные — задел на флот,
 * бой и добычу: формулы есть, интерфейс честно помечает их бейджем «скоро».
 * Так игрок видит, за что платит, и не думает, что цифра уже действует.
 */

import { BUILDING_KINDS, BUILDING_DEFS, storageLimit, type BuildingKind } from "./buildingKinds";
import { DEFENSE_RANGE } from "./research";

/** Показатель здания: подпись и две формулы — сейчас и на следующем уровне. */
export interface BuildingStat {
  /** Что это: «Лимит хранения», «Радиус», «Экипаж». */
  label: string;
  /** Значение на текущем уровне. */
  value: number;
  /** Значение на следующем уровне. */
  next: number;
  /** Единица: «ед.», «клеток», «чел.», «%». Пустая — просто число. */
  unit: string;
  /** Действует уже сейчас. false — задел на будущую систему. */
  active: boolean;
  /** Как показать число: целое или с процентом. */
  kind?: "int" | "percent" | "decimal";
}

/** Уровень 0 — здание ещё строится: показываем как первый. */
function lvl(level: number): number {
  return Math.max(1, level);
}

/** Лимит склада с бонусом исследований «Хранение» (множитель приходит снаружи). */
function warehouseStats(level: number, bonus: number): BuildingStat[] {
  return [
    {
      label: "Лимит хранения",
      value: Math.round(storageLimit(lvl(level)) * bonus),
      next: Math.round(storageLimit(lvl(level) + 1) * bonus),
      unit: "ед.",
      active: true,
    },
  ];
}

/** Оборона: радиус в клетках из общего справочника, урон растёт с уровнем. */
function defenseStats(kind: BuildingKind, level: number): BuildingStat[] {
  const range = DEFENSE_RANGE[kind] ?? 0;
  const l = lvl(level);
  // Урон: базовая единица на уровень, растёт на 12% за уровень. Боя пока нет.
  const damage = (n: number) => Math.round(10 * Math.pow(1.12, n - 1));
  return [
    { label: "Радиус", value: range, next: range, unit: "кл.", active: true },
    { label: "Урон за выстрел", value: damage(l), next: damage(l + 1), unit: "", active: false },
  ];
}

/**
 * Показатели здания на уровне и на следующем.
 *
 * `storageBonus` — множитель лимита склада от исследований (1 без бонуса).
 */
export function statsOf(kind: BuildingKind, level: number, storageBonus = 1): BuildingStat[] {
  const l = lvl(level);

  switch (kind) {
    case "townhall":
      return [
        { label: "Открыто видов зданий", value: openKindsAt(l), next: openKindsAt(l + 1), unit: "", active: true },
        { label: "Максимальный уровень", value: BUILDING_DEFS.townhall.maxLevel, next: BUILDING_DEFS.townhall.maxLevel, unit: "", active: true },
      ];
    case "warehouse":
      return warehouseStats(level, storageBonus);
    case "tower":
    case "battery":
    case "mortar":
    case "fort":
      return defenseStats(kind, level);
    case "lighthouse":
      return [
        { label: "Радиус обзора", value: 6 + l, next: 6 + l + 1, unit: "кл.", active: false },
        { label: "Шанс найти остров", value: Math.min(90, 20 + l * 4), next: Math.min(90, 20 + (l + 1) * 4), unit: "%", active: false, kind: "percent" },
      ];
    case "shipyard":
      return [
        { label: "Скорость постройки корабля", value: 100 + (l - 1) * 8, next: 100 + l * 8, unit: "%", active: false, kind: "percent" },
        { label: "Очередь кораблей", value: 1 + Math.floor(l / 5), next: 1 + Math.floor((l + 1) / 5), unit: "", active: false },
      ];
    case "tavern":
      return [
        { label: "Матросов за рейс", value: 2 + Math.floor(l * 0.8), next: 2 + Math.floor((l + 1) * 0.8), unit: "чел.", active: false },
        { label: "Скорость найма", value: 100 + (l - 1) * 5, next: 100 + l * 5, unit: "%", active: false, kind: "percent" },
      ];
    case "port":
      return [
        { label: "Кораблей на стоянке", value: 3 + l, next: 3 + l + 1, unit: "", active: false },
        { label: "Груз за рейс", value: 100 + (l - 1) * 12, next: 100 + l * 12, unit: "ед.", active: false },
      ];
    case "admiralty":
      return [
        { label: "Кораблей в походе", value: 3 + Math.floor(l / 2), next: 3 + Math.floor((l + 1) / 2), unit: "", active: false },
        { label: "Точность приказов", value: 100 + (l - 1) * 6, next: 100 + l * 6, unit: "%", active: false, kind: "percent" },
      ];
    default:
      // Декор характеристик не имеет — пустая таблица честнее выдуманных цифр.
      return [];
  }
}

/** Сколько видов зданий открыто при таком уровне ратуши: по реальному каталогу. */
function openKindsAt(townhallLevel: number): number {
  return BUILDING_KINDS.filter((k) => BUILDING_DEFS[k].unlockAt <= townhallLevel).length;
}
