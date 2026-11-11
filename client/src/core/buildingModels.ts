import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { BuildingKind } from "@buhta/shared/buildingKinds";
import { buildDetailParts } from "./detailPass";

/**
 * Процедурные 3D-модели зданий. Каждая модель собирается из простых мешей Babylon
 * и сливается в ОДИН меш с геометрией: выбор (pick), тени и каркас стройки работают
 * как у обычного блока.
 *
 * Система координат: центр футпринта в (0, 0), низ модели — y = 0. Водные здания
 * (порт, верфь) могут уходить свами ниже нуля — там вода.
 * Размер задаётся футпринтом (along — по X, across — по Z) и высотой здания.
 */

interface Part {
  mesh: Mesh;
  color: string;
  /** Светится: окна, фонари, огни. */
  glow?: boolean;
}

type Builder = (c: BuildCtx) => void;

class BuildCtx {
  readonly parts: Part[] = [];
  constructor(
    readonly scene: Scene,
    readonly name: string,
    readonly along: number,
    readonly across: number,
    readonly height: number,
  ) {}

  /** Коробка по центру: size [x, y, z], center [x, y, z]. */
  boxC(size: [number, number, number], center: [number, number, number], color: string, glow = false): void {
    const m = MeshBuilder.CreateBox(
      `${this.name}_p${this.parts.length}`,
      { width: size[0], height: size[1], depth: size[2] },
      this.scene,
    );
    m.position.set(center[0], center[1], center[2]);
    this.parts.push({ mesh: m, color, glow });
  }

  /** Коробка от нижней точки: center по X/Z, y — низ. */
  boxB(size: [number, number, number], at: [number, number, number], color: string, glow = false): void {
    this.boxC(size, [at[0], at[1] + size[1] / 2, at[2]], color, glow);
  }

  /** Вертикальный цилиндр, низ в at.y. */
  cyl(r: number, h: number, at: [number, number, number], color: string, tess = 12, rotY = 0): void {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_p${this.parts.length}`,
      { diameter: r * 2, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(at[0], at[1] + h / 2, at[2]);
    m.rotation.y = rotY;
    this.parts.push({ mesh: m, color });
  }

  /** Усечённый конус (башня маяка, ствол мортиры), низ в at.y. */
  cylT(rTop: number, rBottom: number, h: number, at: [number, number, number], color: string, tess = 14): void {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_p${this.parts.length}`,
      { diameterTop: rTop * 2, diameterBottom: rBottom * 2, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(at[0], at[1] + h / 2, at[2]);
    this.parts.push({ mesh: m, color });
  }

  /** Сфера. */
  sph(d: number, at: [number, number, number], color: string, glow = false): void {
    const m = MeshBuilder.CreateSphere(`${this.name}_p${this.parts.length}`, { diameter: d, segments: 8 }, this.scene);
    m.position.set(at[0], at[1], at[2]);
    this.parts.push({ mesh: m, color, glow });
  }

  /** Конус/пирамида, низ в at.y. */
  cone(d: number, h: number, at: [number, number, number], color: string, tess = 4, rotY = 0): void {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_p${this.parts.length}`,
      { diameterTop: 0, diameterBottom: d, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(at[0], at[1] + h / 2, at[2]);
    m.rotation.y = rotY;
    this.parts.push({ mesh: m, color });
  }

  /**
   * Зубцы по периметру прямоугольника (стены, башни). Ставятся с шагом step,
   * по X/Z краям в плоскости z = ±d/2 и x = ±w/2.
   */
  merlons(w: number, d: number, y: number, color: string, size = 0.16, step = 0.34): void {
    const nx = Math.max(2, Math.round(w / step));
    for (let k = 0; k < nx; k++) {
      const x = -w / 2 + (k + 0.5) * (w / nx);
      if (k % 2 === 1) continue;
      this.boxB([size, size * 1.5, size], [x, y, -d / 2 + size / 2], color);
      this.boxB([size, size * 1.5, size], [x, y, d / 2 - size / 2], color);
    }
    const nz = Math.max(2, Math.round(d / step));
    for (let k = 1; k < nz - 1; k++) {
      if (k % 2 === 1) continue;
      const z = -d / 2 + (k + 0.5) * (d / nz);
      this.boxB([size, size * 1.5, size], [-w / 2 + size / 2, y, z], color);
      this.boxB([size, size * 1.5, size], [w / 2 - size / 2, y, z], color);
    }
  }

  /** Ряд окон по стене z = ±face: рамка + светящееся стекло. */
  windows(count: number, y: number, face: number, width: number, s: number, lit = true): void {
    for (let k = 0; k < count; k++) {
      const x = -width / 2 + ((k + 0.5) * width) / count;
      this.boxB([s * 2.1, s * 2.7, 0.06], [x, y, face], STONE_DARK);
      this.boxB([s * 1.6, s * 2.1, 0.04], [x, y + s * 0.3, face + (face > 0 ? 0.03 : -0.03)], GLOW, lit);
      this.boxB([s * 2.5, s * 0.25, 0.16], [x, y - s * 0.2, face + (face > 0 ? 0.06 : -0.06)], STONE_LIGHT);
    }
  }

  /** Бочка: корпус и два обруча. */
  barrel(r: number, h: number, at: [number, number, number]): void {
    this.cyl(r, h, at, WOOD, 10);
    this.cyl(r * 1.06, h * 0.12, [at[0], at[1] + h * 0.2, at[2]], METAL, 10);
    this.cyl(r * 1.06, h * 0.12, [at[0], at[1] + h * 0.7, at[2]], METAL, 10);
  }

  /** Ящик с крышкой и рёбрами. */
  crate(s: number, at: [number, number, number]): void {
    this.boxB([s, s, s], at, WOOD_LIGHT);
    this.boxB([s * 1.02, s * 0.1, s * 1.02], [at[0], at[1] + s * 0.92, at[2]], WOOD_DARK);
    this.boxB([s * 0.1, s, s * 1.02], [at[0] + s * 0.32, at[1], at[2]], WOOD_DARK);
  }

  /** Флаг: древко и полотнище. */
  flag(x: number, y: number, z: number, poleH: number): void {
    this.cyl(0.035, poleH, [x, y, z], METAL_DARK, 6);
    this.boxB([0.42, 0.24, 0.02], [x + 0.22, y + poleH - 0.3, z], FLAG);
    this.boxB([0.42, 0.06, 0.022], [x + 0.22, y + poleH - 0.12, z], CREAM);
  }
}

// ---- палитра ----
const STONE = "#C9B79C";
const STONE_DARK = "#8F8270";
const STONE_LIGHT = "#DED3BD";
const CREAM = "#EFE3C6";
const PLASTER = "#E8DCC0";
const WOOD = "#8A6A4A";
const WOOD_LIGHT = "#A98559";
const WOOD_DARK = "#5E4630";
const ROOF_RED = "#C25B4A";
const ROOF_RED_DARK = "#9C4536";
const ROOF_BLUE = "#3E6E8E";
const ROOF_BLUE_DARK = "#2F556E";
const METAL = "#7D8B93";
const METAL_DARK = "#4F5A61";
const LEAF = "#3F7A3A";
const LEAF_DARK = "#2E5E2A";
const GLOW = "#FFD98A";
const WATER = "#8FD3E8";
const FLAG = "#C0392B";
const GOLD = "#D9A441";

/** Двускатная крыша: два ската и конёк. */
function gableRoof(
  c: BuildCtx,
  w: number,
  d: number,
  y: number,
  rise: number,
  color: string,
  ridge: string,
): void {
  const slope = Math.atan2(rise, d / 2);
  const len = Math.hypot(rise, d / 2);
  for (const sign of [-1, 1]) {
    const m = c.boxC([w, 0.09, len], [0, y + rise / 2, (sign * d) / 4], color);
    void m;
  }
  // Скаты поднимаем поворотом: две половины крыши.
  const parts = c.parts.slice(-2);
  parts.forEach((p, i) => {
    p.mesh.rotation.x = (i === 0 ? -1 : 1) * slope;
    p.mesh.position.y = y + rise / 2;
  });
  c.boxB([w * 1.02, 0.1, 0.12], [0, y + rise, 0], ridge);
}

// ---- модели ----

/** Ратуша: каменный двухэтажный дом с рустованным цоколем, окнами, портиком и шпилем. */
const townhall: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const baseY = 0.16;
  const bodyH = h * 0.6;

  c.boxB([a + 0.16, 0.16, w + 0.16], [0, 0, 0], STONE_DARK);
  // Ступени к входу
  for (let s = 0; s < 3; s++) {
    c.boxB([1.1 - s * 0.16, 0.07, 0.16], [0, 0.05 * s, w / 2 + 0.1 + s * 0.1], STONE_LIGHT);
  }

  c.boxB([a - 0.06, bodyH, w - 0.06], [0, baseY, 0], STONE);
  // Угловые русты
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.boxB([0.2, bodyH, 0.2], [sx * (a / 2 - 0.16), baseY, sz * (w / 2 - 0.16)], STONE_LIGHT);
    }
  }
  // Межэтажный пояс
  c.boxB([a - 0.02, 0.1, w - 0.02], [0, baseY + bodyH * 0.52, 0], STONE_LIGHT);

  // Окна первого и второго этажа
  c.windows(3, baseY + bodyH * 0.26, w / 2 - 0.01, a * 0.62, 0.15);
  c.windows(3, baseY + bodyH * 0.72, w / 2 - 0.01, a * 0.62, 0.15);
  c.windows(2, baseY + bodyH * 0.26, -w / 2 + 0.01, a * 0.5, 0.15);

  // Дверь с портиком
  c.boxB([0.62, bodyH * 0.42, 0.08], [0, baseY, w / 2 - 0.02], WOOD_DARK);
  c.boxB([0.86, 0.1, 0.2], [0, baseY + bodyH * 0.42, w / 2 + 0.06], STONE_LIGHT);
  for (const sx of [-0.5, 0.5]) {
    c.cyl(0.09, bodyH * 0.4, [sx * 0.9, baseY, w / 2 + 0.12], CREAM, 10);
    c.boxB([0.22, 0.08, 0.22], [sx * 0.9, baseY + bodyH * 0.4, w / 2 + 0.12], STONE_LIGHT);
  }

  // Верхний этаж-надстройка
  const upY = baseY + bodyH;
  c.boxB([a - 0.5, h * 0.16, w - 0.5], [0, upY, 0], PLASTER);
  c.windows(2, upY + h * 0.06, (w - 0.5) / 2 + 0.01, (a - 0.5) * 0.6, 0.11);
  // Карниз
  c.boxB([a + 0.1, 0.12, w + 0.1], [0, upY + h * 0.16, 0], CREAM);

  // Крыша-пирамида с рёбрами
  const roofY = upY + h * 0.28;
  c.cone(Math.max(a, w) * 0.72, h * 0.22, [0, roofY, 0], ROOF_RED, 4, Math.PI / 4);
  c.boxB([a * 0.5, 0.06, 0.06], [0, roofY + h * 0.2, 0], ROOF_RED_DARK);

  // Купол-фонарь, шпиль и флаг
  const spireY = roofY + h * 0.2;
  c.cyl(0.16, h * 0.08, [0, spireY, 0], CREAM, 10);
  c.cone(0.42, h * 0.1, [0, spireY + h * 0.08, 0], ROOF_BLUE, 8);
  c.flag(0, spireY + h * 0.18, 0, 0.7);
};

/** Склад: фахверковый амбар с двумя скатами, грузовым люком, бочками и ящиками. */
const warehouse: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const bodyH = h * 0.66;

  c.boxB([a + 0.1, 0.1, w + 0.1], [0, 0, 0], STONE_DARK);
  c.boxB([a, bodyH, w], [0, 0.1, 0], PLASTER);
  // Фахверк: стойки и раскосы
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.boxB([0.12, bodyH, 0.12], [sx * (a / 2 - 0.06), 0.1, sz * (w / 2 - 0.06)], WOOD_DARK);
    }
  }
  for (let k = 1; k < 3; k++) {
    c.boxB([0.1, bodyH, 0.1], [-a / 2 + (a * k) / 3, 0.1, w / 2 - 0.06], WOOD_DARK);
  }
  c.boxB([a, 0.1, w], [0, 0.1 + bodyH * 0.5, 0], WOOD_DARK);

  // Грузовой люк и балка с блоком
  c.boxB([0.7, 0.6, 0.06], [0, bodyH * 0.55, w / 2 + 0.02], WOOD_DARK);
  c.boxB([0.9, 0.08, 0.5], [0, bodyH * 0.92, w / 2 + 0.2], WOOD);
  c.cyl(0.03, 0.5, [0, bodyH * 0.66, w / 2 + 0.4], METAL_DARK, 6);
  c.sph(0.12, [0, bodyH * 0.64, w / 2 + 0.4], METAL);

  // Двускатная крыша с черепичными рёбрами
  const y = 0.1 + bodyH;
  gableRoof(c, a + 0.3, w + 0.2, y, h * 0.3, ROOF_BLUE, ROOF_BLUE_DARK);
  for (let k = -2; k <= 2; k++) {
    c.boxB([a + 0.32, 0.05, 0.05], [0, y + h * 0.28, k * (w * 0.16)], ROOF_BLUE_DARK);
  }

  // Припасы у стены
  c.crate(0.34, [-a / 2 + 0.28, 0.1, w / 2 + 0.24]);
  c.crate(0.28, [-a / 2 + 0.66, 0.1, w / 2 + 0.2]);
  c.barrel(0.15, 0.36, [a / 2 - 0.3, 0.1, w / 2 + 0.26]);
};

/** Маяк: сужающаяся башня с красными полосами, балконом, фонарём и шпилем. */
const lighthouse: Builder = (c) => {
  const h = c.height;
  const baseH = h * 0.1;
  c.cylT(0.46, 0.56, baseH, [0, 0, 0], STONE_DARK, 16);
  c.cylT(0.3, 0.46, h * 0.55, [0, baseH, 0], "#F4F1EA", 16);
  c.cylT(0.31, 0.32, h * 0.09, [0, baseH + h * 0.2, 0], ROOF_RED, 16);
  c.cylT(0.29, 0.3, h * 0.09, [0, baseH + h * 0.4, 0], ROOF_RED, 16);
  // Балкон с ограждением
  const galY = baseH + h * 0.55;
  c.cylT(0.44, 0.44, 0.1, [0, galY, 0], STONE_LIGHT, 16);
  for (let k = 0; k < 10; k++) {
    const ang = (k / 10) * Math.PI * 2;
    c.cyl(0.02, 0.2, [Math.cos(ang) * 0.4, galY + 0.1, Math.sin(ang) * 0.4], METAL_DARK, 5);
  }
  c.cylT(0.44, 0.44, 0.04, [0, galY + 0.3, 0], METAL, 16);
  // Фонарная комната
  c.cylT(0.24, 0.26, h * 0.09, [0, galY + 0.1, 0], STONE_LIGHT, 12);
  for (let k = 0; k < 6; k++) {
    const ang = (k / 6) * Math.PI * 2;
    c.boxB([0.04, h * 0.09, 0.04], [Math.cos(ang) * 0.25, galY + 0.1, Math.sin(ang) * 0.25], METAL_DARK);
  }
  c.cone(0.68, h * 0.1, [0, galY + 0.1 + h * 0.09, 0], ROOF_RED, 12);
  c.sph(0.1, [0, galY + 0.28 + h * 0.09, 0], GOLD);
};

/** Порт: настил на сваях, пирс, кнехты, краны-укосины, грузы и фонарь. */
const port: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const deckY = h * 0.72;
  const deckH = 0.16;
  const dw = w - 0.12;
  const dl = a - 0.12;

  // Настил из досок
  c.boxB([dl, deckH, dw], [0, deckY - deckH, 0], WOOD);
  for (let k = -2; k <= 2; k++) {
    c.boxB([dl, 0.03, 0.06], [0, deckY - deckH + 0.01, (k * dw) / 5.6], WOOD_DARK);
  }
  // Сваи: уходят в воду
  for (const x of [-dl / 2 + 0.16, -dl / 6, dl / 6, dl / 2 - 0.16]) {
    for (const z of [-dw / 2 + 0.14, dw / 2 - 0.14]) {
      c.boxB([0.14, 2.6, 0.14], [x, deckY - deckH - 2.4, z], WOOD_DARK);
    }
  }
  // Пирс в море
  c.boxB([0.9, deckH, Math.min(dw, 0.86)], [dl / 2 + 0.42, deckY - deckH, 0], WOOD);
  for (const z of [-0.32, 0.32]) {
    c.boxB([0.12, 2.0, 0.12], [dl / 2 + 0.82, deckY - deckH - 1.8, z], WOOD_DARK);
  }
  // Кнехты
  for (const z of [-dw / 3, dw / 3]) {
    c.cyl(0.07, 0.2, [dl / 2 - 0.22, deckY, z], STONE_LIGHT, 8);
    c.cyl(0.1, 0.05, [dl / 2 - 0.22, deckY + 0.2, z], METAL_DARK, 8);
  }
  // Грузы на настиле
  c.crate(0.26, [-dl / 2 + 0.3, deckY, -dw / 4]);
  c.crate(0.2, [-dl / 2 + 0.62, deckY, -dw / 4 + 0.06]);
  c.barrel(0.12, 0.28, [-dl / 2 + 0.3, deckY, dw / 4]);
  // Кран-укосина с тросом
  c.boxB([0.09, 0.85, 0.09], [dl / 2 - 0.5, deckY, -dw / 2 + 0.2], WOOD_DARK);
  c.boxB([0.55, 0.07, 0.07], [dl / 2 - 0.24, deckY + 0.8, -dw / 2 + 0.2], WOOD_DARK);
  c.cyl(0.015, 0.42, [dl / 2 - 0.02, deckY + 0.42, -dw / 2 + 0.2], METAL_DARK, 4);
  // Фонарь
  c.cyl(0.05, 0.6, [-dl / 2 + 0.18, deckY, dw / 2 - 0.18], METAL_DARK, 6);
  c.boxB([0.16, 0.18, 0.16], [-dl / 2 + 0.18, deckY + 0.6, dw / 2 - 0.18], "#F7E7B8");
};

/** Верфь: стапель с рельсами, строящийся корпус, навес на опорах и кран. */
const shipyard: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const deckY = h * 0.62;
  const deckH = 0.16;
  const dw = w - 0.12;
  const dl = a - 0.12;

  c.boxB([dl, deckH, dw], [0, deckY - deckH, 0], WOOD);
  for (let k = -2; k <= 2; k++) {
    c.boxB([dl, 0.03, 0.06], [0, deckY - deckH + 0.01, (k * dw) / 5.6], WOOD_DARK);
  }
  for (const x of [-dl / 2 + 0.16, -dl / 6, dl / 6, dl / 2 - 0.16]) {
    for (const z of [-dw / 2 + 0.14, dw / 2 - 0.14]) {
      c.boxB([0.14, 2.4, 0.14], [x, deckY - deckH - 2.2, z], WOOD_DARK);
    }
  }
  // Стапельные рельсы
  for (const z of [-0.18, 0.18]) {
    c.boxB([dl * 0.9, 0.05, 0.06], [0, deckY, z], METAL_DARK);
  }
  // Строящийся корпус: днище, борта, нос
  c.boxB([1.0, 0.16, 0.42], [0.05, deckY + 0.05, 0], WOOD_LIGHT);
  c.boxB([0.9, 0.14, 0.06], [0.05, deckY + 0.2, -0.2], WOOD);
  c.boxB([0.9, 0.14, 0.06], [0.05, deckY + 0.2, 0.2], WOOD);
  c.cone(0.34, 0.34, [0.62, deckY + 0.05, 0], WOOD_LIGHT, 8, Math.PI / 2);

  // Навес: опоры и скатная крыша
  const postH = h * 0.5;
  for (const x of [-dl / 2 + 0.2, dl / 2 - 0.2]) {
    for (const z of [-dw / 2 + 0.16, dw / 2 - 0.16]) {
      c.boxB([0.14, postH, 0.14], [x, deckY, z], WOOD_DARK);
    }
  }
  const roofY = deckY + postH;
  gableRoof(c, dl + 0.24, dw + 0.16, roofY, h * 0.22, ROOF_RED, ROOF_RED_DARK);
  // Стропила
  for (let k = -2; k <= 2; k++) {
    c.boxB([0.06, 0.06, dw + 0.1], [k * (dl / 5), roofY + 0.01, 0], WOOD_DARK);
  }
  // Кран: стойка, стрела, трос
  c.boxB([0.12, h * 0.75, 0.12], [dl / 2 - 0.12, deckY, 0], METAL_DARK);
  c.boxB([0.8, 0.1, 0.1], [dl / 2 + 0.24, deckY + h * 0.72, 0], METAL_DARK);
  c.cyl(0.015, 0.5, [dl / 2 + 0.6, deckY + h * 0.24, 0], METAL_DARK, 4);
  c.sph(0.1, [dl / 2 + 0.6, deckY + h * 0.22, 0], METAL);
  c.barrel(0.12, 0.28, [-dl / 2 + 0.3, deckY, dw / 2 - 0.3]);
};

/** Таверна: фахверковый дом с черепичной крышей, трубой, вывеской и бочками. */
const tavern: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const bodyH = h * 0.58;

  c.boxB([a + 0.08, 0.1, w + 0.08], [0, 0, 0], STONE_DARK);
  c.boxB([a, bodyH, w], [0, 0.1, 0], PLASTER);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.boxB([0.12, bodyH, 0.12], [sx * (a / 2 - 0.06), 0.1, sz * (w / 2 - 0.06)], WOOD_DARK);
    }
  }
  c.boxB([a, 0.09, w], [0, 0.1 + bodyH * 0.55, 0], WOOD_DARK);
  // Дверь и тёплые окна
  c.boxB([0.42, bodyH * 0.5, 0.07], [-a * 0.22, 0.1, w / 2 - 0.02], WOOD_DARK);
  c.boxB([0.34, bodyH * 0.34, 0.05], [a * 0.2, 0.1 + bodyH * 0.16, w / 2 + 0.02], "#F7E7B8");
  c.boxB([0.46, bodyH * 0.08, 0.16], [a * 0.2, 0.1 + bodyH * 0.5, w / 2 + 0.05], WOOD_DARK);
  c.boxB([0.34, bodyH * 0.3, 0.05], [-a * 0.28, 0.1 + bodyH * 0.6, w / 2 + 0.02], "#F7E7B8");

  // Крыша + черепица
  const y = 0.1 + bodyH;
  gableRoof(c, a + 0.26, w + 0.24, y, h * 0.32, ROOF_RED, ROOF_RED_DARK);
  for (let k = -2; k <= 2; k++) {
    c.boxB([a + 0.28, 0.04, 0.04], [0, y + h * 0.3, k * (w * 0.18)], ROOF_RED_DARK);
  }
  // Труба с дымником
  c.boxB([0.22, h * 0.24, 0.22], [a * 0.3, y + h * 0.16, -w * 0.18], STONE_DARK);
  c.boxB([0.28, 0.06, 0.28], [a * 0.3, y + h * 0.4, -w * 0.18], STONE_LIGHT);

  // Вывеска на кронштейне
  c.boxB([0.06, 0.06, 0.36], [a / 2 - 0.05, y - 0.02, w * 0.2], WOOD_DARK);
  c.boxB([0.06, 0.28, 0.34], [a / 2 + 0.12, y - 0.34, w * 0.2], GOLD);
  c.sph(0.06, [a / 2 + 0.12, y - 0.2, w * 0.2], GOLD);

  // Бочки и лавка у входа
  c.barrel(0.13, 0.3, [-a / 2 + 0.16, 0.1, w / 2 + 0.22]);
  c.barrel(0.12, 0.26, [-a / 2 + 0.44, 0.1, w / 2 + 0.26]);
  c.boxB([0.5, 0.06, 0.18], [0, 0.34, w / 2 + 0.24], WOOD);
};

/** Адмиралтейство: каменный корпус с портиком из колонн, фронтоном и флагом. */
const admiralty: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const bodyH = h * 0.62;

  c.boxB([a + 0.12, 0.14, w + 0.12], [0, 0, 0], STONE_DARK);
  c.boxB([a - 0.06, bodyH, w - 0.06], [0, 0.14, 0], STONE);
  c.boxB([a - 0.02, 0.09, w - 0.02], [0, 0.14 + bodyH * 0.55, 0], STONE_LIGHT);

  // Портик: четыре колонны с базами и капителями
  for (let k = 0; k < 4; k++) {
    const x = -a * 0.36 + (k * a * 0.72) / 3;
    c.cyl(0.075, bodyH * 0.8, [x, 0.14, w / 2 + 0.1], CREAM, 10);
    c.boxB([0.18, 0.05, 0.18], [x, 0.14, w / 2 + 0.1], STONE_LIGHT);
    c.boxB([0.19, 0.05, 0.19], [x, 0.14 + bodyH * 0.8, w / 2 + 0.1], STONE_LIGHT);
  }
  c.boxB([a * 0.9, 0.1, 0.24], [0, 0.14 + bodyH * 0.86, w / 2 + 0.08], CREAM);

  // Фронтон
  c.cone(a * 0.74, h * 0.14, [0, 0.14 + bodyH * 0.94, w / 2 - 0.02], CREAM, 4, Math.PI / 4);

  // Окна
  c.windows(3, 0.14 + bodyH * 0.72, -w / 2 + 0.01, a * 0.6, 0.13);
  // Крыша
  const y = 0.14 + bodyH;
  gableRoof(c, a + 0.2, w + 0.16, y, h * 0.2, ROOF_BLUE, ROOF_BLUE_DARK);
  // Флаг над фронтоном
  c.flag(0, y + h * 0.22, -w * 0.3, 0.9);
};

/** Башня: круглая каменная башня с бойницами, деревянным навесом и флагом. */
const tower: Builder = (c) => {
  const h = c.height;
  c.cylT(0.4, 0.5, h * 0.2, [0, 0, 0], STONE_DARK, 14);
  c.cylT(0.34, 0.4, h * 0.5, [0, h * 0.2, 0], STONE, 14);
  // Каменные пояса
  c.cylT(0.37, 0.37, 0.07, [0, h * 0.4, 0], STONE_LIGHT, 14);
  c.cylT(0.35, 0.35, 0.07, [0, h * 0.26, 0], STONE_LIGHT, 14);
  // Бойницы
  for (let k = 0; k < 4; k++) {
    const ang = (k / 4) * Math.PI * 2 + 0.4;
    c.boxB([0.07, 0.2, 0.07], [Math.cos(ang) * 0.33, h * 0.45, Math.sin(ang) * 0.33], METAL_DARK);
  }
  // Смотровая площадка с навесом и ограждением
  const topY = h * 0.7;
  c.cylT(0.44, 0.44, 0.1, [0, topY, 0], STONE);
  for (let k = 0; k < 8; k++) {
    const ang = (k / 8) * Math.PI * 2;
    c.boxB([0.1, 0.22, 0.1], [Math.cos(ang) * 0.38, topY + 0.1, Math.sin(ang) * 0.38], STONE_LIGHT);
  }
  c.cone(0.82, h * 0.16, [0, topY + 0.1, 0], ROOF_RED, 10);
  // Флаг
  c.flag(0, topY + 0.1 + h * 0.16, 0, 0.5);
};

/** Пушечная батарея: каменный бастион с зубцами, две пушки на лафетах и ядра. */
const battery: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const wallY = h * 0.55;

  c.boxB([a + 0.08, 0.12, w + 0.08], [0, 0, 0], STONE_DARK);
  c.boxB([a, wallY, w], [0, 0.12, 0], STONE);
  c.merlons(a, w, 0.12 + wallY, STONE_LIGHT, 0.16, 0.4);
  // Кладка: горизонтальные швы
  for (let k = 1; k < 3; k++) {
    c.boxB([a + 0.02, 0.03, w + 0.02], [0, 0.12 + (wallY * k) / 3, 0], STONE_DARK);
  }

  // Пушки на лафетах, смотрят в море (+Z)
  for (const x of [-a * 0.22, a * 0.22]) {
    c.boxB([0.26, 0.14, 0.4], [x, 0.12 + wallY, w * 0.18], WOOD_DARK);
    c.boxB([0.2, 0.06, 0.12], [x, 0.12 + wallY - 0.06, w * 0.18], WOOD);
    // Ствол
    const barrel = MeshBuilder.CreateCylinder(
      `${c.name}_p${c.parts.length}`,
      { diameter: 0.13, height: 0.52, tessellation: 10 },
      c.scene,
    );
    barrel.position.set(x, 0.2 + wallY, w * 0.32);
    barrel.rotation.x = Math.PI / 2 - 0.12;
    c.parts.push({ mesh: barrel, color: METAL_DARK });
    c.sph(0.11, [x, 0.2 + wallY, w * 0.32 + 0.26], METAL);
  }
  // Пирамида ядер
  for (let k = 0; k < 4; k++) {
    c.sph(0.09, [a * 0.38 + (k % 2) * 0.1, 0.12 + wallY + 0.05 + Math.floor(k / 2) * 0.08, -w * 0.3], METAL_DARK);
  }
  // Флаг
  c.flag(-a * 0.4, 0.12 + wallY, -w * 0.4, 0.5);
};

/** Мортира: каменный дворик с чашей, стволом вверх и пирамидой ядер. */
const mortar: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const baseY = h * 0.34;

  c.boxB([a + 0.06, 0.12, w + 0.06], [0, 0, 0], STONE_DARK);
  c.boxB([a, baseY, w], [0, 0.12, 0], STONE);
  c.merlons(a, w, 0.12 + baseY, STONE_LIGHT, 0.14, 0.42);
  // Чаша-основание
  c.cylT(0.34, 0.42, 0.14, [0, 0.12 + baseY, 0], METAL_DARK, 14);
  // Ствол, наклонённый вверх
  const tube = MeshBuilder.CreateCylinder(
    `${c.name}_p${c.parts.length}`,
    { diameterTop: 0.3, diameterBottom: 0.36, height: h * 0.52, tessellation: 14 },
    c.scene,
  );
  tube.position.set(0, 0.12 + baseY + 0.14 + h * 0.22, 0);
  tube.rotation.x = 0.16;
  c.parts.push({ mesh: tube, color: METAL });
  // Обручи
  c.cylT(0.18, 0.18, 0.05, [0, 0.12 + baseY + 0.2, 0], METAL_DARK, 14);
  c.cylT(0.17, 0.17, 0.05, [0, 0.12 + baseY + 0.36, 0], METAL_DARK, 14);
  // Ядра
  for (let k = 0; k < 3; k++) {
    c.sph(0.1, [-a * 0.32 + (k % 2) * 0.11, 0.17 + baseY, w * 0.32 - Math.floor(k / 2) * 0.1], METAL_DARK);
  }
  c.barrel(0.11, 0.26, [a * 0.32, 0.12 + baseY, w * 0.3]);
};

/** Форт: каменные стены с четырьмя бастионами, воротами, пушками и флагом. */
const fort: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const wallH = h * 0.5;
  const t = 0.26;

  c.boxB([a + 0.06, 0.12, w + 0.06], [0, 0, 0], STONE_DARK);
  // Внутренний двор песчаный
  c.boxB([a - t * 2, 0.14, w - t * 2], [0, 0.02, 0], STONE_LIGHT);
  // Стены по периметру
  c.boxB([a, wallH, t], [0, 0.12, -w / 2 + t / 2], STONE);
  c.boxB([a, wallH, t], [0, 0.12, w / 2 - t / 2], STONE);
  c.boxB([t, wallH, w - t * 2], [-a / 2 + t / 2, 0.12, 0], STONE);
  c.boxB([t, wallH, w - t * 2], [a / 2 - t / 2, 0.12, 0], STONE);
  // Зубцы по стенам
  c.merlons(a, w, 0.12 + wallH, STONE_LIGHT, 0.15, 0.38);
  c.merlons(a - t * 2, w - t * 2, 0.12 + wallH, STONE_LIGHT, 0.12, 0.42);

  // Угловые бастионы с шатрами
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (a / 2 - 0.18);
      const z = sz * (w / 2 - 0.18);
      c.cylT(0.24, 0.28, h * 0.72, [x, 0.12, z], STONE_DARK, 10);
      c.cylT(0.3, 0.3, 0.08, [x, 0.12 + h * 0.72, z], STONE_LIGHT, 10);
      c.cone(0.62, h * 0.16, [x, 0.12 + h * 0.8, z], ROOF_RED, 8);
    }
  }

  // Ворота с аркой и решёткой
  c.boxB([0.7, wallH * 0.7, 0.1], [0, 0.12, w / 2 - t / 2], WOOD_DARK);
  for (let k = -1; k <= 1; k++) {
    c.boxB([0.05, wallH * 0.62, 0.02], [k * 0.2, 0.16, w / 2 - t / 2 + 0.06], METAL_DARK);
  }
  c.boxB([0.9, 0.1, 0.34], [0, 0.12 + wallH * 0.7, w / 2 - t / 2], STONE_LIGHT);

  // Пушки во дворе
  for (const sx of [-1, 1]) {
    const x = sx * a * 0.26;
    c.boxB([0.22, 0.12, 0.34], [x, 0.12, -w * 0.2], WOOD_DARK);
    const barrel = MeshBuilder.CreateCylinder(
      `${c.name}_p${c.parts.length}`,
      { diameter: 0.11, height: 0.44, tessellation: 10 },
      c.scene,
    );
    barrel.position.set(x, 0.25, -w * 0.2 + 0.2);
    barrel.rotation.x = Math.PI / 2 - 0.1;
    c.parts.push({ mesh: barrel, color: METAL_DARK });
  }

  // Флаг над цитаделью
  c.boxB([0.5, h * 0.22, 0.5], [0, 0.12, 0], STONE);
  c.flag(0, 0.12 + h * 0.22, 0, 1.0);
};

/** Пальма: сегментированный ствол, веер листьев и кокосы. */
const decorPalm: Builder = (c) => {
  const h = c.height;
  const segs = 5;
  for (let k = 0; k < segs; k++) {
    const y = (h * 0.72 * k) / segs;
    const lean = 0.03 * k;
    c.cylT(0.075 - k * 0.005, 0.085 - k * 0.005, (h * 0.72) / segs, [lean, y, 0], k % 2 ? WOOD : WOOD_LIGHT, 8);
  }
  const topY = h * 0.72;
  for (let k = 0; k < 7; k++) {
    const ang = (k / 7) * Math.PI * 2;
    const frond = MeshBuilder.CreateBox(
      `${c.name}_p${c.parts.length}`,
      { width: 0.62, height: 0.04, depth: 0.16 },
      c.scene,
    );
    frond.position.set(Math.cos(ang) * 0.28, topY + 0.04, Math.sin(ang) * 0.28);
    frond.rotation.y = -ang;
    frond.rotation.z = -0.28;
    c.parts.push({ mesh: frond, color: k % 2 ? LEAF : LEAF_DARK });
  }
  for (let k = 0; k < 3; k++) {
    const ang = (k / 3) * Math.PI * 2;
    c.sph(0.1, [Math.cos(ang) * 0.1, topY - 0.06, Math.sin(ang) * 0.1], "#6B4A2A");
  }
};

/** Статуя: двухступенчатый пьедестал, фигура и табличка. */
const decorStatue: Builder = (c) => {
  const h = c.height;
  c.boxB([0.78, 0.1, 0.78], [0, 0, 0], STONE_DARK);
  c.boxB([0.62, 0.08, 0.62], [0, 0.1, 0], STONE_LIGHT);
  c.boxB([0.44, h * 0.3, 0.44], [0, 0.18, 0], STONE);
  c.boxB([0.3, 0.06, 0.02], [0, 0.24, 0.23], GOLD);
  // Фигура
  c.cyl(0.11, h * 0.34, [0, 0.18 + h * 0.3, 0], CREAM, 10);
  c.sph(0.15, [0, 0.18 + h * 0.3 + h * 0.34 + 0.06, 0], CREAM);
  c.boxB([0.06, h * 0.2, 0.06], [0.1, 0.18 + h * 0.3 + h * 0.1, 0.04], CREAM);
};

/** Фонтан: круглый бассейн, вода, колонна с чашей и струи. */
const decorFountain: Builder = (c) => {
  const h = c.height;
  c.cylT(0.44, 0.46, 0.12, [0, 0, 0], STONE_DARK, 16);
  c.cylT(0.4, 0.4, 0.26, [0, 0.12, 0], STONE, 16);
  c.cylT(0.34, 0.34, 0.04, [0, 0.3, 0], WATER, 16);
  c.cyl(0.09, h * 0.4, [0, 0.3, 0], STONE_LIGHT, 10);
  c.cylT(0.24, 0.16, 0.08, [0, 0.3 + h * 0.4, 0], STONE_LIGHT, 12);
  c.cylT(0.2, 0.2, 0.03, [0, 0.34 + h * 0.4, 0], WATER, 12);
  // Струи
  for (let k = 0; k < 4; k++) {
    const ang = (k / 4) * Math.PI * 2;
    c.cyl(0.015, 0.16, [Math.cos(ang) * 0.06, 0.36 + h * 0.4, Math.sin(ang) * 0.06], WATER, 4);
  }
  c.sph(0.09, [0, 0.34 + h * 0.4 + 0.16, 0], WATER);
};

const decorLamp: Builder = (c) => {
  const h = c.height;
  const IRON = METAL_DARK;
  // Чугунная база с двумя ступенями
  c.cyl(0.26, 0.1, [0, 0, 0], STONE_DARK, 12);
  c.cyl(0.2, 0.08, [0, 0.1, 0], STONE, 12);
  // Стойка: нижняя часть толще, верхняя тоньше
  c.cylT(0.11, 0.06, h * 0.6, [0, 0.18, 0], IRON, 10);
  c.cylT(0.06, 0.05, h * 0.2, [0, 0.18 + h * 0.6, 0], IRON, 10);
  // Кольца-венцы по стойке
  for (const y of [0.4, 1.0, 1.5]) c.cyl(0.13, 0.05, [0, y, 0], IRON, 12);
  // Площадка под фонарём
  const top = 0.18 + h * 0.8;
  c.cyl(0.16, 0.05, [0, top, 0], IRON, 12);
  // Четырёхгранный фонарь: стеклянная колба (тёплые стёкла без свечения ореола)
  c.boxB([0.26, 0.34, 0.26], [0, top + 0.05, 0], "#F7E7B8");
  // Рамки по углам фонаря
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    c.boxB([0.03, 0.36, 0.03], [sx * 0.135, top + 0.05, sz * 0.135], IRON);
  }
  // Пирамидальная крыша и шар-навершие
  c.cone(0.42, 0.2, [0, top + 0.39, 0], IRON, 4, Math.PI / 4);
  c.sph(0.07, [0, top + 0.66, 0], IRON);
};

const BUILDERS: Partial<Record<BuildingKind, Builder>> = {
  townhall,
  warehouse,
  lighthouse,
  shipyard,
  tavern,
  port,
  tower,
  battery,
  mortar,
  admiralty,
  fort,
  decor_palm: decorPalm,
  decor_statue: decorStatue,
  decor_fountain: decorFountain,
  decor_lamp: decorLamp,
};

/** Светящиеся материалы (окна, фонари) одного цвета на сцену: их яркость меняется ночью. */
const glowByScene = new WeakMap<Scene, Map<string, StandardMaterial>>();

function glowMaterial(scene: Scene, hex: string): StandardMaterial {
  let byColor = glowByScene.get(scene);
  if (!byColor) {
    byColor = new Map();
    glowByScene.set(scene, byColor);
  }
  let m = byColor.get(hex);
  if (!m) {
    m = new StandardMaterial(`glow_${hex.slice(1)}`, scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor = Color3.Black();
    // Свечение: emissive растёт ночью (см. setWindowGlow), днём окна обычного цвета.
    m.emissiveColor = Color3.Black();
    m.metadata = { base: hex };
    byColor.set(hex, m);
  }
  return m;
}

/** Яркость окон: днём едва заметно, ночью ярко. n — nightMix (0..1). */
export function setNightGlow(scene: Scene, n: number): void {
  const byColor = glowByScene.get(scene);
  if (!byColor) return;
  const k = Math.min(1, Math.max(0, n));
  for (const m of byColor.values()) {
    // Тёплый свет окна ночью: не цвет стекла, а жёлтое свечение.
    m.emissiveColor = new Color3(1, 0.6, 0.28).scale(0.6 * k);
  }
}

function materialFor(scene: Scene, name: string, hex: string, glow = false): StandardMaterial {
  if (glow) return glowMaterial(scene, hex);
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = Color3.Black();
  return m;
}

/** Иконка над входом: что это за здание, видно издалека. */
const SIGN_ICON: Partial<Record<BuildingKind, string>> = {
  townhall: "crown",
  warehouse: "crate",
  tavern: "mug",
  shipyard: "anchor",
  port: "anchor",
  admiralty: "flag",
  fort: "shield",
  battery: "cannon",
  mortar: "cannon",
};

const signByScene = new WeakMap<Scene, Map<string, StandardMaterial>>();

function drawIcon(ctx: CanvasRenderingContext2D, icon: string): void {
  const cream = "#EFE3C6";
  ctx.fillStyle = cream;
  ctx.strokeStyle = cream;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  if (icon === "crate") {
    ctx.fillRect(38, 46, 52, 42);
    ctx.fillStyle = "#3B2A1A";
    ctx.fillRect(44, 52, 40, 4);
    ctx.fillRect(44, 74, 40, 4);
  } else if (icon === "mug") {
    ctx.fillRect(40, 48, 36, 46);
    ctx.beginPath();
    ctx.arc(80, 70, 12, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.fillStyle = "#3B2A1A";
    ctx.fillRect(40, 48, 36, 8);
  } else if (icon === "anchor") {
    ctx.beginPath();
    ctx.arc(64, 42, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(64, 50);
    ctx.lineTo(64, 98);
    ctx.moveTo(46, 60);
    ctx.lineTo(82, 60);
    ctx.moveTo(40, 84);
    ctx.arc(64, 84, 24, Math.PI * 0.12, Math.PI * 0.88);
    ctx.stroke();
  } else if (icon === "flag") {
    ctx.beginPath();
    ctx.moveTo(46, 30);
    ctx.lineTo(46, 104);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(46, 34);
    ctx.lineTo(92, 50);
    ctx.lineTo(46, 66);
    ctx.fill();
  } else if (icon === "crown") {
    ctx.beginPath();
    ctx.moveTo(38, 84);
    ctx.lineTo(44, 46);
    ctx.lineTo(58, 66);
    ctx.lineTo(64, 40);
    ctx.lineTo(70, 66);
    ctx.lineTo(84, 46);
    ctx.lineTo(90, 84);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(38, 84, 52, 12);
  } else if (icon === "shield") {
    ctx.beginPath();
    ctx.moveTo(64, 30);
    ctx.lineTo(92, 42);
    ctx.lineTo(88, 74);
    ctx.quadraticCurveTo(80, 96, 64, 102);
    ctx.quadraticCurveTo(48, 96, 40, 74);
    ctx.lineTo(36, 42);
    ctx.closePath();
    ctx.fill();
  } else if (icon === "cannon") {
    ctx.fillRect(34, 56, 58, 14);
    ctx.fillRect(84, 52, 10, 22);
    ctx.beginPath();
    ctx.arc(52, 84, 14, 0, Math.PI * 2);
    ctx.fill();
  }
}

function signMaterial(scene: Scene, icon: string): StandardMaterial {
  let byIcon = signByScene.get(scene);
  if (!byIcon) {
    byIcon = new Map();
    signByScene.set(scene, byIcon);
  }
  let m = byIcon.get(icon);
  if (!m) {
    const tex = new DynamicTexture(`sign_${icon}`, { width: 128, height: 128 }, scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = "#3B2A1A";
    ctx.fillRect(6, 6, 116, 116);
    ctx.strokeStyle = "#C9A063";
    ctx.lineWidth = 6;
    ctx.strokeRect(9, 9, 110, 110);
    drawIcon(ctx, icon);
    tex.update();
    m = new StandardMaterial(`signMat_${icon}`, scene);
    m.diffuseTexture = tex;
    m.emissiveTexture = tex;
    m.disableLighting = true;
    m.backFaceCulling = false;
    m.useAlphaFromDiffuseTexture = true;
    byIcon.set(icon, m);
  }
  return m;
}

/**
 * Строит модель здания как ОДИН меш с геометрией. Возвращает null, если для вида
 * модели нет — тогда сцена рисует обычный блок.
 */
export function buildBuildingModel(
  scene: Scene,
  name: string,
  kind: BuildingKind,
  along: number,
  across: number,
  height: number,
): Mesh | null {
  const builder = BUILDERS[kind];
  if (!builder) return null;
  const ctx = new BuildCtx(scene, name, along, across, height);
  builder(ctx);

  // Части группируем по цвету: материалов меньше, и сливаем всё в один меш.
  const byColor = new Map<string, { meshes: Mesh[]; glow: boolean }>();
  for (const p of ctx.parts) {
    const key = `${p.color}|${p.glow ? 1 : 0}`;
    const entry = byColor.get(key) ?? { meshes: [], glow: p.glow === true };
    entry.meshes.push(p.mesh);
    byColor.set(key, entry);
  }
  const merged: Mesh[] = [];
  for (const [key, entry] of byColor) {
    const one = Mesh.MergeMeshes(entry.meshes, true, true, undefined, false, true);
    if (!one) continue;
    const color = key.split("|")[0];
    one.material = materialFor(scene, `${name}_m_${color.slice(1)}_${entry.glow ? "g" : "n"}`, color, entry.glow);
    merged.push(one);
  }
  if (!merged.length) return null;

  const root = Mesh.MergeMeshes(merged, true, true, undefined, false, true);
  if (!root) return null;
  root.name = name;
  root.isPickable = true;
  // Слой деталей (thin instances) не сливается: его меши вешаются дочерними к корню,
  // так тысячи копий остаются одним вызовом отрисовки на тип детали.
  for (const m of buildDetailParts(scene, name, kind, along, across, height)) {
    m.parent = root;
  }
  // Центрируем по X/Z: низ модели остаётся на y = 0.
  const bb = root.getBoundingInfo().boundingBox;
  const cx = (bb.minimum.x + bb.maximum.x) / 2;
  const cz = (bb.minimum.z + bb.maximum.z) / 2;
  root.position.set(-cx, 0, -cz);
  root.bakeCurrentTransformIntoVertices();
  root.position.set(0, 0, 0);
  root.refreshBoundingInfo();

  const icon = SIGN_ICON[kind];
  if (icon && along >= 2) {
    const after = root.getBoundingInfo().boundingBox;
    const size = Math.min(0.9, along * 0.36);
    const sign = MeshBuilder.CreatePlane(`${name}_sign`, { width: size, height: size }, scene);
    sign.material = signMaterial(scene, icon);
    sign.parent = root;
    sign.position.set(0, Math.min(height * 0.55, after.maximum.y - size / 2 - 0.1), after.maximum.z + 0.04);
    sign.isPickable = false;
  }
  return root;
}

export const MODELED_KINDS = Object.keys(BUILDERS) as BuildingKind[];
