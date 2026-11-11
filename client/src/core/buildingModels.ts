import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { BuildingKind } from "@buhta/shared/buildingKinds";

/**
 * Процедурные 3D-модели зданий. Каждая модель собирается из простых мешей
 * Babylon и объединяется в ОДИН меш с геометрией, поэтому выбор (pick), тени,
 * подсветка и каркас стройки работают так же, как у обычного блока.
 *
 * Система координат модели: центр футпринта в начале (x, z), низ модели — y = 0.
 * Размер задаётся footprint (along — по X, across — по Z) и высотой здания.
 * Сам меш потом ставится placeMesh (центр по X/Z и высота основания).
 */

interface Part {
  mesh: Mesh;
  /** Материал, чтобы объединённый меш сохранил цвета частей. */
  color: string;
}

type Builder = (ctx: BuildCtx) => void;

class BuildCtx {
  readonly parts: Part[] = [];
  constructor(
    readonly scene: Scene,
    readonly name: string,
    readonly along: number,
    readonly across: number,
    readonly height: number,
  ) {}

  /** Коробка: size [x, y, z], at — нижний угол (x, z) и нижняя точка по y. */
  box(size: [number, number, number], at: [number, number, number], color: string): Mesh {
    const m = MeshBuilder.CreateBox(
      `${this.name}_b${this.parts.length}`,
      { width: size[0], height: size[1], depth: size[2] },
      this.scene,
    );
    // Угол, а не центр: модели задают положение частей от угла футпринта.
    m.position.set(at[0] + size[0] / 2, at[1] + size[1] / 2, at[2] + size[2] / 2);
    this.parts.push({ mesh: m, color });
    return m;
  }

  /** Коробка, заданная центром (x, y, z). */
  boxC(size: [number, number, number], center: [number, number, number], color: string): Mesh {
    const m = MeshBuilder.CreateBox(
      `${this.name}_bc${this.parts.length}`,
      { width: size[0], height: size[1], depth: size[2] },
      this.scene,
    );
    m.position.set(center[0], center[1], center[2]);
    this.parts.push({ mesh: m, color });
    return m;
  }

  /** Цилиндр вертикальный: radius, height, низ в at.y. */
  cylinder(radius: number, h: number, at: [number, number, number], color: string, tess = 12): Mesh {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_c${this.parts.length}`,
      { diameter: radius * 2, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(at[0], at[1] + h / 2, at[2]);
    this.parts.push({ mesh: m, color });
    return m;
  }

  /** Сфера (огонь, купол, шар). */
  sphere(d: number, at: [number, number, number], color: string): Mesh {
    const m = MeshBuilder.CreateSphere(`${this.name}_s${this.parts.length}`, { diameter: d, segments: 10 }, this.scene);
    m.position.set(at[0], at[1], at[2]);
    this.parts.push({ mesh: m, color });
    return m;
  }

  /** Конус/пирамида крыши: diameter основания, height. */
  cone(diameter: number, h: number, at: [number, number, number], color: string, tess = 4): Mesh {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_k${this.parts.length}`,
      { diameterTop: 0, diameterBottom: diameter, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(at[0], at[1] + h / 2, at[2]);
    this.parts.push({ mesh: m, color });
    return m;
  }
}

function materialFor(scene: Scene, name: string, hex: string): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = Color3.Black();
  return m;
}

// ---- палитра ----
const STONE = "#C9B79C";
const STONE_DARK = "#8F8270";
const WOOD = "#8A6A4A";
const WOOD_DARK = "#5E4630";
const ROOF_RED = "#C25B4A";
const ROOF_BLUE = "#3E6E8E";
const METAL = "#7D8B93";
const LEAF = "#3F7A3A";
const CREAM = "#EFE3C6";
const GLOW = "#FFD98A";

// ---- модели ----

/** Ратуша: каменное здание с колоннами, центральным куполом и флагом. */
const townhall: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.78, w], [-a / 2, 0, -w / 2], STONE);
  c.box([a * 0.9, h * 0.08, w * 0.9], [-a * 0.45, h * 0.78, -w * 0.45], CREAM); // карниз
  c.cone(a * 0.5, h * 0.4, [0, h * 0.8, 0], ROOF_RED, 10);
  c.cylinder(0.08, 0.7, [0, h * 1.2, 0], METAL);
  c.box([0.35, 0.22, 0.02], [0.18, h * 1.45, 0], "#C0392B");
  for (const dx of [-0.35, 0.35]) {
    c.cylinder(0.14, h * 0.6, [dx * a, 0, w / 2 - 0.1], CREAM, 10);
  }
};

/** Склад: деревянный сарай с двускатной крышей и грузовыми ящиками. */
const warehouse: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.7, w], [-a / 2, 0, -w / 2], WOOD);
  for (let k = 1; k < 4; k++) c.box([0.05, h * 0.7, w + 0.02], [-a / 2 + (a * k) / 4, 0, -w / 2], WOOD_DARK);
  c.box([a + 0.2, 0.12, w * 0.55], [-a / 2 - 0.1, h * 0.7, -w * 0.5], ROOF_BLUE);
  c.box([a + 0.2, 0.12, w * 0.55], [-a / 2 - 0.1, h * 0.7, w * 0.05], ROOF_BLUE);
  c.box([0.45, 0.4, 0.45], [a * 0.25, 0, w / 2 + 0.2], WOOD_DARK);
  c.box([0.4, 0.35, 0.4], [a * 0.27, 0.4, w / 2 + 0.2], "#A27B52");
};

/** Маяк: белая башня с красными полосами и фонарём наверху. */
const lighthouse: Builder = (c) => {
  const h = c.height;
  c.cylinder(0.42, h * 0.7, [0, 0, 0], "#F4F1EA", 14);
  c.cylinder(0.4, h * 0.12, [0, h * 0.35, 0], ROOF_RED, 14);
  c.cylinder(0.36, h * 0.3, [0, h * 0.7, 0], "#F4F1EA", 14);
  c.cylinder(0.5, 0.2, [0, h * 1.0, 0], METAL, 14);
  c.cylinder(0.22, 0.45, [0, h * 1.0 + 0.2, 0], GLOW, 12);
  c.cone(0.7, 0.5, [0, h * 1.0 + 0.65, 0], ROOF_RED, 14);
};

/** Верфь: навес на опорах над стапелем, красная крыша, стапельный кран. */
const shipyard: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const deckY = h - 0.14;
  const deckH = 0.18;
  const dw = w - 0.2;
  const dl = a - 0.2;
  c.boxC([dl, deckH, dw], [0, deckY - deckH / 2, 0], WOOD);
  for (let k = -1; k <= 1; k++) c.boxC([dl, 0.02, 0.05], [0, deckY + 0.011, (k * dw) / 3], WOOD_DARK);
  for (const x of [-dl / 2 + 0.2, -dl / 4, dl / 4, dl / 2 - 0.2]) {
    for (const z of [-dw / 2 + 0.15, dw / 2 - 0.15]) c.boxC([0.16, 2.6, 0.16], [x, deckY - 1.3 - deckH / 2, z], WOOD_DARK);
  }
  const postH = 1.6;
  for (const x of [-dl / 2 + 0.25, dl / 2 - 0.25]) {
    c.boxC([0.16, postH, 0.16], [x, deckY + postH / 2, -dw / 2 + 0.2], WOOD_DARK);
    c.boxC([0.16, postH, 0.16], [x, deckY + postH / 2, dw / 2 - 0.2], WOOD_DARK);
  }
  const roofY = deckY + postH + 0.12;
  c.boxC([dl + 0.2, 0.16, dw + 0.1], [0, roofY, 0], ROOF_RED);
  c.boxC([dl + 0.2, 0.06, dw + 0.16], [0, roofY + 0.1, 0], CREAM);
  c.boxC([0.14, 1.6, 0.14], [dl / 2 - 0.1, deckY + 0.8, 0], METAL);
  c.boxC([1.0, 0.12, 0.12], [dl / 2 + 0.35, deckY + 1.6, 0], METAL);
};

/** Таверна: деревянный дом с синей крышей, вывеской и бочками. */
const tavern: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.62, w], [-a / 2, 0, -w / 2], WOOD);
  c.box([a + 0.2, h * 0.12, w + 0.2], [-a / 2 - 0.1, h * 0.62, -w / 2 - 0.1], ROOF_BLUE);
  c.cone(Math.max(a, w) * 0.9, h * 0.35, [0, h * 0.74, 0], ROOF_BLUE, 4);
  c.box([0.5, 0.5, 0.06], [a * 0.3, h * 0.3, w / 2 + 0.04], GLOW);
  c.cylinder(0.22, 0.45, [-a * 0.35, 0, w / 2 + 0.3], WOOD_DARK, 10);
  c.cylinder(0.22, 0.45, [-a * 0.15, 0, w / 2 + 0.3], WOOD_DARK, 10);
};

/** Порт: настил на сваях, пирс в море, кнехты и фонарь. */
const port: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  const deckY = h - 0.14;
  const deckH = 0.18;
  const dw = w - 0.2;
  const dl = a - 0.2;
  c.boxC([dl, deckH, dw], [0, deckY - deckH / 2, 0], WOOD);
  for (let k = -1; k <= 1; k++) c.boxC([dl, 0.02, 0.05], [0, deckY + 0.011, (k * dw) / 3], WOOD_DARK);
  for (const x of [-dl / 2 + 0.2, dl / 2 - 0.2, -dl / 4, dl / 4]) {
    for (const z of [-dw / 2 + 0.15, dw / 2 - 0.15]) c.boxC([0.16, 2.6, 0.16], [x, deckY - 1.3 - deckH / 2, z], WOOD_DARK);
  }
  c.boxC([0.9, deckH, Math.min(dw, 0.9)], [dl / 2 + 0.45 - 0.05, deckY - deckH / 2 - 0.02, 0], WOOD);
  for (const z of [-dw / 3, dw / 3]) c.boxC([0.22, 0.22, 0.22], [dl / 2 - 0.25, deckY + 0.11, z], STONE);
  c.boxC([0.1, 0.9, 0.1], [-dl / 2 + 0.3, deckY + 0.45, -dw / 2 + 0.3], WOOD_DARK);
  c.sphere(0.22, [-dl / 2 + 0.3, deckY + 0.95, -dw / 2 + 0.3], GLOW);
};

/** Адмиралтейство: здание с колоннами, флагом и красной крышей. */
const admiralty: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.7, w], [-a / 2, 0, -w / 2], STONE);
  c.box([a + 0.2, 0.14, w + 0.2], [-a / 2 - 0.1, h * 0.7, -w / 2 - 0.1], ROOF_BLUE);
  for (const x of [-a * 0.8, -a * 0.2]) c.cylinder(0.12, h * 0.6, [x, 0, w / 2 - 0.1], CREAM, 10);
  c.cylinder(0.05, 1.0, [0, h * 0.84, -w * 0.5], METAL, 8);
  c.box([0.4, 0.22, 0.02], [0.2, h * 1.2, -w * 0.5], "#C0392B");
};

/** Башня: каменный ствол, бойницы и смотровая площадка. */
const tower: Builder = (c) => {
  const h = c.height;
  c.cylinder(0.42, h * 0.8, [0, 0, 0], STONE_DARK, 12);
  c.cylinder(0.5, 0.18, [0, h * 0.8, 0], STONE, 12);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    c.box([0.14, 0.26, 0.14], [Math.cos(a) * 0.5, h * 0.8 + 0.18, Math.sin(a) * 0.5], STONE);
  }
  c.cone(0.8, 0.6, [0, h * 0.8 + 0.18, 0], ROOF_RED, 10);
  c.box([0.12, 0.8, 0.12], [0, h * 0.8 + 0.6, 0], WOOD_DARK);
  c.box([0.3, 0.18, 0.02], [0.16, h * 0.8 + 1.15, 0], "#C0392B");
};

/** Пушечная батарея: каменный форт с двумя пушками на лафетах. */
const battery: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.55, w], [-a / 2, 0, -w / 2], STONE_DARK);
  c.box([a + 0.1, 0.14, w + 0.1], [-a / 2 - 0.05, h * 0.55, -w / 2 - 0.05], STONE);
  for (const x of [-a * 0.7, -a * 0.3]) {
    c.cylinder(0.16, 0.3, [x, h * 0.69, -w * 0.5], WOOD_DARK, 10);
    c.box([0.6, 0.12, 0.12], [x + 0.25, h * 0.85, -w * 0.5], METAL);
  }
};

/** Мортира: массивная чаша-ствол, направленная вверх, на каменном основании. */
const mortar: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a, h * 0.4, w], [-a / 2, 0, -w / 2], STONE_DARK);
  c.cylinder(0.42, h * 0.5, [0, h * 0.4, -w * 0.5], METAL, 14);
  c.cone(0.46, 0.26, [0, h * 0.9, -w * 0.5], METAL, 14);
  c.box([0.25, 0.1, 0.25], [0, h * 0.4 + 0.02, -w * 0.5 + 0.5], WOOD_DARK);
};

/** Форт: каменная крепость с четырьмя башнями и флагом. */
const fort: Builder = (c) => {
  const { along: a, across: w, height: h } = c;
  c.box([a * 0.85, h * 0.55, w * 0.85], [-a * 0.425, 0, -w * 0.425], STONE);
  for (const [x, z] of [
    [-a * 0.05, -w * 0.05],
    [-a * 0.8, -w * 0.05],
    [-a * 0.05, -w * 0.8],
    [-a * 0.8, -w * 0.8],
  ] as const) {
    c.cylinder(0.32, h * 0.9, [x, 0, z], STONE_DARK, 10);
    c.cone(0.52, 0.4, [x, h * 0.9, z], ROOF_RED, 8);
  }
  c.cylinder(0.04, 1.0, [-a * 0.42, h * 0.55, -w * 0.42], METAL, 6);
  c.box([0.36, 0.22, 0.02], [-a * 0.42 + 0.18, h * 0.55 + 0.82, -w * 0.42], "#C0392B");
};

/** Декор: пальма, статуя, фонтан (по 1x1). */
const decorPalm: Builder = (c) => {
  const h = c.height;
  c.cylinder(0.08, h * 0.7, [0, 0, 0], WOOD, 8);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    c.box([0.6, 0.06, 0.2], [Math.cos(a) * 0.3, h * 0.72, Math.sin(a) * 0.3], LEAF);
  }
  c.sphere(0.18, [0, h * 0.72, 0], "#2E5E2A");
};
const decorStatue: Builder = (c) => {
  const h = c.height;
  c.box([0.7, h * 0.18, 0.7], [0, 0, 0], STONE_DARK);
  c.cylinder(0.14, h * 0.55, [0, h * 0.18, 0], STONE, 10);
  c.sphere(0.3, [0, h * 0.85, 0], STONE);
};
const decorFountain: Builder = (c) => {
  const h = c.height;
  c.cylinder(0.45, h * 0.3, [0, 0, 0], STONE, 14);
  c.cylinder(0.1, h * 0.55, [0, h * 0.3, 0], STONE, 8);
  c.sphere(0.3, [0, h * 0.9, 0], "#8FD3E8");
  c.cylinder(0.35, 0.06, [0, h * 0.3 + 0.03, 0], "#8FD3E8", 14);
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
};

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
  // Части группируем по цвету, чтобы материалов было мало, и склеиваем в один меш.
  const byColor = new Map<string, Mesh[]>();
  for (const p of ctx.parts) {
    const list = byColor.get(p.color) ?? [];
    list.push(p.mesh);
    byColor.set(p.color, list);
  }
  const merged: Mesh[] = [];
  for (const [color, meshes] of byColor) {
    const one = Mesh.MergeMeshes(meshes, true, true, undefined, false, true);
    if (!one) continue;
    one.material = materialFor(scene, `${name}_m_${color.slice(1)}`, color);
    merged.push(one);
  }
  if (!merged.length) return null;
  // Итог — один меш с геометрией: pick, тени и каркас работают как у блока.
  const root = Mesh.MergeMeshes(merged, true, true, undefined, false, true);
  if (!root) return null;
  root.name = name;
  root.isPickable = true;
  const bb = root.getBoundingInfo().boundingBox;
  const cx = (bb.minimum.x + bb.maximum.x) / 2;
  const cz = (bb.minimum.z + bb.maximum.z) / 2;
  root.position.set(-cx, 0, -cz);
  root.bakeCurrentTransformIntoVertices();
  root.position.set(0, 0, 0);
  root.refreshBoundingInfo();
  return root;
}

export const MODELED_KINDS = Object.keys(BUILDERS) as BuildingKind[];
