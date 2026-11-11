import { check } from "./check";
import { ISLANDS, PREVIEW_ISLANDS, buildableCells, getIsland, islandRadius, islandRadiusGlsl } from "../src/island";


function legacyClassic(theta: number): number {
  let d = theta - 2.35;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const base = 0.84 + 0.095 * Math.sin(3 * theta + 1.5) + 0.05 * Math.sin(5 * theta + 0.6) + 0.028 * Math.sin(9 * theta + 3.1);
  return base - 0.24 * Math.exp(-Math.pow(d / 0.42, 2));
}

check("7 islands total", ISLANDS.length === 7, `count=${ISLANDS.length}`);
check("4 preview islands", PREVIEW_ISLANDS.map((s) => s.id).join() === "classic,elongated,twin,rocky", PREVIEW_ISLANDS.map((s) => s.id).join());
check("unique ids", new Set(ISLANDS.map((s) => s.id)).size === ISLANDS.length);

let maxLegacyErr = 0;
for (let i = 0; i < 720; i++) {
  const t = (i / 720) * Math.PI * 2 - Math.PI;
  maxLegacyErr = Math.max(maxLegacyErr, Math.abs(islandRadius(getIsland("classic"), t) - legacyClassic(t)));
}
check("classic matches previous shape", maxLegacyErr < 1e-12, `max err=${maxLegacyErr.toExponential(2)}`);

for (const spec of ISLANDS) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 2000; i++) {
    const r = islandRadius(spec, (i / 2000) * Math.PI * 2 - Math.PI);
    lo = Math.min(lo, r);
    hi = Math.max(hi, r);
  }
  check(`${spec.id}: radius in safe range`, lo > 0.5 && hi < 1.25, `min=${lo.toFixed(3)} max=${hi.toFixed(3)}`);

  const glsl = islandRadiusGlsl(spec);
  const sinCount = (glsl.match(/sin\(/g) ?? []).length;
  const expCount = (glsl.match(/exp\(/g) ?? []).length;
  check(`${spec.id}: GLSL term counts`, sinCount === spec.waves.length && expCount === spec.bays.length, `sin=${sinCount} exp=${expCount}`);

  const n = buildableCells(40, spec).length;
  // Сетка острова увеличена на один ряд (BUILD_MARGIN): 480–540 клеток на острове.
  check(`${spec.id}: buildable cells 480-540`, n >= 480 && n <= 540, `n=${n}`);
}

