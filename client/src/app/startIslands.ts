import { t } from "@buhta/shared/i18n";
import { buildableCells, type IslandSpec } from "@buhta/shared/island";

export interface StartIslandInfo {
  bonus: string;
  minus: string;
}

export const START_ISLAND_INFO: Record<string, StartIslandInfo> = {
  classic: {
    bonus: t("island.bonus.harbor"),
    minus: t("island.malus.repair"),
  },
  elongated: {
    bonus: t("island.bonus.warehouse"),
    minus: t("island.malus.loading"),
  },
  twin: {
    bonus: "Надёжные контракты: награда за контракты +10% (ресурсами).",
    minus: t("island.malus.rare"),
  },
  rocky: {
    bonus: "Богатый улов: +10% каждого ресурса с рейса.",
    minus: t("island.malus.build"),
  },
};

export function islandFacts(spec: IslandSpec): Array<[string, string]> {
  return [
    [t("island.fact.bays"), String(spec.bays.length)],
    [t("island.fact.coast"), String(spec.waves.length)],
    [t("island.fact.cells"), String(buildableCells(40, spec).length)],
  ];
}
