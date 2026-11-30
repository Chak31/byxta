/**
 * Локализация: ключи, словари, подстановки и формы множественного числа.
 *
 * Зачем отдельный модуль, а не строки на месте: тексты интерфейса нужны в двух
 * местах сразу — на клиенте (оверлеи) и на сервере (письма, коды ошибок).
 * Плюс на этапе 1.9 нужно уметь добавить второй язык, не переписывая экраны:
 * экран знает только ключ, а какой словарь подставить — решает `setLocale`.
 *
 * Словари — плоские объекты «ключ → строка». Плоско, а не вложенно, потому что
 * ключ легко проверить тестом на существование и легко найти по коду.
 */

import { RU } from "./i18n/ru";

/** Словарь одного языка: ключ → текст. */
export type Messages = Readonly<Record<string, string>>;

/** Метаданные языка для переключателя в интерфейсе. */
export interface LocaleMeta {
  /** Код языка: `ru`, `en`. */
  readonly code: string;
  /** Как язык называется сам на себе: «Русский», «English». */
  readonly name: string;
}

/** Язык по умолчанию. Он же запасной: если в другом словаре ключа нет — берём отсюда. */
export const DEFAULT_LOCALE = "ru";

/**
 * Разделитель форм множественного числа внутри одного значения:
 * `"корабль|корабля|кораблей"`. Отдельный тип значения не нужен — так словарь
 * остаётся одним объектом строк, а не смесью строк и массивов.
 */
export const PLURAL_SEPARATOR = "|";

interface Registry {
  readonly messages: Map<string, Messages>;
  readonly metas: Map<string, LocaleMeta>;
  current: string;
}

const registry: Registry = {
  messages: new Map(),
  metas: new Map(),
  current: DEFAULT_LOCALE,
};

/** Ключи, которых не нашлось ни в текущем словаре, ни в запасном. Только для отладки и тестов. */
const missing = new Set<string>();

/** Зарегистрировать словарь. Повторный вызов с тем же кодом заменяет предыдущий. */
export function registerLocale(
  meta: LocaleMeta,
  messages: Messages,
): void {
  registry.messages.set(meta.code, messages);
  registry.metas.set(meta.code, meta);
}

/** Есть ли такой язык. */
export function hasLocale(code: string): boolean {
  return registry.messages.has(code);
}

/** Все зарегистрированные языки, в порядке регистрации. */
export function availableLocales(): readonly LocaleMeta[] {
  return [...registry.metas.values()];
}

/** Текущий язык. */
export function getLocale(): string {
  return registry.current;
}

/**
 * Переключить язык. Неизвестный код игнорируется: интерфейс не должен падать
 * из-за опечатки в настройках или в адресе страницы.
 */
export function setLocale(code: string): string {
  if (registry.messages.has(code)) registry.current = code;
  return registry.current;
}

/** Список ключей одного языка — нужен тестам, чтобы сверить словари между собой. */
export function keysOf(code: string): readonly string[] {
  return Object.keys(registry.messages.get(code) ?? {});
}

/** Ключи, которые запрашивались, но не нашлись. */
export function missingKeys(): readonly string[] {
  return [...missing];
}

/** Сбросить накопленный список пропущенных ключей. */
export function resetMissingKeys(): void {
  missing.clear();
}

/** Достать сырое значение ключа: текущий язык → запасной → `undefined`. */
function lookup(key: string): string | undefined {
  const own = registry.messages.get(registry.current)?.[key];
  if (own !== undefined) return own;
  const fallback = registry.messages.get(DEFAULT_LOCALE)?.[key];
  if (fallback !== undefined) return fallback;
  missing.add(key);
  return undefined;
}

/** Значения параметров подстановки: `{name}`, `{n}`, `{gold}`. */
export type Params = Readonly<Record<string, string | number>>;

/**
 * Подставить параметры в текст. `{n}` в значении заменяется на `params.n`.
 * Неизвестный параметр остаётся как есть — так опечатка видна на экране, а не
 * превращается в пустоту.
 */
export function fill(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

/**
 * Выбрать форму множественного числа по правилам русского языка.
 * `forms` — значение словаря, разделённое `PLURAL_SEPARATOR`.
 *
 * Правило: 1, 21, 31 — первая форма; 2–4, 22–24 — вторая; 0, 5–20, 25–30 — третья.
 * Отдельная функция, а не ветка внутри `tn`, потому что её проще проверять тестом
 * на всём диапазоне, а не на трёх примерах.
 */
export function pluralForm(value: string, n: number): string {
  const forms = value.split(PLURAL_SEPARATOR);
  if (forms.length === 1) return value;
  const abs = Math.abs(Math.trunc(n));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 14) return forms[2] ?? forms[forms.length - 1]!;
  if (mod10 === 1) return forms[0]!;
  if (mod10 >= 2 && mod10 <= 4) return forms[1] ?? forms[0]!;
  return forms[2] ?? forms[forms.length - 1]!;
}

/**
 * Текст по ключу. Если ключа нет — возвращается сам ключ: пустая кнопка хуже
 * заметной ошибки, а ключ в интерфейсе сразу выдаёт, где забыли перевод.
 */
export function t(key: string, params?: Params): string {
  const value = lookup(key);
  if (value === undefined) return key;
  return fill(value, params);
}

/**
 * Текст по ключу с числом: подставляет `{n}` и выбирает форму множественного
 * числа. Формы разделены `|`; число форм любое, лишние не нужны.
 * `tn("unit.cells", 3)` → «3 клетки».
 */
export function tn(key: string, n: number, params?: Params): string {
  const value = lookup(key);
  if (value === undefined) return key;
  return fill(pluralForm(value, n), { ...params, n });
}

/**
 * Текст по ключу или запасной вариант, если ключа нет ни в текущем словаре, ни в запасном.
 *
 * Нужен там, где текст приходит из данных, а не из вёрстки: название здания или острова
 * известно по `kind`, и для нового вида без перевода интерфейс должен показать рабочее
 * название, а не `bld.name.что-то`. В отличие от `t()` не пополняет список пропущенных ключей.
 */
export function tOr(key: string, fallback: string): string {
  const own = registry.messages.get(registry.current)?.[key];
  if (own !== undefined) return own;
  return registry.messages.get(DEFAULT_LOCALE)?.[key] ?? fallback;
}

/**
 * Регистрация русского словаря прямо при загрузке модуля: `ru` — язык по умолчанию
 * и запасной, поэтому он обязан быть в реестре раньше первого вызова `t()`.
 * Остальные языки подключаются так же — своим вызовом `registerLocale`.
 */
registerLocale({ code: DEFAULT_LOCALE, name: "Русский" }, RU);
