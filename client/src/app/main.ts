import { PREVIEW_ISLANDS, getIsland } from "@buhta/shared/island";
import { t } from "@buhta/shared/i18n";
import type { ShipKind } from "@buhta/shared/shipKinds";
import { buildingName } from "@buhta/shared/names";
import { storageLimitBonus } from "@buhta/shared/research";
import { buildingWindowHtml, buildDuration, type BuildingView } from "./buildingWindow";
import { formatGameTime } from "@buhta/shared/gametime";
import { START_ISLAND_INFO, islandFacts } from "./startIslands";
import { PreviewScene } from "../scene/previewScene";
import {
  ApiError,
  authed,
  clearSession,
  loadSession,
  post,
  saveSession,
  sendExitEvent,
  trackClientEvent,
  type CodeSent,
  type Me,
  type TokenPair,
} from "./api";
import {
  ICON_BACK,
  ICON_CHECK,
  ICON_EYE,
  ICON_GOOGLE,
  ICON_LOCK,
  ICON_GEAR,
  ICON_MAIL,
  ICON_USER,
  ICON_USER_CIRCLE,
  ICON_VK,
  ICON_WARN,
  ICON_YANDEX,
} from "./icons";
import {
  bindCapsLock,
  bindPasswordToggle,
  isEmail,
  nicknameProblem,
  passwordStrength,
} from "./formHelpers";
import { islandSilhouette } from "./silhouette";
import { bindTutorialUi, hideTutorial, refreshTutorial } from "./tutorial";
import { REPORT_ICON, mountFeedback, unmountFeedback } from "./feedback";
import { applyOAuthSession, beginOAuth, confirmOAuthLink, consumeOAuthFragment, oauthProviders } from "./oauth";
import type { OAuthProvider } from "@buhta/shared/oauth";
import {
  BUILDING_DEFS,
  BUILDING_KINDS,
  buildSeconds,
  costFor,
  defOf,
  isDecor,
  isUnlocked,
  maxCountFor,
  shapeCells,
  type BuildingCategory,
  type BuildingKind,
} from "@buhta/shared/buildingKinds";
import {
  cardStateOf,
  renderPanel,
  untilText,
  tooltipHtml,
  decorTooltipHtml,
  type PanelState,
  type ResearchView,
  type PanelTab,
} from "./buildPanel";
import { debugPanelWanted, mountDebugPanel, type DebugPanel } from "./debugPanel";
import { LOGIN_LOOK, applyLook } from "./sceneDefaults";
import "./app.css";

import { formatCountdown } from "@buhta/shared/duration";
import { DEFENSE_RANGE } from "@buhta/shared/research";
const SIZE = 40;
const PLATEAU = 0.5;
const SEGMENTS = 1080;
const CODE_TTL_SECONDS = 60;
const THEME_KEY = "buhta.authTheme";

const ui = document.getElementById("ui") as HTMLDivElement;
// Профиль и настройки рисуются в отдельный слой: если писать их в #ui, они
// затирают HUD и нижнюю панель, и после закрытия экрана игра остаётся без кнопок.
const overlay = document.getElementById("overlay") as HTMLDivElement;
const canvas = document.getElementById("app") as HTMLCanvasElement;
const fade = document.getElementById("fade") as HTMLDivElement;
const scrim = document.getElementById("scrim") as HTMLDivElement;

let debugPanel: DebugPanel | null = null;

const MESSAGES: Record<string, string> = {
  invalid_credentials: t("error.invalid_credentials"),
  invalid_code: t("error.invalid_code"),
  invalid_or_expired_code: t("error.code_expired"),
  too_many_attempts: t("error.too_many_attempts"),
  too_many_requests: t("error.rate_limited"),
  email_not_verified: t("error.email_not_verified"),
  invalid_input: t("error.invalid_input"),
  unauthorized: t("error.session_expired"),
  island_already_chosen: t("error.island_taken"),
  email_already_registered: t("error.email_taken"),
  invalid_reset_token: t("error.reset_link_invalid"),
  not_enough_resources: t("error.not_enough_resources"),
  limit_reached: t("error.building_limit"),
  needs_townhall: t("error.townhall_required"),
  needs_water: t("error.water_required"),
  not_unlocked: t("error.locked_by_townhall"),
  no_builders: t("error.builders_busy"),
  cell_occupied: t("error.tile_occupied"),
  not_buildable: t("error.terrain_blocked"),
  no_decor_in_panel: t("error.decor_not_in_panel"),
  still_building: t("error.building_in_progress"),
  max_level: t("error.max_level"),
  not_upgradable: t("error.not_upgradable"),
  building_not_found: t("error.building_missing"),
  not_removable: t("error.cannot_remove"),
};

type AuthTheme = "window" | "clean";

function errorText(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? t("error.unknown");
  return t("error.unreachable");
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function setError(message: string, field?: "email" | "password"): void {
  const el = document.getElementById("err");
  if (el) el.textContent = message;
  if (field) markField(field, message ? "error" : "");
}

function markField(name: string, state: "error" | "ok" | ""): void {
  const field = ui.querySelector<HTMLElement>(`[data-field="${name}"]`);
  if (!field) return;
  field.classList.toggle("is-error", state === "error");
  field.classList.toggle("is-ok", state === "ok");
}

function devHint(devCode?: string): string {
  return devCode
    ? `<div class="dev-hint">${t("main.001")} <b>${esc(devCode)}</b></div>`
    : "";
}

function readTheme(): AuthTheme {
  // Тема одна — вид на игру. Переключателя больше нет.
  return "window";
}

function applyTheme(theme: AuthTheme): void {
  document.body.classList.toggle("theme-clean", theme === "clean");
  document.body.classList.toggle("theme-window", theme === "window");
  localStorage.setItem(THEME_KEY, theme);
  canvas.classList.toggle("is-blurred", theme === "window");
  scrim.hidden = theme !== "window";
}

/** Плавное затемнение вместо мгновенной замены сцены. */
function crossfade(action: () => void): void {
  fade.classList.add("is-on");
  setTimeout(() => {
    action();
    requestAnimationFrame(() => fade.classList.remove("is-on"));
  }, 130);
}

// ---------------------------------------------------------------- сцена

let islandScene: PreviewScene | null = null;

function getIslandScene(): PreviewScene {
  if (!islandScene) {
    islandScene = new PreviewScene(canvas, SIZE, PLATEAU, SEGMENTS);
    // Кадр ставим один раз здесь. Дальше только переключаем режимы.
    applyLook(islandScene);
  }
  return islandScene;
}

function showcaseScene(): PreviewScene {
  const scene = getIslandScene();
  (window as unknown as { __scene: PreviewScene }).__scene = scene;
  // Ничего не пересобираем: кадр уже стоит с момента создания сцены.
  // Раньше здесь заново применялись волны и спектр, а они пересобирают
  // материал воды — отсюда было мерцание при переходе между формами.
  scene.setShowcase(true);
  // На входе время фиксированное: часы стоят на закате из кадра.
  scene.setHours(LOGIN_LOOK.hours);
  scene.setClockRunning(false);
  canvas.hidden = false;
  canvas.classList.remove("is-blurred");
  scrim.hidden = false;
  return scene;
}

// ---------------------------------------------------------------- вход

function showAuth(mode: "register" | "login" = "register", notice = ""): void {
  const isRegister = mode === "register";
  const theme = readTheme();
  applyTheme(theme);
  if (theme === "window") {
    showcaseScene();
  } else {
    canvas.hidden = true;
  }

  ui.innerHTML = `
    <section class="auth">
      <div class="auth__panel">
        <header class="brand">
          <div class="brand__mark" aria-hidden="true"></div>
          <div>
            <div class="brand__name">${t("main.002")}</div>
            <div class="brand__tag">${t("main.003")}</div>
          </div>
        </header>

        <h1 class="auth__title">${isRegister ? t("main.004") : t("main.005")}</h1>
        <p class="auth__sub">${isRegister ? t("main.006") : t("main.007")}</p>

        <form id="authForm" class="form" novalidate>
          ${
            isRegister
              ? `<div class="field" data-field="nickname">
            <label for="nickname">${t("main.008")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_USER}</span>
              <input id="nickname" name="nickname" type="text" required minlength="3" maxlength="16"
                autocomplete="username" placeholder="${t("main.009")}" spellcheck="false">
            </div>
            <p class="field__note" data-note="nickname">${t("main.010")}</p>
          </div>`
              : ""
          }
          <div class="field" data-field="email">
            <label for="email">${t("main.011")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_MAIL}</span>
              <input id="email" name="email" type="email" required maxlength="254" autocomplete="email"
                placeholder="capitan@example.com" inputmode="email" spellcheck="false">
            </div>
            <p class="field__note" data-note="email"></p>
          </div>

          <div class="field" data-field="password">
            <label for="password">${t("main.012")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="password" name="password" type="password" required ${isRegister ? 'minlength="8"' : ""} maxlength="200"
                autocomplete="${isRegister ? "new-password" : "current-password"}" data-password
                placeholder="${isRegister ? t("main.013") : t("main.014")}">
              <button type="button" class="reveal" data-reveal aria-label="${t("main.015")}" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <div class="strength" data-strength hidden>
              <div class="strength__bar"><span></span></div>
              <span class="strength__label"></span>
            </div>
            <p class="field__note" data-note="password">${isRegister ? t("main.016") : ""}</p>
            <p class="caps" data-caps hidden>${t("main.017")}</p>
          </div>

          ${
            isRegister
              ? `<div class="field" data-field="confirm">
            <label for="confirm">${t("main.018")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="confirm" name="confirm" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" placeholder="${t("main.019")}">
              <button type="button" class="reveal" data-reveal aria-label="${t("main.015")}" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <p class="field__note" data-note="confirm"></p>
          </div>
          <label class="consent">
            <input type="checkbox" name="consent" required>
            <span>${t("main.020")} <a href="/legal/terms.html" target="_blank" rel="noopener">${t("main.021")}</a> ${t("main.022")}
              <a href="/legal/privacy.html" target="_blank" rel="noopener">${t("main.023")}</a></span>
          </label>`
              : `<button type="button" class="forgot" id="forgot">${t("main.024")}</button>`
          }

          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${isRegister ? t("main.025") : t("main.026")}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>

        <div class="oauth">
          <div class="oauth__divider"><span>${t("main.027")}</span></div>
          <div class="oauth__row">
            <button type="button" class="oauth__btn" data-oauth="vk" disabled title="${t("main.028")}">${ICON_VK}<span>VK ID</span></button>
            <button type="button" class="oauth__btn" data-oauth="yandex" disabled title="${t("main.028")}">${ICON_YANDEX}<span>${t("main.029")}</span></button>
            <button type="button" class="oauth__btn" data-oauth="google" disabled title="${t("main.028")}">${ICON_GOOGLE}<span>Google</span></button>
          </div>
        </div>

        <p class="switch">
          ${isRegister ? t("main.030") : t("main.031")}
          <button type="button" class="link-inline" data-mode="${isRegister ? "login" : "register"}">
            ${isRegister ? t("main.026") : t("main.032")}
          </button>
        </p>

        <p class="error" id="err">${esc(notice)}</p>
        <p class="err-extra" id="errExtra"></p>
      </div>
    </section>`;

  bindPasswordToggle(ui);
  bindCapsLock(ui);
  void enableOAuthButtons();

  (document.querySelector("[data-mode]") as HTMLButtonElement | null)?.addEventListener("click", (e) => {
    const next = (e.currentTarget as HTMLButtonElement).dataset.mode as "register" | "login";
    showAuth(next);
  });

  const passwordInput = document.getElementById("password") as HTMLInputElement;
  const strengthBox = ui.querySelector<HTMLElement>("[data-strength]")!;
  const strengthBar = strengthBox.querySelector<HTMLElement>(".strength__bar span")!;
  const strengthLabel = strengthBox.querySelector<HTMLElement>(".strength__label")!;

  passwordInput.addEventListener("input", () => {
    if (!isRegister) return;
    const { score, label } = passwordStrength(passwordInput.value);
    strengthBox.hidden = !passwordInput.value;
    strengthBar.style.width = `${(score / 4) * 100}%`;
    strengthBar.dataset.score = String(score);
    strengthLabel.textContent = label;
    const confirm = document.getElementById("confirm") as HTMLInputElement | null;
    if (confirm?.value) checkConfirm(confirm.value);
  });

  const checkConfirm = (value: string) => {
    const ok = value === passwordInput.value;
    markField("confirm", value ? (ok ? "ok" : "error") : "");
    const note = ui.querySelector<HTMLElement>('[data-note="confirm"]');
    if (note) note.textContent = value && !ok ? t("main.033") : "";
    return ok;
  };

  (document.getElementById("nickname") as HTMLInputElement | null)?.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const problem = nicknameProblem(el.value.trim());
    markField("nickname", el.value ? (problem ? "error" : "ok") : "");
    const note = ui.querySelector<HTMLElement>('[data-note="nickname"]');
    if (note) note.textContent = problem || t("main.010");
  });

  (document.getElementById("confirm") as HTMLInputElement | null)?.addEventListener("input", (e) => {
    checkConfirm((e.target as HTMLInputElement).value);
  });

  (document.getElementById("forgot") as HTMLButtonElement | null)?.addEventListener("click", () => {
    showForgot();
  });

  const form = document.getElementById("authForm") as HTMLFormElement;
  const submitBtn = document.getElementById("submitBtn") as HTMLButtonElement;

  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");
    setError("");
    const nickname = String(data.get("nickname") ?? "").trim();

    if (isRegister) {
      const problem = nicknameProblem(nickname);
      if (problem) {
        setError(problem, "email");
        markField("nickname", "error");
        return;
      }
    }
    if (!isEmail(email)) {
      setError(t("main.034"), "email");
      return;
    }
    if (isRegister) {
      if (password.length < 8) {
        setError(t("main.035"), "password");
        return;
      }
      const confirm = String(data.get("confirm") ?? "");
      if (confirm !== password) {
        setError(t("main.033"), "password");
        return;
      }
      if (!data.get("consent")) {
        setError(t("main.036"));
        return;
      }
    }

    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      if (isRegister) {
        const sent = await post<CodeSent>("/auth/register", { email, password, nickname });
        showCode(email, sent.devCode);
      } else {
        const tokens = await post<TokenPair>("/auth/login", { email, password });
        saveSession(tokens);
        await enterAfterLogin();
      }
    } catch (err) {
      if (!isRegister && err instanceof ApiError && err.code === "email_not_verified") {
        const sent = await post<CodeSent>("/auth/resend", { email }).catch(() => null);
        showCode(email, sent?.devCode);
        return;
      }
      const code = err instanceof ApiError ? err.code : "";
      if (code === "nickname_taken") {
        setError(errorText(err), "email");
        markField("nickname", "error");
        const note = ui.querySelector<HTMLElement>('[data-note="nickname"]');
        if (note) note.textContent = t("main.037");
        return;
      }
      if (code === "email_already_registered") {
        setError(errorText(err), "email");
        const extra = document.getElementById("errExtra");
        if (extra) {
          extra.innerHTML = `<button type="button" class="link-inline" data-go="login">${t("main.026")}</button>
            <span class="dot">·</span>
            <button type="button" class="link-inline" data-go="forgot">${t("main.038")}</button>`;
          extra.querySelectorAll<HTMLButtonElement>("[data-go]").forEach((btn) => {
            btn.onclick = () => {
              if (btn.dataset.go === "login") showAuth("login");
              else showForgot();
            };
          });
        }
        return;
      }
      setError(
        errorText(err),
        code === "invalid_credentials" || code === "invalid_input" ? "password" : "email",
      );
    } finally {
      submitBtn.classList.remove("is-busy");
      submitBtn.disabled = false;
    }
  };
}

// ---------------------------------------------------------------- сброс пароля

function showForgot(notice = ""): void {
  const theme = readTheme();
  applyTheme(theme);
  if (theme === "window") {
    showcaseScene();
  } else {
    canvas.hidden = true;
  }

  ui.innerHTML = `
    <section class="auth">
      <div class="auth__panel">
        <button type="button" class="back" id="back">${ICON_BACK}<span>${t("main.039")}</span></button>
        <h1 class="auth__title">${t("main.040")}</h1>
        <p class="auth__sub">${t("main.041")}</p>
        <form id="forgotForm" class="form" novalidate>
          <div class="field" data-field="email">
            <label for="email">${t("main.011")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_MAIL}</span>
              <input id="email" name="email" type="email" required maxlength="254" autocomplete="email"
                placeholder="capitan@example.com" inputmode="email" spellcheck="false">
            </div>
            <p class="field__note" data-note="email"></p>
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${t("main.042")}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>
        <p class="error" id="err">${esc(notice)}</p>
      </div>
    </section>`;

  (document.getElementById("back") as HTMLButtonElement).onclick = () => showAuth("login");

  const form = document.getElementById("forgotForm") as HTMLFormElement;
  const submitBtn = document.getElementById("submitBtn") as HTMLButtonElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const email = String(new FormData(form).get("email") ?? "").trim().toLowerCase();
    setError("");
    if (!isEmail(email)) {
      setError(t("main.034"), "email");
      return;
    }
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      const sent = await post<CodeSent>("/auth/forgot", { email });
      showForgot(
        sent.devCode
          ? `${t("main.043")} ${sent.devCode}`
          : t("main.044"),
      );
    } catch (err) {
      setError(errorText(err), "email");
    } finally {
      submitBtn.classList.remove("is-busy");
      submitBtn.disabled = false;
    }
  };
}

function showReset(token: string): void {
  applyTheme(readTheme());
  if (readTheme() === "window") {
    showcaseScene();
    scrim.hidden = false;
  } else {
    canvas.hidden = true;
  }
  ui.innerHTML = `
    <section class="auth">
      <div class="auth__panel">
        <h1 class="auth__title">${t("main.045")}</h1>
        <p class="auth__sub">${t("main.046")}</p>
        <form id="resetForm" class="form" novalidate>
          <div class="field" data-field="password">
            <label for="password">${t("main.045")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="password" name="password" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" data-password placeholder="${t("main.013")}">
              <button type="button" class="reveal" data-reveal aria-label="${t("main.015")}" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <div class="strength" data-strength hidden>
              <div class="strength__bar"><span></span></div>
              <span class="strength__label"></span>
            </div>
            <p class="caps" data-caps hidden>${t("main.017")}</p>
          </div>
          <div class="field" data-field="confirm">
            <label for="confirm">${t("main.018")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="confirm" name="confirm" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" placeholder="${t("main.019")}">
              <button type="button" class="reveal" data-reveal aria-label="${t("main.015")}" aria-pressed="false">${ICON_EYE}</button>
            </div>
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${t("main.047")}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>
        <p class="error" id="err"></p>
      </div>
    </section>`;

  bindPasswordToggle(ui);
  bindCapsLock(ui);

  const form = document.getElementById("resetForm") as HTMLFormElement;
  const submitBtn = document.getElementById("submitBtn") as HTMLButtonElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    setError("");
    if (password.length < 8) {
      setError(t("main.035"), "password");
      return;
    }
    if (password !== String(data.get("confirm") ?? "")) {
      setError(t("main.033"), "password");
      return;
    }
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      await post("/auth/reset", { token, password });
      history.replaceState(null, "", location.pathname);
      showAuth("login", t("main.048"));
    } catch (err) {
      setError(errorText(err));
    } finally {
      submitBtn.classList.remove("is-busy");
      submitBtn.disabled = false;
    }
  };
}

// ---------------------------------------------------------------- код

function showCode(email: string, devCode?: string): void {
  applyTheme(readTheme());
  // Остров остаётся на фоне: экран кода выглядит частью игры, а не отдельной страницей.
  if (readTheme() === "window") {
    showcaseScene();
    scrim.hidden = false;
  } else {
    canvas.hidden = true;
  }
  ui.innerHTML = `
    <section class="auth">
      <div class="auth__panel">
        <button type="button" class="back" id="back">${ICON_BACK}<span>${t("main.049")}</span></button>
        <h1 class="auth__title">${t("main.050")}</h1>
        <p class="auth__sub">${t("main.051")} <b>${esc(email)}</b></p>
        ${devHint(devCode)}
        <form id="codeForm" class="form" novalidate>
          <div class="code" id="codeCells">
            ${[0, 1, 2, 3, 4, 5]
              .map(
                (i) =>
                  `<input class="code__cell" inputmode="numeric" maxlength="1" pattern="[0-9]" data-i="${i}"
                    aria-label="${t("main.052")} ${i + 1}" ${i === 0 ? "autofocus" : ""}>`,
              )
              .join("")}
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${t("main.053")}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>
        <div class="code__foot">
          <button type="button" class="link-inline" id="resend" disabled>
            ${t("main.054")}<span class="countdown" id="countdown"> · 60</span>
          </button>
        </div>
        <p class="error" id="err"></p>
      </div>
    </section>`;

  const cells = Array.from(document.querySelectorAll<HTMLInputElement>(".code__cell"));
  const submitBtn = document.getElementById("submitBtn") as HTMLButtonElement;
  const resend = document.getElementById("resend") as HTMLButtonElement;
  const countdown = document.getElementById("countdown") as HTMLElement;

  const value = () => cells.map((c) => c.value).join("");

  cells.forEach((cell, index) => {
    cell.addEventListener("input", () => {
      cell.value = cell.value.replace(/\D/g, "").slice(-1);
      if (cell.value && index < cells.length - 1) cells[index + 1].focus();
      if (value().length === 6) void submit();
    });
    cell.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !cell.value && index > 0) cells[index - 1].focus();
      if (e.key === "ArrowLeft" && index > 0) cells[index - 1].focus();
      if (e.key === "ArrowRight" && index < cells.length - 1) cells[index + 1].focus();
    });
    cell.addEventListener("paste", (e) => {
      const text = e.clipboardData?.getData("text").replace(/\D/g, "").slice(0, 6) ?? "";
      if (!text) return;
      e.preventDefault();
      text.split("").forEach((digit, i) => {
        if (cells[i]) cells[i].value = digit;
      });
      cells[Math.min(text.length, 5)].focus();
      if (text.length === 6) void submit();
    });
  });

  // Обратный отсчёт до повторной отправки.
  let left = CODE_TTL_SECONDS;
  resend.disabled = true;
  const tick = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(tick);
      resend.disabled = false;
      countdown.textContent = "";
      return;
    }
    countdown.textContent = ` · ${left}`;
  }, 1000);

  async function submit(): Promise<void> {
    const code = value();
    if (code.length !== 6) {
      setError(t("main.055"));
      return;
    }
    setError("");
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      const tokens = await post<TokenPair>("/auth/verify", { email, code });
      saveSession(tokens);
      await enterAfterLogin();
    } catch (err) {
      setError(errorText(err));
      cells.forEach((c) => (c.value = ""));
      cells[0].focus();
    } finally {
      submitBtn.classList.remove("is-busy");
      submitBtn.disabled = false;
    }
  }

  (document.getElementById("codeForm") as HTMLFormElement).onsubmit = (e) => {
    e.preventDefault();
    void submit();
  };

  (document.getElementById("back") as HTMLButtonElement).onclick = () => showAuth("register");

  resend.onclick = async () => {
    setError("");
    resend.disabled = true;
    left = CODE_TTL_SECONDS;
    try {
      const sent = await post<CodeSent>("/auth/resend", { email });
      showCode(email, sent.devCode);
      setError(t("main.056"));
    } catch (err) {
      setError(errorText(err));
      resend.disabled = false;
    }
  };
}

// ---------------------------------------------------------------- острова

function showIslands(): void {
  const first = PREVIEW_ISLANDS[0];
  const cards = PREVIEW_ISLANDS.map(
    (island) =>
      `<button type="button" class="island-card" data-id="${island.id}">
        ${islandSilhouette(island, 40)}
        <span class="island-card__name">${esc(island.name)}</span>
      </button>`,
  ).join("");

  applyTheme(readTheme());
  const scene = showcaseScene();
  canvas.classList.remove("is-blurred");
  scrim.hidden = true;
  scene.warmUpIslands(PREVIEW_ISLANDS.map((i) => i.id));

  ui.innerHTML = `
    <aside class="picker">
      <header class="picker__head">
        <h1>${t("main.057")}</h1>
        <p class="hint">${t("main.058")}</p>
      </header>
      <div class="island-list">${cards}</div>
      <div class="details" id="details"></div>
      <div class="picker__foot">
        <button type="button" id="confirmIsland" class="primary">
          <span class="primary__label">${t("main.059")}</span>
          <span class="spinner" aria-hidden="true"></span>
        </button>
        <p class="picker__warning">${t("main.060")}</p>
        <p class="error" id="err"></p>
        <button type="button" id="logout" class="link">${t("main.061")}</button>
      </div>
    </aside>`;

  let selected = first.id;

  const render = (withScene: boolean) => {
    ui.querySelectorAll<HTMLButtonElement>(".island-card").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.id === selected);
    });
    const spec = getIsland(selected);
    const info = START_ISLAND_INFO[selected];
    const tiles = islandFacts(spec)
      .map(
        ([k, v]) =>
          `<div class="tile"><span class="tile__value">${esc(v)}</span><span class="tile__label">${esc(k)}</span></div>`,
      )
      .join("");

    const details = document.getElementById("details")!;
    details.innerHTML = `
      <div class="details__top">
        ${islandSilhouette(spec, 44)}
        <div class="details__name">${esc(spec.name)}</div>
      </div>
      <div class="tiles">${tiles}</div>
      <div class="perk perk--bonus">
        <span class="perk__icon">${ICON_CHECK}</span>
        <div><span class="perk__title">${t("main.062")}</span>${esc(info.bonus)}</div>
      </div>
      <div class="perk perk--minus">
        <span class="perk__icon">${ICON_WARN}</span>
        <div><span class="perk__title">${t("main.063")}</span>${esc(info.minus)}</div>
      </div>`;
    details.classList.remove("is-swapping");
    void details.offsetWidth;
    details.classList.add("is-swapping");

    if (withScene) scene.setIsland(selected);
  };

  ui.querySelectorAll<HTMLButtonElement>(".island-card").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.id ?? selected;
      if (id === selected) return;
      selected = id;
      setError("");
      crossfade(() => render(true));
    };
  });

  (document.getElementById("confirmIsland") as HTMLButtonElement).onclick = async (e) => {
    const button = e.currentTarget as HTMLButtonElement;
    setError("");
    button.classList.add("is-busy");
    button.disabled = true;
    try {
      await authed("PUT", "/me/island", { islandId: selected });
      crossfade(() => showIsland(selected));
    } catch (err) {
      setError(errorText(err));
    } finally {
      button.classList.remove("is-busy");
      button.disabled = false;
    }
  };

  render(true);
  bindLogout();
}

interface BuildingDto {
  id: string;
  kind: string;
  level: number;
  status: "building" | "ready";
  anchorI: number;
  anchorJ: number;
  rot: number;
  finishesAt: string | null;
}

interface BuildersDto {
  used: number;
  total: number;
  nextFreeAt: string | null;
}

/** Точка у причала, посчитанная сервером (`shared/berth.ts`). */
interface DockedDto {
  i: number;
  j: number;
  yaw: number;
}

/** Ответ `GET /me/ships`: флот, текущий заказ на верфи и раскладка у причала. */
interface FleetDto {
  ships: Array<{
    id: string;
    kind: string;
    name: string | null;
    status: "docked" | "sailing" | "repair";
    hp: number;
    cargo: number;
    createdAt: string;
  }>;
  build: { id: string; kind: string; shipyardId: string; startedAt: string; finishesAt: string } | null;
  limit: number;
  berth: DockedDto | null;
  docked: DockedDto[];
}

/** Ответ `GET /me/contracts`: что выполнено и что можно забрать. Считает сервер. */
interface ContractsDto {
  contracts: Array<{
    kind: string;
    title: string;
    about: string;
    goal: string;
    reward: Record<string, number>;
    done: boolean;
    claimed: boolean;
    claimable: boolean;
  }>;
  daily: { title: string; about: string; lockedReason: string };
}

let currentIslandId: string | null = null;

function showIsland(islandId: string): void {
  currentIslandId = islandId;
  const island = getIsland(islandId);
  const scene = getIslandScene();
  (window as unknown as { __scene: PreviewScene }).__scene = scene;
  scene.stopCameraDrift();
  scene.setShowcase(false);
  scene.setIsland(islandId);
  scene.resetCamera();
  // В игре остров надо осматривать, поэтому вращение включаем обратно.
  scene.enableCameraControl();
  // Время на острове идёт своим ходом.
  scene.setClockRunning(true);
  // Подсказка туториала приходит с сервера: клиент не решает, какой шаг текущий.
  void refreshTutorial();
  canvas.hidden = false;
  canvas.classList.remove("is-blurred");
  scrim.hidden = true;

  ui.innerHTML = `
    <div class="hud">
      <div class="hud__res" id="hudRes"></div>
      <div class="hud__right">
        <span class="hud__clock" id="gameClock">--:--</span>
        <button type="button" id="fbReport" class="hud__icon" aria-label="${t("fb.button")}" title="${t("fb.button")}">
          ${REPORT_ICON}
        </button>
        <button type="button" id="menuToggle" class="hud__icon" aria-label="${t("main.064")}" aria-expanded="false">
          ${ICON_GEAR}
        </button>
      </div>
    </div>

    <div class="menu" id="gameMenu" hidden>
      <div class="menu__head">
        <span class="menu__nick" id="menuNick"></span>
        <span class="menu__island">${esc(island.name)}</span>
      </div>
      <button type="button" class="menu__item" data-act="profile">${ICON_USER_CIRCLE}<span>${t("main.065")}</span></button>
      <button type="button" class="menu__item" data-act="settings">${ICON_GEAR}<span>${t("main.066")}</span></button>
      <button type="button" class="menu__item menu__item--danger" data-act="logout">${ICON_BACK}<span>${t("main.061")}</span></button>
    </div>

    <button type="button" class="build-exit" data-act="done" hidden>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M20 6L9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>${t("main.067")}</span>
    </button>

    <button type="button" class="battle-toggle" data-act="battle" aria-pressed="false" hidden>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/></svg>
      <span>${t("main.068")}</span>
    </button>

    <div class="bld-host" id="bldHost"></div>

    <div class="panel" id="panel" data-state="collapsed">
      <p class="error panel__error" id="err"></p>
    </div>`;


  // --- нижняя панель
  const panelEl = document.getElementById("panel") as HTMLDivElement;

  /** Состояние панели. Перерисовывается целиком при каждом изменении. */
  const panel: PanelState = {
    open: false,
    tab: "build",
    category: "all",
    items: [],
    held: null,
    problem: null,
    freeCells: 0,
    totalCells: 0,
    noBuilders: false,
    nextFreeAt: null,
    building: null,
    selected: null,

    research: null,
    fleet: null,
    contracts: null,
    buildMode: false,
    townhallLevel: 0,
    resources: {},
    storageLimit: 0,
    storageBought: 0,
    builders: { used: 0, total: 3 },
    gold: 0,
    dubloons: 0,
    decor: [],
  };

  /** Ответ сервера по постройкам: что стоит и чем заняты строители. */
  let serverBuildings: BuildingDto[] = [];
  /** Уровень ратуши. null — ратуши нет: тогда открыта только она. Как на сервере. */
  let townhallLevel: number | null = null;

  /** Уровень ратуши по уже загруженным постройкам. */
  const townhallLevelOf = (list: BuildingDto[]): number | null => {
    const hall = list.find((b) => b.kind === "townhall");
    return hall ? hall.level : null;
  };

  /** Открыт ли вид по ратуше. Без ратуши открыта только сама ратуша. */
  const isOpenFor = (kind: BuildingKind): boolean => {
    if (kind === "townhall") return true;
    if (townhallLevel === null || townhallLevel <= 0) return false;
    return isUnlocked(kind, townhallLevel);
  };

  /** Пересобрать список карточек из конфига и данных сервера. */
  const rebuildItems = () => {
    panel.items = BUILDING_KINDS.map((kind) => {
      const d = BUILDING_DEFS[kind];
      const built = serverBuildings.filter((b) => b.kind === kind).length;
      const limit = maxCountFor(kind, townhallLevel ?? 0);
      return {
        kind,
        cost: costFor(kind, 1),
        name: d.name,
        cells: shapeCells(d.shape),
        category: d.category,
        built,
        limit: Number.isFinite(limit) ? limit : null,
        // Декор не строится, а покупается: в каталоге строительства его нет.
        // Декор не зависит от ратуши: покупается в магазине и ставится сразу.
        unlocked: d.category === "decor" ? true : isOpenFor(kind),
        unlockAt: d.unlockAt,
        needsWater: d.needsWater,
      };
    });

    const stats = scene.stats;
    const used = scene.buildFootprint();
    panel.totalCells = stats.buildable;
    panel.freeCells = Math.max(0, stats.buildable - used);
  };

  /** Колесо мыши по панели прокручивает ряд карточек и категории вбок. */
  panelEl.addEventListener(
    "wheel",
    (e) => {
      const row = panelEl.querySelector<HTMLElement>(".panel__cards");
      if (!row) return;
      // Вертикальное колесо — в горизонталь; горизонтальное трекпада работает как есть.
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        row.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false },
  );

  /** Каких ресурсов не хватает на стройку. Пустой список — хватает всего. */
  const missingResources = (cost: Partial<Record<string, number>>) => {
    const names: Record<string, string> = { wood: t("main.069"), cloth: t("main.070"), metal: t("main.071"), provisions: t("main.072"), gold: t("main.073") };
    const have = panel.resources as Record<string, number>;
    return Object.entries(cost)
      .filter(([k, need]) => (have[k] ?? 0) < (need ?? 0))
      .map(([k, need]) => ({ name: names[k] ?? k, need: (need ?? 0).toLocaleString("ru-RU"), have: (have[k] ?? 0).toLocaleString("ru-RU") }));
  };

  /** Скрипт: данные ресурсов ещё не загружены — проверку не делаем, решит сервер. */
  /** Данные для окна здания: пересчитываются при каждой перерисовке. */
  let selectedView: BuildingView | null = null;

  const drawPanel = () => {
    // Режим строительства и кнопка выхода: держим в актуальном состоянии.
    const exitBtnNow = document.querySelector<HTMLButtonElement>(".build-exit");
    if (exitBtnNow) exitBtnNow.hidden = !(buildWanted && panel.open && panel.tab === "build" && panel.buildMode);
    const battleNow = document.querySelector<HTMLButtonElement>(".battle-toggle");
    const buildOn = buildWanted && panel.open && panel.tab === "build" && panel.buildMode;
    if (battleNow) battleNow.hidden = !buildOn;
    if (!buildOn) stopBattleView();
    rebuildItems();
    selectedView = selectedInfo();
    renderPanel(panelEl, panel);
    bindPanel();
    drawBuildingWindow();
  };

  /** Подпись последней отрисовки окна: по ней понимаем, нужно ли перерисовывать. */
  let lastWindowSignature = "";
  /** Какому зданию принадлежит открытая сейчас панель исследований. */
  let lastViewId: string | null = null;

  /** Закрыть окно здания: выбор снимаем, хост очищаем. */
  const closeBuildingWindow = () => {
    panel.selected = null;
    panel.research = null;
    const host = document.getElementById("bldHost");
    if (host) {
      host.classList.remove("is-open", "is-research");
      host.innerHTML = "";
    }
    lastWindowSignature = "";
  };

  /** Окно выбранного здания: крупно по центру, с исследованиями внутри ратуши. */
  /** Таймер снятия панели исследований после закрытия (ждём окончания отъезда). */
  let researchTimer = 0;
  /** Подпись панели исследований: по ней понимаем, менять ли её. */
  let lastResearchSig = "";

  const drawBuildingWindow = () => {
    const host = document.getElementById("bldHost");
    if (!host) return;
    const view = selectedView;

    // Панель исследований принадлежит одному зданию: сменился выбор — она закрыта.
    if (view && lastViewId !== null && lastViewId !== view.id) {
      panel.research = null;
      lastResearchSig = "";
    }
    lastViewId = view ? view.id : null;

    if (!view) {
      host.classList.remove("is-open", "is-research");
      host.innerHTML = "";
      lastWindowSignature = "";
      lastResearchSig = "";
      return;
    }

    // Основное окно пересоздаём только при смене его данных: иначе заново
    // запускается анимация входа и окно мигает.
    const mainSig = [view.id, view.kind, view.level, view.status, view.finishesAt, panel.dubloons].join("|");
    const researchSig = panel.research
      ? `r${panel.research.gold}:${panel.research.branches.map((b) => b.bought).join("")}`
      : "-";
    const html = buildingWindowHtml(view, panel.resources, panel.research, {
      gold: panel.gold,
      townhallLevel: panel.townhallLevel,
      dubloons: panel.dubloons,
      islandId: currentIslandId,
    });

    if (mainSig !== lastWindowSignature || !host.querySelector(":scope > .bld:not(.bld--research)")) {
      host.innerHTML = html;
      host.classList.add("is-open");
      host.classList.toggle("is-research", !!panel.research);
      lastWindowSignature = mainSig;
      lastResearchSig = researchSig;
      bindBuildingWindow();
      updateBuildingProgress();
      return;
    }

    // Основное окно не трогаем: меняем только панель исследований.
    if (researchSig === lastResearchSig) {
      updateBuildingProgress();
      return;
    }
    lastResearchSig = researchSig;

    // Кнопка «Исследования» в основном окне показывает текущее состояние панели.
    // Окно не пересоздаём, поэтому обновляем её на месте.
    const tab = host.querySelector<HTMLButtonElement>(
      ":scope > .bld:not(.bld--research) [data-act='research'], :scope > .bld:not(.bld--research) [data-act='research-close']",
    );
    if (tab) {
      const open = !!panel.research;
      tab.dataset.act = open ? "research-close" : "research";
      tab.classList.toggle("is-on", open);
    }

    // Панель исследований: создаём один раз и переключаем классом, так её
    // переход из-под окна не сбрасывается. Содержимое обновляем на месте.
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const fresh = tpl.content.querySelector<HTMLElement>(".bld--research");
    let rp = host.querySelector<HTMLElement>(".bld--research");

    if (panel.research && fresh) {
      if (researchTimer) {
        window.clearTimeout(researchTimer);
        researchTimer = 0;
      }
      if (!rp) {
        host.appendChild(fresh);
        rp = fresh;
        // Первый кадр: элемент должен появиться в закрытом состоянии, иначе переход не запустится.
        void rp.offsetWidth;
      } else {
        rp.replaceWith(fresh);
        rp = fresh;
      }
      requestAnimationFrame(() => host.classList.add("is-research"));
    } else {
      host.classList.remove("is-research");
      if (researchTimer) window.clearTimeout(researchTimer);
      // Снимаем панель только после окончания анимации выезда.
      researchTimer = window.setTimeout(() => {
        researchTimer = 0;
        if (!panel.research) host.querySelector(".bld--research")?.remove();
      }, 640);
    }
    bindBuildingWindow();
    updateBuildingProgress();
  };

  /** Полоса прогресса окна: обновляем каждый кадр, пока окно открыто. */
  const updateBuildingProgress = () => {
    const bar = document.querySelector<HTMLElement>(".bld__bar-fill");
    if (!bar) return;
    const start = Number(bar.dataset.start ?? "0");
    const duration = Number(bar.dataset.duration ?? "0");
    if (!duration) return;
    const passed = (Date.now() - start) / 1000;
    const pct = Math.min(100, Math.max(0, (passed / duration) * 100));
    bar.style.width = `${pct.toFixed(1)}%`;
    const leftEl = document.querySelector<HTMLElement>(".bld__progress-left");
    if (leftEl) {
      const rest = Math.max(0, duration - passed);
      leftEl.textContent = rest <= 0 ? t("main.074") : formatCountdown(rest);
    }
  };
  window.setInterval(updateBuildingProgress, 250);

  /** Обработчик кликов окна ставим один раз. */
  let windowBound = false;

  /**
   * Кнопки окна здания. Один обработчик на документе: окно перерисовывается
   * целиком, и привязка к самим кнопкам терялась при каждой перерисовке.
   */
  const bindBuildingWindow = () => {
    if (windowBound) return;
    windowBound = true;
    document.addEventListener("click", (e) => {
      const node = e.target as HTMLElement | null;
      if (!node || !node.closest("#bldHost")) return;
      const el = node.closest<HTMLElement>("[data-act],[data-research]");
      if (!el) return;

      const branch = el.dataset.research;
      if (branch) {
        void buyResearch(branch);
        return;
      }
      const act = el.dataset.act;
      if (act === "close-building") {
        panel.selected = null;
        panel.research = null;
        drawPanel();
      } else if (act === "upgrade") {
        void upgradeSelected();
      } else if (act === "remove-building") {
        void removeSelected();
      } else if (act === "speedup") {
        void speedupSelected();
      } else if (act === "research") {
        void openResearch();
      } else if (act === "research-close") {
        panel.research = null;
        drawPanel();
      }
    });
  };;;

  /** Досрочно закончить стройку выбранного здания за дублоны. */
  const speedupSelected = async () => {
    const id = panel.selected;
    if (!id) return;
    try {
      const res = await authed<{ building: BuildingDto; paid: number }>("POST", `/me/buildings/${id}/speedup`);
      const i = serverBuildings.findIndex((b) => b.id === res.building.id);
      if (i >= 0) serverBuildings[i] = res.building;
      scene.setBuildingState(id, false);
      scene.removeBuildLabel?.(id);
      setError("");
      // Перерисовываем принудительно: здание стало готовым.
      lastWindowSignature = "";
      drawPanel();
    } catch (err) {
      setError(errorText(err));
    }
    await reloadPlayer();
    await reloadBuildings();
  };

  /** Убрать выбранный декор с острова в панель. */
  const removeSelected = async () => {
    const id = panel.selected;
    if (!id) return;
    try {
      await authed("DELETE", `/me/buildings/${id}`);
      scene.removeBuilding(id);
      panel.selected = null;
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
    await reloadBuildings();
    await reloadPlayer();
  };

  /** Обработчики на свежеотрисованную панель. */
  /** Тултип карточки: показываем при наведении и фокусе, прячем при уходе. */
  let tipHost: HTMLDivElement | null = null;
  const bindTooltips = () => {
    // Подсказка живёт в body: панель обрезает всё, что выходит за её край.
    if (!tipHost) {
      tipHost = document.createElement("div");
      tipHost.className = "tip-host";
      document.body.appendChild(tipHost);
    }
    const tip = tipHost;
    tip.innerHTML = "";
    let current: string | null = null;

    const show = (btn: HTMLElement) => {
      const raw = btn.dataset.tip;
      if (!raw) return;
      // Декор в магазине приходит как "decor:decor_palm": у него своя подсказка.
      if (raw.startsWith("decor:")) {
        const dk = raw.slice(6);
        const d = panel.decor.find((x) => x.kind === dk);
        if (!d || current === raw) return;
        current = raw;
        tip.innerHTML = decorTooltipHtml(d, panel.gold);
      } else {
        const kind = raw as BuildingKind;
        const item = panel.items.find((i) => i.kind === kind);
        if (!item || current === kind) return;
        current = kind;
        tip.innerHTML = tooltipHtml(item, panel);
      }
      tip.classList.add("is-on");
      // Ставим над карточкой, не выпуская за края панели.
      // Ставим над карточкой; если сверху не влезает — под ней.
      const card = btn.getBoundingClientRect();
      const width = 320;
      const left = Math.max(8, Math.min(card.left + card.width / 2 - width / 2, window.innerWidth - width - 8));
      const above = card.top > 300;
      tip.style.setProperty("--tip-left", `${Math.round(left)}px`);
      tip.style.setProperty("--tip-top", `${Math.round(above ? card.top - 10 : card.bottom + 10)}px`);
      tip.classList.toggle("is-below", !above);
      tip.dataset.anchorX = String(Math.round(card.left + card.width / 2 - left));
    };
    const hide = () => {
      current = null;
      tip.classList.remove("is-on");
    };

    panelEl.querySelectorAll<HTMLElement>("[data-tip]").forEach((el) => {
      el.addEventListener("pointerenter", () => show(el));
      el.addEventListener("focus", () => show(el));
      el.addEventListener("pointerleave", hide);
      el.addEventListener("blur", hide);
    });
    panelEl.addEventListener("pointerleave", hide);
  };

  const bindPanel = () => {
    // Сворачивание панели: остаётся полоса вкладок, клик по вкладке раскрывает.
    panelEl.querySelector<HTMLButtonElement>('[data-act="collapse"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      panel.open = !panel.open;
      // Развернули на «Флоте» — список мог устареть, пока панель была свёрнута.
      if (panel.open && panel.tab === "fleet") void reloadFleet();
      syncBuildMode();
      drawPanel();
    });

    // «Готово» в подвале: выйти из режима строительства.
    panelEl.querySelector<HTMLButtonElement>('[data-act="done"]')?.addEventListener("click", () => {
      exitBuildMode();
    });

    // Покупка декора в магазине.
    panelEl.querySelector<HTMLButtonElement>('[data-act="upgrade"]')?.addEventListener("click", () => {
      void upgradeSelected();
    });
    panelEl.querySelector<HTMLButtonElement>('[data-act="research"]')?.addEventListener("click", () => {
      void openResearch();
    });
    panelEl.querySelector<HTMLButtonElement>('[data-act="research-close"]')?.addEventListener("click", () => {
      panel.research = null;
      drawPanel();
    });
    panelEl.querySelectorAll<HTMLButtonElement>("[data-research]").forEach((btn) => {
      btn.onclick = () => void buyResearch(btn.dataset.research!);
    });
    panelEl.querySelector<HTMLButtonElement>('[data-act="close-building"]')?.addEventListener("click", () => {
      panel.selected = null;
      drawPanel();
    });

    // Купленный декор в строительстве: берём в руку, как обычное здание.
    panelEl.querySelectorAll<HTMLButtonElement>("[data-decor]").forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.dataset.decor as BuildingKind;
        stopBattleView();
        const d = panel.decor.find((x) => x.kind === kind);
        if (!d || d.inPanel <= 0) return;
        if (!buildWanted) enterBuildMode();
        scene.setBuildingKind(kind);
        panel.held = kind;
        setError("");
        drawPanel();
      };
    });

    // Покупка декора: сначала подтверждение — цена списывается сразу и навсегда.
    panelEl.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.dataset.buy!;
        const item = panel.decor.find((d) => d.kind === kind);
        if (!item) return;
        askConfirm({
          title: `${t("main.075")}${buildingName(kind)}»?`,
          text: `${t("main.076")} ${item.price} ${t("main.077")}`,
          ok: t("main.078"),
          onOk: async () => {
            await authed("POST", "/me/shop/decor", { kind, count: 1 });
            await reloadPlayer();
            drawPanel();
          },
        });
      };
    });

    panelEl.querySelector<HTMLButtonElement>("[data-fleet-retry]")?.addEventListener("click", () => {
      panel.fleetError = null;
      void reloadFleet();
    });

    panelEl.querySelector<HTMLButtonElement>("[data-contracts-retry]")?.addEventListener("click", () => {
      panel.contractsError = null;
      void reloadContracts();
    });

    // «Забрать» награду: подтверждение не нужно — это подарок, а не трата.
    panelEl.querySelectorAll<HTMLButtonElement>("[data-contract]").forEach((btn) => {
      btn.onclick = () => {
        void claimContract(btn.dataset.contract!);
      };
    });

    panelEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        const tab = btn.dataset.tab as PanelTab;
        stopBattleView();
        if (tab === "build") {
          // Любое действие с панелью закрывает окно здания: оно перекрывало её.
          panel.selected = null;
          panel.research = null;
          closeBuildingWindow();
          // Вкладка «Строить» только включает режим. Выход — капсула, B или Esc:
          // случайный клик по вкладке не должен выбрасывать из строительства.
          enterBuildMode();
          return;
        }
        // Режим строительства живёт только на вкладке «Строить».
        // Свёрнутая панель разворачивается и открывает нажатую вкладку.
        panel.open = true;
        panel.tab = tab;
        // Ушли с «Строить» — окно здания закрываем: оно перекрывало бы панель.
        panel.selected = null;
        panel.research = null;
        closeBuildingWindow();
        syncBuildMode();
        // Флот живёт только на сервере: без запроса здесь вкладка навсегда осталась бы
        // на «Флот загружается» — раньше его тянули лишь заказ и отмена в верфи.
        if (tab === "fleet") void reloadFleet();
        if (tab === "contracts") void reloadContracts();
        drawPanel();
      };
    });

    panelEl.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((btn) => {
      btn.onclick = () => {
        panel.category = btn.dataset.cat as BuildingCategory | "all";
        drawPanel();
      };
    });

    // Флот: заказ корабля на верфи и отмена текущего заказа.
    panelEl.querySelectorAll<HTMLButtonElement>("[data-ship]").forEach((btn) => {
      btn.onclick = () => {
        if (btn.getAttribute("aria-disabled") === "true") return;
        void buildShip(btn.dataset.ship!);
      };
    });
    panelEl.querySelectorAll<HTMLButtonElement>("[data-cancel-build]").forEach((btn) => {
      btn.onclick = () => {
        void cancelShipBuild(btn.dataset.cancelBuild!);
      };
    });

    bindTooltips();

    panelEl.querySelectorAll<HTMLButtonElement>("[data-card]").forEach((btn) => {
      btn.onclick = () => {
        const kind = btn.dataset.card as BuildingKind;
        stopBattleView();
        const item = panel.items.find((i) => i.kind === kind);
        if (!item) return;
        const cs = cardStateOf(item, panel);

        if (cs === "locked") {
          setError(`${item.name} ${t("main.079")} ${item.unlockAt} ${t("main.080")}`);
          return;
        }
        if (cs === "limit") {
          setError(`${item.name}${t("main.081")}`);
          return;
        }
        if (cs === "no-builders") {
          setError(t("main.082"));
          return;
        }
        // Нехватка ресурсов видна сразу: не берём здание в руку, а называем, чего не хватает.
        const missing = missingResources(item.cost);
        if (missing.length > 0) {
          setError(`${t("main.083")} ${missing.map((m) => `${m.name} ${m.need} ${t("main.084")} ${m.have})`).join(", ")}`);
          return;
        }

        // Взяли здание в руку: режим включаем через buildWanted, иначе
        // syncBuildMode (из drawPanel) выключит его и спрячет кнопку «Выйти».
        if (!buildWanted) enterBuildMode();
        scene.setBuildingKind(kind);
        panel.held = kind;
        setError("");
        drawPanel();
      };
    });
  };

  /** Войти в режим строительства: сетка, карточки, руки пусты. */
  /**
   * Режим строительства активен только пока открыта вкладка «Строить»
   * и панель раскрыта. Смена вкладки и сворачивание выключают его.
   * Единая точка правды: всё остальное вызывает эту функцию.
   */
  // Режим строительства — отдельный флаг, а не «открыта вкладка Строить».
  // Иначе выбор здания (он раскрывает панель) включал бы режим сам собой.
  let buildWanted = false;

  const syncBuildMode = () => {
    const on = buildWanted && panel.open && panel.tab === "build";
    scene.setBuildMode(on);
    panel.buildMode = on;
    // Капсула выхода видна только в режиме строительства.
    const exitBtn = document.querySelector<HTMLButtonElement>(".build-exit");
    if (exitBtn) exitBtn.hidden = !on;
    const battleBtn = document.querySelector<HTMLButtonElement>(".battle-toggle");
    if (battleBtn) battleBtn.hidden = !on;
    if (!on) {
      buildWanted = false;
      panel.held = null;
      stopBattleView();
    }
  };
  /** Список стреляющих зданий слева и просмотр боя. Живёт только в режиме строительства. */
  let battleOn = false;
  let battleFocus: string | null = null;

  const SHOOTER_LABEL: Record<string, string> = {
    tower: t("main.085"),
    battery: t("main.086"),
    mortar: t("main.087"),
    fort: t("main.088"),
  };

  const battleListEl = (): HTMLElement => {
    let el = document.getElementById("battleList");
    if (!el) {
      el = document.createElement("aside");
      el.id = "battleList";
      el.className = "battle-list";
      el.hidden = true;
      document.getElementById("ui")?.appendChild(el);
    }
    return el;
  };

  /** Окно краткой информации и улучшения выбранного здания, рядом со списком. */
  let battleInfoId: string | null = null;

  function closeBattleInfo(): void {
    battleInfoId = null;
    document.getElementById("battleInfo")?.remove();
  }

  /** Группы, которые игрок свернул в списке стреляющих. */
  const collapsedBattleGroups = new Set<string>();

  function drawBattleList(): void {
    const el = battleListEl();
    el.hidden = !battleOn;
    if (!battleOn) {
      closeBattleInfo();
      return;
    }
    const shooters = serverBuildings.filter((b) => SHOOTER_LABEL[b.kind] !== undefined);
    const groups = Object.keys(SHOOTER_LABEL)
      .map((kind) => ({
        kind,
        items: shooters.filter((b) => b.kind === kind).sort((x, y) => y.level - x.level),
      }))
      .filter((g) => g.items.length > 0);
    const rowHtml = (b: BuildingDto) => {
      const on = battleFocus === b.id ? " is-on" : "";
      const busy = b.status !== "ready";
      return `<button type="button" class="battle-list__row${on}${busy ? " is-busy" : ""}" data-battle="${b.id}">
        <span class="battle-list__name">${b.anchorI}·${b.anchorJ}</span>
        <span class="battle-list__lvl">${busy ? busyWord(b) : `${t("main.089")} ${b.level}`}</span>
      </button>`;
    };
    const groupHtml = (g: { kind: string; items: BuildingDto[] }) => {
      const folded = collapsedBattleGroups.has(g.kind);
      return `<section class="battle-list__group${folded ? " is-folded" : ""}">
        <header class="battle-list__grouphead" data-group="${g.kind}">
          <span>${esc(SHOOTER_LABEL[g.kind]!)}</span><b>${g.items.length}</b><i aria-hidden="true">${folded ? "+" : "−"}</i>
        </header>
        <div class="battle-list__rows">${g.items.map(rowHtml).join("")}</div>
      </section>`;
    };
    // Две колонки: башни и батареи слева, мортиры и форты справа.
    const left = groups.filter((g) => g.kind === "tower" || g.kind === "battery");
    const right = groups.filter((g) => g.kind !== "tower" && g.kind !== "battery");
    el.innerHTML = `
      <header class="battle-list__head"><span>${t("main.090")}</span></header>
      ${
        groups.length
          ? `<div class="battle-list__cols">
              <div class="battle-list__col">${left.map(groupHtml).join("")}</div>
              <div class="battle-list__col">${right.map(groupHtml).join("")}</div>
            </div>`
          : `<p class="battle-list__empty">${t("main.091")}</p>`
      }`;
    el.querySelectorAll<HTMLButtonElement>("[data-battle]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.battle!;
        // Повторный клик по выбранному — снимаем выбор.
        if (battleFocus === id) {
          battleFocus = null;
          closeBattleInfo();
          applyBattleView();
          return;
        }
        battleFocus = id;
        applyBattleView();
        showBattleInfo(id);
      };
    });
    el.querySelectorAll<HTMLElement>("[data-group]").forEach((head) => {
      head.onclick = () => {
        const kind = head.dataset.group!;
        if (collapsedBattleGroups.has(kind)) collapsedBattleGroups.delete(kind);
        else collapsedBattleGroups.add(kind);
        drawBattleList();
      };
    });
    if (battleInfoId) {
      if (serverBuildings.some((x) => x.id === battleInfoId)) showBattleInfo(battleInfoId);
      else closeBattleInfo();
    }
  }

  /** Слово о занятости здания для списка и окна: строится или улучшается. */
  function busyWord(b: BuildingDto): string {
    return b.level > 0 ? t("main.092") : t("main.093");
  }

  /** Окно выбранного здания: уровень, дальность, кнопка улучшения. Не закрывает режимы. */
  function showBattleInfo(id: string): void {
    const b = serverBuildings.find((x) => x.id === id);
    if (!b) return;
    battleInfoId = id;
    const name = SHOOTER_LABEL[b.kind] ?? b.kind;
    const range = DEFENSE_RANGE[b.kind as BuildingKind] ?? 0;
    let box = document.getElementById("battleInfo");
    if (!box) {
      box = document.createElement("aside");
      box.id = "battleInfo";
      box.className = "battle-info";
      battleListEl().appendChild(box);
    }
    const busy = b.status !== "ready";
    box.innerHTML = `
      <header class="battle-info__head"><span>${esc(name)}</span>
        <button type="button" class="battle-info__close" aria-label="${t("main.094")}">×</button></header>
      <div class="battle-info__rows">
        <div><span>${t("main.095")}</span><b>${b.level}</b></div>
        <div><span>${t("main.096")}</span><b>${range} ${t("main.097")}</b></div>
        <div><span>${t("main.098")}</span><b>${b.anchorI}·${b.anchorJ}</b></div>
      </div>
      ${busy ? `<p class="battle-info__note">${t("main.099")} ${busyWord(b)}.</p>` : ""}
      <button type="button" class="battle-info__up" data-up="${b.id}" ${busy ? "disabled" : ""}>
        ${busy ? t("main.100") : `${t("main.101")} ${b.level + 1}`}
      </button>`;
    box.querySelector<HTMLButtonElement>(".battle-info__close")?.addEventListener("click", () => {
      battleFocus = null;
      closeBattleInfo();
      applyBattleView();
    });
    box.querySelector<HTMLButtonElement>("[data-up]")?.addEventListener("click", () => {
      panel.selected = id;
      void upgradeSelected();
    });
  }

  function applyBattleView(): void {
    scene.setBattleView(battleOn, battleFocus);
    const btn = document.querySelector<HTMLButtonElement>(".battle-toggle");
    if (btn) {
      btn.setAttribute("aria-pressed", String(battleOn));
      btn.classList.toggle("is-on", battleOn);
    }
    drawBattleList();
  }

  /** Выключить просмотр боя целиком: круги, маркер и список. */
  function stopBattleView(): void {
    closeBattleInfo();
    battleOn = false;
    battleFocus = null;
    applyBattleView();
  }

  document.querySelector<HTMLButtonElement>(".battle-toggle")?.addEventListener("click", () => {
    battleOn = !battleOn;
    battleFocus = null;
    closeBattleInfo();
    applyBattleView();
  });

  const enterBuildMode = () => {
    buildWanted = true;
    panel.tab = "build";
    panel.open = true;
    syncBuildMode();
    drawPanel();
  };
  const exitBuildMode = () => {
    buildWanted = false;
    panel.held = null;
    scene.setBuildMode(false);
    panel.buildMode = false;
    // Кнопку прячем сразу: раньше она оставалась видимой после выхода.
    const exitBtn = document.querySelector<HTMLButtonElement>(".build-exit");
    if (exitBtn) exitBtn.hidden = true;
    stopBattleView();
    drawPanel();
  };

  // «Строить» — первая вкладка панели. Отдельной кнопки в доке больше нет.
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === "b" || e.key === "B" || e.key === "и" || e.key === "И") {
      if (scene.isBuildMode) exitBuildMode();
      else enterBuildMode();
    }
  });

  // Esc — выйти из режима строительства и свернуть панель.
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key !== "Escape") return;
    if (scene.isBuildMode) exitBuildMode();
  });

  // Удаление выбранной постройки: Delete или Backspace. С подтверждением.
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if ((e.key === "Delete" || e.key === "Backspace") && scene.isBuildMode) {
      if (confirmRemove()) e.preventDefault();
    }
  });

  /**
   * Перечитать постройки с сервера. Сервер — источник правды: после отказа
   * в переносе или удалении проще спросить заново, чем править догадками.
   */
  /** Ресурсы, лимит склада, строители и магазин декора. */
  const reloadPlayer = async () => {
    try {
      const me = await authed<{
        resources: Record<string, number>;
        limit: number;
        builders: { used: number; total: number };
      storageBought: number;
      }>("GET", "/me/player");
      panel.resources = me.resources;
      panel.storageLimit = me.limit;
      panel.storageBought = me.storageBought;
      panel.builders = me.builders;

      const shop = await authed<{
        gold: number;
        dubloons: number;
        items: Array<{ kind: string; price: number; purchased: number; placed: number; inPanel: number }>;
      }>("GET", "/me/shop");
      panel.gold = shop.gold;
      panel.dubloons = shop.dubloons;
      panel.decor = shop.items.map((i) => ({
        kind: i.kind,
        name: i.kind,
        price: i.price,
        purchased: i.purchased,
        placed: i.placed,
        inPanel: i.inPanel,
      }));

      paintHud();
    } catch {
      /* без ресурсов играть можно, панель просто покажет нули */
    }
  };

  /**
   * Шапка: ресурсы в виде «есть / максимум».
   * Дублоны и строители показываются без лимита — он у них отсутствует.
   */
  const paintHud = () => {
    const box = document.getElementById("hudRes");
    if (!box) return;
    const r = panel.resources;
    const limit = panel.storageLimit;
    const fmt = (n: number) => n.toLocaleString("ru-RU");

    const items: Array<[string, string, number, boolean]> = [
      [t("res.wood"), t("main.102"), r.wood ?? 0, true],
      [t("res.cloth"), t("main.103"), r.cloth ?? 0, true],
      [t("res.metal"), t("main.104"), r.metal ?? 0, true],
      [t("res.provisions"), t("main.105"), r.provisions ?? 0, true],
      [t("res.gold"), t("main.106"), r.gold ?? 0, true],
      [t("res.dubloons"), t("main.107"), r.dubloons ?? 0, false],
    ];

    const res = items
      .map(([icon, name, value, capped]) => {
        const hasLimit = capped && limit > 0;
        const shown = hasLimit ? `<b>${fmt(value)}</b><em>/ ${fmt(limit)}</em>` : `<b>${fmt(value)}</b>`;
        const full = hasLimit && value >= limit;
        const pct = hasLimit ? Math.min(100, (value / limit) * 100) : 0;
        const bar = hasLimit
          ? `<span class="hud__fill" style="width:${pct.toFixed(1)}%"></span>`
          : "";
        return `<span class="hud__item${full ? " is-full" : ""}${hasLimit ? " has-limit" : ""}" title="${name}${
          hasLimit ? ` — ${pct.toFixed(0)}${t("main.108")}` : ""
        }">
          <i class="hud__ico" aria-hidden="true">${icon}</i>
          <span class="hud__val">${shown}</span>
          ${bar}
        </span>`;
      })
      .join("");

    const b = panel.builders;
    box.innerHTML =
      res +
      `<span class="hud__item hud__item--builders${b.used >= b.total ? " is-full" : ""}" title="${t("hud.builders.title")} ${t("main.109")}">
        <i aria-hidden="true">🔨</i>${b.total - b.used}/${b.total}
      </span>`;
  };

  // --- флот: корабли у причала ---

  /**
   * Когда закончится постройка текущего корабля (epoch ms), null — ничего не строится.
   * По этому времени тикер перезапрашивает флот: корабль достраивает сервер, и без
   * перезапроса он не появился бы у причала до ручной перезагрузки страницы.
   */
  let fleetFinishAt: number | null = null;

  /**
   * Загрузить флот и расставить корабли в сцене.
   * Точки причала считает сервер (`shared/berth.ts`): клиент их не пересчитывает,
   * иначе корабль мог бы оказаться не там, где его видит сервер.
   */
  let fleetLoading = false;
  let contractsLoading = false;
  const FLEET_TIMEOUT_MS = 8000;
  /** Запрос не должен висеть вечно: по таймауту вкладка покажет ошибку с кнопкой «Повторить». */
  const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
      p.then(
        (v) => {
          window.clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          window.clearTimeout(timer);
          reject(e);
        },
      );
    });

  const reloadFleet = async () => {
    fleetLoading = true;
    try {
      const data = await withTimeout(authed<FleetDto>("GET", "/me/ships"), FLEET_TIMEOUT_MS);
      panel.fleet = {
        ships: data.ships,
        build: data.build,
        limit: data.limit,
        hasShipyard: serverBuildings.some((b) => b.kind === "shipyard" && b.status === "ready"),
        townhallLevel: townhallLevel ?? 0,
      };
      fleetFinishAt = data.build ? new Date(data.build.finishesAt).getTime() : null;
      panel.fleetError = null;
      // Корабли ставим только те, что уже существуют: строящийся в воде не стоит.
      // Позиции считает сервер (`shared/berth.ts`). Пока причала нет (ни порта, ни верфи),
      // ставить корабль в угол карты нельзя: он висел бы в пустой воде на краю. Просто не рисуем —
      // в списке флота корабль при этом остаётся и команды отдаёт.
      const placed = data.ships
        .map((s, idx) => {
          // Без запасного места: корабль без своего слота не рисуем, иначе он встаёт поверх другого.
          const at = data.docked[idx];
          return at ? { id: s.id, kind: s.kind as ShipKind, i: at.i, j: at.j, yaw: at.yaw } : null;
        })
        .filter((p): p is { id: string; kind: ShipKind; i: number; j: number; yaw: number } => p !== null);
      scene.setShips(placed);
      drawPanel();
    } catch (err) {
      console.error("reloadFleet:", err);
      const timedOut = err instanceof Error && err.message === "timeout";
      // Молчаливый сбой оставлял вкладку на «Флот загружается» навсегда — говорим прямо.
      panel.fleetError = timedOut ? t("error.timeout") : t("error.fetch_failed");
      drawPanel();
    } finally {
      fleetLoading = false;
    }
  };

  /**
   * Контракты грузим отдельным запросом: это состояние мира (постройки, корабли), а не
   * то, что клиент может посчитать сам. Ошибка видна во вкладке, а не в консоли.
   */
  const reloadContracts = async () => {
    contractsLoading = true;
    try {
      const data = await withTimeout(authed<ContractsDto>("GET", "/me/contracts"), FLEET_TIMEOUT_MS);
      panel.contracts = { contracts: data.contracts, daily: data.daily };
      panel.contractsError = null;
      drawPanel();
    } catch (err) {
      console.error("reloadContracts:", err);
      const timedOut = err instanceof Error && err.message === "timeout";
      panel.contractsError = timedOut ? t("main.110") : t("main.111");
      drawPanel();
    } finally {
      contractsLoading = false;
    }
  };

  /** Человеческий текст отказа по контракту: коды сервера игроку ничего не говорят. */
  const contractErrorText = (err: unknown): string => {
    if (err instanceof ApiError) {
      const messages: Record<string, string> = {
        not_done: t("contract.not_completed"),
        already_claimed: t("contract.reward_taken"),
        unknown_contract: t("contract.missing"),
        contract_not_found: t("contract.not_found"),
      };
      if (messages[err.code]) return messages[err.code]!;
    }
    return errorText(err);
  };

  /**
   * Забрать награду. Ресурсы и состояние перечитываем с сервера: считать прибавку
   * на клиенте — значит показывать цифру, которую сервер не подтверждал.
   */
  const claimContract = async (kind: string) => {
    try {
      await authed("POST", `/me/contracts/${encodeURIComponent(kind)}/claim`);
      await reloadPlayer();
      await reloadContracts();
      // Награда получена — последний шаг туториала закрыт.
      void refreshTutorial();
    } catch (err) {
      console.error("claimContract:", err);
      setError(contractErrorText(err));
      // Отказ по делу («уже получено», «ещё не выполнен») значит, что наше состояние устарело.
      await reloadContracts();
    }
  };

  /** Заказать корабль. Ошибки показываем текстом, а не молчанием. */
  const buildShip = async (kind: string) => {
    try {
      await authed("POST", "/me/ships", { kind });
      await reloadPlayer();
      await reloadFleet();
      void refreshTutorial();
    } catch (err) {
      setError(shipErrorText(err));
    }
  };

  /** Отменить заказ: вернётся половина стоимости. */
  const cancelShipBuild = async (id: string) => {
    try {
      await authed("DELETE", `/me/ships/builds/${id}`);
      await reloadPlayer();
      await reloadFleet();
    } catch (err) {
      setError(shipErrorText(err));
    }
  };

  /** Человеческий текст ошибки верфи: коды сервера игроку ничего не говорят. */
  const shipErrorText = (err: unknown): string => {
    if (err instanceof ApiError) {
      const shipMessages: Record<string, string> = {
        no_shipyard: t("ship.shipyard_missing"),
        shipyard_building: t("ship.shipyard_building"),
        shipyard_busy: t("ship.shipyard_busy"),
        build_not_found: t("ship.order_missing"),
        ship_not_found: t("ship.not_found"),
        ship_not_docked: t("ship.busy"),
        bad_name: t("ship.name_invalid"),
        unknown_kind: t("ship.unknown"),
      };
      if (shipMessages[err.code]) return shipMessages[err.code]!;
      if (err.code === "needs_townhall") return MESSAGES.needs_townhall!;
      if (err.code === "not_unlocked") return MESSAGES.not_unlocked!;
      if (err.code === t("ship.fleet_limit")) return t("main.112");
      if (err.code === "not_enough_resources") return MESSAGES.not_enough_resources!;
    }
    return errorText(err);
  };


  const reloadBuildings = async () => {
    try {
      const data = await authed<{ buildings: BuildingDto[]; builders: BuildersDto }>("GET", "/me/buildings");
      serverBuildings = data.buildings;
      drawBattleList();
      townhallLevel = townhallLevelOf(data.buildings);
      panel.townhallLevel = townhallLevel ?? 0;
      scene.loadBuildings(data.buildings);
      panel.noBuilders = data.builders.used >= data.builders.total;
      panel.nextFreeAt = data.builders.nextFreeAt;
      // Что строится и когда закончится ближайшая стройка — для подвала панели.
      const building = data.buildings
        .filter((b) => b.status === "building" && b.finishesAt)
        .sort((a, b) => new Date(a.finishesAt!).getTime() - new Date(b.finishesAt!).getTime())[0];
      panel.building = building
        ? { name: buildingName(building.kind), finishesAt: building.finishesAt! }
        : null;
      // Ближайшее окончание стройки — по нему будем перечитывать список.
      const ends = data.buildings.map((b) => b.finishesAt).filter((t): t is string => !!t).map((t) => new Date(t).getTime());
      nextFinishAt = ends.length ? Math.min(...ends) : null;
      drawPanel();
    } catch (err) {
      // Раньше ошибка молча проглатывалась: окно не обновлялось без следа.
      console.error("reloadBuildings:", err);
    }
  };

  /** Сохраняет постановку. При отказе убирает здание, которого нет в базе. */
  /** Данные выбранного здания для панели: что за здание, уровень, стройка, цена улучшения. */
  /** Данные выбранного здания для окна. Декор тоже показываем: его можно убрать. */
  const selectedInfo = (): BuildingView | null => {
    if (!panel.selected) return null;
    const b = serverBuildings.find((x) => x.id === panel.selected);
    if (!b) return null;
    const kind = b.kind as BuildingKind;
    const def = BUILDING_DEFS[kind];
    if (!def) return null;

    const next = b.level + 1;
    const canNext = b.status === "ready" && next <= def.maxLevel && !isDecor(kind);
    return {
      id: b.id,
      kind,
      name: def.name,
      level: b.level,
      maxLevel: def.maxLevel,
      status: b.status,
      finishesAt: b.finishesAt,
      // Длительность текущей стройки: для новой постройки это время 1-го уровня,
      // для улучшения — время следующего. Ровно то, что заказал сервер.
      duration: buildDuration(kind, Math.max(1, b.level + 1)),
      nextCost: canNext ? costFor(kind, next) : {},
      nextSeconds: canNext ? buildSeconds(kind, next) : 0,
      canUpgrade: canNext,
      isTownhall: kind === "townhall",
      removable: def.removable,
      // Бонус склада виден, когда экран исследований уже загружен; иначе 1.
      storageBought: panel.storageBought,
      storageBonus: storageLimitBonus(panel.storageBought),
    };
  };

  /** Загрузить состояние исследований и открыть экран. */
  const openResearch = async () => {
    try {
      const view = await authed<ResearchView>("GET", "/me/research");
      panel.research = { ...view, gold: panel.gold };
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
    drawPanel();
  };

  /** Купить следующую ступень ветки; сервер проверит порядок, уровень ратуши и золото. */
  const buyResearch = async (branch: string) => {
    try {
      await authed("POST", `/me/research/${branch}`);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
    await reloadPlayer();
    await openResearch();
  };

  /** Улучшить выбранное здание на один уровень: сервер проверит строителя и ресурсы. */
  const upgradeSelected = async () => {
    const id = panel.selected;
    if (!id) return;
    try {
      // Сервер возвращает обновлённую запись: применяем сразу, не дожидаясь перечитки.
      const updated = await authed<BuildingDto>("POST", `/me/buildings/${id}/upgrade`);
      const i = serverBuildings.findIndex((b) => b.id === updated.id);
      if (i >= 0) serverBuildings[i] = updated;
      setError("");
      // Улучшение тоже показываем на сцене: леса и таймер, как при новой постройке.
      if (updated.status === "building") {
        scene.setBuildingState(updated.id, true, updated.level);
        if (updated.finishesAt) {
          // Улучшение идёт с текущего уровня: длительность — время следующего.
          scene.setBuildLabel(
            updated.id,
            new Date(updated.finishesAt).getTime(),
            buildDuration(updated.kind as BuildingKind, updated.level + 1),
          );
        }
      }
      drawPanel();
    } catch (err) {
      setError(errorText(err));
    }
    await reloadBuildings();
    await reloadPlayer();
  };

  const persistPlace = async (placed: {
    id: string;
    anchorI: number;
    anchorJ: number;
    rot: number;
    kind: BuildingKind;
  }) => {
    try {
      const created = await authed<{ status: string; finishesAt: string | null }>("POST", "/me/buildings", {
        id: placed.id,
        kind: placed.kind,
        anchorI: placed.anchorI,
        anchorJ: placed.anchorJ,
        rot: placed.rot,
      });
      // Могла закрыться подсказка туториала (склад, верфь) — перечитываем шаг.
      void refreshTutorial();
      // Строится — сразу показываем таймер над зданием, не дожидаясь перечитки списка.
      if (created.status === "building") {
        // Сразу леса и таймер, не дожидаясь перечитки списка.
        scene.setBuildingState(placed.id, true);
        if (created.finishesAt) {
          scene.setBuildLabel(placed.id, new Date(created.finishesAt).getTime(), buildDuration(placed.kind, 1));
        }
      }
      // Руки пустеют, но режим остаётся: игрок часто ставит несколько
      // зданий подряд, и выходить после каждого — мучение.
      panel.held = null;
    } catch (err) {
      scene.removeBuilding(placed.id);
      setError(errorText(err));
    }
    await reloadBuildings();
    await reloadPlayer();
  };

  /** Сохраняет перенос. При отказе перечитывает список с сервера. */
  const persistMove = async (moved: { id: string; anchorI: number; anchorJ: number; rot: number }) => {
    try {
      await authed("PATCH", `/me/buildings/${moved.id}`, {
        anchorI: moved.anchorI,
        anchorJ: moved.anchorJ,
        rot: moved.rot,
      });
    } catch (err) {
      setError(errorText(err));
    }
    await reloadBuildings();
    await reloadPlayer();
  };

  /** Убирает постройку: сначала сервер, потом сцена. */
  const persistRemove = async (id: string) => {
    try {
      await authed("DELETE", `/me/buildings/${id}`);
      scene.removeBuilding(id);
    } catch (err) {
      setError(errorText(err));
    }
    await reloadBuildings();
    await reloadPlayer();
  };

  /** Подтверждение удаления: сначала спрашиваем, потом убираем. */
  const confirmRemove = (): boolean => {
    const id = scene.selectedBuilding();
    if (!id) return false;
    const kind = scene.buildingKindOf(id);
    const name = defOf(kind) ? buildingName(kind) : t("main.113");
    if (!window.confirm(`${t("main.114")}${name}${t("main.115")}`)) return false;
    void persistRemove(id);
    return true;
  };

  scene.onBuildingPlaced = persistPlace;

  // Выбор готового здания вне режима строительства — панель здания в подвале.
  scene.onBuildingPick = (id) => {
    // Декору окно с уровнем и характеристиками не нужно: у него есть только
    // «убрать в панель». Для него показываем компактную плашку у курсора.
    const kind = id ? scene.kindOf(id) : null;
    if (id && kind && isDecor(kind)) {
      panel.selected = null;
      showDecorBadge(id, kind);
      drawPanel();
      return;
    }
    clearDecorBadge();
    // Исследования относятся к конкретному зданию: при смене здания закрываем их.
    if (panel.selected !== id) panel.research = null;
    panel.selected = id;
    // Панель здания живёт в подвале раскрытой панели: выбор здания раскрывает её.
    // Свернуть обратно может только стрелка.
    if (id) panel.open = true;
    drawPanel();
  };

  /** Короткое подтверждение по центру: покупка, уборка и прочее необратимое. */
  const askConfirm = (opts: { title: string; text: string; ok: string; onOk: () => Promise<void> }) => {
    document.querySelector(".confirm")?.remove();
    const el = document.createElement("div");
    el.className = "confirm";
    el.innerHTML = `<div class="confirm__box" role="dialog" aria-modal="true">
      <h4 class="confirm__title">${esc(opts.title)}</h4>
      <p class="confirm__text">${esc(opts.text)}</p>
      <div class="confirm__actions">
        <button type="button" class="confirm__cancel">${t("main.116")}</button>
        <button type="button" class="confirm__ok">${esc(opts.ok)}</button>
      </div>
    </div>`;
    document.getElementById("ui")?.appendChild(el);
    const close = () => el.remove();
    el.querySelector(".confirm__cancel")!.addEventListener("click", close);
    el.addEventListener("click", (e) => {
      if (e.target === el) close();
    });
    el.querySelector(".confirm__ok")!.addEventListener("click", async () => {
      close();
      try {
        await opts.onOk();
      } catch (err) {
        setError(errorText(err));
      }
    });
  };

  /** Плашка у декора: название и кнопка «убрать в панель». */
  let decorBadge: HTMLDivElement | null = null;
  const showDecorBadge = (id: string, kind: BuildingKind) => {
    clearDecorBadge();
    const el = document.createElement("div");
    el.className = "decor-badge";
    el.innerHTML = `<span>${esc(buildingName(kind))}</span>
      <button type="button" class="decor-badge__btn">${t("decor.badge.remove")}</button>`;
    el.querySelector("button")!.onclick = () => {
      void (async () => {
        try {
          await authed("DELETE", `/me/buildings/${id}`);
          scene.removeBuilding(id);
          clearDecorBadge();
        } catch (err) {
          setError(errorText(err));
        }
        await reloadBuildings();
        await reloadPlayer();
      })();
    };
    document.getElementById("ui")?.appendChild(el);
    decorBadge = el;
  };
  const clearDecorBadge = () => {
    decorBadge?.remove();
    decorBadge = null;
  };

  // Декор, которого тянем над панелью: подсвечиваем панель, что здание уйдёт на хранение.
  document.querySelector<HTMLButtonElement>(".build-exit")?.addEventListener("click", () => exitBuildMode());


  scene.onPanelHover = (over) => {
    panelEl.classList.toggle("is-drop-target", over);
  };

  // Декор, отпущенный над панелью: снимаем с острова, он остаётся в панели.
  scene.onDropToPanel = (id) => {
    void (async () => {
      try {
        await authed("DELETE", `/me/buildings/${id}`);
        scene.removeBuilding(id);
        setError("");
      } catch (err) {
        setError(errorText(err));
      }
      await reloadBuildings();
      await reloadPlayer();
    })();
  };

  // Причина красного призрака — в подвале панели, одной строкой.
  const PREVIEW_TEXT = (p: NonNullable<PanelState["problem"]>) => PreviewScene.problemText(p);
  scene.onProblemChanged = (problem) => {
    panel.problem = problem;
    // Перерисовываем только подвал, чтобы не сбивать карточки и прокрутку.
    const foot = panelEl.querySelector<HTMLElement>(".panel__problem");
    if (foot) foot.textContent = problem ? PREVIEW_TEXT(problem) : "";
  };
  scene.onBuildingMoved = persistMove;

  // Загрузка при входе в игру.
  void (async () => {
    await reloadBuildings();
    await reloadPlayer();
  })();

  // --- меню
  const menu = document.getElementById("gameMenu") as HTMLDivElement;
  const menuToggle = document.getElementById("menuToggle") as HTMLButtonElement;

  const setMenuOpen = (open: boolean) => {
    menu.hidden = !open;
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.classList.toggle("is-active", open);
  };
  menuToggle.onclick = (e) => {
    e.stopPropagation();
    setMenuOpen(menu.hidden);
  };
  document.addEventListener("pointerdown", (e) => {
    if (menu.hidden) return;
    if (!menu.contains(e.target as Node) && !menuToggle.contains(e.target as Node)) setMenuOpen(false);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) setMenuOpen(false);
  });

  menu.querySelectorAll<HTMLButtonElement>(".menu__item").forEach((item) => {
    item.onclick = async () => {
      const act = item.dataset.act;
      if (act === "logout") {
        unmountFeedback();
        clearSession();
        location.reload();
        return;
      }
      if (act === "profile") {
        setMenuOpen(false);
        showProfile();
        return;
      }
      if (act === "settings") {
        setMenuOpen(false);
        showSettings();
      }
    };
  });

  // --- часы
  const clockEl = document.getElementById("gameClock") as HTMLElement;
  const paintClock = (hours: number) => {
    clockEl.textContent = formatGameTime(hours);
  };
  scene.onTimeChanged = paintClock;
  paintClock(scene.hours);

  // Отладочная панель слева. По умолчанию спрятана, включается клавишей «\»
  // или адресом ?debug=1. Ради неё и держим отдельное состояние в сцене.
  // Обратная связь закрытого теста (этап 1.11): кнопка жалобы в HUD и карточка опроса.
  mountFeedback();

  debugPanel?.destroy();
  debugPanel = mountDebugPanel(scene, {
    // Отладочные действия живут на сервере: удаляют и с острова, и из инвентаря.
    grant: async (patch) => {
      await authed("POST", "/me/dev/grant", patch);
      await reloadPlayer();
      drawPanel();
    },
    wipeBuildings: async () => {
      const res = await authed<{ removed: number }>("DELETE", "/me/dev/buildings");
      scene.clearBuildings?.();
      await reloadBuildings();
      await reloadPlayer();
      return res.removed;
    },
    wipeDecor: async () => {
      const res = await authed<{ removed: number }>("DELETE", "/me/dev/decor");
      await reloadBuildings();
      await reloadPlayer();
      return res.removed;
    },
  });
  if (debugPanelWanted()) debugPanel.show();
  // --- мировые часы с сервера ---
  // Время общее для всех и не сбрасывается при перезагрузке страницы.
  // Сцена идёт между опросами сама, сервер поправляет раз в 10 секунд.
  const syncWorldTime = async () => {
    try {
      const t = await fetch("/world/time").then((r) => r.json() as Promise<{ hours: number; days: number; speed: number }>);
      scene.applyServerTime(t);
    } catch {
      // Сервер недоступен — сцена продолжает идти по последнему времени.
    }
  };
  void syncWorldTime();
  const worldTimer = window.setInterval(() => void syncWorldTime(), 10_000);

  // Первичная загрузка: без неё панель пуста до первого действия игрока,
  // а ратуша не видна и не нажимается.
  void reloadBuildings();
  void reloadPlayer();
  // Флот грузим сразу: корабли должны стоять у причала и без открытой вкладки,
  // а срок окончания постройки — попасть в таймер, иначе корабль не появится сам.
  // После списка зданий: флагу «есть верфь» нужны уже загруженные здания.
  void reloadBuildings().finally(() => reloadFleet());

  // Таймеры стройки: раз в секунду перерисовываем подсказку и подвал,
  // а когда стройка заканчивается — перечитываем постройки с сервера.
  let nextFinishAt: number | null = null;
  window.setInterval(() => {
    // Вкладка «Флот» открыта, а данных нет и запроса нет (например, панель открыли не через клик по вкладке) — грузим.
    if (panel.open && panel.tab === "fleet" && !panel.fleet && !panel.fleetError && !fleetLoading) {
      void reloadFleet();
    }
    if (panel.open && panel.tab === "contracts" && !panel.contracts && !panel.contractsError && !contractsLoading) {
      void reloadContracts();
    }
    if (nextFinishAt !== null && Date.now() >= nextFinishAt) {
      nextFinishAt = null;
      void reloadBuildings();
      void reloadPlayer();
      return;
    }
    // Корабль достроился — перезапрашиваем флот: сервер уже поставил его у причала,
    // но клиент узнал бы об этом только после ручной перезагрузки страницы.
    if (fleetFinishAt !== null && Date.now() >= fleetFinishAt) {
      fleetFinishAt = null;
      void reloadPlayer();
      void reloadFleet();
      return;
    }
    // Тикают только тексты таймеров: полная перерисовка сбивала бы прокрутку.
    if (panel.building || panel.noBuilders) {
      // Обновляем только строку таймера в подвале: полная перерисовка сбивала бы прокрутку.
      const timer = panelEl.querySelector<HTMLElement>(".panel__building, .panel__warn");
      if (timer && panel.building) timer.textContent = `${t("main.117")} ${panel.building.name} · ${untilText(panel.building.finishesAt)}`;
    }
    // Отсчёт в карточке верфи: время берём из атрибута, чтобы не перерисовывать панель целиком.
    const shipTimer = panelEl.querySelector<HTMLElement>("[data-build-until]");
    if (shipTimer?.dataset.buildUntil) shipTimer.textContent = untilText(shipTimer.dataset.buildUntil);
  }, 1000);
  window.addEventListener("beforeunload", () => window.clearInterval(worldTimer));

  // Изменения уходят на сервер. Без входа менять нельзя, поэтому ошибки молчим.
  // Пока изменение не подтверждено сервером, его время не перезаписываем.
  scene.onClockSpeedChanged = (speed) => {
    scene.beginLocalChange();
    void authed("PUT", "/world/speed", { speed })
      .catch(() => {})
      .finally(() => scene.endLocalChange());
  };
  scene.onHoursChanged = (hours) => {
    scene.beginLocalChange();
    void authed("PUT", "/world/hours", { hours })
      .catch(() => {})
      .finally(() => scene.endLocalChange());
  };

  // В игре часы идут. На экране входа стоят.
  scene.setClockRunning(true);

  void (async () => {
    try {
      const me = await authed<Me>("GET", "/auth/me");
      (document.getElementById("menuNick") as HTMLElement).textContent = me.nickname ?? "";
    } catch {
      /* без ника меню тоже работает */
    }
  })();

}

/** Мой профиль: что видно о себе. Пока только чтение. */
function showProfile(): void {
  const open = () => void render();
  void open();
}

async function showSettings(): Promise<void> {
  await renderSettings();
}

async function render(): Promise<void> {
  const me = await authed<Me>("GET", "/auth/me").catch(() => null);
  const island = me?.islandId ? getIsland(me.islandId) : null;
  const scene = getIslandScene();

  overlay.innerHTML = `
    <section class="sheet">
      <div class="sheet__panel">
        <header class="sheet__head">
          <h1 class="sheet__title">${t("main.065")}</h1>
          <button type="button" class="sheet__close" id="sheetClose" aria-label="${t("main.094")}">×</button>
        </header>
        <div class="sheet__row"><span>${t("main.118")}</span><b>${esc(me?.nickname ?? "—")}</b></div>
        <div class="sheet__row"><span>${t("main.011")}</span><b>${esc(me?.email ?? "—")}</b></div>
        <div class="sheet__row"><span>${t("main.119")}</span><b>${esc(island?.name ?? t("main.120"))}</b></div>
        <div class="sheet__row"><span>${t("main.121")}</span><b>${scene.buildingCount()}</b></div>
        <div class="sheet__row"><span>${t("main.122")}</span><b id="profileClock">${formatGameTime(scene.hours)}</b></div>
        <p class="sheet__note">${t("main.123")}</p>
      </div>
    </section>`;

  (document.getElementById("sheetClose") as HTMLButtonElement).onclick = closeSheet;
  bindSheetEscape();
}

async function renderSettings(): Promise<void> {
  const scene = getIslandScene();
  const speed = scene.timeSpeedValue;

  overlay.innerHTML = `
    <section class="sheet">
      <div class="sheet__panel">
        <header class="sheet__head">
          <h1 class="sheet__title">${t("main.066")}</h1>
          <button type="button" class="sheet__close" id="sheetClose" aria-label="${t("main.094")}">×</button>
        </header>

        <div class="sheet__group">
          <span class="sheet__label">${t("main.124")}</span>
          <div class="seg" data-seg="speed">
            <button type="button" data-v="1">${t("main.125")}</button>
            <button type="button" data-v="60">${t("main.126")}</button>
          </div>
          <p class="sheet__note">${t("main.127")}</p>
        </div>

        <div class="sheet__group">
          <span class="sheet__label">${t("main.128")}</span>
          <div class="sheet__row"><span>${t("main.129")}</span><b id="settingsClock">${formatGameTime(scene.hours)}</b></div>
        </div>
      </div>
    </section>`;

  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-seg="speed"] button'));
  const sync = () => {
    for (const b of buttons) b.classList.toggle("is-on", Number(b.dataset.v) === scene.timeSpeedValue);
  };
  for (const b of buttons) {
    b.onclick = () => {
      scene.setTimeSpeed(Number(b.dataset.v));
      sync();
    };
  }
  sync();

  const clock = document.getElementById("settingsClock") as HTMLElement;
  const timer = setInterval(() => {
    if (!clock.isConnected) {
      clearInterval(timer);
      return;
    }
    clock.textContent = formatGameTime(scene.hours);
  }, 500);

  void speed;
  (document.getElementById("sheetClose") as HTMLButtonElement).onclick = closeSheet;
  bindSheetEscape();
}

function bindSheetEscape(): void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    window.removeEventListener("keydown", onKey);
    closeSheet();
  };
  window.addEventListener("keydown", onKey);
}

function closeSheet(): void {
  overlay.innerHTML = "";
}

function bindLogout(): void {
  (document.getElementById("logout") as HTMLButtonElement).onclick = () => {
    hideTutorial();
    clearSession();
    location.reload();
  };
}

/**
 * Включить кнопки тех провайдеров, для которых на сервере заданы ключи.
 * Остальные остаются неактивными с подсказкой «Появится позже» — так честнее,
 * чем кнопка, ведущая на 404.
 */
async function enableOAuthButtons(): Promise<void> {
  const providers = await oauthProviders();
  ui.querySelectorAll<HTMLButtonElement>("[data-oauth]").forEach((button) => {
    const provider = button.dataset.oauth as OAuthProvider;
    if (!providers.includes(provider)) return;
    button.disabled = false;
    button.removeAttribute("title");
    button.onclick = () => beginOAuth(provider);
  });
}

/** Текст ошибки возврата от провайдера. */
function oauthErrorText(reason: string | undefined): string {
  if (reason === "oauth_denied") return t("oauth.err.denied");
  if (reason === "provider_disabled") return t("oauth.err.disabled");
  if (reason === "oauth_state_invalid" || reason === "link_expired") return t("oauth.err.expired");
  return t("oauth.err.failed");
}

/**
 * Аккаунт с такой почтой уже существует. Не входим автоматически: пароль докажет,
 * что это тот же человек, а не владелец чужой почты у провайдера.
 */
function showOAuthLink(linkToken: string, email: string): void {
  const theme = readTheme();
  applyTheme(theme);
  if (theme === "window") showcaseScene();
  else canvas.hidden = true;

  ui.innerHTML = `
    <section class="auth">
      <div class="auth__panel">
        <button type="button" class="back" id="back">${ICON_BACK}<span>${t("main.039")}</span></button>
        <h1 class="auth__title">${t("oauth.link_title")}</h1>
        <p class="auth__sub">${esc(t("oauth.link_sub", { email }))}</p>
        <form id="linkForm" class="form" novalidate>
          <div class="field" data-field="password">
            <label for="password">${t("main.012")}</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="password" name="password" type="password" required maxlength="200"
                autocomplete="current-password" placeholder="${t("main.015")}" data-password>
              <button type="button" class="reveal" data-reveal aria-label="${t("main.015")}" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <p class="field__note" data-caps hidden>${t("main.017")}</p>
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${t("oauth.link_action")}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>
        <p class="error" id="err"></p>
      </div>
    </section>`;

  bindPasswordToggle(ui);
  bindCapsLock(ui);

  (document.getElementById("back") as HTMLButtonElement).onclick = () => showAuth("login");

  const form = document.getElementById("linkForm") as HTMLFormElement;
  const submitBtn = document.getElementById("submitBtn") as HTMLButtonElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const password = String(new FormData(form).get("password") ?? "");
    setError("");
    if (!password) {
      setError(t("main.014"), "password");
      return;
    }
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      const tokens = await confirmOAuthLink(linkToken, password);
      saveSession(tokens);
      await enterAfterLogin();
    } catch (err) {
      setError(errorText(err), "password");
      submitBtn.classList.remove("is-busy");
      submitBtn.disabled = false;
    }
  };
}

/** Короткая плашка поверх игры: провайдер не передал почту, восстановление пароля недоступно. */
function showOAuthNotice(text: string): void {
  const note = document.createElement("div");
  note.className = "oauth-note";
  note.textContent = text;
  note.addEventListener("click", () => note.remove());
  document.body.append(note);
  setTimeout(() => note.remove(), 12000);
}

async function enterAfterLogin(): Promise<void> {
  const me = await authed<Me>("GET", "/auth/me");
  trackClientEvent("session_start");
  bindTutorialUi();
  if (me.islandId) showIsland(me.islandId);
  else showIslands();
  // Остров не выбран — туториал всё равно уже начался: первый шаг это выбор острова.
  void refreshTutorial();
}

async function start(): Promise<void> {
  applyTheme(readTheme());

  // Возврат от VK ID / Яндекса / Google (этап 1.2): результат приходит во фрагменте адреса.
  const oauth = consumeOAuthFragment();
  if (oauth?.status === "logged_in") {
    applyOAuthSession(oauth);
    try {
      await enterAfterLogin();
      if (oauth.needsEmail) showOAuthNotice(t("oauth.need_email"));
    } catch {
      clearSession();
      showAuth("login", t("main.130"));
    }
    return;
  }
  if (oauth?.status === "link_required" && oauth.linkToken) {
    showOAuthLink(oauth.linkToken, oauth.email ?? "");
    return;
  }
  if (oauth?.status === "error") {
    showAuth("login", oauthErrorText(oauth.reason));
    return;
  }

  const resetToken = new URLSearchParams(location.search).get("reset");
  if (resetToken) {
    showReset(resetToken);
    return;
  }

  if (!loadSession()) {
    showAuth();
    return;
  }
  try {
    await enterAfterLogin();
  } catch {
    clearSession();
    showAuth("register", t("main.130"));
  }
}

window.addEventListener("pagehide", sendExitEvent);
void start();
