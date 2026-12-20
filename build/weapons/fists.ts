// Bare hands (UNARMED_WEAPON): the person's orthodox boxing stance, authored with the person's toolkit. Bare hands fight orthodox:
// a tucked lead guard, a straight right, and a quick return to the guard. Socket goals stay ahead of the breastplate, never into
// the pack. Its blow lands `presentation.firstRound` after the shot (content/abilities.ts PUNCH).
import type { Stance } from "../../src/client/anim/animator";
import type { Clip, Frame } from "../../src/client/anim/clip";
import type { Beat } from "../../src/client/anim/person/acting";
import type { Side } from "../../src/client/anim/person/ik";
import type { Vec3 } from "../../src/client/anim/quat";
import type { PersonKit, WeaponPerson } from "./kit/model";

export function person(kit: PersonKit): WeaponPerson {
  const { ANKLE, ACTING_ARMS, bakePerson, fists, fromEuler, grip, GROUNDED, nlerpAt, PERSON_BONES, firstRoundOf, act, timeline, STAND, keyed } = kit;

  const GUARD: Frame = {
    Spine: [0.09, -0.08, 0], Chest: [0.1, -0.16, 0], Neck: [-0.09, 0.12, 0], Head: [0.03, 0.12, 0],
    "Clavicle.L": [0, -0.08, -0.03], "Clavicle.R": [0, 0.08, 0.03], ...fists(1.55),
  };
  const LEFT: Vec3 = [0.23, 1.53, 0.36], RIGHT: Vec3 = [-0.23, 1.5, 0.3];
  const COVER: Vec3 = [0.3, 1.5, 0.45];
  const HIP_SLOT = PERSON_BONES.findIndex(bone => bone.name === "Hips"), HIP_REST = fromEuler([0.12, -0.2, 0]);
  const stand = bakePerson({
    id: "person/boxer-stand", rig: "PERSON", duration: 2, loop: true,
    ...keyed(2, () => ({ ...STAND, Hips: [0.12, -0.2, 0], $root: [0, -0.065, 0.025] }), { loop: true }), curves: GROUNDED,
  }, { feet: side => side === "L" ? { at: [0.18, ANKLE, 0.16], sole: [0, 0.1, 0] } : { at: [-0.2, ANKLE, -0.17], sole: [0, -0.4, 0] } });

  type PunchBeat = readonly [seconds: number, body: Frame, left: Vec3, right: Vec3, extended?: Side];
  const guard: PunchBeat = [0, GUARD, LEFT, RIGHT];
  function clip(id: string, seconds: number, beats: readonly PunchBeat[], loop = false): Clip {
    const body = timeline(beats.map(([t, frame]): Beat => [t, loop ? frame : {
      ...frame, Hips: frame.Hips ?? [0.12, -0.2, 0], $root: frame.$root ?? [0, -0.065, 0.025],
    }, "hold"]), { overlap: 0 });
    const hands = timeline(beats.map(([t, , left, right, extended]): Beat => [t, {
      left, right, lturn: extended === "L" ? [0, 0, 0] : [-0.8, 0, -0.15], rturn: extended === "R" ? [0, 0, 0] : [-0.8, 0, 0.15],
    }, "hold"]), { overlap: 0 });
    const result = act({ id: `person/${id}`, rig: "PERSON", duration: seconds, loop, ...keyed(seconds, body, { loop, rate: 60 }), curves: { support: [[0, 0]] } }, {
      count: Math.round(seconds * 60), armBones: ACTING_ARMS,
      arms: (pose, t) => {
        const path = hands(t);
        // Solve the fists on the hip frame the upper layer actually shows, not on its unmasked authoring pose.
        if (!loop) nlerpAt(pose.rot, HIP_SLOT * 4, HIP_REST, 0, 0.35);
        for (const side of ["L", "R"] as const) grip(pose, side, {
          at: path[side === "L" ? "left" : "right"]!, q: fromEuler(path[side === "L" ? "lturn" : "rturn"]!),
          pole: [side === "L" ? 0.65 : loop ? -0.65 : -1, side === "L" || loop ? -1 : -0.6, 0.15],
        }, 1);
      },
    });
    // Let the hips drive the blow without replacing the running/strafe gait under the upper action.
    if (!loop) result.mask[HIP_SLOT] = 0.65;
    return result;
  }
  const ready = clip("boxer-guard", 2, [guard, [2, GUARD, LEFT, RIGHT]], true);
  const cross: Frame = {
    ...GUARD, Hips: [0.12, 0.2, 0.02], Spine: [0.08, 0.22, 0.04], Chest: [0.1, 0.5, 0.02],
    Neck: [-0.1, -0.42, 0], Head: [0.02, -0.28, 0], "Clavicle.R": [0, -0.18, -0.06],
    $root: [0.055, -0.075, 0.12],
  };
  const punch = clip("boxer-cross", 0.5, [
    guard, [0.06, { ...GUARD, Chest: [0.08, -0.25, 0] }, LEFT, [-0.27, 1.48, 0.26]],
    [firstRoundOf("PUNCH"), cross, COVER, [-0.49, 1.45, 0.9], "R"],
    [0.2, cross, COVER, [-0.49, 1.45, 0.9], "R"], [0.43, GUARD, LEFT, RIGHT], [0.5, GUARD, LEFT, RIGHT],
  ]);

  const GUARD_UNDER_WAY = { torso: 0.35, arms: 0.45 } as const;
  const stance: Stance = {
    aim: ready, charge: ready, stand,
    weights: { Spine: 0.8, Chest: 1, Neck: 1, Head: 1 },
    underWay: {
      Spine: GUARD_UNDER_WAY.torso, Chest: GUARD_UNDER_WAY.torso, Neck: GUARD_UNDER_WAY.torso, Head: GUARD_UNDER_WAY.torso,
      ...Object.fromEntries(["Clavicle.L", "Clavicle.R", ...ACTING_ARMS].map(name => [name, GUARD_UNDER_WAY.arms])),
    },
    fire: { PUNCH: punch },
  };
  return { stance };
}
