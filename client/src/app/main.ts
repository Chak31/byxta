import { PREVIEW_ISLANDS, getIsland } from "@buhta/shared/island";
import { START_ISLAND_INFO, islandFacts } from "./startIslands";
import { PreviewScene } from "../scene/previewScene";
import {
  ApiError,
  authed,
  clearSession,
  loadSession,
  post,
  saveSession,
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
  ICON_MAIL,
  ICON_USER,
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
import { applyTuning, loadTuning } from "./tuningPanel";
import "./app.css";

const SIZE = 40;
const PLATEAU = 0.5;
const SEGMENTS = 1080;
const CODE_TTL_SECONDS = 60;
const THEME_KEY = "buhta.authTheme";

const ui = document.getElementById("ui") as HTMLDivElement;
const canvas = document.getElementById("app") as HTMLCanvasElement;
const fade = document.getElementById("fade") as HTMLDivElement;
const scrim = document.getElementById("scrim") as HTMLDivElement;

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Неверная почта или пароль",
  invalid_code: "Неверный код",
  invalid_or_expired_code: "Код истёк или не найден. Запросите новый",
  too_many_attempts: "Слишком много неверных попыток. Запросите новый код позже",
  too_many_requests: "Слишком часто. Подождите минуту",
  email_not_verified: "Почта не подтверждена",
  invalid_input: "Проверьте почту и пароль (пароль минимум 8 символов)",
  unauthorized: "Сессия истекла, войдите снова",
  island_already_chosen: "Остров уже выбран",
  email_already_registered: "Эта почта уже зарегистрирована. Войдите или сбросьте пароль",
  invalid_reset_token: "Ссылка сброса недействительна или истекла",
};

type AuthTheme = "window" | "clean";

function errorText(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? "Что-то пошло не так";
  return "Сервер недоступен, попробуйте позже";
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
    ? `<div class="dev-hint">Dev-режим: письма не отправляются. Код: <b>${esc(devCode)}</b></div>`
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
  islandScene ??= new PreviewScene(canvas, SIZE, PLATEAU, SEGMENTS);
  return islandScene;
}

function showcaseScene(): PreviewScene {
  const scene = getIslandScene();
  (window as unknown as { __scene: PreviewScene }).__scene = scene;
  scene.setShowcase(true);
  // Кадр берём из панели настройки: то, что подобрано на глаз, становится исходным.
  applyTuning(scene, loadTuning());
  canvas.hidden = false;
  const windowTheme = readTheme() === "window";
  canvas.classList.toggle("is-blurred", windowTheme);
  scrim.hidden = !windowTheme;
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
            <div class="brand__name">Бухта</div>
            <div class="brand__tag">Остров, флот, торговля</div>
          </div>
        </header>

        <h1 class="auth__title">${isRegister ? "Создать аккаунт" : "С возвращением"}</h1>
        <p class="auth__sub">${isRegister ? "Шесть цифр на почту — и вы на острове." : "Введите почту и пароль, чтобы продолжить."}</p>

        <form id="authForm" class="form" novalidate>
          ${
            isRegister
              ? `<div class="field" data-field="nickname">
            <label for="nickname">Никнейм</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_USER}</span>
              <input id="nickname" name="nickname" type="text" required minlength="3" maxlength="16"
                autocomplete="username" placeholder="Капитан" spellcheck="false">
            </div>
            <p class="field__note" data-note="nickname">Так вас увидят другие игроки</p>
          </div>`
              : ""
          }
          <div class="field" data-field="email">
            <label for="email">Почта</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_MAIL}</span>
              <input id="email" name="email" type="email" required maxlength="254" autocomplete="email"
                placeholder="capitan@example.com" inputmode="email" spellcheck="false">
            </div>
            <p class="field__note" data-note="email"></p>
          </div>

          <div class="field" data-field="password">
            <label for="password">Пароль</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="password" name="password" type="password" required ${isRegister ? 'minlength="8"' : ""} maxlength="200"
                autocomplete="${isRegister ? "new-password" : "current-password"}" data-password
                placeholder="${isRegister ? "минимум 8 символов" : "ваш пароль"}">
              <button type="button" class="reveal" data-reveal aria-label="Показать пароль" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <div class="strength" data-strength hidden>
              <div class="strength__bar"><span></span></div>
              <span class="strength__label"></span>
            </div>
            <p class="field__note" data-note="password">${isRegister ? "Не короче 8 символов" : ""}</p>
            <p class="caps" data-caps hidden>Caps Lock включён</p>
          </div>

          ${
            isRegister
              ? `<div class="field" data-field="confirm">
            <label for="confirm">Повторите пароль</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="confirm" name="confirm" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" placeholder="ещё раз">
              <button type="button" class="reveal" data-reveal aria-label="Показать пароль" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <p class="field__note" data-note="confirm"></p>
          </div>
          <label class="consent">
            <input type="checkbox" name="consent" required>
            <span>Принимаю <a href="/legal/terms.html" target="_blank" rel="noopener">условия</a> и
              <a href="/legal/privacy.html" target="_blank" rel="noopener">политику конфиденциальности</a></span>
          </label>`
              : `<button type="button" class="forgot" id="forgot">Забыли пароль?</button>`
          }

          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">${isRegister ? "Получить код" : "Войти"}</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>

        <div class="oauth">
          <div class="oauth__divider"><span>или через</span></div>
          <div class="oauth__row">
            <button type="button" class="oauth__btn" disabled title="Появится позже">${ICON_VK}<span>VK ID</span></button>
            <button type="button" class="oauth__btn" disabled title="Появится позже">${ICON_YANDEX}<span>Яндекс</span></button>
            <button type="button" class="oauth__btn" disabled title="Появится позже">${ICON_GOOGLE}<span>Google</span></button>
          </div>
        </div>

        <p class="switch">
          ${isRegister ? "Уже есть аккаунт?" : "Ещё нет аккаунта?"}
          <button type="button" class="link-inline" data-mode="${isRegister ? "login" : "register"}">
            ${isRegister ? "Войти" : "Создать"}
          </button>
        </p>

        <p class="error" id="err">${esc(notice)}</p>
        <p class="err-extra" id="errExtra"></p>
      </div>
    </section>`;

  bindPasswordToggle(ui);
  bindCapsLock(ui);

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
    if (note) note.textContent = value && !ok ? "Пароли не совпадают" : "";
    return ok;
  };

  (document.getElementById("nickname") as HTMLInputElement | null)?.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const problem = nicknameProblem(el.value.trim());
    markField("nickname", el.value ? (problem ? "error" : "ok") : "");
    const note = ui.querySelector<HTMLElement>('[data-note="nickname"]');
    if (note) note.textContent = problem || "Так вас увидят другие игроки";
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
      setError("Похоже, в почте опечатка", "email");
      return;
    }
    if (isRegister) {
      if (password.length < 8) {
        setError("Пароль должен быть не короче 8 символов", "password");
        return;
      }
      const confirm = String(data.get("confirm") ?? "");
      if (confirm !== password) {
        setError("Пароли не совпадают", "password");
        return;
      }
      if (!data.get("consent")) {
        setError("Нужно принять условия и политику конфиденциальности");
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
        if (note) note.textContent = "Этот ник уже занят";
        return;
      }
      if (code === "email_already_registered") {
        setError(errorText(err), "email");
        const extra = document.getElementById("errExtra");
        if (extra) {
          extra.innerHTML = `<button type="button" class="link-inline" data-go="login">Войти</button>
            <span class="dot">·</span>
            <button type="button" class="link-inline" data-go="forgot">Сбросить пароль</button>`;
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
        <button type="button" class="back" id="back">${ICON_BACK}<span>Назад</span></button>
        <h1 class="auth__title">Сброс пароля</h1>
        <p class="auth__sub">Пришлём ссылку. Она действует час.</p>
        <form id="forgotForm" class="form" novalidate>
          <div class="field" data-field="email">
            <label for="email">Почта</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_MAIL}</span>
              <input id="email" name="email" type="email" required maxlength="254" autocomplete="email"
                placeholder="capitan@example.com" inputmode="email" spellcheck="false">
            </div>
            <p class="field__note" data-note="email"></p>
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">Отправить ссылку</span>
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
      setError("Похоже, в почте опечатка", "email");
      return;
    }
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      const sent = await post<CodeSent>("/auth/forgot", { email });
      showForgot(
        sent.devCode
          ? `Dev-режим: письмо не отправлено. Токен: ${sent.devCode}`
          : "Если такая почта есть, письмо уже в пути.",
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
        <h1 class="auth__title">Новый пароль</h1>
        <p class="auth__sub">Придумайте новый пароль. Все сессии на других устройствах завершатся.</p>
        <form id="resetForm" class="form" novalidate>
          <div class="field" data-field="password">
            <label for="password">Новый пароль</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="password" name="password" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" data-password placeholder="минимум 8 символов">
              <button type="button" class="reveal" data-reveal aria-label="Показать пароль" aria-pressed="false">${ICON_EYE}</button>
            </div>
            <div class="strength" data-strength hidden>
              <div class="strength__bar"><span></span></div>
              <span class="strength__label"></span>
            </div>
            <p class="caps" data-caps hidden>Caps Lock включён</p>
          </div>
          <div class="field" data-field="confirm">
            <label for="confirm">Повторите пароль</label>
            <div class="input-wrap">
              <span class="input-icon">${ICON_LOCK}</span>
              <input id="confirm" name="confirm" type="password" required minlength="8" maxlength="200"
                autocomplete="new-password" placeholder="ещё раз">
              <button type="button" class="reveal" data-reveal aria-label="Показать пароль" aria-pressed="false">${ICON_EYE}</button>
            </div>
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">Сохранить пароль</span>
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
      setError("Пароль должен быть не короче 8 символов", "password");
      return;
    }
    if (password !== String(data.get("confirm") ?? "")) {
      setError("Пароли не совпадают", "password");
      return;
    }
    submitBtn.classList.add("is-busy");
    submitBtn.disabled = true;
    try {
      await post("/auth/reset", { token, password });
      history.replaceState(null, "", location.pathname);
      showAuth("login", "Пароль обновлён. Войдите с новым паролем.");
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
        <button type="button" class="back" id="back">${ICON_BACK}<span>Изменить почту</span></button>
        <h1 class="auth__title">Проверьте почту</h1>
        <p class="auth__sub">Код из шести цифр отправлен на <b>${esc(email)}</b></p>
        ${devHint(devCode)}
        <form id="codeForm" class="form" novalidate>
          <div class="code" id="codeCells">
            ${[0, 1, 2, 3, 4, 5]
              .map(
                (i) =>
                  `<input class="code__cell" inputmode="numeric" maxlength="1" pattern="[0-9]" data-i="${i}"
                    aria-label="Цифра ${i + 1}" ${i === 0 ? "autofocus" : ""}>`,
              )
              .join("")}
          </div>
          <button type="submit" class="primary" id="submitBtn">
            <span class="primary__label">Подтвердить</span>
            <span class="spinner" aria-hidden="true"></span>
          </button>
        </form>
        <div class="code__foot">
          <button type="button" class="link-inline" id="resend" disabled>
            Отправить снова<span class="countdown" id="countdown"> · 60</span>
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
      setError("Введите все шесть цифр");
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
      setError("Новый код отправлен");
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
        <h1>Выберите остров</h1>
        <p class="hint">Он станет вашим домом. Выбрать можно один раз.</p>
      </header>
      <div class="island-list">${cards}</div>
      <div class="details" id="details"></div>
      <div class="picker__foot">
        <button type="button" id="confirmIsland" class="primary">
          <span class="primary__label">Выбрать этот остров</span>
          <span class="spinner" aria-hidden="true"></span>
        </button>
        <p class="picker__warning">Передумать потом нельзя</p>
        <p class="error" id="err"></p>
        <button type="button" id="logout" class="link">Выйти</button>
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
        <div><span class="perk__title">Бонус</span>${esc(info.bonus)}</div>
      </div>
      <div class="perk perk--minus">
        <span class="perk__icon">${ICON_WARN}</span>
        <div><span class="perk__title">Минус</span>${esc(info.minus)}</div>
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
  anchorI: number;
  anchorJ: number;
  rot: number;
}

function showIsland(islandId: string): void {
  const island = getIsland(islandId);
  const scene = getIslandScene();
  (window as unknown as { __scene: PreviewScene }).__scene = scene;
  scene.stopCameraDrift();
  scene.setShowcase(false);
  scene.setIsland(islandId);
  scene.resetCamera();
  // В игре остров надо осматривать, поэтому вращение включаем обратно.
  scene.enableCameraControl();
  canvas.hidden = false;
  canvas.classList.remove("is-blurred");
  scrim.hidden = true;

  ui.innerHTML = `
    <div class="hud">
      <div class="hud__left">
        <span class="hud__title">${esc(island.name)}</span>
        <span class="hud__meta" id="buildCount"></span>
      </div>
      <div class="hud__right">
        <button type="button" id="buildMode" class="hud__btn">Строить</button>
        <button type="button" id="logout" class="link">Выйти</button>
      </div>
    </div>
    <div class="build-bar" id="buildBar" hidden>
      <span class="build-bar__hint">Клик — поставить · R — повернуть · Esc — отменить</span>
      <span class="build-bar__count" id="buildBarCount"></span>
      <p class="error build-bar__error" id="err"></p>
    </div>`;

  bindLogout();

  const buildButton = document.getElementById("buildMode") as HTMLButtonElement;
  const buildBar = document.getElementById("buildBar") as HTMLDivElement;
  const buildBarCount = document.getElementById("buildBarCount") as HTMLElement;
  const buildCount = document.getElementById("buildCount") as HTMLElement;

  const refreshCounts = () => {
    const stats = scene.stats;
    buildCount.textContent = `${scene.buildingCount()} построек`;
    buildBarCount.textContent = `свободно ${stats.buildable - scene.buildingCount() * 2} из ${stats.buildable}`;
  };

  /** Сохраняет постановку на сервере; при ошибке откатывает местное изменение. */
  const persistPlace = async (placed: { id: string; anchorI: number; anchorJ: number; rot: number }) => {
    try {
      await authed("POST", "/me/buildings", { id: placed.id, kind: "house", anchorI: placed.anchorI, anchorJ: placed.anchorJ, rot: placed.rot });
    } catch (err) {
      scene.removeBuilding(placed.id);
      setError(errorText(err));
    }
    refreshCounts();
  };

  scene.onBuildingPlaced = persistPlace;

  buildButton.onclick = () => {
    const on = !scene.isBuildMode;
    scene.setBuildMode(on);
    buildButton.classList.toggle("is-active", on);
    buildButton.textContent = on ? "Готово" : "Строить";
    buildBar.hidden = !on;
    refreshCounts();
  };

  void (async () => {
    try {
      const data = await authed<{ buildings: BuildingDto[] }>("GET", "/me/buildings");
      scene.loadBuildings(data.buildings);
    } catch {
      /* без сохранённых построек играть можно */
    }
    refreshCounts();
  })();
}

function bindLogout(): void {
  (document.getElementById("logout") as HTMLButtonElement).onclick = () => {
    clearSession();
    location.reload();
  };
}

async function enterAfterLogin(): Promise<void> {
  const me = await authed<Me>("GET", "/auth/me");
  if (me.islandId) showIsland(me.islandId);
  else showIslands();
}

async function start(): Promise<void> {
  applyTheme(readTheme());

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
    showAuth("register", "Сессия истекла, войдите снова");
  }
}

void start();
