import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Matrix } from "@babylonjs/core/Maths/math.vector.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { BuildingKind } from "@buhta/shared/buildingKinds";
import "@babylonjs/core/Meshes/thinInstanceMesh.js";

/**
 * Слой мелких деталей поверх базовой модели.
 *
 * Тысячи элементов (кирпичи кладки, черепица, доски, заклёпки, окна, ставни,
 * ящики, галька) рисуются через thin instances: для каждого типа детали один
 * базовый меш, а копии задаются матрицами. Так тысячи копий стоят несколько
 * вызовов отрисовки.
 *
 * Детали кладутся на ВСЕ четыре фасада здания (а не на одну грань).
 * Координаты: центр здания в (0,0), низ в y=0.
 */

/** Предел thin instances на здание (защита слабых машин). */
export const MAX_THIN_PER_BUILDING = 12000;

// ---------- процедурные текстуры (canvas, без внешних файлов) ----------

const texCache = new WeakMap<Scene, Map<string, DynamicTexture>>();

function proceduralTexture(
  scene: Scene,
  key: string,
  size: number,
  paint: (ctx: CanvasRenderingContext2D, s: number) => void,
): DynamicTexture {
  let byKey = texCache.get(scene);
  if (!byKey) {
    byKey = new Map();
    texCache.set(scene, byKey);
  }
  let tex = byKey.get(key);
  if (!tex) {
    tex = new DynamicTexture(`tex_${key}`, { width: size, height: size }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    paint(ctx, size);
    tex.update();
    byKey.set(key, tex);
  }
  return tex;
}

function windowTexture(scene: Scene): DynamicTexture {
  return proceduralTexture(scene, "win", 128, (ctx, s) => {
    ctx.fillStyle = "#5E4630";
    ctx.fillRect(0, 0, s, s);
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, "#F5D58A");
    g.addColorStop(1, "#C98A3E");
    ctx.fillStyle = g;
    ctx.fillRect(10, 10, s - 20, s - 20);
    ctx.fillStyle = "#5E4630";
    ctx.fillRect(s / 2 - 3, 10, 6, s - 20);
    ctx.fillRect(10, s / 2 - 3, s - 20, 6);
  });
}

// ---------- thin instances ----------

interface Item {
  x: number;
  y: number;
  z: number;
  /** Поворот вокруг Y (радианы). */
  ry?: number;
}

interface Scatter {
  kind: "box" | "cyl" | "sphere";
  size: [number, number, number];
  color: string;
  tex?: DynamicTexture;
  items: Item[];
}

function scatterMesh(scene: Scene, name: string, s: Scatter): Mesh | null {
  if (s.items.length === 0) return null;
  const base =
    s.kind === "cyl"
      ? MeshBuilder.CreateCylinder(name, { diameter: s.size[0], height: s.size[1], tessellation: 6 }, scene)
      : s.kind === "sphere"
        ? MeshBuilder.CreateSphere(name, { diameter: s.size[0], segments: 3 }, scene)
        : MeshBuilder.CreateBox(name, { width: s.size[0], height: s.size[1], depth: s.size[2] }, scene);
  const mat = new StandardMaterial(`${name}_m`, scene);
  if (s.tex) {
    mat.diffuseTexture = s.tex;
  } else {
    mat.diffuseColor = Color3.FromHexString(s.color);
  }
  mat.specularColor = Color3.Black();
  base.material = mat;
  base.isPickable = false;

  const count = Math.min(s.items.length, MAX_THIN_PER_BUILDING);
  const buf = new Float32Array(count * 16);
  for (let k = 0; k < count; k++) {
    const it = s.items[k];
    Matrix.RotationY(it.ry ?? 0)
      .multiply(Matrix.Translation(it.x, it.y, it.z))
      .copyToArray(buf, k * 16);
  }
  base.thinInstanceSetBuffer("matrix", buf, 16, true);
  base.alwaysSelectAsActiveMesh = true;
  return base;
}

// ---------- обход четырёх фасадов ----------

/**
 * Точки вдоль периметра здания на высоте y с шагом step.
 * Возвращает позицию и нормаль фасада (куда смотрит стена).
 */
function facadePoints(
  along: number,
  across: number,
  y: number,
  step: number,
  offset: number,
): Array<{ x: number; y: number; z: number; ry: number }> {
  const out: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const hx = along / 2;
  const hz = across / 2;
  const nx = Math.max(2, Math.round(along / step));
  const nz = Math.max(2, Math.round(across / step));
  // Передний и задний фасады (вдоль X).
  for (let k = 0; k < nx; k++) {
    const x = -hx + ((k + 0.5) * along) / nx;
    out.push({ x, y, z: hz + offset, ry: 0 });
    out.push({ x, y, z: -hz - offset, ry: Math.PI });
  }
  // Боковые фасады (вдоль Z).
  for (let k = 0; k < nz; k++) {
    const z = -hz + ((k + 0.5) * across) / nz;
    out.push({ x: hx + offset, y, z, ry: Math.PI / 2 });
    out.push({ x: -hx - offset, y, z, ry: -Math.PI / 2 });
  }
  return out;
}

/** Кирпичная кладка на всех фасадах: ряды кирпичей со смещением швов. */
function brickWalls(out: Scatter[], along: number, across: number, h: number, color: string): void {
  const rows = Math.max(6, Math.round(h / 0.1));
  const items: Item[] = [];
  for (let r = 0; r < rows; r++) {
    const y = 0.05 + ((r + 0.5) * h * 0.85) / rows;
    const step = 0.2;
    const pts = facadePoints(along, across, y, step, 0.02);
    for (const p of pts) items.push({ x: p.x, y: p.y, z: p.z, ry: p.ry });
  }
  out.push({ kind: "box", size: [0.18, 0.08, 0.03], color, items });
}

/** Окна по фасадам: сетка окон на каждом этаже. */
function windowsAll(out: Scatter[], scene: Scene, along: number, across: number, h: number, floors: number): void {
  const items: Item[] = [];
  for (let f = 0; f < floors; f++) {
    const y = h * (0.3 + (f * 0.3) / Math.max(1, floors));
    const pts = facadePoints(along, across, y, 0.45, 0.03);
    for (const p of pts) items.push({ x: p.x, y: p.y, z: p.z, ry: p.ry });
  }
  out.push({ kind: "box", size: [0.2, 0.26, 0.02], color: "#E9B65A", tex: windowTexture(scene), items });
}

/** Черепица рядами на скатах (крыша вдоль X). */
function roofTiles(out: Scatter[], w: number, d: number, y: number, rise: number, color: string): void {
  const rows = 36;
  const cols = Math.max(6, Math.round(w / 0.1));
  const items: Item[] = [];
  for (let r = 0; r < rows; r++) {
    const t = (r + 0.5) / rows;
    const z = -d / 2 + t * d;
    const slope = 1 - Math.abs(z) / (d / 2);
    const yy = y + rise * slope;
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + ((c + (r % 2) * 0.5 + 0.5) * w) / cols;
      if (Math.abs(x) > w / 2) continue;
      items.push({ x, y: yy + 0.02, z });
    }
  }
  out.push({ kind: "box", size: [0.1, 0.05, 0.1], color, items });
}

/** Заклёпки/гвозди по фасадам. */
function rivetsAll(out: Scatter[], along: number, across: number, h: number): void {
  const items: Item[] = [];
  for (let r = 0; r < 8; r++) {
    const y = 0.2 + (r * h * 0.5) / 8;
    for (const p of facadePoints(along, across, y, 0.22, 0.04)) items.push({ x: p.x, y: p.y, z: p.z, ry: p.ry });
  }
  out.push({ kind: "sphere", size: [0.05, 0, 0], color: "#3A2A1A", items });
}

/** Ящики: сетка ящиков у основания. */
function crates(out: Scatter[], cx: number, cz: number, n: number): void {
  const items: Item[] = [];
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) items.push({ x: cx + k * 0.3, y: 0.13, z: cz + j * 0.3 });
  out.push({ kind: "box", size: [0.26, 0.26, 0.26], color: "#A27B52", items });
}

/** Бочки рядом. */
function barrels(out: Scatter[], cx: number, cz: number, n: number): void {
  const items: Item[] = [];
  for (let k = 0; k < n; k++) items.push({ x: cx + k * 0.3, y: 0, z: cz });
  out.push({ kind: "cyl", size: [0.28, 0.36, 0], color: "#6B4A2C", items });
}

/** Галька вокруг основания (детерминированный генератор). */
function pebbles(out: Scatter[], w: number, d: number, n: number, color: string): void {
  const items: Item[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let k = 0; k < n; k++) {
    items.push({ x: (rnd() - 0.5) * w, y: 0.02, z: (rnd() - 0.5) * d, ry: rnd() * Math.PI });
  }
  out.push({ kind: "sphere", size: [0.09, 0, 0], color, items });
}

/** Ставни-планки на окнах (вертикальные полосы). */
function shutters(out: Scatter[], along: number, across: number, h: number): void {
  const items: Item[] = [];
  for (let f = 0; f < 2; f++) {
    const y = h * (0.32 + f * 0.3);
    for (const p of facadePoints(along, across, y, 0.9, 0.04)) {
      items.push({ x: p.x + (p.ry === 0 || p.ry === Math.PI ? 0.18 : 0), y: p.y, z: p.z + (p.ry === Math.PI / 2 || p.ry === -Math.PI / 2 ? 0.18 : 0), ry: p.ry });
      items.push({ x: p.x - (p.ry === 0 || p.ry === Math.PI ? 0.18 : 0), y: p.y, z: p.z - (p.ry === Math.PI / 2 || p.ry === -Math.PI / 2 ? 0.18 : 0), ry: p.ry });
    }
  }
  out.push({ kind: "box", size: [0.06, 0.3, 0.02], color: "#5E4630", items });
}

type Plan = (c: Ctx) => void;
interface Ctx {
  scene: Scene;
  along: number;
  across: number;
  height: number;
  out: Scatter[];
}

const PLANS: Partial<Record<BuildingKind, Plan>> = {
  townhall: (c) => {
    const h = c.height;
    brickWalls(c.out, c.along, c.across, h * 0.6, "#C9B79C");
    windowsAll(c.out, c.scene, c.along, c.across, h * 0.6, 2);
    shutters(c.out, c.along, c.across, h * 0.6);
    rivetsAll(c.out, c.along, c.across, h * 0.6);
    roofTiles(c.out, c.along * 0.95, c.across * 0.95, h * 0.78, h * 0.25, "#B65A46");
    pebbles(c.out, c.along, c.across, 220, "#B9B1A0");
    crates(c.out, -c.along / 2, c.across / 2 + 0.3, 3);
  },
  warehouse: (c) => {
    const h = c.height;
    brickWalls(c.out, c.along, c.across, h * 0.6, "#CFC3A6");
    rivetsAll(c.out, c.along, c.across, h * 0.6);
    roofTiles(c.out, c.along + 0.3, c.across + 0.2, h * 0.66, h * 0.3, "#3E6E8E");
    crates(c.out, -c.along / 2 - 0.2, c.across / 2 + 0.35, 4);
    barrels(c.out, c.along / 2 - 0.2, c.across / 2 + 0.4, 3);
    pebbles(c.out, c.along, c.across, 140, "#8F8270");
  },
  tavern: (c) => {
    const h = c.height;
    brickWalls(c.out, c.along, c.across, h * 0.5, "#EFE3C6");
    windowsAll(c.out, c.scene, c.along, c.across, h * 0.5, 1);
    shutters(c.out, c.along, c.across, h * 0.5);
    roofTiles(c.out, c.along, c.across, h * 0.66, h * 0.3, "#3E6E8E");
    barrels(c.out, -c.along / 2, c.across / 2 + 0.3, 4);
    pebbles(c.out, c.along, c.across, 100, "#8F8270");
  },
  port: (c) => {
    const h = c.height;
    // Доски настила: тысячи досочек
    const items: Item[] = [];
    for (let r = 0; r < 40; r++) {
      const z = -c.across / 2 + ((r + 0.5) * c.across) / 40;
      for (let k = 0; k < 24; k++) items.push({ x: -c.along / 2 + ((k + 0.5) * c.along) / 24, y: h * 0.72 + 0.1, z });
    }
    c.out.push({ kind: "box", size: [0.2, 0.02, 0.04], color: "#A98559", items });
    crates(c.out, -c.along / 2 + 0.3, c.across / 2 - 0.5, 4);
    barrels(c.out, c.along / 2 - 0.4, -c.across / 2 + 0.25, 3);
    pebbles(c.out, c.along, c.across, 60, "#8F8270");
  },
  shipyard: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along + 0.3, c.across + 0.2, h * 0.9, h * 0.12, "#C25B4A");
    crates(c.out, c.along / 2 - 0.6, c.across / 2 - 0.2, 3);
    pebbles(c.out, c.along, c.across, 80, "#8F8270");
  },
  admiralty: (c) => {
    const h = c.height;
    brickWalls(c.out, c.along, c.across, h * 0.55, "#E8DCC0");
    windowsAll(c.out, c.scene, c.along, c.across, h * 0.55, 2);
    shutters(c.out, c.along, c.across, h * 0.55);
    roofTiles(c.out, c.along * 0.9, c.across * 0.9, h * 0.68, h * 0.25, "#3E6E8E");
  },
  lighthouse: (c) => {
    const h = c.height;
    const items: Item[] = [];
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      for (let r = 0; r < 20; r++) {
        items.push({ x: Math.cos(a) * 0.44, y: h * 0.05 + (r * h * 0.6) / 20, z: Math.sin(a) * 0.44, ry: a });
      }
    }
    c.out.push({ kind: "box", size: [0.1, 0.12, 0.05], color: "#D9CFBE", items });
  },
  tower: (c) => {
    const h = c.height;
    const items: Item[] = [];
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      for (let r = 0; r < 24; r++) {
        items.push({ x: Math.cos(a) * 0.37, y: 0.1 + (r * h * 0.6) / 24, z: Math.sin(a) * 0.37, ry: a });
      }
    }
    c.out.push({ kind: "box", size: [0.1, 0.1, 0.05], color: "#DED3BD", items });
  },
  battery: (c) => {
    brickWalls(c.out, c.along, c.across, c.height * 0.6, "#DED3BD");
    crates(c.out, -c.along / 2, c.across / 2 + 0.3, 3);
    pebbles(c.out, c.along, c.across, 80, "#8F8270");
  },
  mortar: (c) => {
    brickWalls(c.out, c.along, c.across, c.height * 0.6, "#DED3BD");
    pebbles(c.out, c.along, c.across, 60, "#8F8270");
  },
  fort: (c) => {
    const h = c.height;
    brickWalls(c.out, c.along, c.across, h * 0.5, "#DED3BD");
    rivetsAll(c.out, c.along, c.across, h * 0.5);
    pebbles(c.out, c.along, c.across, 160, "#8F8270");
  },
};

/** Строит слой деталей для одного здания: thin-меши, которые вешаются к корню здания. */
export function buildDetailParts(
  scene: Scene,
  name: string,
  kind: BuildingKind,
  along: number,
  across: number,
  height: number,
): Mesh[] {
  const plan = PLANS[kind];
  if (!plan) return [];
  const out: Scatter[] = [];
  plan({ scene, along, across, height, out });
  const meshes: Mesh[] = [];
  out.forEach((s, k) => {
    const m = scatterMesh(scene, `${name}_thin${k}`, s);
    if (m) meshes.push(m);
  });
  return meshes;
}
