/**
 * Исследования: три ветки по пять ступеней. Открываются в ратуше (с 5 уровня).
 *
 * Эффекты, которые зависят от систем, ещё не существующих (флот, бой, добыча),
 * помечены `active: false`: их можно купить и видеть, но они ничего не меняют,
 * пока соответствующая система не появится.
 */

export const RESEARCH_BRANCHES = ["shipbuild", "scouting", "storage"] as const;
export type ResearchBranch = (typeof RESEARCH_BRANCHES)[number];

/** Минимальный уровень ратуши, с которого открыт экран исследований. */
export const RESEARCH_UNLOCK_TOWNHALL = 5;

export const RESEARCH_STEPS = 5;

export interface ResearchStep {
  /** 1..5 */
  step: number;
  text: string;
  /** Действует уже сейчас. false — ждёт системы, которой ещё нет. */
  active: boolean;
  /** Стоимость в золоте; растёт с каждой ступенью. */
  gold: number;
}

export interface ResearchBranchDef {
  id: ResearchBranch;
  name: string;
  steps: ResearchStep[];
}

export const RESEARCH_BRANCHES_DEF: Record<ResearchBranch, ResearchBranchDef> = {
  shipbuild: {
    id: "shipbuild",
    name: "Корабельстроение",
    steps: [
      { step: 1, text: "−10% времени постройки корабля", active: false, gold: 300 },
      { step: 2, text: "+1 слот экипажа на малом корабле", active: false, gold: 600 },
      { step: 3, text: "−15% стоимости ремонта", active: false, gold: 900 },
      { step: 4, text: "+10% скорости флотилии", active: false, gold: 1400 },
      { step: 5, text: "Флагман: +1 слот и +10% прочности одному кораблю", active: false, gold: 2200 },
    ],
  },
  scouting: {
    id: "scouting",
    name: "Разведка",
    steps: [
      { step: 1, text: "+15% радиуса маяка", active: false, gold: 300 },
      { step: 2, text: "Карты сокровищ выпадают чаще", active: false, gold: 600 },
      { step: 3, text: "−20% времени рейса", active: false, gold: 900 },
      { step: 4, text: "Виден тип ресурса на неизвестном острове", active: false, gold: 1400 },
      { step: 5, text: "Второй маяк даёт двойной радиус", active: false, gold: 2200 },
    ],
  },
  storage: {
    id: "storage",
    name: "Хранение",
    steps: [
      { step: 1, text: "+10% лимита склада", active: true, gold: 300 },
      { step: 2, text: "−10% расхода провизии экипажем", active: false, gold: 600 },
      { step: 3, text: "+лимит склада без второго здания", active: true, gold: 900 },
      { step: 4, text: "+20% лимита склада", active: true, gold: 1400 },
      { step: 5, text: "Излишки при полном складе остаются в трюме", active: false, gold: 2200 },
    ],
  },
};

/** Ступени, которые надо купить по порядку: следующая — первая не купленная. */
export function nextStep(bought: number): number | null {
  return bought >= RESEARCH_STEPS ? null : bought + 1;
}

/** Множитель лимита склада от купленных ступеней ветки «Хранение». */
export function storageLimitBonus(bought: number): number {
  let bonus = 1;
  if (bought >= 1) bonus += 0.1;
  if (bought >= 4) bonus += 0.2;
  return bonus;
}

/** Радиусы действия оборонных зданий, в клетках. Круг на земле — по ним. */
export const DEFENSE_RANGE: Partial<Record<string, number>> = {
  tower: 5,
  battery: 7,
  mortar: 12,
  fort: 9,
};

/** Процент бонуса к лимиту склада по купленным ступеням ветки «Хранение». */
export function storageBonusPercent(bought: number): number {
  return Math.round((storageLimitBonus(bought) - 1) * 100);
}

/** Следующая ступень «Хранения»: сколько добавит к лимиту и сколько стоит. Null, если все куплены. */
export function nextStorageStep(bought: number): { percentAfter: number; gained: number; gold: number } | null {
  if (bought >= RESEARCH_STEPS) return null;
  const next = RESEARCH_BRANCHES_DEF.storage.steps[bought];
  if (!next) return null;
  const now = storageBonusPercent(bought);
  const after = storageBonusPercent(bought + 1);
  return { percentAfter: after, gained: after - now, gold: next.gold };
}
