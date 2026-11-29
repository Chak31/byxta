/**
 * Отладочная панель: слева экрана, только в игре.
 *
 * Нужна, чтобы проверять сутки, фазы луны и погоду за секунды, а не ждать
 * пять реальных часов. Перематывает время, меняет скорость, дни и параметры
 * неба. В обычной игре панель убрана: включается клавишей «\\» или
 * параметром ?debug=1 в адресе.
 */

import {
  LUNAR_CYCLE_DAYS,
  formatGameTime,
  lunarDaysUntil,
  moonAt,
  moonPhaseName,
  phaseNameOf,
  realMinutesUntil,
  sunAt,
} from "@buhta/shared/gametime";
import type { PreviewScene } from "../scene/previewScene";
import { t } from "@buhta/shared/i18n";
import type { CoverMode, ColorPresetName } from "../core/waterSurface";
import type { SpectrumSize, WavePresetName } from "@buhta/shared/ocean";


const STORAGE_KEY = "buhta.debugPanel";

export interface DebugPanel {
  show(): void;
  hide(): void;
  toggle(): void;
  destroy(): void;
  readonly visible: boolean;
}

/**
 * Действия, которые панель отладки не может выполнить сама:
 * они требуют сервера и перезагрузки сцены.
 */
export interface DebugActions {
  /** Удалить все постройки игрока. Возвращает, сколько удалено. */
  wipeBuildings?: () => Promise<number>;
  /** Удалить весь купленный декор. Возвращает, сколько удалено. */
  wipeDecor?: () => Promise<number>;
  /** Прибавить ресурсы: для быстрых тестов. */
  grant?: (patch: Record<string, number>) => Promise<void>;
}

/** Быстрые точки суток: имя, часы. */
const TIME_MARKS: Array<[string, number]> = [
  [t("debug.001"), 0],
  [t("debug.002"), 5.5],
  [t("debug.003"), 6],
  [t("debug.004"), 8],
  [t("debug.005"), 12],
  [t("debug.006"), 16],
  [t("debug.007"), 18],
  [t("debug.008"), 19],
  [t("debug.009"), 23],
];

const WAVES: WavePresetName[] = ["calm", "choppy", "storm"];
const SPECTRUMS: SpectrumSize[] = [10, 18, 25, 33, 40];
const COVERS: CoverMode[] = ["clear", "few", "dense"];
const COLORS: ColorPresetName[] = ["reference", "deepBlue", "turquoise", "tropical"];

const WAVE_NAMES: Record<WavePresetName, string> = {
  calm: t("debug.010"),
  choppy: t("debug.011"),
  storm: t("debug.012"),
};

const COVER_NAMES: Record<CoverMode, string> = {
  clear: t("debug.013"),
  few: t("debug.014"),
  dense: t("debug.015"),
};

const COLOR_NAMES: Record<ColorPresetName, string> = {
  reference: t("debug.016"),
  deepBlue: t("debug.017"),
  turquoise: t("debug.018"),
  tropical: t("debug.019"),
};

/** Короткая подпись: часы и часть суток. */
function timeLabel(hours: number): string {
  return `${formatGameTime(hours)} · ${phaseNameOf(hours)}`;
}

/** Короткие подписи ресурсов для кнопок выдачи. */
const RES_SHORT: Record<string, string> = {
  wood: t("debug.020"),
  cloth: t("debug.021"),
  metal: t("debug.022"),
  provisions: t("debug.023"),
  gold: t("debug.024"),
  dubloons: t("debug.025"),
};

export function mountDebugPanel(scene: PreviewScene, actions: DebugActions = {}): DebugPanel {
  /** Активная вкладка отладки. Запоминается между перерисовками. */
  let tab: "time" | "world" | "build" | "tests" = "time";

  const panel = document.createElement("aside");
  panel.className = "debug";
  panel.hidden = true;
  document.body.appendChild(panel);

  /** Перерисовать всё содержимое панели под текущее состояние сцены. */
  const paint = () => {
    const sun = sunAt(scene.hours);
    const moon = moonAt(scene.worldHours);
    const untilFull = lunarDaysUntil(scene.worldHours);
    const toSunset = realMinutesUntil(scene.hours, 18);
    const toSunrise = realMinutesUntil(scene.hours, 6);

    panel.innerHTML = `
      <header class="debug__head">
        <span class="debug__title">${t("debug.026")}</span>
        <button type="button" class="debug__hide" data-act="hide" title="${t("debug.027")}">×</button>
      </header>

      <nav class="debug__tabs">
        ${([["time", t("debug.028")], ["world", t("debug.029")], ["build", t("debug.030")], ["tests", t("debug.031")]] as const)
          .map(([id, name]) => `<button type="button" class="debug__tab${tab === id ? " is-on" : ""}" data-dtab="${id}">${name}</button>`)
          .join("")}
      </nav>

      <section class="debug__group" data-sec="time">
        <div class="debug__clock" id="dbgClock">${timeLabel(scene.hours)}</div>
        <div class="debug__meta" id="dbgMeta">
          ${t("debug.032")} ${scene.days} ${t("debug.033")} ${sun.elevation.toFixed(2)} ${t("debug.034")} ${sun.nightMix.toFixed(2)}
        </div>
        <input type="range" class="debug__range" id="dbgHours" min="0" max="24" step="0.05" value="${scene.hours.toFixed(2)}">
        <div class="debug__marks">
          ${TIME_MARKS.map(
            ([label, h]) => `<button type="button" data-hours="${h}" title="${label}">${label}</button>`,
          ).join("")}
        </div>
      </section>

      <section class="debug__group" data-sec="time">
        <span class="debug__label">${t("debug.035")}</span>
        <div class="debug__row">
          <button type="button" data-jump="-1">${t("debug.036")}</button>
          <button type="button" data-jump="1">${t("debug.037")}</button>
          <button type="button" data-jump="6">${t("debug.038")}</button>
          <button type="button" data-jump="24">${t("debug.039")}</button>
        </div>
        <div class="debug__note" id="dbgNext">
          ${t("debug.040")} ${toSunset.toFixed(0)} ${t("debug.041")} ${toSunrise.toFixed(0)} ${t("debug.042")}
        </div>
      </section>

      <section class="debug__group" data-sec="time">
        <span class="debug__label">${t("debug.043")}</span>
        <div class="debug__row" data-seg="speed">
          ${[0, 1, 10, 60, 300]
            .map(
              (v) =>
                `<button type="button" data-speed="${v}" class="${scene.clockSpeed === v && scene.clockRunning ? "is-on" : ""}">${v === 0 ? t("debug.044") : `×${v}`}</button>`,
            )
            .join("")}
        </div>
      </section>

      <section class="debug__group" data-sec="time">
        <span class="debug__label">${t("debug.045")}</span>
        <div class="debug__row">
          <button type="button" data-day="-1">${t("debug.046")}</button>
          <button type="button" data-day="1">${t("debug.047")}</button>
          <button type="button" data-day="7">+7</button>
        </div>
        <div class="debug__row">
          <button type="button" data-act="fullmoon">${t("debug.048")}</button>
        </div>
        <div class="debug__note" id="dbgMoon">
          ${moonPhaseName(moon)} ${t("debug.049")} ${(moon.illumination * 100).toFixed(0)}% ·
          ${untilFull === 0 ? t("debug.050") : `${t("debug.051")} ${untilFull} ${t("debug.052")}`}
        </div>
        <div class="debug__note">${t("debug.053")} ${LUNAR_CYCLE_DAYS} ${t("debug.054")} ${scene.days}</div>
      </section>

      <section class="debug__group" data-sec="world">
        <span class="debug__label">${t("debug.055")}</span>
        <div class="debug__row" data-seg="waves">
          ${WAVES.map((w) => `<button type="button" data-wave="${w}">${WAVE_NAMES[w]}</button>`).join("")}
        </div>
        <div class="debug__row" data-seg="cover">
          ${COVERS.map((c) => `<button type="button" data-cover="${c}">${COVER_NAMES[c]}</button>`).join("")}
        </div>
        <div class="debug__row" data-seg="color">
          ${COLORS.map((c) => `<button type="button" data-color="${c}">${COLOR_NAMES[c]}</button>`).join("")}
        </div>
        <div class="debug__row" data-seg="spectrum">
          ${SPECTRUMS.map((n) => `<button type="button" data-spectrum="${n}">${n}</button>`).join("")}
        </div>
      </section>

      <section class="debug__group" data-sec="build">
        <span class="debug__label">${t("debug.056")}</span>
        <div class="debug__row">
          <button type="button" class="debug__danger" data-act="wipe-buildings">${t("debug.057")}</button>
        </div>
        <div class="debug__row">
          <button type="button" class="debug__danger" data-act="wipe-decor">${t("debug.058")}</button>
        </div>
        <div class="debug__note">
          ${t("debug.059")}
        </div>
      </section>

      <section class="debug__group" data-sec="world">
        <span class="debug__label">${t("debug.060")}</span>
        <label class="debug__slider">${t("debug.061")}
          <input type="range" id="dbgSun" min="4" max="40" step="0.5" value="26">
        </label>
        <label class="debug__slider">${t("debug.062")}
          <input type="range" id="dbgDisk" min="0.015" max="0.09" step="0.001" value="0.07">
        </label>
        <label class="debug__check">
          <input type="checkbox" id="dbgCamera"> ${t("debug.063")}
        </label>
      </section>

      <section class="debug__group" data-sec="tests">
        <span class="debug__label">${t("debug.064")}</span>
        <div class="debug__row">
          ${(["wood", "cloth", "metal", "provisions", "gold", "dubloons"] as const)
            .map((k) => `<button type="button" data-grant="${k}" data-amount="1000">+1000 ${RES_SHORT[k]}</button>`)
            .join("")}
        </div>
        <div class="debug__row">
          <button type="button" data-grant-all="1000">${t("debug.065")}</button>
          <button type="button" data-grant-all="10000">${t("debug.066")}</button>
        </div>
        <div class="debug__grant">
          <input type="number" id="dbgGrantAmount" class="debug__input" value="1000" min="1" max="10000000" step="100">
          <button type="button" data-grant="gold" data-amount="custom">${t("debug.067")}</button>
        </div>
        <div class="debug__note">${t("debug.068")}</div>
      </section>

    `;

    // Показываем только секции текущей вкладки.
    panel.querySelectorAll<HTMLElement>("[data-sec]").forEach((sec) => {
      sec.hidden = sec.dataset.sec !== tab;
    });

    bind();
    syncSegments();
  };

  /** Подсветить активные кнопки там, где состояние живёт в сцене. */
  const syncSegments = () => {
    const mark = (group: string, attr: string, value: string) => {
      panel.querySelectorAll<HTMLButtonElement>(`[data-seg="${group}"] button`).forEach((b) => {
        b.classList.toggle("is-on", b.dataset[attr] === value);
      });
    };
    mark("waves", "wave", current.wave);
    mark("cover", "cover", current.cover);
    mark("color", "color", current.color);
    mark("spectrum", "spectrum", String(current.spectrum));
    mark("speed", "speed", String(scene.clockSpeed));
  };

  // Значения, которые живут в панели, а не в сцене: их не прочитать обратно.
  const current = {
    wave: "calm" as WavePresetName,
    cover: "dense" as CoverMode,
    color: "deepBlue" as ColorPresetName,
    spectrum: 40 as SpectrumSize,
                              };

  const repaint = () => {
    const clock = panel.querySelector<HTMLElement>("#dbgClock");
    if (!clock) return;
    const sun = sunAt(scene.hours);
    clock.textContent = timeLabel(scene.hours);
    const meta = panel.querySelector<HTMLElement>("#dbgMeta");
    if (meta) {
      meta.textContent = `${t("debug.032")} ${scene.days} ${t("debug.033")} ${sun.elevation.toFixed(2)} ${t("debug.034")} ${sun.nightMix.toFixed(2)}`;
    }
    const range = panel.querySelector<HTMLInputElement>("#dbgHours");
    // Ползунок не трогаем, пока его держит мышь, иначе он вырывается из руки.
    if (range && document.activeElement !== range) range.value = scene.hours.toFixed(2);
  };

  const bind = () => {
    panel.querySelector('[data-act="hide"]')?.addEventListener("click", () => hide());

    // Вкладки: показываем только секции активной.
    panel.querySelectorAll<HTMLButtonElement>("[data-dtab]").forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.dtab as typeof tab;
        paint();
      };
    });

    // Выдача ресурсов: прибавка к текущему, без перезагрузки страницы.
    panel.querySelectorAll<HTMLButtonElement>("[data-grant]").forEach((b) => {
      b.onclick = async () => {
        if (!actions.grant) return;
        const kind = b.dataset.grant!;
        const amount = b.dataset.amount === "custom"
          ? Math.max(1, Math.floor(Number(panel.querySelector<HTMLInputElement>("#dbgGrantAmount")?.value ?? "1000")))
          : Number(b.dataset.amount ?? "1000");
        await actions.grant({ [kind]: amount });
      };
    });
    panel.querySelectorAll<HTMLButtonElement>("[data-grant-all]").forEach((b) => {
      b.onclick = async () => {
        if (!actions.grant) return;
        const n = Number(b.dataset.grantAll ?? "1000");
        await actions.grant({ wood: n, cloth: n, metal: n, provisions: n, gold: n });
      };
    });

    // Разрушительные действия: сначала подтверждение, потом запрос.
    panel.querySelector('[data-act="wipe-buildings"]')?.addEventListener("click", async () => {
      if (!actions.wipeBuildings) return;
      if (!window.confirm(t("debug.069"))) return;
      const n = await actions.wipeBuildings();
      paint();
      alert(`${t("debug.070")} ${n}`);
    });

    panel.querySelector('[data-act="wipe-decor"]')?.addEventListener("click", async () => {
      if (!actions.wipeDecor) return;
      if (!window.confirm(t("debug.071"))) return;
      const n = await actions.wipeDecor();
      paint();
      alert(`${t("debug.072")} ${n}`);
    });

    panel.querySelector<HTMLInputElement>("#dbgHours")?.addEventListener("input", (e) => {
      scene.requestHours(Number((e.target as HTMLInputElement).value));
      repaint();
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-hours]").forEach((b) => {
      b.onclick = () => {
        scene.requestHours(Number(b.dataset.hours));
        repaint();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-jump]").forEach((b) => {
      b.onclick = () => {
        scene.jumpHours(Number(b.dataset.jump));
        repaint();
        refreshMoon();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-speed]").forEach((b) => {
      b.onclick = () => {
        const v = Number(b.dataset.speed);
        scene.setClockSpeed(v);
        scene.setClockRunning(v > 0);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-day]").forEach((b) => {
      b.onclick = () => {
        scene.setDays(scene.days + Number(b.dataset.day));
        repaint();
        refreshMoon();
      };
    });

    panel.querySelector<HTMLButtonElement>('[data-act="fullmoon"]')?.addEventListener("click", () => {
      const until = lunarDaysUntil(scene.worldHours);
      // Если сегодня полнолуние, перескакиваем на следующий цикл — иначе кнопка «залипает».
      scene.setDays(scene.days + (until === 0 ? LUNAR_CYCLE_DAYS : until));
      repaint();
      refreshMoon();
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-wave]").forEach((b) => {
      b.onclick = () => {
        current.wave = b.dataset.wave as WavePresetName;
        scene.setWavePreset(current.wave);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-cover]").forEach((b) => {
      b.onclick = () => {
        current.cover = b.dataset.cover as CoverMode;
        scene.setSky({ cover: current.cover });
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) => {
      b.onclick = () => {
        current.color = b.dataset.color as ColorPresetName;
        scene.setColorPreset(current.color);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-spectrum]").forEach((b) => {
      b.onclick = () => {
        current.spectrum = Number(b.dataset.spectrum) as SpectrumSize;
        scene.setSpectrumSize(current.spectrum);
        syncSegments();
      };
    });

    panel.querySelector<HTMLInputElement>("#dbgSun")?.addEventListener("input", (e) => {
      scene.setSky({ sunIntensity: Number((e.target as HTMLInputElement).value) });
    });

    panel.querySelector<HTMLInputElement>("#dbgDisk")?.addEventListener("input", (e) => {
      scene.setSky({ sunDisk: Number((e.target as HTMLInputElement).value) });
    });
  };

  const refreshMoon = () => {
    const el = panel.querySelector<HTMLElement>("#dbgMoon");
    if (!el) return;
    const moon = moonAt(scene.worldHours);
    const until = lunarDaysUntil(scene.worldHours);
    el.textContent = `${moonPhaseName(moon)} ${t("debug.049")} ${(moon.illumination * 100).toFixed(0)}% · ${
      until === 0 ? t("debug.050") : `${t("debug.051")} ${until} ${t("debug.052")}`
    }`;
  };

  const hide = () => {
    panel.hidden = true;
    localStorage.setItem(STORAGE_KEY, "0");
  };

  const show = () => {
    panel.hidden = false;
    localStorage.setItem(STORAGE_KEY, "1");
    paint();
    repaint();
  };

  const toggle = () => {
    if (panel.hidden) show();
    else hide();
  };

  // Часы идут — панель должна обновляться сама.
  const timer = setInterval(() => {
    if (panel.hidden) return;
    repaint();
  }, 400);

  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === "\\" || e.key === "|") {
      e.preventDefault();
      toggle();
    }
  };
  window.addEventListener("keydown", onKey);

  return {
    show,
    hide,
    toggle,
    destroy() {
      clearInterval(timer);
      window.removeEventListener("keydown", onKey);
      panel.remove();
    },
    get visible() {
      return !panel.hidden;
    },
  };
}

/** Панель включена: параметр в адресе или прошлый выбор. */
export function debugPanelWanted(): boolean {
  const params = new URLSearchParams(location.search);
  if (params.get("debug") === "1") return true;
  if (params.get("debug") === "0") return false;
  return localStorage.getItem(STORAGE_KEY) === "1";
}
