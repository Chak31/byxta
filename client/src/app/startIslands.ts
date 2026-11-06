import { buildableCells, type IslandSpec } from "@buhta/shared/island";

export interface StartIslandInfo {
  bonus: string;
  minus: string;
}

export const START_ISLAND_INFO: Record<string, StartIslandInfo> = {
  classic: {
    bonus: "Крепкий порт: ремонт кораблей в порту на 20% быстрее.",
    minus: "Ремонт требует больше ресурсов: на 25% больше Дерева и Ткани.",
  },
  elongated: {
    bonus: "Склад: лимит хранения каждого ресурса +20%.",
    minus: "Тяжёлый трюм: погрузка на корабль занимает на 20% дольше.",
  },
  twin: {
    bonus: "Надёжные контракты: награда за контракты +10% (ресурсами).",
    minus: "Редкие материалы: шанс их добычи на рейсах −15%.",
  },
  rocky: {
    bonus: "Богатый улов: +10% каждого ресурса с рейса.",
    minus: "Дорогая стройка: здания на 10% дороже.",
  },
};

export function islandFacts(spec: IslandSpec): Array<[string, string]> {
  return [
    ["Бухт", String(spec.bays.length)],
    ["Изгибов берега", String(spec.waves.length)],
    ["Клеток под застройку", String(buildableCells(40, spec).length)],
  ];
}
