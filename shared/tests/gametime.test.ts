import { check } from "./check";
import {
  GAME_DAY_REAL_MINUTES,
  GAME_HOURS_PER_REAL_SECOND,
  REAL_MINUTES_PER_GAME_HOUR,
  advanceClock,
  advanceHours,
  dayIndexAt,
  formatGameTime,
  moonAt,
  normalizeHours,
  sunAt,
} from "../src/gametime";

// --- длина суток

check("сутки: 5 реальных часов", GAME_DAY_REAL_MINUTES === 300);
check("сутки: 1 игровой час = 12.5 реальных минут", REAL_MINUTES_PER_GAME_HOUR === 12.5);
check(
  "сутки: за 12.5 реальных минут проходит ровно 1 игровой час",
  Math.abs(advanceHours(0, 12.5 * 60 * 1000) - 1) < 1e-9,
  String(advanceHours(0, 12.5 * 60 * 1000)),
);
check(
  "сутки: за 5 реальных часов проходят полные сутки",
  Math.abs(normalizeHours(advanceHours(0, 300 * 60 * 1000))) < 1e-9,
);
check(
  "сутки: часов за секунду — 0.001667",
  Math.abs(GAME_HOURS_PER_REAL_SECOND - 24 / 18000) < 1e-12,
);

// --- нормализация

check("нормализация: 25 → 1", Math.abs(normalizeHours(25) - 1) < 1e-9);
check("нормализация: -1 → 23", Math.abs(normalizeHours(-1) - 23) < 1e-9);
check("нормализация: 24 → 0", normalizeHours(24) === 0);

// --- высота солнца

const sunrise = sunAt(6);
const noon = sunAt(12);
const sunset = sunAt(18);
const midnight = sunAt(0);

check("6:00 солнце на горизонте", Math.abs(sunrise.elevation) < 0.02, String(sunrise.elevation));
check("12:00 солнце высоко", noon.elevation > 0.8, String(noon.elevation));
check("18:00 солнце на горизонте", Math.abs(sunset.elevation) < 0.02, String(sunset.elevation));
check("0:00 солнце под горизонтом", midnight.elevation < -0.8, String(midnight.elevation));

check(
  "высота растёт от 6:00 к 12:00",
  sunAt(7).elevation < sunAt(9).elevation && sunAt(9).elevation < sunAt(11).elevation,
);
check(
  "высота падает от 12:00 к 18:00",
  sunAt(13).elevation > sunAt(15).elevation && sunAt(15).elevation > sunAt(17).elevation,
);

// --- направление всегда единичное

let unitOk = true;
for (let h = 0; h < 24; h += 0.5) {
  const len = Math.hypot(...sunAt(h).to);
  if (Math.abs(len - 1) > 1e-9) unitOk = false;
}
check("направление на солнце всегда нормализовано", unitOk);

// --- солнце идёт по кругу, поворачивая всё время в одну сторону

const azimuth = (h: number) => Math.atan2(sunAt(h).to[0], sunAt(h).to[2]);
let azimuthOk = true;
let previous = azimuth(6);
for (let h = 6.5; h <= 18; h += 0.5) {
  const current = azimuth(h);
  // Считаем приращение по модулю 2π: у запада угол переходит через π.
  let delta = current - previous;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  // Светило крутится в одну сторону: приращение всегда одного знака.
  if (delta < 1e-9) azimuthOk = false;
  previous = current;
}
check("солнце поворачивает в одну сторону от восхода к закату", azimuthOk);

// --- nightMix плавный

check("nightMix днём 0", sunAt(12).nightMix === 0);
check("nightMix ночью 1", sunAt(0).nightMix === 1);
check("nightMix в 18:00 ещё не ночь", sunAt(18).nightMix < 0.2, String(sunAt(18).nightMix));

// Рывок — это скачок, не объяснимый шагом времени. Считаем на шаге 0.01 игрового
// часа и сравниваем с тем, что дал бы равномерный переход за 0.25 по высоте.
let smoothOk = true;
let maxJump = 0;
let prev = sunAt(0).nightMix;
for (let h = 0.01; h < 24; h += 0.01) {
  const cur = sunAt(h).nightMix;
  const jump = Math.abs(cur - prev);
  if (jump > maxJump) maxJump = jump;
  // 0.03 за шаг — это ~0.005 в реальную секунду, глаз такое не видит.
  if (jump > 0.03) smoothOk = false;
  prev = cur;
}
check("nightMix меняется без рывков", smoothOk, `макс скачок ${maxJump.toFixed(4)}`);

check(
  "переход день → ночь занимает минуты, а не мгновение",
  sunAt(18).nightMix > 0 && sunAt(18).nightMix < 0.2 && sunAt(19).nightMix > 0.5,
  `18:00 ${sunAt(18).nightMix.toFixed(2)}, 19:00 ${sunAt(19).nightMix.toFixed(2)}`,
);

let inRange = true;
for (let h = 0; h < 24; h += 0.25) {
  const n = sunAt(h).nightMix;
  if (n < 0 || n > 1) inRange = false;
}
check("nightMix всегда в пределах 0…1", inRange);

// --- цвет

check("цвет на закате тёплый", sunAt(18).color[2] < sunAt(18).color[0], sunAt(18).color.join(","));
check("цвет в полдень почти белый", sunAt(12).color[2] > 0.9 && sunAt(12).color[0] > 0.95);
check("цвет ночью холодный", sunAt(0).color[2] > sunAt(0).color[0], sunAt(0).color.join(","));

// --- солнце идёт с востока на запад, а не встаёт и садится в одной точке

check(
  "восход на востоке, закат на западе",
  sunrise.to[0] > 0.1 && sunset.to[0] < -0.1,
  `восход x=${sunrise.to[0].toFixed(2)}, закат x=${sunset.to[0].toFixed(2)}`,
);
check(
  "ночью солнце уходит на другую сторону",
  midnight.to[0] < -0.2,
  `полночь x=${midnight.to[0].toFixed(2)}`,
);
check(
  "орбита наклонена: полдень не строго в зените",
  noon.elevation > 0.8 && noon.elevation < 0.95,
  String(noon.elevation),
);

// --- ночь задаётся часами, а не высотой

check(
  "рассвет начинается до восхода",
  sunAt(5).nightMix > 0.5 && sunAt(5).nightMix < 1,
  String(sunAt(5).nightMix),
);
check(
  "на рассвете светает постепенно",
  sunAt(5).nightMix > sunAt(5.5).nightMix && sunAt(5.5).nightMix > sunAt(6).nightMix,
);
check(
  "после заката темнеет ещё два часа",
  sunAt(19).nightMix < 1 && sunAt(19.75).nightMix === 1,
  `19:00 ${sunAt(19).nightMix.toFixed(2)}, 19:45 ${sunAt(19.75).nightMix.toFixed(2)}`,
);

// --- луна

check("полнолуние в нулевой день", moonAt(23).isFullMoon);
check("полнолуние каждый 30-й день", moonAt(24 * 30 + 23).isFullMoon);
check("середина цикла — новолуние", moonAt(24 * 15 + 23).illumination < 0.05);
check(
  "в полнолуние освещён весь диск",
  Math.abs(moonAt(23).illumination - 1) < 1e-9,
  String(moonAt(23).illumination),
);
check(
  "в полнолуние луна встаёт на западе, когда солнце садится",
  moonAt(19).elevation > 0 && sunAt(19).elevation < 0,
  `луна ${moonAt(19).elevation.toFixed(2)}, солнце ${sunAt(19).elevation.toFixed(2)}`,
);
check("днём в полнолуние луны не видно", moonAt(12).elevation < 0);
check(
  "фаза меняется плавно, без скачка на стыке цикла",
  Math.abs(moonAt(24 * 29 + 23).illumination - moonAt(24 * 30 + 23).illumination) < 0.25,
);
check("номер дня растёт монотонно", dayIndexAt(0) === 0 && dayIndexAt(47) === 1 && dayIndexAt(24 * 7) === 7);

// --- счётчик дней

// 1 реальный час = 4.8 игрового, значит 2 реальных часа = 9.6 игровых.
// 23:00 + 9.6 = 32.6 → 08:36 следующего дня.
const advanced = advanceClock(23, 0, 2 * 60 * 60 * 1000);
check(
  "переход через полночь увеличивает счётчик дней",
  advanced.days === 1 && Math.abs(advanced.hours - 8.6) < 0.01,
  `дней ${advanced.days}, часов ${advanced.hours.toFixed(2)}`,
);

// --- подпись времени

check("подпись 17.7 → 17:42", formatGameTime(17.7) === "17:42", formatGameTime(17.7));
check("подпись 0 → 00:00", formatGameTime(0) === "00:00");
check("подпись 12 → 12:00", formatGameTime(12) === "12:00");
check("подпись 25.5 → 01:30", formatGameTime(25.5) === "01:30", formatGameTime(25.5));
