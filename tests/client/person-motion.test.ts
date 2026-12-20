import { expect, test } from "bun:test";
import { vec3, type Vec3 } from "../../src/engine/math";
import { CLIPS, PERSON_SET } from "../../src/client/anim";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import type { Clip } from "../../src/client/anim/clip";
import { Mixer, Pose } from "../../src/client/anim/pose";
import { RUN_SPEED } from "../../src/shared/ground";
import { gaitFrames as forward, type Frame } from "../../tools/motion/gait-field";

const clip = (id: string) => CLIPS.get(id)!;
/** `clip` alone at share u, FK'd. */
function sample(c: Clip, u: number): { pose: Pose; frames: Map<string, Frame> } {
  const pose = new Pose("PERSON");
  new Mixer("PERSON").begin().add(c, u * c.duration, 1).apply(pose);
  return { pose, frames: forward(pose) };
}
const input = (extra: Partial<AnimatorInput> = {}): AnimatorInput => ({
  velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null, aim: null, brace: 1,
  at: [0, 0, 0], heading: 0, ...extra,
});

test("the idle's ankles and soles stay above the floor", () => {
  const c = clip("person/idle");
  for (let i = 0; i <= 120; i++) {
    const { frames } = sample(c, i / 120);
    for (const side of ["L", "R"] as const) {
      expect(frames.get(`Foot.${side}`)!.t[1]).toBeGreaterThan(0.085);
      expect(frames.get(`Toe.${side}`)!.t[1]).toBeGreaterThan(0.02);
    }
  }
});

test("the idle and additive breathing loops meet their first pose without a seam", () => {
  for (const id of ["person/idle", "person/breathe"]) {
    const c = clip(id), a = sample(c, 0), b = sample(c, 1 - 1e-6);
    for (const [name, frame] of a.frames) {
      expect(vec3.distance(frame.t, b.frames.get(name)!.t)).toBeLessThan(1e-3);
    }
  }
});

test("the animator crossfades idle → run → idle on the person without a NaN, the feet planted, and stands on the stance 0.2 s after the stop", () => {
  const animator = new Animator(PERSON_SET), at: Vec3 = [0, 0, 0];
  const steps: [number, number][] = [[1, 0], [1.5, RUN_SPEED], [1.5, 0]];
  const settled: Partial<Record<"L" | "R", Vec3>> = {};
  let frame = 0;
  for (const [seconds, speed] of steps) for (let i = 0; i < seconds * 60; i++, frame++) {
    at[2] += speed / 60;
    const pose = animator.update(1 / 60, input({ velocity: [0, speed], at: [...at] }));
    for (const value of pose.rot) expect(Number.isFinite(value)).toBe(true);
    for (const value of pose.move) expect(Number.isFinite(value)).toBe(true);
    const frames = forward(pose);
    for (const side of ["L", "R"] as const) {
      const ankle = frames.get(`Foot.${side}`)!.t;
      expect(ankle[1]).toBeGreaterThan(0.06);
      // From 0.2 s after the stop the feet stand still on the stance: no shuffle step after it.
      if (frame === 150 + 12) settled[side] = ankle;
      if (frame > 150 + 12) expect(vec3.distance(ankle, settled[side]!), `${side} at ${frame}`).toBeLessThan(0.005);
    }
  }
});
