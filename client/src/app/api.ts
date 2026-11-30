import type { ClientEvent } from "@buhta/shared/analytics";

const SESSION_KEY = "buhta.session";

export interface Session {
  accessToken: string;
  refreshToken: string;
}

export interface TokenPair extends Session {
  expiresIn: number;
}

export interface CodeSent {
  status: string;
  devCode?: string;
}

export interface Me {
  id: string;
  email: string;
  nickname: string;
  islandId: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function loadSession(): Session | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

async function request<T>(method: string, path: string, body?: unknown, accessToken?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? "unknown");
  return data as T;
}

export function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>("POST", path, body);
}

/**
 * Событие воронки от клиента (session_start при входе в игру).
 * Ошибка аналитики не должна мешать игроку, поэтому всё молча проглатывается.
 */
export function trackClientEvent(event: ClientEvent): void {
  if (!loadSession()) return;
  void authed("POST", "/analytics/events", { event }).catch(() => {});
}

/**
 * Событие exit при закрытии страницы. Обычный fetch может не успеть до выгрузки,
 * поэтому используем keepalive. Токен берём из сессии без обновления: при закрытии
 * вкладки делать refresh-запрос уже поздно.
 */
export function sendExitEvent(): void {
  const session = loadSession();
  if (!session) return;
  void fetch("/analytics/events", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json", authorization: `Bearer ${session.accessToken}` },
    body: JSON.stringify({ event: "exit" satisfies ClientEvent }),
  }).catch(() => {});
}

export async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
  const session = loadSession();
  if (!session) throw new ApiError(401, "unauthorized");
  try {
    return await request<T>(method, path, body, session.accessToken);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401) throw err;
    const fresh = await post<TokenPair>("/auth/refresh", { refreshToken: session.refreshToken }).catch(() => {
      clearSession();
      throw new ApiError(401, "unauthorized");
    });
    saveSession(fresh);
    return request<T>(method, path, body, fresh.accessToken);
  }
}
