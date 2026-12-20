import { expect, test } from "bun:test";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import { PERSON_SET } from "../../src/client/anim/person";
import { frameOf } from "../../src/client/anim/person/ik";
import { quat, vec3, type Quat, type Vec3 } from "../../src/engine/math";
import { JUMP_SPEED, RUN_SPEED, WALK_SPEED } from "../../src/shared/ground";

const FPS = 30;
const BONES = ["Hips", "Chest", "Head", "Thigh.L", "Thigh.R", "Shin.L", "Shin.R", "Foot.L", "Foot.R", "Hand.L", "Hand.R"] as const;
type Bone = typeof BONES[number];
type Velocity = readonly [number, number];
type Side = "L" | "R";
type LegBone = "Foot" | "Shin";
interface Witness {
  points: Record<Bone, Vec3>;
  rootYaw: number;
  headYaw: number;
  support: number;
}

/** Exercise the real pose pipeline, including world-space foot planting, at exact observation times. */
function actor(fps: number, velocity: Velocity, heading = 0, warmup = 0.6) {
  const animator = new Animator(PERSON_SET), at: Vec3 = [0, 0, 0];
  const state: AnimatorInput = {
    velocity, heading, at, turn: 0, grounded: true, rise: 0, stance: "none", ready: false,
    charge: null, aim: null, brace: 1,
  };
  const advance = (seconds: number, extra: Partial<AnimatorInput> = {}) => {
    Object.assign(state, extra);
    for (let left = seconds; left > 1e-9; left -= 1 / fps) {
      const dt = Math.min(left, 1 / fps), [x, z] = state.velocity, c = Math.cos(state.heading), s = Math.sin(state.heading);
      at[0] += (x * c + z * s) * dt;
      at[2] += (z * c - x * s) * dt;
      at[1] = state.grounded ? 0 : Math.max(0.1, at[1] + state.rise * dt);
      animator.update(dt, state);
    }
  };
  const witness = (): Witness => {
    const pose = animator.pose;
    const points = Object.fromEntries(BONES.map(name => [name, frameOf(pose, name).t])) as Record<Bone, Vec3>;
    const root = pose.root * 4;
    const rootAhead = quat.rotate(Array.from(pose.rot.slice(root, root + 4)) as Quat, [0, 0, 1]);
    const headAhead = quat.rotate(frameOf(pose, "Head").q, [0, 0, 1]);
    return {
      points,
      rootYaw: Math.atan2(rootAhead[0], rootAhead[2]),
      headYaw: Math.atan2(headAhead[0], headAhead[2]),
      support: Math.max(pose.curveOf("support.L"), pose.curveOf("support.R")),
    };
  };
  advance(warmup);
  return { advance, witness };
}

const apart = (a: Witness, b: Witness) => Math.max(...BONES.map(name => vec3.distance(a.points[name], b.points[name])));

/** Subtract the actual leg socket, not the centre of the body: stance width is not a sideways reach. */
const leg = (pose: Witness, bone: LegBone, side: Side): Vec3 =>
  vec3.sub(pose.points[`${bone}.${side}`], pose.points[`Thigh.${side}`]);
const along = (v: Vec3, angle: number) => v[0] * Math.sin(angle) + v[2] * Math.cos(angle);
const meanLeg = (pose: Witness, bone: LegBone): Vec3 => {
  const l = leg(pose, bone, "L"), r = leg(pose, bone, "R");
  return [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2];
};
const split = (pose: Witness, angle: number) =>
  Math.abs(along(leg(pose, "Foot", "L"), angle) - along(leg(pose, "Foot", "R"), angle));
const facing = (pose: Witness, label: string) => {
  expect(Math.abs(pose.rootYaw), `${label}: root facing`).toBeLessThan(0.02);
  expect(Math.abs(pose.headYaw), `${label}: head facing`).toBeLessThan(0.2);
};

// Held vertical-speed samples isolate each flight phase instead of testing only the takeoff one-shot.
test.each([30, 60, 144])("midair facing changes preserve the launch pose at %i fps", fps => {
  for (const velocity of [[0, RUN_SPEED], [RUN_SPEED, 0], [0, -WALK_SPEED]] as const) {
    for (const yaw of [-Math.PI, Math.PI / 2, Math.PI]) {
      const straight = actor(fps, velocity), turned = actor(fps, velocity), blocked = actor(fps, velocity);
      for (const runner of [straight, turned, blocked])
        runner.advance(0.15, { grounded: false, rise: JUMP_SPEED });
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const local: Velocity = [c * velocity[0] - s * velocity[1], s * velocity[0] + c * velocity[1]];
      for (const rise of [JUMP_SPEED, 0, -6]) {
        straight.advance(0.2, { rise });
        turned.advance(0.2, { rise, velocity: local, heading: yaw });
        blocked.advance(0.2, { rise, velocity: [0, 0], heading: yaw });
        expect(apart(turned.witness(), straight.witness()), `yaw ${yaw}, rise ${rise}: moving pose`).toBeLessThan(0.03);
        expect(apart(blocked.witness(), straight.witness()), `yaw ${yaw}, rise ${rise}: blocked pose`).toBeLessThan(0.03);
        facing(turned.witness(), "turn follows actor facing, not counter-rotated legs");
      }
    }
  }
});

test("a standing jump accepts its first drift once without swivelling through a sideways pose", () => {
  const straight = actor(FPS, [0, 0]), turned = actor(FPS, [0, 0]);
  for (const runner of [straight, turned]) runner.advance(0.2, { grounded: false, rise: JUMP_SPEED });
  for (let frame = 0; frame < FPS * 0.2; frame++) {
    for (const runner of [straight, turned]) runner.advance(1 / FPS, { velocity: [0, -WALK_SPEED], rise: 0 });
    expect(Math.abs(meanLeg(straight.witness(), "Shin")[0]), "no sideways knee excursion").toBeLessThan(0.025);
  }
  straight.advance(0.3, { rise: -6 });
  turned.advance(0.3, { velocity: [0, WALK_SPEED], heading: Math.PI, rise: -6 });
  expect(apart(turned.witness(), straight.witness()), "first drift survives facing reversal").toBeLessThan(0.03);
});

test("landing clears direction and energy before the next jump at 30, 60 and 144 fps", () => {
  const courses = [30, 60, 144].map(fps => {
    const runner = actor(fps, [RUN_SPEED, 0]);
    runner.advance(0.1, { grounded: false, rise: JUMP_SPEED });
    runner.advance(0.5, { rise: 0 });
    const sideways = runner.witness();
    runner.advance(0.25, { rise: -6 });
    runner.advance(0.8, { grounded: true, velocity: [0, 0], rise: 0 });
    const landed = runner.witness();
    runner.advance(0.2);
    const rested = runner.witness();
    for (const side of ["L", "R"] as const) {
      expect(vec3.distance(landed.points[`Foot.${side}`], rested.points[`Foot.${side}`]), `${fps} fps settled foot`).toBeLessThan(0.005);
      expect(rested.points[`Foot.${side}`][1]).toBeGreaterThan(0.03);
    }
    expect(rested.support).toBeGreaterThan(0.9);

    runner.advance(0.15, { grounded: false, velocity: [-WALK_SPEED, 0], rise: JUMP_SPEED });
    const next = runner.witness();
    expect(split(next, -Math.PI / 2), `${fps} fps fresh compact launch`).toBeLessThan(0.2);
    runner.advance(0.55, { rise: -4 });
    const flight = runner.witness();
    expect(along(meanLeg(flight, "Foot"), -Math.PI / 2), `${fps} fps fresh ankle direction`).toBeGreaterThan(0.015);
    expect(meanLeg(flight, "Shin")[0], `${fps} fps fresh knee direction`).toBeLessThan(-0.035);
    expect(split(flight, -Math.PI / 2), `${fps} fps no stale energy`).toBeLessThan(0.2);
    runner.advance(0.15, { grounded: true, rise: 0 });
    // A stride has an unsupported phase; require renewed contact over a stride, not at one instant.
    let support = 0;
    for (let i = 0; i < fps / 2; i++) {
      runner.advance(1 / fps);
      support = Math.max(support, runner.witness().support);
    }
    expect(support, `${fps} fps moving landing`).toBeGreaterThan(0.9);
    return [sideways, rested, next, flight];
  });
  for (const course of [courses[0]!, courses[2]!]) for (let i = 0; i < course.length; i++)
    expect(apart(course[i]!, courses[1]![i]!), `landmark ${i}`).toBeLessThan(0.08);
});
