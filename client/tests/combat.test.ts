import { check } from "./check";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine.js";
import { Scene } from "@babylonjs/core/scene.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { CombatView, MUZZLE_LATERAL, SPAWN } from "../src/scene/combat";
import { TARGET_SPEC, applyDamage, createTarget, stepTarget, targetHit } from "@buhta/shared/target";


const engine = new NullEngine();
const scene = new Scene(engine);
const flat = { gravity: 9.81, waves: [] };
const combat = new CombatView(scene, { params: () => flat, time: () => 0, blocked: () => false });

const guns = scene.meshes.filter((m) => m.name.startsWith("barrel_")) as Mesh[];
check("guns built on both sides", guns.length === 6, `count=${guns.length}`);

function barrelMouth(gun: Mesh): Vector3 {
  gun.computeWorldMatrix(true);
  const center = gun.getAbsolutePosition();
  const dir = gun.getDirection(new Vector3(0, 1, 0));
  return center.add(dir.scale(0.65));
}

for (const [side, name] of [["port", "port"], ["starboard", "starboard"]] as const) {
  for (const heading of [SPAWN.heading, 0, Math.PI / 2, 3.0]) {
    combat.reset();
    combat.setInput({ throttle: 0, rudder: 0 });
    combat.fire.side = side;
    combat.fire.azimuthDeg = 0;
    combat.fire.elevationDeg = 0;
    combat.setVisible(true);
    (combat as unknown as { state: { heading: number } }).state.heading = heading;
    combat.update(0);

    const gun = guns.find((g) => g.name === `barrel_${name}_0`)!;
    const mouth = barrelMouth(gun);
    const { origin, velocity } = combat.muzzleFor();
    const mouthErr = Math.hypot(mouth.x - origin[0], mouth.y - origin[1], mouth.z - origin[2]);
    const horiz = Math.hypot(velocity[0], velocity[2]);
    const shotDir = [velocity[0] / horiz, velocity[2] / horiz];
    const barrelDir = gun.getDirection(new Vector3(0, 1, 0));
    const bdLen = Math.hypot(barrelDir.x, barrelDir.z);
    const dot = (shotDir[0] * barrelDir.x + shotDir[1] * barrelDir.z) / bdLen;
    check(
      `${name} gun: muzzle at barrel mouth (heading ${heading.toFixed(2)})`,
      mouthErr < 0.05,
      `err=${mouthErr.toFixed(4)}`,
    );
    check(
      `${name} gun: shot follows barrel (heading ${heading.toFixed(2)})`,
      dot > 0.999,
      `cos=${dot.toFixed(5)}`,
    );
  }
}

{
  combat.reset();
  combat.fire.side = "port";
  combat.fire.azimuthDeg = 0;
  (combat as unknown as { state: { heading: number } }).state.heading = SPAWN.heading;
  const { origin } = combat.muzzleFor();
  const s = (combat as unknown as { state: { x: number; z: number } }).state;
  const lateralDist = Math.hypot(origin[0] - s.x, origin[2] - s.z);
  check("muzzle lateral distance matches gun geometry", Math.abs(lateralDist - MUZZLE_LATERAL) < 1e-6, `dist=${lateralDist.toFixed(3)}`);
}

{
  const t = createTarget(TARGET_SPEC);
  const surface = 0;
  const hit = targetHit(TARGET_SPEC, t, TARGET_SPEC.x, 0.5, TARGET_SPEC.z, surface);
  const miss = targetHit(TARGET_SPEC, t, TARGET_SPEC.x + 5, 0.5, TARGET_SPEC.z, surface);
  check("target: hit inside, miss outside", hit && !miss);
  applyDamage(t, 34);
  applyDamage(t, 34);
  applyDamage(t, 34);
  check("target: 3 shots sink it, hp clamps at 0", t.hp === 0);
  check("target: no hits while sunk", !targetHit(TARGET_SPEC, t, TARGET_SPEC.x, 0.5, TARGET_SPEC.z, surface));
  for (let i = 0; i < 600; i++) stepTarget(TARGET_SPEC, t, 1 / 60);
  check("target: respawns after sinking", t.hp === TARGET_SPEC.maxHp && t.sunk === 0, `hp=${t.hp}`);
}

