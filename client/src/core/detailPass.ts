import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { BuildingKind } from "@buhta/shared/buildingKinds";

/**
 * Слой мелких деталей поверх базовой модели. Базовая модель задаёт силуэт и
 * цвета; этот проход добавляет то, что делает здание читаемым вблизи:
 * - черепица рядами на скатах и пирамидах крыш;
 * - рамы и подоконники у окон;
 * - карнизы, наличники, полосы;
 * - ящики, бочки, мешки, канаты, сходни, фонарики.
 *
 * Все детали — маленькие боксы/цилиндры с общими материалами. Их число
 * ограничено (см. MAX_DETAILS), чтобы слабые компьютеры не тормозили.
 */

/** Сколько мелких деталей максимум на одно здание. */
export const MAX_DETAILS = 260;

const TILE_RED = "#B65A46";
const TILE_BLUE = "#3E6E8E";
const TRIM = "#EFE3C6";
const FRAME = "#5E4630";
const STONE_LIGHT = "#DED3BD";
const CRATE = "#A27B52";
const ROPE = "#8B7355";
const METAL = "#4F5A61";

interface Ctx {
  scene: Scene;
  name: string;
  along: number;
  across: number;
  height: number;
  parts: Mesh[];
  mats: Map<string, StandardMaterial>;
  push: (m: Mesh) => void;
}

function box(
  ctx: Ctx,
  size: [number, number, number],
  at: [number, number, number],
  color: string,
): void {
  if (ctx.parts.length >= MAX_DETAILS) return;
  const m = MeshBuilder.CreateBox(`${ctx.name}_d${ctx.parts.length}`, { width: size[0], height: size[1], depth: size[2] }, ctx.scene);
  m.position.set(at[0], at[1], at[2]);
  ctx.push(m);
  colorize(ctx, m, color);
}

function cyl(
  ctx: Ctx,
  r: number,
  h: number,
  at: [number, number, number],
  color: string,
  tess = 8,
): void {
  if (ctx.parts.length >= MAX_DETAILS) return;
  const m = MeshBuilder.CreateCylinder(`${ctx.name}_d${ctx.parts.length}`, { diameter: r * 2, height: h, tessellation: tess }, ctx.scene);
  m.position.set(at[0], at[1] + h / 2, at[2]);
  ctx.push(m);
  colorize(ctx, m, color);
}

function colorize(ctx: Ctx, m: Mesh, hex: string): void {
  let mat = ctx.mats.get(hex);
  if (!mat) {
    mat = new StandardMaterial(`${ctx.name}_dm_${hex.slice(1)}`, ctx.scene);
    mat.diffuseColor = Color3.FromHexString(hex);
    mat.specularColor = Color3.Black();
    ctx.mats.set(hex, mat);
  }
  m.material = mat;
}

/** Черепица: ряды небольших пластин по скату (прямоугольная крыша вдоль X). */
function tiles(ctx: Ctx, w: number, d: number, y: number, rise: number, color: string): void {
  const rows = Math.max(3, Math.round(d / 0.22));
  for (let r = 0; r < rows; r++) {
    const z = -d / 2 + ((r + 0.5) * d) / rows;
    const t = 1 - Math.abs(z) / (d / 2);
    box(ctx, [w * 0.94, 0.03, 0.05], [0, y + rise * t * 0.6 + 0.01, z], color);
  }
}

/** Рамы и подоконники у ряда окон на фасаде (ось Z, face — координата по Z). */
function windowFrames(ctx: Ctx, cx: number, y: number, face: number, count: number, spacing: number): void {
  for (let k = 0; k < count; k++) {
    const x = cx + (k - (count - 1) / 2) * spacing;
    const sign = face > 0 ? 1 : -1;
    box(ctx, [0.2, 0.04, 0.06], [x, y - 0.14, face + sign * 0.05], TRIM); // подоконник
    box(ctx, [0.04, 0.22, 0.03], [x - 0.11, y, face + sign * 0.03], FRAME); // рама слева
    box(ctx, [0.04, 0.22, 0.03], [x + 0.11, y, face + sign * 0.03], FRAME); // рама справа
    box(ctx, [0.26, 0.04, 0.04], [x, y + 0.13, face + sign * 0.03], TRIM); // перемычка
  }
}

/** Ящики и бочки рядом со зданием. */
function clutter(ctx: Ctx, x: number, z: number, n: number): void {
  for (let k = 0; k < n; k++) {
    const dx = (k % 3) * 0.3;
    const dz = Math.floor(k / 3) * 0.3;
    box(ctx, [0.26, 0.26, 0.26], [x + dx, 0, z + dz], CRATE);
    box(ctx, [0.27, 0.03, 0.27], [x + dx, 0.25, z + dz], FRAME);
  }
  cyl(ctx, 0.12, 0.3, [x + 0.95, 0, z], FRAME, 10);
  cyl(ctx, 0.125, 0.04, [x + 0.95, 0.08, z], METAL, 10);
  cyl(ctx, 0.125, 0.04, [x + 0.95, 0.22, z], METAL, 10);
}

/** Карниз по периметру верхней кромки. */
function cornice(ctx: Ctx, w: number, d: number, y: number): void {
  box(ctx, [w + 0.1, 0.07, d + 0.1], [0, y, 0], TRIM);
}

/** Канат на кнехте. */
function rope(ctx: Ctx, x: number, z: number): void {
  box(ctx, [0.02, 0.02, 0.38], [x, 0.22, z], ROPE);
}

/**
 * Детали по видам. Здесь добавляется слой поверх базовой модели.
 * Координаты — от центра здания; высота — ctx.height.
 */
const DETAIL: Partial<Record<BuildingKind, (c: Ctx) => void>> = {
  townhall: (c) => {
    const h = c.height;
    cornice(c, c.along, c.across, h * 0.6);
    windowFrames(c, 0, h * 0.42, c.across / 2, 4, 0.5);
    windowFrames(c, 0, h * 0.72, c.across / 2, 4, 0.5);
    tiles(c, c.along * 0.9, c.across * 0.9, h * 0.78, h * 0.25, TILE_RED);
    clutter(c, c.along / 2 + 0.1, -c.across / 2 + 0.2, 3);
  },
  warehouse: (c) => {
    const h = c.height;
    tiles(c, c.along + 0.3, c.across + 0.2, h * 0.66, h * 0.3, TILE_BLUE);
    windowFrames(c, 0, h * 0.35, c.across / 2, 3, 0.45);
    box(c, [c.along * 0.7, 0.05, 0.05], [0, h * 0.5, c.across / 2 + 0.03], FRAME); // полоса ворот
    clutter(c, -c.along / 2 - 0.1, c.across / 2 + 0.25, 6);
    rope(c, c.along / 2 - 0.2, c.across / 2 + 0.3);
  },
  tavern: (c) => {
    const h = c.height;
    cornice(c, c.along, c.across, h * 0.62);
    windowFrames(c, -c.along / 4, h * 0.35, c.across / 2, 2, 0.4);
    windowFrames(c, c.along / 4, h * 0.35, c.across / 2, 2, 0.4);
    tiles(c, c.along, c.across, h * 0.66, h * 0.3, TILE_BLUE);
    clutter(c, -c.along / 2, c.across / 2 + 0.25, 3);
  },
  port: (c) => {
    // Сходни, канаты, ящики на настиле.
    const y = c.height * 0.72;
    for (let k = -2; k <= 2; k++) rope(c, c.along / 2 - 0.35, (k * c.across) / 5.6);
    clutter(c, -c.along / 2 + 0.25, c.across / 2 - 0.3, 4);
    box(c, [0.8, 0.05, 0.3], [c.along / 2 + 0.2, y, c.across / 4], FRAME); // сходни
  },
  shipyard: (c) => {
    const h = c.height;
    tiles(c, c.along + 0.3, c.across + 0.2, h * 0.9, h * 0.12, TILE_RED);
    clutter(c, c.along / 2 - 0.5, c.across / 2 - 0.2, 3);
  },
  admiralty: (c) => {
    const h = c.height;
    cornice(c, c.along, c.across, h * 0.6);
    windowFrames(c, 0, h * 0.4, c.across / 2, 3, 0.45);
    tiles(c, c.along * 0.9, c.across * 0.9, h * 0.68, h * 0.25, TILE_BLUE);
  },
  lighthouse: (c) => {
    const h = c.height;
    for (let k = 0; k < 6; k++) cyl(c, 0.48, 0.05, [0, h * (0.2 + k * 0.12), 0], TRIM, 14);
  },
  tower: (c) => {
    const h = c.height;
    for (let k = 0; k < 3; k++) box(c, [0.08, 0.2, 0.02], [0, h * (0.3 + k * 0.12), 0.45], FRAME);
  },
  battery: (c) => {
    clutter(c, c.along / 2 - 0.1, -c.across / 2 + 0.3, 3);
  },
  mortar: (c) => {
    clutter(c, c.along / 2 - 0.1, -c.across / 2 + 0.3, 2);
  },
  fort: (c) => {
    const h = c.height;
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.2;
      box(c, [0.12, 0.2, 0.12], [Math.cos(ang) * c.along * 0.42, h * 0.55, Math.sin(ang) * c.across * 0.42], STONE_LIGHT);
    }
  },
  decor_palm: () => {},
  decor_statue: () => {},
  decor_fountain: () => {},
  decor_lamp: () => {},
};

/**
 * Добавляет слой деталей к уже собранной модели. Возвращает массив созданных мешей,
 * которые надо слить вместе с основной моделью (или оставить отдельными).
 */
export function buildDetailParts(
  scene: Scene,
  name: string,
  kind: BuildingKind,
  along: number,
  across: number,
  height: number,
): Mesh[] {
  const fn = DETAIL[kind];
  if (!fn) return [];
  const parts: Mesh[] = [];
  const ctx: Ctx = {
    scene,
    name,
    along,
    across,
    height,
    parts,
    mats: new Map(),
    push: (m) => parts.push(m),
  };
  fn(ctx);
  return parts;
}
