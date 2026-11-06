/** Маленький силуэт острова: рисуется по тем же формулам, что и 3D-модель. */

import { islandRadius, type IslandSpec } from "@buhta/shared/island";

export function islandSilhouette(spec: IslandSpec, size = 48): string {
  const points: string[] = [];
  const steps = 72;
  const half = size / 2 - 3;
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const r = islandRadius(spec, theta) * half * 1.75;
    const x = half + 3 + Math.cos(theta) * r;
    const y = half + 3 + Math.sin(theta) * r;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `<svg class="silhouette" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <polygon points="${points.join(" ")}" />
  </svg>`;
}
