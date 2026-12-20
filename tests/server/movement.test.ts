import { afterEach, describe, expect, test } from "bun:test";
import { newGuard, speedLimit, validateMove, type MovementGuard } from "../../src/server/shard/movement";
import { MOVING_SEND_MS } from "../../src/shared/rewind";
import { motionAt, SHARD_COMMANDS, walkSample, type Motion } from "../../src/shared/protocol/entities";
import { encodeMessage } from "../../src/shared/protocol/envelope";
import { GRAVITY, JUMP_SPEED, RUN_SPEED, WALK_SPEED } from "../../src/shared/ground";
import { PlainShard, shard as plain } from "../harness/plain-shard";
import { startHarness, type Harness } from "../harness";

const open = { clearSweep: () => true, groundHeight: () => 0, ceilingHeight: () => Infinity, gravity: GRAVITY, steep: () => false, follows: () => false, open: () => false };
const air = (age: number, intent: [number, number], x = 0, vx = 0): Motion => ({
  ...motionAt([x, JUMP_SPEED * age - GRAVITY * age ** 2 / 2, 0]),
  velocity: [vx, JUMP_SPEED - GRAVITY * age, 0], locomotion: "AIRBORNE", airborneVelocity: intent,
});
const wire = <T>(value: T): T => JSON.parse(encodeMessage(value));

describe("airborne intent boundary", () => {
  const valid = (motion: unknown) => SHARD_COMMANDS.motion_update!({ contextId: "context", motion });

  test("malformed, unbounded, grounded and unknown intent fields are rejected", () => {
    const sample = walkSample(air(0.1, [0, 0]));
    expect(valid(wire(sample))).toBe(true);
    const { airborneVelocity: _intent, ...generic } = sample;
    expect(valid(generic)).toBe(true);
    for (const airborneVelocity of [null, undefined, [], [0], [0, 0, 0], ["1", 0], [NaN, 0],
      [Infinity, 0], [-Infinity, 0], [100_000, 0], [0, -100_000], { 0: 0, 1: 0, length: 2 }])
      expect(valid({ ...sample, airborneVelocity })).toBe(false);
    expect(valid({ ...walkSample(motionAt([0, 0, 0])), airborneVelocity: [0, 0] })).toBe(false);
    expect(valid({ ...sample, unknown: 1 })).toBe(false);
    const { velocity: _, ...missing } = sample;
    expect(valid({ ...missing, unknown: [0, 0, 0] })).toBe(false);
  });
});

test("a sample whose path is longer than its budget, or plunges and climbs past any fall, is refused without a sweep", () => {
  let sweeps = 0;
  const counted = { ...open, clearSweep: () => (sweeps++, true) };
  const start = motionAt([0, 0, 0]), step = { ...motionAt([0.3, 0, 0]), velocity: [3, 0, 0] as [number, number, number] };
  // Out a kilometre and back, thirty-two times, ending a step from the start.
  const far = Array.from({ length: 32 }, (_, i): [number, number, number] => [i % 2 ? 0 : 1000, 0, 0]);
  expect(validateMove(counted, start, step, newGuard(0), 100, far, RUN_SPEED)).toBe("SPEED");
  // Down a kilometre and back at the spot, where nothing is under the floor to stop it.
  const deep = Array.from({ length: 32 }, (_, i): [number, number, number] => [0, i % 2 ? 0 : -1000, 0]);
  expect(validateMove({ ...counted, groundHeight: () => -Infinity }, start, step, newGuard(0), 100, deep, RUN_SPEED)).toBe("AIR_STATE");
  expect(sweeps).toBe(0);
  // The honest step is swept and taken.
  expect(validateMove(counted, start, step, newGuard(0), 100, [], RUN_SPEED)).toBeUndefined();
  expect(sweeps).toBe(1);
});

describe("committed airborne speed authority", () => {
  test("claimed intent cannot mint a future speed budget while collision velocity is zero", () => {
    const guard = newGuard(0), start = motionAt([0, 0, 0]);
    expect(validateMove(open, start, air(0.1, [RUN_SPEED * 2, 0]), guard, 100, [], RUN_SPEED)).toBe("SPEED");
    expect(validateMove(open, start, air(0.2, [RUN_SPEED, 0]), guard, 200, [], RUN_SPEED)).toBeUndefined();
  });

  test("collision-blocked boosted momentum survives buff expiry and a rejected steering sample", () => {
    const guard = newGuard(0), start = motionAt([0, 0, 0]), intent: [number, number] = [RUN_SPEED * 2, 0];
    const blocked = wire(air(0.1, intent));
    expect(validateMove(open, start, blocked, guard, 100, [], RUN_SPEED * 2)).toBeUndefined();
    expect(validateMove(open, blocked, air(0.2, [0, intent[0]]), guard, 200, [], RUN_SPEED)).toBe("AIR_STATE");
    const restored = wire(air(0.3, intent, 0.5, intent[0]));
    expect(validateMove(open, blocked, restored, guard, 300, [], RUN_SPEED)).toBeUndefined();
  });

  test("a stationary arc commits at walking speed once, without omission, steering or braking escapes", () => {
    const guard = newGuard(0), stationary = air(0.1, [0, 0]);
    expect(validateMove(open, motionAt([0, 0, 0]), stationary, guard, 100, [], RUN_SPEED)).toBeUndefined();
    expect(validateMove(open, stationary, air(0.2, [RUN_SPEED, 0]), guard, 200, [], RUN_SPEED)).toBe("SPEED");
    const committed = air(0.2, [WALK_SPEED, 0]);
    expect(validateMove(open, stationary, committed, guard, 200, [], RUN_SPEED)).toBeUndefined();
    for (const intent of [[-WALK_SPEED, 0], [0, WALK_SPEED], [0, 0], [WALK_SPEED / 2, 0]] as [number, number][])
      expect(validateMove(open, committed, air(0.3, intent), guard, 300, [], RUN_SPEED)).toBe("AIR_STATE");
    const { airborneVelocity: _, ...omitted } = air(0.3, [WALK_SPEED, 0]);
    expect(validateMove(open, committed, omitted, guard, 300, [], RUN_SPEED)).toBe("AIR_STATE");
  });

  test("a blocked stationary start cannot exceed a slow or root below walking speed", () => {
    for (const speed of [WALK_SPEED / 2, 0]) {
      const guard = newGuard(0), stationary = air(0.1, [0, 0]);
      expect(validateMove(open, motionAt([0, 0, 0]), stationary, guard, 100, [], speed)).toBeUndefined();
      expect(validateMove(open, stationary, air(0.2, [WALK_SPEED, 0]), guard, 200, [], speed)).toBe("SPEED");
      expect(validateMove(open, stationary, air(0.2, [speed, 0]), guard, 200, [], speed)).toBeUndefined();
    }
  });

  test("a supported landing permits a fresh step-off commitment but not the expired boosted cap", () => {
    const ground = { ...open, groundHeight: (at: Motion["position"]) => at[2] > 0.1 ? -2 : 0 };
    const guard = newGuard(0), boosted = air(0.1, [RUN_SPEED * 2, 0]);
    expect(validateMove(ground, motionAt([0, 0, 0]), boosted, guard, 100, [], RUN_SPEED * 2)).toBeUndefined();
    const next: Motion = { ...air(0.1, [0, RUN_SPEED]), position: [0, -0.01, 0.2], velocity: [0, -Math.sqrt(0.02 * GRAVITY), 0] };
    const now = (2 * JUMP_SPEED / GRAVITY + 0.1) * 1000;
    expect(validateMove(ground, boosted, { ...next, airborneVelocity: [0, RUN_SPEED * 2] }, guard, now,
      [[0, 0, 0]], RUN_SPEED)).toBe("SPEED");
    expect(validateMove(ground, boosted, next, guard, now, [[0, 0, 0]], RUN_SPEED)).toBeUndefined();
  });

  test("landing clears commitment and the next launch uses the current ground cap", () => {
    const guard = newGuard(0), boosted = air(0.1, [RUN_SPEED * 2, 0]);
    expect(validateMove(open, motionAt([0, 0, 0]), boosted, guard, 100, [], RUN_SPEED * 2)).toBeUndefined();
    const landed = motionAt([0, 0, 0]), now = 2 * JUMP_SPEED / GRAVITY * 1000;
    expect(validateMove(open, boosted, landed, guard, now, [], RUN_SPEED)).toBeUndefined();
    expect(validateMove(open, landed, air(0.1, [RUN_SPEED * 2, 0]), guard, now + 100, [], RUN_SPEED)).toBe("SPEED");
    expect(validateMove(open, landed, air(0.1, [0, -RUN_SPEED]), guard, now + 100, [], RUN_SPEED)).toBeUndefined();
  });
});

describe("ground speed authority", () => {
  /** A grounded runner along x at `speed`, one sample every 100 ms from `from` ms, each checked at the shard's `limit(now)`. */
  const run = (guard: MovementGuard, start: Motion, speed: number, from: number, samples: number, limit: (now: number) => number) => {
    let at = start;
    const refused: string[] = [];
    for (let i = 1; i <= samples; i++) {
      const now = from + i * 100, next = { ...motionAt([at.position[0] + speed * 0.1, 0, 0]), velocity: [speed, 0, 0] as [number, number, number] };
      const reason = validateMove(open, at, next, guard, now, [], limit(now));
      if (reason) refused.push(reason);
      else at = next;
    }
    return { refused, at };
  };

  test("a runner a little faster than the shard reckons is never pulled back, and one well past it is", () => {
    expect(run(newGuard(0), motionAt([0, 0, 0]), RUN_SPEED * 1.03, 0, 600, () => RUN_SPEED).refused).toEqual([]);
    expect(run(newGuard(0), motionAt([0, 0, 0]), RUN_SPEED * 1.1, 0, 600, () => RUN_SPEED).refused).toContain("SPEED");
  });

  test("a slow keeps the steps the client sent before it heard, and holds every step after", () => {
    // The shard slows the runner at 1000 ms; the client, 80 ms away each way, runs on at full speed until it hears.
    const latency = 80, slowAt = 1000, speedAt = (now: number) => now < slowAt ? RUN_SPEED : RUN_SPEED / 2;
    const guard = newGuard(0);
    const limit = (now: number) => speedLimit(guard.hold, speedAt(now), now, { sentAt: now - latency, latency }, MOVING_SEND_MS);
    const before = run(guard, motionAt([0, 0, 0]), RUN_SPEED, 0, 9, limit);
    expect(before.refused).toEqual([]);
    // The samples arriving at 1000 and 1100 ms were sent at 920 and 1020, before the slow reached the client at 1080.
    const inFlight = run(guard, before.at, RUN_SPEED, 900, 2, limit);
    expect(inFlight.refused).toEqual([]);
    // A client that ignores the slow is held to it once it has had time to hear.
    expect(run(guard, inFlight.at, RUN_SPEED, 1100, 10, limit).refused).toContain("SPEED");
  });

  test("a client cannot stretch a slow's grace by claiming it sent its steps long ago", () => {
    const hold = newGuard(0).hold;
    speedLimit(hold, RUN_SPEED, 0, { sentAt: 0, latency: 0 }, MOVING_SEND_MS);
    speedLimit(hold, RUN_SPEED / 2, 100, { sentAt: 100, latency: 0 }, MOVING_SEND_MS);
    expect(speedLimit(hold, RUN_SPEED / 2, 2000, { sentAt: -1_000_000, latency: 250 }, MOVING_SEND_MS)).toBe(RUN_SPEED / 2);
  });
});

let h: Harness;
afterEach(() => h?.stop());

test("snapshots and corrections preserve accepted intent; timeout and placement clear it", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), initial = air(0.1, [RUN_SPEED, 0]);
  h.advance(100);
  ada.sendMotion(initial);
  expect(ada.take("motion_ack").corrected).toBe(false);
  ada.send("state_request", {});
  const snapshot = ada.take("session_ready");
  expect(snapshot.movement.motion.airborneVelocity).toEqual([RUN_SPEED, 0]);
  h.advance(100);
  ada.sendMotion(air(0.2, [-RUN_SPEED, 0]), snapshot.movement.contextId);
  expect(ada.take("motion_ack")).toMatchObject({ corrected: true, reason: "AIR_STATE", motion: { airborneVelocity: [RUN_SPEED, 0] } });
  ada.sendMotion(air(0.2, [RUN_SPEED, 0]), snapshot.movement.contextId);
  expect(ada.take("motion_ack").corrected).toBe(false);
  h.advance(2000);
  ada.send("state_request", {});
  const stopped = ada.take("session_ready").movement.motion;
  expect(stopped.locomotion).toBe("GROUNDED");
  expect(stopped.airborneVelocity).toBeUndefined();
  ada.dev("zone.teleport", { position: [2, 0, 0] });
  expect(ada.movement!.motion.airborneVelocity).toBeUndefined();
});

test("a body whose samples stop mid-jump falls on, carried by its jump, and lands where the jump would", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), age = 0.1, airtime = 2 * JUMP_SPEED / GRAVITY;
  h.advance(100);
  ada.sendMotion(air(age, [RUN_SPEED, 0], 0, RUN_SPEED));
  expect(ada.take("motion_ack").corrected).toBe(false);
  h.advance(2000);
  ada.send("state_request", {});
  const landed = ada.take("session_ready").movement.motion;
  expect(landed.locomotion).toBe("GROUNDED");
  expect(landed.position[1]).toBeCloseTo(0, 3);
  expect(landed.position[0]).toBeCloseTo(RUN_SPEED * (airtime - age), 0);
  expect(landed.velocity).toEqual([0, 0, 0]);
});

test("immobilized same-position updates cannot install unvalidated future momentum", async () => {
  class ImmobileShard extends PlainShard {
    protected override canMove() { return false; }
  }
  const immobile = { schema: [], create: (env: ConstructorParameters<typeof PlainShard>[0]) => new ImmobileShard(env) };
  h = await startHarness({ modules: { ZONE: immobile, SYSTEM: immobile } });
  const ada = await h.newPlayer("Ada"), motion = ada.self!.motion;
  for (const spoof of [
    { ...motion, velocity: [999, 0, 0] },
    { ...motion, locomotion: "AIRBORNE", airborneVelocity: [999, 0] },
  ] as Motion[]) {
    ada.sendMotion(spoof);
    expect(ada.take("motion_ack")).toMatchObject({ corrected: true, reason: "NOT_ALLOWED", motion });
  }
  ada.sendMotion(motion);
  expect(ada.take("motion_ack").corrected).toBe(false);
});
