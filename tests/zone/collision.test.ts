import { describe, expect, test } from "bun:test";
import { newGuard, validateMove, type MovementGuard } from "../../src/server/shard/movement";
import {
  encodeMessage,
  validMotionPath,
  type Motion,
  type MotionAck,
  type Vec3,
} from "../../src/shared/protocol";
import { CONTENT } from "../../src/shared/content";
import { roomBoxes, WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";
import { createWorld, GRAVITY, HEIGHT, JUMP_HEIGHT, JUMP_SPEED, RADIUS, STEP_HEIGHT, initialMotion, RUN_SPEED, type Box, type GroundWorld } from "../../src/shared/ground";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;
/** The hub zone's main pad: where a captain beamed down stands. */
const ARRIVALS_PAD = [...CONTENT.zones[WORLD_ID]!.pads.find(pad => pad.main)!.position] as Vec3;

const world = createWorld(STATION_LAYOUTS.flatMap(roomBoxes));
/** The zone's server-side check of one wire sample at a runner's speed. */
const validate = (world: GroundWorld, previous: Motion, next: Motion, guard: MovementGuard, now: number, path?: Vec3[]) =>
  validateMove(world, previous, next, guard, now, path, RUN_SPEED);
/** A client's wire sample of `motion` and the `path` run since the last, which the server must take: the motion it now holds. */
function taken(world: GroundWorld, accepted: Motion, motion: Motion, path: Vec3[], guard: MovementGuard, now: number): Motion {
  const sample = JSON.parse(encodeMessage({ motion, path }));
  expect(validMotionPath(sample.path)).toBe(true);
  expect(validate(world, accepted, sample.motion, guard, now, sample.path)).toBeUndefined();
  return sample.motion;
}

describe("corner movement", () => {
  test("glancing movement slides around every crate corner at 30 fps and a representative corner at 144/360 fps", () => {
    let curvedSamples = 0;
    const { at: [cx, , cz], footprint } = STATION_LAYOUTS.flatMap(({ props }) => props).find(({ id }) => id === "arrivals-stores")!;
    const [hx, , hz] = footprint.map((size) => size / 2);
    const runCorner = (fps: number, sx: number, sz: number, axis: 0 | 2) => {
      const start: Vec3 = [
        cx + sx * (hx! + (axis === 0 ? 0.36 : 0.15)),
        0,
        cz + sz * (hz! + (axis === 2 ? 0.36 : 0.15)),
      ];
      let local = initialMotion(start),
        accepted = local;
      const guard = newGuard(0);
      let path: Vec3[] = [],
        lastSend = 0;
      for (let frame = 1; frame <= Math.ceil(fps * 0.4); frame++) {
        local = world.stepMovement(
          local,
          {
            x: axis === 0 ? -sx * RUN_SPEED : 0,
            z: axis === 2 ? -sz * RUN_SPEED : 0,
            jump: false,
            yaw: 0,
          },
          1 / fps,
          path,
        );
        expect(world.collides(local.position)).toBe(false);
        expect(
          Math.hypot(local.velocity[0], local.velocity[2]),
        ).toBeLessThanOrEqual(RUN_SPEED + 1e-6);
        const time = (frame * 1000) / fps;
        if (
          time - lastSend >= 100 - 1e-6 ||
          frame === Math.ceil(fps * 0.4)
        ) {
          const sample = JSON.parse(
            encodeMessage({ motion: local, path }),
          ) as { motion: Motion; path: Vec3[] };
          expect(validMotionPath(sample.path)).toBe(true);
          if (!world.clearSweep(accepted.position, sample.motion.position))
            curvedSamples++;
          expect(
            validate(
              world, accepted,
              sample.motion,
              guard,
              time,
              sample.path,
            ),
          ).toBeUndefined();
          accepted = sample.motion;
          path = [];
          lastSend = time;
        }
      }
      expect(
        Math.abs(local.position[axis] - start[axis]),
      ).toBeGreaterThan(2);
      const other = axis === 0 ? 2 : 0;
      expect(
        Math.abs(local.position[other] - start[other]),
      ).toBeGreaterThan(0.2);
    };
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        for (const axis of [0, 2] as const)
          runCorner(30, sx, sz, axis);
    // 144 Hz does not divide the 100 ms send cadence; 360 Hz exercises finer physics substeps.
    for (const fps of [144, 360]) runCorner(fps, -1, -1, 0);
    // Some sends curved round the corner: the straight line between their endpoints crosses the crate, and the path keeps them valid.
    expect(curvedSamples).toBeGreaterThan(0);
  });

  test("wall tangents keep their speed and an inside corner stops without oscillating", () => {
    const arrivals = world.boxes.find((box) => box.id === "arrivals-floor")!;
    // Along the clear run of Arrivals' west wall between its door and the stores.
    const wallStart: Vec3 = [
      arrivals.center[0] - arrivals.size[0] / 2 + RADIUS + 0.01,
      0,
      arrivals.center[2] - 3,
    ];
    let wall = initialMotion(wallStart);
    const speed = RUN_SPEED / Math.SQRT2;
    for (let i = 0; i < 60; i++)
      wall = world.stepMovement(
        wall,
        { x: -speed, z: -speed, jump: false, yaw: 0 },
        1 / 60,
      );
    expect(wall.position[0]).toBeCloseTo(wallStart[0], 6);
    expect(wall.position[2]).toBeCloseTo(wallStart[2] - speed, 6);
    let corner = initialMotion([-11, 0, -11]);
    for (let i = 0; i < 120; i++) {
      corner = world.stepMovement(
        corner,
        { x: -speed, z: -speed, jump: false, yaw: 0 },
        1 / 60,
      );
      expect(world.collides(corner.position)).toBe(false);
    }
    expect(corner.position[0]).toBeCloseTo(
      arrivals.center[0] - arrivals.size[0] / 2 + RADIUS + 0.01,
      6,
    );
    expect(corner.position[2]).toBeCloseTo(
      arrivals.center[2] - arrivals.size[2] / 2 + RADIUS + 0.01,
      6,
    );
    expect(corner.velocity).toEqual([0, 0, 0]);
  });

  test.each([
    { label: "jitter and batched delivery", arrivals: [250, 430, 430, 550, 660, 730, 850, 960, 1030, 1150] },
    { label: "50 ms extra delay while falling", arrivals: [120, 220, 320, 420, 520, 620, 720, 870, 920, 1020] },
    { label: "a delayed falling sample followed by a batch", arrivals: [120, 220, 320, 420, 520, 620, 820, 820, 920, 1020] },
  ])("legal serialized movement stays accepted through $label", ({ arrivals }) => {
    // A running jump west, started where its arc misses the solid overhead further on (a head bonk is not what this tests).
    let local = initialMotion([-6.64, 0, 6.15]),
      accepted = local;
    const guard = newGuard(0);
    let path: Vec3[] = [];
    for (let frame = 1; frame <= 60; frame++) {
      local = world.stepMovement(
        local,
        { x: -RUN_SPEED, z: 0, jump: frame === 1, yaw: 0 },
        1 / 60,
        path,
      );
      if (frame % 6 === 0) {
        accepted = taken(world, accepted, local, path, guard, arrivals[frame / 6 - 1]!);
        path = [];
      }
    }
  });

  test("jump timing tolerance does not admit an impossible arc or a held airborne pose", () => {
    const start = initialMotion([-6.64, 0, 6.15]);
    const first = world.stepMovement(start, { x: 0, z: 0, jump: true, yaw: 0 }, 0.1);
    const guard = newGuard(0);
    expect(validate(world, start, first, guard, 120)).toBeUndefined();
    const second = world.stepMovement(first, { x: 0, z: 0, jump: false, yaw: 0 }, 0.1);
    const impossible: Motion = { ...second, position: [second.position[0], second.position[1] + 0.4, second.position[2]] };
    expect(validate(world, first, impossible, guard, 220)).toBe("AIR_STATE");
    expect(validate(world, first, second, guard, 220)).toBeUndefined();
    expect(validate(world, second, second, guard, 420)).toBe("AIR_STATE");
  });

  test("a frame stall can follow a queued sample without granting unlimited burst speed", () => {
    const input = { x: 0, z: -RUN_SPEED, jump: false, yaw: 0 };
    const guard = newGuard(0);
    const start = initialMotion([0, 0, 9]);
    // Both samples arrive just after a stalled rendering thread resumes.
    const queued = world.stepMovement(start, input, .1);
    expect(validate(world, start, queued, guard, 1000)).toBeUndefined();
    const resumed = world.stepMovement(queued, input, .25);
    expect(validate(world, queued, resumed, guard, 1008)).toBeUndefined();
    const impossible = world.stepMovement(resumed, input, .1);
    expect(validate(world, resumed, impossible, guard, 1008)).toBe("SPEED");
  });

  test("path evidence cannot cross walls, fly over them, or evade the distance budget", () => {
    const start = initialMotion([3, 0, -20]);
    expect(
      validate(world, start, initialMotion([4.6, 0, -20]), newGuard(0), 250, [
        [3.5, 0, -20],
        [4.6, 0, -20],
      ]),
    ).toBe("COLLISION");
    expect(
      validate(world, start, initialMotion([4.6, 0, -20]), newGuard(0), 250, [
        [3, 9, -20],
        [4.6, 9, -20],
      ]),
    ).toBe("AIR_STATE");
    const free = initialMotion(ARRIVALS_PAD);
    expect(
      validate(world, free, free, newGuard(0), 250, [
        [free.position[0], free.position[1], free.position[2] + RUN_SPEED / 4],
        [...free.position],
      ]),
    ).toBe("SPEED");
    expect(validMotionPath(Array(33).fill([0, 0, 6]))).toBe(false);
    expect(validMotionPath([[0, Number.NaN, 6]])).toBe(false);
    expect(validMotionPath([[0, 6]])).toBe(false);
  });

  test("jump onto the platform, stand, jump again, and walk off without corrections", () => {
    // The platform is test-local: the station has no jump platform of its own.
    withObstacles([{ id: "test-jump-platform", center: [3, 0.4, 3], size: [2, 0.8, 2], kind: "FIXTURE" }], world => {
      let local = initialMotion([3, 0, 5]),
        accepted = local;
      const guard = newGuard(0);
      let path: Vec3[] = [],
        platformApex = 0;
      const landingTime = (JUMP_SPEED + Math.sqrt(JUMP_SPEED ** 2 - 2 * GRAVITY * 0.8)) / GRAVITY;
      for (let frame = 1, landed = Math.ceil((JUMP_SPEED + Math.sqrt(JUMP_SPEED ** 2 - 2 * GRAVITY * 0.8)) / GRAVITY * 60) + 1; frame <= 150; frame++) {
        local = world.stepMovement(
          local,
          {
            x: 0,
            z: frame === 1 ? -2 / landingTime : frame > 90 ? RUN_SPEED : 0,
            jump: frame === 1 || frame === 60,
            yaw: 0,
          },
          1 / 60,
          path,
        );
        expect(world.collides(local.position)).toBe(false);
        if (frame >= landed && frame < 60) {
          expect(local.position[1]).toBe(0.8);
          expect(local.locomotion).toBe("GROUNDED");
        }
        if (frame >= 60) platformApex = Math.max(platformApex, local.position[1]);
        if (frame % 6 === 0) {
          accepted = taken(world, accepted, local, path, guard, (frame * 1000) / 60);
          path = [];
        }
      }
      // Compare the sampled platform jump with the authored ballistic apex.
      expect(
        Math.abs(platformApex - (0.8 + JUMP_SPEED ** 2 / (2 * GRAVITY))),
      ).toBeLessThan(0.001);
      expect(local.position[1]).toBe(0);
      expect(local.locomotion).toBe("GROUNDED");
    });
  });
});

function withObstacles(obstacles: readonly Box[], run: (world: GroundWorld) => void): void {
  run(createWorld([...STATION_LAYOUTS.flatMap(roomBoxes), ...obstacles]));
}

describe("head bumps", () => {
  type Sample = { motion: Motion; path: Vec3[]; time: number };
  /**
   * A jump from `start`, running `run` (m/s, x and z) from its first frame, played for a second at `fps` as the client
   * steps it, each 100 ms wire sample through the server's check; the first refusal, the arc's top (its path's: a bump
   * between frames is one of its points) and the samples.
   */
  const jump = (world: GroundWorld, start: Vec3, run: readonly [number, number], fps: number) => {
    let local = initialMotion(start), accepted = local, path: Vec3[] = [], top = start[1], lastSend = 0;
    let rejected: MotionAck["reason"];
    const guard = newGuard(0), samples: Sample[] = [];
    for (let frame = 1; frame <= fps; frame++) {
      local = world.stepMovement(local, { x: run[0], z: run[1], jump: frame === 1, yaw: 0 }, 1 / fps, path);
      for (const point of [...path, local.position]) top = Math.max(top, point[1]);
      const time = (frame * 1000) / fps;
      if (time - lastSend < 100 - 1e-6) continue;
      const sample = JSON.parse(encodeMessage({ motion: local, path })) as Sample;
      samples.push({ ...sample, time });
      rejected ??= validate(world, accepted, sample.motion, guard, time, sample.path);
      [accepted, path, lastSend] = [sample.motion, [], time];
    }
    return { rejected, top, end: local, samples };
  };
  /** A beam across the open deck west of Arrivals' pad, its underside `clearance` over a standing head. */
  const beam = (clearance: number): Box[] => [
    { id: "test-beam", center: [3, HEIGHT + clearance + 0.1, 3.5], size: [4, 0.2, 0.4], kind: "FIXTURE" },
  ];

  test("a jump whose head meets a beam falls from it, and the server takes every sample", () => {
    // From a touch over the head (the bump and the landing in one sample) to most of the jump's lift.
    for (const clearance of [0.05, 0.3, 0.9, 1.5])
      withObstacles(beam(clearance), world => {
        for (const fps of [30, 144]) {
          // Standing under it, and running in under it.
          const under = jump(world, [3, 0, 3.5], [0, 0], fps), running = jump(world, [3, 0, 5], [0, -RUN_SPEED], fps);
          expect(under.rejected).toBeUndefined();
          expect(under.top).toBeCloseTo(clearance, 6);
          expect(running.rejected).toBeUndefined();
          for (const { end } of [under, running]) expect([end.position[1], end.locomotion]).toEqual([0, "GROUNDED"]);
        }
      });
  });

  test("a running jump under the Arrivals board bumps the head and holds", () => {
    // The board hangs 16 cm over a standing head; the jump runs west under it.
    const board = world.boxes.find(({ id }) => id === "arrivals-board-10")!, underside = board.center[1] - board.size[1] / 2;
    expect(underside - HEIGHT).toBeLessThan(JUMP_HEIGHT);
    for (const fps of [30, 144]) {
      const { rejected, top, end } = jump(world, [board.center[0] + 1, 0, board.center[2]], [-RUN_SPEED, 0], fps);
      expect(rejected).toBeUndefined();
      expect(top + HEIGHT).toBeCloseTo(underside, 6);
      expect([end.position[1], end.locomotion]).toEqual([0, "GROUNDED"]);
    }
  });

  test("a running jump whose head rises out from under the fabrication press's edge holds", () => {
    // Under the press's overhang the head comes within millimetres of its underside as the slide carries the body
    // out past its edge: the straight line between those two substeps would clip the edge the body went round.
    const press = world.boxes.find(({ id }) => id === "fabrication-press-111")!;
    for (const fps of [30, 144]) {
      const { rejected, end } = jump(world, [press.center[0], 0, press.center[2] - 1.5], [0, RUN_SPEED], fps);
      expect(rejected).toBeUndefined();
      expect(end.locomotion).toBe("GROUNDED");
    }
  });

  test("a beam-cut hop lands on a plinth in one sample, and the same rise in open air is refused", () => {
    const start: Vec3 = [3, 0, 4.8];
    withObstacles([
      { id: "test-hop-frame", center: [3, HEIGHT + 0.59, 4.5], size: [4, 0.2, 2], kind: "FIXTURE" },
      { id: "test-hop-plinth", center: [3, 0.24, 3.75], size: [2, 0.48, 1.2], kind: "FIXTURE" },
    ], world => {
      for (const fps of [30, 144]) {
        const run = jump(world, start, [0, -RUN_SPEED], fps);
        expect(run.rejected).toBeUndefined();
        expect(run.samples[0]!.motion.position[1]).toBeGreaterThan(STEP_HEIGHT);
        expect(run.samples[0]!.motion.locomotion).toBe("GROUNDED");
        const open = { ...world, ceilingHeight: () => Infinity };
        const { motion, path, time } = run.samples[0]!;
        expect(validateMove(open, initialMotion(start), motion, newGuard(0), time, path, RUN_SPEED)).toBe("AIR_STATE");
      }
    });
  });

  test("a bump with nothing overhead, or a hang under the beam, is refused", () => {
    let bumped: Sample[] = [];
    withObstacles(beam(0.9), world => {
      bumped = jump(world, [3, 0, 3.5], [0, 0], 60).samples;
      // Held at the beam rather than falling from it.
      const guard = newGuard(0);
      let accepted = initialMotion([3, 0, 3.5]), refused: MotionAck["reason"];
      for (const { motion, path, time } of bumped.slice(0, 2)) {
        expect(validate(world, accepted, motion, guard, time, path)).toBeUndefined();
        accepted = motion;
      }
      const hang: Motion = { ...accepted, position: [3, 0.9, 3.5], velocity: [0, 0, 0], locomotion: "AIRBORNE" };
      for (let time = 300; time <= 600 && !refused; time += 100) refused = validate(world, accepted, hang, guard, time);
      expect(refused).toBe("AIR_STATE");
    });
    // The same samples where no beam is.
    const guard = newGuard(0);
    let accepted = initialMotion([3, 0, 3.5]), refused: MotionAck["reason"];
    for (const { motion, path, time } of bumped) {
      refused ??= validate(world, accepted, motion, guard, time, path);
      accepted = motion;
    }
    expect(refused).toBe("AIR_STATE");
  });
});

describe("grounded steps", () => {
  test("walks up and down a 30 cm sill without corrections at different frame rates", () => {
    withObstacles([{ id: "sill", center: [0, 0.15, 4], size: [2, 0.3, 1], kind: "FIXTURE" }], world => {
      for (const fps of [30, 360]) {
        let local = initialMotion([0, 0, 5.5]),
          accepted = local,
          peak = 0,
          sentAt = 0;
        let path: Vec3[] = [];
        const guard = newGuard(0);
        for (let frame = 1; frame <= fps / 2; frame++) {
          local = world.stepMovement(
            local,
            { x: 0, z: -RUN_SPEED, jump: false, yaw: 0 },
            1 / fps,
            path,
          );
          expect(world.collides(local.position)).toBe(false);
          expect(local.locomotion).toBe("GROUNDED");
          expect(local.velocity[1]).toBe(0);
          peak = Math.max(peak, local.position[1]);
          const now = (frame * 1000) / fps;
          if (now - sentAt >= 100 - 1e-6 || frame === fps / 2) {
            accepted = taken(world, accepted, local, path, guard, now);
            path = [];
            sentAt = now;
          }
        }
        expect(peak).toBeCloseTo(0.3, 6);
        expect(accepted.position[1]).toBeLessThan(peak);
      }
    });
  });

  test("slow approach crosses the slide clearance instead of sticking before a sill", () => {
    withObstacles([{ id: "sill", center: [0, 0.15, 4], size: [2, 0.3, 1], kind: "FIXTURE" }], world => {
      let motion = initialMotion([0, 0, 4.87]);
      for (let frame = 0; frame < 120; frame++)
        motion = world.stepMovement(
          motion,
          { x: 0, z: -0.1, jump: false, yaw: 0 },
          1 / 120,
        );
      expect(motion.position[2]).toBeCloseTo(4.77, 6);
      expect(motion.position[1]).toBeCloseTo(0.3, 6);
      expect(motion.locomotion).toBe("GROUNDED");
    });
  });

  test("step height and full-body headroom both constrain traversal", () => {
    for (const scenario of [
      { rise: 0.301, ceiling: 4, passes: false },
      { rise: 0.3, ceiling: HEIGHT + 0.29, passes: false },
      { rise: 0.1, ceiling: HEIGHT + 0.15, passes: true },
    ]) {
      withObstacles([
        {
          id: "sill",
          center: [0, scenario.rise / 2, 4],
          size: [2, scenario.rise, 1],
          kind: "FIXTURE",
        },
        {
          id: "overhang",
          center: [0, scenario.ceiling + 0.1, 4.5],
          size: [2, 0.2, 3],
          kind: "CEILING",
        },
      ], world => {
        let motion = initialMotion([0, 0, 5.5]);
        for (let frame = 0; frame < 12; frame++)
          motion = world.stepMovement(
            motion,
            { x: 0, z: -RUN_SPEED, jump: false, yaw: 0 },
            1 / 60,
          );
        expect(world.collides(motion.position)).toBe(false);
        expect(motion.position[1]).toBeCloseTo(
          scenario.passes ? scenario.rise : 0,
          6,
        );
        if (!scenario.passes) expect(motion.position[2]).toBeGreaterThanOrEqual(4.5 + RADIUS);
      });
    }
  });

  test("airborne contact cannot step up and larger drops still fall", () => {
    withObstacles([{ id: "sill", center: [0, 0.15, 4], size: [2, 0.3, 1], kind: "FIXTURE" }], world => {
      const airborne = initialMotion([0, 0.01, 4.87]);
      airborne.locomotion = "AIRBORNE";
      airborne.velocity = [0, 0, -RUN_SPEED];
      const blocked = world.stepMovement(
        airborne,
        { x: 0, z: -RUN_SPEED, jump: false, yaw: 0 },
        1 / 120,
      );
      expect(blocked.position[2]).toBeGreaterThanOrEqual(4.5 + RADIUS);
      expect(blocked.position[1]).toBeLessThan(0.01);
      expect(blocked.locomotion).toBe("AIRBORNE");
    });
    const falling = world.stepMovement(
      initialMotion([3, 0.8, 4.34]),
      { x: 0, z: RUN_SPEED, jump: false, yaw: 0 },
      1 / 120,
    );
    expect(falling.position[1]).toBeGreaterThan(0.79);
    expect(falling.velocity[1]).toBeLessThan(0);
    expect(falling.locomotion).toBe("AIRBORNE");
  });

  test("a step and jump in one wire sample retain the new takeoff height", () => {
    withObstacles([{ id: "sill", center: [0, 0.15, 4], size: [2, 0.3, 1], kind: "FIXTURE" }], world => {
      let local = initialMotion([0, 0, 5.75]),
        accepted = local,
        peak = 0;
      const guard = newGuard(0);
      let path: Vec3[] = [];
      for (let frame = 1; frame <= 72; frame++) {
        local = world.stepMovement(
          local,
          {
            x: 0,
            z: frame <= 9 ? -RUN_SPEED : 0,
            jump: frame === 10,
            yaw: 0,
          },
          1 / 60,
          path,
        );
        peak = Math.max(peak, local.position[1]);
        if (frame === 55) expect(local.locomotion).toBe("AIRBORNE");
        if (frame % 6 === 0) {
          accepted = taken(world, accepted, local, path, guard, (frame * 1000) / 60);
          path = [];
        }
      }
      expect(peak).toBeCloseTo(0.3 + JUMP_HEIGHT, 2);
      expect(accepted.position[1]).toBeCloseTo(0.3, 6);
      expect(accepted.locomotion).toBe("GROUNDED");
    });
  });

  test("landing then stepping above the jump apex in one packet is legal", () => {
    // Just under the apex, so the arc lands on it and the next step rises above the apex.
    const LANDING = JUMP_HEIGHT - 0.1;
    withObstacles([
      {
        id: "landing",
        center: [0, LANDING / 2, 4],
        size: [2, LANDING, 2],
        kind: "FIXTURE",
      },
      {
        id: "upper-step",
        center: [0, (LANDING + STEP_HEIGHT) / 2, 3],
        size: [2, LANDING + STEP_HEIGHT, 2],
        kind: "FIXTURE",
      },
    ], world => {
      let local = initialMotion([0, 0, 6]),
        accepted = local;
      const guard = newGuard(0);
      let path: Vec3[] = [];
      for (let frame = 1; frame <= 36; frame++) {
        local = world.stepMovement(
          local,
          { x: 0, z: -RUN_SPEED, jump: frame === 1, yaw: 0 },
          1 / 60,
          path,
        );
        if (frame % 12 === 0) {
          accepted = taken(world, accepted, local, path, guard, (frame * 1000) / 60);
          path = [];
        }
      }
      expect(accepted.position[1]).toBeCloseTo(LANDING + STEP_HEIGHT, 6);
      expect(accepted.locomotion).toBe("GROUNDED");
      // A real landing must not authorize an arbitrarily high extra climb.
      const airborne = initialMotion([0, JUMP_HEIGHT, 5.8]);
      airborne.locomotion = "AIRBORNE";
      const forgedGuard = newGuard(400);
      forgedGuard.takeoffAt = 0;
      expect(
        validate(
          world, airborne,
          initialMotion([0, LANDING + STEP_HEIGHT, 4.3]),
          forgedGuard,
          900,
          [
            [0, 0, 5.4],
            [0, LANDING, 5.4],
            [0, LANDING, 5.3],
            [0, LANDING, 4.4],
            [0, LANDING + STEP_HEIGHT, 4.4],
            [0, LANDING + STEP_HEIGHT, 4.3],
          ],
        ),
      ).toBe("AIR_STATE");
    });
  });
});
