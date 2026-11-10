/**
 * Окно здания: крупное, по центру экрана, с уровнем, характеристиками,
 * стройкой и действиями. Сюда же переезжают исследования ратуши.
 *
 * Окно ничего не знает про сервер: получает данные и возвращает разметку,
 * а нажатия сообщает наружу через data-act.
 */

import { BUILDING_ABOUT } from "@buhta/shared/buildingAbout";
import { BUILDING_DEFS, buildSeconds, costFor, type BuildingKind } from "@buhta/shared/buildingKinds";
import { statsOf, type BuildingStat } from "@buhta/shared/buildingStats";
import { dubloonsText, speedupPrice } from "@buhta/shared/speedup";
import { RESEARCH_UNLOCK_TOWNHALL, storageBonusPercent, nextStorageStep } from "@buhta/shared/research";
import { getIsland } from "@buhta/shared/island";
import { START_ISLAND_INFO, islandFacts } from "./startIslands";
import type { ResearchView } from "./buildPanel";
import { researchHtml } from "./buildPanel";
import { formatCountdown, formatDuration } from "@buhta/shared/duration";

/** Данные выбранного здания для окна. */
export interface BuildingView {
  id: string;
  kind: BuildingKind;
  name: string;
  level: number;
  maxLevel: number;
  status: "building" | "ready";
  /** Когда закончится текущая стройка. */
  finishesAt: string | null;
  /** Длительность текущей стройки в секундах: нужна для полосы прогресса. */
  duration: number;
  /** Цена следующего уровня. */
  nextCost: Partial<Record<string, number>>;
  nextSeconds: number;
  canUpgrade: boolean;
  /** Ратуша: внутри неё открываются исследования. */
  isTownhall: boolean;
  /** Декор можно убрать в панель. */
  removable: boolean;
  /** Множитель лимита склада от исследований. */
  storageBonus: number;
}

const RES_LABEL: Record<string, string> = {
  wood: "дерево",
  cloth: "ткань",
  metal: "металл",
  provisions: "провизия",
  gold: "золото",
};

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Кнопка «ускорить за дублоны»: показывает цену и чего не хватает. */
function speedupButton(finishesAt: string | null, dubloons: number): string {
  if (!finishesAt) return "";
  const msLeft = new Date(finishesAt).getTime() - Date.now();
  const price = speedupPrice(msLeft);
  if (price <= 0) return "";
  const can = dubloons >= price;
  return `<button type="button" class="bld__speedup${can ? "" : " is-lack"}" data-act="speedup" ${can ? "" : "disabled"}
      title="Закончить стройку сейчас за ${dubloonsText(price)}. У вас ${dubloons}.">
      <span class="bld__speedup-icon">◆</span>
      <span>Ускорить · ${dubloonsText(price)}</span>
      ${can ? "" : `<span class="bld__speedup-have">у вас ${dubloons}</span>`}
    </button>`;
}

/**
 * Склад: откуда берётся лимит и сколько даст следующая ступень «Хранения».
 * Бонус исследований — отдельно, чтобы было видно, за что проценты.
 */
function storageBlockHtml(view: BuildingView): string {
  const bought = boughtFromBonus(view.storageBonus);
  const pct = storageBonusPercent(bought);
  const next = nextStorageStep(bought);
  const nextLine = next
    ? `<div class="wh__next"><span>Следующая ступень «Хранения»</span>
         <b>+${next.gained}% к лимиту</b><em>${next.gold} золота</em></div>`
    : `<div class="wh__next wh__next--done"><span>«Хранение» полностью изучено</span><b>+${pct}%</b></div>`;
  return `<section class="wh">
    <header class="wh__head">
      <span class="wh__title">Откуда лимит</span>
      <span class="wh__total">${pct > 0 ? `+${pct}%` : "базовый"}</span>
    </header>
    <div class="wh__row"><span>Базовый лимит склада</span><b>100%</b></div>
    <div class="wh__row"><span>Бонус исследований «Хранение»</span><b>${pct > 0 ? `+${pct}%` : "нет"}</b></div>
    <div class="wh__bar" title="Доля базового лимита и бонуса"><i style="width:${(100 / (100 + pct) * 100).toFixed(1)}%"></i><em style="width:${(pct / (100 + pct) * 100).toFixed(1)}%"></em></div>
    ${nextLine}
  </section>`;
}

/**
 * Ратуша: свой остров — что он даёт и чем мешает.
 * Текст бонуса и минуса хранится рядом с островом; у островов без описания
 * честно говорим, что эффекты ещё не подключены.
 */
function islandBlockHtml(islandId: string): string {
  let spec;
  try {
    spec = getIsland(islandId);
  } catch {
    return "";
  }
  const info = START_ISLAND_INFO[islandId];
  const facts = islandFacts(spec)
    .map(([k, v]) => `<div class="isl__fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
    .join("");
  const bonus = info?.bonus ?? "Особых бонусов нет: остров ещё не описан.";
  const minus = info?.minus ?? "Особых минусов нет.";
  return `<section class="isl">
    <header class="isl__head"><span class="isl__title">Ваш остров</span>
      <span class="isl__name">${esc(spec.name)}</span></header>
    <div class="isl__facts">${facts}</div>
    <div class="isl__row isl__row--good"><i>▲</i><span>${esc(bonus)}</span></div>
    <div class="isl__row isl__row--bad"><i>▼</i><span>${esc(minus)}</span></div>
  </section>`;
}

/** Число купленных ступеней по множителю лимита (1 → 0, 1.1 → 1, 1.3 → 4). */
function boughtFromBonus(bonus: number): number {
  if (bonus >= 1.29) return 4;
  if (bonus >= 1.09) return 1;
  return 0;
}

/** Блок характеристик: «сейчас → станет». */
function statsHtml(stats: BuildingStat[]): string {
  if (!stats.length) return "";
  const rows = stats
    .map((st) => {
      const grows = st.next !== st.value;
      const arrow = grows ? `<span class="bld__arrow">→</span><b>${st.next}${st.unit ? ` ${st.unit}` : ""}</b>` : "";
      const soon = st.active ? "" : `<span class="bld__soon" title="Появится вместе с флотом и боем">скоро</span>`;
      return `<div class="bld__stat${st.active ? "" : " bld__stat--soon"}">
        <span class="bld__stat-name">${esc(st.label)}${soon}</span>
        <span class="bld__stat-value"><b>${st.value}${st.unit ? ` ${st.unit}` : ""}</b>${arrow}</span>
      </div>`;
    })
    .join("");
  return `<section class="bld__section">
    <h4 class="bld__h">Характеристики</h4>
    <div class="bld__stats">${rows}</div>
  </section>`;
}

/** Цена следующего уровня: чего не хватает — красным. */
function costHtml(cost: Partial<Record<string, number>>, have: Record<string, number>): string {
  const entries = Object.entries(cost);
  if (!entries.length) return "";
  const chips = entries
    .map(([k, need]) => {
      const lack = (have[k] ?? 0) < (need ?? 0);
      return `<span class="bld__cost${lack ? " is-lack" : ""}">${need} ${RES_LABEL[k] ?? k}${lack ? ` <i>(есть ${have[k] ?? 0})</i>` : ""}</span>`;
    })
    .join("");
  return `<div class="bld__costs">${chips}</div>`;
}

/**
 * Разметка окна здания.
 *
 * `research` — открытый экран исследований (только у ратуши), `null` — закрыт.
 */
export function buildingWindowHtml(
  view: BuildingView,
  resources: Record<string, number>,
  research: ResearchView | null,
  options: { gold: number; townhallLevel: number; dubloons: number; islandId?: string | null },
): string {
  const def = BUILDING_DEFS[view.kind];
  const about = BUILDING_ABOUT[view.kind] ?? "";
  const building = view.status === "building" && view.finishesAt;

  // Прогресс считаем по длительности стройки: сервер её не отдаёт отдельно,
  // но она равна buildSeconds(вид, следующий уровень).
  let progress = 0;
  let left = "";
  if (building && view.finishesAt) {
    const end = new Date(view.finishesAt).getTime();
    const ms = Math.max(0, end - Date.now());
    progress = view.duration > 0 ? Math.min(100, Math.max(0, 100 - (ms / 1000 / view.duration) * 100)) : 0;
    left = formatCountdown(Math.max(0, (new Date(view.finishesAt).getTime() - Date.now()) / 1000));
  }

  const statusBadge = building
    ? `<span class="bld__badge bld__badge--build">строится</span>`
    : `<span class="bld__badge bld__badge--ready">готово</span>`;

  const progressBlock = building
    ? `<section class="bld__section">
        <div class="bld__progress-head">
          <span>Строится до ${view.level + 1} уровня</span>
          <span class="bld__progress-left">${esc(left)}</span>
        </div>
        <div class="bld__bar"><div class="bld__bar-fill"
          data-start="${view.finishesAt ? new Date(view.finishesAt).getTime() - view.duration * 1000 : 0}"
          data-duration="${view.duration}"
          style="width:${progress.toFixed(1)}%"></div></div>
        <div class="bld__progress-note">Всего ${formatDuration(view.duration)}</div>
        ${speedupButton(view.finishesAt, options.dubloons)}
      </section>`
    : "";

  const upgradeBlock =
    !building && view.canUpgrade
      ? `<section class="bld__section">
          <div class="bld__upgrade-head">
            <span>Улучшить до ${view.level + 1}</span>
            <span class="bld__upgrade-time">${formatDuration(view.nextSeconds)}</span>
          </div>
          ${costHtml(view.nextCost, resources)}
          <button type="button" class="bld__action bld__action--primary" data-act="upgrade">Улучшить до ${view.level + 1}</button>
        </section>`
      : !building && !view.canUpgrade && view.level >= view.maxLevel
        ? `<section class="bld__section"><p class="bld__done">Максимальный уровень</p></section>`
        : "";

  // Исследования открываются с 5 уровня ратуши: до этого кнопка видна, но заперта.
  const researchOpen = view.level >= RESEARCH_UNLOCK_TOWNHALL;
  const researchTab = view.isTownhall
    ? researchOpen
      ? `<button type="button" class="bld__tab${research ? " is-on" : ""}" data-act="${research ? "research-close" : "research"}">Исследования</button>`
      : `<button type="button" class="bld__tab bld__tab--locked" disabled
           title="Откроются на ${RESEARCH_UNLOCK_TOWNHALL} уровне ратуши">
           <svg class="bld__lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3" fill="currentColor"/><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
           Исследования · с ${RESEARCH_UNLOCK_TOWNHALL} ур.
         </button>`
    : "";

  const removeBtn = view.removable
    ? `<button type="button" class="bld__action bld__action--ghost" data-act="remove-building">Убрать в панель</button>`
    : "";

  return `<aside class="bld" role="dialog" aria-label="${esc(view.name)}">
    <header class="bld__head">
      <div class="bld__title">
        <h3 class="bld__name">${esc(view.name)}</h3>
        <div class="bld__sub">${statusBadge}<span class="bld__level">Уровень <b>${view.level}</b> из ${view.maxLevel}</span></div>
      </div>
      <button type="button" class="bld__close" data-act="close-building" title="Закрыть">×</button>
    </header>

    <div class="bld__body">
      ${about ? `<p class="bld__about">${esc(about)}</p>` : ""}
      ${progressBlock}
      ${view.kind === "warehouse" ? storageBlockHtml(view) : ""}
      ${view.kind === "townhall" && options.islandId ? islandBlockHtml(options.islandId) : ""}
      ${statsHtml(statsOf(view.kind, view.level, view.storageBonus))}
      ${upgradeBlock}
      ${def.needsWater ? `<p class="bld__hint">Можно ставить только у воды</p>` : ""}
      <div class="bld__actions">
        ${researchTab}
        ${removeBtn}
      </div>
    </div>

  </aside>

  ${research ? `<aside class="bld bld--research" role="dialog" aria-label="Исследования">
    ${researchHtml({ ...research, gold: options.gold })}
  </aside>` : ""}`;
}

/** Длительность стройки для вида и уровня — одним местом, чтобы окно и таймер совпадали. */
export function buildDuration(kind: BuildingKind, level: number): number {
  return buildSeconds(kind, Math.max(1, level));
}

/** Цена улучшения: та же, что списывает сервер. */
export function upgradeCost(kind: BuildingKind, nextLevel: number): Partial<Record<string, number>> {
  return costFor(kind, nextLevel);
}
