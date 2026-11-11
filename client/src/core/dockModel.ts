import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { BuildingKind } from "@buhta/shared/buildingKinds";

/**
 * Модели водных зданий: причал (порт) и верфь. Строятся из простых мешей,
 * без внешних файлов. Ось модели: длина вдоль X, ширина по Z, низ — y = 0,
 * вода — ниже нуля (сваи уходят в воду).
 *
 * Полный размер корпуса задаёт footprint (along × across), высота — heightOf.
 */

const WOOD = "#8A6A4A";
const WOOD_DARK = "#5E4630";
const ROOF = "#C25B4A";
const ROOF_TRIM = "#EFE3C6";
const STONE = "#B9B1A0";

function mat(scene: Scene, name: string, hex: string): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = Color3.Black();
  return m;
}

function box(
  scene: Scene,
  name: string,
  size: [number, number, number],
  pos: [number, number, number],
  m: StandardMaterial,
): Mesh {
  const b = MeshBuilder.CreateBox(name, { width: size[0], height: size[1], depth: size[2] }, scene);
  b.position.set(pos[0], pos[1], pos[2]);
  b.material = m;
  return b;
}

/**
 * Причал: настил над водой на сваях, пирс в море, кнехты и фонарь. Размер по footprint.
 * along — длина по X, across — ширина по Z.
 */
export function buildPortModel(
  scene: Scene,
  name: string,
  along: number,
  across: number,
  height: number,
): Mesh {
  const wood = mat(scene, `${name}_wood`, WOOD);
  const dark = mat(scene, `${name}_dark`, WOOD_DARK);
  const stone = mat(scene, `${name}_stone`, STONE);
  const parts: Mesh[] = [];

  const deckY = height - 0.14; // верх настила чуть ниже верха габарита
  const deckH = 0.18;
  const w = across - 0.2;
  const l = along - 0.2;

  // Настил
  parts.push(box(scene, `${name}_deck`, [l, deckH, w], [0, deckY - deckH / 2, 0], wood));
  // Доски-полосы поверх настила (визуально — досочки)
  for (let k = -1; k <= 1; k++) {
    const z = (k * w) / 3;
    parts.push(box(scene, `${name}_plank${k}`, [l, 0.02, 0.05], [0, deckY + 0.011, z], dark));
  }
  // Сваи: по углам и по середине, уходят в воду ниже уровня
  const pilePositions: Array<[number, number]> = [];
  for (const x of [-l / 2 + 0.2, l / 2 - 0.2]) {
    for (const z of [-w / 2 + 0.15, w / 2 - 0.15]) pilePositions.push([x, z]);
  }
  for (const x of [-l / 4, l / 4]) {
    for (const z of [-w / 2 + 0.15, w / 2 - 0.15]) pilePositions.push([x, z]);
  }
  pilePositions.forEach(([x, z], k) => {
    parts.push(box(scene, `${name}_pile${k}`, [0.16, 2.6, 0.16], [x, deckY - 1.3 - deckH / 2, z], dark));
  });
  // Пирс: доска от настила в море (вдоль +X на один блок за край)
  const pierLen = 0.9;
  parts.push(
    box(
      scene,
      `${name}_pier`,
      [pierLen, deckH, Math.min(w, 0.9)],
      [l / 2 + pierLen / 2 - 0.05, deckY - deckH / 2 - 0.02, 0],
      wood,
    ),
  );
  // Кнехты (тумбы для швартовки) у края
  for (const z of [-w / 3, w / 3]) {
    parts.push(
      box(scene, `${name}_bollard${z}`, [0.22, 0.22, 0.22], [l / 2 - 0.25, deckY + 0.11, z], stone),
    );
  }
  // Фонарный столб с маяком-огоньком
  const post = box(scene, `${name}_lamp`, [0.1, 0.9, 0.1], [-l / 2 + 0.3, deckY + 0.45, -w / 2 + 0.3], dark);
  parts.push(post);
  const lampHead = MeshBuilder.CreateSphere(`${name}_lampHead`, { diameter: 0.22, segments: 8 }, scene);
  lampHead.position.set(-l / 2 + 0.3, deckY + 0.95, -w / 2 + 0.3);
  lampHead.material = mat(scene, `${name}_lampMat`, "#FFD98A");
  parts.push(lampHead);

  return mergeParts(scene, name, parts);
}

/**
 * Верфь: настил и стапель, над настилом навес на двух опорах с красной крышей.
 */
export function buildShipyardModel(
  scene: Scene,
  name: string,
  along: number,
  across: number,
  height: number,
): Mesh {
  const wood = mat(scene, `${name}_wood`, WOOD);
  const dark = mat(scene, `${name}_dark`, WOOD_DARK);
  const roof = mat(scene, `${name}_roof`, ROOF);
  const trim = mat(scene, `${name}_trim`, ROOF_TRIM);
  const parts: Mesh[] = [];

  const deckY = height - 0.14;
  const deckH = 0.18;
  const w = across - 0.2;
  const l = along - 0.2;

  // Настил (стапель) — длиннее и шире порта за счёт стапельной дорожки
  parts.push(box(scene, `${name}_deck`, [l, deckH, w], [0, deckY - deckH / 2, 0], wood));
  for (let k = -1; k <= 1; k++) {
    parts.push(box(scene, `${name}_plank${k}`, [l, 0.02, 0.05], [0, deckY + 0.011, (k * w) / 3], dark));
  }
  // Сваи под настилом
  for (const x of [-l / 2 + 0.2, -l / 4, l / 4, l / 2 - 0.2]) {
    for (const z of [-w / 2 + 0.15, w / 2 - 0.15]) {
      parts.push(box(scene, `${name}_pile_${x}_${z}`, [0.16, 2.6, 0.16], [x, deckY - 1.3 - deckH / 2, z], dark));
    }
  }
  // Навес: две опоры и скатная крыша
  const postH = 1.6;
  for (const x of [-l / 2 + 0.25, l / 2 - 0.25]) {
    parts.push(box(scene, `${name}_roofPost_${x}`, [0.16, postH, 0.16], [x, deckY + postH / 2, -w / 2 + 0.2], dark));
    parts.push(box(scene, `${name}_roofPostB_${x}`, [0.16, postH, 0.16], [x, deckY + postH / 2, w / 2 - 0.2], dark));
  }
  const roofY = deckY + postH + 0.12;
  const roofL = l + 0.2;
  const roofW = w + 0.1;
  parts.push(box(scene, `${name}_roofTop`, [roofL, 0.16, roofW], [0, roofY, 0], roof));
  parts.push(box(scene, `${name}_roofTrim`, [roofL, 0.06, roofW + 0.06], [0, roofY + 0.1, 0], trim));
  // Стапельный кран: стрела над водой
  parts.push(box(scene, `${name}_crane`, [0.14, 1.6, 0.14], [l / 2 - 0.1, deckY + 0.8, 0], dark));
  parts.push(box(scene, `${name}_craneArm`, [1.0, 0.12, 0.12], [l / 2 + 0.35, deckY + 1.6, 0], dark));

  return mergeParts(scene, name, parts);
}

/** Объединяет части в один меш, чтобы его было удобно выбирать, тенить и двигать. */
function mergeParts(scene: Scene, name: string, parts: Mesh[]): Mesh {
  const root = new Mesh(name, scene);
  for (const p of parts) {
    p.parent = root;
  }
  // Корень без геометрии: pick и тени работают по дочерним мешам.
  root.isPickable = true;
  return root;
}

/** Выбор модели по виду здания. null — нет модели, нужен обычный блок. */
export function buildWaterModel(
  scene: Scene,
  name: string,
  kind: BuildingKind,
  along: number,
  across: number,
  height: number,
): Mesh | null {
  if (kind === "port") return buildPortModel(scene, name, along, across, height);
  if (kind === "shipyard") return buildShipyardModel(scene, name, along, across, height);
  return null;
}
