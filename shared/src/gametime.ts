/**
 * Игровое время, положение солнца и луны.
 *
 * Один игровой день = 5 реальных часов, то есть 1 игровой час = 12.5 реальных минут.
 * Восход в 06:00, закат в 18:00 — фиксированы, сезонов нет.
 *
 * Солнце идёт по кругу с наклоном: встаёт на востоке, проходит высоко над
 * островом и садится на западе, ночью уходит под горизонт с другой стороны.
 * Всё считается из одного числа часов — чистая функция, тестируется без движка.
 */

/** Сутки в реальных минутах. 5 часов. */
export const GAME_DAY_REAL_MINUTES = 300;

/** Реальных минут на один игровой час. */
export const REAL_MINUTES_PER_GAME_HOUR = GAME_DAY_REAL_MINUTES / 24;

/** Игровых часов за одну реальную секунду. */
export const GAME_HOURS_PER_REAL_SECOND = 24 / (GAME_DAY_REAL_MINUTES * 60);

/** Длина лунного цикла в игровых днях. Нулевой день — полнолуние. */
export const LUNAR_CYCLE_DAYS = 30;

/**
 * Наклон суточной орбиты. Без наклона солнце проходит ровно через зенит,
 * и дуга выглядит неестественно. 32° дают полуденную высоту около 0.85.
 */
const ORBIT_TILT = (32 * Math.PI) / 180;

/** Точка восхода. Закат — напротив неё. */
const EAST: [number, number, number] = normalize([0.2, 0, 0.97]);

const NOON_COLOR: [number, number, number] = [1, 0.98, 0.94];
/** Закат краснее, восход розовее — так они различимы по цвету. */
const SUNSET_COLOR: [number, number, number] = [1, 0.42, 0.18];
const SUNRISE_COLOR: [number, number, number] = [1, 0.58, 0.44];
const NIGHT_COLOR: [number, number, number] = [0.45, 0.55, 0.8];

/** Начало и конец сумерек по часам. Ночь включается плавно, а не рывком. */
const DAWN_START = 4.5;
const DAWN_END = 6.5;
const DUSK_START = 17.5;
const DUSK_END = 19.75;

export interface SunState {
  /** Направление из сцены к солнцу. Нормализовано. */
  to: [number, number, number];
  /** Цвет диска. */
  color: [number, number, number];
  /** Высота над горизонтом: sin угла, от -1 до 1. */
  elevation: number;
  /** 0 — день, 1 — ночь. Меняется плавно, по часам. */
  nightMix: number;
  /** Солнце над горизонтом. */
  above: boolean;
}

export interface MoonState {
  /** Направление из сцены к луне. Нормализовано. */
  to: [number, number, number];
  /** Высота над горизонтом, от -1 до 1. */
  elevation: number;
  /** Фаза: 0 — полнолуние, 0.5 — новолуние. */
  phase: number;
  /** Доля освещённого диска, 0…1. */
  illumination: number;
  /** Номер игрового дня с начала мира. */
  dayIndex: number;
  /** Сегодня полнолуние. */
  isFullMoon: boolean;
  /** Луна над горизонтом. */
  above: boolean;
}

function normalize(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function mix(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Плавная ступенька: 0 до края, 1 после, с мягкими концами. */
function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Привести часы к диапазону 0–24. */
export function normalizeHours(hours: number): number {
  const wrapped = hours % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}

/**
 * Направление на светило по его часовому углу.
 *
 * Круг задан в базисе: восток (горизонталь) и поднятая на наклон вертикаль.
 * Оба единичные и перпендикулярны, поэтому результат всегда нормализован.
 */
function orbitDirection(theta: number): [number, number, number] {
  const n: [number, number, number] = [EAST[2], 0, -EAST[0]];
  const ct = Math.cos(ORBIT_TILT);
  const st = Math.sin(ORBIT_TILT);
  const v: [number, number, number] = [st * n[0], ct, st * n[2]];

  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return normalize([EAST[0] * c + v[0] * s, v[1] * s, EAST[2] * c + v[2] * s]);
}

/** Часовой угол солнца: 0 в 06:00, π/2 в полдень, π в 18:00. */
function sunTheta(hours: number): number {
  return ((normalizeHours(hours) - 6) / 24) * Math.PI * 2;
}

/**
 * Положение солнца и состояние неба по игровому времени.
 *
 * 06:00 — восход, 12:00 — полдень, 18:00 — закат, 00:00 — глубокая ночь.
 * Ночь задаётся часами, а не высотой: у горизонта высота меняется слишком
 * быстро, и переход получался рывком за пару минут.
 */
export function sunAt(hours: number): SunState {
  const h = normalizeHours(hours);
  const to = orbitDirection(sunTheta(h));
  const elevation = to[1];

  // Днём почти белый, у горизонта тёплый. Закат краснее восхода.
  const horizonColor = h < 12 ? SUNRISE_COLOR : SUNSET_COLOR;
  const dayColor = mix(horizonColor, NOON_COLOR, smooth(elevation / 0.55));

  let nightMix: number;
  if (h < DAWN_START) nightMix = 1;
  else if (h < DAWN_END) nightMix = 1 - smooth((h - DAWN_START) / (DAWN_END - DAWN_START));
  else if (h < DUSK_START) nightMix = 0;
  else if (h < DUSK_END) nightMix = smooth((h - DUSK_START) / (DUSK_END - DUSK_START));
  else nightMix = 1;

  // Под горизонтом солнце уже не светит тёплым: цвет уходит в холодный.
  const color = mix(dayColor, NIGHT_COLOR, nightMix);

  return { to, color, elevation, nightMix, above: elevation > 0 };
}

/**
 * Номер игрового дня с начала мира. От него считается фаза луны.
 * Часы могут накапливаться за 24 — берём целые сутки.
 */
export function dayIndexAt(worldHours: number): number {
  const days = Math.floor(worldHours / 24);
  return days < 0 ? 0 : days;
}

/** Фаза луны для номера дня: 0 — полнолуние, 0.5 — новолуние. */
export function lunarPhaseOf(dayIndex: number): number {
  const d = ((dayIndex % LUNAR_CYCLE_DAYS) + LUNAR_CYCLE_DAYS) % LUNAR_CYCLE_DAYS;
  return d / LUNAR_CYCLE_DAYS;
}

/** Сколько игровых дней осталось до ближайшего полнолуния. 0 — сегодня. */
export function lunarDaysUntil(worldHours: number): number {
  const day = dayIndexAt(worldHours);
  const into = ((day % LUNAR_CYCLE_DAYS) + LUNAR_CYCLE_DAYS) % LUNAR_CYCLE_DAYS;
  return into === 0 ? 0 : LUNAR_CYCLE_DAYS - into;
}

/**
 * Положение луны, её фаза и признак полнолуния.
 *
 * Луна идёт по тому же кругу, что и солнце, но сдвинута на 12 часов:
 * в полнолуние она встаёт на востоке ровно тогда, когда солнце садится на западе.
 *
 * @param worldHours часы с начала мира, могут превышать 24
 */
export function moonAt(worldHours: number): MoonState {
  const dayIndex = dayIndexAt(worldHours);
  const to = orbitDirection(sunTheta(worldHours + 12));
  const elevation = to[1];

  const phase = lunarPhaseOf(dayIndex);
  // Полнолуние — освещён весь диск, новолуние — ничего.
  const illumination = (1 + Math.cos(phase * Math.PI * 2)) / 2;

  return {
    to,
    elevation,
    phase,
    illumination,
    dayIndex,
    isFullMoon: dayIndex % LUNAR_CYCLE_DAYS === 0,
    above: elevation > 0,
  };
}

/**
 * Продвинуть часы на прошедшие реальные миллисекунды.
 * Возвращает часы внутри суток и число прошедших суток — для счётчика дней.
 */
export function advanceClock(
  hours: number,
  days: number,
  realMs: number,
  speed = 1,
): { hours: number; days: number } {
  const total = hours + (realMs / 1000) * GAME_HOURS_PER_REAL_SECOND * speed;
  const whole = Math.floor(total / 24);
  return { hours: total - whole * 24, days: days + whole };
}

/** Оставить для совместимости: прибавить время к часам без счётчика дней. */
export function advanceHours(hours: number, realMs: number, speed = 1): number {
  return advanceClock(hours, 0, realMs, speed).hours;
}

/** Подпись времени для интерфейса: 17.7 → «17:42». */
export function formatGameTime(hours: number): string {
  const h = normalizeHours(hours);
  const totalMinutes = Math.round(h * 60);
  const hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Словесное имя части суток — для панели и подсказок. */
export function phaseNameOf(hours: number): string {
  const h = normalizeHours(hours);
  if (h < DAWN_START) return "ночь";
  if (h < 7) return "рассвет";
  if (h < 11) return "утро";
  if (h < 15) return "день";
  if (h < DUSK_START) return "вечер";
  if (h < DUSK_END) return "закат";
  return "ночь";
}

/**
 * Название фазы луны для интерфейса.
 * Считается по доле освещённого диска, а не по номеру дня: так название
 * всегда совпадает с тем, что игрок видит в небе.
 */
export function moonPhaseName(moon: MoonState): string {
  if (moon.isFullMoon) return "полнолуние";

  const lit = moon.illumination;
  // Растёт она или убывает — по положению в цикле.
  const waxing = moon.phase > 0.5;

  if (lit < 0.04) return "новолуние";
  if (lit < 0.22) return waxing ? "молодой месяц" : "старый месяц";
  if (lit < 0.45) return waxing ? "растущая" : "убывающая";
  if (lit < 0.55) return waxing ? "первая четверть" : "последняя четверть";
  if (lit < 0.8) return waxing ? "прибывающая" : "убывающая";
  return "почти полная";
}

/** Сколько реальных минут осталось до события в игровых часах. */
export function realMinutesUntil(fromHours: number, toHours: number): number {
  let delta = normalizeHours(toHours) - normalizeHours(fromHours);
  if (delta < 0) delta += 24;
  return delta * REAL_MINUTES_PER_GAME_HOUR;
}
