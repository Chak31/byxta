/**
 * Вход через внешних провайдеров на клиенте (этап 1.2).
 *
 * Сервер после возврата от провайдера отправляет браузер обратно с результатом
 * во фрагменте адреса: `#oauth=status=...&access_token=...`. Фрагмент разбираем один раз
 * и сразу убираем из адресной строки, чтобы токен не остался в истории браузера
 * и не попал в закладку.
 */
import { OAUTH_FRAGMENT_KEY, type OAuthProvider } from "@buhta/shared/oauth";
import { post, saveSession, type TokenPair } from "./api";

export interface OAuthResult {
  status: "logged_in" | "link_required" | "error";
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  linkToken?: string;
  email?: string;
  needsEmail?: boolean;
  reason?: string;
}

/** Разобрать фрагмент и вычистить адрес. Возвращает null, если возврата от провайдера не было. */
export function consumeOAuthFragment(): OAuthResult | null {
  const hash = location.hash.startsWith("#") ? location.hash.slice(1) : location.hash;
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const raw = params.get(OAUTH_FRAGMENT_KEY);
  if (!raw) return null;

  const result = new URLSearchParams(raw);
  const status = result.get("status");
  location.replace(`${location.pathname}${location.search}`);

  if (status === "logged_in") {
    return {
      status,
      accessToken: result.get("access_token") ?? undefined,
      refreshToken: result.get("refresh_token") ?? undefined,
      expiresIn: Number(result.get("expires_in") ?? 0),
      needsEmail: result.get("needs_email") === "1",
    };
  }
  if (status === "link_required") {
    return {
      status,
      linkToken: result.get("link_token") ?? undefined,
      email: result.get("email") ?? undefined,
    };
  }
  return { status: "error", reason: result.get("reason") ?? "oauth_failed" };
}

/** Сохранить сессию из результата входа. */
export function applyOAuthSession(result: OAuthResult): void {
  if (result.status !== "logged_in" || !result.accessToken || !result.refreshToken) return;
  saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken });
}

/** Уйти на страницу провайдера. Дальше браузер вернётся уже на клиент. */
export function beginOAuth(provider: OAuthProvider): void {
  location.assign(`/auth/oauth/${provider}/start`);
}

let cached: Promise<OAuthProvider[]> | null = null;

/**
 * Какие способы входа включены на сервере. Кнопка выключенного провайдера остаётся
 * неактивной с подсказкой, а не ведёт на ошибку.
 */
export function oauthProviders(): Promise<OAuthProvider[]> {
  cached ??= fetch("/auth/oauth/providers")
    .then((res) => (res.ok ? (res.json() as Promise<{ providers?: OAuthProvider[] }>) : { providers: [] }))
    .then((data) => data.providers ?? [])
    .catch(() => []);
  return cached;
}

/** Подтвердить связывание с существующим аккаунтом паролем. */
export function confirmOAuthLink(linkToken: string, password: string): Promise<TokenPair> {
  return post<TokenPair>("/auth/oauth/confirm", { linkToken, password });
}
