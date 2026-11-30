/**
 * OAuth-входы (этап 1.2): VK ID, Яндекс ID, Google.
 *
 * Общая часть для сервера и клиента: список провайдеров и разбор ответа обратного адреса.
 * Правила связывания аккаунтов и выдача токенов живут на сервере — клиент только начинает
 * переход и показывает результат.
 */

export const OAUTH_PROVIDERS = ["vk", "yandex", "google"] as const;

export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/** Что провайдер сообщил о человеке. Поля не гарантированы: VK и Яндекс могут не дать email. */
export interface OAuthProfile {
  provider: OAuthProvider;
  /** Устойчивый идентификатор внутри провайдера. По нему узнаём вернувшегося игрока. */
  subject: string;
  /** null — провайдер не отдал почту. Такой аккаунт создаётся с предупреждением о восстановлении. */
  email: string | null;
  /** Провайдер подтвердил почту сам. Только тогда ставим email_verified_at. */
  emailVerified: boolean;
  /** Подсказка для ника, если провайдер её дал. */
  nickname: string | null;
}

/**
 * Чем может закончиться возврат от провайдера.
 *
 * `link_required` — почта провайдера совпала с уже существующим аккаунтом. Автоматически
 * не сливаем: владелец аккаунта должен подтвердить связывание паролем.
 */
export type OAuthCallbackStatus = "logged_in" | "link_required" | "error";

/** Параметры, которые сервер кладёт во фрагмент адреса клиента после возврата от провайдера. */
export const OAUTH_FRAGMENT_KEY = "oauth";

export interface OAuthFragment {
  status: OAuthCallbackStatus;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  linkToken?: string;
  email?: string;
  /** Аккаунт создан без почты: восстановление пароля недоступно, пока игрок не укажет адрес. */
  needsEmail?: boolean;
  reason?: string;
}
