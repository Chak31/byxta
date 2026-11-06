import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { sampleOcean, type OceanParams } from "@buhta/shared/ocean";
import {
  SHIP_CONFIG,
  createShip,
  forwardVector,
  starboardVector,
  stepShip,
  type ShipInput,
  type ShipState,
} from "@buhta/shared/ship";
import { BALLISTICS, advanceProjectile, launchProjectile, type Impact, type Projectile } from "@buhta/shared/cannon";
import {
  TARGET_SPEC,
  applyDamage,
  createTarget,
  stepTarget,
  targetAlive,
  targetHit,
  type TargetState,
} from "@buhta/shared/target";

export interface SeaContext {
  params: () => OceanParams;
  time: () => number;
  blocked: (x: number, z: number) => boolean;
}

export interface FireSettings {
  side: "port" | "starboard";
  elevationDeg: number;
  azimuthDeg: number;
  power: number;
}

export const SPAWN = { x: -24, z: -6, heading: -(3 * Math.PI) / 4 };
export const MUZZLE_LATERAL = SHIP_CONFIG.beam / 2 + 1.3;
export const MUZZLE_HEIGHT = SHIP_CONFIG.draft + 0.85;
const BARREL_LENGTH = 1.3;
const GUN_FORWARD = [-1.4, 0, 1.4];
const SHOT_DAMAGE = 34;
const SHIP_SUBSTEP = 1 / 240;
const SINK_DEPTH = 4;
const RING_LIFE = 1.3;

export interface ShotRecord {
  impact: Impact;
  distance: number;
  damage: number;
}

interface Particle {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  gravity: boolean;
}

interface Ring {
  mesh: Mesh;
  material: StandardMaterial;
  life: number;
}

function makeMaterials(scene: Scene) {
  const mat = (name: string, r: number, g: number, b: number, emissive?: [number, number, number]) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = new Color3(r, g, b);
    m.specularColor = new Color3(0.08, 0.08, 0.08);
    if (emissive) m.emissiveColor = new Color3(...emissive);
    return m;
  };
  return {
    hull: mat("hullMat", 0.27, 0.36, 0.42),
    hullDark: mat("hullDarkMat", 0.16, 0.2, 0.24),
    trim: mat("trimMat", 0.86, 0.66, 0.3),
    deck: mat("deckMat", 0.7, 0.5, 0.3),
    wood: mat("woodMat", 0.42, 0.26, 0.16),
    sail: mat("sailMat", 0.95, 0.93, 0.86),
    metal: mat("metalMat", 0.18, 0.18, 0.2),
    red: mat("redMat", 0.78, 0.12, 0.12),
    port: mat("portMat", 0.05, 0.05, 0.06),
    ball: mat("ballMat", 0.12, 0.12, 0.13),
    drop: mat("dropMat", 0.9, 0.97, 1, [0.35, 0.42, 0.45]),
    puff: mat("puffMat", 0.95, 0.95, 0.95, [0.4, 0.4, 0.4]),
    ring: mat("ringMat", 1, 1, 1, [0.7, 0.8, 0.85]),
    green: mat("greenMat", 0.3, 0.85, 0.35, [0.2, 0.5, 0.2]),
    grey: mat("greyMat", 0.46, 0.42, 0.36),
  };
}

type Mats = ReturnType<typeof makeMaterials>;

export class CombatView {
  private readonly root: TransformNode;
  private readonly targetRoot: TransformNode;
  private readonly targetBar: Mesh;
  private readonly sea: SeaContext;
  private readonly mats: Mats;
  private readonly particles: Particle[] = [];
  private readonly rings: Ring[] = [];
  private readonly input: ShipInput = { throttle: 0, rudder: 0 };
  readonly fire: FireSettings = { side: "port", elevationDeg: 35, azimuthDeg: 0, power: 18 };
  private state: ShipState;
  private target: TargetState = createTarget(TARGET_SPEC);
  private projectile: Projectile | null = null;
  private projectileMesh: Mesh | null = null;
  private shotOrigin: [number, number] = [0, 0];
  private last: ShotRecord | null = null;

  constructor(scene: Scene, sea: SeaContext) {
    this.sea = sea;
    this.mats = makeMaterials(scene);
    this.root = new TransformNode("ship", scene);
    this.buildShip(scene);

    this.targetRoot = new TransformNode("target", scene);
    this.buildTarget(scene);
    this.targetBar = this.targetRoot.getChildMeshes().find((m) => m.name === "hpBar") as Mesh;

    this.state = this.spawnState();
  }

  private visible = true;

  setVisible(visible: boolean) {
    this.visible = visible;
    this.root.setEnabled(visible);
    this.targetRoot.setEnabled(visible);
  }

  /** Полностью выключить бой: корабль, мишень, снаряды и следы попаданий. */
  setShowcase(enabled: boolean) {
    this.setVisible(!enabled);
  }

  setInput(patch: Partial<ShipInput>) {
    Object.assign(this.input, patch);
  }

  reset() {
    this.state = this.spawnState();
    this.input.throttle = 0;
    this.input.rudder = 0;
  }

  resetTarget() {
    this.target = createTarget(TARGET_SPEC);
  }

  targetHp(): number {
    return this.target.hp;
  }

  shoot() {
    if (this.projectile) return;
    const { origin, velocity } = this.muzzleFor();
    this.projectile = launchProjectile(origin, velocity);
    this.shotOrigin = [origin[0], origin[2]];
    this.projectileMesh = MeshBuilder.CreateSphere("ball", { diameter: 0.45, segments: 12 }, this.root.getScene());
    this.projectileMesh.material = this.mats.ball;
    this.projectileMesh.isPickable = false;
    this.puff(origin[0], origin[1], origin[2], 6, 2, this.mats.puff);
  }

  muzzleFor(): { origin: [number, number, number]; velocity: [number, number, number] } {
    const s = this.state;
    const [fx, fz] = forwardVector(s.heading);
    const [sx, sz] = starboardVector(s.heading);
    const side = this.fire.side === "starboard" ? 1 : -1;
    const lateral = side * MUZZLE_LATERAL;
    const origin: [number, number, number] = [
      s.x + sx * lateral,
      s.y + MUZZLE_HEIGHT + lateral * s.roll,
      s.z + sz * lateral,
    ];

    const az = (this.fire.azimuthDeg * Math.PI) / 180;
    const el = (this.fire.elevationDeg * Math.PI) / 180;
    const outX = sx * side;
    const outZ = sz * side;
    const hx = Math.cos(az) * outX + Math.sin(az) * fx;
    const hz = Math.cos(az) * outZ + Math.sin(az) * fz;
    const norm = Math.hypot(hx, hz);
    const speed = this.fire.power;
    const velocity: [number, number, number] = [
      (hx / norm) * speed * Math.cos(el) + s.vx,
      speed * Math.sin(el),
      (hz / norm) * speed * Math.cos(el) + s.vz,
    ];
    return { origin, velocity };
  }

  update(dtRaw: number) {
    const dt = Math.min(0.1, Math.max(0, dtRaw));
    const params = this.sea.params();
    const t0 = this.sea.time();

    const n = Math.max(1, Math.ceil(dt / SHIP_SUBSTEP));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const px = this.state.x;
      const pz = this.state.z;
      stepShip(this.state, this.input, params, t0 + i * h, h, SHIP_CONFIG);
      if (this.sea.blocked(this.state.x, this.state.z)) {
        this.state.x = px;
        this.state.z = pz;
        this.state.vx = 0;
        this.state.vz = 0;
      }
    }
    this.placeShip();
    this.updateTarget(dt, params, t0);

    if (this.projectile && this.projectileMesh) {
      const seaNow = this.sea.time();
      const targetSurface = sampleOcean(params, TARGET_SPEC.x, TARGET_SPEC.z, seaNow).height;
      const impact = advanceProjectile(this.projectile, dt, BALLISTICS, {
        surface: (x, z) => sampleOcean(params, x, z, seaNow).height,
        land: (x, z) => this.sea.blocked(x, z),
        hit: (x, y, z) => targetHit(TARGET_SPEC, this.target, x, y, z, targetSurface),
      });
      this.projectileMesh.position.set(this.projectile.x, this.projectile.y, this.projectile.z);
      if (impact) {
        this.onImpact(impact);
        this.projectile = null;
        this.projectileMesh.dispose();
        this.projectileMesh = null;
      }
    }

    this.stepEffects(dt);
  }

  readout(): string {
    const [fx, fz] = forwardVector(this.state.heading);
    const forward = this.state.vx * fx + this.state.vz * fz;
    const deg = (r: number) => ((r * 180) / Math.PI).toFixed(1);
    const lines = [
      `Ход: ${forward.toFixed(1)} м/с · курс ${deg(this.state.heading)}° · газ ${this.state.throttle.toFixed(2)} · руль ${this.state.rudder.toFixed(2)}`,
      `Качка: ${deg(this.state.pitch)}° / ${deg(this.state.roll)}°`,
      targetAlive(this.target)
        ? `Мишень: ${this.target.hp} из ${TARGET_SPEC.maxHp}`
        : this.target.respawnIn > 0
          ? `Мишень потоплена, возрождение через ${this.target.respawnIn.toFixed(1)} с`
          : "Мишень потоплена",
    ];
    if (this.last) {
      const i = this.last.impact;
      const label = i.kind === "hit" ? `мишень (−${this.last.damage})` : i.kind === "water" ? "вода" : i.kind === "land" ? "остров" : "мимо";
      lines.push(`Выстрел: ${label} · дальность ${this.last.distance.toFixed(1)} · время ${i.age.toFixed(2)} с`);
    }
    return lines.join("\n");
  }

  private spawnState(): ShipState {
    return createShip(SPAWN.x, SPAWN.z, SPAWN.heading, this.sea.params(), this.sea.time(), SHIP_CONFIG);
  }

  private updateTarget(dt: number, params: OceanParams, t: number) {
    const sample = sampleOcean(params, TARGET_SPEC.x, TARGET_SPEC.z, t);
    stepTarget(TARGET_SPEC, this.target, dt);
    const sunk = this.target.sunk;
    this.targetRoot.position.set(TARGET_SPEC.x, sample.height - 0.1 - sunk * SINK_DEPTH, TARGET_SPEC.z);
    this.targetRoot.rotation.set(Math.asin(Math.max(-1, Math.min(1, sample.nz))) * 0.8, 0, -Math.asin(Math.max(-1, Math.min(1, sample.nx))) * 0.8);
    const alive = targetAlive(this.target) || sunk < 1;
    this.targetRoot.setEnabled(alive && this.visible);
    this.targetBar.scaling.x = Math.max(0.001, this.target.hp / TARGET_SPEC.maxHp);
  }

  private placeShip() {
    const s = this.state;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.roll, -s.heading, s.pitch);
  }

  private onImpact(impact: Impact) {
    const distance = Math.hypot(impact.x - this.shotOrigin[0], impact.z - this.shotOrigin[1]);
    let damage = 0;
    if (impact.kind === "hit") {
      damage = SHOT_DAMAGE;
      applyDamage(this.target, damage);
      this.puff(impact.x, impact.y, impact.z, 14, 4, this.mats.puff);
      this.splash(impact.x, impact.y, impact.z, impact.speed * 0.5);
    } else if (impact.kind === "water") {
      this.splash(impact.x, impact.y, impact.z, impact.speed);
    } else if (impact.kind === "land") {
      this.puff(impact.x, impact.y, impact.z, 10, 3, this.mats.puff);
    }
    this.last = { impact, distance, damage };
  }

  private splash(x: number, y: number, z: number, speed: number) {
    const strength = Math.min(1.5, speed / 20);
    const count = Math.round(14 + 22 * strength);
    const scene = this.root.getScene();
    for (let i = 0; i < count; i++) {
      const mesh = MeshBuilder.CreateSphere("drop", { diameter: 0.12 + Math.random() * 0.12, segments: 4 }, scene);
      mesh.material = this.mats.drop;
      mesh.isPickable = false;
      mesh.position.set(x + (Math.random() - 0.5) * 0.4, y, z + (Math.random() - 0.5) * 0.4);
      const angle = Math.random() * Math.PI * 2;
      const outward = (0.6 + Math.random()) * (1.5 + 2.5 * strength);
      this.particles.push({
        mesh,
        vx: Math.cos(angle) * outward,
        vy: (3 + Math.random() * 4) * (0.6 + strength),
        vz: Math.sin(angle) * outward,
        life: 1.4 * (0.7 + Math.random() * 0.5),
        gravity: true,
      });
    }

    const ring = MeshBuilder.CreateTorus("ring", { diameter: 1, thickness: 0.08, tessellation: 48 }, scene);
    const material = this.mats.ring.clone(`ringMat_${this.rings.length}`);
    ring.material = material;
    ring.isPickable = false;
    ring.position.set(x, y + 0.05, z);
    this.rings.push({ mesh: ring, material, life: RING_LIFE });
  }

  private puff(x: number, y: number, z: number, count: number, speed: number, material: StandardMaterial) {
    const scene = this.root.getScene();
    for (let i = 0; i < count; i++) {
      const mesh = MeshBuilder.CreateSphere("puff", { diameter: 0.35 + Math.random() * 0.3, segments: 5 }, scene);
      mesh.material = material;
      mesh.isPickable = false;
      mesh.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      this.particles.push({
        mesh,
        vx: Math.cos(angle) * speed * Math.random(),
        vy: speed * (0.5 + Math.random()),
        vz: Math.sin(angle) * speed * Math.random(),
        life: 0.6 + Math.random() * 0.4,
        gravity: false,
      });
    }
  }

  private stepEffects(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      if (p.gravity) p.vy -= 9.81 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const age = 1 - r.life / RING_LIFE;
      if (r.life <= 0) {
        r.mesh.dispose();
        r.material.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const s = 1 + age * 7;
      r.mesh.scaling.set(s, 1, s);
      r.material.alpha = Math.max(0, 1 - age);
    }
  }

  private buildShip(scene: Scene) {
    const L = SHIP_CONFIG.length;
    const B = SHIP_CONFIG.beam;
    const D = SHIP_CONFIG.draft;
    const m = this.mats;
    const add = (mesh: Mesh, mat: StandardMaterial, x = 0, y = 0, z = 0) => {
      mesh.material = mat;
      mesh.parent = this.root;
      mesh.position.set(x, y, z);
      mesh.isPickable = false;
      return mesh;
    };
    const box = (name: string, w: number, h: number, d: number, mat: StandardMaterial, x: number, y: number, z: number) =>
      add(MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene), mat, x, y, z);
    const cyl = (name: string, height: number, dia: number, mat: StandardMaterial, x: number, y: number, z: number, tess = 10) =>
      add(MeshBuilder.CreateCylinder(name, { height, diameter: dia, tessellation: tess }, scene), mat, x, y, z);
    const sail = (name: string, width: number, height: number, x: number, y: number, z: number) => {
      const s = add(MeshBuilder.CreatePlane(name, { width, height }, scene), m.sail, x, y, z);
      s.rotation.y = Math.PI / 2;
      s.material!.backFaceCulling = false;
      return s;
    };

    box("hull", L * 0.82, 1.0, B, m.hull, -0.54, D, 0);
    const bow = cyl("bow", L * 0.3, B, m.hull, L * 0.5, D, 0, 4);
    bow.rotation.z = -Math.PI / 2;
    box("stern", 1.2, 1.0, B * 0.96, m.hull, -2.7, D, 0);
    box("trim", L * 0.84, 0.1, B + 0.04, m.trim, -0.5, D + 0.5, 0);
    for (const side of [-1, 1]) {
      box("stripe", L * 0.8, 0.14, 0.03, m.trim, -0.5, D + 0.22, side * (B / 2 + 0.01));
      box("port", 0.5, 0.35, 0.02, m.port, GUN_FORWARD[1], D + 0.3, side * (B / 2 + 0.01));
    }
    box("deck", L * 0.8, 0.1, B * 0.92, m.deck, -0.5, D + 0.55, 0);
    box("castle", 1.4, 0.9, B * 0.92, m.hull, -2.6, D + 1.0, 0);
    box("castleDeck", 1.5, 0.1, B * 0.98, m.deck, -2.6, D + 1.5, 0);
    box("sternRail", 0.06, 0.5, B * 0.9, m.trim, -3.35, D + 1.8, 0);
    cyl("lantern", 0.3, 0.2, m.trim, -3.2, D + 1.9, 0, 8);
    const wheel = add(MeshBuilder.CreateTorus("wheel", { diameter: 0.7, thickness: 0.07, tessellation: 16 }, scene), m.wood, -2.1, D + 2.0, 0);
    wheel.rotation.z = Math.PI / 2;

    for (const side of [-1, 1]) {
      box("railTop", L * 0.7, 0.06, 0.06, m.trim, -0.6, D + 1.05, side * (B / 2 - 0.05));
      for (let i = 0; i < 7; i++) {
        cyl("post", 0.55, 0.06, m.wood, -2.6 + i * 0.7, D + 0.8, side * (B / 2 - 0.05), 6);
      }
    }

    cyl("mainMast", 5.2, 0.18, m.wood, -1.2, D + 2.6, 0, 10);
    cyl("foreMast", 4.6, 0.16, m.wood, 0.8, D + 2.3, 0, 10);
    cyl("bowsprit", 1.8, 0.12, m.wood, 2.7, D + 0.9, 0, 8).rotation.z = Math.PI / 2;
    for (const [mx, yards] of [
      [-1.2, [D + 3.4, D + 1.9]],
      [0.8, [D + 3.1, D + 1.7]],
    ] as const) {
      for (const y of yards) {
        cyl("yard", 2.2, 0.1, m.wood, mx, y, 0, 6).rotation.x = Math.PI / 2;
      }
      sail("sailUp", 2.0, 1.3, mx + 0.08, yards[0] - 0.65, 0);
      sail("sailLo", 2.0, 1.3, mx + 0.08, yards[1] - 0.65, 0);
    }
    const jib = add(MeshBuilder.CreateDisc("jib", { radius: 1.3, tessellation: 3 }, scene), m.sail, 2.0, D + 1.9, 0);
    jib.rotation.x = Math.PI / 2;
    jib.material!.backFaceCulling = false;
    const flag = add(MeshBuilder.CreatePlane("flag", { width: 0.9, height: 0.45 }, scene), m.red, -0.75, D + 4.95, 0);
    flag.material!.backFaceCulling = false;

    for (const side of [-1, 1]) {
      const name = side > 0 ? "starboard" : "port";
      for (const fx of GUN_FORWARD) {
        box("carriage", 0.7, 0.35, 0.5, m.wood, fx, MUZZLE_HEIGHT - 0.2, side * (B / 2 + 0.3));
        const barrel = cyl(`barrel_${name}_${fx}`, BARREL_LENGTH, 0.22, m.metal, fx, MUZZLE_HEIGHT, side * (B / 2 + BARREL_LENGTH / 2), 10);
        barrel.rotation.x = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
    }
  }

  private buildTarget(scene: Scene) {
    const m = this.mats;
    const add = (mesh: Mesh, mat: StandardMaterial, x = 0, y = 0, z = 0) => {
      mesh.material = mat;
      mesh.parent = this.targetRoot;
      mesh.position.set(x, y, z);
      mesh.isPickable = false;
      return mesh;
    };
    add(MeshBuilder.CreateBox("tHull", { width: 2.6, height: 0.9, depth: 1.5 }, scene), m.wood, 0, 0.2, 0);
    add(MeshBuilder.CreateBox("tDeck", { width: 2.8, height: 0.1, depth: 1.7 }, scene), m.deck, 0, 0.7, 0);
    add(MeshBuilder.CreateCylinder("tMast", { height: 3.0, diameter: 0.12, tessellation: 8 }, scene), m.wood, 0, 2.2, 0);
    const board = add(MeshBuilder.CreatePlane("tBoard", { width: 1.2, height: 1.2 }, scene), m.red, 0, 3.0, 0.1);
    board.material!.backFaceCulling = false;
    add(MeshBuilder.CreateCylinder("tBarrel", { height: 0.6, diameter: 0.4, tessellation: 8 }, scene), m.grey, -0.7, 1.0, 0.3);
    add(MeshBuilder.CreateCylinder("tBarrel2", { height: 0.6, diameter: 0.4, tessellation: 8 }, scene), m.grey, 0.7, 1.0, -0.3);
    const bg = add(MeshBuilder.CreatePlane("hpBg", { width: 2.4, height: 0.26 }, scene), m.hullDark, 0, 4.2, 0);
    bg.material!.backFaceCulling = false;
    const bar = add(MeshBuilder.CreatePlane("hpBar", { width: 2.4, height: 0.2 }, scene), m.green, 0, 4.2, -0.01);
    bar.material!.backFaceCulling = false;
  }
}
