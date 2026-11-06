export interface GerstnerWave {
  dirX: number;
  dirZ: number;
  wavelength: number;
  amplitude: number;
  steepness: number;
  speed: number;
}

export interface OceanParams {
  waves: GerstnerWave[];
  gravity: number;
}

const GRAVITY = 9.8;
const REFERENCE_COUNT = 10;
const WAVE_STEEPNESS = 0.6;
const LONGEST_WAVELENGTH = 14;
const SHORTEST_WAVELENGTH = 1.5;
const WIND_ANGLE = 0.5;
const AMPLITUDE_PER_LENGTH = 0.012;

const INTENSITY = { calm: 0.5, choppy: 1.0, storm: 1.6 };

export const SPECTRUM_SIZES = [10, 13, 15, 18, 20, 23, 25, 28, 30, 33, 35, 38, 40] as const;
export type SpectrumSize = (typeof SPECTRUM_SIZES)[number];
export type WavePresetName = keyof typeof INTENSITY;

function unitHash(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function spectrum(count: number, scale: number): OceanParams {
  const shrink = Math.sqrt(REFERENCE_COUNT / count);
  const waves: GerstnerWave[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const wavelength = LONGEST_WAVELENGTH * Math.pow(SHORTEST_WAVELENGTH / LONGEST_WAVELENGTH, t);
    const angle = WIND_ANGLE + (unitHash(i) - 0.5) * 1.6;
    waves.push({
      dirX: Math.cos(angle),
      dirZ: Math.sin(angle),
      wavelength,
      amplitude: scale * AMPLITUDE_PER_LENGTH * wavelength * shrink,
      steepness: WAVE_STEEPNESS * shrink,
      speed: 1,
    });
  }
  return { gravity: GRAVITY, waves };
}

export function makeWaves(intensity: WavePresetName, count: SpectrumSize): OceanParams {
  return spectrum(count, INTENSITY[intensity]);
}

export interface OceanSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
}

const SOLVER_ITERATIONS = 10;
const NORMAL_FADE_START = 8.0;
const NORMAL_FADE_END = 16.0;

interface Compiled {
  k: number;
  omega: number;
  dirX: number;
  dirZ: number;
  a: number;
  q: number;
}

function compile(p: OceanParams): Compiled[] {
  return p.waves.map((w) => {
    const k = (2 * Math.PI) / w.wavelength;
    return {
      k,
      omega: Math.sqrt(p.gravity * k) * w.speed,
      dirX: w.dirX,
      dirZ: w.dirZ,
      a: w.amplitude,
      q: w.steepness,
    };
  });
}

function displacement(ws: Compiled[], qx: number, qz: number, t: number) {
  let dx = 0;
  let dy = 0;
  let dz = 0;
  for (const w of ws) {
    const ph = w.k * (w.dirX * qx + w.dirZ * qz) - w.omega * t;
    const c = Math.cos(ph);
    dx += w.q * w.a * w.dirX * c;
    dz += w.q * w.a * w.dirZ * c;
    dy += w.a * Math.sin(ph);
  }
  return { dx, dy, dz };
}

/** Высота и нормаль поверхности над мировой точкой (x, z) — для кораблей и ядер. */
export function sampleOcean(p: OceanParams, x: number, z: number, t: number): OceanSample {
  const ws = compile(p);
  let qx = x;
  let qz = z;
  for (let i = 0; i < SOLVER_ITERATIONS; i++) {
    const d = displacement(ws, qx, qz, t);
    qx = x - d.dx;
    qz = z - d.dz;
  }

  let height = 0;
  let gx = 0;
  let gz = 0;
  let mxx = 1;
  let mxz = 0;
  let mzz = 1;
  for (const w of ws) {
    const ph = w.k * (w.dirX * qx + w.dirZ * qz) - w.omega * t;
    const s = Math.sin(ph);
    const c = Math.cos(ph);
    height += w.a * s;
    gx += w.a * w.k * w.dirX * c;
    gz += w.a * w.k * w.dirZ * c;
    const qa = w.q * w.a * w.k * s;
    mxx -= qa * w.dirX * w.dirX;
    mxz -= qa * w.dirX * w.dirZ;
    mzz -= qa * w.dirZ * w.dirZ;
  }

  const det = mxx * mzz - mxz * mxz;
  const dhdx = (gx * mzz - gz * mxz) / det;
  const dhdz = (-gx * mxz + gz * mxx) / det;

  const nx = -dhdx;
  const nz = -dhdz;
  const len = Math.hypot(nx, 1, nz);
  return { height, nx: nx / len, ny: 1 / len, nz: nz / len };
}

/**
 * GLSL: oceanSurface(q, t, dist, normal, jacobian) возвращает смещение вершины
 * для точки покоя q. Нормаль гаснет с расстоянием для борьбы с муаром,
 * смещение — нет, чтобы геометрия совпадала с CPU-версией.
 */
export function oceanGlsl(p: OceanParams): string {
  const ws = compile(p);
  const waveBlocks = ws
    .map(
      (w) => `  {
    vec2 dir = vec2(${w.dirX.toFixed(6)}, ${w.dirZ.toFixed(6)});
    float k = ${w.k.toFixed(6)};
    float ph = k * dot(dir, q) - ${w.omega.toFixed(6)} * t;
    float s = sin(ph);
    float c = cos(ph);
    float a = ${w.a.toFixed(6)};
    float qa = ${w.q.toFixed(6)} * a;
    disp.xz += qa * dir * c;
    disp.y += a * s;
    float fade = 1.0 - smoothstep(${(6.2831853 / w.k * NORMAL_FADE_START).toFixed(4)}, ${(6.2831853 / w.k * NORMAL_FADE_END).toFixed(4)}, dist);
    grad += a * fade * k * dir * c;
    float qk = qa * k * s;
    mxx -= qk * dir.x * dir.x;
    mxz -= qk * dir.x * dir.y;
    mzz -= qk * dir.y * dir.y;
  }`,
    )
    .join("\n");

  return `vec3 oceanSurface(vec2 q, float t, float dist, out vec3 normal, out float jacobian) {
  vec3 disp = vec3(0.0);
  vec2 grad = vec2(0.0);
  float mxx = 1.0; float mxz = 0.0; float mzz = 1.0;
${waveBlocks}
  jacobian = mxx * mzz - mxz * mxz;
  vec2 dh = vec2(grad.x * mzz - grad.y * mxz, -grad.x * mxz + grad.y * mxx) / jacobian;
  normal = normalize(vec3(-dh.x, 1.0, -dh.y));
  return disp;
}`;
}
