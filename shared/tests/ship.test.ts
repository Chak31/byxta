import { check } from "./check";
import { makeWaves, type OceanParams } from "../src/ocean";
import { SHIP_CONFIG, createShip, stepShip, type ShipState } from "../src/ship";
import { BALLISTICS, advanceProjectile, launchProjectile, type ImpactProbe } from "../src/cannon";

const open: ImpactProbe = { surface: () => 0, land: () => false, hit: () => false };


const CALM: OceanParams = { gravity: 9.81, waves: [] };
const DT = 1 / 240;

{
  const v = 18;
  const angle = (35 * Math.PI) / 180;
  const p = launchProjectile([0, 0, 0], [v * Math.cos(angle), v * Math.sin(angle), 0]);
  const cfg = { ...BALLISTICS, drag: 0 };
  let impact = null;
  for (let i = 0; i < 100000 && !impact; i++) {
    impact = advanceProjectile(p, 1 / 60, cfg, open);
  }
  const expected = (v * v * Math.sin(2 * angle)) / 9.81;
  const range = impact ? impact.x : NaN;
  const err = Math.abs(range - expected) / expected;
  check("ballistics range matches formula (no drag)", !!impact && err < 0.01, `range=${range.toFixed(2)} formula≈${expected.toFixed(2)} err=${(err * 100).toFixed(2)}%`);
}

{
  const p = launchProjectile([0, 3, 0], [0, 0, 0]);
  const impact = advanceProjectile(p, 1, BALLISTICS, open);
  check("projectile hits water with a valid impact point", impact !== null && impact.kind === "water" && Math.abs(impact.y) < 1e-6, `kind=${impact?.kind} y=${impact?.y}`);
}

{
  const s: ShipState = createShip(0, 0, 0, CALM, 0, SHIP_CONFIG);
  for (let i = 0; i < 10 / DT; i++) stepShip(s, { throttle: 0, rudder: 0 }, CALM, i * DT, DT, SHIP_CONFIG);
  const settled = Math.abs(s.y + SHIP_CONFIG.draft) < 0.01 && Math.abs(s.pitch) < 0.01 && Math.abs(s.roll) < 0.01;
  check("ship settles at draft on calm water", settled, `y=${s.y.toFixed(4)} pitch=${s.pitch.toFixed(4)} roll=${s.roll.toFixed(4)}`);
}

{
  const waves = makeWaves("choppy", 10);
  const s: ShipState = createShip(-24, -6, 0, waves, 0, SHIP_CONFIG);
  let maxPitch = 0;
  let maxRoll = 0;
  let maxHeave = 0;
  let finite = true;
  for (let i = 0; i < 30 / DT; i++) {
    stepShip(s, { throttle: 0, rudder: 0 }, waves, i * DT, DT, SHIP_CONFIG);
    maxPitch = Math.max(maxPitch, Math.abs(s.pitch));
    maxRoll = Math.max(maxRoll, Math.abs(s.roll));
    maxHeave = Math.max(maxHeave, Math.abs(s.y));
    if (!Number.isFinite(s.y) || !Number.isFinite(s.pitch) || !Number.isFinite(s.roll)) finite = false;
  }
  check("ship stays stable on choppy waves", finite && maxPitch < 0.8 && maxRoll < 0.8 && maxHeave < 3, `pitch≤${maxPitch.toFixed(3)} roll≤${maxRoll.toFixed(3)} heave≤${maxHeave.toFixed(3)}`);
}

{
  const s: ShipState = createShip(0, 0, 0, CALM, 0, SHIP_CONFIG);
  for (let i = 0; i < 30 / DT; i++) stepShip(s, { throttle: 1, rudder: 0 }, CALM, i * DT, DT, SHIP_CONFIG);
  const speed = Math.hypot(s.vx, s.vz);
  check("throttle drives ship forward", s.x > 50 && speed > 5, `speed=${speed.toFixed(2)} x=${s.x.toFixed(1)}`);
}

{
  const s: ShipState = createShip(0, 0, 0, CALM, 0, SHIP_CONFIG);
  for (let i = 0; i < 20 / DT; i++) stepShip(s, { throttle: 0.6, rudder: 0.8 }, CALM, i * DT, DT, SHIP_CONFIG);
  check("rudder turns ship", Math.abs(s.heading) > 0.5, `heading=${s.heading.toFixed(3)}`);
}

