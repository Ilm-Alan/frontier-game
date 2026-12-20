// Authored forward, diagonal, side-step and backward profiles at contact boundaries,
// the recorded narrow-lane and runtime turn witnesses, and jump/landing transitions.
// Generated directions are not an exhaustive ordinary-runner motion survey.
import { expect, test } from "bun:test";
import { quat, vec3, type Vec3 } from "../../src/engine/math";
import { CLIPS, PERSON_SET } from "../../src/client/anim";
import { Animator, gait, type AnimatorInput } from "../../src/client/anim/animator";
import { CURVES, type Clip } from "../../src/client/anim/clip";
import { TRAVEL } from "../../src/client/anim/person/directions";
import { ANKLE } from "../../src/client/anim/person/ik";
import { Mixer, Pose } from "../../src/client/anim/pose";
import { RIGS } from "../../src/shared/rigs";
import { BACK_SPEED, JUMP_SPEED, RUN_SPEED } from "../../src/shared/ground";
import { gaitFrames as forward, measureGaitField, type Frame } from "../../tools/motion/gait-field";

const point = (frame: Frame, p: Readonly<Vec3>): Vec3 => vec3.add(frame.t, quat.rotate(frame.q, p));
const clip = (id: string) => CLIPS.get(id)!;
const sample = (c: Clip, u: number) => {
  const pose = new Pose("PERSON");
  new Mixer("PERSON").begin().add(c, u * c.duration, 1).apply(pose);
  return { pose, frames: forward(pose) };
};
const input = (extra: Partial<AnimatorInput> = {}): AnimatorInput => ({
  velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null, aim: null, brace: 1,
  at: [0, 0, 0], heading: 0, ...extra,
});
const SIDES = ["L", "R"] as const;
const travelOf = (c: Clip): Vec3 => [Math.sin(TRAVEL[c.id]!), 0, Math.cos(TRAVEL[c.id]!)];
// Non-forward authored profiles generate the directional field. The canonical forward clips
// keep their separately authored head motion, but share the foot-contact contracts.
const DIRECTIONAL_PROFILES = [
  "person/walk-forward-left", "person/run-forward-left",
  "person/strafe-left-walk", "person/strafe-left-run",
  "person/back-walk-left", "person/back-run-left",
  "person/back-walk", "person/back-run",
].map(clip);
const PROFILES = [clip("person/walk"), clip("person/run"), ...DIRECTIONAL_PROFILES];

test("authored footfalls meet the floor and the recorded narrow-lane phases clear before runtime IK", () => {
  for (const c of PROFILES) {
    for (const [side, phase] of [["L", 0], ["R", 0.5]] as const) {
      const frames = sample(c, phase).frames, foot = frames.get(`Foot.${side}`)!;
      const toeHeight = ANKLE + RIGS.PERSON.bones.find(bone => bone.name === `Toe.${side}`)!.position[1];
      const heel = point(foot, [0, -ANKLE, -0.045])[1], ball = frames.get(`Toe.${side}`)!.t[1] - toeHeight;
      expect(Math.min(Math.abs(heel), Math.abs(ball)), c.id).toBeLessThan(0.002);
    }
  }
  const { gap, thighs, witness } = measureGaitField({
    phases: [0.484375, 0.51953125],
    paces: [0, 0.5, 1], shares: [0, 0.5, 1],
  });
  expect(gap, witness).toBeGreaterThan(0.005);
  // The upper thighs rest in soft contact, by up to 20 mm.
  expect(thighs).toBeGreaterThan(-0.02);
});

test("loops are seamless", () => {
  for (const c of [...PROFILES, clip("person/turn-left"), clip("person/turn-right")]) {
    const a = sample(c, 0).frames, b = sample(c, 1 - 1e-6).frames;
    for (const [name, frame] of a) expect(vec3.distance(frame.t, b.get(name)!.t), c.id).toBeLessThan(1e-3);
  }
});

test("the 16-way blend keeps the planted feet with the ground: at any angle two neighbours carry them within 8% and 12° of it", () => {
  const out: [Clip, number][] = [];
  for (let k = 0; k < 64; k++) {
    const angle = (k / 64) * Math.PI * 2, speed = Math.cos(angle) < -0.01 ? BACK_SPEED : RUN_SPEED;
    const v: Vec3 = [Math.sin(angle) * speed, 0, Math.cos(angle) * speed];
    gait(PERSON_SET.locomotion, v[0], v[2], out);
    expect(out.length).toBeLessThanOrEqual(4);
    // The blended feet travel at Σ weight × each cycle's own ground velocity (the core forward cycles travel ahead).
    const carried = out.reduce<Vec3>((sum, [c, w]) => vec3.add(sum, vec3.scale(TRAVEL[c.id] === undefined ? [0, 0, 1] : travelOf(c), w * c.speed)), [0, 0, 0]);
    expect(vec3.length(carried) / speed).toBeGreaterThan(0.92);
    expect(Math.acos(Math.min(1, vec3.dot(vec3.normalize(carried), vec3.normalize(v))))).toBeLessThan(0.21);
  }
});

test("turning in place on the keys at any rate, the feet step round and never slide while they bear weight", () => {
  for (const rate of [1.2, 2.2, 3, -2.2]) {
    const animator = new Animator(PERSON_SET);
    let heading = 0, slide = 0, steps = 0;
    const last: Partial<Record<"L" | "R", { at: Vec3; down: boolean }>> = {};
    for (let i = 0; i < 300; i++) {
      if (i > 30) heading += rate / 60;
      const pose = animator.update(1 / 60, input({ turn: i > 30 ? rate : 0, heading }));
      const frames = forward(pose), c = Math.cos(heading), s = Math.sin(heading);
      for (const side of SIDES) {
        // A planted foot pivots on its ball, which stays put.
        const f = frames.get(`Toe.${side}`)!.t, at: Vec3 = [f[0] * c + f[2] * s, f[1], -f[0] * s + f[2] * c];
        const down = pose.curve[CURVES.indexOf(`support.${side}`)]! > 0.5;
        const before = last[side];
        if (i > 100 && down && before?.down) slide = Math.max(slide, Math.hypot(at[0] - before.at[0], at[2] - before.at[2]));
        if (before && !before.down && down) steps++;
        last[side] = { at, down };
      }
    }
    expect(slide).toBeLessThan(0.002);
    expect(steps).toBeGreaterThan(2);
  }
});

test("every heading starts and stops dead: the body keeps with the actor and settles on the stance in 0.2 s, no rebound", () => {
  for (const velocity of [[0, RUN_SPEED], [0, -BACK_SPEED], [RUN_SPEED, 0], [-RUN_SPEED, 0], [RUN_SPEED * Math.SQRT1_2, RUN_SPEED * Math.SQRT1_2]] as const) {
    const animator = new Animator(PERSON_SET), at: Vec3 = [0, 0, 0], speed = Math.hypot(...velocity);
    // The pose is in the actor's frame: along the travel off the root.
    const along = (p: Vec3) => (p[0] * velocity[0] + p[2] * velocity[1]) / speed;
    const settled: number[] = [];
    let stopped = 0, lag = 0, last = 0, reversals = 0, still = 0, previous = 0;
    for (let i = 0; i < 150; i++) {
      const moving = i >= 20 && i < 80, v = moving ? velocity : [0, 0] as const;
      at[0] += v[0] / 60; at[2] += v[1] / 60;
      const pose = animator.update(1 / 60, input({ velocity: v, at: [...at] }));
      for (const value of pose.rot) expect(Number.isFinite(value)).toBe(true);
      const frames = forward(pose), hips = along(frames.get("Hips")!.t), head = along(frames.get("Head")!.t);
      if (i >= 30 && moving) lag = Math.max(lag, Math.abs(hips));
      if (i === 79) stopped = hips;
      if (i >= 80) {
        settled.push(hips);
        const step = head - last;
        if (Math.abs(step) > 1e-4 && Math.abs(previous) > 1e-4 && Math.sign(step) !== Math.sign(previous)) reversals++;
        if (i >= 92) still = Math.max(still, Math.abs(step) * 60);
        if (Math.abs(step) > 1e-4) previous = step;
      }
      last = head;
    }
    // The pelvis rides the root at the set-off (within the strafe's own sway) and at the stop goes no further along the
    // travel than where it stopped or where it settles; the head comes upright in one motion, still 0.2 s after.
    const ahead = Math.max(...settled) - Math.max(stopped, settled.at(-1)!);
    expect(lag, `${velocity}`).toBeLessThan(0.05);
    expect(ahead, `${velocity}`).toBeLessThan(0.005);
    expect(reversals, `${velocity}`).toBe(0);
    expect(still, `${velocity}`).toBeLessThan(0.02);
  }
});

/**
 * A jump on the game's arc (JUMP_SPEED, GRAVITY 20) at frame `from` from `height` m up, running at `speed` along the
 * facing (+z) from frame 0: the lowest an ankle is drawn once it is back on the floor.
 */
function jump(speed: number, height: number, from = 10, until = 150) {
  const animator = new Animator(PERSON_SET), at: Vec3 = [0, height, 0];
  let vy = 0, lowest = Infinity;
  for (let i = 0; i < until; i++) {
    const dt = 1 / 60;
    if (i === from) vy = JUMP_SPEED;
    if (i >= from) { at[1] += vy * dt - 10 * dt * dt; vy -= 20 * dt; }
    const grounded = at[1] <= 0;
    if (grounded) { at[1] = 0; vy = 0; }
    at[2] += speed * dt;
    const pose = animator.update(dt, input({ velocity: [0, speed], grounded: i < from || grounded, rise: vy, at: [...at] }));
    if (grounded && i > from) {
      const posed = forward(pose);
      for (const side of SIDES) lowest = Math.min(lowest, posed.get(`Foot.${side}`)!.t[1]);
    }
  }
  return { lowest, landings: animator.landings, landingSpeed: animator.landingSpeed };
}

test("standing and dropped landings keep the ankles above the floor", () => {
  for (const height of [0, 4]) expect(jump(0, height).lowest).toBeGreaterThan(0.06);
});

test("a jump counts one landing, at the speed it came down, whether it lands standing or at a run", () => {
  for (const speed of [0, RUN_SPEED]) for (const height of [0, 4]) {
    const { landings, landingSpeed } = jump(speed, height);
    expect(landings, `${speed} m/s from ${height} m`).toBe(1);
    // The arc's own speed back at the floor, within a frame of the fall.
    expect(Math.abs(landingSpeed - Math.sqrt(JUMP_SPEED ** 2 + 2 * 20 * height)), `${speed} m/s from ${height} m`).toBeLessThan(20 / 60 + 0.01);
  }
});
