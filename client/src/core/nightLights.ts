import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { PointLight } from "@babylonjs/core/Lights/pointLight.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer.js";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { MAX_LIGHTS, LAMP_RADIUS } from "@buhta/shared/buildingKinds";

/**
 * Ночное освещение острова.
 *
 * Источники света (PointLight) — дорогая штука: каждый лишний свет нагружает
 * видеокарту на каждый пиксель. Поэтому световых ламп не больше MAX_LIGHTS (8).
 * Остальные огни (окна, фонари) светятся только материалом (emissive) и
 * GlowLayer, без ламп.
 *
 * Включение: свет появляется, когда ночь наступает (nightMix растёт от заката),
 * и гаснет на рассвете. Яркость плавно меняется вместе с nightMix.
 */

/** Точка, которая может светить: фонарь, окно, маяк или порт. */
export interface LampSpot {
  id: string;
  /** Мировая позиция источника. */
  position: Vector3;
  /** Радиус освещения в мировых единицах (клетки). */
  radius: number;
  /** Ярче обычного (например, маяк). */
  strength: number;
}

export class NightLights {
  private readonly lamps: PointLight[] = [];
  private readonly glow: GlowLayer;
  private spots: LampSpot[] = [];
  private nightMix = 0;
  /** Камера, от которой выбираем ближайшие фонари. */
  private cameraPos = new Vector3();
  private readonly emissive = new Map<string, StandardMaterial>();

  constructor(private readonly scene: Scene) {
    this.glow = new GlowLayer("nightGlow", scene, { mainTextureFixedSize: 512, blurKernelSize: 24 });
    this.glow.intensity = 0.0;
    for (let k = 0; k < MAX_LIGHTS; k++) {
      const light = new PointLight(`lamp_${k}`, Vector3.Zero(), scene);
      light.diffuse = new Color3(1, 0.82, 0.5);
      light.specular = new Color3(0.2, 0.15, 0.1);
      light.range = LAMP_RADIUS * 2.5;
      light.intensity = 0;
      light.setEnabled(false);
      this.lamps.push(light);
    }
  }

  /** Тёплый свет окна или фонаря: emissive-материал для одного здания. */
  glowMaterialFor(name: string): StandardMaterial {
    let m = this.emissive.get(name);
    if (!m) {
      m = new StandardMaterial(`glowMat_${name}`, this.scene);
      m.diffuseColor = new Color3(0.6, 0.5, 0.35);
      m.specularColor = Color3.Black();
      m.emissiveColor = new Color3(0, 0, 0);
      this.emissive.set(name, m);
    }
    return m;
  }

  /** Отметить мешы, которые должны светиться ночью (окна, фонари, маяк). */
  register(mesh: Mesh): void {
    this.glow.addIncludedOnlyMesh(mesh);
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

  /** Раз в кадр: выбираем ближайшие MAX_LIGHTS огней и выставляем лампы. */
  private applyNight(): void {
    const n = this.nightMix;
    this.glow.intensity = 0.25 + 0.75 * n;
    for (const m of this.emissive.values()) {
      m.emissiveColor = new Color3(0.95, 0.75, 0.35).scale(0.9 * n);
    }
    if (n <= 0.02 || this.spots.length === 0) {
      for (const l of this.lamps) {
        l.intensity = 0;
        l.setEnabled(false);
      }
      return;
    }
    // Ближайшие к камере — первые в списке светящих.
    const ranked = [...this.spots].sort(
      (a, b) => Vector3.DistanceSquared(a.position, this.cameraPos) - Vector3.DistanceSquared(b.position, this.cameraPos),
    );
    for (let k = 0; k < this.lamps.length; k++) {
      const lamp = this.lamps[k];
      const spot = ranked[k];
      if (!spot) {
        lamp.intensity = 0;
        lamp.setEnabled(false);
        continue;
      }
      lamp.position.copyFrom(spot.position);
      lamp.range = spot.radius * 2.5;
      lamp.intensity = 0.9 * n * spot.strength;
      lamp.setEnabled(true);
    }
  }

  dispose(): void {
    for (const l of this.lamps) l.dispose();
    this.glow.dispose();
    for (const m of this.emissive.values()) m.dispose();
    this.emissive.clear();
  }
}
