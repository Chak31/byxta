/**
 * Ускорение стройки за дублоны: одна цена на весь проект.
 *
 * 5 дублонов за минуту остатка, считая неполную минуту за целую.
 * Так игрок сам решает: ждать или платить, и сумма честно падает со временем.
 */

/** Цена одной минуты ускорения в дублонах. */
export const DUBLONS_PER_MINUTE = 5;

/** Сколько дублонов стоит досрочно закончить стройку. */
export function speedupPrice(msLeft: number): number {
  if (msLeft <= 0) return 0;
  return Math.max(1, Math.ceil(msLeft / 60_000)) * DUBLONS_PER_MINUTE;
}

/** Цена словами: «8 дублонов», «1 дублон», «12 дублонов». */
export function dubloonsText(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} дублон`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} дублона`;
  return `${n} дублонов`;
}
