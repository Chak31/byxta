/**
 * Контракты (этап 1.7): что просят сделать и что за это дают.
 *
 * Один источник правды для клиента и сервера, как `buildingKinds.ts` и `shipKinds.ts`:
 * клиент по этим данным рисует карточки, сервер по ним же проверяет выполнение и выдаёт награду.
 * Здесь только описание — ни состояния игрока, ни базы.
 *
 * Правила, на которых всё держится:
 * 1. Стартовые контракты выполняются самим фактом постройки: отдельной кнопки «принять» нет.
 *    Игрок строит — контракт становится выполненным, награду забирает кнопкой.
 * 2. Награда выдаётся один раз: повторный запрос на тот же контракт отклоняется на сервере,
 *    а не «на всякий случай» на клиенте.
 * 3. Ежедневный контракт в фазе 1 — заглушка: карточка видна, но задание ещё не открыто.
 *    Так игрок знает, что дальше будет чем заняться, и не ищет несуществующую кнопку.
 */

import type { Resource } from "./buildingKinds";

export type ContractKind = "warehouse" | "shipyard" | "first_ship";

export interface ContractDef {
  kind: ContractKind;
  /** Заголовок карточки. */
  title: string;
  /** Одна строка о смысле: зачем это игроку. */
  about: string;
  /** Что именно сделать — повелительным наклоном, без «вы должны». */
  goal: string;
  reward: Partial<Record<Resource, number>>;
}

export const STARTER_CONTRACTS: readonly ContractDef[] = [
  {
    kind: "warehouse",
    title: "Склад у причала",
    about: "Запасы не должны мокнуть под дождём.",
    goal: "Постройте склад",
    reward: { wood: 120, gold: 60 },
  },
  {
    kind: "shipyard",
    title: "Своя верфь",
    about: "Пока верфи нет, флот расти не будет.",
    goal: "Постройте верфь у воды",
    reward: { wood: 200, metal: 60 },
  },
  {
    kind: "first_ship",
    title: "Первый заказ",
    about: "Стартовый шлюп — подарок. Второй стройте сами.",
    goal: "Закажите корабль на верфи",
    reward: { provisions: 120, gold: 100 },
  },
];

/**
 * Ежедневное поручение: одно задание в день. В фазе 1 задание не выдаётся —
 * рейсы появятся в фазе 2, и до тех пор карточка честно говорит об этом.
 */
export const DAILY_CONTRACT = {
  title: "Ежедневное поручение",
  about: "Одно дело в день, награда каждый раз новая.",
  /** Почему заблокировано — текст для карточки. */
  lockedReason: "Откроется вместе с рейсами",
} as const;

export function contractDefOf(kind: string): ContractDef | null {
  return STARTER_CONTRACTS.find((c) => c.kind === kind) ?? null;
}

export function isContractKind(kind: string): kind is ContractKind {
  return contractDefOf(kind) !== null;
}

/**
 * Бонус острова к стартовому набору ресурсов. Складывается со `STARTING_RESOURCES`
 * в момент выбора острова — один раз на игрока.
 *
 * Числа подобраны так, чтобы бонус был заметен, но не отменял первые постройки:
 * любой остров остаётся играбельным, разница — в темпе начала.
 */
export const ISLAND_START_BONUS: Record<string, Partial<Record<Resource, number>>> = {
  classic: { wood: 100 },
  elongated: { provisions: 120 },
  rocky: { metal: 60, wood: 60 },
  crescent: { gold: 100, cloth: 80 },
};

/** Бонус острова: пустой объект, если остров неизвестен — без падений. */
export function islandStartBonus(islandId: string): Partial<Record<Resource, number>> {
  return ISLAND_START_BONUS[islandId] ?? {};
}
