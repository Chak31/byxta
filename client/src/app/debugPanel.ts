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
import { RADIUS_CHOICES, type CoverMode, type ColorPresetName } from "../core/waterSurface";
import type { SpectrumSize, WavePresetName } from "@buhta/shared/ocean";

const STORAGE_KEY = "buhta.debugPanel";

export interface DebugPanel {
  show(): void;
  hide(): void;
  toggle(): void;
  destroy(): void;
  readonly visible: boolean;
}

/** Быстрые точки суток: имя, часы. */
const TIME_MARKS: Array<[string, number]> = [
  ["ночь", 0],
  ["рассвет", 5.5],
  ["восход", 6],
  ["утро", 8],
  ["полдень", 12],
  ["вечер", 16],
  ["закат", 18],
  ["сумерки", 19],
  ["полночь", 23],
];

const WAVES: WavePresetName[] = ["calm", "choppy", "storm"];
const SPECTRUMS: SpectrumSize[] = [10, 18, 25, 33, 40];
const COVERS: CoverMode[] = ["clear", "few", "dense"];
const COLORS: ColorPresetName[] = ["reference", "deepBlue", "turquoise", "tropical"];

const WAVE_NAMES: Record<WavePresetName, string> = {
  calm: "штиль",
  choppy: "волна",
  storm: "шторм",
};

const COVER_NAMES: Record<CoverMode, string> = {
  clear: "ясно",
  few: "редкие",
  dense: "плотные",
};

/** Подписи: какая доля радиуса остаётся чистой водой. */
const FOG_SPAN_TEXT: Record<number, string> = {
  0: "чистая вода до 50% радиуса",
  1: "чистая вода до 65%",
  2: "чистая вода до 75%",
  3: "чистая вода до 85%, туман почти не виден",
  4: "чистая вода до 35% — для сравнения",
};

const SKY_RADIUS_MODES: Array<[number, string]> = [
  [500, "500"],
  [5000, "5000"],
  [20000, "20000"],
];

const REFLECT_MODES: Array<[number, string]> = [
  [1, "как было"],
  [0.5, "слабее"],
  [0.25, "ещё слабее"],
  [0, "без отражения"],
];

const FOG_MODE_NAMES: Array<[number, string]> = [
  [0, "как было"],
  [1, "дальше"],
  [2, "ещё дальше"],
  [3, "без тумана"],
  [4, "ближе"],
];

const SUN_FADE_NAMES: Array<[number, string]> = [
  [0, "как было"],
  [1, "мягко внизу"],
  [2, "срез по воде"],
  [3, "срез + мягко"],
  [4, "без гашения"],
];

const RADIUS_NAMES: Record<number, string> = {
  2500: "2.5к",
  8000: "8к",
  12000: "12к",
  20000: "20к",
};

const COLOR_NAMES: Record<ColorPresetName, string> = {
  reference: "обычный",
  deepBlue: "глубокий синий",
  turquoise: "бирюза",
  tropical: "тропики",
};

/** Короткая подпись: часы и часть суток. */
function timeLabel(hours: number): string {
  return `${formatGameTime(hours)} · ${phaseNameOf(hours)}`;
}

export function mountDebugPanel(scene: PreviewScene): DebugPanel {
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
        <span class="debug__title">Отладка</span>
        <button type="button" class="debug__hide" data-act="hide" title="Свернуть (&#92;)">×</button>
      </header>

      <section class="debug__group">
        <span class="debug__label">Купол неба</span>
        <div class="debug__row" data-seg="skyradius">
          ${SKY_RADIUS_MODES.map(([v, name]) => `<button type="button" data-skyradius="${v}">${name}</button>`).join("")}
        </div>
        <div class="debug__note">
          небо — сфера вокруг камеры: всё, что дальше неё, закрыто небом.
          500 — вода обрывается на 500, 20000 — доходит до горизонта
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Отражение на воде</span>
        <div class="debug__row" data-seg="reflect">
          ${REFLECT_MODES.map(([v, name]) => `<button type="button" data-reflect="${v}">${name}</button>`).join("")}
        </div>
        <div class="debug__note">
          дальняя вода видна вдоль поверхности и отражает небо почти целиком —
          собственный цвет пропадает. Ослабление отражения возвращает цвет
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Дальность воды</span>
        <div class="debug__row" data-seg="fogmode">
          ${FOG_MODE_NAMES.map(([v, name]) => `<button type="button" data-fogmode="${v}">${name}</button>`).join("")}
        </div>
        <div class="debug__note" id="dbgFog">${FOG_SPAN_TEXT[current.fogMode] ?? ""}</div>
      </section>

      <section class="debug__group">
        <div class="debug__clock" id="dbgClock">${timeLabel(scene.hours)}</div>
        <div class="debug__meta" id="dbgMeta">
          день ${scene.days} · высота ${sun.elevation.toFixed(2)} · ночь ${sun.nightMix.toFixed(2)}
        </div>
        <input type="range" class="debug__range" id="dbgHours" min="0" max="24" step="0.05" value="${scene.hours.toFixed(2)}">
        <div class="debug__marks">
          ${TIME_MARKS.map(
            ([label, h]) => `<button type="button" data-hours="${h}" title="${label}">${label}</button>`,
          ).join("")}
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Перемотка</span>
        <div class="debug__row">
          <button type="button" data-jump="-1">−1 ч</button>
          <button type="button" data-jump="1">+1 ч</button>
          <button type="button" data-jump="6">+6 ч</button>
          <button type="button" data-jump="24">+сутки</button>
        </div>
        <div class="debug__note" id="dbgNext">
          до заката ${toSunset.toFixed(0)} мин · до восхода ${toSunrise.toFixed(0)} мин
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Ход времени</span>
        <div class="debug__row" data-seg="speed">
          ${[0, 1, 10, 60, 300]
            .map(
              (v) =>
                `<button type="button" data-speed="${v}" class="${scene.clockSpeed === v && scene.clockRunning ? "is-on" : ""}">${v === 0 ? "стоп" : `×${v}`}</button>`,
            )
            .join("")}
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Дни и луна</span>
        <div class="debug__row">
          <button type="button" data-day="-1">−день</button>
          <button type="button" data-day="1">+день</button>
          <button type="button" data-day="7">+7</button>
        </div>
        <div class="debug__row">
          <button type="button" data-act="fullmoon">К полнолунию</button>
        </div>
        <div class="debug__note" id="dbgMoon">
          ${moonPhaseName(moon)} · освещено ${(moon.illumination * 100).toFixed(0)}% ·
          ${untilFull === 0 ? "сегодня полнолуние" : `до полнолуния ${untilFull} дн.`}
        </div>
        <div class="debug__note">цикл ${LUNAR_CYCLE_DAYS} дн. · день ${scene.days}</div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Погода и вода</span>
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

      <section class="debug__group">
        <span class="debug__label">Горизонт воды</span>
        <div class="debug__row" data-seg="radius">
          ${RADIUS_CHOICES.map((r) => `<button type="button" data-radius="${r}">${RADIUS_NAMES[r]}</button>`).join("")}
        </div>
        <div class="debug__row" data-seg="tint">
          <button type="button" data-tint="off">цвет пресета</button>
          <button type="button" data-tint="on">цвет неба</button>
        </div>
        <div class="debug__row" data-seg="frame">
          <button type="button" data-frame="normal">кадр обычный</button>
          <button type="button" data-frame="low">кадр низкий</button>
        </div>
        <div class="debug__note">
          радиус 2.5к/8к/12к/20к · «цвет неба» убирает стык на закате ·
          «кадр низкий» прячет горизонт
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Гашение солнца</span>
        <div class="debug__row" data-seg="sunfade">
          ${SUN_FADE_NAMES.map(([v, name]) => `<button type="button" data-sunfade="${v}">${name}</button>`).join("")}
        </div>
        <div class="debug__note">
          «как было» — гаснет высоко, полосой через диск · «мягко внизу» — диск целый, тускнеет у воды ·
          «срез по воде» — диск срезает горизонт · «срез + мягко» — то же с потускнением
        </div>
      </section>

      <section class="debug__group">
        <span class="debug__label">Свет</span>
        <label class="debug__slider">Яркость солнца
          <input type="range" id="dbgSun" min="4" max="40" step="0.5" value="26">
        </label>
        <label class="debug__slider">Размер диска
          <input type="range" id="dbgDisk" min="0.015" max="0.09" step="0.001" value="0.07">
        </label>
        <label class="debug__check">
          <input type="checkbox" id="dbgCamera"> Вращение камеры
        </label>
      </section>
    `;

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
    mark("radius", "radius", String(current.radius));
    mark("sunfade", "sunfade", String(current.sunFade));
    mark("fogmode", "fogmode", String(current.fogMode));
    mark("reflect", "reflect", String(current.reflect));
    mark("skyradius", "skyradius", String(current.skyRadius));
    mark("tint", "tint", current.tint);
    mark("frame", "frame", current.frame);
  };

  // Значения, которые живут в панели, а не в сцене: их не прочитать обратно.
  const current = {
    wave: "calm" as WavePresetName,
    cover: "dense" as CoverMode,
    color: "deepBlue" as ColorPresetName,
    spectrum: 40 as SpectrumSize,
    radius: 12000,
    tint: "off" as "on" | "off",
    frame: "normal" as "normal" | "low",
    sunFade: 0,
    fogMode: 0,
    reflect: 1,
    skyRadius: 500,
  };

  const repaint = () => {
    const clock = panel.querySelector<HTMLElement>("#dbgClock");
    if (!clock) return;
    const sun = sunAt(scene.hours);
    clock.textContent = timeLabel(scene.hours);
    const meta = panel.querySelector<HTMLElement>("#dbgMeta");
    if (meta) {
      meta.textContent = `день ${scene.days} · высота ${sun.elevation.toFixed(2)} · ночь ${sun.nightMix.toFixed(2)}`;
    }
    const range = panel.querySelector<HTMLInputElement>("#dbgHours");
    // Ползунок не трогаем, пока его держит мышь, иначе он вырывается из руки.
    if (range && document.activeElement !== range) range.value = scene.hours.toFixed(2);
  };

  const bind = () => {
    panel.querySelector('[data-act="hide"]')?.addEventListener("click", () => hide());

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

    panel.querySelectorAll<HTMLButtonElement>("[data-skyradius]").forEach((b) => {
      b.onclick = () => {
        current.skyRadius = Number(b.dataset.skyradius);
        scene.setSkyRadius(current.skyRadius);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-reflect]").forEach((b) => {
      b.onclick = () => {
        current.reflect = Number(b.dataset.reflect);
        scene.setFresnelScale(current.reflect);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-fogmode]").forEach((b) => {
      b.onclick = () => {
        current.fogMode = Number(b.dataset.fogmode);
        scene.setFogMode(current.fogMode);
        syncSegments();
        const note = panel.querySelector<HTMLElement>("#dbgFog");
        if (note) note.textContent = FOG_SPAN_TEXT[current.fogMode] ?? "";
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-sunfade]").forEach((b) => {
      b.onclick = () => {
        current.sunFade = Number(b.dataset.sunfade);
        scene.setSunFadeMode(current.sunFade);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-radius]").forEach((b) => {
      b.onclick = () => {
        current.radius = Number(b.dataset.radius);
        scene.setWaterRadius(current.radius);
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-tint]").forEach((b) => {
      b.onclick = () => {
        current.tint = b.dataset.tint === "on" ? "on" : "off";
        scene.setWaterSkyTint(current.tint === "on");
        syncSegments();
      };
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-frame]").forEach((b) => {
      b.onclick = () => {
        current.frame = b.dataset.frame === "low" ? "low" : "normal";
        scene.setFrameMode(current.frame);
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
    el.textContent = `${moonPhaseName(moon)} · освещено ${(moon.illumination * 100).toFixed(0)}% · ${
      until === 0 ? "сегодня полнолуние" : `до полнолуния ${until} дн.`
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
