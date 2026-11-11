import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { islandRadius, type IslandSpec } from "@buhta/shared/island";

/**
 * Профиль высоты по удалению от линии воды.
 * f = 1 — кромка воды, f меньше — внутрь острова.
 * Никаких обрывов: под водой пологий шельф, на берегу песчаный склон,
 * выше — такой же пологий травяной подъём до ровного плато.
 */
const PROFILE: Array<[number, number]> = [
  [1.75, -3.40],
  [1.55, -2.70],
  [1.36, -1.85],
  [1.22, -1.15],
  [1.12, -0.62],
  [1.06, -0.28],
  [1.025, -0.09],
  [1.0, -0.012],
  [0.985, 0.028],
  [0.955, 0.09],
  [0.93, 0.16],
  [0.895, 0.27],
  [0.855, 0.39],
  [0.82, 0.46],
  [0.8, 0.5],
  [0.0, 0.5],
];

/** Высота профиля при заданном f */
export function profileHeight(f: number, plateau: number): number {
  const scale = plateau / 0.5;
  if (f >= PROFILE[0][0]) return PROFILE[0][1] * scale;
  for (let i = 0; i < PROFILE.length - 1; i++) {
    const [f0, h0] = PROFILE[i];
    const [f1, h1] = PROFILE[i + 1];
    if (f <= f0 && f >= f1) {
      const t = (f0 - f) / (f0 - f1 || 1);
      const s = t * t * (3 - 2 * t);
      return (h0 + (h1 - h0) * s) * scale;
    }
  }
  return plateau;
}

/** Цвет по высоте: непрерывный переход, без полос */
const RAMPS: Array<[number, Color3]> = [
  [-3.4, new Color3(0.20, 0.35, 0.41)],
  [-1.85, new Color3(0.30, 0.46, 0.48)],
  [-0.9, new Color3(0.46, 0.60, 0.55)],
  [-0.3, new Color3(0.65, 0.71, 0.61)],
  [-0.06, new Color3(0.79, 0.77, 0.65)],
  [0.02, new Color3(0.84, 0.77, 0.59)],
  [0.11, new Color3(0.92, 0.85, 0.65)],
  [0.2, new Color3(0.95, 0.89, 0.69)],
  [0.3, new Color3(0.72, 0.75, 0.48)],
  [0.4, new Color3(0.51, 0.63, 0.35)],
  [0.5, new Color3(0.44, 0.57, 0.31)],
];

function colorFor(h: number, plateau: number): Color3 {
  const scale = plateau / 0.5;
  const hh = h / scale;
  if (hh <= RAMPS[0][0]) return RAMPS[0][1].clone();
  for (let i = 0; i < RAMPS.length - 1; i++) {
    const [h0, c0] = RAMPS[i];
    const [h1, c1] = RAMPS[i + 1];
    if (hh <= h1) {
      const t = (hh - h0) / (h1 - h0 || 1);
      const s = Math.min(1, Math.max(0, t));
      return Color3.Lerp(c0, c1, s * s * (3 - 2 * s));
    }
  }
  return RAMPS[RAMPS.length - 1][1].clone();
}

/** Список долей радиуса, по которым строятся кольца. Гуще там, где меняется форма */
function ringFractions(): number[] {
  const fs: number[] = [];
  const span = (from: number, to: number, n: number) => {
    for (let i = 0; i < n; i++) fs.push(from + (to - from) * (i / n));
  };
  span(1.75, 1.22, 7);
  span(1.22, 1.06, 6);
  span(1.06, 1.0, 4);
  span(1.0, 0.93, 9);
  span(0.93, 0.8, 13);
  span(0.8, 0.06, 10);
  return fs;
}

export interface TerrainOptions {
  size: number;
  plateau: number;
  segments?: number;
  island: IslandSpec;
}

export function buildTerrain(scene: Scene, opts: TerrainOptions): Mesh {
  const { size, plateau, island } = opts;
  const segments = opts.segments ?? 1080;
  const half = size / 2;

  const fs = ringFractions();
  const ringCount = fs.length;
  const vertexCount = ringCount * segments + 1;

  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 4);

  for (let r = 0; r < ringCount; r++) {
    const f = fs[r];
    const h = profileHeight(f, plateau);
    const c = colorFor(h, plateau);
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const rad = f * islandRadius(island, theta);
      const vi = r * segments + s;
      positions[vi * 3] = Math.cos(theta) * rad * half;
      positions[vi * 3 + 1] = h;
      positions[vi * 3 + 2] = Math.sin(theta) * rad * half;
      colors[vi * 4] = c.r;
      colors[vi * 4 + 1] = c.g;
      colors[vi * 4 + 2] = c.b;
      colors[vi * 4 + 3] = 1;
    }
  }

  const center = ringCount * segments;
  const topColor = colorFor(plateau, plateau);
  positions[center * 3] = 0;
  positions[center * 3 + 1] = plateau;
  positions[center * 3 + 2] = 0;
  colors[center * 4] = topColor.r;
  colors[center * 4 + 1] = topColor.g;
  colors[center * 4 + 2] = topColor.b;
  colors[center * 4 + 3] = 1;

  const indices = new Uint32Array((ringCount - 1) * segments * 6 + segments * 3);
  let k = 0;
  for (let r = 0; r < ringCount - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const s2 = (s + 1) % segments;
      const a = r * segments + s;
      const b = r * segments + s2;
      const c = (r + 1) * segments + s;
      const d = (r + 1) * segments + s2;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const last = (ringCount - 1) * segments;
  for (let s = 0; s < segments; s++) {
    const s2 = (s + 1) % segments;
    indices[k++] = last + s;
    indices[k++] = center;
    indices[k++] = last + s2;
  }

  const normals = new Float32Array(vertexCount * 3);
  VertexData.ComputeNormals(positions, indices, normals);

  let sum = 0;
  for (let i = 1; i < normals.length; i += 3) sum += normals[i];
  if (sum < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
    VertexData.ComputeNormals(positions, indices, normals);
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (!Number.isFinite(len) || len < 1e-6) {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }

  const mesh = new Mesh(`terrain_${size}_${plateau.toFixed(2)}`, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.colors = colors;
  vd.applyToMesh(mesh);
  return mesh;
}

/** Высота поверхности в клетке — для постановки зданий */
export function cellHeight(size: number, plateau: number): number {
  void size;
  return plateau;
}

/**
 * Высота земли (дна или берега) под центром клетки (i, j). Суша — плато, у кромки
 * профиль уходит вниз; ниже уровня воды (0) — дно моря. Водное здание ставится
 * на это дно, поэтому причал стоит на воде, а не висит над ней.
 */
export function groundHeightAt(
  i: number,
  j: number,
  size: number,
  plateau: number,
  island: IslandSpec,
): number {
  const half = size / 2;
  const cx = i + 0.5 - half;
  const cz = j + 0.5 - half;
  const theta = Math.atan2(cz, cx);
  const f = Math.hypot(cx, cz) / (islandRadius(island, theta) * half);
  return profileHeight(f, plateau);
}
