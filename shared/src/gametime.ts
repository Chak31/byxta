/**
 * Игровое время и положение солнца.
 *
 * Один игровой день = 4 реальных часа, то есть 1 игровой час = 10 реальных минут.
 * Всё остальное (небо, цвет солнца, ночь) считается из одного числа — часов 0–24.
 */

/** Сутки в реальных минутах. 4 часа. */
export const GAME_DAY_REAL_MINUTES = 240;

/** Реальных минут на один игровой час. */
export const REAL_MINUTES_PER_GAME_HOUR = GAME_DAY_REAL_MINUTES / 24;

/** Игровых часов за одну реальную секунду. */
export const GAME_HOURS_PER_REAL_SECOND = 24 / (GAME_DAY_REAL_MINUTES * 60);

export interface SunState {
  /** Направление из сцены к солнцу. Нормализовано. */
  to: [number, number, number];
  /** Цвет диска. */
  color: [number, number, number];
  /** Высота над горизонтом: sin угла, от -1 до 1. */
  elevation: number;
  /** 0 — день, 1 — ночь. Меняется плавно, без рывка. */
  nightMix: number;
}

/** Точка восхода. Закат — напротив неё. */
const EAST: [number, number, number] = normalize([0.2, 0, 0.97]);

/**
 * Насколько вытянута дуга по высоте. Подобрано так, чтобы в 17.7 (закат на
 * экране входа) направление совпало с прежним кадром: (-0.20, 0.14, -0.97).
 */
const HEIGHT_STRETCH = 1.767;

const NOON_COLOR: [number, number, number] = [1, 0.98, 0.94];
const LOW_COLOR: [number, number, number] = [1, 0.55, 0.32];
const NIGHT_COLOR: [number, number, number] = [0.42, 0.52, 0.78];

function normalize(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Привести часы к диапазону 0–24. */
export function normalizeHours(hours: number): number {
  const wrapped = hours % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}

/**
 * Положение солнца и состояние неба по игровому времени.
 *
 * 06:00 — восход, 12:00 — полдень, 18:00 — закат, 00:00 — глубокая ночь.
 * Ночь наступает плавно: nightMix идёт от 0 к 1 на отрезке высоты 0.06…-0.10.
 */
export function sunAt(hours: number): SunState {
  const h = normalizeHours(hours);
  const angle = ((h - 6) / 24) * Math.PI * 2;

  const horizontal = Math.cos(angle);
  const vertical = Math.sin(angle) * HEIGHT_STRETCH;

  const to = normalize([EAST[0] * horizontal, vertical, EAST[2] * horizontal]);
  const elevation = to[1];

  // Днём почти белый, у горизонта тёплый, ночью холодный.
  let color: [number, number, number];
  if (elevation >= 0.5) {
    color = NOON_COLOR;
  } else if (elevation >= 0) {
    color = mix(LOW_COLOR, NOON_COLOR, elevation / 0.5);
  } else {
    color = mix(LOW_COLOR, NIGHT_COLOR, clamp01(-elevation / 0.35));
  }

  // Ночь включается плавно: от высоты 0.03 вниз до -0.22. При 4-часовых сутках
  // это около шести реальных минут от заката до полной темноты.
  const t = clamp01((0.03 - elevation) / 0.25);
  // Плавное начало и конец: без этого звёзды проступают рывком.
  const nightMix = t * t * (3 - 2 * t);

  return { to, color, elevation, nightMix };
}

/** Прибавить к игровому времени прошедшие реальные миллисекунды. */
export function advanceHours(hours: number, realMs: number, speed = 1): number {
  return normalizeHours(hours + (realMs / 1000) * GAME_HOURS_PER_REAL_SECOND * speed);
}

/** Подпись времени для интерфейса: 17.7 → «17:42». */
export function formatGameTime(hours: number): string {
  const h = normalizeHours(hours);
  const totalMinutes = Math.round(h * 60);
  const hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
