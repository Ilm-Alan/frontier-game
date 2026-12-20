// The person taking hits: the flinches (additive, over whatever the body is doing,
// from each side; the game plays the front one mirrored on alternate hits), the stagger (a blow that moves the feet),
// and the knockdown and the get-up (blasted off the feet onto the seat of the suit, and back up).
//
// A flinch is quick and gone (the shield takes the hit): the struck part moves first and furthest, the rest follow it a
// frame or two late and overshoot a little on the way back. The head is thrown least, so the helmet stays readable.
import { defineClip, deriveClip, mirrored, type Frame } from "../clip";
import type { Pose } from "../pose";
import { act, ARMS, HOME, keyed, palm, placed, plus, timeline, type Beat, type Footing, type Plant } from "./acting";
import { smooth } from "./gait";
import { grip, SIDES, type Side } from "./ik";
import { fists, STAND } from "./locomotion";

/** Seconds of a flinch, and when it is at its height. */
const FLINCH = { seconds: 0.5, peak: 0.06, back: 0.36 } as const;
const ZERO: Frame = {
  $root: [0, 0, 0], Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [0, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0], "Clavicle.L": [0, 0, 0], "Clavicle.R": [0, 0, 0],
  "UpperArm.L": [0, 0, 0], "UpperArm.R": [0, 0, 0], "Forearm.L": [0, 0, 0], "Forearm.R": [0, 0, 0],
};
/** A flinch from its impact (`blow`) and the overshoot it rebounds through (`rebound`), as deltas. */
function flinch(id: string, blow: Frame, rebound: Frame) {
  const beats: Beat[] = [[0, ZERO], [FLINCH.peak, blow], [0.17, rebound], [FLINCH.back, ZERO, "hold"]];
  return defineClip({ id, rig: "PERSON", duration: FLINCH.seconds, additive: true, ...keyed(FLINCH.seconds, timeline(beats)) });
}

/**
 * From the front, on the left shoulder: the chest rocked well back and turned away from it, the left shoulder snapped
 * up and back with its arm flung out, the right arm flinching in, the knees giving and the hips knocked back; the neck
 * takes the jolt. From the camera behind, the shoulders' line tips and the body drops and rocks toward it.
 */
export const hitFront = flinch("person/hit-front", {
  $root: [0, -0.045, -0.075], Hips: [-0.08, 0.05, 0.02], Spine: [-0.12, 0.08, 0.04], Chest: [-0.3, 0.24, 0.13], Neck: [0.14, -0.1, -0.04], Head: [-0.06, -0.08, -0.04],
  "Clavicle.L": [0, 0.17, 0.15], "Clavicle.R": [0, 0.05, -0.05], "UpperArm.L": [0.3, 0, 0.35], "Forearm.L": [-0.35, 0, 0], "UpperArm.R": [-0.2, 0, -0.12], "Forearm.R": [-0.4, 0, 0],
}, {
  $root: [0, -0.015, 0.012], Chest: [0.07, -0.05, -0.03], Neck: [-0.04, 0.02, 0.01], "Clavicle.L": [0, -0.04, -0.04], "UpperArm.L": [-0.06, 0, -0.05],
});
/** From behind: the back shoved forward under the pack, the head and the arms thrown back after it, the hips pushed on. */
export const hitBack = flinch("person/hit-back", {
  $root: [0, -0.012, 0.035], Hips: [0.05, -0.02, 0], Spine: [0.07, -0.02, 0], Chest: [0.14, -0.06, -0.03], Neck: [-0.08, 0.02, 0], Head: [-0.06, 0.02, 0.01],
  "Clavicle.L": [0, -0.08, 0.04], "Clavicle.R": [0, 0.06, -0.04], "UpperArm.L": [0.25, 0, 0.08], "UpperArm.R": [0.22, 0, -0.1], "Forearm.L": [-0.15, 0, 0], "Forearm.R": [-0.15, 0, 0],
}, {
  $root: [0, -0.006, -0.006], Chest: [-0.04, 0.02, 0], Neck: [0.02, 0, 0], "UpperArm.L": [-0.05, 0, 0], "UpperArm.R": [-0.05, 0, 0],
});
/** From the left: the chest knocked over to the right and its left shoulder back, the left arm flung out, the body shoved right. */
export const hitLeft = flinch("person/hit-left", {
  $root: [-0.035, -0.012, 0], Hips: [0, 0.03, -0.05], Spine: [0, 0.05, 0.06], Chest: [-0.04, 0.12, 0.13], Neck: [0, -0.04, -0.08], Head: [0, -0.03, -0.05],
  "Clavicle.L": [0, 0.08, 0.1], "Clavicle.R": [0, 0, -0.04], "UpperArm.L": [0.08, 0, 0.25], "Forearm.L": [-0.2, 0, 0], "UpperArm.R": [-0.05, 0, -0.15], "Forearm.R": [-0.15, 0, 0],
}, {
  $root: [0.006, -0.005, 0], Chest: [0, -0.03, -0.03], Neck: [0, 0.01, 0.02], "UpperArm.L": [0, 0, -0.04],
});
export const hitRight = deriveClip("person/hit-right", () => mirrored(hitLeft.def, "person/hit-right"));

/** Seconds of the stagger, and the right foot's step back (lifted, down) and home (lifted, down). */
const STAGGER = { seconds: 1.25, back: [0.06, 0.28], home: [0.6, 0.84], end: 1.05 } as const;
/**
 * A blow that moves the feet: the chest is thrown back and the arms up, the right foot catches the weight a stride back,
 * the body rocks back over it with the arms out for balance, then drives forward off it and steps it home, settling into
 * the stance. The left foot never leaves the floor.
 */
export const stagger = (() => {
  const { back, home, end } = STAGGER;
  const behind: Footing = { at: [HOME.R.at[0] - 0.04, HOME.R.at[1], HOME.R.at[2] - 0.34], sole: [0, HOME.R.sole[1] - 0.25, 0] };
  const step = (from: Footing, to: Footing, [t0, t1]: readonly [number, number], t: number): Plant => {
    const s = smooth((t - t0) / (t1 - t0)), lift = 0.09 * Math.sin(Math.PI * s);
    return {
      at: [from.at[0] + (to.at[0] - from.at[0]) * s, from.at[1] + lift, from.at[2] + (to.at[2] - from.at[2]) * s],
      sole: [0.25 * Math.sin(Math.PI * s), from.sole[1] + (to.sole[1] - from.sole[1]) * s, 0], plant: 0,
    };
  };
  const feet = (side: Side, t: number): Plant => {
    if (side === "L") return { ...HOME.L };
    if (t <= back[0] || t >= home[1]) return { ...HOME.R };
    if (t < back[1]) return step(HOME.R, behind, back, t);
    if (t <= home[0]) return { ...behind };
    return step(behind, HOME.R, home, t);
  };
  const stand: Frame = { ...STAND, root: [0, 0, 0] };
  const beats: Beat[] = [
    [0, stand],
    // The blow.
    [0.07, plus(stand, {
      $root: [0, -0.02, -0.06], Hips: [-0.08, 0.05, 0], Spine: [-0.1, 0.05, 0], Chest: [-0.2, 0.1, 0.04], Neck: [0.1, -0.05, 0], Head: [-0.05, -0.05, 0],
      "UpperArm.L": [-0.5, 0, 0.3], "Forearm.L": [-0.6, 0, 0], "UpperArm.R": [-0.45, 0, -0.35], "Forearm.R": [-0.7, 0, 0],
    })],
    // Caught on the right foot, rocked back over it, the arms out to balance.
    [0.4, plus(stand, {
      $root: [-0.04, -0.07, -0.2], Hips: [-0.05, 0.12, 0.02], Spine: [0.08, 0.04, -0.03], Chest: [0.06, 0.06, -0.04], Neck: [-0.05, -0.05, 0.03], Head: [-0.04, -0.04, 0.02],
      "Clavicle.L": [0, 0, 0.08], "Clavicle.R": [0, 0, -0.06],
      "UpperArm.L": [-0.2, 0, 0.75], "Forearm.L": [-0.5, 0, 0], "UpperArm.R": [-0.1, 0, -0.6], "Forearm.R": [-0.45, 0, 0],
    })],
    // The drive forward off it as it steps home.
    [0.68, plus(stand, {
      $root: [-0.02, -0.05, -0.08], Hips: [0.06, 0.06, 0], Spine: [0.1, 0.02, 0], Chest: [0.12, 0.03, 0], Neck: [-0.1, 0, 0], Head: [-0.08, 0, 0],
      "UpperArm.L": [-0.3, 0, 0.35], "Forearm.L": [-0.45, 0, 0], "UpperArm.R": [0.15, 0, -0.3], "Forearm.R": [-0.4, 0, 0],
    })],
    // Home, a little low, and up into the stance.
    [0.88, plus(stand, { $root: [0, -0.03, 0], Chest: [0.04, 0, 0], Neck: [-0.03, 0, 0] })],
    [end, stand, "hold"],
  ];
  return act({ id: "person/stagger", rig: "PERSON", duration: STAGGER.seconds, ...keyed(STAGGER.seconds, timeline(beats)) }, { feet });
})();

/**
 * Down on the seat, knocked back: sat on the floor half a metre back with the knees up and the boots flat where they
 * stood, leaning back on both hands planted behind the hips, slumped (the pelvis rolled back under the chest, so the
 * raised thighs stay off the belt), the head hanging forward. The get-up rises from here.
 */
const SPRAWL: Frame = {
  ...placed([-0.8, 0, 0], [0, 0.17, -0.55]), Hips: [0, 0, 0], Spine: [0.2, 0, 0], Chest: [0.16, 0, 0], Neck: [0.18, 0, 0], Head: [0.25, 0.1, 0.05],
  "UpperArm.L": [0.6, 0, 0.3], "Forearm.L": [-0.2, 0, 0], "UpperArm.R": [0.6, 0, -0.3], "Forearm.R": [-0.2, 0, 0],
  "Thigh.L": [-1.4, 0, 0.15], "Shin.L": [1.6, 0, 0], "Thigh.R": [-1.3, 0, -0.12], "Shin.R": [1.5, 0, 0],
  ...fists(0.3),
};
/** Where the hands are planted behind the sprawl. */
const BEHIND: Record<Side, readonly [x: number, z: number]> = { L: [0.3, -0.8], R: [-0.3, -0.8] };
const plantHands = (pose: Pose, weight: number) => {
  for (const side of SIDES) {
    const [x, z] = BEHIND[side];
    grip(pose, side, { at: [x, 0.035, z], q: palm(side, [0, -1, 0], [x, 0, -0.6]), pole: [x * 2, 0.3, -1] }, weight);
  }
};

/** Seconds of the knockdown: the seat lands at `seat`, it rocks onto the pack and back, still from `still`. */
const KNOCKDOWN = { seconds: 1.5, seat: 0.36, still: 1.2 } as const;
/**
 * Blasted off the feet: the chest is thrown back with the arms flung forward, the feet go out from under it and it lands
 * on the seat of the suit, rocks back onto its back with the legs coming up, and rocks forward again onto its
 * hands, sprawled, the head hanging.
 */
export const knockdown = (() => {
  const { seat, still } = KNOCKDOWN;
  const beats: Beat[] = [
    [0, { ...STAND, root: [0, 0, 0] }],
    [0.06, plus({ ...STAND, root: [0, 0, 0] }, {
      $root: [0, -0.03, -0.08], Hips: [-0.15, 0, 0], Spine: [-0.15, 0, 0], Chest: [-0.25, 0.05, 0], Neck: [0.15, 0, 0], Head: [0.1, 0, 0],
      "UpperArm.L": [-0.9, 0, 0.2], "Forearm.L": [-0.4, 0, 0], "UpperArm.R": [-0.85, 0, -0.25], "Forearm.R": [-0.5, 0, 0],
    })],
    // Off the feet, going back.
    [0.2, {
      ...placed([-0.45, 0, 0], [0, 0.62, -0.32]), Spine: [0.15, 0, 0], Chest: [0.15, 0, 0], Neck: [0.25, 0, 0], Head: [0.2, 0, 0],
      "UpperArm.L": [-1.2, 0, 0.35], "Forearm.L": [-0.5, 0, 0], "UpperArm.R": [-1.1, 0, -0.4], "Forearm.R": [-0.6, 0, 0],
      "Thigh.L": [-0.9, 0, 0.1], "Shin.L": [0.6, 0, 0], "Foot.L": [0, 0, 0], "Thigh.R": [-0.7, 0, -0.1], "Shin.R": [0.8, 0, 0], "Foot.R": [0, 0, 0],
    }],
    // The seat lands.
    [seat, { ...placed([-0.75, 0, 0], [0, 0.16, -0.52]), Spine: [0.25, 0, 0], Chest: [0.2, 0, 0], Neck: [0.3, 0, 0], Head: [0.25, 0, 0],
      "UpperArm.L": [-0.5, 0, 0.5], "UpperArm.R": [-0.4, 0, -0.5], "Thigh.L": [-1.5, 0, 0.15], "Shin.L": [0.9, 0, 0], "Thigh.R": [-1.4, 0, -0.12], "Shin.R": [1.0, 0, 0] }],
    // Rocked back onto the pack, the legs coming up.
    [0.55, { ...placed([-1.05, 0, 0], [0, 0.2, -0.6]), Spine: [0.3, 0, 0], Chest: [0.25, 0, 0], Neck: [0.35, 0, 0], Head: [0.3, 0, 0],
      "UpperArm.L": [0.2, 0, 0.6], "Forearm.L": [-0.5, 0, 0], "UpperArm.R": [0.25, 0, -0.6], "Forearm.R": [-0.4, 0, 0],
      "Thigh.L": [-1.7, 0, 0.2], "Shin.L": [1.1, 0, 0], "Thigh.R": [-1.6, 0, -0.15], "Shin.R": [1.3, 0, 0] }],
    // And forward again onto the hands.
    [0.85, plus(SPRAWL, { root: [0.06, 0, 0], Neck: [0.08, 0, 0], Head: [0.08, 0, 0] })],
    [still, SPRAWL, "hold"],
  ];
  const feet = (side: Side, t: number): Plant | null => {
    if (t < 0.08) return { ...HOME[side] };
    // Off the floor, then back down flat where they stood once the seat is down.
    const off = 1 - smooth((t - 0.08) / 0.08), down = smooth((t - 0.7) / 0.2);
    const ik = Math.max(off, down);
    return ik > 0.001 ? { ...HOME[side], ik, plant: t > 0.9 ? 1 : 0 } : null;
  };
  const arms = (pose: Pose, t: number) => plantHands(pose, smooth((t - 0.66) / 0.2));
  return act({ id: "person/knockdown", rig: "PERSON", duration: KNOCKDOWN.seconds, ...keyed(KNOCKDOWN.seconds, timeline(beats)) },
    { feet, arms, armBones: ARMS, floor: true });
})();

/** Seconds of the get-up: the hands leave the floor at `push`, the seat at `seat`, the stance from `end`. */
const GET_UP = { seconds: 1.6, push: 0.26, seat: 0.5, end: 1.38 } as const;
/**
 * Up from the sprawl: the hands push the floor away, lifting the pelvis behind the knees before the weight rocks onto
 * the boots (which never move). The seat rises into a crouch over them, and the body rises out of it into the stance,
 * a touch tall, then settles.
 */
export const getUp = (() => {
  const { push, seat, end } = GET_UP;
  const stand: Frame = { ...STAND, root: [0, 0, 0] };
  const beats: Beat[] = [
    [0, SPRAWL, "hold"],
    // Lift behind the knees before travelling over the planted boots. Changing the sprawl's root turn without
    // re-placing its pelvis swings the hip sockets forward around the floor pivot, folding the calves into the thighs.
    [0.3, plus({ ...SPRAWL, ...placed([-0.55, 0, 0], [0, 0.3, -0.5]) }, {
      Spine: [0.1, 0, 0], Chest: [0.1, 0, 0], Neck: [-0.25, 0, 0], Head: [-0.2, -0.1, -0.05],
    })],
    // Off the seat into the crouch over the boots, the arms swinging forward and out past the knees to carry the weight,
    // the chest up off the thighs.
    [seat + 0.22, {
      ...placed([0.5, 0, 0], [0, 0.6, -0.1]), Hips: [0, 0, 0], Spine: [0.15, 0, 0], Chest: [0.12, 0, 0], Neck: [-0.3, 0, 0], Head: [-0.25, 0, 0],
      "UpperArm.L": [-1.4, 0, 0.5], "Forearm.L": [-0.6, 0, 0], "UpperArm.R": [-1.4, 0, -0.5], "Forearm.R": [-0.6, 0, 0],
    }],
    // Rising.
    [1.0, { ...placed([0.2, 0, 0], [0, 0.82, -0.02]), Spine: [0.12, 0, 0], Chest: [0.08, 0, 0], Neck: [-0.1, 0, 0], Head: [-0.08, 0, 0],
      "UpperArm.L": [-0.3, 0, 0.25], "Forearm.L": [-0.45, 0, 0], "UpperArm.R": [-0.3, 0, -0.25], "Forearm.R": [-0.45, 0, 0] }],
    [1.2, plus(stand, { $root: [0, 0.01, 0], Chest: [-0.03, 0, 0] })],
    [end, stand, "hold"],
  ];
  // Release as the arms finish their push, before the rising shoulders carry the palms beyond floor reach.
  const arms = (pose: Pose, t: number) => plantHands(pose, 1 - smooth((t - (push - 0.12)) / 0.14));
  return act({ id: "person/get-up", rig: "PERSON", duration: GET_UP.seconds, ...keyed(GET_UP.seconds, timeline(beats)) },
    { feet: side => ({ ...HOME[side] }), arms, armBones: ARMS, floor: true });
})();

/** Seconds each one-shot here holds still before it ends, by clip id: at least MAX_LAG, so every lagging part settles. */
export const REACTION_SETTLES: Readonly<Record<string, number>> = {
  "person/stagger": STAGGER.seconds - STAGGER.end, "person/knockdown": KNOCKDOWN.seconds - KNOCKDOWN.still,
  "person/get-up": GET_UP.seconds - GET_UP.end,
};
