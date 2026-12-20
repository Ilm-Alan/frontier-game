import { describe, expect, test } from "bun:test";
import { newGuard, validateMove } from "../../src/server/shard/movement";
import { encodeMessage, type Motion, type Vec3 } from "../../src/shared/protocol";
import { createWorld, initialMotion, RADIUS, RUN_SPEED, WALK_SPEED, type Box, type MoveInput } from "../../src/shared/ground";

const deck: Box = { id: "momentum-deck", center: [0, -0.25, 0], size: [100, 0.5, 100], kind: "FLOOR" };
const world = createWorld([deck]);
const idle: MoveInput = { x: 0, z: 0, jump: false, yaw: 0 };

describe("airborne momentum", () => {
  const fps = 30;
  test.each([
    { label: "release", x: 0, z: 0 },
    { label: "reverse", x: -RUN_SPEED, z: 0 },
    { label: "strafe", x: 0, z: RUN_SPEED },
  ])(`takeoff momentum survives $label and independent yaw at ${fps} fps`, ({ x, z }) => {
    const dt = 1 / fps;
    // The takeoff input, not the previous grounded velocity, chooses the jump's direction.
    const standing = world.stepMovement(initialMotion([0, 0, 0]), { ...idle, z: RUN_SPEED }, dt);
    let motion = world.stepMovement(standing, { ...idle, x: RUN_SPEED, jump: true }, dt);
    const takeoff = motion;
    for (let frame = 2; frame <= Math.floor(fps * 0.7); frame++) {
      const yaw = frame / fps * Math.PI;
      motion = world.stepMovement(motion, { x, z, jump: false, yaw }, dt);
      expect(motion.locomotion).toBe("AIRBORNE");
      expect(motion.velocity[0]).toBeCloseTo(RUN_SPEED, 8);
      expect(motion.velocity[2]).toBeCloseTo(0, 8);
      expect(motion.position[0]).toBeCloseTo(takeoff.position[0] + RUN_SPEED * (frame - 1) * dt, 8);
      expect(motion.position[2]).toBeCloseTo(takeoff.position[2], 8);
      expect(motion.orientation[1]).toBeCloseTo(Math.sin(yaw / 2), 8);
      expect(motion.orientation[3]).toBeCloseTo(Math.cos(yaw / 2), 8);
    }
  });

  test(`a stationary jump stays put without directional input at ${fps} fps`, () => {
    let motion = world.stepMovement(initialMotion([0, 0, 0]), { ...idle, jump: true }, 1 / fps);
    for (let frame = 2; frame <= Math.floor(fps * 0.7); frame++) {
      motion = world.stepMovement(motion, { ...idle, yaw: frame / fps * Math.PI }, 1 / fps);
      expect(motion.locomotion).toBe("AIRBORNE");
      expect(motion.position[0]).toBe(0);
      expect(motion.position[2]).toBe(0);
      expect(motion.velocity[0]).toBe(0);
      expect(motion.velocity[2]).toBe(0);
    }
  });

  test.each([
    { label: "release", x: 0, z: 0 },
    { label: "reverse", x: -RUN_SPEED, z: RUN_SPEED },
    { label: "strafe", x: RUN_SPEED, z: RUN_SPEED },
  ])(`a stationary jump commits its first diagonal at walking speed despite $label and turning at ${fps} fps`, ({ x, z }) => {
    const dt = 1 / fps, speed = WALK_SPEED / Math.SQRT2;
    let motion = world.stepMovement(initialMotion([0, 0, 0]), { ...idle, jump: true }, dt);
    for (let frame = 0; frame < Math.floor(fps * 0.1); frame++)
      motion = world.stepMovement(motion, idle, dt);
    const stationary = motion;
    motion = world.stepMovement(motion, { ...idle, x: RUN_SPEED, z: -RUN_SPEED }, dt);
    expect(motion.position[0]).toBeCloseTo(stationary.position[0] + speed * dt, 8);
    expect(motion.position[2]).toBeCloseTo(stationary.position[2] - speed * dt, 8);
    expect(Math.hypot(motion.velocity[0], motion.velocity[2])).toBeCloseTo(WALK_SPEED, 8);
    const committed = motion;
    for (let frame = 1; frame <= Math.floor(fps * 0.4); frame++) {
      const yaw = frame / fps * Math.PI;
      motion = world.stepMovement(motion, { x, z, jump: false, yaw }, dt);
      expect(motion.locomotion).toBe("AIRBORNE");
      expect(motion.velocity[0]).toBeCloseTo(speed, 8);
      expect(motion.velocity[2]).toBeCloseTo(-speed, 8);
      expect(motion.position[0]).toBeCloseTo(committed.position[0] + speed * frame * dt, 8);
      expect(motion.position[2]).toBeCloseTo(committed.position[2] - speed * frame * dt, 8);
      expect(motion.orientation[1]).toBeCloseTo(Math.sin(yaw / 2), 8);
      expect(motion.orientation[3]).toBeCloseTo(Math.cos(yaw / 2), 8);
    }
  });

  // Landing crosses four or two 120 Hz substeps, or one finer 144 Hz step.
  test.each([30, 60, 144])("landing permits a new direction and the next jump at %i fps", (fps) => {
    const dt = 1 / fps, reverse = { ...idle, x: -RUN_SPEED };
    let motion = world.stepMovement(initialMotion([0, 0, 0]), { ...idle, x: RUN_SPEED, jump: true }, dt);
    for (let frame = 0; frame < fps * 2 && motion.locomotion === "AIRBORNE"; frame++)
      motion = world.stepMovement(motion, reverse, dt);
    expect(motion.locomotion).toBe("GROUNDED");
    const landed = motion;
    motion = world.stepMovement(motion, reverse, dt);
    expect(motion.position[0]).toBeCloseTo(landed.position[0] - RUN_SPEED * dt, 8);
    expect(motion.velocity[0]).toBeCloseTo(-RUN_SPEED, 8);
    const launch = motion;
    motion = world.stepMovement(motion, { ...idle, z: -RUN_SPEED, jump: true }, dt);
    expect(motion.locomotion).toBe("AIRBORNE");
    expect(motion.position[0]).toBeCloseTo(launch.position[0], 8);
    expect(motion.position[2]).toBeCloseTo(launch.position[2] - RUN_SPEED * dt, 8);
    motion = world.stepMovement(motion, reverse, dt);
    expect(motion.velocity[0]).toBeCloseTo(0, 8);
    expect(motion.velocity[2]).toBeCloseTo(-RUN_SPEED, 8);
  });

  test(`walking off a ledge preserves horizontal momentum without a jump at ${fps} fps`, () => {
    const dt = 1 / fps;
    const ledge = createWorld([deck, { id: "ledge", center: [0, 1, 0], size: [2, 2, 4], kind: "FIXTURE" }]);
    let motion = initialMotion([0, 2, 0]);
    for (let frame = 0; frame < fps && motion.locomotion === "GROUNDED"; frame++)
      motion = ledge.stepMovement(motion, { ...idle, x: RUN_SPEED }, dt);
    expect(motion.locomotion).toBe("AIRBORNE");
    expect(motion.velocity[1]).toBeLessThan(0);
    const departed = motion, frames = Math.floor(fps * 0.1);
    for (let frame = 0; frame < frames; frame++)
      motion = ledge.stepMovement(motion, { ...idle, x: -RUN_SPEED, z: RUN_SPEED }, dt);
    expect(motion.locomotion).toBe("AIRBORNE");
    expect(motion.position[0]).toBeCloseTo(departed.position[0] + RUN_SPEED * frames * dt, 8);
    expect(motion.position[2]).toBeCloseTo(departed.position[2], 8);
    expect(motion.position[1]).toBeLessThan(departed.position[1]);
  });

  test(`sliding past a wall restores blocked takeoff momentum without held input at ${fps} fps`, () => {
    const wall = createWorld([deck, { id: "wall", center: [1.1, 3, 0], size: [0.2, 6, 2], kind: "WALL" }]);
    const dt = 1 / fps, speed = RUN_SPEED / Math.SQRT2;
    let motion = initialMotion([0, 0, 0]), blockedAt: number | undefined, resumed = false;
    for (let frame = 1; frame <= Math.floor(fps * 0.7); frame++) {
      const before = motion;
      motion = wall.stepMovement(motion, frame === 1 ? { ...idle, x: speed, z: speed, jump: true } : idle, dt);
      expect(motion.locomotion).toBe("AIRBORNE");
      expect(wall.collides(motion.position)).toBe(false);
      expect(motion.position[2]).toBeGreaterThan(before.position[2]);
      if (Math.abs(motion.velocity[0]) < 1e-8) {
        blockedAt ??= motion.position[0];
        expect(motion.position[0]).toBeCloseTo(blockedAt, 8);
        expect(motion.position[0]).toBeLessThanOrEqual(1 - RADIUS);
      }
      if (blockedAt !== undefined && before.position[2] > 1 + RADIUS) {
        expect(motion.position[0]).toBeCloseTo(before.position[0] + speed * dt, 8);
        expect(motion.velocity[0]).toBeCloseTo(speed, 8);
        expect(motion.velocity[2]).toBeCloseTo(speed, 8);
        resumed = true;
      }
    }
    expect(blockedAt).toBeDefined();
    expect(resumed).toBe(true);
    expect(motion.position[0]).toBeGreaterThan(2);
  });

  test(`a stationary jump's first direction survives a low ledge collision and later reversal at ${fps} fps`, () => {
    const ledge = createWorld([deck, { id: "low-ledge", center: [0.55, 0.6, 0], size: [0.2, 1.2, 4], kind: "FIXTURE" }]);
    const dt = 1 / fps;
    let motion = ledge.stepMovement(initialMotion([0, 0, 0]), { ...idle, jump: true }, dt);
    let blockedAt: number | undefined, resumed = false;
    for (let frame = 2; frame <= Math.floor(fps * 0.5); frame++) {
      const before = motion;
      motion = ledge.stepMovement(motion, { ...idle, x: frame === 2 ? RUN_SPEED : -RUN_SPEED, yaw: Math.PI }, dt);
      expect(motion.locomotion).toBe("AIRBORNE");
      expect(ledge.collides(motion.position)).toBe(false);
      expect(motion.position[2]).toBe(0);
      if (Math.abs(motion.velocity[0]) < 1e-8) {
        blockedAt ??= motion.position[0];
        expect(motion.position[0]).toBeCloseTo(blockedAt, 8);
        expect(motion.position[0]).toBeLessThanOrEqual(0.45 - RADIUS);
      }
      if (blockedAt !== undefined && before.position[1] > 1.2) {
        expect(motion.position[0]).toBeCloseTo(before.position[0] + WALK_SPEED * dt, 8);
        expect(motion.velocity[0]).toBeCloseTo(WALK_SPEED, 8);
        resumed = true;
      }
    }
    expect(blockedAt).toBeDefined();
    expect(resumed).toBe(true);
    expect(motion.position[0]).toBeGreaterThan(0.4);
  });

  test("a full-speed diagonal jump keeps its commitment through wire precision without corrections", () => {
    const speed = RUN_SPEED / Math.SQRT2, guard = newGuard(0);
    let motion = initialMotion([0, 0, 0]), accepted = motion, path: Vec3[] = [];
    for (let frame = 1; frame <= 48; frame++) {
      motion = world.stepMovement(motion, { ...idle, x: speed, z: speed, jump: frame === 1 }, 1 / 60, path);
      if (frame % 6 !== 0) continue;
      const sample = JSON.parse(encodeMessage({ motion, path })) as { motion: Motion; path: Vec3[] };
      expect(validateMove(world, accepted, sample.motion, guard, frame * 1000 / 60, sample.path, RUN_SPEED)).toBeUndefined();
      accepted = sample.motion;
      path = [];
    }
    expect(motion.locomotion).toBe("AIRBORNE");
    expect(motion.position[0]).toBeCloseTo(speed * 0.8, 8);
    expect(motion.position[2]).toBeCloseTo(speed * 0.8, 8);
  });

  test("losing a speed buff in flight retains accepted momentum until grounded input resumes", () => {
    const boosted = RUN_SPEED * 2, guard = newGuard(0);
    let motion = initialMotion([0, 0, 0]), accepted = motion, path: Vec3[] = [];
    for (let frame = 1; frame <= 90; frame++) {
      const speed = frame <= 6 ? boosted : RUN_SPEED;
      motion = world.stepMovement(motion, { ...idle, x: speed, jump: frame === 1 }, 1 / 60, path);
      if (motion.locomotion === "AIRBORNE") expect(motion.velocity[0]).toBeCloseTo(boosted, 8);
      if (frame % 6 === 0) {
        const sample = JSON.parse(encodeMessage({ motion, path })) as { motion: Motion; path: Vec3[] };
        expect(validateMove(world, accepted, sample.motion, guard, frame * 1000 / 60, sample.path, speed)).toBeUndefined();
        accepted = sample.motion;
        path = [];
      }
    }
    expect(motion.locomotion).toBe("GROUNDED");
    expect(motion.velocity[0]).toBeCloseTo(RUN_SPEED, 8);
  });
});
