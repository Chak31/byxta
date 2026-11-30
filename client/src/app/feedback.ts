/**
 * Обратная связь закрытого теста на клиенте (этап 1.11).
 *
 * Две вещи в одном месте:
 *   1. Кнопка «Сообщить о проблеме» в HUD — жалоба доступна всегда, её игрок вызывает сам.
 *   2. Карточка опроса — приходит сама, но не сразу и не навязчиво: через SURVEY_DELAY_MS после
 *      входа и только один раз за сеанс («Не сейчас» откладывает до следующего входа).
 *
 * Вопросы не написаны здесь: описание берётся из shared/src/feedback.ts, и та же структура
 * проверяется на сервере. Так «какой опрос и с какими вопросами» правится в одном файле.
 */

import { t } from "@buhta/shared/i18n";
import {
  MAX_COMMENT_LENGTH,
  MAX_STARS,
  REPORT_PROBLEMS,
  SURVEYS,
  SURVEY_DELAY_MS,
  isSurveyKind,
  type AnswerValue,
  type FeedbackKind,
  type SurveyKind,
} from "@buhta/shared/feedback";
import { ApiError, authed } from "./api";

/** «Не сейчас» в этом сеансе: не спрашиваем повторно, пока игрок не перезайдёт. */
const DISMISS_KEY = "buhta.feedback.dismissed";

/** Значок жалобы для HUD. Держим здесь, чтобы разметка HUD не тащила лишнюю иконку из main. */
export const REPORT_ICON =
  '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 3v18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M5 4h12l-2.2 4.2L17 12.5H5z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>';

interface FormState {
  kind: FeedbackKind;
  stars: number | null;
  answers: Record<string, AnswerValue>;
  comment: string;
  contact: string;
  sending: boolean;
  done: boolean;
  error: string | null;
}

let root: HTMLElement | null = null;
let modal: HTMLElement | null = null;
let state: FormState | null = null;
let surveyTimer: number | null = null;
let surveyScheduled = false;

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/**
 * Код ошибки сервера → текст. Если такого ключа в словаре нет, показываем общее «не отправилось»:
 * игроку бесполезно видеть «invalid_answers», а разработчику код уже виден в ответе сервера.
 */
function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const key = `error.${err.code}`;
    const text = t(key);
    if (text && text !== key) return text;
  }
  return t("fb.error");
}

/** Текущий экран игры для отчёта: вкладка панели или открытое окно — это сужает поиск в коде. */
function currentScreen(): string {
  const open = document.querySelector<HTMLElement>(".bld-host .window, .menu:not([hidden]), .tutorial:not([hidden])");
  if (open?.classList.contains("window")) return "building";
  if (open?.classList.contains("menu")) return "menu";
  if (open) return "tutorial";
  return "island";
}

function ensureRoot(): void {
  if (root) return;
  root = document.createElement("div");
  root.className = "fb-root";
  document.body.append(root);
}

function closeModal(): void {
  if (!modal) return;
  modal.hidden = true;
  state = null;
}

function canSend(): boolean {
  if (!state || state.sending || state.done) return false;
  if (state.kind === "report") return state.comment.trim().length >= 5;
  const definition = isSurveyKind(state.kind) ? SURVEYS[state.kind] : null;
  if (!definition) return false;
  if (state.stars === null) return false;
  return definition.questions.every((q) => state!.answers[q.key] !== undefined);
}

function starsHtml(value: number | null): string {
  const buttons: string[] = [];
  for (let i = 1; i <= MAX_STARS; i++) {
    buttons.push(
      `<button type="button" class="fb-star${value !== null && i <= value ? " is-on" : ""}" data-stars="${i}" aria-label="${i}" aria-pressed="${value === i}">★</button>`,
    );
  }
  return buttons.join("");
}

function scaleHtml(key: string, value: AnswerValue | undefined): string {
  const buttons: string[] = [];
  for (let i = 1; i <= MAX_STARS; i++) {
    const on = value === i;
    buttons.push(
      `<button type="button" class="fb-scale${on ? " is-on" : ""}" data-scale="${key}:${i}" aria-pressed="${on}" title="${esc(t(`fb.scale.${i}`))}">${i}<span>${esc(t(`fb.scale.${i}`))}</span></button>`,
    );
  }
  return `<div class="fb-scalegroup">${buttons.join("")}</div>`;
}

function choicesHtml(key: string, options: readonly { value: string; labelKey: string }[], value: AnswerValue | undefined): string {
  return `<div class="fb-chips">${options
    .map(
      (o) =>
        `<button type="button" class="fb-chip${value === o.value ? " is-on" : ""}" data-choice="${key}:${o.value}" aria-pressed="${value === o.value}">${esc(t(o.labelKey))}</button>`,
    )
    .join("")}</div>`;
}

function cardBody(): string {
  if (!state) return "";
  if (state.done) {
    const text = state.kind === "report" ? t("fb.report.sent") : t("fb.thanks");
    return `<p class="fb-done">${esc(text)}</p>`;
  }

  if (state.kind === "report") {
    return `
      <p class="fb-label">${esc(t("fb.report.problem"))}</p>
      ${choicesHtml("problem", REPORT_PROBLEMS, state.answers.problem)}
      <label class="fb-field">
        <span>${esc(t("fb.report.comment"))}</span>
        <textarea data-field="comment" rows="4" maxlength="${MAX_COMMENT_LENGTH}" placeholder="${esc(t("fb.report.comment.placeholder"))}">${esc(state.comment)}</textarea>
      </label>
      <label class="fb-field">
        <span>${esc(t("fb.contact"))}</span>
        <input data-field="contact" type="text" maxlength="200" value="${esc(state.contact)}">
      </label>`;
  }

  const definition = isSurveyKind(state.kind) ? SURVEYS[state.kind] : null;
  if (!definition) return "";
  const questions = definition.questions
    .map(
      (q) => `
      <p class="fb-label">${esc(t(q.labelKey))}</p>
      ${q.type === "scale" ? scaleHtml(q.key, state!.answers[q.key]) : choicesHtml(q.key, q.options ?? [], state!.answers[q.key])}`,
    )
    .join("");
  return `
    <p class="fb-label">${esc(t(definition.starsKey))}</p>
    <div class="fb-stars">${starsHtml(state.stars)}</div>
    ${questions}
    <label class="fb-field">
      <span>${esc(t(definition.commentKey))}</span>
      <textarea data-field="comment" rows="3" maxlength="${MAX_COMMENT_LENGTH}" placeholder="${esc(t(definition.commentPlaceholderKey))}">${esc(state.comment)}</textarea>
    </label>`;
}

function render(): void {
  if (!modal) return;
  const card = modal.querySelector<HTMLElement>(".fb-card");
  if (!card || !state) return;

  const titleKey = state.kind === "report" ? "fb.report.title" : SURVEYS[state.kind as SurveyKind].titleKey;
  const body = card.querySelector<HTMLElement>(".fb-card__body");
  const title = card.querySelector<HTMLElement>(".fb-card__title");
  const error = card.querySelector<HTMLElement>(".fb-card__error");
  const send = card.querySelector<HTMLButtonElement>('[data-act="send"]');
  const cancel = card.querySelector<HTMLButtonElement>('[data-act="cancel"]');

  if (title) title.textContent = t(titleKey);
  if (body) body.innerHTML = cardBody();
  if (error) {
    error.textContent = state.error ?? "";
    error.hidden = !state.error;
  }
  if (send) {
    send.hidden = state.done;
    send.disabled = !canSend();
    send.textContent = state.sending ? t("fb.sending") : t("fb.send");
  }
  if (cancel) {
    // В жалобе «Не сейчас» и крестик делают одно и то же, поэтому вторую кнопку не показываем.
    cancel.hidden = state.kind === "report";
    cancel.disabled = state.sending;
  }
}

function openForm(kind: FeedbackKind): void {
  ensureRoot();
  state = { kind, stars: null, answers: {}, comment: "", contact: "", sending: false, done: false, error: null };
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "fb-modal";
    modal.innerHTML = `
      <div class="fb-card" role="dialog" aria-modal="true" aria-labelledby="fbTitle">
        <button type="button" class="fb-close" data-act="close" aria-label="${esc(t("fb.close"))}">×</button>
        <h2 class="fb-card__title" id="fbTitle"></h2>
        <div class="fb-card__body"></div>
        <p class="fb-card__error" hidden></p>
        <div class="fb-card__actions">
          <button type="button" class="fb-btn fb-btn--ghost" data-act="cancel">${esc(t("fb.cancel"))}</button>
          <button type="button" class="fb-btn" data-act="send">${esc(t("fb.send"))}</button>
        </div>
      </div>`;
    // Один обработчик на всё окно: карточка перерисовывается целиком, слушатели на кнопках не живут.
    modal.addEventListener("click", onModalClick);
    modal.addEventListener("input", onModalInput);
    root?.append(modal);
  }
  modal.hidden = false;
  render();
}

function onModalClick(event: Event): void {
  const target = (event.target as HTMLElement).closest<HTMLElement>("button");
  if (!target || !state) return;

  if (target.dataset.stars) {
    state.stars = Number(target.dataset.stars);
    render();
    return;
  }
  const scale = target.dataset.scale?.split(":");
  if (scale?.length === 2) {
    state.answers[scale[0]] = Number(scale[1]);
    render();
    return;
  }
  const choice = target.dataset.choice?.split(":");
  if (choice?.length === 2) {
    state.answers[choice[0]] = choice[1];
    render();
    return;
  }

  const act = target.dataset.act;
  if (act === "close") {
    if (state.kind !== "report") sessionStorage.setItem(DISMISS_KEY, "1");
    closeModal();
    return;
  }
  if (act === "cancel") {
    sessionStorage.setItem(DISMISS_KEY, "1");
    closeModal();
    return;
  }
  if (act === "send") void send();
}

function onModalInput(event: Event): void {
  const field = (event.target as HTMLElement).dataset.field;
  if (!field || !state) return;
  const value = (event.target as HTMLTextAreaElement | HTMLInputElement).value;
  if (field === "comment") state.comment = value;
  if (field === "contact") state.contact = value;
  // Перерисовывать всю карточку на каждый символ нельзя — потеряется курсор. Правим только кнопку.
  const send = modal?.querySelector<HTMLButtonElement>('[data-act="send"]');
  if (send) send.disabled = !canSend();
}

async function send(): Promise<void> {
  if (!state || !canSend()) return;
  state.sending = true;
  state.error = null;
  render();
  try {
    await authed<{ status: string }>("POST", "/feedback", {
      kind: state.kind,
      stars: state.stars,
      answers: state.answers,
      comment: state.comment.trim() || null,
      contact: state.contact.trim() || null,
      screen: currentScreen(),
      clientVersion: import.meta.env.MODE,
    });
    if (state) {
      state.done = true;
      state.sending = false;
      render();
      window.setTimeout(closeModal, 1800);
    }
  } catch (err) {
    if (state) {
      state.sending = false;
      state.error = errorText(err);
      render();
    }
  }
}

/** Кнопка в HUD: вызывается после того, как разметка HUD перерисована. */
export function mountFeedback(): void {
  const button = document.getElementById("fbReport");
  if (button && button.dataset.bound !== "1") {
    button.dataset.bound = "1";
    button.addEventListener("click", () => openForm("report"));
  }
  if (surveyScheduled) return;
  surveyScheduled = true;
  // Опрос не выскакивает при входе: сначала человек играет, потом его спрашивают.
  surveyTimer = window.setTimeout(() => void maybeShowSurvey(), SURVEY_DELAY_MS);
}

/** Показать опрос, если сервер считает, что этому игроку пора. Ошибки молчат: это фон. */
export async function maybeShowSurvey(): Promise<void> {
  if (state) return;
  if (sessionStorage.getItem(DISMISS_KEY) === "1") return;
  try {
    const answer = await authed<{ survey: SurveyKind | null }>("GET", "/feedback/prompt");
    if (!answer.survey || !isSurveyKind(answer.survey)) return;
    openForm(answer.survey);
  } catch {
    // Сервер недоступен или игрок не вошёл — молчим, опрос не самоцель.
  }
}

/** Размонтировать (переход на экран входа): карточка не должна висеть над формой входа. */
export function unmountFeedback(): void {
  if (surveyTimer !== null) {
    window.clearTimeout(surveyTimer);
    surveyTimer = null;
  }
  closeModal();
  root?.remove();
  root = null;
  modal = null;
}
