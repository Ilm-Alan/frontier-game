import { expect, test } from "bun:test";
import { PERSON_SET } from "../../src/client/anim";
import { Animator, type AnimatorInput } from "../../src/client/anim/animator";
import { frameOf } from "../../src/client/anim/person/ik";
import { CONTENT } from "../../src/shared/content";
import { quat, vec3 } from "../../src/engine/math";

const input: AnimatorInput = {
  velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "FISTS", ready: true, charge: null,
  aim: null, brace: 1, at: [0, 0, 0], heading: 0,
};
function settle(): Animator {
  const animator = new Animator(PERSON_SET);
  for (let i = 0; i < 90; i++) animator.update(1 / 60, input);
  return animator;
}

test("Punch strikes with the right hand on its impact beat and returns to the raised guard", () => {
  for (const [ability, strike] of [["PUNCH", CONTENT.abilities.PUNCH!.presentation!.firstRound!]] as const) {
    const animator = settle(), before = frameOf(animator.pose, "Socket.Hand.R").t;
    animator.fire("FISTS", ability);
    for (let i = 0; i < Math.round(strike * 60); i++) animator.update(1 / 60, input);
    const right = frameOf(animator.pose, "Socket.Hand.R").t;
    expect(right[2] - before[2], ability).toBeGreaterThan(0.16);
    expect(frameOf(animator.pose, "Socket.Hand.L").t[1]).toBeGreaterThan(1.3);
    const facing = quat.rotate(frameOf(animator.pose, "Chest").q, [0, 0, 1]);
    expect(Math.atan2(facing[0], facing[2]), ability).toBeGreaterThan(0.6);
    expect(animator.pose.move[2], ability).toBeGreaterThan(0.1);
    expect(right[0], ability).toBeLessThan(-0.35);
    for (let i = 0; i < 90; i++) animator.update(1 / 60, input);
    expect(vec3.distance(frameOf(animator.pose, "Socket.Hand.R").t, before), ability).toBeLessThan(0.025);
  }
});

test("A punch at the guard leaves both boots where they stand while the hips drive the blow", () => {
  const animator = settle(), feet = ["Foot.L", "Foot.R"].map(bone => frameOf(animator.pose, bone).t);
  animator.fire("FISTS", "PUNCH");
  let drift = 0;
  for (let i = 0; i < 40; i++) {
    animator.update(1 / 60, input);
    ["Foot.L", "Foot.R"].forEach((bone, k) => { drift = Math.max(drift, vec3.distance(frameOf(animator.pose, bone).t, feet[k]!)); });
  }
  expect(drift).toBeLessThan(0.005);
});
