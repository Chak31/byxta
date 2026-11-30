/**
 * Подсказки туториала-капитана (этап 1.8).
 *
 * Клиент ничего не решает: шаг живёт на сервере и двигается игровым действием.
 * Здесь только показ подсказки поверх сцены и кнопка «пропустить». Подсказка не блокирует
 * интерфейс: игрок может строить что угодно, шаг просто останется на месте.
 */
import { t } from "@buhta/shared/i18n";
import { TUTORIAL_STEPS, type TutorialState } from "@buhta/shared/tutorial";
import { authed } from "./api";

const HOST_ID = "tutorialHint";

function esc(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}

function ensureHost(): HTMLElement {
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    host.className = "tutorial";
    host.hidden = true;
    document.body.appendChild(host);
  }
  return host;
}

export function hideTutorial(): void {
  const host = document.getElementById(HOST_ID);
  if (!host) return;
  host.hidden = true;
  host.innerHTML = "";
}

function render(state: TutorialState): void {
  const host = ensureHost();
  if (!state.step) {
    hideTutorial();
    return;
  }
  const number = TUTORIAL_STEPS.indexOf(state.step) + 1;
  host.innerHTML = `
    <div class="tutorial__head">${esc(t("tutorial.step", { n: String(number), total: String(TUTORIAL_STEPS.length) }))}</div>
    <div class="tutorial__text">${esc(t(`tutorial.${state.step}`))}</div>
    <button type="button" class="tutorial__skip" data-act="tutorial-skip">${esc(t("tutorial.skip"))}</button>
  `;
  host.hidden = false;
}

/**
 * Перечитать шаг с сервера. Вызывается после входа в игру и после каждого действия,
 * которое может закрыть шаг. Ошибки не показываем: подсказка — не критичный путь.
 */
export async function refreshTutorial(): Promise<void> {
  try {
    render(await authed<TutorialState>("GET", "/tutorial"));
  } catch {
    hideTutorial();
  }
}

/** Пропустить туториал. Кнопка на подсказке; повторный клик безопасен. */
async function skipTutorial(): Promise<void> {
  try {
    render(await authed<TutorialState>("POST", "/tutorial/skip"));
  } catch {
    hideTutorial();
  }
}

let bound = false;

/** Один делегированный обработчик на документ: подсказка перерисовывается часто. */
export function bindTutorialUi(): void {
  if (bound) return;
  bound = true;
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest("[data-act='tutorial-skip']")) return;
    event.preventDefault();
    void skipTutorial();
  });
}
