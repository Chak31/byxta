/**
 * Процедурная модель корабля.
 *
 * Собирается тем же способом, что и здания (`buildingModels.ts`): части группируются
 * по цвету, каждая группа сливается в один меш, затем всё сливается в ОДИН корневой меш
 * с MultiMaterial. Так работают выбор (pick), тени и подсветка — без отдельного кода.
 *
 * Система координат как у зданий: центр в (0, 0), низ — y = 0 (уровень ватерлинии).
 * Нос смотрит в +Z: поворот корабля — `rotation.y = yaw`.
 */

import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { ShipKind } from "@buhta/shared/shipKinds";

interface Part {
  mesh: Mesh;
  color: string;
}

const HULL = "#6b4a2f";
const DECK = "#a97f52";
const SAIL = "#efe6d2";
const TRIM = "#3a2a1c";
const FLAG = "#c04a3f";
const CRATE = "#b89163";

class ShipCtx {
  readonly parts: Part[] = [];
  constructor(
    readonly scene: Scene,
    readonly name: string,
  ) {}

  box(size: [number, number, number], center: [number, number, number], color: string): void {
    const m = MeshBuilder.CreateBox(`${this.name}_p${this.parts.length}`, { width: size[0], height: size[1], depth: size[2] }, this.scene);
    m.position.set(center[0], center[1], center[2]);
    this.parts.push({ mesh: m, color });
  }

  /** Бокс с наклоном вокруг X: паруса и снасти. */
  tilted(size: [number, number, number], center: [number, number, number], color: string, tiltX: number): void {
    const m = MeshBuilder.CreateBox(`${this.name}_p${this.parts.length}`, { width: size[0], height: size[1], depth: size[2] }, this.scene);
    m.position.set(center[0], center[1], center[2]);
    m.rotation.x = tiltX;
    this.parts.push({ mesh: m, color });
  }

  cyl(r: number, h: number, center: [number, number, number], color: string, tess = 8): void {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}_p${this.parts.length}`,
      { diameter: r * 2, height: h, tessellation: tess },
      this.scene,
    );
    m.position.set(center[0], center[1], center[2]);
    this.parts.push({ mesh: m, color });
  }
}

/** Корпус: средняя часть, суженный нос, срезанная корма, палуба и планширь. */
function buildHull(c: ShipCtx): void {
  const L = 3.4;
  const W = 1.1;
  c.box([W, 0.55, L * 0.55], [0, 0.18, 0], HULL);
  c.box([W * 0.62, 0.48, L * 0.24], [0, 0.24, L * 0.38], HULL);
  c.box([W * 0.88, 0.52, L * 0.2], [0, 0.2, -L * 0.36], HULL);
  c.box([W * 0.82, 0.1, L * 0.62], [0, 0.5, -0.1], DECK);
  for (const side of [-1, 1]) {
    c.box([0.1, 0.09, L * 0.56], [side * W * 0.41, 0.44, 0], TRIM);
  }
  c.box([0.16, 0.5, 0.16], [0, 0.62, L * 0.48], TRIM);
}

/** Мачта, рея, два паруса и флаг. */
function buildRig(c: ShipCtx): void {
  const mastH = 2.5;
  c.cyl(0.075, mastH, [0, 0.55 + mastH / 2, 0.1], TRIM);
  c.box([1.5, 0.07, 0.07], [0, 1.95, 0.1], TRIM);
  // Парус чуть наклонён назад: читается как полотно, а не как забор.
  c.tilted([1.34, 1.5, 0.06], [0, 1.15, 0.17], SAIL, 0.08);
  c.tilted([1.0, 0.6, 0.06], [0, 2.35, 0.21], SAIL, 0.12);
  c.box([0.34, 0.2, 0.04], [0.2, mastH + 0.62, 0.1], FLAG);
}

/** Снасти от мачты к носу и корме. */
function buildRigging(c: ShipCtx): void {
  c.box([0.035, 0.035, 2.4], [0, 1.55, 0.7], TRIM);
  c.box([0.035, 0.035, 1.9], [0, 1.6, -0.55], TRIM);
}

/** Бочки и ящик: корабль сразу читается как грузовой. */
function buildCargo(c: ShipCtx): void {
  c.cyl(0.16, 0.34, [0.22, 0.72, -0.55], DECK);
  c.box([0.3, 0.24, 0.3], [-0.22, 0.67, -0.5], CRATE);
  c.cyl(0.14, 0.3, [-0.2, 0.7, -0.95], DECK);
}

const BUILDERS: Partial<Record<ShipKind, (c: ShipCtx) => void>> = {
  sloop: (c) => {
    buildHull(c);
    buildRig(c);
    buildRigging(c);
    buildCargo(c);
  },
};

const materialsByScene = new WeakMap<Scene, Map<string, StandardMaterial>>();

function materialFor(scene: Scene, name: string, color: string): StandardMaterial {
  let byName = materialsByScene.get(scene);
  if (!byName) {
    byName = new Map();
    materialsByScene.set(scene, byName);
  }
  let mat = byName.get(color);
  if (!mat) {
    mat = new StandardMaterial(name, scene);
    mat.diffuseColor = Color3.FromHexString(color);
    // Блеск слабый: дерево и парусина не должны сиять как металл.
    mat.specularColor = new Color3(0.06, 0.06, 0.06);
    byName.set(color, mat);
  }
  return mat;
}

/**
 * Собрать модель корабля. Возвращает null для неизвестного вида — вызывающий поставит
 * простую коробку, чтобы корабль не пропадал с экрана.
 */
export function buildShipModel(scene: Scene, name: string, kind: ShipKind): Mesh | null {
  const builder = BUILDERS[kind];
  if (!builder) return null;

  const ctx = new ShipCtx(scene, name);
  builder(ctx);

  // Группируем по цвету: материалов меньше, и всё сливается в один меш.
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
  if (merged.length === 0) return null;

  const root = Mesh.MergeMeshes(merged, true, true, undefined, false, true);
  if (!root) return null;
  root.name = name;
  root.isPickable = true;

  // Центрируем по X/Z: низ модели остаётся на y = 0, как у зданий.
  const bb = root.getBoundingInfo().boundingBox;
  root.position.set(-(bb.minimum.x + bb.maximum.x) / 2, 0, -(bb.minimum.z + bb.maximum.z) / 2);
  root.bakeCurrentTransformIntoVertices();
  root.position.set(0, 0, 0);
  root.refreshBoundingInfo();

  return root;
}
