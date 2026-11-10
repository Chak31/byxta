/**
 * Единый формат длительности для всех панелей и подсказок.
 *
 * Вывод по величине:
 *   59 с            -> "59 с"
 *   4 мин 05 с      -> "4 мин 05 с"
 *   2 ч 15 мин      -> "2 ч 15 мин 00 с"  (секунды всегда, когда есть часы)
 *   3 дн 04 ч 12 мин 09 с
 *
 * Компактный вариант (для таймеров в тесных местах) — formatCountdown:
 *   "04:12", "2:15:09", "3д 04:12:09".
 */

const SEC = 1;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Разбивает секунды на дни, часы, минуты, секунды. Отрицательные и дробные приводятся к целым. */
export function splitDuration(totalSeconds: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const t = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(t / DAY);
  const hours = Math.floor((t % DAY) / HOUR);
  const minutes = Math.floor((t % HOUR) / MIN);
  const seconds = t % MIN;
  return { days, hours, minutes, seconds };
}

/**
 * Человеческая длительность: «3 дн 04 ч 12 мин 09 с».
 * Старшие нулевые единицы пропускаются, младшие — нет:
 * «4 мин 05 с», «2 ч 00 мин 00 с», «59 с».
 */
export function formatDuration(totalSeconds: number): string {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  if (days > 0) return `${days} дн ${pad2(hours)} ч ${pad2(minutes)} мин ${pad2(seconds)} с`;
  if (hours > 0) return `${hours} ч ${pad2(minutes)} мин ${pad2(seconds)} с`;
  if (minutes > 0) return `${minutes} мин ${pad2(seconds)} с`;
  return `${seconds} с`;
}

/**
 * Компактный таймер для обратного отсчёта: «04:12», «2:15:09», «3д 04:12:09».
 */
export function formatCountdown(totalSeconds: number): string {
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  if (days > 0) return `${days}д ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}
