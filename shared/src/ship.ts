import { sampleOcean, type OceanParams } from "./ocean";

export interface ShipConfig {
  length: number;
  beam: number;
  draft: number;
  mass: number;
  pitchInertia: number;
  rollInertia: number;
  buoyancy: number;
  buoyancyDamping: number;
  maxThrust: number;
  linearDrag: number;
  quadraticDrag: number;
  turnRate: number;
  steerSpeed: number;
  yawResponse: number;
  throttleRate: number;
  rudderRate: number;
  keel: number;
  slopePush: number;
}

export const SHIP_CONFIG: ShipConfig = {
  length: 6,
  beam: 2.4,
  draft: 0.5,
  mass: 1,
  pitchInertia: 40,
  rollInertia: 6,
  buoyancy: 8,
  buoyancyDamping: 1.7,
  maxThrust: 4,
  linearDrag: 0.4,
  quadraticDrag: 0.05,
  turnRate: 0.5,
  steerSpeed: 2,
  yawResponse: 1.6,
  throttleRate: 1.2,
  rudderRate: 2.5,
  keel: 2.2,
  slopePush: 2,
};

export interface ShipState {
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  yawRate: number;
  throttle: number;
  rudder: number;
  y: number;
  vy: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  rollRate: number;
}

export interface ShipInput {
  throttle: number;
  rudder: number;
}

export function createShip(x: number, z: number, heading: number, params: OceanParams, t: number, cfg: ShipConfig): ShipState {
  const surface = sampleOcean(params, x, z, t).height;
  return {
    x,
    z,
    heading,
    vx: 0,
    vz: 0,
    yawRate: 0,
    throttle: 0,
    rudder: 0,
    y: surface - cfg.draft,
    vy: 0,
    pitch: 0,
    pitchRate: 0,
    roll: 0,
    rollRate: 0,
  };
}

export function hullPoints(cfg: ShipConfig): Array<[number, number]> {
  const hl = cfg.length / 2;
  const hb = cfg.beam / 2;
  return [
    [hl, -hb],
    [hl, hb],
    [-hl, -hb],
    [-hl, hb],
  ];
}

export function forwardVector(heading: number): [number, number] {
  return [Math.cos(heading), Math.sin(heading)];
}

export function starboardVector(heading: number): [number, number] {
  return [-Math.sin(heading), Math.cos(heading)];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function stepShip(
  s: ShipState,
  input: ShipInput,
  params: OceanParams,
  t: number,
  dt: number,
  cfg: ShipConfig,
): void {
  const [fx, fz] = forwardVector(s.heading);
  const [sx, sz] = starboardVector(s.heading);

  let force = 0;
  let torquePitch = 0;
  let torqueRoll = 0;
  for (const [lx, lz] of hullPoints(cfg)) {
    const wx = s.x + fx * lx + sx * lz;
    const wz = s.z + fz * lx + sz * lz;
    const py = s.y + lx * s.pitch + lz * s.roll;
    const pvy = s.vy + lx * s.pitchRate + lz * s.rollRate;
    const depth = sampleOcean(params, wx, wz, t).height - py;
    const f = cfg.buoyancy * (depth - cfg.draft) - cfg.buoyancyDamping * pvy;
    force += f;
    torquePitch += f * lx;
    torqueRoll += f * lz;
  }

  const center = sampleOcean(params, s.x, s.z, t);
  const slopeX = cfg.slopePush * center.nx;
  const slopeZ = cfg.slopePush * center.nz;

  s.vy += (force / cfg.mass) * dt;
  s.y += s.vy * dt;
  s.pitchRate += (torquePitch / cfg.pitchInertia) * dt;
  s.pitch += s.pitchRate * dt;
  s.rollRate += (torqueRoll / cfg.rollInertia) * dt;
  s.roll += s.rollRate * dt;
  s.pitchRate *= 1 - 0.3 * dt;
  s.rollRate *= 1 - 0.3 * dt;

  s.throttle += (clamp(input.throttle, 0, 1) - s.throttle) * Math.min(1, dt * cfg.throttleRate);
  s.rudder += (clamp(input.rudder, -1, 1) - s.rudder) * Math.min(1, dt * cfg.rudderRate);

  const fwd = s.vx * fx + s.vz * fz;
  const authority = Math.min(1, Math.abs(fwd) / cfg.steerSpeed);
  const targetYaw = s.rudder * cfg.turnRate * authority * (fwd < 0 ? -1 : 1);
  s.yawRate += (targetYaw - s.yawRate) * Math.min(1, dt * cfg.yawResponse);
  s.heading += s.yawRate * dt;

  const [nfx, nfz] = forwardVector(s.heading);
  const [nsx, nsz] = starboardVector(s.heading);
  const thrust = s.throttle * cfg.maxThrust;
  const speed = Math.hypot(s.vx, s.vz);
  const drag = cfg.linearDrag + cfg.quadraticDrag * speed;
  const ax = slopeX + thrust * nfx - drag * s.vx;
  const az = slopeZ + thrust * nfz - drag * s.vz;
  s.vx += ax * dt;
  s.vz += az * dt;

  const lateral = s.vx * nsx + s.vz * nsz;
  const grip = Math.min(1, dt * cfg.keel);
  s.vx -= lateral * grip * nsx;
  s.vz -= lateral * grip * nsz;

  s.x += s.vx * dt;
  s.z += s.vz * dt;
}
