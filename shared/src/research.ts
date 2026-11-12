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
  /**
   * Числовой эффект ступени. Суммируется по купленным ступеням ветки.
   * storage — процент к лимиту склада. Пока единственный вид эффекта,
   * который считается прямо сейчас; остальные живут в `active: false`
   * и появятся вместе с флотом и боем.
   */
  effect?: { storage?: number };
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
      { step: 1, text: "+10% лимита склада", active: true, gold: 300, effect: { storage: 10 } },
      { step: 2, text: "−10% расхода провизии экипажем", active: false, gold: 600 },
      { step: 3, text: "+15% лимита склада", active: true, gold: 900, effect: { storage: 15 } },
      { step: 4, text: "+20% лимита склада", active: true, gold: 1400, effect: { storage: 20 } },
      { step: 5, text: "Излишки при полном складе остаются в трюме", active: false, gold: 2200 },
    ],
  },
};

/** Ступени, которые надо купить по порядку: следующая — первая не купленная. */
export function nextStep(bought: number): number | null {
  return bought >= RESEARCH_STEPS ? null : bought + 1;
}

/**
 * Множитель лимита склада от купленных ступеней ветки «Хранение».
 * Считается по `effect.storage` самих ступеней: правка текста ступени в одном
 * месте меняет и цифру, и лимит. Раньше номера ступеней были зашиты здесь,
 * из-за чего ступень 3 ничего не давала.
 */
export function storageLimitBonus(bought: number): number {
  let percent = 0;
  for (const step of RESEARCH_BRANCHES_DEF.storage.steps) {
    if (step.step <= bought) percent += step.effect?.storage ?? 0;
  }
  return 1 + percent / 100;
}

/** Радиусы действия оборонных зданий, в клетках. Круг на земле — по ним. */
export const DEFENSE_RANGE: Partial<Record<string, number>> = {
  tower: 16,
  battery: 22,
  mortar: 30,
  fort: 26,
};

/**
 * Все числа, которые дают исследования, в одном месте.
 * Клиент и сервер читают только отсюда: правка ступени меняет и интерфейс, и правила.
 * Ноль или единица — значит эффекта нет (ветка не куплена или ждёт своей системы).
 */
export interface ResearchEffects {
  /** Множитель лимита склада. 1 — без бонуса. */
  storageLimit: number;
  /** Множитель времени постройки корабля. 1 — без скидки. Ждёт верфи (этап 1.6). */
  shipBuildTime: number;
  /** Множитель радиуса маяка. 1 — без бонуса. Ждёт карты мира (этап 2.5). */
  lighthouseRadius: number;
  /** Множитель скорости флотилии. 1 — без бонуса. Ждёт флота (этап 2.2). */
  fleetSpeed: number;
  /** Прибавка слотов экипажа. 0 — без бонуса. Ждёт экипажа (этап 3.7). */
  crewSlots: number;
  /** Множитель стоимости ремонта. 1 — без скидки. Ждёт боя (этап 3.4). */
  repairCost: number;
  /** Множитель расхода провизии экипажем. 1 — без скидки. Ждёт экипажа (этап 3.7). */
  crewProvisions: number;
}

/** Собрать эффекты из купленных ступеней. Ключи — ветки, значения — сколько куплено. */
export function researchEffects(bought: Partial<Record<ResearchBranch, number>>): ResearchEffects {
  const n = (b: ResearchBranch) => bought[b] ?? 0;
  return {
    storageLimit: storageLimitBonus(n("storage")),
    // Кораблестроение, ступень 1: −10% времени постройки корабля.
    shipBuildTime: n("shipbuild") >= 1 ? 0.9 : 1,
    // Разведка, ступень 1: +15% радиуса маяка.
    lighthouseRadius: n("scouting") >= 1 ? 1.15 : 1,
    // Кораблестроение, ступень 4: +10% скорости флотилии.
    fleetSpeed: n("shipbuild") >= 4 ? 1.1 : 1,
    // Кораблестроение, ступень 2: +1 слот экипажа на малом корабле.
    crewSlots: n("shipbuild") >= 2 ? 1 : 0,
    // Кораблестроение, ступень 3: −15% стоимости ремонта.
    repairCost: n("shipbuild") >= 3 ? 0.85 : 1,
    // Хранение, ступень 2: −10% расхода провизии экипажем.
    crewProvisions: n("storage") >= 2 ? 0.9 : 1,
  };
}

export function storageBonusPercent(bought: number): number {
  return Math.round((storageLimitBonus(bought) - 1) * 100);
}

/** Ближайшая ступень «Хранения», которая добавит процент к лимиту. Null — все такие ступени куплены. */
export function nextStorageEffect(bought: number): { step: number; gained: number; gold: number } | null {
  const now = storageLimitBonus(bought);
  for (let k = bought + 1; k <= RESEARCH_STEPS; k++) {
    const after = storageLimitBonus(k);
    if (after > now) {
      return {
        step: k,
        gained: Math.round((after - now) * 100),
        gold: RESEARCH_BRANCHES_DEF.storage.steps[k - 1]!.gold,
      };
    }
  }
  return null;
}
