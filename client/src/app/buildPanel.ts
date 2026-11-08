import {
  BUILDING_DEFS,
  defOf,
  shapeCells,
  type BuildingCategory,
  type BuildingKind,
} from "@buhta/shared/buildingKinds";

/**
 * Нижняя панель: вкладки, категории, карточки зданий.
 *
 * Заменяет прежний док с единственной кнопкой «Строить». До этого панель
 * строительства и док стояли в одном месте и перекрывали друг друга —
 * по части карточек нельзя было нажать.
 *
 * Панель ничего не знает про сервер и сцену: она рисует то, что ей дали,
 * и сообщает наружу о нажатиях. Логика — в main.ts.
 */

export type PanelTab = "build" | "fleet" | "contracts" | "shop";

export interface PanelItem {
  kind: BuildingKind;
  name: string;
  cells: number;
  category: BuildingCategory;
  /** Сколько уже стоит на острове. */
  built: number;
  /** Сколько всего разрешено. null — без ограничения. */
  limit: number | null;
  /** Открыт ли вид по уровню ратуши. */
  unlocked: boolean;
  /** Уровень ратуши, на котором откроется. Имеет смысл только если не открыт. */
  unlockAt: number;
  needsWater: boolean;
}

export interface PanelState {
  tab: PanelTab;
  category: BuildingCategory | "all";
  items: PanelItem[];
  /** Вид, взятый в руку. null — руки пусты. */
  held: BuildingKind | null;
  /** Свободных клеток на острове. */
  freeCells: number;
  totalCells: number;
  /** Все строители заняты — новое начать нельзя. */
  noBuilders: boolean;
  /** Когда освободится ближайший строитель, ISO. */
  nextFreeAt: string | null;
}

const TAB_NAMES: Record<PanelTab, string> = {
  build: "Строить",
  fleet: "Флот",
  contracts: "Контракты",
  shop: "Магазин",
};

const CATEGORY_NAMES: Record<BuildingCategory | "all", string> = {
  all: "Все",
  production: "Производство",
  fleet: "Флот",
  defense: "Оборона",
  scouting: "Разведка",
  decor: "Декор",
};

/**
 * Состояние карточки. Пять вариантов из документа:
 * доступна, уже построена, лимит исчерпан, закрыта по уровню, нет строителей.
 */
export type CardState = "available" | "built" | "limit" | "locked" | "no-builders";

export function cardStateOf(item: PanelItem, state: PanelState): CardState {
  if (!item.unlocked) return "locked";
  if (item.limit !== null && item.built >= item.limit) return "limit";
  if (state.noBuilders) return "no-builders";
  return "available";
}

/** Сколько ещё можно поставить. null — без ограничения. */
export function remainingOf(item: PanelItem): number | null {
  if (item.limit === null) return null;
  return Math.max(0, item.limit - item.built);
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Крупный значок вида: силуэт по форме здания. */
function kindIcon(kind: BuildingKind): string {
  const shape = BUILDING_DEFS[kind].shape;
  // Рисуем домик: ширина пропорциональна форме, высота — тоже.
  const w = 10 + shape.along * 5;
  const h = 6 + shape.across * 4;
  return `<svg viewBox="0 0 34 24" aria-hidden="true">
    <path d="M${17 - w / 2} ${22 - h}h${w}v${h}h-${w}z" fill="currentColor" opacity="0.85"/>
    <path d="M${17 - w / 2 - 2} ${22 - h}L17 ${22 - h - 7}l${w / 2 + 2} 7z" fill="currentColor"/>
  </svg>`;
}

/**
 * Разметка панели. Собирается целиком и подставляется в контейнер.
 * Обработчики вешаются после вставки — так проще, чем делегирование
 * по data-атрибутам, и не нужно угадывать, что уже навешено.
 */
export function renderPanel(container: HTMLElement, state: PanelState): void {
  const tabs = (Object.keys(TAB_NAMES) as PanelTab[])
    .map(
      (t) =>
        `<button type="button" class="panel__tab${t === state.tab ? " is-on" : ""}" data-tab="${t}">${TAB_NAMES[t]}</button>`,
    )
    .join("");

  const cats =
    state.tab === "build"
      ? `<div class="panel__cats">${(Object.keys(CATEGORY_NAMES) as Array<BuildingCategory | "all">)
          .map(
            (c) =>
              `<button type="button" class="panel__cat${c === state.category ? " is-on" : ""}" data-cat="${c}">${CATEGORY_NAMES[c]}</button>`,
          )
          .join("")}</div>`
      : "";

  const items =
    state.tab === "build"
      ? state.items.filter((i) => state.category === "all" || i.category === state.category)
      : [];

  const cards =
    state.tab === "build"
      ? items.length === 0
        ? `<p class="panel__empty">В этой категории пока ничего нет</p>`
        : items.map((item) => cardHtml(item, state)).join("")
      : `<p class="panel__empty">Раздел появится позже</p>`;

  const holdHint = state.held
    ? `<span class="panel__hold">в руках: ${esc(defOf(state.held)?.name ?? state.held)}</span>`
    : "";
  const builderHint = state.noBuilders
    ? `<span class="panel__warn">все строители заняты${state.nextFreeAt ? ` · ${untilText(state.nextFreeAt)}` : ""}</span>`
    : "";

  container.innerHTML = `
    <div class="panel__tabs">${tabs}</div>
    ${cats}
    <div class="panel__cards" data-cards>${cards}</div>
    <div class="panel__foot">
      <span class="panel__free">свободно ${state.freeCells} из ${state.totalCells} клеток</span>
      ${builderHint}
      ${holdHint}
    </div>`;
}

function cardHtml(item: PanelItem, state: PanelState): string {
  const card = cardStateOf(item, state);
  const held = state.held === item.kind;
  const cells = shapeCells(BUILDING_DEFS[item.kind].shape);
  const left = remainingOf(item);

  const counter = left === null ? `${item.built}` : `${item.built}/${item.limit}`;
  const label =
    card === "locked"
      ? `ратуша ${item.unlockAt}`
      : card === "limit"
        ? "все построены"
        : card === "no-builders"
          ? "нет строителей"
          : item.needsWater
            ? `у воды · ${cells} кл.`
            : `${cells} кл.`;

  return `<button type="button"
      class="card card--${card}${held ? " is-held" : ""}"
      data-card="${item.kind}"
      ${card === "available" ? "" : 'aria-disabled="true"'}
      title="${esc(item.name)}${item.needsWater ? " · только у воды" : ""}">
    <span class="card__icon">${kindIcon(item.kind)}</span>
    <span class="card__name">${esc(item.name)}</span>
    <span class="card__meta">${counter}</span>
    <span class="card__note">${label}</span>
  </button>`;
}

/** Сколько осталось до момента, коротко: «4:12» или «2 ч 05». */
function untilText(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "освободился";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} ч ${String(m).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}
