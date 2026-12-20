import { describe, expect, test } from "bun:test";
import type { EntityRef } from "../../src/shared/protocol/ids";
import { encodeMessage, motionAt, packMotion, quantizeMotion, TICK_MS, yawQuat, type ControlledMotion, type Entity, type Motion, type MotionAck, type Vec3 } from "../../src/shared/protocol";
import { createWorld, GRAVITY, initialMotion, JUMP_SPEED, RUN_SPEED } from "../../src/shared/ground";
import { ServerClock } from "../../src/client/net/clock";
import { Prediction, SEND, type MoveInput, type Stepper } from "../../src/client/net/prediction";
import { Replica, slerp } from "../../src/client/net/replica";
import { DRAW_DELAY_MS } from "../../src/shared/rewind";

/** Walks straight at the input velocity (no collision), recording the route like the zone's stepper. */
const walk: Stepper = (motion, input, dt, path) => {
  const position: Vec3 = [motion.position[0] + input.x * dt, motion.position[1], motion.position[2] + input.z * dt];
  path.push(position);
  return { ...motion, position, velocity: [input.x, 0, input.z] };
};
const east: MoveInput = { x: 1, z: 0, jump: false, yaw: 0 };
const entity = (id: string, position: Vec3, asOf = 0): Entity => ({ id, kind: "PLAYER", name: id, motion: motionAt(position), asOf });
const movement = (position: Vec3, contextId = "ctx-1"): ControlledMotion => ({ contextId, entityId: "me", frameId: "F", motion: motionAt(position), asOf: 0 });
const ack = (seq: number, position: Vec3, corrected: boolean, contextId = "ctx-1"): MotionAck =>
  ({ ack: seq, corrected, contextId, asOf: 0, ...(corrected ? { motion: motionAt(position), reason: "SPEED" as const } : {}) });

test("Phase Shift snaps remote interpolation and resets local replay without removing nearby entities", () => {
  const replica = new Replica(), prediction = new Prediction(walk, motionAt([0, 0, 0]));
  replica.reset(entity("me", [0, 0, 0]));
  replica.apply("entity_enter", { ref: 1 as EntityRef, entity: entity("other", [2, 0, 0]) });
  replica.motionAt("other", 200);
  prediction.reset(movement([0, 0, 0]), walk);
  prediction.step(east, 0.1, 100);
  prediction.due(100);
  prediction.sent(1);
  const shifted = { ...movement([12, 0, 0], "shifted"), asOf: 250 };
  prediction.reset(shifted, walk);
  expect(prediction.visual(0).position).toEqual([12, 0, 0]);
  expect(prediction.ack(ack(1, [0.1, 0, 0], true), 260)).toBe("IGNORED");
  prediction.step(east, 0.1, 300);
  expect(prediction.motion.position[0]).toBeCloseTo(12.1);
  replica.apply("phase_shift", { sourceId: "other", reason: "TELEPORT", movement: { ...shifted, entityId: "other" } });
  expect(replica.motionAt("other", 260)!.position).toEqual([12, 0, 0]);
  expect([...replica.entities.keys()]).toEqual(["me", "other"]);
});

test("a root hold freezes airborne prediction while retaining facing and resumes only after authority releases it", () => {
  const falling: Motion = { ...motionAt([0, 3, 0]), velocity: [2, -5, 0], acceleration: [0, -9.8, 0], locomotion: "AIRBORNE" };
  const prediction = new Prediction(walk, falling);
  prediction.reset({ ...movement([0, 3, 0]), motion: falling }, walk);
  prediction.hold(yawQuat(1));
  expect(prediction.visual(0.1).position).toEqual([0, 3, 0]);
  expect(prediction.motion.velocity).toEqual([0, 0, 0]);
  expect(prediction.motion.orientation).toEqual(yawQuat(1));
  prediction.reset({ ...movement([0, 3, 0], "released"), motion: { ...falling, velocity: [0, 0, 0] } }, walk);
  prediction.step(east, 0.1, 100);
  expect(prediction.motion.position).toEqual([0.1, 3, 0]);
});

describe("server clock", () => {
  test("the shortest round trip selects a target without stepping the running clock", () => {
    const clock = new ServerClock();
    clock.sample(0, 1_000_050, 100);
    expect(clock.now(220)).toBe(1_000_220);
    clock.sample(200, 1_000_215, 220);
    expect(clock.now(220)).toBe(1_000_220);
    clock.sample(300, 1_000_500, 700); // A slower pong cannot drag the target away.
    expect(clock.now(1000)).toBe(1_001_005);
  });
  test("seed, first pong and reconnection keep one continuous origin", () => {
    const clock = new ServerClock();
    clock.seed(2000, 1000);
    clock.seed(2020, 1020);
    const before = clock.now(1040);
    clock.sample(1000, 2040, 1040); // Correct the coarse seed forward by 20 ms.
    expect(clock.now(1040)).toBe(before);
    clock.seed(99_000, 1040); // Pongs outrank coarse snapshots.
    expect(clock.now(1500)).toBe(2520);
    clock.reset();
    expect(clock.rtt).toBeNull();
    const reconnect = clock.now(2000);
    clock.seed(3000, 2000);
    clock.sample(1980, 3000, 2020);
    expect(clock.now(2020)).toBeGreaterThan(reconnect);
    expect(clock.now(2400)).toBe(3400);
    expect(clock.now(2400)).toBe(3400);
  });
});

describe("replica", () => {
  // Players are drawn DRAW_DELAY_MS.relayed behind the server time asked for.
  const D = DRAW_DELAY_MS.relayed;
  function moved(replica: Replica, ref: number, from: Motion, to: Vec3, asOf: number, at = asOf) {
    const m: number[] = [];
    packMotion(m, ref, quantizeMotion(from), quantizeMotion({ ...from, position: to }), asOf, at);
    replica.apply("entity_motion", { at, m });
  }

  test("remote entities are drawn between the samples that bracket the time", () => {
    const replica = new Replica();
    replica.reset(entity("me", [0, 0, 0]));
    const other = entity("them", [0, 0, 0], 1000);
    replica.apply("entity_enter", { ref: 7 as EntityRef, entity: other });
    moved(replica, 7, other.motion, [10, 0, 0], 1100);
    expect(replica.motionAt("them", 1000 + D)!.position[0]).toBeCloseTo(0);
    expect(replica.motionAt("them", 1050 + D)!.position[0]).toBeCloseTo(5);
    expect([...replica.remotes()]).toEqual(["them"]);
  });

  test("past the newest sample, motion runs on straight, then slows to rest within a tenth of a second's run", () => {
    const replica = new Replica();
    const runner: Entity = { ...entity("them", [0, 0, 0], 1000), motion: { ...motionAt([0, 0, 0]), velocity: [4, 0, 0] } };
    replica.apply("entity_enter", { ref: 1 as EntityRef, entity: runner });
    expect(replica.motionAt("them", 1050 + D)!.position[0]).toBeCloseTo(0.2);
    expect(replica.motionAt("them", 5000 + D)!.position[0]).toBeCloseTo(0.4);
    expect(replica.motionAt("them", 5000 + D)!.velocity[0]).toBe(0);
  });

  test("a ship whose samples stop carries on at its speed: its momentum is no input to guess at", () => {
    const replica = new Replica(), T = DRAW_DELAY_MS.ticked;
    const ship = { ...entity("ship", [0, 0, 0], 1000), kind: "SHIP", motion: { ...motionAt([0, 0, 0]), velocity: [150, 0, 0], locomotion: "AIRBORNE" } } as Entity;
    replica.apply("entity_enter", { ref: 2 as EntityRef, entity: ship });
    expect(replica.motionAt("ship", 1800 + T)!.position[0]).toBeCloseTo(120);
    expect(replica.motionAt("ship", 5000 + T)!.position[0]).toBeCloseTo(600);
    expect(replica.motionAt("ship", 5000 + T)!.velocity[0]).toBe(150);
  });

  test("a motion in an update is a placement: the entity jumps there instead of gliding", () => {
    const replica = new Replica();
    const other = entity("them", [0, 0, 0], 1000);
    replica.apply("entity_enter", { ref: 3 as EntityRef, entity: other });
    moved(replica, 3, other.motion, [2, 0, 0], 1100);
    const change = replica.apply("entity_update", { id: "them", motion: motionAt([50, 0, 50]), asOf: 1200 });
    expect(change).toMatchObject({ kind: "update", placed: true });
    expect(replica.motionAt("them", 1150 + D)!.position).toEqual([50, 0, 50]);
    // Later records build on the placement.
    moved(replica, 3, motionAt([50, 0, 50]), [52, 0, 50], 1300);
    expect(replica.motionAt("them", 1300 + D)!.position[0]).toBeCloseTo(52);
  });

  test("updates merge changed fields; leaving forgets the entity and its ref", () => {
    const replica = new Replica();
    const other = entity("them", [1, 0, 1]);
    replica.apply("entity_enter", { ref: 4 as EntityRef, entity: other });
    replica.apply("entity_update", { id: "them", level: 3 });
    expect(replica.entities.get("them")).toMatchObject({ name: "them", level: 3 });
    expect(replica.apply("entity_leave", { id: "them", reason: "OUT_OF_RANGE" })).toEqual({ kind: "leave", id: "them" });
    expect(replica.entities.has("them")).toBe(false);
    expect(replica.motionAt("them", 0)).toBeNull();
    // A record for the forgotten ref changes nothing.
    moved(replica, 4, other.motion, [9, 0, 9], 100);
    expect(replica.entities.size).toBe(0);
  });

  test("orientation turns the short way round", () => {
    const out = slerp(yawQuat(3), yawQuat(-3), 0.5, [0, 0, 0, 1]);
    // Halfway between +3 and −3 rad the short way is ±π, not 0.
    expect(Math.abs(2 * Math.atan2(out[1]!, out[3]!))).toBeCloseTo(Math.PI, 5);
  });
});

describe("remote presentation timing", () => {
  const yaw = (motion: Motion) => 2 * Math.atan2(motion.orientation[1], motion.orientation[3]);
  function stream(kind = "SHIP") {
    const replica = new Replica(), initial = { ...motionAt([0, 0, 0]), velocity: [7.5, 0, 0] as Vec3 };
    replica.apply("entity_enter", { ref: 1 as EntityRef, entity: { ...entity("remote", initial.position), kind, motion: initial } });
    const held = quantizeMotion(initial);
    return {
      replica,
      send(at: number, arrives: number, angle = at * 0.0005, stopped = false) {
        const m: number[] = [], motion = {
          ...motionAt([Math.min(at, stopped ? 2400 : Infinity) * 0.0075, 0, 0], yawQuat(angle)),
          velocity: (stopped ? [0, 0, 0] : [7.5, 0, 0]) as Vec3,
        };
        packMotion(m, 1, held, quantizeMotion(motion), at, at);
        replica.received(at, arrives);
        replica.apply("entity_motion", { at, m });
      },
    };
  }

  test.each(["SHIP", "PLAYER"])("50 ms downlink keeps %s translation and yaw smooth at 60 fps", kind => {
    const { replica, send } = stream(kind);
    replica.received(0, 50);
    let next = 100, previousYaw = 0, previousX = 0;
    for (let frame = 0; frame < 240; frame++) {
      const now = 50 + frame * 1000 / 60;
      while (next + 50 <= now) { send(next, next + 50); next += 100; }
      const drawn = replica.motionAt("remote", now)!, angle = yaw(drawn), x = drawn.position[0];
      if (now > 1000) {
        expect(angle - previousYaw).toBeCloseTo(0.5 / 60, 4);
        expect(x - previousX).toBeCloseTo(7.5 / 60, 4);
        const repeated = replica.motionAt("remote", now)!;
        expect(yaw(repeated)).toBe(angle);
        expect(repeated.position[0]).toBe(x);
      }
      previousYaw = angle;
      previousX = x;
    }
  });

  test("jitter grows the buffer without reversing or freezing either path, then a quiet link drains it", () => {
    const { replica, send } = stream();
    replica.received(0, 50);
    const delays = [50, 80, 45, 110, 60, 75];
    let next = 100, previousYaw = 0, previousX = 0, before = 0, after = 0;
    for (let frame = 0; frame < 1200; frame++) {
      const now = 50 + frame * 1000 / 60;
      while (next + (next < 2000 ? delays[(next / 100) % delays.length]! : 50) <= now) {
        const delay = next < 2000 ? delays[(next / 100) % delays.length]! : 50;
        send(next, next + delay);
        next += 100;
      }
      const drawn = replica.motionAt("remote", now)!, angle = yaw(drawn), x = drawn.position[0];
      if (now > 1000) {
        const turn = Math.atan2(Math.sin(angle - previousYaw), Math.cos(angle - previousYaw));
        expect(turn).toBeGreaterThan(0.006);
        expect(turn).toBeLessThan(0.011);
        expect(x - previousX).toBeGreaterThan(0.09);
        expect(x - previousX).toBeLessThan(0.16);
      }
      if (frame === 180) before = now - x / 0.0075;
      if (frame === 1199) after = now - x / 0.0075;
      previousYaw = angle;
      previousX = x;
    }
    expect(before - after).toBeGreaterThan(30);
    expect(after).toBeLessThan(200);
  });
});

describe("remote runner", () => {
  const DT = 1 / 60, RUN = 7.5, LINK_MS = 15, JITTER_MS = 4;
  interface Truth { t: number; at: Vec3; v: Vec3; yaw: number; airborne: boolean }
  /** One viewer frame: when (s), where the runner is drawn, its heading and whether it is drawn off the floor. */
  interface Drawn { t: number; at: Vec3; yaw: number; airborne: boolean }
  /**
   * Steps `drive` (velocity and heading by time) at 60 fps for `seconds`, as the sender's prediction does; a jump at
   * `jump` seconds leaves the floor at JUMP_SPEED and falls back onto it under GRAVITY.
   */
  function course(seconds: number, drive: (t: number) => { v: [number, number]; yaw: number }, jump = Infinity): Truth[] {
    const truth: Truth[] = [], at: Vec3 = [0, 0, 0];
    for (let t = 0; t < seconds; t += DT) {
      const { v, yaw } = drive(t), up = t + DT - jump, airborne = up > 0 && up < 2 * JUMP_SPEED / GRAVITY;
      at[0] += v[0] * DT;
      at[1] = airborne ? JUMP_SPEED * up - GRAVITY * up * up / 2 : 0;
      at[2] += v[1] * DT;
      truth.push({ t, at: [...at], v: [v[0], airborne ? JUMP_SPEED - GRAVITY * up : 0, v[1]], yaw, airborne });
    }
    return truth;
  }
  /**
   * The runner as a viewer draws it each frame (its own 60 fps, offset from the sender's): sent on the prediction's SEND
   * cadence, stamped on reaching the shard (LINK_MS ± JITTER_MS), the newest relayed at each tick and packed on the wire,
   * reaching the viewer a link later.
   */
  function drawn(truth: Truth[], seed = 3): Drawn[] {
    let s = seed;
    const link = () => LINK_MS + ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * JITTER_MS;
    const motion = (f: Truth): Motion => ({ ...motionAt(f.at, yawQuat(f.yaw)), velocity: [...f.v], locomotion: f.airborne ? "AIRBORNE" : "GROUNDED" });
    const received: { motion: Motion; asOf: number }[] = [];
    let last = -Infinity, signature = "";
    for (const f of truth) {
      const time = f.t * 1000, sig = `${f.v.join()},${f.yaw.toFixed(3)},${f.airborne}`, moving = Math.hypot(...f.v) > 0;
      if ((moving && time - last >= SEND.movingMs) || (sig !== signature && time - last >= SEND.changedMs) || time - last > SEND.idleMs) {
        last = time;
        signature = sig;
        received.push({ motion: motion(f), asOf: Math.round(time + link()) });
      }
    }
    const relayed: { motion: Motion; asOf: number; arrives: number }[] = [];
    for (let tick = 37, next = 0; tick <= truth.at(-1)!.t * 1000; tick += TICK_MS) {
      let newest: (typeof received)[number] | undefined;
      while (next < received.length && received[next]!.asOf <= tick) newest = received[next++];
      if (newest) relayed.push({ ...newest, arrives: tick + link() });
    }
    const replica = new Replica();
    replica.apply("entity_enter", { ref: 1 as EntityRef, entity: { ...entity("them", [0, 0, 0], LINK_MS), motion: motion(truth[0]!) } });
    const held = quantizeMotion(motion(truth[0]!));
    const frames: Drawn[] = [];
    for (let now = 7, next = 0; now <= truth.at(-1)!.t * 1000; now += 1000 * DT) {
      for (; next < relayed.length && relayed[next]!.arrives <= now; next++) {
        const m: number[] = [];
        packMotion(m, 1, held, quantizeMotion(relayed[next]!.motion), relayed[next]!.asOf, relayed[next]!.asOf);
        replica.apply("entity_motion", { at: relayed[next]!.asOf, m });
      }
      const drawn = replica.motionAt("them", now)!;
      frames.push({ t: now / 1000, at: [...drawn.position] as Vec3, yaw: 2 * Math.atan2(drawn.orientation[1], drawn.orientation[3]), airborne: drawn.locomotion === "AIRBORNE" });
    }
    return frames;
  }
  /**
   * Checks the drawn runner from its first second on, against the truth DRAW_DELAY_MS.relayed and a link behind: it
   * follows the truth (within 4 cm and 0.04 rad: interpolated, never run on); each frame's step and turn stay
   * within what the truth does in a frame; and its velocity changes from frame to frame by at most 0.3 m/s more than
   * the truth's own does within 50 ms of that time (setting off is a step in the truth; nothing else may step, and a
   * turn begun between samples bends a little harder than the truth's 0.3 m/s a frame).
   */
  function expectSmooth(truth: Truth[], frames: Drawn[]) {
    const behind = (DRAW_DELAY_MS.relayed + LINK_MS) / 1000;
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    /** The truth at `t` (a sample's position is where the step at its time left it), between its frames. */
    const truthAt = (t: number) => {
      const x = Math.max(0, Math.min(truth.length - 1.001, t / DT)), i = Math.floor(x), u = x - i, a = truth[i]!, b = truth[i + 1]!;
      return { x: a.at[0] + (b.at[0] - a.at[0]) * u, z: a.at[2] + (b.at[2] - a.at[2]) * u, yaw: a.yaw + wrap(b.yaw - a.yaw) * u };
    };
    const truthDv = truth.map((f, i) => i ? Math.hypot(f.v[0] - truth[i - 1]!.v[0], f.v[2] - truth[i - 1]!.v[2]) : 0);
    const truthTurn = Math.max(...truth.map((f, i) => i ? Math.abs(wrap(f.yaw - truth[i - 1]!.yaw)) : 0));
    let step = 0, turn = 0, excess = -Infinity, worstOff = 0, worstYaw = 0;
    for (let i = 2; i < frames.length; i++) {
      const f = frames[i]!, g = frames[i - 1]!, h = frames[i - 2]!;
      if (f.t < 1) continue;
      const want = truthAt(f.t - behind);
      worstOff = Math.max(worstOff, Math.hypot(f.at[0] - want.x, f.at[2] - want.z));
      worstYaw = Math.max(worstYaw, Math.abs(wrap(f.yaw - want.yaw)));
      step = Math.max(step, Math.hypot(f.at[0] - g.at[0], f.at[2] - g.at[2]));
      turn = Math.max(turn, Math.abs(wrap(f.yaw - g.yaw)));
      const dv = Math.hypot(f.at[0] - 2 * g.at[0] + h.at[0], f.at[2] - 2 * g.at[2] + h.at[2]) / DT;
      const near = truthDv.filter((_, j) => Math.abs(j * DT - (f.t - behind)) <= 0.05);
      excess = Math.max(excess, dv - Math.max(0, ...near));
    }
    expect(worstOff).toBeLessThan(0.04);
    expect(worstYaw).toBeLessThan(0.04);
    expect(step).toBeLessThan(RUN * DT * 1.1);
    expect(turn).toBeLessThan(truthTurn * 1.3 + 1e-3);
    expect(excess).toBeLessThan(0.3);
  }

  test("setting off from standing starts where it stood, when it set off: no jump, no creep", () => {
    const truth = course(3, t => ({ v: t >= 1.43 ? [RUN, 0] : [0, 0], yaw: Math.PI / 2 }));
    expectSmooth(truth, drawn(truth));
  });

  test("a jump is drawn on its arc, off the floor exactly while it is in the air, running or standing", () => {
    // The height follows the arc between samples, never a straight line from the last sample in the air to the first
    // on the floor: a remote lands when it reaches the floor, not up to a fifth of a metre above it.
    const behind = (DRAW_DELAY_MS.relayed + LINK_MS) / 1000;
    for (const run of [RUN, 0]) for (const seed of [1, 2, 3]) {
      const truth = course(3, () => ({ v: [run, 0], yaw: Math.PI / 2 }), 1.2), frames = drawn(truth, seed);
      if (run) expectSmooth(truth, frames);
      const heightAt = (t: number) => {
        const x = Math.max(0, Math.min(truth.length - 1.001, t / DT)), i = Math.floor(x);
        return truth[i]!.at[1] + (truth[i + 1]!.at[1] - truth[i]!.at[1]) * (x - i);
      };
      let off = 0, landed = 0;
      for (const f of frames) {
        if (f.t < 1) continue;
        expect(f.airborne, `${run} ${seed} at ${f.t}`).toBe(f.at[1] > 1e-3);
        off = Math.max(off, Math.abs(f.at[1] - heightAt(f.t - behind)));
        if (!f.airborne && f.t > 2 && !landed) landed = f.t - behind;
      }
      // Within what the stamps' jitter moves it at the jump's speed, and down when the truth comes down.
      expect(off, `${run} ${seed}`).toBeLessThan(JUMP_SPEED * JITTER_MS / 1000 + 0.02);
      expect(Math.abs(landed - (1.2 + 2 * JUMP_SPEED / GRAVITY - DT)), `${run} ${seed}`).toBeLessThan(0.025);
    }
  });
});

describe("prediction", () => {
  test("a correction replays the unacknowledged frames from the server's motion and eases the jump out", () => {
    const prediction = new Prediction(walk, motionAt([0, 0, 0]));
    prediction.reset(movement([0, 0, 0]), walk);
    prediction.step(east, 0.1, 0);
    prediction.sent(1);
    prediction.step(east, 0.1, 16);
    prediction.step(east, 0.1, 32);
    // The server put the player 0.1 m short: every frame since replays from there.
    expect(prediction.ack(ack(1, [-0.1, 0, 0], true), 40)).toBe("REPLAYED");
    expect(prediction.motion.position[0]).toBeCloseTo(0.2);
    // Drawn from where they appeared (0.3) and eased toward the replayed position.
    expect(prediction.visual(0).position[0]).toBeCloseTo(0.3);
    expect(prediction.visual(0.05).position[0]).toBeCloseTo(0.25);
    expect(prediction.visual(0.05).position[0]).toBeCloseTo(0.2);
  });

  test("collision corrections clear even an unfinished visual offset instead of easing through a wall", () => {
    const prediction = new Prediction(walk, motionAt([5, 0, 0]));
    prediction.reset(movement([5, 0, 0]), walk);
    prediction.sent(1);
    prediction.ack(ack(1, [0, 0, 0], true), 0);
    prediction.visual(0.04);
    prediction.sent(2);
    prediction.ack({ ...ack(2, [-1, 0, 0], true), reason: "COLLISION" }, 40);
    expect(prediction.visual(0).position[0]).toBe(-1);
  });

  test("an acknowledgement under an old context changes nothing", () => {
    const prediction = new Prediction(walk, motionAt([0, 0, 0]));
    prediction.reset(movement([0, 0, 0], "ctx-2"), walk);
    prediction.step(east, 0.1, 0);
    prediction.sent(1);
    expect(prediction.ack(ack(1, [9, 0, 9], true, "ctx-1"), 10)).toBe("IGNORED");
    expect(prediction.motion.position[0]).toBeCloseTo(0.1);
  });

  test("while reconciling, nothing is sent until the packets in flight are answered", () => {
    const prediction = new Prediction(walk, motionAt([0, 0, 0]));
    prediction.reset(movement([0, 0, 0]), walk);
    prediction.step(east, 0.1, 0);
    prediction.sent(1);
    prediction.step(east, 0.1, 100);
    prediction.sent(2);
    prediction.ack(ack(1, [0, 0, 0], true), 150);
    prediction.step(east, 0.1, 200);
    expect(prediction.due(5000)).toBeNull();
    prediction.ack(ack(2, [0.1, 0, 0], false), 210);
    expect(prediction.due(5000)).not.toBeNull();
    expect(prediction.motion.position[0]).toBeCloseTo(0.3);
  });

  for (const fps of [30, 60, 144]) {
    test(`collision-blocked airborne travel survives correction replay and accepted acknowledgement drain at ${fps} fps`, () => {
      const world = createWorld([
        { id: "deck", center: [0, -0.25, 0], size: [100, 0.5, 100], kind: "FLOOR" },
        { id: "ledge", center: [0.55, 0.6, 0], size: [0.2, 1.2, 4], kind: "FIXTURE" },
      ]);
      const dt = 1 / fps, released: MoveInput = { x: 0, z: 0, jump: false, yaw: 0 };
      let authoritative = initialMotion([0, 0, 0]);
      for (let frame = 1; frame <= Math.floor(fps * 0.1); frame++)
        authoritative = world.stepMovement(authoritative, frame === 1 ? { ...released, x: RUN_SPEED, jump: true } : released, dt);
      // This is an actual blocked sample, not a fabricated velocity: displacement is zero while the jump still rises.
      expect(authoritative.locomotion).toBe("AIRBORNE");
      expect(authoritative.velocity[0]).toBeCloseTo(0, 8);
      expect(authoritative.position[1]).toBeLessThan(1.2);
      const controlled: ControlledMotion = JSON.parse(encodeMessage({
        ...movement(authoritative.position), motion: authoritative,
      }));
      const prediction = new Prediction(world.stepMovement, initialMotion([0, 0, 0]));
      prediction.reset(controlled, world.stepMovement);
      prediction.sent(1);
      const reverse = { ...released, x: -RUN_SPEED, z: RUN_SPEED, yaw: Math.PI };
      prediction.step(reverse, dt, 0);
      expect(prediction.motion.velocity[0]).toBeCloseTo(0, 8);
      const accepted: Motion = JSON.parse(encodeMessage(prediction.motion));
      prediction.sent(2);
      const frames = Math.floor(fps * 0.3);
      let expectedCorrection = world.stepMovement(controlled.motion, reverse, dt);
      let expectedDrain = accepted;
      for (let frame = 1; frame <= frames; frame++) {
        prediction.step(released, dt, frame * dt * 1000);
        expectedCorrection = world.stepMovement(expectedCorrection, released, dt);
        expectedDrain = world.stepMovement(expectedDrain, released, dt);
      }
      const now = (frames + 1) * dt * 1000;
      const correction: MotionAck = JSON.parse(encodeMessage({
        contextId: "ctx-1", asOf: 0, ack: 1, corrected: true, reason: "COLLISION", motion: controlled.motion,
      }));
      expect(prediction.ack(correction, now)).toBe("REPLAYED");
      expect(prediction.due(now)).toBeNull();
      expect(prediction.motion.locomotion).toBe("AIRBORNE");
      expect(prediction.motion.position[0]).toBeGreaterThan(1);
      expect(prediction.motion.position[2]).toBeCloseTo(0, 8);
      expect(prediction.motion.velocity[0]).toBeCloseTo(RUN_SPEED, 6);
      expect(world.collides(prediction.motion.position)).toBe(false);
      for (let axis = 0; axis < 3; axis++)
        expect(prediction.motion.position[axis]!).toBeCloseTo(expectedCorrection.position[axis]!, 8);
      // The accepted in-flight packet was also blocked. Draining it must replay from its committed travel, not its zero displacement.
      expect(prediction.ack({ contextId: "ctx-1", asOf: 0, ack: 2, corrected: false }, now + 1)).toBe("REPLAYED");
      expect(prediction.due(now + 1)).not.toBeNull();
      expect(prediction.motion.locomotion).toBe("AIRBORNE");
      expect(prediction.motion.position[0]).toBeGreaterThan(1);
      expect(prediction.motion.position[2]).toBeCloseTo(0, 8);
      expect(prediction.motion.velocity[0]).toBeCloseTo(RUN_SPEED, 6);
      expect(world.collides(prediction.motion.position)).toBe(false);
      for (let axis = 0; axis < 3; axis++)
        expect(prediction.motion.position[axis]!).toBeCloseTo(expectedDrain.position[axis]!, 8);
      const cleared = prediction.motion;
      prediction.step(reverse, dt, now + dt * 1000);
      expect(prediction.motion.position[0]).toBeCloseTo(cleared.position[0] + RUN_SPEED * dt, 8);
      expect(prediction.motion.position[2]).toBeCloseTo(cleared.position[2], 8);
    });
  }

  test("discrete controls send immediately while continuous facing is throttled and rapid toggles stay below the shard limit", () => {
    const prediction = new Prediction(walk, motionAt([0, 0, 0]));
    prediction.reset(movement([0, 0, 0]), walk);
    expect(prediction.due(0)).not.toBeNull();
    prediction.step(east, 0.016, 16);
    expect(prediction.due(16, 0)).not.toBeNull();
    prediction.step({ ...east, x: 0 }, 0.016, 32);
    expect(prediction.due(32, 0)).not.toBeNull();
    prediction.step({ ...east, yaw: 0.5 }, 0.016, 48);
    expect(prediction.due(48)).toBeNull();
    const sent: number[] = [];
    for (let now = 100; now < 5100; now++) if (prediction.due(now, 0)) sent.push(now);
    for (const at of sent) expect(sent.filter(time => time >= at && time < at + 1000).length).toBeLessThan(20);
  });
});
