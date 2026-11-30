import { timingSafeEqual } from "node:crypto";

/**
 * Проверка статического токена из заголовка `Authorization: Bearer ...`.
 * Сравнение за постоянное время, чтобы по задержке нельзя было подобрать токен по символам.
 */
export function bearerMatches(authorization: string | undefined, expected: string): boolean {
  if (!authorization?.startsWith("Bearer ")) return false;
  const given = Buffer.from(authorization.slice(7));
  const want = Buffer.from(expected);
  if (given.length !== want.length) return false;
  return timingSafeEqual(given, want);
}
