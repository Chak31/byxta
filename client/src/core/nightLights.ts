import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { PointLight } from "@babylonjs/core/Lights/pointLight.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { MAX_LIGHTS, LAMP_RADIUS } from "@buhta/shared/buildingKinds";

/**
 * Ночное освещение острова.
 *
 * Настоящие источники света (PointLight) дороги, поэтому их не больше MAX_LIGHTS.
 * Ближайшие к камере огни получают свет. Остальные огни светятся через GlowLayer.
 * Под каждым активным огнём лежит мягкое тёплое пятно на земле. Ореолов-спрайтов нет.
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

/** Мягкое тёплое пятно: тёплый центр, плавный спад к краю. */
function radialTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture("nightPoolTex", { width: 128, height: 128 }, scene, false);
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

export class NightLights {
  private readonly lamps: PointLight[] = [];
  private readonly glow: GlowLayer;
  private readonly pools: Mesh[] = [];
  private readonly poolMat: StandardMaterial;
  private spots: LampSpot[] = [];
  private nightMix = 0;
  /** Камера, от которой выбираем ближайшие фонари. */
  private cameraPos = new Vector3();

  constructor(scene: Scene) {
    this.glow = new GlowLayer("nightGlow", scene, { mainTextureFixedSize: 512, blurKernelSize: 32 });
    this.glow.intensity = 0.0;

    const tex = radialTexture(scene);
    this.poolMat = new StandardMaterial("nightPoolMat", scene);
    this.poolMat.diffuseTexture = tex;
    this.poolMat.emissiveTexture = tex;
    this.poolMat.opacityTexture = tex;
    this.poolMat.disableLighting = true;
    this.poolMat.backFaceCulling = false;

    for (let k = 0; k < MAX_LIGHTS; k++) {
      const light = new PointLight(`lamp_${k}`, Vector3.Zero(), scene);
      light.diffuse = new Color3(1, 0.82, 0.5);
      light.specular = new Color3(0.2, 0.15, 0.1);
      light.range = LAMP_RADIUS * 2.5;
      light.intensity = 0;
      light.setEnabled(false);
      this.lamps.push(light);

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

  private applyNight(): void {
    const n = this.nightMix;
    this.glow.intensity = 0.3 + 0.5 * n;
    const ranked = this.spotsRanked();

    for (let k = 0; k < this.lamps.length; k++) {
      const lamp = this.lamps[k];
      const pool = this.pools[k];
      const spot = ranked[k];
      if (!spot || n <= 0.02) {
        lamp.intensity = 0;
        lamp.setEnabled(false);
        pool.setEnabled(false);
        continue;
      }
      lamp.position.copyFrom(spot.position);
      lamp.range = spot.radius * 2.5;
      lamp.intensity = 0.9 * n * spot.strength;
      lamp.setEnabled(true);

      pool.position.set(spot.position.x, 0.12, spot.position.z);
      pool.scaling.set(spot.radius * 2.4, 1, spot.radius * 2.4);
      pool.setEnabled(true);
    }
    this.poolMat.alpha = 0.35 * n;
  }

  dispose(): void {
    for (const l of this.lamps) l.dispose();
    for (const p of this.pools) p.dispose();
    this.glow.dispose();
    this.poolMat.diffuseTexture?.dispose();
    this.poolMat.dispose();
  }
}
