/**
 * Подписи, которые живут в данных, а не в вёрстке: названия зданий, кораблей и островов, описание здания.
 *
 * Зачем отдельный модуль. `kind` — единственное, что стабильно между клиентом, сервером и базой;
 * человекочитаемое название — текст, а текст должен лежать в словаре. Поэтому `BUILDING_DEFS[kind].name`
 * и `IslandSpec.name` остаются в данных как запасное значение (для логов, тестов и нового вида,
 * который ещё не перевели), а интерфейс спрашивает имя функцией.
 *
 * Важно: `tOr` вызывается **в момент отрисовки**, а не при импорте модуля. Иначе язык,
 * выбранный позже через `setLocale`, не подхватился бы — объект-константа уже собрал бы строки.
 */

import { tOr } from "./i18n";
import { BUILDING_DEFS, type BuildingKind } from "./buildingKinds";
import { shipDefOf } from "./shipKinds";

/** Название здания по виду: «Ратуша», «Верфь». Неизвестный вид возвращает сам `kind`. */
export function buildingName(kind: string): string {
  const def = BUILDING_DEFS[kind as BuildingKind];
  return tOr(`bld.name.${kind}`, def?.name ?? kind);
}

/** Одна строка о том, что здание делает. Без перевода — пустая строка: подсказка просто её не покажет. */
export function buildingAbout(kind: string): string {
  return tOr(`bld.about.${kind}`, "");
}

/** Название корабля по виду: «Шлюп». */
export function shipName(kind: string): string {
  return tOr(`ship.name.${kind}`, shipDefOf(kind)?.name ?? kind);
}

/** Описание корабля: «Малый одномачтовый корабль…». Без перевода — пустая строка. */
export function shipAbout(kind: string): string {
  return tOr(`ship.about.${kind}`, shipDefOf(kind)?.about ?? "");
}

/**
 * Название острова: `island.name.twin` → «Две бухты».
 * Запасное значение — имя из спецификации острова, чтобы новый остров был виден до перевода.
 */
export function islandName(id: string, fallback = id): string {
  return tOr(`island.name.${id}`, fallback);
}
