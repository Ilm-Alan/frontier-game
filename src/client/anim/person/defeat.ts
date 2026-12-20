// The person's defeat and return: two deaths, the revive back up off the floor, and
// the respawn's beam-in. A death plays from the blow to a body lying still face down on the floor, its weight on it:
// it gives at the knees, drops onto them and pitches over, the chest landing first, the arms and the legs a beat after
// (dead weight, nothing catches it), a rebound and the settle. Seen from the gameplay camera behind it, the body falls
// away from the camera and lies with its back up.
import type { Frame } from "../clip";
import type { Pose } from "../pose";
import { act, aim, ARMS, HOME, keyed, mirror, onBall, onFloor, palm, placed, plus, timeline, type Beat, type Footing, type Plant } from "./acting";
import { smooth } from "./gait";
import { grip, SIDES, type Side } from "./ik";
import { fists, STAND } from "./locomotion";

/** Loose, open hands (a body that has let go). */
const LIMP: Frame = { "Fingers.L": [0, 0, -0.35], "Thumb.L": [0.2, 0, -0.1], "Fingers.R": [0, 0, 0.35], "Thumb.R": [0.2, 0, 0.1] };

/**
 * Face down: the body pitched onto its front and rolled a little onto its left side, the head turned to its right with
 * the helmet on its left cheek, the right arm dropped in front of the chest with the elbow bent and the forearm on the
 * floor by the helmet, the left arm down along the side angled out from it, clear of the belt and lying along the floor
 * rather than under the body, turned palm up (the upper arm rolled a little, the hand the rest), the right (upper) knee
 * drawn up and out, the left leg long, the feet on their insteps.
 */
const PRONE: Frame = onFloor({
  ...placed([1.62, -0.35, 0], [0, 0.16, 0.95]),
  Hips: [0, -0.05, 0], Spine: [0.04, -0.08, -0.02], Chest: [0.04, -0.12, -0.03], Neck: [-0.15, -0.55, 0], Head: [-0.1, -0.7, -0.18],
  "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, -0.15],
  "UpperArm.R": aim([0.3, -0.12, 0.95], [-0.3, 0.9, 0.3]), "Forearm.R": [-1.5, 0, 0], "Hand.R": [0.1, 0, -0.2],
  "UpperArm.L": aim([0.45, -0.84, -0.32], [-0.3, 0, 0.95]), "Forearm.L": [-0.15, 0, 0], "Hand.L": [0, -0.67, 0],
  "Thigh.R": aim([-0.55, -0.55, 0.62], [0, 1, 0]), "Shin.R": [1.2, 0, 0], "Foot.R": [0.9, 0, 0],
  "Thigh.L": [-0.12, 0.1, 0.06], "Shin.L": [0.06, 0, 0], "Foot.L": [1.15, 0, 0.1],
  ...LIMP,
});

/** Seconds of the death: the knees land at `knees`, the chest at `impact`, still from `still`. */
const DEATH = { seconds: 1.75, knees: 0.46, impact: 0.95, still: 1.35 } as const;
export const death = (() => {
  const { knees, impact, still } = DEATH;
  const beats: Beat[] = [
    [0, { ...STAND, root: [0, 0, 0] }],
    // The blow: the chest rocked back and turned, the head snapped back, the arms thrown up.
    [0.08, {
      $root: [0, -0.01, -0.04], Hips: [-0.1, 0, 0], Spine: [-0.12, 0.05, 0], Chest: [-0.18, 0.12, 0.05], Neck: [0.05, 0, 0], Head: [-0.15, 0, 0],
      "UpperArm.L": [-0.45, 0, 0.45], "Forearm.L": [-0.7, 0, 0], "UpperArm.R": [-0.35, 0, -0.5], "Forearm.R": [-0.6, 0, 0],
    }],
    // The knees give: the hips drop and tip forward, the chest slumps over them and the head drops.
    [0.28, {
      $root: [0, -0.22, 0.12], Hips: [0.2, 0, 0], Spine: [0.25, 0.05, 0], Chest: [0.2, 0.08, 0], Neck: [0.3, 0, 0], Head: [0.3, 0, 0],
      "UpperArm.L": [-0.15, 0, 0.15], "Forearm.L": [-0.3, 0, 0], "UpperArm.R": [-0.15, 0, -0.15], "Forearm.R": [-0.3, 0, 0],
    }],
    // Down on the knees, sat back over the heels, slumped, the head hanging.
    [knees, {
      ...placed([0, 0, 0], [0, 0.44, 0.32]), Hips: [0.15, 0, 0], Spine: [0.3, 0.05, 0], Chest: [0.28, 0.08, 0.02], Neck: [0.3, 0.05, 0], Head: [0.35, 0.05, 0.05],
      "UpperArm.L": [-0.1, 0, 0.12], "Forearm.L": [-0.35, 0, 0], "UpperArm.R": [-0.05, 0, -0.1], "Forearm.R": [-0.3, 0, 0], ...LIMP,
    }],
    [0.68, { ...placed([0.5, 0.04, 0.02], [0, 0.47, 0.6]), Hips: [0, 0, 0], Spine: [0.15, 0.05, 0], Chest: [0.15, 0.1, 0.02] }],
    // The right arm hangs forward and out as the chest pitches over it, so it comes in across the chest only as it lands.
    [0.82, { ...placed([1.0, 0.07, 0.03], [0.02, 0.38, 0.78]), Spine: [0.1, 0.06, 0.01], Chest: [0.08, 0.1, 0.02], "UpperArm.R": [-1.25, -0.3, -0.25], "Forearm.R": [-0.6, 0, 0] }],
    // The chest lands; the arms and legs come down after it.
    [impact, onFloor({
      ...PRONE, ...placed([1.5, 0.1, 0.04], [0.04, 0.2, 0.9]),
      "Shin.L": [1.1, 0, 0], "Shin.R": [0.9, 0, 0], Neck: [-0.2, 0.35, 0], Head: [-0.15, 0.45, 0.1],
    })],
    [1.08, plus(PRONE, { $root: [0, 0.015, 0], root: [-0.02, 0, 0], "Shin.L": [0.3, 0, 0], "Shin.R": [0.25, 0, 0] })],
    [still, PRONE, "hold"],
  ];
  // The feet stand, roll up onto their balls as the knees go down, and are let go as the body lands.
  const feet = (side: Side, t: number): Plant | null => {
    if (t < 0.12) return { ...HOME[side] };
    const ik = 1 - smooth((t - 0.78) / 0.14);
    return ik > 0 ? { ...onBall(HOME[side], 1.05 * smooth((t - 0.12) / (knees - 0.12)) + 0.25 * smooth((t - knees) / 0.3)), ik } : null;
  };
  return act({ id: "person/death", rig: "PERSON", duration: DEATH.seconds, ...keyed(DEATH.seconds, timeline(beats)) }, { feet, floor: true });
})();

/**
 * The other death: the blow takes the person from the left. The chest is thrown round to the right, the right foot stumbles
 * out to catch it, the left knee goes first and then the right, and the body twists down onto its right side and rolls
 * face down: PRONE's mirror (so its revive is the revive's mirror).
 */
const DEATH_LEFT = { seconds: 1.9, knees: 0.62, impact: 1.08, still: 1.5 } as const;
export const deathLeft = (() => {
  const { knees, impact, still } = DEATH_LEFT, LYING = mirror(PRONE);
  const out: Footing = { at: [HOME.R.at[0] - 0.2, HOME.R.at[1], HOME.R.at[2] - 0.08], sole: [0, HOME.R.sole[1] - 0.35, 0] };
  const beats: Beat[] = [
    [0, { ...STAND, root: [0, 0, 0] }],
    // The blow: the chest thrown round to the right and over, the head whipped after it, the left arm flung across.
    [0.1, {
      $root: [-0.05, -0.02, 0], Hips: [0, -0.12, 0.06], Spine: [-0.05, -0.2, 0.1], Chest: [-0.1, -0.35, 0.16], Neck: [0, 0.1, -0.1], Head: [-0.1, 0.05, -0.2],
      "UpperArm.L": [-0.6, 0, 0.6], "Forearm.L": [-0.9, 0, 0], "UpperArm.R": [-0.1, 0, -0.55], "Forearm.R": [-0.4, 0, 0],
    }],
    // The stumble onto the right foot, the weight going after it.
    [0.32, {
      $root: [-0.12, -0.1, 0.02], Hips: [0.1, -0.2, 0.12], Spine: [0.15, -0.15, 0.08], Chest: [0.1, -0.2, 0.1], Neck: [0.15, 0.05, -0.05], Head: [0.2, 0.05, -0.1],
      "UpperArm.L": [-0.3, 0, 0.3], "Forearm.L": [-0.5, 0, 0], "UpperArm.R": [-0.2, 0, -0.35], "Forearm.R": [-0.4, 0, 0],
    }],
    // The knees go, the left first.
    [knees, {
      ...placed([0.05, -0.15, 0.08], [-0.1, 0.46, 0.28]), Hips: [0.15, -0.1, 0], Spine: [0.3, -0.1, 0.05], Chest: [0.25, -0.12, 0.05], Neck: [0.3, -0.05, 0], Head: [0.35, -0.05, -0.05],
      "UpperArm.L": [-0.05, 0, 0.65], "Forearm.L": [-0.6, 0, 0], "UpperArm.R": [-0.05, 0, -0.1], "Forearm.R": [-0.3, 0, 0], ...LIMP,
    }],
    // It twists down over the right shoulder, the left arm swinging out over the knee.
    [0.86, { ...placed([0.75, -0.35, -0.25], [-0.08, 0.4, 0.65]), Spine: [0.15, -0.1, -0.05], Chest: [0.1, -0.15, -0.05], "UpperArm.L": [-1.2, 0.3, 0.45], "Forearm.L": [-0.9, 0, 0] }],
    [impact, onFloor({ ...LYING, ...placed([1.5, -0.45, -0.05], [-0.04, 0.2, 0.88]), "Shin.L": [0.9, 0, 0], "Shin.R": [1.0, 0, 0] })],
    [1.2, plus(LYING, { $root: [0, 0.015, 0], root: [-0.02, 0.04, 0] })],
    [still, LYING, "hold"],
  ];
  const feet = (side: Side, t: number): Plant | null => {
    const ik = 1 - smooth((t - 0.9) / 0.16);
    if (ik <= 0) return null;
    // The right foot steps out (off the floor between), then both roll up onto their balls under the knees.
    const stand = side === "L" ? HOME.L : t < 0.12 ? HOME.R : t > 0.3 ? out : null;
    if (!stand) {
      const s = smooth((t - 0.12) / 0.18);
      return { at: [HOME.R.at[0] + (out.at[0] - HOME.R.at[0]) * s, HOME.R.at[1] + 0.07 * Math.sin(Math.PI * s), HOME.R.at[2] + (out.at[2] - HOME.R.at[2]) * s], sole: [0, HOME.R.sole[1] + (out.sole[1] - HOME.R.sole[1]) * s, 0], plant: 0 };
    }
    const from = side === "L" ? 0.2 : 0.34;
    const roll = onBall(stand, 1.05 * smooth((t - from) / (knees - from)) + 0.25 * smooth((t - knees) / 0.3));
    return { ...roll, ik, plant: t < from ? 1 : 0 };
  };
  return act({ id: "person/death-left", rig: "PERSON", duration: DEATH_LEFT.seconds, ...keyed(DEATH_LEFT.seconds, timeline(beats)) }, { feet, floor: true });
})();

/** Seconds of the revive: the palms are down from `palms` to `lift`, the feet flat again from `standing`. */
const REVIVE = { seconds: 2.4, palms: 0.35, lift: 1.3, standing: 1.95, end: 2.15 } as const;
/**
 * Back up off the floor from where a death left the body (`lying`: PRONE, or its mirror for the other death, `flip`):
 * the head lifts and the back arches, the palms slide in under the shoulders (the one that lay along the side up from
 * the hip, the other back from beside the head), the arms press the chest up, the hips come back onto the knees (hands
 * and knees), then sit back over the heels as the hands leave the floor, the toes tucked under, and the body rises out
 * of the crouch over the feet into the stance (never mirrored: the idle's), settling as it arrives.
 */
function getUpFrom(id: string, lying: Frame, flip: boolean) {
  const { palms, lift, standing, end } = REVIVE;
  const stir: Frame = { Spine: [-0.1, 0, 0], Chest: [-0.12, 0, 0], Neck: [-0.2, 0.35, 0], Head: [-0.15, 0.45, 0.12] };
  const beats: Beat[] = [
    [0, lying, "hold"],
    // Stirring: the head comes round to the front and lifts, the chest coming up off the floor with it.
    [0.35, plus(lying, flip ? mirror(stir) : stir)],
    // The press: the chest rises over the arms, the knees starting to draw up.
    [0.75, {
      ...placed([1.25, 0, 0], [0, 0.26, 0.85]), Hips: [0, 0, 0], Spine: [-0.05, 0, 0], Chest: [-0.05, 0, 0], Neck: [-0.35, 0, 0], Head: [-0.25, 0, 0],
      "Thigh.L": [-0.15, 0, 0.06], "Shin.L": [0.7, 0, 0], "Foot.L": [0.5, 0, 0], "Thigh.R": [-0.1, 0, -0.06], "Shin.R": [0.6, 0, 0], "Foot.R": [0.5, 0, 0],
    }],
    // Hands and knees, the shoulders over the hands.
    [1.05, { ...placed([1.45, 0, 0], [0, 0.42, 0.86]), Hips: [-0.1, 0, 0], Spine: [0.1, 0, 0], Chest: [0.1, 0, 0], Neck: [-0.4, 0, 0], Head: [-0.25, 0, 0] }],
    // Sat back over the heels, the hands coming off the floor.
    [1.45, {
      ...placed([0.45, 0, 0], [0, 0.42, 0.22]), Hips: [0, 0, 0], Spine: [0.2, 0, 0], Chest: [0.2, 0, 0], Neck: [-0.25, 0, 0], Head: [-0.25, 0, 0],
      "UpperArm.L": [-0.5, 0, 0.3], "Forearm.L": [-0.6, 0, 0], "UpperArm.R": [-0.5, 0, -0.3], "Forearm.R": [-0.6, 0, 0], ...fists(0.6),
    }],
    // Rising out of the crouch, the chest over the feet.
    [1.8, { ...placed([0.15, 0, 0], [0, 0.8, 0.04]), Hips: [0.05, 0, 0], Spine: [0.15, 0, 0], Chest: [0.08, 0, 0], Neck: [-0.08, 0, 0], Head: [-0.08, 0, 0],
      "UpperArm.L": [-0.25, 0, 0.35], "Forearm.L": [-0.4, 0, 0], "UpperArm.R": [-0.25, 0, -0.35], "Forearm.R": [-0.45, 0, 0] }],
    // Arrived a touch tall, and settling.
    [2.0, plus({ ...STAND, root: [0, 0, 0] }, { $root: [0, 0.012, 0], Chest: [-0.03, 0, 0] })],
    [end, { ...STAND, root: [0, 0, 0] }, "hold"],
  ];
  const feet = (side: Side, t: number): Plant | null => {
    const ik = smooth((t - 0.75) / 0.3);
    if (ik <= 0) return null;
    if (t >= standing) return { ...HOME[side] };
    return { ...onBall(HOME[side], 1.1 * (1 - smooth((t - 1.55) / (standing - 1.55)))), ik };
  };
  const arms = (pose: Pose, t: number) => {
    const w = smooth((t - 0.2) / (palms - 0.2)) * (1 - smooth((t - (lift - 0.15)) / 0.2)), slide = smooth((t - 0.2) / 0.25);
    for (const side of SIDES) {
      const x = side === "L" ? 0.3 : -0.3, from = (side === "L") !== flip ? 1.1 : 1.55;
      grip(pose, side, { at: [x, 0.035, from + (1.4 - from) * slide], q: palm(side, [0, -1, 0], [x * 4, 0, 1]), pole: [x * 3, 0.4, -1] }, w);
    }
  };
  return act({ id, rig: "PERSON", duration: REVIVE.seconds, ...keyed(REVIVE.seconds, timeline(beats)) }, { feet, arms, armBones: ARMS, floor: true });
}
export const revive = getUpFrom("person/revive", PRONE, false);
/** Up off the floor from the other death. */
export const reviveLeft = getUpFrom("person/revive-left", mirror(PRONE), true);

/** The beam-in's length and when it has settled into the stance, seconds. */
export const RESPAWN = { seconds: 0.9, end: 0.7 } as const;

export const respawn = (() => {
  const ARRIVING: Frame = {
    root: [0, 0, 0], $root: [0, -0.012, 0], Hips: [0, 0, 0], Spine: [-0.03, 0, 0], Chest: [-0.06, 0, 0], Neck: [0.02, 0, 0], Head: [-0.08, 0, 0],
    "Clavicle.L": [0, 0, 0.05], "Clavicle.R": [0, 0, -0.05],
    "UpperArm.L": [-0.08, 0, 0.32], "Forearm.L": [-0.18, 0, 0], "Hand.L": [0, 0.2, -0.05],
    "UpperArm.R": [-0.08, 0, -0.32], "Forearm.R": [-0.18, 0, 0], "Hand.R": [0, -0.2, 0.05],
    ...fists(0.15),
  };
  const beats: Beat[] = [
    [0, ARRIVING],
    // The weight arrives: the knees give, the chest and shoulders drop, the hands close.
    [0.16, plus({ ...STAND, root: [0, 0, 0] }, { $root: [0.01, -0.035, 0], Chest: [0.05, 0, 0], Neck: [-0.03, 0, 0], Head: [0.02, 0, 0], "Clavicle.L": [0, 0, -0.04], "Clavicle.R": [0, 0, 0.04] })],
    // A look round to the right as it settles.
    [0.42, plus({ ...STAND, root: [0, 0, 0] }, { Neck: [0, -0.12, 0], Head: [0, -0.18, 0], Chest: [0, -0.04, 0] })],
    [RESPAWN.end, { ...STAND, root: [0, 0, 0] }, "hold"],
  ];
  return act({ id: "person/respawn", rig: "PERSON", duration: RESPAWN.seconds, ...keyed(RESPAWN.seconds, timeline(beats)) }, { feet: side => ({ ...HOME[side] }) });
})();

/** Seconds each one-shot here holds still before it ends, by clip id: at least MAX_LAG, so every lagging part settles. */
export const DEFEAT_SETTLES: Readonly<Record<string, number>> = {
  "person/death": DEATH.seconds - DEATH.still, "person/death-left": DEATH_LEFT.seconds - DEATH_LEFT.still,
  "person/revive": REVIVE.seconds - REVIVE.end, "person/revive-left": REVIVE.seconds - REVIVE.end, "person/respawn": RESPAWN.seconds - RESPAWN.end,
};
