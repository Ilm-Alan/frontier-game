//every spot of every Faraday treasure chest, and every quest container, is a find a player can
// actually reach. Each test plays its route through the client's movement at 60 fps, sending every wire sample to the
// server's validator as the client does: runs, jumps from the deck up whatever the find is tucked on, and walks to it
// along its top, or walks up to the front of one standing on the deck. Routes are authored waypoints, not pins on the
// props: movement, footing and the validator decide whether they hold.
import { REACH } from "../../src/shared/reach";
import { describe, expect, test } from "bun:test";
import { newGuard, validateMove } from "../../src/server/shard/movement";
import { FARADAY_STATION } from "../../content/zones/faraday-station";
import { encodeMessage, type Motion, type Vec3 } from "../../src/shared/protocol";
import { roomBoxes, WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";
import { createWorld, GRAVITY, initialMotion, JUMP_SPEED, RUN_SPEED, STEP_HEIGHT } from "../../src/shared/ground";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

const station = createWorld(STATION_LAYOUTS.flatMap(roomBoxes));
const { collides, groundHeight, stepMovement } = station;

/**
 * Each find's routes from a spot on the deck, one per chest spot in order (a container has one): waypoints in order, a
 * jump wherever the next is higher than a step, the last on the find's own top. The find's position ends every route
 * to a find on a top; one standing on the deck (a locker) is a solid, and its route ends in front of it.
 */
const ROUTES: Readonly<Record<string, readonly (readonly Vec3[])[]>> = {
  // North stack; onto the conveyor and its north crate; up Arrivals' shuttle freight.
  SPINE_STACK_CACHE: [
    [[0.5, 0, -59.25], [1.75, 1.26, -60.75], [2.75, 2.61, -62.25]],
    [[-2.5, 0, -56], [-4.75, 0.9, -57]],
    [[-7.5, 0, 5], [-9.4, 0.81, 5.8]],
  ],
  // South stack; onto the conveyor and its south crate; onto the window freight step and up the inspection crate.
  SPINE_CUSTOMS_CACHE: [
    [[0.5, 0, -41], [1.75, 1.23, -42.5], [2.5, 2.4, -43.5]],
    [[-2.5, 0, -45], [-4.75, 0.9, -46.25]],
    [[0.5, 0, -48], [2.5, 0.6, -49.5]],
  ],
  // Welding bench, its hood, the press's crown; or the cutting table, its bridge and across to the east rack's stock; or
  // in the Cutting Yard from the floor onto the freight lashed to the hull's jig and up its top crate.
  PRESS_TOP_CACHE: [
    [[-33.35, 0, -1.6], [-34.75, 0.99, -2.75], [-35.1, 2.46, -3.2], [-33.8, 3.99, -5]],
    [[-21.9, 0, -3], [-22.9, 0.9, -4.75], [-23.75, 1.8, -5.2]],
    [[-26.8, 0, 25.9], [-26.78, 1.66, 27.8], [-27.93, 2.68, 27.74]],
  ],
  // Welding bench and hood; from the hood up onto the press's crown; the east crate stack.
  WELDING_HOOD_CACHE: [
    [[-33.35, 0, -1.6], [-34.75, 0.99, -2.75], [-35.1, 2.46, -3.2]],
    [[-33.35, 0, -1.6], [-34.75, 0.99, -2.75], [-35.1, 2.46, -3.2], [-33.8, 3.99, -5]],
    [[-20.2, 0, -2.5], [-19.5, 1.02, -4.5]],
  ],
  // Up the east stack onto the east catwalk, then along it north for the second spot; up the west stack (the south piece
  // of the west catwalk, broken over the Freight Lock's opening) for the third; onto the lock's hangar door stack for the fourth.
  LIFT_CATWALK_CACHE: [
    [[8, 0, -76.25], [9.25, 1.26, -77.75], [11, 2.7, -77.5], [12.75, 4.21, -76.75]],
    [[8, 0, -76.25], [9.25, 1.26, -77.75], [11, 2.7, -77.5], [12.75, 4.21, -76.75], [12.75, 4.21, -79.5]],
    [[-7.5, 0, -70.35], [-9.25, 1.17, -71.1], [-11, 2.7, -71.85], [-12.5, 4.21, -72.85]],
    [[-46.4, 0, -83.6], [-46.4, 1.18, -86.1], [-46.4, 2.2, -86.75]],
  ],
  // Up the north-west stack onto the west catwalk's north piece and along it to the north-west stub; up the east stack and
  // along to the north-east stub; up the north-west stack again and to the piece's north end.
  LIFT_STUB_CACHE: [
    [[-7.5, 0, -89.95], [-9.25, 1.11, -90.7], [-10.8, 2.7, -91.35], [-12.5, 4.21, -92.35], [-12.7, 4.21, -94.9], [-6.5, 4.21, -94.9]],
    [[8, 0, -76.25], [9.25, 1.26, -77.75], [11, 2.7, -77.5], [12.75, 4.21, -76.75], [12.75, 4.21, -79.5], [12.7, 4.21, -94.9], [6.5, 4.21, -94.9]],
    [[-7.5, 0, -89.95], [-9.25, 1.11, -90.7], [-10.8, 2.7, -91.35], [-12.5, 4.21, -92.35]],
  ],
  RECOVERY_CRATES_CACHE: [[[5.75, 0, -30.25], [7, 0.9, -31.75], [8.25, 1.8, -33]], [[-11.6, 0, -22.5]], [[-9.3, 0, -37.2]]],
  // Onto the console, the cradle's deck, along it, then up its rail, the ram's top and onto a crown.
  BERTH_CRADLE_CACHE: [
    [[13.25, 0, -20.25], [14.5, 1.17, -21.75], [13, 1.59, -23], [19.25, 1.59, -29], [21.5, 2.01, -29.15], [22.25, 3.33, -29]],
    [[13.25, 0, -20.25], [14.5, 1.17, -21.75], [13, 1.59, -23], [19.25, 1.59, -23], [21.5, 2.01, -22.85], [22.25, 3.33, -23]],
  ],
  GARDEN_CRATE_CACHE: [[[11.8, 0, 19.2]], [[-12, 0, 38.9]]],
  REACTOR_STACK_CACHE: [[[-8, 0, -105], [-9.25, 1.05, -106.5], [-10.25, 1.8, -107.75]], [[8, 0, -105], [9.25, 1.05, -106.5]]],
  // Up the deck past the east cradle to its doors.
  RECOVERY_LOCKER: [[[7.2, 0, -35], [7.8, 0, -39]]],
};
/** Every find and spot the routes climb to: each chest spot, then each container. */
const FINDS: readonly { id: string; label: string; spot: number; position: readonly [number, number, number] }[] = [
  ...FARADAY_STATION.chests.flatMap(chest => chest.spots.map((spot, i) => ({ id: chest.id, label: `${chest.name} (${chest.id}) spot ${i + 1}`, spot: i, position: spot.position }))),
  ...FARADAY_STATION.containers.map(container => ({ id: container.id, label: `${container.name} (${container.id})`, spot: 0, position: container.position })),
];

/**
 * Plays `route` from its first waypoint. Each jump chooses its direction and speed at takeoff so its descending arc
 * reaches the next top; no airborne steering or braking is needed. Grounded movement closes the last few centimetres
 * before continuing to the next waypoint. Returns every frame's motion, reached waypoints and the first rejection.
 */
function climb(route: readonly Vec3[], out = 1.9) {
  let local = initialMotion(route[0]!), accepted = local, path: Vec3[] = [], rejected: string | undefined;
  const guard = newGuard(0), motions: Motion[] = [];
  let next = 1;
  for (let frame = 1; frame <= 60 * 30 && next < route.length; frame++) {
    const [x, y, z] = local.position, [tx, ty, tz] = route[next]!, grounded = local.locomotion === "GROUNDED";
    const away = Math.hypot(tx - x, tz - z);
    const reached = grounded && away < 0.3 && Math.abs(y - ty) < 0.05;
    if (reached) next++;
    const yaw = Math.atan2(tx - x, tz - z), stride = Math.min(RUN_SPEED / 60, away);
    const edge = grounded && groundHeight([x + Math.sin(yaw) * stride, y, z + Math.cos(yaw) * stride]) < y - STEP_HEIGHT;
    const discriminant = JUMP_SPEED ** 2 - 2 * GRAVITY * (ty - y);
    const flight = discriminant >= 0 ? (JUMP_SPEED + Math.sqrt(discriminant)) / GRAVITY : 0;
    // Jump a gap while still supported, even when its far top is slightly lower.
    const jump = !reached && grounded && away <= RUN_SPEED * flight &&
      ((ty - y > STEP_HEIGHT && away < out) || (edge && ty >= y - STEP_HEIGHT));
    const speed = reached ? 0 : jump ? away / flight : grounded ? Math.min(RUN_SPEED, away * 60) : 0;
    local = stepMovement(local, { x: Math.sin(yaw) * speed, z: Math.cos(yaw) * speed, jump, yaw }, 1 / 60, path);
    motions.push(local);
    if (frame % 6 === 0 || next === route.length) {
      const sample = JSON.parse(encodeMessage({ motion: local, path })) as { motion: Motion; path: Vec3[] };
      rejected ??= validateMove(station, accepted, sample.motion, guard, (frame * 1000) / 60, sample.path, RUN_SPEED);
      accepted = sample.motion;
      path = [];
    }
  }
  return { motions, reached: next, final: local, rejected };
}

describe("Faraday's finds", () => {
  for (const find of FINDS) {
    test(`${find.label} is climbed to from the deck, every sample accepted by the server`, () => {
      const route: Vec3[] = [...ROUTES[find.id]![find.spot]!, ...(find.position[1] > 0 ? [[...find.position] as Vec3] : [])];
      expect(route[0]![1]).toBe(0);
      const { motions, reached, final, rejected } = climb(route);
      // Up on the find's top beside it, standing, never inside a solid, and the server took every step.
      expect({ reached, of: route.length }).toEqual({ reached: route.length, of: route.length });
      expect(final.locomotion).toBe("GROUNDED");
      expect(final.position[1]).toBeCloseTo(find.position[1], 1);
      expect(Math.hypot(final.position[0] - find.position[0], final.position[1] - find.position[1], final.position[2] - find.position[2])).toBeLessThan(REACH.loot.metres);
      expect(motions.every(({ position }) => !collides(position))).toBe(true);
      expect(rejected).toBeUndefined();
    });
  }
});
