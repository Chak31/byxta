/**
 * Маршруты внешнего входа (этап 1.2).
 *
 * Два шага, оба GET — так работают редиректы провайдера и так проще для браузера:
 *  GET /auth/oauth/:provider/start    → 302 на страницу провайдера
 *  GET /auth/oauth/:provider/callback → 302 обратно на клиент с результатом во фрагменте
 *
 * Результат отдаём во фрагменте (`#oauth=...`), а не в query: фрагмент не попадает
 * в Referer, в логи прокси и в историю серверов, а токен доступа — всё-таки секрет.
 *
 * `?format=json` нужен тестам и отладке: вместо редиректа отдаём тот же результат JSON-ом.
 */
import type { FastifyInstance } from "fastify";
import { isOAuthProvider, OAUTH_FRAGMENT_KEY, type OAuthProvider } from "@buhta/shared/oauth";
import { AuthError } from "./auth/service";
import type { OAuthService } from "./oauth/service";

export interface OAuthRoutes {
  oauth: OAuthService;
  webOrigin: string;
}

interface StartQuery {
  format?: string;
}

interface CallbackQuery {
  code?: string;
  state?: string;
  error?: string;
  format?: string;
}

interface LinkBody {
  linkToken?: string;
  password?: string;
}

function assertProvider(value: string): OAuthProvider {
  if (!isOAuthProvider(value)) throw new AuthError(404, "provider_disabled");
  return value;
}

/** Куда вернуть браузер: на клиент, с результатом во фрагменте. */
function clientRedirect(webOrigin: string, params: Record<string, string>): string {
  const search = new URLSearchParams(params).toString();
  return `${webOrigin}/#${OAUTH_FRAGMENT_KEY}=${search}`;
}

export function registerOAuthRoutes(app: FastifyInstance, { oauth, webOrigin }: OAuthRoutes): void {
  app.get<{ Params: { provider: string }; Querystring: StartQuery }>(
    "/auth/oauth/:provider/start",
    async (req, reply) => {
      const provider = assertProvider(req.params.provider);
      const url = await oauth.start(provider);
      if (req.query.format === "json") return { url };
      return reply.redirect(url, 302);
    },
  );

  app.get<{ Params: { provider: string }; Querystring: CallbackQuery }>(
    "/auth/oauth/:provider/callback",
    async (req, reply) => {
      const asJson = req.query.format === "json";
      const provider = req.params.provider;

      try {
        if (!isOAuthProvider(provider)) throw new AuthError(404, "provider_disabled");
        // Провайдер может вернуть отказ вместо кода — это не ошибка сервера, а отказ человека.
        if (req.query.error) throw new AuthError(400, "oauth_denied");

        const outcome = await oauth.callback(provider, { code: req.query.code, state: req.query.state });

        if (outcome.status === "link_required") {
          if (asJson) return { status: "link_required", linkToken: outcome.linkToken, email: outcome.email };
          return reply.redirect(
            clientRedirect(webOrigin, { status: "link_required", link_token: outcome.linkToken, email: outcome.email }),
            302,
          );
        }

        const { accessToken, refreshToken, expiresIn } = outcome.tokens;
        if (asJson) {
          return { status: "logged_in", accessToken, refreshToken, expiresIn, needsEmail: outcome.needsEmail };
        }
        return reply.redirect(
          clientRedirect(webOrigin, {
            status: "logged_in",
            access_token: accessToken,
            refresh_token: refreshToken,
            expires_in: String(expiresIn),
            needs_email: outcome.needsEmail ? "1" : "0",
          }),
          302,
        );
      } catch (err) {
        const code = err instanceof AuthError ? err.code : "oauth_failed";
        if (asJson) throw err;
        return reply.redirect(clientRedirect(webOrigin, { status: "error", reason: code }), 302);
      }
    },
  );

  /**
   * Подтверждение связывания с существующим аккаунтом — единственный шаг, где нужен пароль.
   * Провайдер в пути не нужен: ожидание однозначно определяется linkToken.
   */
  app.post<{ Body: LinkBody }>("/auth/oauth/confirm", async (req) => {
    const linkToken = req.body?.linkToken ?? "";
    const password = req.body?.password ?? "";
    if (!linkToken || !password) throw new AuthError(400, "link_expired");
    return oauth.confirmLink(linkToken, password);
  });

  /**
   * Какие способы входа доступны. Клиент по этому списку решает, включать ли кнопки:
   * без ключей провайдера кнопка вела бы на 404, а это выглядит как поломка.
   */
  app.get("/auth/oauth/providers", async () => ({
    providers: oauth.enabled(),
  }));
}
