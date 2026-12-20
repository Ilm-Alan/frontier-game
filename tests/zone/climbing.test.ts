import { describe, expect, test } from "bun:test";
import { newGuard, validateMove } from "../../src/server/shard/movement";
import { encodeMessage, type Motion, type Vec3 } from "../../src/shared/protocol";
import { crateStackCrates, type PropSlot, roomBoxes, WORLD_ID, ZONE_LAYOUTS, zoneGeometry } from "../../src/shared/world";
import { createWorld, GRAVITY, initialMotion, JUMP_HEIGHT, JUMP_SPEED, RUN_SPEED, standable, type Box, type GroundWorld, type MoveInput } from "../../src/shared/ground";
import { terrainHeight } from "../../src/shared/terrain";
import { provideGrounds } from "../harness/ground";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

/** An isolated deck with `boxes` on it for one test. */
function onDeck(boxes: Box[], run: (world: GroundWorld) => void) {
  const deck: Box = { id: "test-climb-deck", center: [300, -0.25, 300], size: [40, 0.5, 40], kind: "FLOOR" };
  run(createWorld([deck, ...boxes]));
}

/**
 * Plays `input(frame, motion)` at 60 fps from `start` through the client's movement, sending a wire sample every
 * 100 ms to the server's validator as the client does. Returns every frame's motion and the validator's first rejection.
 */
function play(world: GroundWorld, start: Vec3, frames: number, input: (frame: number, motion: Motion) => MoveInput) {
  let local = initialMotion(start), accepted = local, path: Vec3[] = [], rejected: string | undefined;
  const guard = newGuard(0), motions: Motion[] = [];
  for (let frame = 1; frame <= frames; frame++) {
    local = world.stepMovement(local, input(frame, local), 1 / 60, path);
    motions.push(local);
    if (frame % 6 === 0 || frame === frames) {
      const sample = JSON.parse(encodeMessage({ motion: local, path })) as { motion: Motion; path: Vec3[] };
      rejected ??= validateMove(world, accepted, sample.motion, guard, (frame * 1000) / 60, sample.path,
        RUN_SPEED);
      accepted = sample.motion;
      path = [];
    }
  }
  return { motions, final: local, rejected };
}

const north = (jumpAt: number[] = [], speed = RUN_SPEED) => (frame: number): MoveInput =>
  ({ x: 0, z: -speed, jump: jumpAt.includes(frame), yaw: Math.PI });

/** Choose the whole horizontal trajectory on takeoff, reaching the target on the descending arc. */
function launch(from: Vec3, to: Vec3): Pick<MoveInput, "x" | "z"> {
  const flight = (JUMP_SPEED + Math.sqrt(JUMP_SPEED ** 2 - 2 * GRAVITY * (to[1] - from[1]))) / GRAVITY;
  const x = (to[0] - from[0]) / flight, z = (to[2] - from[2]) / flight;
  expect(Math.hypot(x, z)).toBeLessThanOrEqual(RUN_SPEED);
  return { x, z };
}

describe("standing on props", () => {
  // An 8 m run of prop between z 290 and 298; the runner starts 3 m south of it, running north, and jumps 2 m out.
  const long = (height: number, kind: Box["kind"] = "FIXTURE"): Box =>
    ({ id: "test-prop", center: [300, height / 2, 294], size: [2, height, 8], kind });

  test("a running jump lands on a desk-high top, walks along it and drops off the far edge", () => {
    onDeck([long(1.2)], world => {
      const { motions, final, rejected } = play(world, [300, 0, 301], 130, north([8]));
      const onTop = motions.filter(({ position: [, y, z], locomotion }) =>
        locomotion === "GROUNDED" && Math.abs(y - 1.2) < 1e-6 && z < 298 && z > 290);
      // Several grounded frames on the top, moving north along it.
      expect(onTop.length).toBeGreaterThan(5);
      expect(onTop.at(-1)!.position[2]).toBeLessThan(onTop[0]!.position[2] - 1);
      // Past the far edge it fell back to the deck and runs on.
      expect(final.position[2]).toBeLessThan(290 - 1);
      expect(final.position[1]).toBe(0);
      expect(final.locomotion).toBe("GROUNDED");
      expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
      expect(rejected).toBeUndefined();
    });
  });

  test("a jump at a side taller than a jump, or at a wall of any height, never gets over it", () => {
    for (const wall of [long(JUMP_HEIGHT + 0.2), long(0.8, "WALL")])
      onDeck([wall], world => {
        const { motions, final, rejected } = play(world, [300, 0, 301], 90, north([8]));
        expect(motions.every(({ position: [, , z] }) => z > 298)).toBe(true);
        expect(final.position[1]).toBe(0);
        expect(final.locomotion).toBe("GROUNDED");
        expect(rejected).toBeUndefined();
      });
  });

  test("the server rejects footing that rises more than a step without a jump", () => {
    onDeck([long(1.2)], world => {
      // Straight up beside the crate, then across onto its top, all while claiming to stay on the ground.
      const start = initialMotion([300, 0, 298.4]);
      const up: Vec3 = [300, 1.2, 298.4], top: Vec3 = [300, 1.2, 297.9];
      expect(world.groundHeight(top)).toBe(1.2);
      const climbed: Motion = { ...initialMotion(top), velocity: [0, 0, -5] };
      expect(validateMove(world, start, climbed, newGuard(0), 100, [up], RUN_SPEED)).toBe("AIR_STATE");
    });
  });
});

describe("the station's props", () => {
  const world = createWorld(STATION_LAYOUTS.flatMap(roomBoxes));
  const props = STATION_LAYOUTS.flatMap(({ props }) => props);
  const slot = (id: string) => props.find(candidate => candidate.id === id)!;
  const topsOf = (id: string) => [...new Set(world.boxes.filter(box => box.id.startsWith(`${id}-`) && standable(box))
    .map(({ center, size }) => center[1] + size[1] / 2))].sort((a, b) => a - b);
  /** The slot's footprint in the world: centre and half extents on the floor. */
  const footprint = ({ at, footprint: [w, , d], yaw }: PropSlot) =>
    ({ x: at[0], z: at[2], half: Math.abs(Math.sin(yaw)) > 0.5 ? [d / 2, w / 2] as const : [w / 2, d / 2] as const });

  /**
   * Run toward the prop, then choose a launch velocity that lands on its top. Only after landing does the runner
   * stop, turn round and walk off the side it came from.
   */
  function jumpOnto(id: string, start: Vec3, toward: Vec3, top: number, out = 1.6) {
    const { x, z, half } = footprint(slot(id));
    const yaw = Math.atan2(toward[0] - start[0], toward[2] - start[2]);
    const over = ([px, , pz]: Vec3, inset: number) => Math.abs(px - x) < half[0] - inset && Math.abs(pz - z) < half[1] - inset;
    const edge = ([px, , pz]: Vec3) => Math.hypot(Math.max(0, Math.abs(px - x) - half[0]), Math.max(0, Math.abs(pz - z) - half[1]));
    let phase: "run" | "land" | "off" = "run", jumped = false, landedAt = 0;
    const { motions, final, rejected } = play(world, start, 220, (frame, motion) => {
      const grounded = motion.locomotion === "GROUNDED";
      if (phase === "land" && grounded) [phase, landedAt] = ["off", frame];
      const jump = phase === "run" && !jumped && grounded && edge(motion.position) < out;
      if (jump) {
        jumped = true;
        phase = "land";
        return { ...launch(motion.position, [toward[0], top, toward[2]]), jump, yaw };
      }
      // Released input cannot brake the flight; wait on the top before walking back.
      const speed = phase === "run" ? RUN_SPEED : phase === "land" || frame < landedAt + 20 ? 0 : -RUN_SPEED;
      return { x: Math.sin(yaw) * speed, z: Math.cos(yaw) * speed, jump: false, yaw };
    });
    // Where it stood on the prop: the heights of its grounded frames over the footprint.
    const stood = motions.filter(({ position, locomotion }) => locomotion === "GROUNDED" && over(position, 0)).map(({ position: [, y] }) => y);
    return { motions, final, rejected, stood };
  }

  test("a jump onto the fabrication terminal's left shoulder clears Adam's neighboring bench", () => {
    const { motions, final, rejected } = play(world, [-20.95, 0, -2.8], 90, frame =>
      ({ x: 0, z: frame <= 35 ? -2.4 : 0, jump: frame === 1, yaw: Math.PI }));
    expect(final.position[0]).toBeCloseTo(-20.95, 5);
    expect(final.position[1]).toBeCloseTo(1.56, 5);
    expect(final.position[2]).toBeCloseTo(-4.2, 5);
    expect(final.locomotion).toBe("GROUNDED");
    expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
    expect(rejected).toBeUndefined();
  });

  for (const { id, start, velocity, axis, beyond, sign } of [
    { id: "recovery-reel--29.2", start: [7.45, 0, -27.6], velocity: [0, -2.8], axis: 2, beyond: -29.5, sign: -1 },
    { id: "recovery-reel--31", start: [6.2, 0, -31.55], velocity: [2.8, 0], axis: 0, beyond: 7.8, sign: 1 },
    { id: "lift-cable-south", start: [-7.45, 0, -73.6], velocity: [0, 2.8], axis: 2, beyond: -71.7, sign: 1 },
    { id: "garden-valve-east", start: [15.2, 0, 34.4], velocity: [0, 2.8], axis: 2, beyond: 36.6, sign: 1 },
  ] as const) {
    test(`a jump clears the empty air above ${id}`, () => {
      expect(world.collides([...start])).toBe(false);
      const { motions, final, rejected } = play(world, [...start], 50, frame =>
        ({ x: velocity[0], z: velocity[1], jump: frame === 1, yaw: Math.atan2(velocity[0], velocity[1]) }));
      expect(sign * (final.position[axis] - beyond)).toBeGreaterThan(0);
      expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
      expect(rejected).toBeUndefined();
    });
  }

  test("a running jump lands on a planter and a crate, and walks off each; the server accepts every sample", () => {
    for (const [id, start, toward, top] of [
      ["arrivals-planter-0", [8.25, 0, 0], [11.25, 0, 0], 0.8],
      ["garden-planter-12.8", [12.8, 0, 36.9], [12.8, 0, 40.9], 0.8],
      ["arrivals-crate-north", [-6.4, 0, -7.4], [-6.4, 0, -11.1], 1.4],
    ] as const) {
      const { motions, final, rejected, stood } = jumpOnto(id, [...start], [...toward], top);
      // On its drawn top (solids round a top to 3 cm).
      expect({ id, onTop: stood.some(y => Math.abs(y - top) <= 0.04), stood }).toEqual({ id, onTop: true, stood });
      expect({ id, floor: final.position[1], grounded: final.locomotion }).toEqual({ id, floor: 0, grounded: "GROUNDED" });
      expect({ id, clear: motions.every(({ position }) => !world.collides(position)), rejected }).toEqual({ id, clear: true, rejected: undefined });
    }
  });

  test("the shuttle freight can be climbed through the low stack, with every jump accepted by the server", () => {
    const destination: Vec3 = [-10.25, 2.4, 10.75];
    const low = slot("arrivals-crates-south"), crown = crateStackCrates(low).at(-1)!;
    const crownZ = low.at[2] + (crown.min[2] + crown.max[2]) / 2;
    const front = low.at[2] - low.footprint[2] / 2;
    let phase: "approach" | "low" | "cache" | "done" = "approach", jumped = false, landedAt = 0;
    const { motions, final, rejected } = play(world, [destination[0], low.at[1], crownZ - 3.5], 180, (frame, motion) => {
      const [, y, z] = motion.position, grounded = motion.locomotion === "GROUNDED";
      if (phase === "approach" && jumped && grounded && y >= low.at[1] + crown.max[1] - 0.04)
        [phase, landedAt] = ["low", frame];
      if (phase === "low" && frame >= landedAt + 12) [phase, jumped] = ["cache", false];
      if (phase === "cache" && jumped && grounded && Math.abs(y - destination[1]) < 0.04) phase = "done";
      const jump = !jumped && grounded && (phase === "cache" || (phase === "approach" && z >= front - 1.4));
      if (jump) {
        jumped = true;
        const target: Vec3 = phase === "approach" ? [destination[0], low.at[1] + crown.max[1], crownZ] : destination;
        return { ...launch(motion.position, target), jump, yaw: 0 };
      }
      return { x: 0, z: phase === "approach" && !jumped ? RUN_SPEED : 0, jump: false, yaw: 0 };
    });
    // Real movement and footing, not a pin on where the authored crates are laid out.
    expect(motions.some(({ position: [, y], locomotion }) =>
      locomotion === "GROUNDED" && Math.abs(y - low.at[1] - crown.max[1]) < 0.04)).toBe(true);
    expect(phase as string).toBe("done");
    expect(final.locomotion).toBe("GROUNDED");
    expect(final.position[1]).toBeCloseTo(destination[1], 1);
    expect(Math.hypot(final.position[0] - destination[0], final.position[2] - destination[2])).toBeLessThan(0.3);
    expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
    expect(rejected).toBeUndefined();
  });

  test("every crate stack's tier is a jump, with room to spare, above the floor or the tier below", () => {
    // Its crates' tops (a wall's pilaster standing into a stack by the wall measures higher, out of reach).
    for (const { id, at, footprint } of props.filter(({ kind }) => kind === "crateStack")) {
      let below = at[1];
      for (const top of topsOf(id).filter(top => top <= at[1] + footprint[1] + 0.05)) {
        expect({ prop: id, top, climb: top - below <= JUMP_HEIGHT - 0.25 }).toEqual({ prop: id, top, climb: true });
        below = top;
      }
    }
  });

  test("a player climbs an Arrivals crate stack tier by tier, and the server accepts every sample", () => {
    const stack = slot("arrivals-stores");
    const { min, max } = crateStackCrates(stack).at(-1)!, high = max[1];
    const crown = { x: stack.at[0] + (min[0] + max[0]) / 2, z: stack.at[2] + (min[2] + max[2]) / 2 };
    const east = stack.at[0] + stack.footprint[0] / 2, crownEast = stack.at[0] + max[0];
    // Land on the exposed row first, then launch from that footing onto the crown.
    const row: Vec3 = [crownEast + 0.6, 0, crown.z];
    row[1] = world.groundHeight(row, JUMP_HEIGHT);
    let phase: "run" | "climb" | "done" = "run", jumped = false;
    const west = -Math.PI / 2;
    const { motions, final, rejected } = play(world, [east + 2.2, 0, crown.z], 200, (_, motion) => {
      const [x, y] = motion.position, grounded = motion.locomotion === "GROUNDED";
      if (phase === "run" && jumped && grounded && y > 0.5) [phase, jumped] = ["climb", false];
      if (phase === "climb" && jumped && grounded) phase = "done";
      const jump = !jumped && grounded && (phase === "climb" || (phase === "run" && x - east < 1.4));
      if (jump) {
        jumped = true;
        const target: Vec3 = phase === "run" ? row : [crown.x, high, crown.z];
        return { ...launch(motion.position, target), jump, yaw: west };
      }
      return { x: phase === "run" && !jumped ? -RUN_SPEED : 0, z: 0, jump: false, yaw: west };
    });
    const grounded = motions.filter(({ locomotion }) => locomotion === "GROUNDED").map(({ position: [, y] }) => y);
    // It stood on the row on the way up, then on the crown.
    expect(grounded.some(y => y > 0.5 && y < high - 0.3)).toBe(true);
    expect(phase as string).toBe("done");
    expect(final.position[1]).toBeCloseTo(high, 1);
    expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
    expect(rejected).toBeUndefined();
  });
});

describe("open-ground low props on Tycho", () => {
  test("a lunar jump sails cleanly over top of the moon buggy and lands on the far side, or lands on top of it", async () => {
    await provideGrounds();
    const { world } = zoneGeometry("TYCHO"), terrain = world.terrain!;
    const groundY = (x: number, z: number) => terrainHeight(terrain, x, z);

    // Jump straight across the buggy at (-28, 704.5) from east to west.
    const over = play(world, [-24.5, groundY(-24.5, 704.5), 704.5], 160, frame =>
      ({ x: -RUN_SPEED, z: 0, jump: frame === 8, yaw: -Math.PI / 2 }));
    expect(over.final.position[0]).toBeLessThan(-31);
    expect(over.final.locomotion).toBe("GROUNDED");
    expect(over.motions.some(({ position: [x, y] }) => Math.abs(x + 28) < 1 && y > 21.5)).toBe(true);
    expect(over.motions.every(({ position }) => !world.collides(position))).toBe(true);
    expect(over.rejected).toBeUndefined();

    // Slower jump lands right on top of the moon buggy's standable body.
    const onto = play(world, [-25.0, groundY(-25.0, 704.5), 704.5], 140, frame =>
      ({ x: frame <= 8 ? -2.2 : 0, z: 0, jump: frame === 8, yaw: -Math.PI / 2 }));
    expect(onto.final.locomotion).toBe("GROUNDED");
    expect(onto.final.position[1]).toBeGreaterThan(20.8);
    expect(onto.final.position[1]).toBeLessThan(21.4);
    expect(onto.motions.every(({ position }) => !world.collides(position))).toBe(true);
    expect(onto.rejected).toBeUndefined();
  });

  test("low props across Tycho (pad rim lamp, pad console, gas bottles, pump, claims pallet) never block jumping over them", async () => {
    await provideGrounds();
    const { world } = zoneGeometry("TYCHO"), terrain = world.terrain!;
    const cases: readonly { name: string; start: [number, number]; dir: [number, number]; pass: (p: Vec3) => boolean }[] = [
      { name: "pad rim lamp", start: [0, 697.8], dir: [0, 1], pass: p => p[2] > 701.2 },
      { name: "pad console", start: [4.2, 699.6], dir: [1, 0], pass: p => p[0] > 8.2 },
      { name: "gas bottle rack", start: [-15.6, 702.0], dir: [0, 1], pass: p => p[2] > 706.5 },
      { name: "pump station pump", start: [-40.5, 586.5], dir: [0, 1], pass: p => p[2] > 592.0 },
      { name: "claims sack pallet", start: [-542.0, -236.5], dir: [0, -1], pass: p => p[2] < -241.5 },
    ];
    for (const { name, start: [sx, sz], dir: [dx, dz], pass } of cases) {
      const { motions, final, rejected } = play(world, [sx, terrainHeight(terrain, sx, sz), sz], 160, frame =>
        ({ x: dx * RUN_SPEED, z: dz * RUN_SPEED, jump: frame === 8, yaw: Math.atan2(dx, dz) }));
      expect({ name, cleared: pass(final.position), at: final.position, rejected })
        .toEqual({ name, cleared: true, at: final.position, rejected: undefined });
      expect(motions.every(({ position }) => !world.collides(position))).toBe(true);
    }
  });
});
