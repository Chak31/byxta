/**
 * Кадр экрана входа: то, что подобрано на глаз.
 *
 * Значения зафиксированы в коде. Панели настройки больше нет — если понадобится
 * подобрать заново, проще временно поменять числа здесь.
 */

import type { CoverMode, ColorPresetName } from "../core/waterSurface";
import type { SpectrumSize, WavePresetName } from "@buhta/shared/ocean";
import type { PreviewScene } from "../scene/previewScene";

export interface SceneLook {
  hours: number;
  cover: CoverMode;
  cloudShadow: boolean;
  waves: WavePresetName;
  spectrum: SpectrumSize;
  color: ColorPresetName;
  sunDisk: number;
  sunIntensity: number;
  camera: { alpha: number; beta: number; radius: number; targetY: number };
  drift: boolean;
}

/** Закат, плотные облака, штиль, глубокий синий. Кадр подписан на 17:42. */
export const LOGIN_LOOK: SceneLook = {
  hours: 17.7,
  cover: "dense",
  cloudShadow: true,
  waves: "calm",
  spectrum: 40,
  color: "deepBlue",
  sunDisk: 0.07,
  sunIntensity: 26,
  camera: { alpha: -5.1681, beta: 1.3834, radius: 64, targetY: 0.15 },
  drift: true,
};

/**
 * Применить кадр к сцене.
 *
 * Важно: setWavePreset и setSpectrumSize пересобирают материал воды, поэтому
 * вызывать это можно только один раз — при создании сцены. Повторный вызов
 * на каждом переходе между формами давал мерцание.
 */
export function applyLook(scene: PreviewScene, look: SceneLook = LOGIN_LOOK): void {
  scene.setWavePreset(look.waves);
  scene.setSpectrumSize(look.spectrum);
  scene.setColorPreset(look.color);
  scene.setSky({
    hours: look.hours,
    cover: look.cover,
    cloudShadow: look.cloudShadow,
    sunDisk: look.sunDisk,
    sunIntensity: look.sunIntensity,
  });
  scene.setHeroCamera(look.camera);
  scene.setDriftEnabled(look.drift);
}
