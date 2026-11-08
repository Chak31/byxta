import { SITING_TEXT } from "@buhta/shared/siting";
import { BUILDING_ABOUT } from "@buhta/shared/buildingAbout";
import { costFor, buildSeconds } from "@buhta/shared/buildingKinds";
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
  /** Стоимость первого уровня: сравнивается с ресурсами до запроса. */
  cost: Partial<Record<string, number>>;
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

/** Экран исследований: ветки, ступени и состояние каждой. */
export interface ResearchView {
  unlocked: boolean;
  townhallLevel: number;
  branches: Array<{
    id: string;
    name: string;
    bought: number;
    steps: Array<{ step: number; text: string; active: boolean; gold: number; state: "bought" | "next" | "locked" }>;
  }>;
  /** Золото игрока — чтобы сразу показать, хватает ли на следующую ступень. */
  gold: number;
}

export interface SelectedInfo {
  id: string;
  name: string;
  level: number;
  maxLevel: number;
  status: "building" | "ready";
  finishesAt: string | null;
  nextCost: Partial<Record<string, number>>;
  nextSeconds: number;
  canUpgrade: boolean;
  /** Ратуша: из её панели открываются исследования. */
  isTownhall: boolean;
}

export interface PanelState {
  /** Панель развёрнута (true) или свёрнута в полоску вкладок (false). */
  open: boolean;
  tab: PanelTab;
  category: BuildingCategory | "all";
  items: PanelItem[];
  /** Экран исследований: открыт ли и что в нём. null — закрыт. */
  research: ResearchView | null;
  /** Почему призрак красный сейчас. null — можно ставить. */
  problem: import("@buhta/shared/siting").SitingProblem;
  /** Вид, взятый в руку. null — руки пусты. */
  held: BuildingKind | null;
  /** Свободных клеток на острове. */
  freeCells: number;
  totalCells: number;
  /** Все строители заняты — новое начать нельзя. */
  noBuilders: boolean;
  /** Когда освободится ближайший строитель, ISO. */
  nextFreeAt: string | null;
  /** Выбранное здание (id) для панели здания. null — ничего не выбрано. */
  selected: string | null;
  /** Выбранное здание для панели здания. null — ничего не выбрано. */
  selectedInfo: SelectedInfo | null;
  /** Ближайшая стройка: что строится и когда закончится. null — ничего не строится. */
  building: { name: string; finishesAt: string } | null;
  /** Включён ли режим строительства: подсвечиваем вкладку и показываем «Готово». */
  buildMode: boolean;
  /** Ресурсы: ключ — вид ресурса, значение — сколько есть. */
  resources: Record<string, number>;
  /** Уровень ратуши: по нему считается, что открыто. 0 — ратуши ещё нет. */
  townhallLevel: number;
  /** Лимит склада: одинаковый для всех ресурсов, кроме дублонов. */
  storageLimit: number;
  /** Строители: занято и всего. */
  builders: { used: number; total: number };
  /** Золото для магазина. */
  gold: number;
  /** Дублоны для магазина. */
  dubloons: number;
  /** Купленный декор: сколько в панели и сколько на острове. */
  decor: Array<{ kind: string; name: string; price: number; inPanel: number; placed: number; purchased: number }>;
}

const TAB_NAMES: Record<PanelTab, string> = {
  build: "Строить",
  fleet: "Флот",
  contracts: "Контракты",
  shop: "Магазин",
};

/** Названия декора для магазина: вид → подпись. */
/** Короткие названия ресурсов для подсказок. */
const RES_NAME: Record<string, string> = { wood: "дерева", cloth: "ткани", metal: "металла", provisions: "провизии", gold: "золота", dubloons: "дублонов" };

const DECOR_LABEL: Record<string, string> = {
  decor_palm: "Пальма",
  decor_statue: "Статуя",
  decor_fountain: "Фонтан",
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

/** Замок поверх иконки: здание строить нельзя. */
const LOCK_ICON = `<svg class="card__lock" viewBox="0 0 24 24" aria-hidden="true">
  <rect x="5" y="10" width="14" height="11" rx="3" fill="currentColor"/>
  <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
</svg>`;

/** Названия ресурсов для подсказки. */
const RES_LABEL: Record<string, string> = {
  wood: "дерево",
  cloth: "ткань",
  metal: "металл",
  provisions: "провизия",
  gold: "золото",
};

/** Стрелка вниз: панель сворачивается, стрелка поворачивается через CSS. */
const COLLAPSE_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/**
 * Карточки магазина: декор покупается за золото.
 * Показываем, сколько уже куплено и сколько лежит в панели.
 */
function decorCardsHtml(state: PanelState): string {
  if (state.decor.length === 0) {
    return `<p class="panel__empty">Декор пока не завезли</p>`;
  }
  return state.decor
    .map((d) => {
      const canBuy = state.gold >= d.price;
      return `<div class="card card--shop${canBuy ? "" : " card--limit"}">
        <span class="card__icon">${kindIcon(d.kind as BuildingKind)}</span>
        <span class="card__name">${esc(DECOR_LABEL[d.kind] ?? d.name)}</span>
        <span class="card__meta">🪙 ${d.price}</span>
        <span class="card__note">у вас ${d.purchased} · в панели ${d.inPanel}</span>
        <button type="button" class="card__buy" data-buy="${d.kind}" ${canBuy ? "" : "disabled"}>Купить</button>
      </div>`;
    })
    .join("");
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

/** Купленный декор в строительстве: количество у игрока и сколько лежит в панели. */
function ownedDecorHtml(list: PanelState["decor"]): string {
  return list
    .map((d) => {
      const left = d.inPanel;
      const cls = left > 0 ? "card card--decor" : "card card--decor card--limit";
      return `<button type="button" class="${cls}" data-decor="${d.kind}" ${left > 0 ? "" : 'aria-disabled="true"'}
        title="${esc(DECOR_LABEL[d.kind] ?? d.kind)} · у вас ${d.purchased}, в панели ${left}">
        <span class="card__icon">${kindIcon(d.kind as BuildingKind)}</span>
        <span class="card__name">${esc(DECOR_LABEL[d.kind] ?? d.kind)}</span>
        <span class="card__meta">×${left}</span>
        <span class="card__note">у вас ${d.purchased}</span>
      </button>`;
    })
    .join("");
}

/**
 * Размётка панели.
/** Экран исследований поверх панели: три ветки, ступени по порядку. */
export function researchHtml(view: ResearchView): string {
  const body = view.unlocked
    ? view.branches
        .map((b) => {
          const next = b.steps.find((st) => st.state === "next");
          const btn = next
            ? `<button type="button" class="research__buy" data-research="${b.id}" ${view.gold >= next.gold ? "" : "disabled"}>
                 ${next.step} ступень · ${next.gold} золота${view.gold >= next.gold ? "" : " (не хватает)"}
               </button>`
            : `<span class="research__done">все ступени открыты</span>`;
          const rows = b.steps
            .map((st) => {
              const mark = st.state === "bought" ? "✓" : st.state === "next" ? "›" : "·";
              const note = st.active ? "" : ` <i class="research__wait">ждёт системы</i>`;
              return `<li class="research__step research__step--${st.state}"><b>${mark}</b> ${esc(st.text)}${note}</li>`;
            })
            .join("");
          return `<section class="research__branch">
            <h4>${esc(b.name)} <span>${b.bought}/5</span></h4>
            <ul>${rows}</ul>
            ${btn}
          </section>`;
        })
        .join("")
    : `<p class="research__lock">Исследования открываются на 5-м уровне ратуши. Сейчас: ${view.townhallLevel}.</p>`;
  return `<div class="research" role="dialog" aria-label="Исследования">
    <div class="research__head"><span>Исследования</span>
      <button type="button" class="panel__close" data-act="research-close" title="Закрыть">×</button></div>
    <div class="research__body">${body}</div>
  </div>`;
}

/**
 * Разметка панели. Собирается целиком и подставляется в контейнер.
 * Обработчики вешаются после вставки — так проще, чем делегирование
 * по data-атрибутам, и не нужно угадывать, что уже навешено.
 */
export function renderPanel(container: HTMLElement, state: PanelState): void {
  const tabs = (Object.keys(TAB_NAMES) as PanelTab[])
    .map((t) => {
      const on = t === state.tab ? " is-on" : "";
      // Режим строительства подсвечиваем на вкладке «Строить»: видно, что он включён.
      const mode = t === "build" && state.buildMode && t !== state.tab ? " is-mode" : "";
      return `<button type="button" class="panel__tab${on}${mode}" data-tab="${t}">${TAB_NAMES[t]}</button>`;
    })
    .join("")
    // Кнопка сворачивания: стоит в правом углу полосы вкладок.
    + `<button type="button" class="panel__collapse" data-act="collapse" title="Свернуть панель">${COLLAPSE_ICON}</button>`;

  const cats =
    state.tab === "build"
      ? `<div class="panel__cats">${(Object.keys(CATEGORY_NAMES) as Array<BuildingCategory | "all">)
          .map(
            (c) =>
              `<button type="button" class="panel__cat${c === state.category ? " is-on" : ""}" data-cat="${c}">${CATEGORY_NAMES[c]}</button>`,
          )
          .join("")}</div>`
      : "";

  // В строительстве декор — это то, что куплено: показываем его в категории «Декор»
  // и во вкладке «Все». Количество «в панели» — то, что можно поставить.
  const items =
    state.tab === "build"
      ? state.items.filter((i) => state.category === "all" || i.category === state.category)
      : [];
  const ownedDecor =
    state.tab === "build" && (state.category === "all" || state.category === "decor")
      ? state.decor.filter((d) => d.purchased > 0)
      : [];

  const cards =
    state.tab === "build"
      ? items.length + ownedDecor.length === 0
        ? `<p class="panel__empty">В этой категории пока ничего нет</p>`
        : items.map((item) => cardHtml(item, state)).join("") + ownedDecorHtml(ownedDecor)
      : state.tab === "shop"
        ? decorCardsHtml(state)
        : `<p class="panel__empty">Раздел появится позже</p>`;

  const holdHint = state.held
    ? `<span class="panel__hold">в руках: ${esc(defOf(state.held)?.name ?? state.held)}</span>`
    : "";
  // Панель здания: что за здание, уровень, стройка или цена улучшения.
  const si = state.selectedInfo;
  const buildingPanel = si
    ? si.status === "building" && si.finishesAt
      ? `<span class="panel__sel"><b>${esc(si.name)}</b> · строится · ${untilText(si.finishesAt)}</span>`
      : `<span class="panel__sel"><b>${esc(si.name)}</b> · ур. ${si.level}/${si.maxLevel}</span>` +
        (si.canUpgrade
          ? `<button type="button" class="panel__upgrade" data-act="upgrade">Улучшить до ${si.level + 1} · ${Object.entries(si.nextCost).map(([k, v]) => `${v} ${RES_NAME[k] ?? k}`).join(" ")} · ${Math.round(si.nextSeconds / 60)} мин</button>`
          : "") +
        (si.isTownhall ? `<button type="button" class="panel__upgrade" data-act="research">Исследования</button>` : "") +
        `<button type="button" class="panel__close" data-act="close-building" title="Закрыть">×</button>`
    : "";
  const buildingHint = state.building
    ? `<span class="panel__building">строится: ${esc(state.building.name)} · ${untilText(state.building.finishesAt)}</span>`
    : "";
  const builderHint = state.noBuilders
    ? `<span class="panel__warn">все строители заняты${state.nextFreeAt ? ` · ${untilText(state.nextFreeAt)}` : ""}</span>`
    : "";

  const doneButton = state.buildMode
    ? `<button type="button" class="panel__done" data-act="done">Готово</button>`
    : "";

  // Состояние панели берётся из модели: перерисовка не должна его сбрасывать.
  container.dataset.state = state.open ? "open" : "collapsed";

  container.innerHTML = `
    ${state.research ? researchHtml(state.research) : ""}
    <div class="panel__tabs">${tabs}</div>
    ${cats}
    <div class="panel__cards" data-cards>${cards}</div>
    <div class="panel__foot">
      <span class="panel__free">свободно ${state.freeCells} из ${state.totalCells} клеток</span>
      ${builderHint}
      ${buildingHint}
      ${buildingPanel}
      ${holdHint}
      <span class="panel__problem">${state.problem ? esc(SITING_TEXT[state.problem]) : ""}</span>
      ${doneButton}
    </div>`;
}

function cardHtml(item: PanelItem, state: PanelState): string {
  const card = cardStateOf(item, state);
  const held = state.held === item.kind;
  const left = remainingOf(item);
  const counter = left === null ? `${item.built}` : `${item.built}/${item.limit}`;
  // Замок — когда строить нельзя по любой причине; причина живёт в подсказке.
  const locked = card === "locked" || card === "limit" || card === "no-builders";

  return `<button type="button"
      class="card card--${card}${held ? " is-held" : ""}"
      data-card="${item.kind}"
      data-tip="${item.kind}"
      ${card === "available" ? "" : 'aria-disabled="true"'}
      aria-label="${esc(item.name)}">
    <span class="card__icon">${kindIcon(item.kind)}${locked ? LOCK_ICON : ""}</span>
    <span class="card__name">${esc(item.name)}</span>
    <span class="card__meta">${counter}</span>
  </button>`;
}

/** Почему сейчас нельзя строить, одной фразой. Пустая строка — можно. */
export function whyLocked(item: PanelItem, state: PanelState): string {
  if (!item.unlocked) {
    return `Нужна ратуша ${item.unlockAt} уровня${state.townhallLevel > 0 ? `, у вас ${state.townhallLevel}` : ""}`;
  }
  if (item.limit !== null && item.built >= item.limit) return `Лимит: уже ${item.built} из ${item.limit}`;
  if (state.noBuilders) return "Все строители заняты";
  return "";
}

/**
 * Подсказка при наведении: что за здание, что делает, чего стоит и почему нельзя.
 * Считается на клиенте из тех же данных, что и проверка перед постройкой.
 */
export function tooltipHtml(item: PanelItem, state: PanelState): string {
  const def = BUILDING_DEFS[item.kind];
  const about = BUILDING_ABOUT[item.kind] ?? "";
  const why = whyLocked(item, state);
  const cells = shapeCells(def.shape);
  const cost = costFor(item.kind, 1);
  const minutes = Math.max(1, Math.round(buildSeconds(item.kind, 1) / 60));
  const have = state.resources as unknown as Record<string, number>;

  const costText = Object.entries(cost)
    .map(([k, v]) => `${v} ${RES_LABEL[k] ?? k}`)
    .join(" · ");
  const missing = Object.entries(cost)
    .filter(([k, need]) => (have[k] ?? 0) < (need ?? 0))
    .map(([k, need]) => `${RES_LABEL[k] ?? k}: нужно ${need ?? 0}, есть ${have[k] ?? 0}`);

  const facts = [
    `<b>${cells}</b> ${cells === 1 ? "клетка" : cells < 5 ? "клетки" : "клеток"}`,
    item.needsWater ? "<b>у воды</b>" : "",
    // Ноль осмысленного не несёт (здание ещё закрыто) — не показываем.
    item.limit !== null && item.limit > 0 ? `лимит <b>${item.built}/${item.limit}</b>` : "",
    `открывается с ратуши <b>${item.unlockAt}</b>`,
  ].filter(Boolean).join(" · ");

  return `<div class="tip" role="tooltip">
    <div class="tip__head"><span class="tip__name">${esc(item.name)}</span>
      <span class="tip__cat">${esc(CATEGORY_NAMES[def.category])}</span></div>
    ${about ? `<p class="tip__about">${esc(about)}</p>` : ""}
    <p class="tip__facts">${facts}</p>
    ${costText ? `<p class="tip__cost">${esc(costText)} · <span>${minutes} мин</span></p>` : ""}
    ${why ? `<p class="tip__why">${LOCK_ICON}<span>${esc(why)}</span></p>` : ""}
    ${missing.length ? `<p class="tip__miss">Не хватает: ${esc(missing.join(", "))}</p>` : ""}
  </div>`;
}

/** Сколько осталось до момента, коротко: «4:12» или «2 ч 05». */
export function untilText(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "освободился";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} ч ${String(m).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Обновить только таймеры в подвале, не перерисовывая панель.
 * Полная перерисовка раз в секунду сбивала бы прокрутку карточек и фокус.
 */
export function refreshTimers(container: HTMLElement, state: PanelState): void {
  const building = container.querySelector<HTMLElement>(".panel__building");
  if (building) {
    building.textContent = state.building
      ? `строится: ${state.building.name} · ${untilText(state.building.finishesAt)}`
      : "";
  }
  const warn = container.querySelector<HTMLElement>(".panel__warn");
  if (warn) {
    warn.textContent = state.noBuilders
      ? `все строители заняты${state.nextFreeAt ? ` · ${untilText(state.nextFreeAt)}` : ""}`
      : "";
  }
}
