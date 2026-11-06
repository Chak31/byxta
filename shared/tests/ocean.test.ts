import { check } from "./check";
import { SPECTRUM_SIZES, makeWaves, sampleOcean, type OceanParams, type WavePresetName } from "../src/ocean";


function forwardDisplacement(p: OceanParams, qx: number, qz: number, t: number) {
  let dx = 0, dy = 0, dz = 0;
  for (const w of p.waves) {
    const k = (2 * Math.PI) / w.wavelength;
    const ph = k * (w.dirX * qx + w.dirZ * qz) - Math.sqrt(p.gravity * k) * w.speed * t;
    dx += w.steepness * w.amplitude * w.dirX * Math.cos(ph);
    dz += w.steepness * w.amplitude * w.dirZ * Math.cos(ph);
    dy += w.amplitude * Math.sin(ph);
  }
  return { dx, dy, dz };
}

const intensities: WavePresetName[] = ["calm", "choppy", "storm"];
const energyByIntensity = new Map<string, number>();

for (const intensity of intensities) {
  for (const count of SPECTRUM_SIZES) {
    const p = makeWaves(intensity, count);
    const name = `${intensity}-${count}`;
    check(`${name}: wave count`, p.waves.length === count);

    let finite = true, normalsOk = true, maxErr = 0;
    for (let i = 0; i < 200; i++) {
      const x = i * 0.61 - 60;
      const z = i * 0.37 - 30;
      const s = sampleOcean(p, x, z, 1.3);
      if (!Number.isFinite(s.height) || !Number.isFinite(s.nx)) finite = false;
      if (Math.abs(Math.hypot(s.nx, s.ny, s.nz) - 1) > 1e-9) normalsOk = false;
      const d = forwardDisplacement(p, x, z, 0.4);
      const surf = sampleOcean(p, x + d.dx, z + d.dz, 0.4);
      maxErr = Math.max(maxErr, Math.abs(surf.height - d.dy));
    }
    check(`${name}: values finite`, finite);
    check(`${name}: normals unit length`, normalsOk);
    check(`${name}: forward and inverse height agree`, maxErr < 1e-3, `max err=${maxErr.toExponential(2)}`);

    const energy = p.waves.reduce((s, w) => s + w.steepness * w.amplitude * ((2 * Math.PI) / w.wavelength), 0);
    check(`${name}: no self-intersection (sum Q*k*A < 1)`, energy < 1, `sum=${energy.toFixed(3)}`);

    const key = intensity;
    const prev = energyByIntensity.get(key);
    if (prev === undefined) energyByIntensity.set(key, energy);
    else check(`${name}: steepness budget equal across counts`, Math.abs(prev - energy) < 1e-9, `${prev.toFixed(4)} vs ${energy.toFixed(4)}`);
  }
}

const p = makeWaves("choppy", 10);
const e = 1e-4;
let maxNormErr = 0;
for (let i = 0; i < 200; i++) {
  const x = i * 0.53 - 50;
  const z = i * 0.21 - 20;
  const s = sampleOcean(p, x, z, 0.9);
  const dhdx = (sampleOcean(p, x + e, z, 0.9).height - sampleOcean(p, x - e, z, 0.9).height) / (2 * e);
  const dhdz = (sampleOcean(p, x, z + e, 0.9).height - sampleOcean(p, x, z - e, 0.9).height) / (2 * e);
  const len = Math.hypot(dhdx, 1, dhdz);
  maxNormErr = Math.max(maxNormErr, Math.abs(s.nx + dhdx / len), Math.abs(s.nz + dhdz / len));
}
check("normal matches numeric gradient of height", maxNormErr < 1e-3, `max err=${maxNormErr.toExponential(2)}`);

