import { PREVIEW_ISLANDS, getIsland } from "@buhta/shared/island";
import { START_ISLAND_INFO, islandFacts } from "./startIslands";
import { PreviewScene } from "../scene/previewScene";
import { ApiError, authed, clearSession, loadSession, post, saveSession, type CodeSent, type Me, type TokenPair } from "./api";
import "./app.css";

const SIZE = 40;
const PLATEAU = 0.5;
const SEGMENTS = 1080;

const ui = document.getElementById("ui") as HTMLDivElement;
const canvas = document.getElementById("app") as HTMLCanvasElement;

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
};

function errorText(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? "Что-то пошло не так";
  return "Сервер недоступен, попробуйте позже";
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function setError(message: string): void {
  const el = document.getElementById("err");
  if (el) el.textContent = message;
}

function devHint(devCode?: string): string {
  return devCode
    ? `<div class="dev-hint">Dev-режим: письма не отправляются. Код: <b>${esc(devCode)}</b></div>`
    : "";
}

function showAuth(mode: "register" | "login" = "register", notice = ""): void {
  canvas.hidden = true;
  const isRegister = mode === "register";
  ui.innerHTML = `
    <section class="card">
      <h1>Бухта</h1>
      <div class="tabs">
        <button type="button" data-mode="register" class="${isRegister ? "active" : ""}">Регистрация</button>
        <button type="button" data-mode="login" class="${isRegister ? "" : "active"}">Вход</button>
      </div>
      <form id="authForm" class="form">
        <label>Почта<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
        <label>Пароль<input name="password" type="password" required ${isRegister ? 'minlength="8"' : ""} maxlength="200"
          autocomplete="${isRegister ? "new-password" : "current-password"}"></label>
        <button type="submit" class="primary">${isRegister ? "Получить код" : "Войти"}</button>
      </form>
      <p class="error" id="err">${esc(notice)}</p>
    </section>`;

  ui.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((btn) => {
    btn.onclick = () => showAuth(btn.dataset.mode as "register" | "login");
  });

  const form = document.getElementById("authForm") as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim().toLowerCase();
    const password = String(data.get("password") ?? "");
    setError("");
    try {
      if (isRegister) {
        const sent = await post<CodeSent>("/auth/register", { email, password });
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
      setError(errorText(err));
    }
  };
}

function showCode(email: string, devCode?: string): void {
  canvas.hidden = true;
  ui.innerHTML = `
    <section class="card">
      <h1>Подтверждение почты</h1>
      <p>Код отправлен на <b>${esc(email)}</b>. Введите 6 цифр.</p>
      <p class="hint">Если аккаунт с этой почтой уже подтверждён, войдите на вкладке «Вход».</p>
      ${devHint(devCode)}
      <form id="codeForm" class="form">
        <input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code" class="code-input">
        <button type="submit" class="primary">Подтвердить</button>
      </form>
      <button type="button" id="resend" class="link">Отправить код снова</button>
      <button type="button" id="back" class="link">Назад</button>
      <p class="error" id="err"></p>
    </section>`;

  const form = document.getElementById("codeForm") as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const code = String(new FormData(form).get("code") ?? "");
    setError("");
    try {
      const tokens = await post<TokenPair>("/auth/verify", { email, code });
      saveSession(tokens);
      await enterAfterLogin();
    } catch (err) {
      setError(errorText(err));
    }
  };

  (document.getElementById("resend") as HTMLButtonElement).onclick = async () => {
    setError("");
    try {
      const sent = await post<CodeSent>("/auth/resend", { email });
      showCode(email, sent.devCode);
      setError("Новый код отправлен");
    } catch (err) {
      setError(errorText(err));
    }
  };

  (document.getElementById("back") as HTMLButtonElement).onclick = () => showAuth("register");
}

let islandScene: PreviewScene | null = null;

function getIslandScene(): PreviewScene {
  islandScene ??= new PreviewScene(canvas, SIZE, PLATEAU, SEGMENTS);
  return islandScene;
}

function showIslands(): void {
  const first = PREVIEW_ISLANDS[0];
  const cards = PREVIEW_ISLANDS.map(
    (island) => `<button type="button" class="island-card" data-id="${island.id}">${esc(island.name)}</button>`,
  ).join("");
  canvas.hidden = false;
  ui.innerHTML = `
    <aside class="picker">
      <h1>Выберите остров</h1>
      <p class="hint">Остров будет стартовым. Выбрать можно один раз.</p>
      <div class="island-list">${cards}</div>
      <div id="details"></div>
      <button type="button" id="confirmIsland" class="primary">Выбрать этот остров</button>
      <p class="error" id="err"></p>
      <button type="button" id="logout" class="link">Выйти</button>
    </aside>`;

  const scene = getIslandScene();
  let selected = first.id;

  const render = () => {
    ui.querySelectorAll<HTMLButtonElement>(".island-card").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.id === selected);
    });
    const spec = getIsland(selected);
    const info = START_ISLAND_INFO[selected];
    const facts = islandFacts(spec)
      .map(([k, v]) => `<div class="fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
      .join("");
    document.getElementById("details")!.innerHTML = `
      <div class="details">
        <div class="details__name">${esc(spec.name)}</div>
        ${facts}
        <div class="perk perk--bonus"><span>Бонус</span>${esc(info.bonus)}</div>
        <div class="perk perk--minus"><span>Минус</span>${esc(info.minus)}</div>
      </div>`;
    scene.setIsland(selected);
  };

  ui.querySelectorAll<HTMLButtonElement>(".island-card").forEach((btn) => {
    btn.onclick = () => {
      selected = btn.dataset.id ?? selected;
      setError("");
      render();
    };
  });

  (document.getElementById("confirmIsland") as HTMLButtonElement).onclick = async () => {
    setError("");
    try {
      await authed("PUT", "/me/island", { islandId: selected });
      showIsland(selected);
    } catch (err) {
      setError(errorText(err));
    }
  };

  render();
  bindLogout();
}

function showIsland(islandId: string): void {
  const island = getIsland(islandId);
  ui.innerHTML = `
    <div class="hud">
      <span class="hud__title">${esc(island.name)}</span>
      <button type="button" id="logout" class="link">Выйти</button>
    </div>`;
  bindLogout();
  canvas.hidden = false;
  getIslandScene().setIsland(islandId);
}

function bindLogout(): void {
  (document.getElementById("logout") as HTMLButtonElement).onclick = () => {
    clearSession();
    location.reload();
  };
}

async function enterAfterLogin(): Promise<void> {
  const me = await authed<Me>("GET", "/auth/me");
  if (me.islandId) {
    showIsland(me.islandId);
  } else {
    showIslands();
  }
}

async function start(): Promise<void> {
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
