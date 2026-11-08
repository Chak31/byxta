import { AuthError } from "./auth/service";
import { verifyAccessToken } from "./auth/tokens";

/**
 * Идентификатор игрока из заголовка Authorization.
 *
 * Вынесено отдельно, чтобы все маршруты проверяли токен одинаково: если
 * проверка разойдётся между файлами, где-то откроется дыра.
 */
export function makeCurrentUser(jwtSecret: string) {
  return async function currentUserId(authorization: string | undefined): Promise<string> {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    const userId = token ? await verifyAccessToken(token, jwtSecret) : null;
    if (!userId) throw new AuthError(401, "unauthorized");
    return userId;
  };
}
