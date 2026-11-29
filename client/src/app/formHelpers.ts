/** Мелкие помощники для форм: показать пароль, оценить силу, следить за Caps Lock. */

import { t } from "@buhta/shared/i18n";
import { ICON_EYE, ICON_EYE_OFF } from "./icons";

/**
 * Кнопка «глазик» внутри поля пароля.
 * Меняет только type у input, поэтому текст и позиция курсора сохраняются.
 */
export function bindPasswordToggle(root: ParentNode): void {
  root.querySelectorAll<HTMLButtonElement>("[data-reveal]").forEach((button) => {
    button.onclick = () => {
      const input = button.parentElement?.querySelector<HTMLInputElement>("input");
      if (!input) return;
      const shown = input.type === "text";
      input.type = shown ? "password" : "text";
      button.innerHTML = shown ? ICON_EYE : ICON_EYE_OFF;
      button.setAttribute(t("form.show_password"), shown ? t("form.hide_password") : "Скрыть пароль");
      button.setAttribute("aria-pressed", String(!shown));
      input.focus({ preventScroll: true });
      const end = input.value.length;
      input.setSelectionRange(end, end);
    };
  });
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
}

/** Грубая оценка силы пароля: длина и разнообразие символов. */
export function passwordStrength(value: string): PasswordStrength {
  if (!value) return { score: 0, label: "" };
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^\w\s]/.test(value)) score++;
  if (value.length < 8) score = Math.min(score, 1);
  const labels = [t("password.very_weak"), t("password.weak"), t("password.medium"), t("password.good"), t("password.strong")];
  return { score: Math.min(score, 4) as PasswordStrength["score"], label: labels[Math.min(score, 4)] };
}

/** Подсказка о включённом Caps Lock рядом с полем пароля. */
export function bindCapsLock(root: ParentNode): void {
  const note = root.querySelector<HTMLElement>("[data-caps]");
  if (!note) return;
  const input = root.querySelector<HTMLInputElement>("input[type=password], input[data-password]");
  if (!input) return;
  const update = (event: KeyboardEvent) => {
    if (typeof event.getModifierState !== "function") return;
    note.hidden = !event.getModifierState("CapsLock");
  };
  input.addEventListener("keydown", update);
  input.addEventListener("keyup", update);
  input.addEventListener("blur", () => {
    note.hidden = true;
  });
}

/** Простая проверка почты до запроса на сервер. */
export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** Ник: 3-16 символов, буквы, цифры, подчёркивание и дефис. */
export function isNickname(value: string): boolean {
  return /^[A-Za-z0-9А-Яа-яЁё_-]{3,16}$/.test(value);
}

/** Что не так с ником. Пустая строка — ник подходит. */
export function nicknameProblem(value: string): string {
  if (!value) return "";
  if (value.length < 3) return t("nick.min");
  if (value.length > 16) return t("nick.max");
  if (!isNickname(value)) return t("nick.charset");
  return "";
}
