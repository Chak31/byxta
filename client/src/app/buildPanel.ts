import { SITING_TEXT } from "@buhta/shared/siting";
import { t, tn } from "@buhta/shared/i18n";
import { formatCountdown, formatDuration } from "@buhta/shared/duration";
import { BUILDING_ABOUT } from "@buhta/shared/buildingAbout";
import { costFor, buildSeconds } from "@buhta/shared/buildingKinds";
import { SHIP_DEFS, shipBuildSeconds, shipDefOf } from "@buhta/shared/shipKinds";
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

/** Корабль в списке флота. */
export interface FleetShip {
  id: string;
  kind: string;
  name: string | null;
  status: "docked" | "sailing" | "repair";
  hp: number;
  cargo: number;
}

/** Что показать во вкладке «Флот». */
export interface FleetView {
  ships: FleetShip[];
  /** Текущая стройка на верфи. null — верфь свободна. */
  build: { id: string; kind: string; finishesAt: string } | null;
  /** Сколько кораблей разрешено и сколько есть. */
  limit: number;
  /** Есть ли достроенная верфь: без неё заказ невозможен. */
  hasShipyard: boolean;
  /** Уровень ратуши: часть видов кораблей может быть закрыта. */
  townhallLevel: number;
}

/**
 * Контракт в списке. Выполнение и «награда забрана» считает сервер: клиент ничего
 * не додумывает, иначе кнопка «Забрать» появлялась бы там, где сервер откажет.
 */
export interface ContractCard {
  kind: string;
  title: string;
  about: string;
  goal: string;
  reward: Record<string, number>;
  done: boolean;
  claimed: boolean;
  claimable: boolean;
}

/** Что показать во вкладке «Контракты». */
export interface ContractsView {
  contracts: ContractCard[];
  /** Ежедневное поручение: пока заглушка, но игрок должен видеть, что оно будет. */
  daily: { title: string; about: string; lockedReason: string };
}

export interface PanelState {
  /** Панель развёрнута (true) или свёрнута в полоску вкладок (false). */
  open: boolean;
  tab: PanelTab;
  category: BuildingCategory | "all";
  items: PanelItem[];
  /** Экран исследований: открыт ли и что в нём. null — закрыт. */
  research: ResearchView | null;
  /** Флот: корабли, текущая стройка, лимит. null — ещё не загружен. */
  fleet: FleetView | null;
  /** Почему флот не загрузился. null — ошибки нет. Без этого вкладка висела бы на «загружается». */
  fleetError?: string | null;
  /** Контракты: что выполнено и что можно забрать. null — ещё не загружены. */
  contracts: ContractsView | null;
  /** Почему контракты не загрузились. null — ошибки нет. */
  contractsError?: string | null;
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
  /** Выбранное здание (id) для окна здания. null — ничего не выбрано. */
  selected: string | null;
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
  /** Сколько ступеней «Хранения» куплено. */
  storageBought: number;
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
  build: t("tab.build"),
  fleet: t("tab.fleet"),
  contracts: t("tab.contracts"),
  shop: t("tab.shop"),
};

/** Названия декора для магазина: вид → подпись. */

export const DECOR_LABEL: Record<string, string> = {
  decor_palm: t("decor.palm"),
  decor_statue: t("decor.statue"),
  decor_fountain: t("decor.fountain"),
  decor_lamp: t("decor.lamp"),
};

const CATEGORY_NAMES: Record<BuildingCategory | "all", string> = {
  all: t("cat.all"),
  production: t("cat.production"),
  fleet: t("cat.fleet"),
  defense: t("cat.defense"),
  scouting: t("cat.scout"),
  decor: t("cat.decor"),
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
  wood: t("res.wood.lc"),
  cloth: t("res.cloth.lc"),
  metal: t("res.metal.lc"),
  provisions: t("res.provisions.lc"),
  gold: t("res.gold.lc"),
};

/** Стрелка вниз: панель сворачивается, стрелка поворачивается через CSS. */
const COLLAPSE_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/**
 * Карточки магазина: декор покупается за золото.
 * Показываем, сколько уже куплено и сколько лежит в панели.
 */
/**
 * Вкладка «Флот»: постройка корабля и список того, что уже есть.
 *
 * Показываем только то, что можно проверить глазами: сколько кораблей из лимита,
 * что строится и сколько осталось, кто стоит у причала. Готового корабля в списке
 * ещё нет, пока идёт стройка — он появляется сам по времени.
 */
/** Награда одной строкой: «120 дерево · 60 золото». */
function rewardText(reward: Record<string, number>): string {
  return Object.entries(reward)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${v} ${RES_LABEL[k] ?? k}`)
    .join(" · ");
}

/**
 * Вкладка «Контракты»: три стартовых задания и заглушка ежедневного.
 *
 * Статус берётся только из состояния, которое посчитал сервер. Клиент не сравнивает
 * постройки с целями сам — иначе после сноса здания кнопка «Забрать» осталась бы висеть.
 */
function contractsHtml(state: PanelState): string {
  const c = state.contracts;
  if (!c) {
    return state.contractsError
      ? `<p class="panel__empty">${t("bpanel.001")} ${esc(state.contractsError)}</p>
        <button type="button" class="fleet__cancel" data-contracts-retry="1">${t("bpanel.002")}</button>`
      : t("contracts.loading");
  }

  const cards = c.contracts
    .map((k) => {
      const cls = k.claimed ? "contract contract--claimed" : k.done ? "contract contract--done" : "contract";
      const status = k.claimed ? t("contract.status.received") : k.done ? t("contract.status.done") : t("contract.status.pending");
      const footer = k.claimable
        ? `<button type="button" class="contract__claim" data-contract="${esc(k.kind)}">${t("contract.claim")}</button>`
        : k.claimed
          ? t("contract.flag_claimed")
          : `<span class="contract__flag">${esc(k.goal)}</span>`;
      return `<article class="${cls}">
        <div class="contract__head"><span class="contract__title">${esc(k.title)}</span>
          <span class="contract__status">${status}</span></div>
        <p class="contract__about">${esc(k.about)}</p>
        <p class="contract__goal">${t("bpanel.003")} ${esc(k.goal)}</p>
        <p class="contract__reward">${t("bpanel.004")} <b>${esc(rewardText(k.reward))}</b></p>
        ${footer}
      </article>`;
    })
    .join("");

  const daily = `<article class="contract contract--locked">
      <div class="contract__head"><span class="contract__title">${esc(c.daily.title)}</span>
        <span class="contract__status">${t("contract.closed")}</span></div>
      <p class="contract__about">${esc(c.daily.about)}</p>
      <span class="contract__flag">${esc(c.daily.lockedReason)}</span>
    </article>`;

  return cards + daily;
}

function fleetHtml(state: PanelState): string {
  const f = state.fleet;
  if (!f) {
    return state.fleetError
      ? `<p class="panel__empty">${t("bpanel.005")} ${esc(state.fleetError)}</p>
        <button type="button" class="fleet__cancel" data-fleet-retry="1">${t("bpanel.002")}</button>`
      : t("fleet.loading");
  }

  const cards: string[] = [];

  // Карточки видов: столько, сколько видов в конфиге. Сейчас один.
  for (const def of SHIP_DEFS) {
    const built = f.ships.filter((s) => s.kind === def.kind).length;
    const building = f.build?.kind === def.kind ? 1 : 0;
    const used = built + building;
    const locked = f.townhallLevel < def.unlockAt;
    const noYard = !f.hasShipyard;
    const atLimit = used >= f.limit;
    const busy = f.build !== null;
    const cost = def.cost;
    const enough = Object.entries(cost).every(([k, v]) => (state.resources[k] ?? 0) >= (v ?? 0));

    const reason = locked
      ? `${t("bpanel.006")} ${def.unlockAt} ${t("bpanel.007")}`
      : noYard
        ? t("fleet.need_shipyard")
        : busy
          ? t("fleet.shipyard_busy")
          : atLimit
            ? `${t("bpanel.008")} ${used} ${t("bpanel.009")} ${f.limit}`
            : !enough
              ? t("fleet.not_enough_resources")
              : "";
    const canBuild = reason === "";

    // Стоимость — плашками по ресурсам: чего не хватает, видно сразу, без наведения.
    const costChips = Object.entries(cost)
      .map(([k, v]) => {
        const lack = (state.resources[k] ?? 0) < v;
        return `<span class="shipcard__res${lack ? " is-lack" : ""}">${esc(RESOURCE_SHORT[k] ?? k)} ${v}</span>`;
      })
      .join("");
    const buildTime = formatDuration(shipBuildSeconds(def.kind));

    cards.push(`<button type="button"
        class="shipcard ${canBuild ? "shipcard--ok" : "shipcard--off"}"
        data-ship="${def.kind}"
        data-tip="ship:${def.kind}"
        ${canBuild ? "" : 'aria-disabled="true"'}
        aria-label="${esc(def.name)}">
      <span class="shipcard__art">${SHIP_ICON}</span>
      <span class="shipcard__body">
        <span class="shipcard__head">
          <span class="shipcard__name">${esc(def.name)}</span>
          <span class="shipcard__count">${used} / ${f.limit}</span>
        </span>
        <span class="shipcard__about">${esc(def.about)}</span>
        <span class="shipcard__cost">${costChips}<span class="shipcard__time">${buildTime}</span></span>
        <span class="shipcard__foot">${
          canBuild
            ? `<span class="shipcard__go">${t("bpanel.010")}</span>`
            : `<span class="shipcard__why">${esc(reason)}</span>`
        }</span>
      </span>
    </button>`);
  }

  // Текущая стройка: что строят, сколько осталось и кнопка отмены. Процента нет:
  // сервер не отдаёт время старта, а рисовать догадку хуже, чем ничего.
  const buildBlock = f.build
    ? `<div class="fleet__build">
         <span class="fleet__build-dot" aria-hidden="true"></span>
         <span class="fleet__build-title">${t("bpanel.011")}${esc(shipDefOf(f.build.kind)?.name ?? f.build.kind)}»</span>
         <span class="fleet__build-time" data-build-until="${esc(f.build.finishesAt)}">${untilText(f.build.finishesAt)}</span>
         <button type="button" class="fleet__cancel" data-cancel-build="${esc(f.build.id)}">${t("bpanel.012")}</button>
       </div>`
    : "";

  // Список кораблей.
  const list =
    f.ships.length === 0
      ? `<div class="fleet__empty">
           ${ANCHOR_ICON}
           <p class="fleet__empty-title">${t("fleet.empty.title")}</p>
           <p class="fleet__empty-note">${t("fleet.empty.note")}</p>
         </div>`
      : `<ul class="fleet__list">${f.ships
          .map((s) => {
            const def = shipDefOf(s.kind);
            const name = s.name ?? def?.name ?? s.kind;
            const status = s.status === "docked" ? t("bpanel.013") : s.status === "sailing" ? t("bpanel.014") : t("bpanel.015");
            // Прочность показываем числом: полоска на карточке мелкая и врёт при округлении.
            const hp = def ? `${s.hp}/${def.hp}` : String(s.hp);
            return `<li class="fleet__ship">
              <span class="fleet__ship-art">${SHIP_ICON}</span>
              <span class="fleet__ship-body">
                <span class="fleet__ship-name">${esc(name)}</span>
                <span class="fleet__ship-hp">${t("bpanel.016")} ${hp}</span>
              </span>
              <span class="fleet__ship-status is-${esc(s.status)}">${status}</span>
            </li>`;
          })
          .join("")}</ul>`;

  // Два столбца: слева верфь (что можно заказать), справа причал (что уже есть).
  // Панель широкая — узкая колонка карточек читалась как обрезанная.
  return `<div class="fleet">
    <section class="fleet__col">
      <header class="fleet__head">
        <h3 class="fleet__title">${t("bpanel.017")}</h3>
        <span class="fleet__chip">${t("bpanel.018")} ${f.ships.length} / ${f.limit}</span>
      </header>
      <div class="fleet__cards">${cards.join("")}</div>
      ${buildBlock}
    </section>
    <section class="fleet__col fleet__col--harbor">
      <header class="fleet__head">
        <h3 class="fleet__title">${t("bpanel.019")}</h3>
        <span class="fleet__chip">${f.ships.length}</span>
      </header>
      ${list}
    </section>
  </div>`;
}

/** Короткие подписи ресурсов для карточек: полные названия не влезают. */
const RESOURCE_SHORT: Record<string, string> = {
  wood: t("abbr.wood"),
  cloth: t("abbr.cloth"),
  metal: t("abbr.metal"),
  provisions: t("abbr.provisions"),
  gold: t("abbr.gold"),
};

/** Иконка корабля: простой силуэт парусника, чтобы не тянуть внешние картинки. */
const SHIP_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="M12 5.5 6.5 13H12z"/><path d="M12 5.5 17.5 13H12z"/><path d="M3.5 16h17l-2.6 4.5H6.1z"/></svg>`;

/** Якорь для пустого причала: сразу видно, что это стоянка, а не ошибка загрузки. */
const ANCHOR_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="4.8" r="2.2"/><path d="M12 7v12"/><path d="M8.4 10.4h7.2"/><path d="M5 14.4a7 7 0 0 0 14 0"/></svg>`;

function decorCardsHtml(state: PanelState): string {
  if (state.decor.length === 0) {
    return t("decor.empty");
  }
  // Как в строительстве: один ряд компактных карточек, подробности — в подсказке.
  return state.decor
    .map((d) => {
      const canBuy = state.gold >= d.price;
      return `<button type="button"
          class="card card--shop${canBuy ? "" : " card--limit"}"
          data-buy="${d.kind}"
          data-tip="decor:${d.kind}"
          aria-label="${esc(DECOR_LABEL[d.kind] ?? d.name)}">
        <span class="card__icon">${kindIcon(d.kind as BuildingKind)}</span>
        <span class="card__name">${esc(DECOR_LABEL[d.kind] ?? d.name)}</span>
        <span class="card__meta">◈ ${d.price}</span>
        ${d.inPanel > 0 ? `<span class="card__badge">×${d.inPanel}</span>` : ""}
      </button>`;
    })
    .join("");
}

/** Крупный значок вида: силуэт по форме здания. */
/**
 * Значок вида здания: одинаковый бокс 34×24, разные силуэты.
 * Домик с пропорциями формы не работал: все иконки выглядели одинаково,
 * а двух- и трёхклеточные были заметно крупнее остальных.
 */
function kindIcon(kind: BuildingKind): string {
  const svg = (body: string) =>
    `<svg viewBox="0 0 34 24" aria-hidden="true" class="ico">${body}</svg>`;
  const dot = (cx: number, cy: number, r = 1.1) =>
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" opacity="0.55"/>`;

  switch (kind) {
    // Ратуша: дом с флагом.
    case "townhall":
      return svg(`
        <path d="M8 21V11h18v10z" fill="currentColor" opacity="0.85"/>
        <path d="M6 11l11-7 11 7z" fill="currentColor"/>
        <path d="M17 4V1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
        <path d="M17.6 1.6h5l-1.6 1.7 1.6 1.7h-5z" fill="currentColor"/>
        <path d="M15 21v-5h4v5z" fill="#0b1c2b" opacity="0.55"/>`);

    // Склад: ящик с крышкой.
    case "warehouse":
      return svg(`
        <path d="M5 9h24v12H5z" fill="currentColor" opacity="0.85"/>
        <path d="M3 6h28v4H3z" fill="currentColor"/>
        <path d="M15 12h4v9h-4z" fill="#0b1c2b" opacity="0.5"/>
        <path d="M9 12h4M21 12h4" stroke="#0b1c2b" stroke-width="1.2" opacity="0.45"/>`);

    // Маяк: сужающаяся башня с лучом.
    case "lighthouse":
      return svg(`
        <path d="M13 21l2-12h4l2 12z" fill="currentColor" opacity="0.85"/>
        <path d="M12.5 9h9v-2.5h-9z" fill="currentColor"/>
        <path d="M14.5 6.5V4h5v2.5z" fill="currentColor"/>
        <path d="M26 5l6-2v4z" fill="currentColor" opacity="0.5"/>
        <path d="M11.5 21h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M16 13h2v2h-2z" fill="#0b1c2b" opacity="0.5"/>`);

    // Верфь: корпус корабля на стапеле.
    case "shipyard":
      return svg(`
        <path d="M6 13h22l-4 6H10z" fill="currentColor" opacity="0.85"/>
        <path d="M16.5 13V4h1.8v9z" fill="currentColor"/>
        <path d="M18.6 4.5l6 3.2-6 3.2z" fill="currentColor" opacity="0.75"/>
        <path d="M4 21h26" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.6"/>`);

    // Таверна: кружка с ручкой.
    case "tavern":
      return svg(`
        <path d="M9 7h13v13H9z" fill="currentColor" opacity="0.85"/>
        <path d="M22 10h4a3 3 0 0 1 0 6h-4z" fill="none" stroke="currentColor" stroke-width="2"/>
        <path d="M9 7h13v3H9z" fill="currentColor"/>
        <path d="M12 12h7M12 15h7" stroke="#0b1c2b" stroke-width="1.2" opacity="0.5"/>
        <path d="M11 4.5c0-1 1.4-1 1.4-2M15 4.5c0-1 1.4-1 1.4-2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>`);

    // Порт: причал с тумбой.
    case "port":
      return svg(`
        <path d="M4 14h26v3H4z" fill="currentColor"/>
        <path d="M7 17v4M12 17v4M22 17v4M27 17v4" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.75"/>
        <path d="M15 6h4v8h-4z" fill="currentColor" opacity="0.85"/>
        <path d="M13 6h8v2h-8z" fill="currentColor"/>
        <path d="M24 8c2 1 3 3 3 5" stroke="currentColor" stroke-width="1.4" fill="none" opacity="0.6"/>`);

    // Башня: узкая высокая с зубцом.
    case "tower":
      return svg(`
        <path d="M14 21V8h6v13z" fill="currentColor" opacity="0.85"/>
        <path d="M12 8V4h3v2h4V4h3v4z" fill="currentColor"/>
        <path d="M16 12h2v3h-2z" fill="#0b1c2b" opacity="0.55"/>
        <path d="M12 21h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`);

    // Батарея: пушка на лафете.
    case "battery":
      return svg(`
        <path d="M10 12h14l3 3v3H8v-3z" fill="currentColor" opacity="0.85"/>
        <path d="M7 9h13v4H7z" fill="currentColor"/>
        <path d="M20 10l6-2v3l-6 2z" fill="currentColor"/>
        <circle cx="13" cy="20" r="2.4" fill="currentColor"/>
        <circle cx="22" cy="20" r="2.4" fill="currentColor"/>`);

    // Мортира: короткий ствол вверх под углом.
    case "mortar":
      return svg(`
        <path d="M8 15h18l-2 5H10z" fill="currentColor" opacity="0.85"/>
        <path d="M12 15l7-9 3 2-7 9z" fill="currentColor"/>
        <circle cx="12" cy="20.5" r="2.2" fill="currentColor"/>
        <circle cx="23" cy="20.5" r="2.2" fill="currentColor"/>
        <path d="M26 4l3 1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.6"/>`);

    // Форт: стена с зубцами.
    case "fort":
      return svg(`
        <path d="M5 11h24v10H5z" fill="currentColor" opacity="0.85"/>
        <path d="M5 7h4v4H5zM15 7h4v4h-4zM25 7h4v4h-4z" fill="currentColor"/>
        <path d="M15 15h4v6h-4z" fill="#0b1c2b" opacity="0.55"/>
        <path d="M3 21h28" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>`);

    // Адмиралтейство: якорь.
    case "admiralty":
      return svg(`
        <path d="M16 5v13" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="16" cy="5" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M11 10h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M8 15c0 4 3.6 6 8 6s8-2 8-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`);

    // Декор: пальма.
    case "decor_palm":
      return svg(`
        <path d="M15.5 21c0-5 0-8 1-11" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>
        <path d="M16 10c-3-2-6-1.5-8 .5M16 10c3-2 6-1.5 8 .5M16 10c-1-3 .5-5 2.5-6M16 10c-2.5-2.5-2-5-.5-6.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
        <path d="M11 21h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.7"/>`);

    // Декор: статуя.
    case "decor_statue":
      return svg(`
        <path d="M11 21h12v2H11z" fill="currentColor" opacity="0.7"/>
        <path d="M14 18h6v3h-6z" fill="currentColor" opacity="0.85"/>
        <circle cx="17" cy="7" r="2.6" fill="currentColor"/>
        <path d="M13.5 17c0-4 1.5-7 3.5-7s3.5 3 3.5 7z" fill="currentColor"/>`);

    // Декор: фонарный столб.
    case "decor_lamp":
      return svg(`
        <path d="M14 22h6v2h-6z" fill="currentColor" opacity="0.7"/>
        <path d="M16 22V9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M12.5 9h7l-1.2-2.5h-4.6z" fill="currentColor"/>
        <path d="M13.5 9.5h5v3.5h-5z" fill="currentColor" opacity="0.5"/>`);

    // Декор: фонтан.
    case "decor_fountain":
      return svg(`
        <path d="M8 16h18l-2 5H10z" fill="currentColor" opacity="0.85"/>
        <path d="M16.5 4v9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M16.5 5c-3 1-4 3-4 5M16.5 5c3 1 4 3 4 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.75"/>
        ${dot(16.5, 3, 1.4)}`);
  }
}

/** Купленный декор в строительстве: количество у игрока и сколько лежит в панели. */
function ownedDecorHtml(list: PanelState["decor"]): string {
  return list
    .map((d) => {
      const left = d.inPanel;
      const cls = left > 0 ? "card card--decor" : "card card--decor card--limit";
      return `<button type="button" class="${cls}" data-decor="${d.kind}" ${left > 0 ? "" : 'aria-disabled="true"'}
        title="${esc(DECOR_LABEL[d.kind] ?? d.kind)} ${t("bpanel.020")} ${d.purchased}${t("bpanel.021")} ${left}">
        <span class="card__icon">${kindIcon(d.kind as BuildingKind)}</span>
        <span class="card__name">${esc(DECOR_LABEL[d.kind] ?? d.kind)}</span>
        <span class="card__meta">×${left}</span>
        <span class="card__note">${t("bpanel.022")} ${d.purchased}</span>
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
                 ${next.step} ${t("bpanel.023")} ${next.gold} ${t("bpanel.024")}${view.gold >= next.gold ? "" : t("bpanel.025")}
               </button>`
            : t("research.all_steps");
          const rows = b.steps
            .map((st) => {
              const mark = st.state === "bought" ? "✓" : st.state === "next" ? "›" : "·";
              const note = st.active ? "" : ` <i class="research__wait">${t("research.waiting")}</i>`;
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
    : `<p class="research__lock">${t("bpanel.026")} ${view.townhallLevel}.</p>`;
  return `<div class="research" role="dialog" aria-label="${t("research.title")}">
    <div class="research__head"><span>${t("bpanel.027")}</span>
      <button type="button" class="panel__close" data-act="research-close" title="${t("bpanel.028")}">×</button></div>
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
    .join("");

  // Категории стоят справа в той же строке, что вкладки, и только в строительстве.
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
        ? `<p class="panel__empty">${t("panel.empty_category")}</p>`
        : items.map((item) => cardHtml(item, state)).join("") + ownedDecorHtml(ownedDecor)
      : state.tab === "fleet"
        ? fleetHtml(state)
        : state.tab === "contracts"
        ? contractsHtml(state)
        : decorCardsHtml(state);

  const holdHint = state.held
    ? `<span class="panel__hold">${t("bpanel.029")} ${esc(defOf(state.held)?.name ?? state.held)}</span>`
    : "";
  const buildingHint = state.building
    ? `<span class="panel__building">${t("bpanel.030")} ${esc(state.building.name)} · ${untilText(state.building.finishesAt)}</span>`
    : "";
  const builderHint = state.noBuilders
    ? `<span class="panel__warn">${t("bpanel.031")}${state.nextFreeAt ? ` · ${untilText(state.nextFreeAt)}` : ""}</span>`
    : "";

  // Выход из строительства — отдельная капсула над панелью (рисуется снаружи панели).
  const doneButton = "";

  // «Флот» — вертикальный блок, а не лента карточек в один ряд: в .panel__cards карточки
  // стоят строкой с nowrap, и блок флота там сжимался до 16px высотой.
  const stack = state.tab === "fleet" || state.tab === "contracts" ? " panel__cards--stack" : "";

  // Состояние панели берётся из модели: перерисовка не должна его сбрасывать.
  container.dataset.state = state.open ? "open" : "collapsed";

  // Перерисовка пересоздаёт DOM, а вместе с ним сбрасывает прокрутку карточек.
  // Запоминаем позицию и возвращаем её после вставки.
  const prevCards = container.querySelector<HTMLElement>(".panel__cards");
  const scrollX = prevCards?.scrollLeft ?? 0;
  const scrollY = prevCards?.scrollTop ?? 0;

  container.innerHTML = `
    <button type="button" class="panel__collapse" data-act="collapse" title="${t("bpanel.032")}">${COLLAPSE_ICON}</button>
    <div class="panel__head">
      <div class="panel__tabs">${tabs}</div>
      ${cats}
    </div>
    <div class="panel__cards${stack}" data-cards>${cards}</div>
    <div class="panel__foot">
      ${builderHint}
      ${buildingHint}
      ${holdHint}
      <span class="panel__problem">${state.problem ? esc(SITING_TEXT[state.problem]) : ""}</span>
      ${doneButton}
    </div>`;

  const cardsEl = container.querySelector<HTMLElement>(".panel__cards");
  if (cardsEl) {
    cardsEl.scrollLeft = scrollX;
    cardsEl.scrollTop = scrollY;
  }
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
    return `${t("bpanel.006")} ${item.unlockAt} ${t("bpanel.007")}${state.townhallLevel > 0 ? `${t("bpanel.033")} ${state.townhallLevel}` : ""}`;
  }
  if (item.limit !== null && item.built >= item.limit) return `${t("bpanel.034")} ${item.built} ${t("bpanel.009")} ${item.limit}`;
  if (state.noBuilders) return t("panel.builders_busy");
  return "";
}

/** Подсказка для декора в магазине: что это, сколько стоит, сколько уже есть. */
export function decorTooltipHtml(d: PanelState["decor"][number], gold: number): string {
  const about = BUILDING_ABOUT[d.kind] ?? "";
  const canBuy = gold >= d.price;
  return `<div class="tip">
    <div class="tip__head"><span class="tip__name">${esc(DECOR_LABEL[d.kind] ?? d.name)}</span>
      <span class="tip__cat">${t("tip.decor")}</span></div>
    ${about ? `<p class="tip__about">${esc(about)}</p>` : ""}
    <p class="tip__facts"><b>1</b> ${t("bpanel.035")} <b>${d.purchased}</b> ${t("bpanel.036")} <b>${d.inPanel}</b></p>
    <p class="tip__cost"><b>◈ ${d.price}</b> ${t("bpanel.024")} ${canBuy ? "" : `<span>${t("bpanel.037")} ${d.price - gold}</span>`}</p>
    ${canBuy ? "" : `<p class="tip__why">${LOCK_ICON}<span>${t("bpanel.038")}</span></p>`}
  </div>`;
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
  const buildTime = formatDuration(buildSeconds(item.kind, 1));
  const have = state.resources as unknown as Record<string, number>;

  const costText = Object.entries(cost)
    .map(([k, v]) => `${v} ${RES_LABEL[k] ?? k}`)
    .join(" · ");
  const missing = Object.entries(cost)
    .filter(([k, need]) => (have[k] ?? 0) < (need ?? 0))
    .map(([k, need]) => `${RES_LABEL[k] ?? k}${t("bpanel.039")} ${need ?? 0}${t("bpanel.040")} ${have[k] ?? 0}`);

  // Факты — чипами: замок в строку не подмешиваем, он живёт в плашке причины.
  const facts = [
    `<span class="tip__chip">${cells} ${tn("unit.cells", cells)}</span>`,
    item.needsWater ? t("tip.water") : "",
    item.limit !== null && item.limit > 0 ? `<span class="tip__chip">${item.built}/${item.limit}</span>` : "",
    `<span class="tip__chip">${t("bpanel.041")} ${item.unlockAt}</span>`,
  ].filter(Boolean).join("");

  return `<div class="tip" role="tooltip">
    <div class="tip__head"><span class="tip__name">${esc(item.name)}</span>
      <span class="tip__cat">${esc(CATEGORY_NAMES[def.category])}</span></div>
    ${about ? `<p class="tip__about">${esc(about)}</p>` : ""}
    <p class="tip__facts">${facts}</p>
    ${costText ? `<p class="tip__cost">${esc(costText)} · <span>${buildTime}</span></p>` : ""}
    ${why ? `<p class="tip__why">${LOCK_ICON.replace('class="card__lock"', 'class="card__lock tip__lock-inline"')}<span>${esc(why)}</span></p>` : ""}
    ${missing.length ? `<p class="tip__miss">${t("bpanel.042")} ${esc(missing.join(", "))}</p>` : ""}
  </div>`;
}

/**
 * Подсказка карточки корабля. Раньше `data-tip="ship:sloop"` попадал в ветку зданий,
 * не находил вид и молчал — карточка оставалась без объяснений. Считаем те же числа,
 * что и на карточке, только словами: что везёт, сколько живёт, чего не хватает.
 */
export function shipTooltipHtml(kind: string, state: PanelState): string {
  const def = shipDefOf(kind);
  if (!def) return "";
  const f = state.fleet;
  const built = f ? f.ships.filter((s) => s.kind === def.kind).length : 0;
  const used = built + (f?.build?.kind === def.kind ? 1 : 0);
  const limit = f?.limit ?? 0;
  const have = state.resources as unknown as Record<string, number>;
  const costText = Object.entries(def.cost)
    .map(([k, v]) => `${v} ${RES_LABEL[k] ?? k}`)
    .join(" · ");
  const missing = Object.entries(def.cost)
    .filter(([k, need]) => (have[k] ?? 0) < (need ?? 0))
    .map(([k, need]) => `${RES_LABEL[k] ?? k}${t("bpanel.039")} ${need ?? 0}${t("bpanel.040")} ${have[k] ?? 0}`);

  const facts = [
    `<span class="tip__chip">${t("bpanel.043")} ${def.cargo}</span>`,
    `<span class="tip__chip">${t("bpanel.016")} ${def.hp}</span>`,
    `<span class="tip__chip">${used}/${limit}</span>`,
  ].join("");

  return `<div class="tip" role="tooltip">
    <div class="tip__head"><span class="tip__name">${esc(def.name)}</span>
      <span class="tip__cat">${t("tip.ship")}</span></div>
    <p class="tip__about">${esc(def.about)}</p>
    <p class="tip__facts">${facts}</p>
    ${costText ? `<p class="tip__cost">${esc(costText)} · <span>${formatDuration(shipBuildSeconds(def.kind))}</span></p>` : ""}
    ${missing.length ? `<p class="tip__miss">${t("bpanel.042")} ${esc(missing.join(", "))}</p>` : ""}
  </div>`;
}

/** Сколько осталось до момента: «4:12», «2:15:09», «3д 04:12:09». Для панели строительства. */
export function untilText(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return t("bpanel.044");
  return formatCountdown(ms / 1000);
}

/**
 * Обновить только таймеры в подвале, не перерисовывая панель.
 * Полная перерисовка раз в секунду сбивала бы прокрутку карточек и фокус.
 */
export function refreshTimers(container: HTMLElement, state: PanelState): void {
  const building = container.querySelector<HTMLElement>(".panel__building");
  if (building) {
    building.textContent = state.building
      ? `${t("bpanel.030")} ${state.building.name} · ${untilText(state.building.finishesAt)}`
      : "";
  }
  const warn = container.querySelector<HTMLElement>(".panel__warn");
  if (warn) {
    warn.textContent = state.noBuilders
      ? `${t("bpanel.031")}${state.nextFreeAt ? ` · ${untilText(state.nextFreeAt)}` : ""}`
      : "";
  }
}
