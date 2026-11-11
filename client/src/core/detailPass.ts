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
 * Тысячи элементов (черепица, доски, гвозди, камни кладки, окна, ящики) не
 * создаются как отдельные меши. Для каждого типа детали делается ОДИН базовый
 * меш, а копии задаются матрицами через thin instances. Так тысяча копий стоит
 * примерно один вызов отрисовки и почти не давит на GPU и CPU.
 *
 * Текстуры (кладка, черепица, доски, окна) рисуются кодом в DynamicTexture,
 * внешние файлы не нужны.
 *
 * Координаты: центр здания в (0,0), низ в y=0, как у базовой модели.
 */

/** Жёсткий предел thin instances на здание, чтобы слабые машины не страдали. */
export const MAX_THIN_PER_BUILDING = 3000;

// ---------- процедурные текстуры ----------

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
    tex.wrapU = 1;
    tex.wrapV = 1;
    byKey.set(key, tex);
  }
  return tex;
}

/** Черепица: ряды полукруглых пластин с тенями между рядами. */
export function tileTexture(scene: Scene, base: string, shade: string): DynamicTexture {
  return proceduralTexture(scene, `tile_${base}_${shade}`, 256, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    const rows = 10;
    const cols = 8;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + (r % 2) * 0.5) * (s / cols);
        const y = r * (s / rows);
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(x + s / cols / 2, y + s / rows, s / cols / 2, 0, Math.PI);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.beginPath();
        ctx.arc(x + s / cols / 2, y + s / rows - 2, s / cols / 3, Math.PI, 0);
        ctx.fill();
      }
    }
  });
}

/** Доски: вертикальные полосы с прожилками и швами. */
export function plankTexture(scene: Scene, base: string, seam: string): DynamicTexture {
  return proceduralTexture(scene, `plank_${base}_${seam}`, 256, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    const n = 8;
    for (let k = 0; k < n; k++) {
      const x = (k * s) / n;
      ctx.fillStyle = seam;
      ctx.fillRect(x, 0, 2, s);
      for (let g = 0; g < 6; g++) {
        ctx.fillStyle = "rgba(0,0,0,0.12)";
        ctx.fillRect(x + 4 + ((g * 37 + k * 11) % 20), (g * 53 + k * 17) % s, 2, 26);
      }
    }
  });
}

/** Кладка: камни в рядах с раствором. */
export function stoneTexture(scene: Scene, base: string, mortar: string): DynamicTexture {
  return proceduralTexture(scene, `stone_${base}_${mortar}`, 256, (ctx, s) => {
    ctx.fillStyle = mortar;
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      const h = s / rows;
      const off = (r % 2) * 32;
      for (let c = -1; c < 5; c++) {
        const x = c * 64 + off;
        ctx.fillStyle = base;
        ctx.fillRect(x + 2, r * h + 2, 60, h - 4);
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(x + 4, r * h + 4, 56, 4);
      }
    }
  });
}

/** Окно: рама, переплёт и стекло. Ночью стекло тёплое (emissive). */
export function windowTexture(scene: Scene, glass: string, frame: string): DynamicTexture {
  return proceduralTexture(scene, `win_${glass}_${frame}`, 128, (ctx, s) => {
    ctx.fillStyle = frame;
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = glass;
    ctx.fillRect(10, 10, s - 20, s - 20);
    ctx.fillStyle = frame;
    ctx.fillRect(s / 2 - 3, 10, 6, s - 20);
    ctx.fillRect(10, s / 2 - 3, s - 20, 6);
  });
}

// ---------- thin instances ----------

interface Scatter {
  /** Тип детали: базовый меш и материал. */
  kind: "box" | "cyl" | "sphere";
  size: [number, number, number];
  color: string;
  /** Текстура (если нужна), иначе сплошной цвет. */
  tex?: DynamicTexture;
  /** Мировые позиции и поворот по Y каждой копии. */
  items: Array<{ x: number; y: number; z: number; ry?: number; sx?: number; sy?: number }>;
}

/** Собирает один меш с thin instances из списка позиций. */
function scatterMesh(scene: Scene, name: string, s: Scatter): Mesh | null {
  if (s.items.length === 0) return null;
  const base =
    s.kind === "cyl"
      ? MeshBuilder.CreateCylinder(name, { diameter: s.size[0], height: s.size[1], tessellation: 8 }, scene)
      : s.kind === "sphere"
        ? MeshBuilder.CreateSphere(name, { diameter: s.size[0], segments: 4 }, scene)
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
    const mat4 = Matrix.RotationY(it.ry ?? 0).multiply(Matrix.Translation(it.x, it.y, it.z));
    mat4.copyToArray(buf, k * 16);
  }
  base.thinInstanceSetBuffer("matrix", buf, 16, true);
  base.alwaysSelectAsActiveMesh = true;
  return base;
}

// ---------- детали по видам ----------

/** Черепичная крыша: тысячи черепиц рядами по скатам. */
function roofTiles(
  out: Scatter[],
  w: number,
  d: number,
  y: number,
  rise: number,
  color: string,
  scene: Scene,
): void {
  const rows = 28;
  const cols = Math.max(4, Math.round(w / 0.12));
  const items: Scatter["items"] = [];
  for (let r = 0; r < rows; r++) {
    const t = (r + 0.5) / rows;
    const z = -d / 2 + t * d;
    const slope = 1 - Math.abs(z) / (d / 2);
    const yy = y + rise * slope;
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + ((c + (r % 2) * 0.5 + 0.5) * w) / cols;
      if (x > w / 2) continue;
      items.push({ x, y: yy + 0.02, z: z, ry: 0 });
    }
  }
  out.push({ kind: "box", size: [0.12, 0.05, 0.12], color, items });
  void scene;
}

/** Доски кладки на стене: мелкие камни по фасаду. */
function stoneCourse(out: Scatter[], w: number, h: number, y0: number, face: number, color: string): void {
  const rows = Math.max(4, Math.round(h / 0.11));
  const cols = Math.max(6, Math.round(w / 0.2));
  const items: Scatter["items"] = [];
  for (let r = 0; r < rows; r++) {
    const y = y0 + (r + 0.5) * (h / rows);
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + ((c + (r % 2) * 0.5 + 0.5) * w) / cols;
      items.push({ x, y, z: face });
    }
  }
  out.push({ kind: "box", size: [0.16, 0.09, 0.03], color, items });
}

/** Гвозди/заклёпки на досках фасада. */
function rivets(out: Scatter[], w: number, y0: number, h: number, face: number, n: number): void {
  const items: Scatter["items"] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      items.push({
        x: -w / 2 + ((c + 0.5) * w) / n,
        y: y0 + ((r + 0.5) * h) / n,
        z: face,
      });
    }
  }
  out.push({ kind: "sphere", size: [0.04, 0, 0], color: "#3A2A1A", items });
}

/** Ящики: сетка ящиков с досками. */
function crates(out: Scatter[], cx: number, cz: number, n: number): void {
  const items: Scatter["items"] = [];
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < n; j++) {
      items.push({ x: cx + k * 0.3, y: 0.13, z: cz + j * 0.3 });
    }
  }
  out.push({ kind: "box", size: [0.26, 0.26, 0.26], color: "#A27B52", items });
}

/** Бочки в ряд. */
function barrels(out: Scatter[], cx: number, cz: number, n: number): void {
  const items: Scatter["items"] = [];
  for (let k = 0; k < n; k++) items.push({ x: cx + k * 0.3, y: 0, z: cz });
  out.push({ kind: "cyl", size: [0.28, 0.36, 0], color: "#6B4A2C", items });
}

/** Камни вокруг основания: мелкий мусор и галька. */
function pebbles(out: Scatter[], w: number, d: number, n: number, color: string): void {
  const items: Scatter["items"] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let k = 0; k < n; k++) {
    items.push({
      x: (rnd() - 0.5) * w,
      y: 0.02,
      z: (rnd() - 0.5) * d,
      ry: rnd() * Math.PI,
    });
  }
  out.push({ kind: "sphere", size: [0.09, 0, 0], color, items });
}

/** Окна фасада: ряды мелких переплётов по ряду. */
function windowGrid(
  out: Scatter[],
  scene: Scene,
  w: number,
  y: number,
  rows: number,
  face: number,
  count: number,
): void {
  const tex = windowTexture(scene, "#E9B65A", "#5E4630");
  const items: Scatter["items"] = [];
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < count; k++) {
      items.push({
        x: -w / 2 + ((k + 0.5) * w) / count,
        y: y + r * 0.55,
        z: face,
      });
    }
  }
  out.push({ kind: "box", size: [0.2, 0.26, 0.03], color: "#E9B65A", tex, items });
}

type Plan = (ctx: DetailCtx) => void;

interface DetailCtx {
  scene: Scene;
  along: number;
  across: number;
  height: number;
  out: Scatter[];
}

const PLANS: Partial<Record<BuildingKind, Plan>> = {
  townhall: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along * 0.95, c.across * 0.95, h * 0.78, h * 0.25, "#B65A46", c.scene);
    stoneCourse(c.out, c.along, h * 0.6, 0.1, c.across / 2 + 0.01, "#DED3BD");
    windowGrid(c.out, c.scene, c.along * 0.7, h * 0.3, 2, c.across / 2 + 0.02, 5);
    windowGrid(c.out, c.scene, c.along * 0.7, h * 0.62, 2, c.across / 2 + 0.02, 5);
    rivets(c.out, c.along * 0.6, h * 0.1, h * 0.5, c.across / 2 + 0.03, 6);
    crates(c.out, -c.along / 2, c.across / 2 + 0.3, 3);
    pebbles(c.out, c.along, c.across, 160, "#B9B1A0");
  },
  warehouse: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along + 0.3, c.across + 0.2, h * 0.66, h * 0.3, "#3E6E8E", c.scene);
    stoneCourse(c.out, c.along, h * 0.5, 0.1, c.across / 2 + 0.01, "#CFC3A6");
    rivets(c.out, c.along * 0.8, 0.2, h * 0.5, c.across / 2 + 0.03, 8);
    windowGrid(c.out, c.scene, c.along * 0.6, h * 0.4, 1, c.across / 2 + 0.02, 3);
    crates(c.out, -c.along / 2 - 0.2, c.across / 2 + 0.35, 4);
    barrels(c.out, c.along / 2 - 0.2, c.across / 2 + 0.4, 3);
    pebbles(c.out, c.along, c.across, 90, "#8F8270");
  },
  tavern: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along, c.across, h * 0.66, h * 0.3, "#3E6E8E", c.scene);
    stoneCourse(c.out, c.along, h * 0.4, 0.1, c.across / 2 + 0.01, "#EFE3C6");
    windowGrid(c.out, c.scene, c.along * 0.8, h * 0.34, 1, c.across / 2 + 0.02, 4);
    barrels(c.out, -c.along / 2, c.across / 2 + 0.3, 4);
    pebbles(c.out, c.along, c.across, 70, "#8F8270");
  },
  port: (c) => {
    const h = c.height;
    // Настил: мелкие доски (тысячи досочек на палубе)
    const items: Scatter["items"] = [];
    const rowsZ = 24;
    for (let r = 0; r < rowsZ; r++) {
      const z = -c.across / 2 + ((r + 0.5) * c.across) / rowsZ;
      for (let k = 0; k < 12; k++) {
        items.push({ x: -c.along / 2 + ((k + 0.5) * c.along) / 12, y: h * 0.72 + 0.1, z });
      }
    }
    c.out.push({ kind: "box", size: [0.2, 0.02, 0.04], color: "#A98559", items });
    crates(c.out, -c.along / 2 + 0.3, c.across / 2 - 0.5, 4);
    barrels(c.out, c.along / 2 - 0.4, -c.across / 2 + 0.25, 3);
    pebbles(c.out, c.along, c.across, 40, "#8F8270");
  },
  shipyard: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along + 0.3, c.across + 0.2, h * 0.9, h * 0.12, "#C25B4A", c.scene);
    crates(c.out, c.along / 2 - 0.6, c.across / 2 - 0.2, 3);
    pebbles(c.out, c.along, c.across, 60, "#8F8270");
  },
  admiralty: (c) => {
    const h = c.height;
    roofTiles(c.out, c.along * 0.9, c.across * 0.9, h * 0.68, h * 0.25, "#3E6E8E", c.scene);
    stoneCourse(c.out, c.along, h * 0.55, 0.1, c.across / 2 + 0.01, "#E8DCC0");
    windowGrid(c.out, c.scene, c.along * 0.7, h * 0.4, 2, c.across / 2 + 0.02, 4);
    rivets(c.out, c.along * 0.6, h * 0.1, h * 0.5, c.across / 2 + 0.03, 6);
  },
  lighthouse: (c) => {
    const h = c.height;
    // Кольца кирпичной кладки по стволу
    const items: Scatter["items"] = [];
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      for (let r = 0; r < 14; r++) {
        items.push({ x: Math.cos(a) * 0.42, y: h * 0.05 + r * (h * 0.6) / 14, z: Math.sin(a) * 0.42, ry: a });
      }
    }
    c.out.push({ kind: "box", size: [0.1, 0.12, 0.05], color: "#D9CFBE", items });
  },
  tower: (c) => {
    const h = c.height;
    stoneCourse(c.out, 0.8, h * 0.6, 0.1, 0.36, "#DED3BD");
    rivets(c.out, 0.6, h * 0.2, h * 0.5, 0.36, 10);
  },
  battery: (c) => {
    stoneCourse(c.out, c.along, c.height * 0.6, 0.1, c.across / 2 + 0.01, "#DED3BD");
    crates(c.out, -c.along / 2, c.across / 2 + 0.3, 3);
    pebbles(c.out, c.along, c.across, 60, "#8F8270");
  },
  mortar: (c) => {
    stoneCourse(c.out, c.along, c.height * 0.6, 0.1, c.across / 2 + 0.01, "#DED3BD");
    pebbles(c.out, c.along, c.across, 50, "#8F8270");
  },
  fort: (c) => {
    const h = c.height;
    stoneCourse(c.out, c.along, h * 0.5, 0.12, c.across / 2 + 0.01, "#DED3BD");
    stoneCourse(c.out, c.along, h * 0.5, 0.12, -c.across / 2 - 0.01, "#DED3BD");
    pebbles(c.out, c.along, c.across, 120, "#8F8270");
  },
};

/**
 * Строит слой деталей для одного здания. Возвращает меши с thin instances,
 * которые надо оставить отдельными (их материалы уже свои — текстуры, цвета).
 */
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
