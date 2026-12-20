import { expect, test } from "bun:test";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import { PERSON_SET } from "../../src/client/anim/person";
import { frameOf } from "../../src/client/anim/person/ik";
import { EMOTE_KINDS } from "../../src/shared/emotes";

const input: AnimatorInput = { velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false,
  charge: null, aim: null, brace: 1, at: [0, 0, 0], heading: 0 };

test("one-shot gestures finish and give the captain back to locomotion", () => {
  for (const kind of EMOTE_KINDS.filter(kind => kind !== "dance" && kind !== "sit")) {
    const animator = new Animator(PERSON_SET);
    animator.play(kind);
    for (let i = 0; i < 240; i++) animator.update(1 / 60, input);
    expect(animator.fullBody).not.toContain(kind);
    expect(frameOf(animator.pose, "Hips").t[1]).toBeGreaterThan(0.9);
  }
});
