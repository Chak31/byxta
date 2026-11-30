/**
 * Настройки OAuth-провайдеров (этап 1.2).
 *
 * Адреса, права доступа и способ передачи токена по умолчанию взяты из документации
 * провайдеров. Адреса можно переопределить через окружение — это нужно тестам
 * (поднимают локальный сервер вместо настоящего) и стендам.
 *
 * Провайдер включён только если заданы OAUTH_<PROVIDER>_CLIENT_ID и OAUTH_<PROVIDER>_CLIENT_SECRET.
 * Без пары ключей кнопка входа просто не работает, а сервер отвечает 404: так локальная
 * разработка не требует чужих секретов.
 */
import { OAUTH_PROVIDERS, type OAuthProfile, type OAuthProvider } from "@buhta/shared/oauth";

export type UserinfoAuth = "bearer" | "oauth" | "query";

export interface OAuthClient {
  provider: OAuthProvider;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scope: string;
  redirectUri: string;
  /** VK ID и Google работают по OAuth 2.1 с PKCE, Яндекс — без него. */
  pkce: boolean;
  userinfoAuth: UserinfoAuth;
}

interface ProviderDefaults {
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scope: string;
  pkce: boolean;
  userinfoAuth: UserinfoAuth;
}

const DEFAULTS: Record<OAuthProvider, ProviderDefaults> = {
  vk: {
    authorizeUrl: "https://id.vk.com/authorize",
    tokenUrl: "https://id.vk.com/oauth2/auth",
    userinfoUrl: "https://id.vk.com/oauth2/user_info",
    scope: "email",
    pkce: true,
    userinfoAuth: "query",
  },
  yandex: {
    authorizeUrl: "https://oauth.yandex.ru/authorize",
    tokenUrl: "https://oauth.yandex.ru/token",
    userinfoUrl: "https://login.yandex.ru/info?format=json",
    scope: "",
    pkce: false,
    userinfoAuth: "oauth",
  },
  google: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
    scope: "openid email profile",
    pkce: true,
    userinfoAuth: "bearer",
  },
};

export function envPrefix(provider: OAuthProvider): string {
  return `OAUTH_${provider.toUpperCase()}_`;
}

/** Собирает настройки включённых провайдеров. Отсутствие ключей — не ошибка конфигурации. */
export function loadOAuthClients(
  env: NodeJS.ProcessEnv,
  publicUrl: string,
): Partial<Record<OAuthProvider, OAuthClient>> {
  const clients: Partial<Record<OAuthProvider, OAuthClient>> = {};
  for (const provider of OAUTH_PROVIDERS) {
    const prefix = envPrefix(provider);
    const clientId = env[`${prefix}CLIENT_ID`]?.trim();
    const clientSecret = env[`${prefix}CLIENT_SECRET`]?.trim();
    if (!clientId || !clientSecret) continue;
    const defaults = DEFAULTS[provider];
    clients[provider] = {
      provider,
      clientId,
      clientSecret,
      authorizeUrl: env[`${prefix}AUTHORIZE_URL`]?.trim() || defaults.authorizeUrl,
      tokenUrl: env[`${prefix}TOKEN_URL`]?.trim() || defaults.tokenUrl,
      userinfoUrl: env[`${prefix}USERINFO_URL`]?.trim() || defaults.userinfoUrl,
      scope: env[`${prefix}SCOPE`] ?? defaults.scope,
      redirectUri: env[`${prefix}REDIRECT_URI`]?.trim() || `${publicUrl}/auth/oauth/${provider}/callback`,
      pkce: env[`${prefix}PKCE`] ? env[`${prefix}PKCE`] === "1" : defaults.pkce,
      userinfoAuth: defaults.userinfoAuth,
    };
  }
  return clients;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function firstEmail(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  for (const item of value) {
    const email = str(item);
    if (email && email.includes("@")) return email.toLowerCase();
  }
  return null;
}

/**
 * Приводит ответ провайдера к общему виду. Каждый провайдер отдаёт свой формат:
 * VK — объект `user`, Яндекс — плоский профиль с `default_email`, Google — OpenID Connect.
 * Неизвестный формат считается ошибкой: лучше отказать во входе, чем создать пустой аккаунт.
 */
export function parseProfile(provider: OAuthProvider, json: unknown): OAuthProfile {
  const data = (json ?? {}) as Record<string, unknown>;

  if (provider === "vk") {
    const user = (data.user ?? data) as Record<string, unknown>;
    const subject = str(user.user_id) ?? str(user.id);
    if (!subject) throw new Error("vk profile has no user_id");
    const name = [str(user.first_name), str(user.last_name)].filter(Boolean).join(" ");
    return {
      provider,
      subject,
      email: str(user.email)?.toLowerCase() ?? null,
      emailVerified: Boolean(str(user.email)),
      nickname: name || str(user.screen_name),
    };
  }

  if (provider === "yandex") {
    const subject = str(data.id) ?? str(data.client_id);
    if (!subject) throw new Error("yandex profile has no id");
    const email = str(data.default_email)?.toLowerCase() ?? firstEmail(data.emails);
    return {
      provider,
      subject,
      email,
      // Яндекс подтверждает почту только явным флагом; иначе считаем неподтверждённой.
      emailVerified: Boolean(email) && data.is_email_verified === true,
      nickname: str(data.display_name) ?? str(data.real_name) ?? str(data.login),
    };
  }

  const subject = str(data.sub);
  if (!subject) throw new Error("google profile has no sub");
  const email = str(data.email)?.toLowerCase() ?? null;
  return {
    provider,
    subject,
    email,
    emailVerified: Boolean(email) && data.email_verified === true,
    nickname: str(data.name) ?? str(data.given_name),
  };
}
