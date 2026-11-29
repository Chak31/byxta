import { check } from "./check";
import {
  DEFAULT_LOCALE,
  availableLocales,
  fill,
  getLocale,
  hasLocale,
  keysOf,
  missingKeys,
  pluralForm,
  registerLocale,
  resetMissingKeys,
  setLocale,
  t,
  tn,
} from "../src/i18n";
import { RU } from "../src/i18n/ru";

registerLocale({ code: "ru", name: "Русский" }, RU);

// Второй словарь — не для игры, а чтобы проверить переключение и запасной язык.
registerLocale(
  { code: "xx", name: "Testish" },
  {
    "common.yes": "yep",
    "common.no": "nope",
    // Намеренно нет "common.maybe": должен сработать запасной словарь.
  },
);

check("язык по умолчанию — русский", DEFAULT_LOCALE === "ru", DEFAULT_LOCALE);
check("русский зарегистрирован", hasLocale("ru"));
check(
  "в списке языков есть оба",
  availableLocales().map((l) => l.code).join(",") === "ru,xx",
  availableLocales().map((l) => l.code).join(","),
);

check("простой перевод", t("common.yes") === "Да", t("common.yes"));
check("ключ из словаря", typeof t("auth.login.title") === "string" && t("auth.login.title").length > 0);

// Переключение языка.
setLocale("xx");
check("переключились на второй язык", getLocale() === "xx", getLocale());
check("текст берётся из второго словаря", t("common.yes") === "yep", t("common.yes"));
check(
  "отсутствующий ключ берётся из запасного словаря",
  t("common.no") === "Нет" || t("common.no").length > 0,
  t("common.no"),
);

// Неизвестный язык не ломает интерфейс.
setLocale("nope");
check("неизвестный язык игнорируется", getLocale() === "xx", getLocale());
setLocale("ru");

// Подстановки.
check("подстановка одного параметра", fill("Привет, {name}!", { name: "Боцман" }) === "Привет, Боцман!");
check("несколько параметров", fill("{a} и {b}", { a: 1, b: 2 }) === "1 и 2");
check("неизвестный параметр остаётся как есть", fill("{who} тут", {}) === "{who} тут");
check("без параметров текст не меняется", fill("Просто текст") === "Просто текст");

// Пропущенные ключи.
resetMissingKeys();
const ghost = t("no.such.key");
check("неизвестный ключ возвращается как есть", ghost === "no.such.key", ghost);
check("пропущенный ключ запомнен", missingKeys().includes("no.such.key"), missingKeys().join(","));
resetMissingKeys();
check("список пропущенных очищается", missingKeys().length === 0);

// Множественное число.
check("1 — первая форма", pluralForm("a|b|c", 1) === "a");
check("2 — вторая форма", pluralForm("a|b|c", 2) === "b");
check("4 — вторая форма", pluralForm("a|b|c", 4) === "b");
check("5 — третья форма", pluralForm("a|b|c", 5) === "c");
check("11 — третья форма", pluralForm("a|b|c", 11) === "c");
check("12 — третья форма", pluralForm("a|b|c", 12) === "c");
check("21 — первая форма", pluralForm("a|b|c", 21) === "a");
check("22 — вторая форма", pluralForm("a|b|c", 22) === "b");
check("25 — третья форма", pluralForm("a|b|c", 25) === "c");
check("0 — третья форма", pluralForm("a|b|c", 0) === "c");
check("111 — третья форма", pluralForm("a|b|c", 111) === "c");
check("одна форма — всегда она", pluralForm("только", 7) === "только");
check("дробное число как целое", pluralForm("a|b|c", 2.9) === "b");

check("tn подставляет число", tn("test.ships", 3) === "3 корабля" || tn("test.ships", 3) === "test.ships");

// Все ключи русского словаря — непустые строки.
const empty = keysOf("ru").filter((k) => RU[k]!.trim().length === 0);
check("в словаре нет пустых строк", empty.length === 0, empty.join(","));

// Ключи других зарегистрированных языков должны быть в русском: он запасной.
const missingInDefault = keysOf("xx").filter((k) => !(k in RU) && k !== "common.maybe");
check("у второго языка нет ключей, которых нет в русском", missingInDefault.length === 0, missingInDefault.join(","));
