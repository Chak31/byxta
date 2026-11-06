export interface Projectile {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
}

export interface BallisticConfig {
  gravity: number;
  drag: number;
  maxAge: number;
  step: number;
}

export const BALLISTICS: BallisticConfig = {
  gravity: 9.81,
  drag: 0.01,
  maxAge: 10,
  step: 1 / 120,
};

export interface ImpactProbe {
  surface: (x: number, z: number) => number;
  land: (x: number, z: number) => boolean;
  hit: (x: number, y: number, z: number) => boolean;
}

export type Impact = {
  kind: "water" | "land" | "timeout" | "hit";
  x: number;
  y: number;
  z: number;
  age: number;
  speed: number;
};

export function launchProjectile(
  origin: [number, number, number],
  velocity: [number, number, number],
): Projectile {
  return {
    x: origin[0],
    y: origin[1],
    z: origin[2],
    vx: velocity[0],
    vy: velocity[1],
    vz: velocity[2],
    age: 0,
  };
}

export function advanceProjectile(p: Projectile, dt: number, cfg: BallisticConfig, probe: ImpactProbe): Impact | null {
  let remaining = dt;
  while (remaining > 0) {
    const h = Math.min(cfg.step, remaining);
    remaining -= h;

    const speed = Math.hypot(p.vx, p.vy, p.vz);
    const k = cfg.drag * speed;
    const px = p.x;
    const py = p.y;
    const pz = p.z;
    p.vx -= k * p.vx * h;
    p.vy -= (cfg.gravity + k * p.vy) * h;
    p.vz -= k * p.vz * h;
    p.x += p.vx * h;
    p.y += p.vy * h;
    p.z += p.vz * h;
    p.age += h;
    const impactSpeed = Math.hypot(p.vx, p.vy, p.vz);

    if (probe.hit(p.x, p.y, p.z)) {
      return { kind: "hit", x: p.x, y: p.y, z: p.z, age: p.age, speed: impactSpeed };
    }

    const sea = probe.surface(p.x, p.z);
    if (p.y <= sea) {
      const d0 = py - probe.surface(px, pz);
      const d1 = p.y - sea;
      const u = d0 > 0 ? Math.min(1, d0 / (d0 - d1)) : 0;
      const x = px + (p.x - px) * u;
      const z = pz + (p.z - pz) * u;
      return {
        kind: "water",
        x,
        y: probe.surface(x, z),
        z,
        age: p.age - h * (1 - u),
        speed: impactSpeed,
      };
    }
    if (probe.land(p.x, p.z) && p.y < 2) {
      return { kind: "land", x: p.x, y: p.y, z: p.z, age: p.age, speed: impactSpeed };
    }
    if (p.age >= cfg.maxAge) {
      return { kind: "timeout", x: p.x, y: p.y, z: p.z, age: p.age, speed: impactSpeed };
    }
  }
  return null;
}
