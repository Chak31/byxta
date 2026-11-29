import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera.js";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight.js";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight.js";
import { Engine } from "@babylonjs/core/Engines/engine.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { Scene } from "@babylonjs/core/scene.js";
import type { DepthRenderer } from "@babylonjs/core/Rendering/depthRenderer.js";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial.js";
import type { Observer } from "@babylonjs/core/Misc/observable.js";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js";
import "@babylonjs/core/Meshes/thinInstanceMesh.js";
import "@babylonjs/core/Culling/ray.js";
import "@babylonjs/core/Rendering/depthRendererSceneComponent.js";

import { buildTerrain } from "../core/terrain";
import { DEFAULT_ISLAND_ID, buildableCells, getIsland, isCellForWaterBuilding, type IslandSpec } from "@buhta/shared/island";
import {
  COLOR_PRESETS,
  POLAR_RADIUS,
  buildWater,
  createSeabedFadeMaterial,
  type ColorPresetName,
  type HorizonMode,
  type SkyOptions,
  type WaterHandle,
} from "../core/waterSurface";
import { makeWaves, sampleOcean, type OceanParams, type SpectrumSize, type WavePresetName } from "@buhta/shared/ocean";
import { advanceClock, lunarDaysUntil, moonAt, sunAt } from "@buhta/shared/gametime";
import { PointerEventTypes } from "@babylonjs/core/Events/pointerEvents.js";
import { cellAt, type Cell } from "@buhta/shared/build";
import { Layout, footprintCells, type Rotation } from "@buhta/shared/placement";
import { heightOf, shapeCells, shapeOf, defOf, isDecor, buildSeconds, type BuildingKind } from "@buhta/shared/buildingKinds";
import { DEFENSE_RANGE } from "@buhta/shared/research";
import { buildableSetOf, sitingProblem, SITING_TEXT, type SitingProblem } from "@buhta/shared/siting";
import { groundHeightAt } from "../core/terrain";
import { buildBuildingModel, setNightGlow } from "../core/buildingModels";
import { buildShipModel } from "../core/shipModels";
import type { ShipKind } from "@buhta/shared/shipKinds";
import { NightLights } from "../core/nightLights";
import type { Material } from "@babylonjs/core/Materials/material.js";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration.js";

import { formatCountdown } from "@buhta/shared/duration";
const BUILDING_PREFIX = "building_";
const SHIP_PREFIX = "ship_";
/**
 * Уровень воды в мировых координатах. Плита острова — суша на высоте `plateau`,
 * а линия прибоя и вершины океана — на нуле: профиль (`terrain.ts`) пересекает ноль
 * на берегу, шейдер воды качает вершины вокруг нуля (`waterSurface.ts`).
 * Корабли и подсветка воды стоят на этом нуле, иначе висят над морем на высоте плиты.
 */
const WATER_LEVEL = 0;
/**
 * Размеры меша по виду постройки: длина и ширина в клетках, высота в тех же
 * единицах. Клетка — 1 единица, поэтому размер меша равен форме минус зазор.
 */
const GAP = 0.2;
const meshDims = (kind: string) => {
  const shape = shapeOf(kind);
  return {
    width: shape.along - GAP,
    depth: shape.across - GAP,
    height: heightOf(kind),
  };
};

export class PreviewScene {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;

  readonly size: number;
  readonly plateau: number;
  readonly segments: number;

  private terrainMesh: Mesh | null = null;
  private terrainMat: StandardMaterial | null = null;
  private readonly terrainCache = new Map<string, Mesh>();
  private gridMesh: Mesh | null = null;
  private buildMesh: Mesh | null = null;
  /** Синяя зона мелководья: показывается только для водных зданий. */
  private waterZone: Mesh | null = null;
  private water: WaterHandle | null = null;
  private readonly layout = new Layout();
  private readonly buildingMeshes = new Map<string, Mesh>();
  /** Ночное освещение: пул ламп, свечение окон и фонарей. */
  private nightLights!: NightLights;
  private buildingMat: StandardMaterial | null = null;
  private ghost: Mesh | null = null;
  private ghostMats: { ok: StandardMaterial; bad: StandardMaterial } | null = null;
  /** Клетки острова, которые можно застроить. Пересчитывается при смене острова. */
  private buildableCache: Set<string> | null = null;
  /** Здания, которые сейчас строятся: полупрозрачный корпус и леса. */
  private readonly underConstruction = new Set<string>();
  /** Уровень здания: нужен, чтобы отличать первую постройку (не стреляет) от улучшения. */
  private readonly buildingLevels = new Map<string, number>();
  /** Каркасные рёбра строящегося здания. */
  private readonly scaffolds = new Map<string, Mesh>();
  /** Общий материал строящегося корпуса. */
  private scaffoldMat: StandardMaterial | null = null;
  /** Корабли у причала: id -> меш. Позиция считается сервером, качка — здесь. */
  private readonly shipMeshes = new Map<string, Mesh>();
  /** Куда поставлен корабль и как качается. */
  private readonly shipBobbing = new Map<string, { i: number; j: number; yaw: number; seed: number }>();
  /** Параметры волн для качки: та же модель, что у воды. */
  private shipWaveParams: OceanParams | null = makeWaves("choppy", 10);
  /** Время сцены для качки, секунды. */
  private timeSeconds = 0;

  /** Метки стройки над зданиями: id -> плоскость с текстурой и срок окончания. */
  private buildLabels = new Map<
    string,
    { plane: Mesh; tex: DynamicTexture; finishesAt: number; text: string; duration: number; lastPct: number }
  >();

  /** Декор отпустили над панелью строительства: снять с острова, в панель. */
  onDropToPanel?: (id: string) => void;
  /** Курсор над панелью строительства — подсветить её. Вызывается при движении. */
  onPanelHover?: (over: boolean) => void;


  /** Показать круг дальности у здания (или убрать, если id пуст или не оборона). */
  private battleOn = false;
  private battleFocus: string | null = null;
  private battleDiscs = new Map<string, Mesh>();

  /**
   * Просмотр боя: круг дальности у каждого построенного стреляющего здания.
   * focusId — показать только одно здание (с маркером под ним).
   * Круги дочерние к мешу здания, поэтому едут вместе с ним.
   */
  setBattleView(on: boolean, focusId: string | null = null) {
    this.battleOn = on;
    this.battleFocus = on ? focusId : null;
    this.refreshBattle();
  }

  private battleTick: unknown = null;

  /** Здание сейчас не стреляет: только первая постройка, а не улучшение. */
  private buildingNotShooting(id: string): boolean {
    if (!this.underConstruction.has(id)) return false;
    const level = this.buildingLevels.get(id) ?? 0;
    return level === 0;
  }

  private refreshBattle() {
    this.clearBattle();
    if (!this.battleOn || this.battleFocus === null) return;
    for (const [id, mesh] of this.buildingMeshes) {
      const kind = this.buildingKinds.get(id);
      const range = kind ? DEFENSE_RANGE[kind] : undefined;
      // Круг не рисуем только для первой постройки (уровень 0). Улучшаемое здание
      // продолжает стрелять по старому уровню, поэтому круг у него есть.
      if (!kind || !range || this.buildingNotShooting(id)) continue;
      if (this.battleFocus !== id) continue;
      // Круг — отдельный меш в мировых координатах (не дочерний), поэтому не
      // обрезается плато при углах камеры и едет в обновлении кадра.
      // Круг, а не квадрат: диск в горизонтальной плоскости.
      const disc = MeshBuilder.CreateDisc(`range_${id}`, { radius: range, tessellation: 96 }, this.scene);
      disc.rotation.x = Math.PI / 2;
      disc.isPickable = false;
      const mat = new StandardMaterial(`rangeMat_${id}`, this.scene);
      mat.diffuseColor = Color3.FromHexString("#E0604F");
      mat.emissiveColor = Color3.FromHexString("#E0604F").scale(0.35);
      mat.alpha = 0.22;
      mat.specularColor = Color3.Black();
      mat.backFaceCulling = false;
      mat.disableDepthWrite = true;
      disc.material = mat;
      disc.renderingGroupId = 1;
      this.battleDiscs.set(id, disc);
      if (this.battleFocus === id) {
        const size = mesh.getBoundingInfo().boundingBox.extendSize;
        const ring = MeshBuilder.CreateTorus(`marker_${id}`, { diameter: Math.max(size.x, size.z) * 2 + 0.7, thickness: 0.07, tessellation: 56 }, this.scene);
        ring.isPickable = false;
        const rm = new StandardMaterial(`markerMat_${id}`, this.scene);
        rm.emissiveColor = Color3.FromHexString("#FFE08A");
        rm.disableLighting = true;
        ring.material = rm;
        this.battleDiscs.set(`marker_${id}`, ring);
      }
    }
    this.placeBattleDiscs();
    this.battleTick = this.scene.onBeforeRenderObservable.add(() => this.placeBattleDiscs());
  }

  /** Поставить круги и маркеры по текущим центрам (включая призрак переносимого здания). */
  private placeBattleDiscs() {
    const k = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * 3);
    for (const [key, d] of this.battleDiscs) {
      if (key.startsWith("marker_")) continue;
      const id = key;
      const kind = this.buildingKinds.get(id) ?? "townhall";
      // Переносимое здание: круг идёт за призраком (якорь сессии), пока курсор над островом.
      // Если курсора нет над островом — круг остаётся на последней позиции, а не исчезает.
      const held = this.session?.id === id;
      if (held && this.session?.anchor) {
        const c = this.centerOf(this.session.anchor, this.session.rot, kind);
        d.position.set(c.x, this.plateau + 0.06, c.z);
      } else if (!held) {
        const pl = this.layout.get(id);
        if (pl) {
          const c = this.centerOf(pl.anchor, pl.rot, kind);
          d.position.set(c.x, this.plateau + 0.06, c.z);
        }
      }
      d.setEnabled(true);
      d.isVisible = true;
      (d.material as StandardMaterial).alpha = 0.16 + 0.1 * k;
    }
    for (const [key, d] of this.battleDiscs) {
      if (!key.startsWith("marker_")) continue;
      const id = key.slice("marker_".length);
      const pl = this.layout.get(id);
      if (!pl) continue;
      const c = this.centerOf(pl.anchor, pl.rot, this.buildingKinds.get(id) ?? "townhall");
      d.position.set(c.x, this.plateau + 0.12, c.z);
    }
  }

  private clearBattle() {
    if (this.battleTick) {
      this.scene.onBeforeRenderObservable.remove(this.battleTick as never);
      this.battleTick = null;
    }
    for (const d of this.battleDiscs.values()) d.dispose();
    this.battleDiscs.clear();
  }

  /** Центр здания в мировых координатах (как у placeMesh). */
  private centerOf(anchor: Cell, rot: Rotation, kind: string): { x: number; z: number } {
    const half = this.size / 2;
    const cells = footprintCells(anchor, rot, shapeOf(kind));
    let x = 0;
    let z = 0;
    for (const c of cells) {
      x += c.i + 0.5 - half;
      z += c.j + 0.5 - half;
    }
    return { x: x / cells.length, z: z / cells.length };
  }

  /** Выбор готового здания вне режима строительства: панель здания. */
  onBuildingPick?: (id: string | null) => void;

  /** Перетаскивание: нажали на здании и ещё не сдвинули дальше порога. */
  private dragStart: { x: number; y: number; id: string } | null = null;
  /** Подсвечена ли панель сейчас (чтобы не дёргать DOM каждый кадр). */
  private panelHover = false;
  /** Исходная чувствительность камеры, чтобы вернуть после жеста. */
  private cameraSens = { x: 1000, y: 1000 };
  /** Порог в пикселях: меньше — это клик, а не перетаскивание. */
  private static readonly DRAG_PX = 6;
  /** Почему призрак сейчас красный. null — можно. Читает панель для подсказки. */
  lastProblem: SitingProblem = null;
  /** Колбэк: причина изменилась (для подсказки в панели). */
  onProblemChanged?: (p: SitingProblem) => void;
  /** Текст причины для игрока. */
  static problemText(p: SitingProblem): string {
    return p === null ? "" : SITING_TEXT[p];
  }
  private session: { id: string | null; anchor: Cell | null; rot: Rotation; kind: BuildingKind } | null = null;
  /** Вид каждой постройки: нужен, чтобы нарисовать её правильного размера. */
  private readonly buildingKinds = new Map<string, BuildingKind>();
  /** Вид, который ставится следующим. Меняется из панели строительства. */
  private nextKind: BuildingKind = "townhall";
  private readonly pipeline: DefaultRenderingPipeline;
  private frameDraws = 0;
  private drawMark = 0;
  private island: IslandSpec = getIsland(DEFAULT_ISLAND_ID);
  private readonly depthRenderer: DepthRenderer;
  private seabed!: Mesh;
  private seabedFade: ShaderMaterial | null = null;
  private horizonMode: HorizonMode = "trim";
  private skyHours = 12;
  private colorName: ColorPresetName = "reference";
  private readonly shadows: ShadowGenerator;
  private sunDirection = new Vector3(-0.38, -0.72, 0.32).normalize();
  private sun!: DirectionalLight;
  private hemi!: HemisphericLight;
  /** Игровые часы: 0–24. Идут только внутри игры, на экране входа стоят. */
  private gameHours = 12;
  /** Номер игрового дня с начала мира. По нему считается фаза луны. */
  private gameDays = 0;
  private clockOn = false;
  private lastTick = 0;
  /** Множитель для проверки цикла: 60 — сутки за 4 минуты. */
  private timeSpeed = 1;
  private lastSkyApplied: { nightMix: number; elevation: number } | null = null;
  /** До этого момента серверные часы не применяем: игрок только что перемотал. */
  /** Сколько локальных изменений ещё не подтверждены сервером. Пока > 0, ответы сервера не применяем. */
  private pendingLocal = 0;
  private gridVisible = false;
  private buildVisible = false;
  /** Материал сетки строительства: яркость меняется со временем суток. */
  private buildMat: StandardMaterial | null = null;
  private showcase = false;
  private buildMode = false;
  private driftObserver: Observer<Scene> | null = null;
  private canvasEl!: HTMLCanvasElement;
  /** Вызывается после постановки здания — чтобы сохранить его на сервере. */
  onBuildingPlaced:
    | ((placed: { id: string; anchorI: number; anchorJ: number; rot: Rotation; kind: BuildingKind }) => void)
    | null = null;
  /** Перенос и удаление сообщаются наружу, чтобы сохранить это на сервере. */
  onBuildingMoved:
    | ((moved: { id: string; anchorI: number; anchorJ: number; rot: Rotation }) => void)
    | null = null;

  constructor(canvas: HTMLCanvasElement, size: number, plateau: number, segments: number) {
    this.size = size;
    this.plateau = plateau;
    this.segments = segments;

    this.engine = new Engine(canvas, true, {
      // preserveDrawingBuffer держим выключенным: с ним браузер обязан копировать
      // содержимое канвы после каждого кадра, и любая перерисовка DOM над сценой
      // показывает пустой буфер — это и было мерцание фона.
      preserveDrawingBuffer: false,
      stencil: true,
      antialias: true,
      adaptToDeviceRatio: true,
    });
    this.scene = new Scene(this.engine);
    this.scene.clearColor = Color4.FromHexString("#9ecfe4ff");

    this.camera = new ArcRotateCamera(
      "camera",
      -Math.PI / 2.35,
      0.95,
      size * 0.78,
      new Vector3(0, plateau * 0.45, 0),
      this.scene,
    );
    this.canvasEl = canvas;
    this.camera.attachControl(canvas, true);
    this.cameraSens = { x: this.camera.angularSensibilityX, y: this.camera.angularSensibilityY };
    this.camera.panningSensibility = 0;
    this.camera.lowerBetaLimit = 0.34;
    this.camera.upperBetaLimit = 1.44;
    this.camera.lowerRadiusLimit = size * 0.22;
    this.camera.upperRadiusLimit = size * 1.5;
    this.camera.wheelPrecision = 16;
    this.camera.wheelDeltaPercentage = 0.02;
    // Без явного maxZ Babylon ставит 10000: вода обрезалась раньше, чем
    // успевала раствориться в небе, и был виден край круга.
    this.applyCameraFar()

    this.hemi = new HemisphericLight("hemi", new Vector3(0.15, 1, 0.1), this.scene);
    this.hemi.intensity = 0.6;
    this.hemi.groundColor = new Color3(0.3, 0.5, 0.56);

    this.sun = new DirectionalLight("sun", this.sunDirection, this.scene);
    this.sun.position = new Vector3(size * 0.6, size * 1.5, -size * 0.45);
    this.sun.intensity = 1.15;
    this.sun.shadowMinZ = 1;
    this.sun.shadowMaxZ = size * 4;

    this.shadows = new ShadowGenerator(2048, this.sun);
    this.nightLights = new NightLights(this.scene);
    this.shadows.usePoissonSampling = true;
    this.shadows.bias = 0.003;
    this.shadows.normalBias = 0.02;
    this.shadows.darkness = 0.42;

    // HDR нужен, чтобы яркие значения не обрезались до тонмаппинга.
    this.pipeline = new DefaultRenderingPipeline("pipeline", true, this.scene, [this.camera]);
    this.pipeline.fxaaEnabled = true;
    this.pipeline.bloomEnabled = true;
    this.pipeline.bloomThreshold = 1.0;
    this.pipeline.bloomWeight = 0.14;
    this.pipeline.bloomKernel = 48;

    // Без тонмаппинга всё ярче белого просто срезалось в белый: небо, вода и диск солнца сливались.
    this.pipeline.imageProcessingEnabled = true;
    this.pipeline.imageProcessing.toneMappingEnabled = true;
    this.pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.pipeline.imageProcessing.exposure = 0.9;
    this.pipeline.imageProcessing.contrast = 1.05;

    this.scene.onAfterRenderObservable.add(() => {
      const total = this.engine._drawCalls.current;
      this.frameDraws = total - this.drawMark;
      this.drawMark = total;
    });

    this.seabed = this.buildSeabed();
    this.depthRenderer = this.scene.enableDepthRenderer(this.camera, false, true, undefined, true);
    this.applyTerrain();
    this.depthRenderer.getDepthMap().renderList = [this.terrainMesh!, this.seabed];
    this.buildWaterSurface();

    // Пользователь тянет мышь — покачивание отпускает камеру, иначе они борются за alpha.
    canvas.addEventListener("pointerdown", () => this.stopCameraDrift());

    this.buildGhost();
    this.scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERMOVE && this.buildMode) {
        // Начинаем тащить, когда курсор ушёл дальше порога от нажатия.
        const d = this.dragStart;
        if (d && !this.session) {
          const moved = Math.hypot(this.scene.pointerX - d.x, this.scene.pointerY - d.y);
          if (moved >= PreviewScene.DRAG_PX) this.beginDrag(d.id);
        }
        this.updateGhost();
        // Подсвечиваем панель, если тянем декор и курсор над ней.
        const heldId = this.session?.id ?? d?.id ?? null;
        if (heldId && isDecor(this.kindOf(heldId) ?? "")) {
          const over = this.isOverPanel(this.scene.pointerX, this.scene.pointerY);
          if (over !== this.panelHover) {
            this.panelHover = over;
            this.onPanelHover?.(over);
          }
        }
      }
      else if (info.type === PointerEventTypes.POINTERDOWN && (info.event as PointerEvent).button === 2) this.cancelSession();
      else if (info.type === PointerEventTypes.POINTERDOWN && (info.event as PointerEvent).button === 0) this.onPointerDown();
      else if (info.type === PointerEventTypes.POINTERUP && (info.event as PointerEvent).button === 0) this.onPointerUp();
      else if (info.type === PointerEventTypes.POINTERTAP && (info.event as PointerEvent).button === 0) this.onTap();
    });
    window.addEventListener("keydown", (e) => {
      if (!this.buildMode) return;
      if (e.key === "r" || e.key === "R") this.rotateSession();
      else if (e.key === "Escape") this.cancelSession();
    });

    this.scene.onBeforeRenderObservable.add(() => {
      this.timeSeconds = performance.now() / 1000;
      this.water?.update(this.timeSeconds, this.camera.position);
      this.tickShips(this.timeSeconds);
      this.nightLights?.setCamera(this.camera.position);
      this.seabedFade?.setVector3("cameraPosition", this.camera.position);
      this.tickClock();
      this.tickBuildLabels();
    });

    this.engine.runRenderLoop(() => this.scene.render());
    window.addEventListener("resize", () => this.engine.resize());
  }

  private buildSeabed(): Mesh {
    let bed: Mesh;
    if (this.horizonMode === "trim") {
      bed = MeshBuilder.CreateDisc("seabed", { radius: POLAR_RADIUS * 1.02, tessellation: 160 }, this.scene);
      bed.rotation.x = Math.PI / 2;
    } else {
      const span = this.size * 26;
      bed = MeshBuilder.CreateGround("seabed", { width: span, height: span }, this.scene);
    }
    bed.position.y = -4.6;
    bed.isPickable = false;
    bed.alphaIndex = 0;

    if (this.horizonMode === "fade") {
      this.seabedFade = createSeabedFadeMaterial(this.scene, COLOR_PRESETS[this.colorName].horizon);
      bed.material = this.seabedFade;
    } else {
      const mat = new StandardMaterial("seabedMat", this.scene);
      mat.diffuseColor = new Color3(0.05, 0.17, 0.24);
      mat.emissiveColor = new Color3(0.02, 0.08, 0.12);
      mat.specularColor = Color3.Black();
      mat.backFaceCulling = false;
      bed.material = mat;
    }
    return bed;
  }

  private applySeabedHorizon() {
    // Ночью дно уходит в тот же синий, что и небо, иначе край острова светится.
    const day = COLOR_PRESETS[this.colorName].horizon;
    const n = sunAt(this.skyHours).nightMix;
    const color = new Color3(
      day[0] + (0.03 - day[0]) * n,
      day[1] + (0.05 - day[1]) * n,
      day[2] + (0.1 - day[2]) * n,
    );
    this.seabedFade?.setColor3("horizonColor", color);
  }

  setHorizonMode(mode: HorizonMode) {
    if (mode === this.horizonMode) return;
    this.horizonMode = mode;
    this.seabed.material?.dispose();
    this.seabedFade = null;
    this.seabed.dispose();
    this.seabed = this.buildSeabed();
    this.depthRenderer.getDepthMap().renderList = [this.terrainMesh!, this.seabed];
  }

  /** Дальность отсечения камеры: вода должна доходить до конца радиуса. */
  private applyCameraFar() {
    this.camera.maxZ = Math.max(20000, POLAR_RADIUS * 1.5);
    this.camera.minZ = 0.5;
  }


  private buildWaterSurface() {
    this.applyCameraFar();
    this.water = buildWater(this.scene, this.sunDirection, this.size, this.depthRenderer.getDepthMap(), this.island);
  }

  setColorPreset(name: ColorPresetName) {
    this.colorName = name;
    this.applySeabedHorizon();
    this.water?.setColorPreset(name);
  }

  setWavePreset(name: WavePresetName) {
    this.water?.setWavePreset(name);
  }

  setSpectrumSize(count: SpectrumSize) {
    this.water?.setSpectrumSize(count);
  }

  /**
   * Режим показа: без корабля, мишени и сетки. Используется на экране выбора острова.
   * Погода и время фиксированы, чтобы экран выглядел одинаково у всех.
   */
  setShowcase(enabled: boolean) {
    if (this.showcase === enabled) return;
    this.showcase = enabled;
    if (!enabled) return;

    // Волны, цвет воды, небо и кадр ставит applyTuning при создании сцены.
    // Здесь их переставлять нельзя: setWavePreset и setSpectrumSize пересобирают
    // материал воды (ShaderMaterial создаётся заново), и картинка мигает при
    // каждом переходе между формами.
    this.setGridVisible(false);
    this.setBuildableVisible(false);
    // На экране входа камера стоит на месте: вращать нечего.
    this.camera.detachControl();
  }

  /**
   * Переключение острова с прогревом: все острова собираются один раз и кэшируются,
   * поэтому переключение — это показать готовый остров, а не строить его с нуля.
   */
  warmUpIslands(ids: readonly string[]) {
    const queue = [...ids];
    const step = () => {
      const id = queue.shift();
      if (!id) return;
      this.ensureIslandMesh(id);
      setTimeout(step, 20);
    };
    setTimeout(step, 250);
  }

  private ensureIslandMesh(id: string): Mesh {
    const cached = this.terrainCache.get(id);
    if (cached) return cached;
    const mesh = buildTerrain(this.scene, {
      size: this.size,
      plateau: this.plateau,
      segments: this.segments,
      island: getIsland(id),
    });
    mesh.material = this.terrainMaterial();
    mesh.receiveShadows = true;
    mesh.setEnabled(false);
    this.terrainCache.set(id, mesh);
    return mesh;
  }

  private terrainMaterial(): StandardMaterial {
    if (!this.terrainMat) {
      const mat = new StandardMaterial("terrainMat", this.scene);
      mat.diffuseColor = Color3.White();
      mat.specularColor = Color3.Black();
      this.terrainMat = mat;
    }
    return this.terrainMat;
  }

  setIsland(id: string) {
    this.island = getIsland(id);
    this.buildableCache = null;
    this.clearBuildings();
    // Корабли привязаны к берегу своего острова: на новом берегу старые точки неверны.
    this.clearShips();
    this.applyTerrain();
    this.depthRenderer.getDepthMap().renderList = [this.terrainMesh!, this.seabed];
    this.water?.setIsland(this.island);
  }

  setSky(patch: Partial<SkyOptions>) {
    if (patch.hours !== undefined) this.skyHours = patch.hours;
    this.applySeabedHorizon();
    this.water?.setSky(patch);
  }





  private applyTerrain() {
    if (this.terrainMesh) this.shadows.removeShadowCaster(this.terrainMesh);
    for (const mesh of this.terrainCache.values()) mesh.setEnabled(false);

    const mesh = this.ensureIslandMesh(this.island.id);
    mesh.setEnabled(true);
    mesh.receiveShadows = true;
    this.shadows.addShadowCaster(mesh);
    this.terrainMesh = mesh;

    this.rebuildGrid();
    this.rebuildBuildable();
    this.rebuildWaterZone();
  }

  private cells() {
    return buildableCells(this.size, this.island);
  }

  private rebuildGrid() {
    this.gridMesh?.dispose();
    this.gridMesh = null;
    if (!this.gridVisible) return;

    const half = this.size / 2;
    const y = this.plateau + 0.008;
    const cells = this.cells();
    const segments: Vector3[][] = [];
    const seen = new Set<string>();

    for (const { i, j } of cells) {
      const x = i - half;
      const z = j - half;
      const left = `v${i}_${j}`;
      if (!seen.has(left)) {
        seen.add(left);
        segments.push([new Vector3(x, y, z), new Vector3(x, y, z + 1)]);
      }
      const top = `h${i}_${j}`;
      if (!seen.has(top)) {
        seen.add(top);
        segments.push([new Vector3(x, y, z), new Vector3(x + 1, y, z)]);
      }
      const right = `v${i + 1}_${j}`;
      if (!seen.has(right)) {
        seen.add(right);
        segments.push([new Vector3(x + 1, y, z), new Vector3(x + 1, y, z + 1)]);
      }
      const bottom = `h${i}_${j + 1}`;
      if (!seen.has(bottom)) {
        seen.add(bottom);
        segments.push([new Vector3(x, y, z + 1), new Vector3(x + 1, y, z + 1)]);
      }
    }

    if (!segments.length) return;
    const lines = MeshBuilder.CreateLineSystem("grid", { lines: segments }, this.scene);
    lines.color = Color3.White();
    lines.alpha = 0.08;
    lines.isPickable = false;
    this.gridMesh = lines as unknown as Mesh;
  }

  /** Синяя зона для водных зданий: клетки, где можно ставить причал (берег и мелководье). */
  private rebuildWaterZone() {
    this.waterZone?.dispose();
    this.waterZone = null;
    const buildable = this.buildable();
    const cells: Array<{ i: number; j: number }> = [];
    for (let j = 0; j < this.size; j++) {
      for (let i = 0; i < this.size; i++) {
        if (buildable.has(`${i},${j}`)) continue;
        if (isCellForWaterBuilding(i, j, this.size, this.island)) cells.push({ i, j });
      }
    }
    if (!cells.length) return;
    const half = this.size / 2;
    const quad = MeshBuilder.CreateGround("waterZone", { width: 0.94, height: 0.94 }, this.scene);
    const mat = new StandardMaterial("waterZoneMat", this.scene);
    mat.diffuseColor = Color3.FromHexString("#4AA8E0");
    mat.emissiveColor = Color3.FromHexString("#4AA8E0").scale(0.12);
    mat.specularColor = Color3.Black();
    mat.alpha = 0.32;
    mat.backFaceCulling = false;
    quad.material = mat;
    quad.isPickable = false;
    const buffer = new Float32Array(cells.length * 16);
    const one = Vector3.One();
    const rot = Quaternion.Identity();
    const pos = new Vector3();
    let k = 0;
    for (const { i, j } of cells) {
      pos.set(i + 0.5 - half, WATER_LEVEL + 0.02, j + 0.5 - half);
      const m = Matrix.Compose(one, rot, pos);
      for (let p = 0; p < 16; p++) buffer[k++] = m.m[p];
    }
    quad.thinInstanceSetBuffer("matrix", buffer, 16, false);
    quad.setEnabled(false);
    this.waterZone = quad;
    this.syncWaterZone();
  }

  /** Показать синюю зону только в режиме строительства и когда в руке водное здание. */
  private syncWaterZone() {
    const kind = this.session?.kind;
    const needsWater = kind !== undefined && defOf(kind)?.needsWater === true;
    this.waterZone?.setEnabled(this.buildMode && needsWater);
  }

  private rebuildBuildable() {
    this.buildMesh?.dispose();
    this.buildMesh = null;
    if (!this.buildVisible) return;

    const half = this.size / 2;
    const cells = this.cells();
    if (!cells.length) return;

    const quad = MeshBuilder.CreateGround("buildCell", { width: 0.94, height: 0.94 }, this.scene);
    const mat = new StandardMaterial("buildMat", this.scene);
    this.buildMat = mat;
    // Приглушённая бирюза вместо ярко-зелёной: сетка подсказывает, где можно
    // строить, но не забивает остров. Свечение почти убрано, прозрачность ниже.
    mat.diffuseColor = Color3.FromHexString("#5FA8B8");
    mat.emissiveColor = Color3.FromHexString("#5FA8B8").scale(0.08);
    // Без блика и отражения: сетка — подсказка, а не поверхность.
    mat.specularColor = Color3.Black();
    mat.reflectionTexture = null;
    mat.alpha = 0.12;
    mat.backFaceCulling = false;
    quad.material = mat;
    quad.isPickable = false;

    const buffer = new Float32Array(cells.length * 16);
    const one = Vector3.One();
    const rot = Quaternion.Identity();
    const pos = new Vector3();
    let k = 0;
    for (const { i, j } of cells) {
      pos.set(i + 0.5 - half, this.plateau + 0.014, j + 0.5 - half);
      const m = Matrix.Compose(one, rot, pos);
      for (let p = 0; p < 16; p++) buffer[k++] = m.m[p];
    }
    quad.thinInstanceSetBuffer("matrix", buffer, 16, false);
    this.buildMesh = quad;
  }

  setGridVisible(visible: boolean) {
    this.gridVisible = visible;
    this.rebuildGrid();
  }

  startNewBuilding() {
    this.cancelSession();
    this.session = { id: null, anchor: null, rot: 0, kind: this.nextKind };
    this.updateGhost();
  }

  /** Выбрать вид следующей постройки. */
  /**
   * Выбрать вид. Если руки пусты — берём здание в руку: один клик по
   * карточке должен начинать постановку, а не только менять подсветку.
   */
  setBuildingKind(kind: BuildingKind) {
    this.nextKind = kind;
    if (!this.buildMode) return;
    if (this.session && this.session.id === null) {
      // Уже держим новое здание — просто меняем вид.
      this.session.kind = kind;
      this.updateGhost();
      return;
    }
    if (!this.session) this.startNewBuilding();
  }

  /** Вид здания по id: нужно панели и проверкам, что за меш под курсором. */
  kindOf(id: string): BuildingKind | null {
    return this.buildingKinds.get(id) ?? null;
  }

  get buildingKind(): BuildingKind {
    return this.nextKind;
  }

  buildingCount(): number {
    return this.layout.list().length;
  }

  /** Сколько клеток занято постройками — для счётчика свободного места. */
  buildFootprint(): number {
    return this.layout
      .list()
      .reduce((sum, p) => sum + shapeCells(p.shape), 0);
  }

  /** Постройка, взятая сейчас для переноса. */
  selectedBuilding(): string | null {
    return this.session?.id ?? null;
  }

  /** Вид постройки по её id. */
  buildingKindOf(id: string): BuildingKind {
    return this.buildingKinds.get(id) ?? "townhall";
  }

  // --- корабли у причала ---

  /**
   * Поставить корабли по точкам, которые посчитал сервер (`shared/berth.ts`).
   * Позиция приходит готовой: клиент не пересчитывает её сам, иначе корабль
   * мог бы оказаться не там, где его считает сервер.
   *
   * Качка считается здесь же: высота волны берётся из той же модели океана,
   * что и у воды (`sampleOcean`), поэтому корабль идёт по волне, а не «висит».
   */
  setShips(list: Array<{ id: string; kind: ShipKind; i: number; j: number; yaw: number }>) {
    const keep = new Set(list.map((s) => s.id));
    for (const [id, mesh] of this.shipMeshes) {
      if (keep.has(id)) continue;
      this.shadows.removeShadowCaster(mesh);
      mesh.dispose();
      this.shipMeshes.delete(id);
      this.shipBobbing.delete(id);
    }

    for (const item of list) {
      let mesh = this.shipMeshes.get(item.id);
      if (!mesh) {
        const name = `${SHIP_PREFIX}${item.id}`;
        mesh = buildShipModel(this.scene, name, item.kind) ?? undefined;
        if (!mesh) {
          // Неизвестный вид: простая коробка, чтобы корабль не пропадал с экрана.
          mesh = MeshBuilder.CreateBox(name, { width: 1.1, height: 0.55, depth: 3.4 }, this.scene);
          const mat = new StandardMaterial(`${name}_mat`, this.scene);
          mat.diffuseColor = Color3.FromHexString("#6b4a2f");
          mesh.material = mat;
        }
        mesh.isPickable = true;
        this.shadows.addShadowCaster(mesh);
        this.shipMeshes.set(item.id, mesh);
        this.shipBobbing.set(item.id, {
          i: item.i,
          j: item.j,
          yaw: item.yaw,
          seed: Math.random() * Math.PI * 2,
        });
        continue;
      }
      const b = this.shipBobbing.get(item.id);
      if (b) {
        b.i = item.i;
        b.j = item.j;
        b.yaw = item.yaw;
      }
    }
    this.tickShips(this.timeSeconds);
  }

  /** Убрать все корабли: при смене острова и выходе из игры. */
  clearShips() {
    for (const mesh of this.shipMeshes.values()) {
      this.shadows.removeShadowCaster(mesh);
      mesh.dispose();
    }
    this.shipMeshes.clear();
    this.shipBobbing.clear();
  }

  /**
   * Покачивание по волнам. Проход по всем кораблям дешёвый: их единицы.
   * Высота волны считается от мировых координат точки, поэтому два корабля рядом
   * качаются по-разному — как на настоящей воде.
   */
  private tickShips(time: number) {
    if (this.shipMeshes.size === 0) return;
    const half = this.size / 2;
    const params = this.shipWaveParams;
    for (const [id, mesh] of this.shipMeshes) {
      const b = this.shipBobbing.get(id);
      if (!b) continue;
      const x = b.i - half;
      const z = b.j - half;
      // Уровень воды — мировой ноль, а не высота плиты: раньше здесь стояло
      // `this.plateau + 0.42`, и корабль висел над морем почти на единицу.
      const waterY = WATER_LEVEL;
      let height = 0;
      if (params) {
        const sample = sampleOcean(params, x, z, time);
        height = sample.height;
      }
      const bob = Math.sin(time * 1.1 + b.seed) * 0.035;
      // Осадка: низ корпуса у модели — ватерлиния, поэтому чуть опускаем в воду.
      mesh.position.set(x, waterY + height + bob - 0.06, z);
      mesh.rotation.y = b.yaw;
      // Крен и дифферент: малые углы, иначе выглядит как кораблекрушение.
      mesh.rotation.x = Math.sin(time * 0.9 + b.seed * 1.7) * 0.035;
      mesh.rotation.z = Math.sin(time * 1.3 + b.seed) * 0.05;
    }
  }

  clearBuildings(keepSession = false) {
    this.loadedSignature = "";
    if (!keepSession) this.cancelSession();
    for (const scaffold of this.scaffolds.values()) scaffold.dispose();
    this.scaffolds.clear();
    this.underConstruction.clear();
    // Метки стройки держат ссылку на меш здания: без очистки они переживают
    // перечитывание списка и новые таблички уже не создаются.
    for (const label of this.buildLabels.values()) {
      label.plane.dispose();
      label.tex.dispose();
    }
    this.buildLabels.clear();
    for (const mesh of this.buildingMeshes.values()) {
      this.shadows.removeShadowCaster(mesh);
      mesh.dispose();
    }
    this.buildingMeshes.clear();
    this.buildingKinds.clear();
    this.layout.clear();
  }

  private onTap() {
    if (!this.buildMode) return;
    if (this.session) {
      this.commitSession();
      return;
    }
    // В режиме строительства клик по зданию берёт его для переноса.
    const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m.name.startsWith(BUILDING_PREFIX));
    if (!pick?.hit || !pick.pickedMesh) return;
    const id = pick.pickedMesh.name.slice(BUILDING_PREFIX.length);
    const p = this.layout.get(id);
    if (!p) return;
    this.session = { id, anchor: p.anchor, rot: p.rot, kind: this.buildingKinds.get(id) ?? "townhall" };
    this.buildingMeshes.get(id)?.setEnabled(false);
    this.updateGhost();
  }

  private commitSession() {
    const s = this.session;
    if (!s || !s.anchor) return;
    if (s.id === null) {
      const placed = this.placeBuilding();
      if (!placed) return;
      this.onBuildingPlaced?.(placed);
      // Здание поставлено: в руке ничего нет, пока игрок не выберет новое в панели.
      this.session = null;
      this.ghost?.setEnabled(false);
      return;
    }
    this.moveBuilding(s.id);
    this.ghost?.setEnabled(false);
  }

  private cancelSession() {
    const s = this.session;
    if (!s) {
      this.syncWaterZone();
      return;
    }
    this.session = null;
    if (s.id !== null) this.syncBuilding(s.id);
    this.ghost?.setEnabled(false);
    this.syncWaterZone();
  }

  /** Здание строится или готово: вид меняется без перезагрузки. */
  setBuildingState(id: string, building: boolean, level?: number) {
    if (level !== undefined) this.buildingLevels.set(id, level);
    if (building) this.underConstruction.add(id);
    else this.underConstruction.delete(id);
    this.syncBuilding(id);
  }

  /** Материал строящегося корпуса: полупрозрачный, тёплый. */
  private makeScaffoldMat(): StandardMaterial {
    const mat = new StandardMaterial("scaffoldBody", this.scene);
    mat.diffuseColor = Color3.FromHexString("#8A7A5E");
    mat.emissiveColor = Color3.FromHexString("#8A7A5E").scale(0.25);
    mat.alpha = 0.45;
    mat.specularColor = Color3.Black();
    return mat;
  }

  /** Каркас строящегося здания: стойки по углам, обвязки и средний «этаж». */
  private ensureScaffold(id: string): void {
    if (this.scaffolds.has(id)) return;
    const building = this.buildingMeshes.get(id);
    if (!building) return;

    const size = building.getBoundingInfo().boundingBox.extendSize;
    const w = size.x * 2 + 0.16;
    const h = size.y * 2;
    const d = size.z * 2 + 0.16;
    const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
    const ring = (y: number): Vector3[] => [
      v(-w / 2, y, -d / 2), v(w / 2, y, -d / 2), v(w / 2, y, d / 2), v(-w / 2, y, d / 2), v(-w / 2, y, -d / 2),
    ];

    const lines = MeshBuilder.CreateLineSystem(
      `scaffold_${id}`,
      {
        lines: [
          [v(-w / 2, -h / 2, -d / 2), v(-w / 2, h / 2, -d / 2)],
          [v(w / 2, -h / 2, -d / 2), v(w / 2, h / 2, -d / 2)],
          [v(-w / 2, -h / 2, d / 2), v(-w / 2, h / 2, d / 2)],
          [v(w / 2, -h / 2, d / 2), v(w / 2, h / 2, d / 2)],
          ring(h / 2),
          ring(-h / 2),
          ring(0),
        ],
      },
      this.scene,
    );
    lines.color = Color3.FromHexString("#E8C57A");
    lines.isPickable = false;
    lines.parent = building;
    // Каркас рисуем поверх здания и с небольшим отступом: иначе линии лежат
    // на тех же гранях, что куб, и мерцают (z-fighting) при повороте камеры.
    lines.renderingGroupId = 1;
    lines.position.y += 0.01;
    this.scaffolds.set(id, lines);
  }

  /** Убрать каркас и вернуть обычный корпус. */
  private clearScaffold(id: string): void {
    const scaffold = this.scaffolds.get(id);
    if (scaffold) {
      scaffold.dispose();
      this.scaffolds.delete(id);
    }
    const mesh = this.buildingMeshes.get(id);
    if (mesh) mesh.material = this.restoreMaterial(mesh);
  }

  /** Вернуть зданию его материал: у модели — цветной, у блока — общий бежевый. */
  private restoreMaterial(mesh: Mesh): Material {
    const stored = (mesh.metadata as { modelMat?: Material | null } | null)?.modelMat;
    return stored ?? this.buildingMaterial();
  }

  /** Лежит ли точка (экранная) внутри панели строительства. */
  private isOverPanel(x: number, y: number): boolean {
    const el = document.getElementById("panel");
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  /** Начать перетаскивание здания: прячем его и ведём призрак. */
  private beginDrag(id: string) {
    const p = this.layout.get(id);
    if (!p) return;
    this.syncWaterZone();
    // Пока тянем здание, камера не должна вращаться за тем же жестом.
    this.lockCameraRotate(true);
    this.session = { id, anchor: p.anchor, rot: p.rot, kind: this.buildingKinds.get(id) ?? "townhall" };
    this.buildingMeshes.get(id)?.setEnabled(false);
    this.updateGhost();
  }

  /**
   * Блокирует вращение камеры на время жеста. Не отключаем управление целиком:
   * иначе порядок событий ломается, а камера продолжает ловить нажатие.
   */
  private lockCameraRotate(locked: boolean) {
    this.camera.angularSensibilityX = locked ? Number.MAX_VALUE : this.cameraSens.x;
    this.camera.angularSensibilityY = locked ? Number.MAX_VALUE : this.cameraSens.y;
  }

  /** Нажатие: если под курсором готовое здание в режиме строительства — готовимся тащить. */
  private onPointerDown() {
    if (!this.buildMode) {
      this.pickBuildingAtPress();
      return;
    }
    // Уже тащим или переносим другое здание — второй жест не начинаем.
    if (this.session?.id) return;
    const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m.name.startsWith(BUILDING_PREFIX));
    if (!pick?.hit || !pick.pickedMesh) return;
    const id = pick.pickedMesh.name.slice(BUILDING_PREFIX.length);
    if (!this.layout.get(id)) return;
    // Пустая сессия нового здания мешает начать перетаскивание — убираем её.
    // Призрак вернётся, когда игрок выберет вид в панели.
    this.cancelSession();
    this.dragStart = { x: this.scene.pointerX, y: this.scene.pointerY, id };
    this.lockCameraRotate(true);
  }

  /**
   * Нажатие вне режима строительства: выбор здания и круг дальности.
   * Работает и по пустой земле — там POINTERTAP не приходит, а снять выбор надо.
   */
  private pickBuildingAtPress() {
    // Выбор не делаем на нажатие: иначе вращение камеры, начатое над зданием,
    // открывает его окно. Решаем на отпускании — см. onPointerUp.
    this.pressPick = { x: this.scene.pointerX, y: this.scene.pointerY };
  }

  /** Здание под курсором в момент нажатия (для выбора, если мышь не сдвинулась). */
  private pressPick: { x: number; y: number } | null = null;

  private selectBuildingAt(x: number, y: number) {
    const pick = this.scene.pick(x, y, (m) => m.name.startsWith(BUILDING_PREFIX));
    const id = pick?.hit && pick.pickedMesh ? pick.pickedMesh.name.slice(BUILDING_PREFIX.length) : null;
    this.onBuildingPick?.(id);
  }

  /** Отпускание: если тащили — ставим на место под курсором или возвращаем. */
  private onPointerUp() {
    const pp = this.pressPick;
    this.pressPick = null;
    if (pp && !this.buildMode) {
      const moved = Math.hypot(this.scene.pointerX - pp.x, this.scene.pointerY - pp.y);
      // Палец почти не двигался — это клик, а не вращение камеры.
      if (moved < PreviewScene.DRAG_PX) this.selectBuildingAt(pp.x, pp.y);
    }
    const d = this.dragStart;
    this.dragStart = null;
    this.lockCameraRotate(false);
    this.panelHover = false;
    this.onPanelHover?.(false);
    if (!d || !this.buildMode) return;
    // Декор, отпущенный над панелью, уходит на хранение — независимо от того,
    // успела ли начаться сессия перетаскивания.
    const moved = Math.hypot(this.scene.pointerX - d.x, this.scene.pointerY - d.y);
    // В режиме строительства окно зданий не открывается: здесь своя логика,
    // и тап по зданию не должен ни выбирать его, ни показывать характеристики.
    if (moved < PreviewScene.DRAG_PX) return;
    const overPanel = this.isOverPanel(this.scene.pointerX, this.scene.pointerY);
    if (overPanel && isDecor(this.kindOf(d.id) ?? "")) {
      this.cancelSession();
      this.onPanelHover?.(false);
      this.onDropToPanel?.(d.id);
      return;
    }
    if (!this.session || this.session.id !== d.id) return;
    const cell = this.session.anchor;
    if (cell && this.lastProblem === null) {
      this.commitSession();
    } else {
      // Отпустили мимо острова или нельзя — здание возвращается на место.
      this.cancelSession();
    }
  }

  private rotateSession() {
    if (!this.session) return;
    this.session.rot = (((this.session.rot + 1) % 4) as Rotation);
    this.updateGhost();
  }

  private syncBuilding(id: string) {
    if (this.session?.id === id) {
      this.buildingMeshes.get(id)?.setEnabled(false);
      return;
    }
    const p = this.layout.get(id);
    if (!p) return;
    const kind = this.buildingKinds.get(id) ?? "townhall";
    const dims = meshDims(kind);
    let mesh = this.buildingMeshes.get(id);
    if (mesh) {
      // Меш мог быть создан под другой вид: пересобираем, если размер изменился.
      // Размер храним в метаданных меша: у модели-корня своей геометрии нет,
      // и её границы не отражают размер здания.
      const stored = mesh.metadata as { width?: number; depth?: number } | null;
      const same = stored?.width === dims.width && stored?.depth === dims.depth;
      if (!same) {
        this.shadows.removeShadowCaster(mesh);
        mesh.dispose();
        mesh = undefined;
      }
    }
    if (!mesh) {
      // Модель вида, если она есть; иначе обычный блок.
      const model = buildBuildingModel(
        this.scene,
        `${BUILDING_PREFIX}${id}`,
        kind,
        shapeOf(kind).along,
        shapeOf(kind).across,
        dims.height,
      );
      mesh = model ?? MeshBuilder.CreateBox(`${BUILDING_PREFIX}${id}`, dims, this.scene);
      if (!model) mesh.material = this.buildingMaterial();
      // Материал модели (цветной MultiMaterial) запоминаем: иначе сброс лесов
      // затрёт его плоским цветом и здание станет бежевой коробкой.
      mesh.metadata = {
        width: dims.width,
        depth: dims.depth,
        model: model !== null,
        modelMat: model ? model.material : null,
      };
      // Без этого здание не находится выбором (pick), и перетаскивание не начинается.
      mesh.isPickable = true;
      this.shadows.addShadowCaster(mesh);
      this.buildingMeshes.set(id, mesh);
    }
    this.placeMesh(mesh, p.anchor, p.rot, kind);
    mesh.setEnabled(true);

    // Строящееся видно сразу: полупрозрачный корпус и жёлтые леса.
    if (this.underConstruction.has(id)) {
      // Первая постройка (уровень 0) — полупрозрачный корпус под лесами.
      // Улучшаемое здание остаётся цветным: оно уже стоит и работает.
      const level = this.buildingLevels.get(id) ?? 0;
      if (level === 0) {
        this.scaffoldMat ??= this.makeScaffoldMat();
        if (mesh.material !== this.scaffoldMat) mesh.material = this.scaffoldMat;
      } else {
        mesh.material = this.restoreMaterial(mesh);
      }
      this.ensureScaffold(id);
    } else {
      this.clearScaffold(id);
    }
  }

  /** Подпись стройки над зданием: «4:12» или «1 ч 03». Текст обновляется каждую секунду. */
  setBuildLabel(id: string, finishesAt: number, duration = 60) {
    const mesh = this.buildingMeshes.get(id);
    if (!mesh) return;
    let label = this.buildLabels.get(id);
    if (!label) {
      const plane = MeshBuilder.CreatePlane(`label_${id}`, { width: 1.9, height: 0.56 }, this.scene);
      plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
      plane.isPickable = false;
      plane.parent = mesh;
      plane.position.y = mesh.getBoundingInfo().boundingBox.extendSize.y + 0.95;
      const tex = new DynamicTexture(`labelTex_${id}`, { width: 512, height: 160 }, this.scene, false);
      // Текстура вдвое плотнее: текст чёткий на любом приближении.
      tex.hasAlpha = true;
      const mat = new StandardMaterial(`labelMat_${id}`, this.scene);
      mat.diffuseTexture = tex;
      mat.emissiveTexture = tex;
      mat.opacityTexture = tex;
      mat.backFaceCulling = false;
      mat.disableLighting = true;
      plane.material = mat;
      label = { plane, tex, finishesAt, text: "", duration, lastPct: -1 };
      this.buildLabels.set(id, label);
    }
    label.finishesAt = finishesAt;
    label.duration = Math.max(1, duration);
    this.paintBuildLabel(id);
  }

  /** Перерисовать текст метки по оставшемуся времени. Готово — метка убирается. */
  private paintBuildLabel(id: string) {
    const label = this.buildLabels.get(id);
    if (!label) return;
    const left = Math.max(0, Math.ceil((label.finishesAt - Date.now()) / 1000));
    const text = left === 0 ? "готово" : formatCountdown(left);
    const total = Math.max(1, label.duration);
    const pct = Math.min(1, Math.max(0, 1 - left / total));
    if (text === label.text && Math.abs(pct - label.lastPct) < 0.004) return;
    label.text = text;
    label.lastPct = pct;

    const ctx = label.tex.getContext();
    ctx.clearRect(0, 0, 512, 160);

    // Фона нет: только цифры с обводкой. Пять таких надписей не забивают экран.
    ctx.font = "700 64px system-ui, sans-serif";
    const w = ctx.measureText(text).width;
    const cx = 256;
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(4, 12, 20, 0.85)";
    ctx.lineJoin = "round";
    ctx.strokeText(text, cx - w / 2, 92);
    ctx.fillStyle = left === 0 ? "#9FE8C0" : "#EAF6FB";
    ctx.fillText(text, cx - w / 2, 92);

    // Тонкая полоса под цифрами, без подложки.
    const barW = Math.max(92, w + 20);
    const barX = cx - barW / 2;
    const barY = 112;
    ctx.fillStyle = "rgba(6, 18, 28, 0.6)";
    ctx.fillRect(barX, barY, barW, 10);
    ctx.fillStyle = left === 0 ? "#6FD6A4" : pct > 0.6 ? "#8FE3F1" : "#F3D6A0";
    ctx.fillRect(barX, barY, Math.max(6, barW * pct), 10);

    label.tex.update();
  }


  /** Обновить все метки стройки; готовые убираем. Вызывается из сцены каждый кадр — дёшево. */
  /** Снять табличку стройки: здание готово досрочно. */
  removeBuildLabel(id: string) {
    const label = this.buildLabels.get(id);
    if (!label) return;
    label.plane.dispose();
    label.tex.dispose();
    this.buildLabels.delete(id);
  }

  private tickBuildLabels() {
    for (const [id, label] of this.buildLabels) {
      if (label.finishesAt <= Date.now()) {
        label.plane.dispose();
        label.tex.dispose();
        this.buildLabels.delete(id);
        continue;
      }
      this.paintBuildLabel(id);
    }
  }

  private placeMesh(mesh: Mesh, anchor: Cell, rot: Rotation, kind = "townhall") {
    const half = this.size / 2;
    const cells = footprintCells(anchor, rot, shapeOf(kind));
    let x = 0;
    let z = 0;
    for (const c of cells) {
      x += c.i + 0.5 - half;
      z += c.j + 0.5 - half;
    }
    const dims = meshDims(kind);
    // Водное здание стоит на дне под своим центром: основание уходит в воду,
    // а не висит на уровне плато над ней.
    // Высота берём в центре здания: для одной клетки это сама клетка, для больших — среднее.
    let ground = this.plateau;
    if (defOf(kind)?.needsWater) {
      let sum = 0;
      for (const c of cells) sum += groundHeightAt(c.i, c.j, this.size, this.plateau, this.island);
      ground = sum / cells.length;
    }
    // Модель строит низ в y=0, коробка — центр в нуле: поднимаем коробку на половину высоты.
    const lift = (mesh.metadata as { model?: boolean } | null)?.model ? 0 : dims.height / 2;
    mesh.position.set(x / cells.length, ground + lift, z / cells.length);
    mesh.rotation.y = rot % 2 === 1 ? Math.PI / 2 : 0;
  }

  private buildingMaterial(): StandardMaterial {
    if (!this.buildingMat) {
      this.buildingMat = new StandardMaterial("buildingMat", this.scene);
      this.buildingMat.diffuseColor = Color3.FromHexString("#C9B79C");
      this.buildingMat.specularColor = Color3.Black();
    }
    return this.buildingMat;
  }

  private buildGhost() {
    // Призрак приглушённый: зелёный и красный не должны резать глаз на сцене.
    const ok = new StandardMaterial("ghostOk", this.scene);
    ok.diffuseColor = Color3.FromHexString("#6FA892");
    ok.emissiveColor = Color3.FromHexString("#6FA892").scale(0.18);
    ok.alpha = 0.4;
    const bad = new StandardMaterial("ghostBad", this.scene);
    bad.diffuseColor = Color3.FromHexString("#B5685C");
    bad.emissiveColor = Color3.FromHexString("#B5685C").scale(0.18);
    bad.alpha = 0.4;
    this.ghostMats = { ok, bad };
    this.ghost = MeshBuilder.CreateBox("ghost", meshDims("townhall"), this.scene);
    this.ghost.material = ok;
    this.ghost.isPickable = false;
    this.ghost.setEnabled(false);
  }

  /** Клетки под застройку на текущем острове (кэш). */
  private buildable(): Set<string> {
    if (!this.buildableCache) this.buildableCache = buildableSetOf(this.size, this.island);
    return this.buildableCache;
  }

  private pickCell(): Cell | null {
    const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m === this.terrainMesh);
    if (!pick?.hit || !pick.pickedPoint) return null;
    return cellAt(pick.pickedPoint.x, pick.pickedPoint.z, this.size);
  }

  private updateGhost() {
    this.syncWaterZone();
    if (!this.session || !this.ghost || !this.ghostMats) return;
    const cell = this.pickCell();
    this.session.anchor = cell;
    if (!cell) {
      this.ghost.setEnabled(false);
      return;
    }
    const kind = this.session.kind;
    const def = defOf(kind);
    // Правила острова (вода, край, склон) — те же, что на сервере.
    const problem = sitingProblem({
      anchor: cell,
      rot: this.session.rot,
      shape: shapeOf(kind),
      needsWater: def?.needsWater ?? false,
      size: this.size,
      spec: this.island,
      buildable: this.buildable(),
    });
    // Занятость — отдельно: её знает раскладка.
    const occupied =
      problem === null &&
      !this.layout.canPlace(cell, this.session.rot, this.size, this.island, shapeOf(kind), this.session.id ?? undefined, {
        needsWater: def?.needsWater ?? false,
      });
    const finalProblem: SitingProblem = problem ?? (occupied ? "occupied" : null);
    if (finalProblem !== this.lastProblem) {
      this.lastProblem = finalProblem;
      this.onProblemChanged?.(finalProblem);
    }
    const valid = finalProblem === null;
    this.ghost.material = valid ? this.ghostMats.ok : this.ghostMats.bad;
    // Форма призрака должна совпадать с формой будущей постройки.
    const dims = meshDims(kind);
    const g = this.ghost.getBoundingInfo().boundingBox.extendSize;
    if (Math.abs(g.x * 2 - dims.width) > 1e-6 || Math.abs(g.z * 2 - dims.depth) > 1e-6) {
      this.ghost.dispose();
      this.ghost = MeshBuilder.CreateBox("ghost", dims, this.scene);
      this.ghost.material = valid ? this.ghostMats.ok : this.ghostMats.bad;
      this.ghost.isPickable = false;
    }
    this.placeMesh(this.ghost, cell, this.session.rot, kind);
    this.ghost.setEnabled(true);
  }

  setBuildableVisible(visible: boolean) {
    this.buildVisible = visible;
    this.rebuildBuildable();
  }

  /**
   * Режим строительства: показываем клетки под застройку и призрак здания.
   * Выключение убирает подсветку, но не трогает уже поставленные здания.
   */
  setBuildMode(enabled: boolean) {
    if (this.buildMode === enabled) return;
    this.buildMode = enabled;
    this.setBuildableVisible(enabled);
    // При выходе из режима сбрасываем перетаскивание: иначе призрак останется в руке.
    if (!enabled) this.dragStart = null;
    // Вход в режим строительства не берёт здание в руку: сначала игрок
    // выбирает его в панели. Иначе непонятно, что уже выбрано.
    this.cancelSession();
  }

  get isBuildMode(): boolean {
    return this.buildMode;
  }

  /** Грузит сохранённые постройки с сервера и восстанавливает их в сцене. */
  private loadedSignature = "";

  loadBuildings(
    list: Array<{
      id: string;
      kind: string;
      anchorI: number;
      anchorJ: number;
      rot: number;
      level?: number;
      status?: string;
      finishesAt?: string | null;
    }>,
  ) {
    // Если список не менялся, ничего не пересоздаём: иначе каркасы и метки
    // строек заново создаются каждую секунду и мигают.
    const signature = JSON.stringify([
      list.map((b) => [b.id, b.kind, b.anchorI, b.anchorJ, b.rot, b.level ?? 0, b.status ?? "", b.finishesAt ?? ""]),
      this.session?.id ?? null,
    ]);
    if (signature === this.loadedSignature) return;
    this.loadedSignature = signature;
    // Перечитывание с сервера не должно сбрасывать то, что игрок делает руками:
    // перенос здания и начатую постановку из панели. Иначе через секунду после
    // захвата всё отменялось (любой опрос заканчивается этим вызовом).
    const keepSession = this.session
      ? { id: this.session.id, kind: this.session.kind as string, anchor: this.session.anchor, rot: this.session.rot }
      : null;
    const keepDrag = this.dragStart;
    const heldPlacement = keepSession?.id ? this.layout.get(keepSession.id) : undefined;
    const heldKind = keepSession?.id ? this.buildingKinds.get(keepSession.id) : undefined;

    this.clearBuildings(keepSession !== null);

    // Держим здание в раскладке на исходной клетке, пока игрок его несёт:
    // иначе moveBuilding не найдёт его и здание пропадёт при переносе.
    if (keepSession?.id && heldPlacement && heldKind) {
      this.buildingKinds.set(keepSession.id, heldKind);
      this.layout.adopt(keepSession.id, heldPlacement.anchor, heldPlacement.rot, heldPlacement.shape);
    }

    if (keepSession) {
      this.session = {
        id: keepSession.id,
        kind: keepSession.kind as never,
        anchor: keepSession.anchor,
        rot: keepSession.rot,
      };
      this.dragStart = keepDrag;
      this.ghost?.setEnabled(true);
      this.updateGhost();
    }
    // Здание, которое игрок держит в руке, не восстанавливаем по серверным данным:
    // сервер ещё помнит старое место, и оно вернулось бы на прежнюю клетку.
    const heldId = keepSession ? keepSession.id : null;
    for (const b of list) {
      if (heldId !== null && b.id === heldId) {
        this.buildingKinds.set(b.id, (b.kind as BuildingKind) ?? "townhall");
        continue;
      }
      const kind = (b.kind as BuildingKind) ?? "townhall";
      // Строящееся здание получает метку с оставшимся временем.
      this.buildingLevels.set(b.id, b.level ?? 0);
      if (b.status === "building") this.underConstruction.add(b.id);
      this.buildingKinds.set(b.id, kind);
      this.layout.adopt(b.id, { i: b.anchorI, j: b.anchorJ }, b.rot as Rotation, shapeOf(kind));
      this.syncBuilding(b.id);
      // Метку ставим после меша: до него setBuildLabel не находит, к чему прицепиться.
      if (b.status === "building" && b.finishesAt) {
        const duration = buildSeconds(b.kind, Math.max(1, (b.level ?? 0) + 1));
        this.setBuildLabel(b.id, new Date(b.finishesAt).getTime(), duration);
      }
    }
    this.refreshLampSpots();
    if (this.battleOn) this.refreshBattle();
  }

  /** Ставит новое здание и возвращает его id и параметры для сохранения на сервере. */
  placeBuilding(): { id: string; anchorI: number; anchorJ: number; rot: Rotation; kind: BuildingKind } | null {
    const s = this.session;
    if (!s || !s.anchor || s.id !== null) return null;
    const anchor = s.anchor;
    const rot = s.rot;
    const kind = s.kind;
    const id = this.layout.place(anchor, rot, this.size, this.island, shapeOf(kind), {
      needsWater: defOf(kind)?.needsWater ?? false,
    });
    if (!id) return null;
    this.buildingKinds.set(id, kind);
    this.syncBuilding(id);
    this.session = null;
    this.ghost?.setEnabled(false);
    return { id, anchorI: anchor.i, anchorJ: anchor.j, rot, kind };
  }

  /** Двигает существующее здание. */
  moveBuilding(id: string): { anchorI: number; anchorJ: number; rot: Rotation } | null {
    const s = this.session;
    if (!s || !s.anchor || s.id === null) return null;
    const anchor = s.anchor;
    const rot = s.rot;
    const needsWater = defOf(s.kind)?.needsWater ?? false;
    if (!this.layout.move(id, anchor, rot, this.size, this.island, { needsWater })) return null;
    this.session = null;
    this.syncBuilding(id);
    this.ghost?.setEnabled(false);
    const moved = { id, anchorI: anchor.i, anchorJ: anchor.j, rot };
    this.onBuildingMoved?.(moved);
    return { anchorI: anchor.i, anchorJ: anchor.j, rot };
  }

  removeBuilding(id: string) {
    this.clearScaffold(id);
    this.underConstruction.delete(id);
    this.layout.remove(id);
    this.buildingKinds.delete(id);
    const mesh = this.buildingMeshes.get(id);
    if (mesh) {
      this.shadows.removeShadowCaster(mesh);
      mesh.dispose();
      this.buildingMeshes.delete(id);
    }
    this.refreshLampSpots();
  }

  /** Кадр «солнце в объективе»: камера смотрит на закат, блик идёт дорожкой к острову. */
  setHeroCamera(p: Partial<{ alpha: number; beta: number; radius: number; targetY: number }> = {}) {
    // Камера почти на уровне воды. Угол подобран замером: при alpha = pi/2 солнце
    // уходит за карточку входа справа, а при 1.32 оно встаёт левее центра кадра,
    // и дорожка блика идёт по воде к острову.
    this.camera.alpha = p.alpha ?? 1.32;
    this.camera.beta = p.beta ?? 1.545;
    this.camera.radius = p.radius ?? this.size * 0.95;
    this.camera.target.set(0, p.targetY ?? this.plateau * 0.3, 0);
    this.camera.lowerRadiusLimit = this.size * 0.5;
    this.camera.upperRadiusLimit = this.size * 1.6;
    this.camera.lowerBetaLimit = 0.8;
    this.camera.upperBetaLimit = 1.56;
  }

  /** Медленный дрейф камеры для экрана входа: живой кадр вместо скриншота. */
  startCameraDrift() {
    this.stopCameraDrift();
    const base = this.camera.alpha;
    const start = performance.now();
    this.driftObserver = this.scene.onBeforeRenderObservable.add(() => {
      const t = (performance.now() - start) / 1000;
      this.camera.alpha = base + Math.sin(t * 0.09) * 0.035;
    });
  }

  stopCameraDrift() {
    if (this.driftObserver) {
      this.scene.onBeforeRenderObservable.remove(this.driftObserver);
      this.driftObserver = null;
    }
  }

  resetCamera() {
    this.camera.alpha = -Math.PI / 2.35;
    this.camera.beta = 0.95;
    this.camera.radius = this.size * 0.78;
    this.camera.target.set(0, this.plateau * 0.45, 0);
  }

  /** Текущее игровое время, 0–24. */
  get hours(): number {
    return this.gameHours;
  }

  /** Номер игрового дня с начала мира. */
  get days(): number {
    return this.gameDays;
  }

  /** Часы с начала мира: нужны для фазы луны. */
  get worldHours(): number {
    return this.gameDays * 24 + this.gameHours;
  }

  /** Сколько игровых дней до ближайшего полнолуния. */
  get daysUntilFullMoon(): number {
    return lunarDaysUntil(this.worldHours);
  }

  /** Поставить время вручную. Цикл при этом не запускается. */
  setHours(hours: number): void {
    this.lastSkyApplied = null;
    this.gameHours = ((hours % 24) + 24) % 24;
    this.applyTimeOfDay();
    this.water?.setSky({ hours: this.gameHours, worldHours: this.worldHours });
    this.applySeabedHorizon();
  }

  /**
   * Точки света ночью: фонарные столбы, маяк и порт. Ставим их в ночной пул
   * (ближайшие к камере получают настоящий PointLight, остальные светятся без ламп).
   */
  private refreshLampSpots(): void {
    if (!this.nightLights) return;
    // Берём позицию из layout (anchor + rot), а не из меша: меш может быть ещё не поставлен.
    const half = this.size / 2;
    const spots: Array<{ id: string; position: Vector3; radius: number; strength: number }> = [];
    for (const [id, mesh] of this.buildingMeshes) {
      const kind = this.buildingKinds.get(id);
      if (!kind || !mesh.isEnabled()) continue;
      const lit = kind === "decor_lamp" || kind === "lighthouse" || kind === "port";
      if (!lit) continue;
      const p = this.layout.get(id);
      if (!p) continue;
      const cells = footprintCells(p.anchor, p.rot, shapeOf(kind));
      let cx = 0;
      let cz = 0;
      for (const c of cells) {
        cx += c.i + 0.5 - half;
        cz += c.j + 0.5 - half;
      }
      const pos = new Vector3(cx / cells.length, this.plateau, cz / cells.length);
      pos.y += kind === "lighthouse" ? 5 : 1.6;
      spots.push({
        id,
        position: pos,
        radius: kind === "lighthouse" ? 6 : 3,
        strength: kind === "lighthouse" ? 1.6 : 1,
      });
    }
    this.nightLights.setSpots(spots);
  }

  /** Перейти на конкретный игровой день. Нужно для проверки фаз луны. */
  setDays(days: number): void {
    this.gameDays = Math.max(0, Math.floor(days));
    this.setHours(this.gameHours);
    this.onTimeChanged?.(this.gameHours, this.gameDays);
  }

  /** Сдвинуть время вперёд на игровые часы — для отладочной панели. */
  jumpHours(delta: number): void {
    const advanced = advanceClock(this.gameHours, this.gameDays, delta * 3600 * 1000);
    this.gameHours = advanced.hours;
    this.gameDays = advanced.days;
    this.applyTimeOfDay();
    this.water?.setSky({ hours: this.gameHours, worldHours: this.worldHours });
    this.applySeabedHorizon();
    this.onTimeChanged?.(this.gameHours, this.gameDays);
  }

  /** Включить циклический ход времени с заданной скоростью. */
  /**
   * Применить время, пришедшее с сервера. Между опросами сцена идёт сама
   * по скорости из ответа, поэтому часы плавные, а не скачут раз в несколько секунд.
   */
  applyServerTime(t: { hours: number; days: number; speed: number }): void {
    // Сразу после перемотки серверный ответ ещё старый (запрос в пути), и время
    // откатывалось назад. Даём локальным изменениям дойти до сервера.
    if (this.pendingLocal > 0) return;
    this.lastSkyApplied = null;
    this.gameHours = ((t.hours % 24) + 24) % 24;
    this.gameDays = Math.max(0, Math.floor(t.days));
    this.timeSpeed = t.speed;
    this.applyTimeOfDay();
    this.water?.setSky({ hours: this.gameHours, worldHours: this.worldHours });
    this.applySeabedHorizon();
    this.onTimeChanged?.(this.gameHours, this.gameDays);
  }

  /** Скорость меняется локально сразу и уходит на сервер через колбэк. */
  setClockSpeed(speed: number): void {
    this.timeSpeed = speed;
    this.onClockSpeedChanged?.(speed);
  }

  /** Перемотка по часам: локально сразу, на сервер через колбэк. */
  requestHours(hours: number): void {
    this.setHours(hours);
    this.onHoursChanged?.(this.gameHours);
  }

  /** Вызывается из main.ts: локальное изменение отправлено, ждём ответа сервера. */
  beginLocalChange(): void {
    this.pendingLocal++;
  }

  /** Ответ сервера на изменение получен: можно снова принимать его время. */
  endLocalChange(): void {
    this.pendingLocal = Math.max(0, this.pendingLocal - 1);
  }

  /** Колбэки для отправки изменений на сервер. */
  onClockSpeedChanged: ((speed: number) => void) | null = null;
  onHoursChanged: ((hours: number) => void) | null = null;

  get clockSpeed(): number {
    return this.timeSpeed;
  }

  /** Запустить или остановить ход времени. На экране входа часы стоят. */
  setClockRunning(on: boolean): void {
    this.clockOn = on;
    this.lastTick = performance.now();
  }

  /** Ускорение времени для проверки: 60 — сутки за четыре минуты. */
  setTimeSpeed(speed: number): void {
    this.timeSpeed = speed;
  }

  get clockRunning(): boolean {
    return this.clockOn;
  }

  get timeSpeedValue(): number {
    return this.timeSpeed;
  }

  /**
   * Часы и свет. Меняются только униформы света, материал воды и шейдеры
   * не пересобираются — иначе был бы рывок на каждом кадре.
   */
  private tickClock(): void {
    const now = performance.now();
    const delta = now - this.lastTick;
    this.lastTick = now;
    if (!this.clockOn) return;

    const advanced = advanceClock(this.gameHours, this.gameDays, delta, this.timeSpeed);
    this.gameHours = advanced.hours;
    this.gameDays = advanced.days;

    // Сравниваем с последним ПРИМЕНЁННЫМ состоянием, а не с соседним кадром:
    // за кадр при x1 солнце сдвигается на доли миллионной, и сравнение по кадрам
    // никогда не срабатывало. Поэтому солнце не двигалось.
    const sun = this.sunAtHours(this.gameHours);
    const last = this.lastSkyApplied;
    const moved =
      !last ||
      Math.abs(sun.nightMix - last.nightMix) > 1e-4 ||
      Math.abs(sun.elevation - last.elevation) > 1e-4;
    if (moved) {
      this.lastSkyApplied = { nightMix: sun.nightMix, elevation: sun.elevation };
      this.applyTimeOfDay();
      this.water?.setSky({ hours: this.gameHours, worldHours: this.worldHours });
      this.applySeabedHorizon();
    }
    this.onTimeChanged?.(this.gameHours, this.gameDays);
  }

  private sunAtHours(h: number) {
    return sunAt(h);
  }

  /** Свет солнца и подсветка неба по текущему времени. */
  private applyTimeOfDay(): void {
    const sun = sunAt(this.gameHours);
    const moon = moonAt(this.worldHours);
    const above = Math.max(0, sun.elevation);
    const n = sun.nightMix;

    // Днём светит солнце, ночью — луна. Источник один: два направленных
    // света дали бы двойные тени и спор о том, кто главный.
    // Сетка строительства: днём как было, ночью чуть ярче — иначе в темноте её не видно.
    if (this.buildMat) {
      this.buildMat.emissiveColor = Color3.FromHexString("#5FA8B8").scale(0.08 + 0.1 * n);
      this.buildMat.alpha = 0.12 + 0.05 * n;
    }
    const sunUp = sun.elevation > 0;
    const main = sunUp ? sun : moon;
    const mainAbove = Math.max(0, main.to[1]);

    this.sun.direction = new Vector3(-main.to[0], -Math.max(main.to[1], 0.12), -main.to[2]).normalize();

    if (sunUp) {
      this.sun.intensity = 1.2 * (1 - n) * (0.25 + 0.75 * above);
      this.sun.diffuse = new Color3(sun.color[0], sun.color[1], sun.color[2]);
      this.sun.specular = new Color3(sun.color[0], sun.color[1], sun.color[2]);
    } else {
      // Лунный свет холодный и слабый: остров читается объёмно, но явно ночь.
      // Светло только в полнолуние; в остальные ночи сцена заметно темнее.
      const moonPower = 0.12 + 0.44 * moon.illumination * moon.illumination;
      this.sun.intensity = moonPower * n * (0.2 + 0.8 * mainAbove) * (moon.elevation > 0 ? 1 : 0);
      this.sun.diffuse = new Color3(0.55, 0.65, 0.9);
      this.sun.specular = new Color3(0.5, 0.6, 0.85);
    }

    // Небо ночью не чёрное: подсветка держится на уровне, при котором
    // видны постройки и рельеф. Раньше было 0.16 — остров превращался в силуэт.
    // Замер: при 0.3 остров в полночь давал 25 против 115 днём — читался как
    // чёрное пятно. 0.42 поднимает до различимого рельефа, оставаясь ночью.
    // Ночью общая подсветка тоже по фазе луны, иначе ночь читалась как пасмурный день.
    // Ночью общий свет выше, чтобы тёмные стены и башни читались на фоне неба.
    this.hemi.intensity = 0.6 * (1 - n) + (0.32 + 0.22 * moon.illumination) * n;
    // Земля ночью не гаснет в ноль: иначе нижние грани построек пропадают.
    this.hemi.groundColor = new Color3(0.3, 0.5, 0.56).scale(1 - n * 0.3);

    // Ночью тени мягче: тёмные тени поверх тёмной сцены дают кашу.
    this.shadows.darkness = 0.42 - 0.16 * n;
    // Огни: включаются при наступлении ночи, гаснут на рассвете.
    this.nightLights?.setNight(n);
    setNightGlow(this.scene, n);
  }

  /** Подписка на смену времени: интерфейс показывает часы. */
  onTimeChanged: ((hours: number, days: number) => void) | null = null;

  /** Значения камеры для панели настройки: их подбирают на глаз и присылают обратно. */
  get cameraState() {
    return {
      alpha: this.camera.alpha,
      beta: this.camera.beta,
      radius: this.camera.radius,
      targetY: this.camera.target.y,
    };
  }

  /** Вернуть вращение камеры мышью. Нужно внутри игры, на экране входа оно выключено. */
  enableCameraControl(): void {
    if (!this.camera.inputs.attachedToElement) this.camera.attachControl(this.canvasEl, true);
  }

  /** Включить или выключить покачивание камеры. */
  setDriftEnabled(on: boolean) {
    if (on) this.startCameraDrift();
    else this.stopCameraDrift();
  }

  get isDrifting(): boolean {
    return this.driftObserver !== null;
  }

  get stats() {
    const buildable = this.cells().length;
    return {
      fps: this.engine.getFps(),
      drawCalls: this.frameDraws,
      meshes: this.scene.getActiveMeshes().length,
      vertices: this.scene.getTotalVertices(),
      buildable,
      total: this.size * this.size,
    };
  }
}
