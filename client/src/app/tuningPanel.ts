/**
 * Панель настройки кадра для экрана входа.
 *
 * Нужна, чтобы подобрать вид на глаз: время суток, облака, волны, размер солнца
 * и положение камеры. Готовый набор значений копируется одной кнопкой и
 * становится значениями по умолчанию.
 */

import type { PreviewScene } from "../scene/previewScene";
import { COLOR_PRESETS, type ColorPresetName, type CoverMode, type TimeMode } from "../core/waterSurface";
import { SPECTRUM_SIZES, type SpectrumSize, type WavePresetName } from "@buhta/shared/ocean";

const STORAGE_KEY = "buhta.tuning";

export interface Tuning {
  alpha: number;
  beta: number;
  radius: number;
  targetY: number;
  time: TimeMode;
  cover: CoverMode;
  cloudShadow: boolean;
  waves: WavePresetName;
  spectrum: SpectrumSize;
  color: ColorPresetName;
  sunDisk: number;
  sunIntensity: number;
  drift: boolean;
}

/** Значения по умолчанию: то, что стоит в коде, пока не подобрано лучше. */
export const DEFAULT_TUNING: Tuning = {
  alpha: -5.1681,
  beta: 1.3834,
  radius: 64,
  targetY: 0.15,
  time: "sunset",
  cover: "dense",
  cloudShadow: true,
  waves: "calm",
  spectrum: 40,
  color: "deepBlue",
  sunDisk: 0.07,
  sunIntensity: 26,
  drift: true,
};

const TIME_LABELS: Array<[TimeMode, string]> = [
  ["morning", "Утро"],
  ["noon", "Полдень"],
  ["sunset", "Закат"],
  ["night", "Ночь"],
];

const COVER_LABELS: Array<[CoverMode, string]> = [
  ["clear", "Ясно"],
  ["few", "Редкие"],
  ["dense", "Плотные"],
];

const WAVE_LABELS: Array<[WavePresetName, string]> = [
  ["calm", "Штиль"],
  ["choppy", "Волнение"],
  ["storm", "Шторм"],
];

export function loadTuning(): Tuning {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TUNING };
    return { ...DEFAULT_TUNING, ...(JSON.parse(raw) as Partial<Tuning>) };
  } catch {
    return { ...DEFAULT_TUNING };
  }
}

export function saveTuning(t: Tuning): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
}

/** Привести кадр сцены к сохранённым значениям. */
export function applyTuning(scene: PreviewScene, t: Tuning): void {
  scene.setSky({
    time: t.time,
    cover: t.cover,
    cloudShadow: t.cloudShadow,
    sunDisk: t.sunDisk,
    sunIntensity: t.sunIntensity,
  });
  scene.setWavePreset(t.waves);
  scene.setSpectrumSize(t.spectrum);
  scene.setColorPreset(t.color);
  scene.setHeroCamera({ alpha: t.alpha, beta: t.beta, radius: t.radius, targetY: t.targetY });
  scene.setDriftEnabled(t.drift);
}

export interface TuningPanel {
  show(): void;
  hide(): void;
}

export function mountTuning(getScene: () => PreviewScene): TuningPanel {
  const state: Tuning = loadTuning();

  const root = document.createElement("aside");
  root.className = "tune";
  root.hidden = true;
  root.innerHTML = `
    <header class="tune__head">
      <span class="tune__title">Настройка кадра</span>
      <button type="button" class="tune__collapse" id="tuneCollapse" title="Свернуть">–</button>
    </header>
    <div class="tune__body" id="tuneBody">
      <div class="tune__group">
        <span class="tune__label">Время суток</span>
        <div class="tune__seg" data-seg="time">
          ${TIME_LABELS.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join("")}
        </div>
      </div>

      <div class="tune__group">
        <span class="tune__label">Облака</span>
        <div class="tune__seg" data-seg="cover">
          ${COVER_LABELS.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join("")}
        </div>
        <label class="tune__check"><input type="checkbox" data-chk="cloudShadow"> Тени облаков на воде</label>
      </div>

      <div class="tune__group">
        <span class="tune__label">Волны</span>
        <div class="tune__seg" data-seg="waves">
          ${WAVE_LABELS.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join("")}
        </div>
        <label class="tune__row">
          <span>Спектр</span>
          <select data-sel="spectrum">
            ${SPECTRUM_SIZES.map((n) => `<option value="${n}">${n}</option>`).join("")}
          </select>
        </label>
      </div>

      <div class="tune__group">
        <span class="tune__label">Цвет воды</span>
        <select class="tune__wide" data-sel="color">
          ${Object.keys(COLOR_PRESETS).map((k) => `<option value="${k}">${k}</option>`).join("")}
        </select>
      </div>

      <div class="tune__group">
        <span class="tune__label">Солнце</span>
        <label class="tune__range">
          <span>Размер <b data-out="sunDisk"></b></span>
          <input type="range" data-rng="sunDisk" min="0.008" max="0.12" step="0.001">
        </label>
        <label class="tune__range">
          <span>Яркость <b data-out="sunIntensity"></b></span>
          <input type="range" data-rng="sunIntensity" min="1" max="48" step="0.5">
        </label>
      </div>

      <div class="tune__group">
        <span class="tune__label">Камера</span>
        <p class="tune__hint">Тяните мышь по сцене, чтобы повернуть. Колесо — приблизить.</p>
        <div class="tune__read">
          <div><span>alpha</span><b data-cam="alpha"></b></div>
          <div><span>beta</span><b data-cam="beta"></b></div>
          <div><span>radius</span><b data-cam="radius"></b></div>
          <div><span>targetY</span><b data-cam="targetY"></b></div>
        </div>
        <label class="tune__check"><input type="checkbox" data-chk="drift"> Покачивание камеры</label>
      </div>

      <button type="button" class="tune__copy" id="tuneCopy">Скопировать значения</button>
      <textarea class="tune__out" id="tuneOut" readonly rows="4" hidden></textarea>
      <p class="tune__hint" id="tuneMsg"></p>
      <button type="button" class="tune__reset" id="tuneReset">Сбросить к исходным</button>
    </div>`;

  document.body.appendChild(root);
  const body = root.querySelector<HTMLElement>("#tuneBody")!;
  const out = root.querySelector<HTMLTextAreaElement>("#tuneOut")!;
  const msg = root.querySelector<HTMLElement>("#tuneMsg")!;
  const readEls = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>("[data-cam]").forEach((el) => readEls.set(el.dataset.cam!, el));

  const segs = new Map<string, HTMLButtonElement[]>();
  root.querySelectorAll<HTMLElement>("[data-seg]").forEach((group) => {
    segs.set(group.dataset.seg!, Array.from(group.querySelectorAll<HTMLButtonElement>("button")));
  });

  const rangeEls = new Map<string, HTMLInputElement>();
  root.querySelectorAll<HTMLInputElement>("[data-rng]").forEach((el) => rangeEls.set(el.dataset.rng!, el));

  const outEls = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>("[data-out]").forEach((el) => outEls.set(el.dataset.out!, el));

  const selEls = new Map<string, HTMLSelectElement>();
  root.querySelectorAll<HTMLSelectElement>("[data-sel]").forEach((el) => selEls.set(el.dataset.sel!, el));

  const chkEls = new Map<string, HTMLInputElement>();
  root.querySelectorAll<HTMLInputElement>("[data-chk]").forEach((el) => chkEls.set(el.dataset.chk!, el));

  /** Показать текущие значения в элементах панели. */
  function syncInputs(): void {
    for (const [key, buttons] of segs) {
      const value = String((state as unknown as Record<string, unknown>)[key]);
      for (const b of buttons) b.classList.toggle("is-on", b.dataset.v === value);
    }
    selEls.get("spectrum")!.value = String(state.spectrum);
    selEls.get("color")!.value = state.color;
    chkEls.get("cloudShadow")!.checked = state.cloudShadow;
    chkEls.get("drift")!.checked = state.drift;
    for (const [key, el] of rangeEls) {
      el.value = String((state as unknown as Record<string, number>)[key]);
    }
    outEls.get("sunDisk")!.textContent = state.sunDisk.toFixed(3);
    outEls.get("sunIntensity")!.textContent = state.sunIntensity.toFixed(1);
  }

  /** Камера меняется мышью, поэтому её значения читаем у сцены, а не из состояния. */
  function syncCamera(): void {
    if (root.hidden) return;
    const cam = getScene().cameraState;
    state.alpha = cam.alpha;
    state.beta = cam.beta;
    state.radius = cam.radius;
    state.targetY = cam.targetY;
    readEls.get("alpha")!.textContent = cam.alpha.toFixed(4);
    readEls.get("beta")!.textContent = cam.beta.toFixed(4);
    readEls.get("radius")!.textContent = cam.radius.toFixed(2);
    readEls.get("targetY")!.textContent = cam.targetY.toFixed(2);
    chkEls.get("drift")!.checked = getScene().isDrifting;
  }

  /** Применить изменения к сцене и запомнить. */
  function commit(): void {
    saveTuning(state);
    const scene = getScene();
    scene.setSky({
      time: state.time,
      cover: state.cover,
      cloudShadow: state.cloudShadow,
      sunDisk: state.sunDisk,
      sunIntensity: state.sunIntensity,
    });
    scene.setWavePreset(state.waves);
    scene.setSpectrumSize(state.spectrum);
    scene.setColorPreset(state.color);
    scene.setHeroCamera({ alpha: state.alpha, beta: state.beta, radius: state.radius, targetY: state.targetY });
    scene.setDriftEnabled(state.drift);
    syncInputs();
  }

  for (const [key, buttons] of segs) {
    for (const button of buttons) {
      button.onclick = () => {
        (state as unknown as Record<string, string>)[key] = button.dataset.v!;
        commit();
      };
    }
  }

  selEls.get("spectrum")!.onchange = (e) => {
    state.spectrum = Number((e.target as HTMLSelectElement).value) as SpectrumSize;
    commit();
  };
  selEls.get("color")!.onchange = (e) => {
    state.color = (e.target as HTMLSelectElement).value as ColorPresetName;
    commit();
  };
  chkEls.get("cloudShadow")!.onchange = (e) => {
    state.cloudShadow = (e.target as HTMLInputElement).checked;
    commit();
  };
  chkEls.get("drift")!.onchange = (e) => {
    state.drift = (e.target as HTMLInputElement).checked;
    commit();
  };

  for (const [key, el] of rangeEls) {
    el.oninput = () => {
      (state as unknown as Record<string, number>)[key] = Number(el.value);
      commit();
    };
  }

  root.querySelector<HTMLButtonElement>("#tuneCopy")!.onclick = async () => {
    const text = [
      `alpha: ${state.alpha.toFixed(4)}`,
      `beta: ${state.beta.toFixed(4)}`,
      `radius: ${state.radius.toFixed(2)}`,
      `targetY: ${state.targetY.toFixed(2)}`,
      `time: ${state.time}`,
      `cover: ${state.cover}`,
      `cloudShadow: ${state.cloudShadow}`,
      `waves: ${state.waves}`,
      `spectrum: ${state.spectrum}`,
      `color: ${state.color}`,
      `sunDisk: ${state.sunDisk.toFixed(3)}`,
      `sunIntensity: ${state.sunIntensity.toFixed(1)}`,
      `drift: ${state.drift}`,
    ].join("\n");

    out.hidden = false;
    out.value = text;
    out.select();
    try {
      await navigator.clipboard.writeText(text);
      msg.textContent = "Скопировано. Пришлите эти строки.";
    } catch {
      msg.textContent = "Скопируйте текст ниже вручную.";
    }
  };

  root.querySelector<HTMLButtonElement>("#tuneReset")!.onclick = () => {
    Object.assign(state, DEFAULT_TUNING);
    saveTuning(state);
    commit();
  };

  root.querySelector<HTMLButtonElement>("#tuneCollapse")!.onclick = () => {
    const collapsed = body.hidden;
    body.hidden = !collapsed;
    root.querySelector<HTMLButtonElement>("#tuneCollapse")!.textContent = collapsed ? "–" : "+";
  };

  const timer = setInterval(syncCamera, 250);

  return {
    show() {
      root.hidden = false;
      const scene = getScene();
      // Пока кадр подбирают, камера должна стоять: иначе координаты плавают.
      scene.setDriftEnabled(false);
      // Дрейф успел увести камеру — возвращаем её к сохранённому положению.
      scene.setHeroCamera({
        alpha: state.alpha,
        beta: state.beta,
        radius: state.radius,
        targetY: state.targetY,
      });
      syncInputs();
      syncCamera();
    },
    hide() {
      root.hidden = true;
      clearInterval(timer);
    },
  };
}

