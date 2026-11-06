export interface TargetSpec {
  x: number;
  z: number;
  radius: number;
  maxHp: number;
  bottom: number;
  top: number;
  sinkTime: number;
  respawnTime: number;
}

export const TARGET_SPEC: TargetSpec = {
  x: -6,
  z: -24,
  radius: 1.7,
  maxHp: 100,
  bottom: -0.6,
  top: 3.2,
  sinkTime: 2,
  respawnTime: 6,
};

export interface TargetState {
  hp: number;
  sunk: number;
  respawnIn: number;
}

export function createTarget(spec: TargetSpec): TargetState {
  return { hp: spec.maxHp, sunk: 0, respawnIn: 0 };
}

export function targetAlive(s: TargetState): boolean {
  return s.hp > 0;
}

export function targetHit(spec: TargetSpec, s: TargetState, x: number, y: number, z: number, surfaceY: number): boolean {
  if (!targetAlive(s)) return false;
  const dx = x - spec.x;
  const dz = z - spec.z;
  if (dx * dx + dz * dz > spec.radius * spec.radius) return false;
  return y >= surfaceY + spec.bottom && y <= surfaceY + spec.top;
}

export function applyDamage(s: TargetState, damage: number): void {
  s.hp = Math.max(0, s.hp - damage);
}

export function stepTarget(spec: TargetSpec, s: TargetState, dt: number): void {
  if (s.hp > 0) return;
  if (s.sunk < 1) {
    s.sunk = Math.min(1, s.sunk + dt / spec.sinkTime);
    if (s.sunk >= 1) s.respawnIn = spec.respawnTime;
    return;
  }
  s.respawnIn = Math.max(0, s.respawnIn - dt);
  if (s.respawnIn === 0) {
    s.hp = spec.maxHp;
    s.sunk = 0;
  }
}
