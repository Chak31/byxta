import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { PointLight } from "@babylonjs/core/Lights/pointLight.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { MAX_LIGHTS, LAMP_RADIUS } from "@buhta/shared/buildingKinds";

/**
 * Ночное освещение острова.
 *
 * Настоящие источники света (PointLight) стоят дорого, поэтому их не больше
 * MAX_LIGHTS (8). Ближайшие к камере огни получают свет. Остальные огни
 * светятся через emissive и GlowLayer, без ламп.
 *
 * Что видно ночью у каждого активного огня:
 * - ореол: мягкое тёплое свечение, всегда повёрнуто к камере;
 * - световой круг на земле: тёплое пятно на траве под фонарём;
 * - настоящий PointLight, который подсвечивает стены и крыши рядом.
 *
 * Окна светятся через emissive, их яркость растёт с наступлением ночи.
 * Ночью общий свет поднимается, чтобы тёмные стены не сливались с небом.
 */

/** Точка, которая может светить: фонарь, маяк или порт. */
export interface LampSpot {
  id: string;
  /** Мировая позиция источника. */
  position: Vector3;
  /** Радиус освещения в мировых единицах (клетки). */
  radius: number;
  /** Ярче обычного (например, маяк). */
  strength: number;
}

/** Мягкое тёплое пятно: тёплый центр, плавный спад к краю. Для ореола и круга на земле. */
function radialTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture("nightHaloTex", { width: 128, height: 128 }, scene, false);
  tex.hasAlpha = true;
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,220,140,1)");
  g.addColorStop(0.35, "rgba(255,190,90,0.45)");
  g.addColorStop(1, "rgba(255,160,60,0)");
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  tex.update();
  return tex;
}

function glowMat(scene: Scene, name: string, tex: DynamicTexture): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.diffuseTexture = tex;
  m.emissiveTexture = tex;
  m.opacityTexture = tex;
  m.disableLighting = true;
  m.backFaceCulling = false;
  return m;
}

export class NightLights {
  private readonly lamps: PointLight[] = [];
  private readonly glow: GlowLayer;
  private readonly halos: Mesh[] = [];
  private readonly pools: Mesh[] = [];
  private readonly haloMat: StandardMaterial;
  private readonly poolMat: StandardMaterial;
  private spots: LampSpot[] = [];
  private nightMix = 0;
  /** Камера, от которой выбираем ближайшие фонари. */
  private cameraPos = new Vector3();

  constructor(scene: Scene) {
    this.glow = new GlowLayer("nightGlow", scene, { mainTextureFixedSize: 512, blurKernelSize: 32 });
    this.glow.intensity = 0.0;

    const tex = radialTexture(scene);
    this.haloMat = glowMat(scene, "nightHaloMat", tex);
    this.poolMat = glowMat(scene, "nightPoolMat", tex);

    for (let k = 0; k < MAX_LIGHTS; k++) {
      const light = new PointLight(`lamp_${k}`, Vector3.Zero(), scene);
      light.diffuse = new Color3(1, 0.82, 0.5);
      light.specular = new Color3(0.2, 0.15, 0.1);
      light.range = LAMP_RADIUS * 2.5;
      light.intensity = 0;
      light.setEnabled(false);
      this.lamps.push(light);

      // Ореол: плоскость, всегда повёрнутая к камере.
      const h = MeshBuilder.CreatePlane(`halo_${k}`, { size: 1 }, scene);
      h.billboardMode = Mesh.BILLBOARDMODE_ALL;
      h.material = this.haloMat;
      h.isPickable = false;
      h.setEnabled(false);
      this.halos.push(h);

      // Круг света на земле: плоский диск на траве.
      const pl = MeshBuilder.CreateGround(`pool_${k}`, { width: 1, height: 1 }, scene);
      pl.material = this.poolMat;
      pl.isPickable = false;
      pl.setEnabled(false);
      this.pools.push(pl);
    }
  }

  /** Список точек света. Вызывается при изменении построек. */
  setSpots(spots: LampSpot[]): void {
    this.spots = spots;
    this.applyNight();
  }

  setCamera(position: Vector3): void {
    this.cameraPos.copyFrom(position);
  }

  /** nightMix из sunAt: 0 — день, 1 — ночь. */
  setNight(nightMix: number): void {
    this.nightMix = Math.min(1, Math.max(0, nightMix));
    this.applyNight();
  }

  /** Точки света, ближайшие к камере первыми. */
  private spotsRanked(): LampSpot[] {
    return [...this.spots].sort(
      (a, b) => Vector3.DistanceSquared(a.position, this.cameraPos) - Vector3.DistanceSquared(b.position, this.cameraPos),
    );
  }

  /** Раз в обновление: выбираем ближайшие огни и выставляем лампы, ореолы и круги. */
  private applyNight(): void {
    const n = this.nightMix;
    this.glow.intensity = 0.4 + 0.9 * n;
    const ranked = this.spotsRanked();

    for (let k = 0; k < this.lamps.length; k++) {
      const lamp = this.lamps[k];
      const halo = this.halos[k];
      const pool = this.pools[k];
      const spot = ranked[k];
      if (!spot || n <= 0.02) {
        lamp.intensity = 0;
        lamp.setEnabled(false);
        halo.setEnabled(false);
        pool.setEnabled(false);
        continue;
      }
      lamp.position.copyFrom(spot.position);
      lamp.range = spot.radius * 2.5;
      lamp.intensity = 0.9 * n * spot.strength;
      lamp.setEnabled(true);

      halo.position.copyFrom(spot.position);
      const hs = spot.radius * 0.9 * spot.strength;
      halo.scaling.set(hs, hs, hs);
      halo.setEnabled(true);

      pool.position.set(spot.position.x, 0.12, spot.position.z);
      pool.scaling.set(spot.radius * 2.4, 1, spot.radius * 2.4);
      pool.setEnabled(true);
    }
    this.haloMat.alpha = 0.85 * n;
    this.poolMat.alpha = 0.55 * n;
  }

  dispose(): void {
    for (const l of this.lamps) l.dispose();
    for (const h of this.halos) h.dispose();
    for (const p of this.pools) p.dispose();
    this.glow.dispose();
    this.haloMat.diffuseTexture?.dispose();
    this.haloMat.dispose();
    this.poolMat.dispose();
  }
}
