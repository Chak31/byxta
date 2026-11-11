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
 * Слой деталей здания: тысячи мелких элементов через thin instances.
 * Для каждого типа детали один базовый меш, копии задаются матрицами.
 *
 * planDetails() — чистые данные (без Babylon), по ним считается количество.
 * buildDetailParts() — превращает данные в меши и текстуры.
 *
 * Координаты: центр здания (0,0), низ y=0. Детали идут по всем четырём фасадам.
 */

/** Цель по деталям на здание: «кожа» из кирпичей, черепицы и камней добирает до этого числа. */
export const DETAIL_TARGET = 20800;
export const DETAIL_MIN = 20000;
export const DETAIL_MAX = 24000;

export type TexKey = "window" | "brick" | "tile" | "plank";

export interface DetailItem {
  x: number;
  y: number;
  z: number;
  ry?: number;
}

export interface DetailSet {
  kind: "box" | "cyl" | "sphere";
  size: [number, number, number];
  color: string;
  tex?: TexKey;
  items: DetailItem[];
}

interface Span {
  along: number;
  across: number;
  height: number;
}

/** Точки на всех четырёх фасадах: ряд по высоте y, шаг по горизонтали hStep. */
function ring(sp: Span, y: number, hStep: number, offset: number, stagger: boolean, row: number): DetailItem[] {
  const out: DetailItem[] = [];
  const hx = sp.along / 2;
  const hz = sp.across / 2;
  const nx = Math.max(2, Math.round(sp.along / hStep));
  const nz = Math.max(2, Math.round(sp.across / hStep));
  const shift = stagger && row % 2 ? 0.5 : 0;
  for (let k = 0; k < nx; k++) {
    const x = -hx + ((k + 0.5 + shift) * sp.along) / nx;
    if (Math.abs(x) > hx) continue;
    out.push({ x, y, z: hz + offset, ry: 0 });
    out.push({ x, y, z: -hz - offset, ry: Math.PI });
  }
  for (let k = 0; k < nz; k++) {
    const z = -hz + ((k + 0.5 + shift) * sp.across) / nz;
    if (Math.abs(z) > hz) continue;
    out.push({ x: hx + offset, y, z, ry: Math.PI / 2 });
    out.push({ x: -hx - offset, y, z, ry: -Math.PI / 2 });
  }
  return out;
}

/** Кладка на всех фасадах между y0 и y1: ряды кирпичей со смещением швов. */
function brickWall(sp: Span, y0: number, y1: number, rowH: number, hStep: number, offset: number): DetailItem[] {
  const rows = Math.max(2, Math.round((y1 - y0) / rowH));
  const out: DetailItem[] = [];
  for (let r = 0; r < rows; r++) {
    const y = y0 + ((r + 0.5) * (y1 - y0)) / rows;
    out.push(...ring(sp, y, hStep, offset, true, r));
  }
  return out;
}

/** Окна по фасадам: сетка окон на этажах, с рамами (4 планки у каждого окна). */
function windowGrid(sp: Span, y0: number, y1: number, floors: number, hStep: number): { windows: DetailItem[]; frames: DetailItem[] } {
  const windows: DetailItem[] = [];
  const frames: DetailItem[] = [];
  for (let f = 0; f < floors; f++) {
    const y = y0 + ((f + 0.5) * (y1 - y0)) / floors;
    for (const p of ring(sp, y, hStep, 0.03, false, 0)) {
      windows.push(p);
      const ox = p.ry === 0 || p.ry === Math.PI ? 0.09 : 0;
      const oz = p.ry === Math.PI / 2 || p.ry === -Math.PI / 2 ? 0.09 : 0;
      frames.push({ x: p.x - ox, y: p.y, z: p.z - oz, ry: p.ry });
      frames.push({ x: p.x + ox, y: p.y, z: p.z + oz, ry: p.ry });
      frames.push({ x: p.x, y: p.y + 0.13, z: p.z, ry: p.ry });
      frames.push({ x: p.x, y: p.y - 0.13, z: p.z, ry: p.ry });
    }
  }
  return { windows, frames };
}

/** Черепица на двух скатах крыши (крыша вдоль X). */
function roofSlopes(w: number, d: number, y: number, rise: number, step: number): DetailItem[] {
  const rows = Math.max(4, Math.round(d / step));
  const cols = Math.max(4, Math.round(w / step));
  const out: DetailItem[] = [];
  for (let r = 0; r < rows; r++) {
    const z = -d / 2 + ((r + 0.5) * d) / rows;
    const slope = 1 - Math.abs(z) / (d / 2);
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + ((c + (r % 2) * 0.5 + 0.5) * w) / cols;
      if (Math.abs(x) > w / 2) continue;
      out.push({ x, y: y + rise * slope + 0.02, z });
    }
  }
  return out;
}

/** Ровная площадка (настил/брусчатка) с сеткой элементов. */
/** Кольцевая кладка башни: кольца по окружности, слои по высоте. */
function cylinderCourses(radius: number, h: number, rows: number, perRing: number, color: string): DetailSet {
  const items: DetailItem[] = [];
  for (let r = 0; r < rows; r++) {
    const y = 0.05 + ((r + 0.5) * h) / rows;
    for (let k = 0; k < perRing; k++) {
      const a = (k / perRing) * Math.PI * 2 + (r % 2 ? Math.PI / perRing : 0);
      items.push({ x: Math.cos(a) * radius, y, z: Math.sin(a) * radius, ry: a });
    }
  }
  return { kind: "box", size: [0.09, 0.05, 0.03], color, items };
}

/** Мелкий мусор и галька по земле. */
function pebbles(w: number, d: number, n: number, color: string): DetailSet {
  const items: DetailItem[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let k = 0; k < n; k++) items.push({ x: (rnd() - 0.5) * w, y: 0.02, z: (rnd() - 0.5) * d, ry: rnd() * Math.PI });
  return { kind: "sphere", size: [0.08, 0, 0], color, items };
}

/** Ящик: грани-доски сеткой по сторонам кубика. */
function crateSet(cx: number, cz: number, n: number): DetailSet[] {
  const body: DetailItem[] = [];
  const planks: DetailItem[] = [];
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < n; j++) {
      const x = cx + k * 0.3;
      const z = cz + j * 0.3;
      body.push({ x, y: 0.13, z });
      for (let p = 0; p < 6; p++) planks.push({ x: x - 0.13 + p * 0.05, y: 0.25, z });
    }
  }
  return [
    { kind: "box", size: [0.26, 0.26, 0.26], color: "#A27B52", items: body },
    { kind: "box", size: [0.27, 0.02, 0.27], color: "#5E4630", items: planks },
  ];
}

/** Бочки рядом: кольца обручей. */
function barrelSet(cx: number, cz: number, n: number): DetailSet[] {
  const body: DetailItem[] = [];
  const hoops: DetailItem[] = [];
  for (let k = 0; k < n; k++) {
    for (let r = 0; r < 8; r++) {
      body.push({ x: cx + k * 0.3, y: 0.02 + r * 0.04, z: cz });
    }
    for (let h = 0; h < 3; h++) hoops.push({ x: cx + k * 0.3, y: 0.08 + h * 0.12, z: cz });
  }
  return [
    { kind: "cyl", size: [0.26, 0.05, 0], color: "#6B4A2C", items: body },
    { kind: "cyl", size: [0.29, 0.02, 0], color: "#3A2A1A", items: hoops },
  ];
}

/** Вертикальные столбы свай у воды. */
function piles(sp: Span, step: number, color: string): DetailSet {
  const items: DetailItem[] = [];
  const hx = sp.along / 2 - 0.1;
  const hz = sp.across / 2 - 0.1;
  const nx = Math.max(2, Math.round((2 * hx) / step));
  const nz = Math.max(2, Math.round((2 * hz) / step));
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = -hx + (i * 2 * hx) / (nx - 1);
      const z = -hz + (j * 2 * hz) / (nz - 1);
      for (let y = 0; y < 6; y++) items.push({ x, y: -2.4 + y * 0.42, z });
    }
  }
  return { kind: "box", size: [0.1, 0.4, 0.1], color, items };
}

/** Планки настила (доски вдоль X): много узких досок. */
function deckBoards(sp: Span, y: number, rows: number, cols: number, color: string): DetailSet {
  const items: DetailItem[] = [];
  for (let r = 0; r < rows; r++) {
    const z = -sp.across / 2 + ((r + 0.5) * sp.across) / rows;
    for (let c = 0; c < cols; c++) {
      items.push({ x: -sp.along / 2 + ((c + 0.5) * sp.along) / cols, y, z });
    }
  }
  return { kind: "box", size: [0.2, 0.02, 0.04], color, items };
}

/** Тросы/канаты: горизонтальные нити над настилом. */
function ropes(sp: Span, y: number, n: number): DetailSet {
  const items: DetailItem[] = [];
  for (let k = 0; k < n; k++) {
    const z = -sp.across / 2 + ((k + 0.5) * sp.across) / n;
    for (let c = 0; c < 20; c++) items.push({ x: -sp.along / 2 + ((c + 0.5) * sp.along) / 20, y, z });
  }
  return { kind: "sphere", size: [0.05, 0, 0], color: "#8B7355", items };
}

/** Камни зубцов по верхней кромке стены. */
function battlements(sp: Span, y: number, step: number, offset: number, color: string): DetailSet {
  return { kind: "box", size: [0.12, 0.14, 0.1], color, items: ring(sp, y, step, offset, true, 0) };
}

/** Заклёпки и гвозди на фасадах в сетку. */
function nails(sp: Span, y0: number, y1: number, rows: number, hStep: number, color: string): DetailSet {
  const items: DetailItem[] = [];
  for (let r = 0; r < rows; r++) {
    const y = y0 + ((r + 0.5) * (y1 - y0)) / rows;
    items.push(...ring(sp, y, hStep, 0.035, false, 0));
  }
  return { kind: "sphere", size: [0.04, 0, 0], color, items };
}

interface Plan {
  sets: DetailSet[];
}

function planFor(kind: BuildingKind, sp: Span): Plan | null {
  const { along: a, across: w, height: h } = sp;
  const sets: DetailSet[] = [];

  switch (kind) {
    case "townhall": {
      const wall = brickWall(sp, 0.08, h * 0.6, 0.05, 0.1, 0.02);
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#C9B79C", tex: "brick", items: wall });
      const win = windowGrid(sp, h * 0.15, h * 0.58, 2, 0.14);
      sets.push({ kind: "box", size: [0.12, 0.16, 0.02], color: "#E9B65A", tex: "window", items: win.windows });
      sets.push({ kind: "box", size: [0.03, 0.14, 0.03], color: "#5E4630", items: win.frames });
      sets.push({ kind: "box", size: [a + 0.2, 0.06, 0.2], color: "#EFE3C6", items: ring(sp, h * 0.6, 0.06, 0.05, false, 0) });
      sets.push({ kind: "box", size: [0.06, 0.05, 0.05], color: "#DED3BD", items: roofSlopes(a * 0.95, w * 0.95, h * 0.78, h * 0.25, 0.05) });
      sets.push(nails(sp, 0.2, h * 0.55, 16, 0.12, "#3A2A1A"));
      sets.push(pebbles(a, w, 900, "#B9B1A0"));
      sets.push(...crateSet(-a / 2, w / 2 + 0.3, 3));
      break;
    }
    case "warehouse": {
      sets.push({ kind: "box", size: [0.14, 0.09, 0.03], color: "#CFC3A6", tex: "brick", items: brickWall(sp, 0.08, h * 0.62, 0.05, 0.06, 0.02) });
      sets.push({ kind: "box", size: [0.04, 0.16, 0.03], color: "#5E4630", items: ring(sp, h * 0.4, 0.09, 0.03, false, 0) });
      sets.push(...windowGrid(sp, h * 0.25, h * 0.55, 1, 0.3).windows.length ? [{ kind: "box" as const, size: [0.2, 0.22, 0.02] as [number, number, number], color: "#E9B65A", tex: "window" as TexKey, items: windowGrid(sp, h * 0.25, h * 0.55, 1, 0.3).windows }] : []);
      sets.push({ kind: "box", size: [0.2, 0.04, 0.05], color: "#3E6E8E", items: roofSlopes(a + 0.3, w + 0.2, h * 0.66, h * 0.3, 0.05) });
      sets.push(nails(sp, 0.2, h * 0.6, 14, 0.1, "#3A2A1A"));
      sets.push(...crateSet(-a / 2 - 0.2, w / 2 + 0.35, 4));
      sets.push(...barrelSet(a / 2 - 0.2, w / 2 + 0.4, 3));
      sets.push(pebbles(a, w, 700, "#8F8270"));
      break;
    }
    case "tavern": {
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#EFE3C6", tex: "brick", items: brickWall(sp, 0.08, h * 0.5, 0.05, 0.1, 0.02) });
      const win = windowGrid(sp, h * 0.2, h * 0.45, 1, 0.16);
      sets.push({ kind: "box", size: [0.12, 0.16, 0.02], color: "#E9B65A", tex: "window", items: win.windows });
      sets.push({ kind: "box", size: [0.03, 0.14, 0.03], color: "#5E4630", items: win.frames });
      sets.push({ kind: "box", size: [a + 0.2, 0.05, 0.2], color: "#3E6E8E", items: roofSlopes(a, w, h * 0.66, h * 0.3, 0.05) });
      sets.push(nails(sp, 0.2, h * 0.5, 12, 0.12, "#3A2A1A"));
      sets.push(...barrelSet(-a / 2, w / 2 + 0.3, 4));
      sets.push(pebbles(a, w, 600, "#8F8270"));
      break;
    }
    case "port": {
      sets.push(deckBoards(sp, h * 0.72 + 0.1, 60, 40, "#A98559"));
      sets.push(piles(sp, 0.42, "#5E4630"));
      sets.push(ropes(sp, h * 0.72 + 0.35, 10));
      sets.push(...crateSet(-a / 2 + 0.3, w / 2 - 0.5, 4));
      sets.push(...barrelSet(a / 2 - 0.4, -w / 2 + 0.25, 3));
      sets.push(pebbles(a, w, 500, "#8F8270"));
      break;
    }
    case "shipyard": {
      sets.push({ kind: "box", size: [0.2, 0.05, 0.05], color: "#C25B4A", items: roofSlopes(a + 0.3, w + 0.2, h * 0.9, h * 0.12, 0.05) });
      sets.push(piles(sp, 0.5, "#5E4630"));
      sets.push(deckBoards(sp, h * 0.1, 50, 30, "#A98559"));
      sets.push(...crateSet(a / 2 - 0.6, w / 2 - 0.2, 3));
      sets.push(pebbles(a, w, 700, "#8F8270"));
      break;
    }
    case "admiralty": {
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#E8DCC0", tex: "brick", items: brickWall(sp, 0.08, h * 0.55, 0.05, 0.1, 0.02) });
      const win = windowGrid(sp, h * 0.15, h * 0.53, 2, 0.14);
      sets.push({ kind: "box", size: [0.12, 0.16, 0.02], color: "#E9B65A", tex: "window", items: win.windows });
      sets.push({ kind: "box", size: [0.03, 0.14, 0.03], color: "#5E4630", items: win.frames });
      sets.push({ kind: "box", size: [0.2, 0.05, 0.05], color: "#3E6E8E", items: roofSlopes(a * 0.9, w * 0.9, h * 0.68, h * 0.25, 0.05) });
      sets.push(nails(sp, 0.2, h * 0.5, 16, 0.12, "#3A2A1A"));
      break;
    }
    case "lighthouse": {
      sets.push(cylinderCourses(0.44, h * 0.92, 60, 110, "#EFE3C6"));
      sets.push(cylinderCourses(0.45, h * 0.1, 4, 110, "#C25B4A"));
      sets.push(pebbles(1.4, 1.4, 200, "#8F8270"));
      break;
    }
    case "tower": {
      sets.push(cylinderCourses(0.37, h * 0.9, 80, 120, "#DED3BD"));
      sets.push(pebbles(1.4, 1.4, 240, "#8F8270"));
      break;
    }
    case "battery": {
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#DED3BD", tex: "brick", items: brickWall(sp, 0.08, h * 0.6, 0.05, 0.1, 0.02) });
      sets.push(...crateSet(-a / 2, w / 2 + 0.3, 3));
      sets.push(pebbles(a, w, 600, "#8F8270"));
      break;
    }
    case "mortar": {
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#DED3BD", tex: "brick", items: brickWall(sp, 0.08, h * 0.6, 0.05, 0.1, 0.02) });
      sets.push(pebbles(a, w, 500, "#8F8270"));
      break;
    }
    case "fort": {
      sets.push({ kind: "box", size: [0.09, 0.04, 0.03], color: "#DED3BD", tex: "brick", items: brickWall(sp, 0.08, h * 0.5, 0.05, 0.1, 0.02) });
      sets.push(battlements(sp, h * 0.5 + 0.02, 0.2, 0.05, "#DED3BD"));
      sets.push(nails(sp, 0.2, h * 0.5, 12, 0.12, "#3A2A1A"));
      sets.push(pebbles(a, w, 1000, "#8F8270"));
      break;
    }
    default:
      return null;
  }
  return { sets };
}

/** Сколько thin-копий даст план (без Babylon). */
export function countDetails(plan: Plan): number {
  return plan.sets.reduce((s, x) => s + x.items.length, 0);
}

/** Чистый план деталей для вида и размеров (без Babylon). */
/**
 * «Кожа» здания: мелкие элементы по всем четырём фасадам, крыше и основанию.
 * Плотность подбирается так, чтобы суммарно набрать remaining элементов:
 * 60% на фасады, 25% на крышу, 15% на камни у основания.
 */
function skinDetails(sp: Span, remaining: number): DetailSet[] {
  if (remaining <= 0) return [];
  const { along: a, across: w, height: h } = sp;
  const nFacade = Math.round(remaining * 0.6);
  const nRoof = Math.round(remaining * 0.25);
  const nGround = remaining - nFacade - nRoof;
  const sets: DetailSet[] = [];

  // Фасады: сетка кирпичей на четырёх стенах, шаг s по площади.
  const H = h * 0.9;
  const facadeArea = 2 * (a + w) * H;
  const s = Math.sqrt(facadeArea / Math.max(1, nFacade));
  const faces: Array<{ W: number; ry: number; at: (u: number, y: number) => DetailItem }> = [
    { W: a, ry: 0, at: (u, y) => ({ x: u, y, z: w / 2 + 0.02, ry: 0 }) },
    { W: a, ry: Math.PI, at: (u, y) => ({ x: -u, y, z: -w / 2 - 0.02, ry: Math.PI }) },
    { W: w, ry: Math.PI / 2, at: (u, y) => ({ x: a / 2 + 0.02, y, z: u, ry: Math.PI / 2 }) },
    { W: w, ry: -Math.PI / 2, at: (u, y) => ({ x: -a / 2 - 0.02, y, z: -u, ry: -Math.PI / 2 }) },
  ];
  const brick: DetailItem[] = [];
  for (const f of faces) {
    const nu = Math.max(1, Math.round(f.W / s));
    const nv = Math.max(1, Math.round(H / s));
    for (let i = 0; i < nu; i++) {
      const u = -f.W / 2 + ((i + 0.5) * f.W) / nu;
      for (let j = 0; j < nv; j++) {
        const y = 0.05 + ((j + 0.5) * H) / nv;
        brick.push(f.at(u, y));
      }
    }
  }
  sets.push({ kind: "box", size: [s * 0.92, s * 0.42, 0.04], color: "#C9B79C", tex: "brick", items: brick });

  // Крыша: черепица по двум скатам (высота растёт к коньку по Z).
  const rise = h * 0.25;
  const roofArea = a * w * 1.1;
  const sr = Math.sqrt(roofArea / Math.max(1, nRoof));
  const nx = Math.max(1, Math.round(a / sr));
  const nz = Math.max(1, Math.round(w / sr));
  const tiles: DetailItem[] = [];
  for (let i = 0; i < nx; i++) {
    const x = -a / 2 + ((i + 0.5) * a) / nx;
    for (let j = 0; j < nz; j++) {
      const z = -w / 2 + ((j + 0.5) * w) / nz;
      const slope = 1 - Math.abs(z) / (w / 2);
      tiles.push({ x, y: h + rise * slope + 0.02, z });
    }
  }
  sets.push({ kind: "box", size: [sr * 0.95, 0.05, sr * 0.95], color: "#B65A46", tex: "tile", items: tiles });

  // Камни у основания.
  if (nGround > 0) sets.push(pebbles(a, w, nGround, "#8F8270"));
  return sets;
}

export function planDetails(kind: BuildingKind, along: number, across: number, height: number): Plan | null {
  const sp: Span = { along, across, height };
  const base = planFor(kind, sp);
  if (!base) return null;
  const existing = countDetails(base);
  base.sets.push(...skinDetails(sp, DETAIL_TARGET - existing));
  return base;
}

// ---------- сборка мешей и текстуры ----------

const texCache = new WeakMap<Scene, Map<TexKey, DynamicTexture>>();

function paintTexture(ctx: CanvasRenderingContext2D, s: number, key: TexKey): void {
  if (key === "window") {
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
  } else if (key === "brick") {
    ctx.fillStyle = "#8F8270";
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 32;
      for (let c = -1; c < 5; c++) {
        ctx.fillStyle = "#D8CBB0";
        ctx.fillRect(c * 64 + off + 2, (r * s) / rows + 2, 60, s / rows - 4);
      }
    }
  } else if (key === "tile") {
    ctx.fillStyle = "#B65A46";
    ctx.fillRect(0, 0, s, s);
  } else {
    ctx.fillStyle = "#A98559";
    ctx.fillRect(0, 0, s, s);
  }
}

function texture(scene: Scene, key: TexKey): DynamicTexture {
  let byKey = texCache.get(scene);
  if (!byKey) {
    byKey = new Map();
    texCache.set(scene, byKey);
  }
  let tex = byKey.get(key);
  if (!tex) {
    tex = new DynamicTexture(`detail_${key}`, { width: 128, height: 128 }, scene, true);
    paintTexture(tex.getContext() as unknown as CanvasRenderingContext2D, 128, key);
    tex.update();
    byKey.set(key, tex);
  }
  return tex;
}

function scatterMesh(scene: Scene, name: string, s: DetailSet): Mesh | null {
  if (s.items.length === 0) return null;
  const base =
    s.kind === "cyl"
      ? MeshBuilder.CreateCylinder(name, { diameter: s.size[0], height: s.size[1] || 0.01, tessellation: 6 }, scene)
      : s.kind === "sphere"
        ? MeshBuilder.CreateSphere(name, { diameter: s.size[0], segments: 3 }, scene)
        : MeshBuilder.CreateBox(name, { width: s.size[0], height: s.size[1], depth: s.size[2] }, scene);
  const mat = new StandardMaterial(`${name}_m`, scene);
  if (s.tex) {
    mat.diffuseTexture = texture(scene, s.tex);
  } else {
    mat.diffuseColor = Color3.FromHexString(s.color);
  }
  mat.specularColor = Color3.Black();
  base.material = mat;
  base.isPickable = false;

  const buf = new Float32Array(s.items.length * 16);
  s.items.forEach((it, k) => {
    Matrix.RotationY(it.ry ?? 0)
      .multiply(Matrix.Translation(it.x, it.y, it.z))
      .copyToArray(buf, k * 16);
  });
  base.thinInstanceSetBuffer("matrix", buf, 16, true);
  base.alwaysSelectAsActiveMesh = true;
  return base;
}

/** Слой деталей здания. Меши вешаются дочерними к корню здания. */
export function buildDetailParts(
  scene: Scene,
  name: string,
  kind: BuildingKind,
  along: number,
  across: number,
  height: number,
): Mesh[] {
  const plan = planDetails(kind, along, across, height);
  if (!plan) return [];
  const meshes: Mesh[] = [];
  plan.sets.forEach((set, k) => {
    const m = scatterMesh(scene, `${name}_thin${k}`, set);
    if (m) meshes.push(m);
  });
  return meshes;
}
