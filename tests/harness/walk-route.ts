// A captain running a route with a zone's own movement step, as the game moves one: for places no path plans
// (shared/navigation.ts plans an enemy's walk: no drops, and no stair steeper than its cells climb).
import { initialMotion, RUN_SPEED } from "../../src/shared/ground";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { zoneGeometry } from "../../src/shared/world";

export type Walked = ReturnType<typeof initialMotion>;

/**
 * Runs in `zoneId` from `from` toward each of `stops` in turn (x, z), up to `seconds` each, jumping as it sets off for
 * the stops named in `jumps`, then stands a moment so a fall lands. Returns where the captain ends.
 */
export function runRoute(zoneId: string, from: Readonly<Vec3>, stops: readonly (readonly [number, number])[], seconds = 12, jumps: readonly number[] = []): Walked {
  const { world } = zoneGeometry(zoneId);
  let motion = initialMotion([...from]);
  stops.forEach(([x, z], k) => {
    for (let frame = 0; frame < seconds * 60; frame++) {
      const dx = x - motion.position[0], dz = z - motion.position[2], d = Math.hypot(dx, dz);
      if (d < 0.15) break;
      motion = world.stepMovement(motion, { x: dx / d * RUN_SPEED, z: dz / d * RUN_SPEED, jump: frame === 0 && jumps.includes(k), yaw: Math.atan2(dx, dz) }, 1 / 60);
    }
  });
  for (let frame = 0; frame < 90; frame++) motion = world.stepMovement(motion, { x: 0, z: 0, jump: false, yaw: 0 }, 1 / 60);
  return motion;
}
