import { curve, defineClip, deriveClip, loop, mirrored, type Clip, type Frame, type Key1 } from "../clip";
import { add, fromEuler, rotate, sub, type Vec3 } from "../quat";
import { BALL, smooth, type Footing } from "./gait";
import { ANKLE, bakePerson, SIDES, type Side } from "./ik";
import { plus, STAND } from "./locomotion";

const TAU = Math.PI * 2;
/**
 * The turn in place: the yaw rate it is authored at (rad/s), a cycle's seconds, a foot's share planted,
 * and where a turn from a stand starts: the leading foot mid-step over its stand's spot, the other planted square
 * under the hip where the stand has it, so neither steps further than a turning step.
 */
export const TURN = { rate: 3, seconds: 0.5, planted: 0.56, start: 0.78 } as const;
/**
 * The feet under the turn: the ankles' half-width (a touch outside the legs' plumb line, 0.116 m, so a stepping shin
 * clears the planted one), each ankle's home ahead, the soles' toe-out, the share of the body's turn a planted sole
 * pivots by on its ball, the knees' aim outward of the soles (none: over the toes), a step's lift (m) and the heel's
 * rise as a planted foot pivots.
 */
const FEET = { width: 0.14, ahead: { L: 0.02, R: -0.01 }, toeOut: 0.06, pivot: 0.4, knee: 0, lift: 0.035, heel: 0.06 } as const;

/** `p` (x, z) turned `angle` about the up axis (+ toward the left). */
const turnedBy = ([x, z]: readonly [number, number], angle: number): [number, number] =>
  [x * Math.cos(angle) + z * Math.sin(angle), -x * Math.sin(angle) + z * Math.cos(angle)];

/**
 * The left turn's feet: each lands turned `half` into the turn and is carried back round to `half` behind it while the
 * body turns over it, pivoting on its ball; then it steps (lifting FEET.lift) ahead to land again, leaving and meeting
 * the floor at rest in the world (its turn off the body's the body's own, `swept`, at either end). `support` marks the
 * planted span.
 */
function turnFoot(side: Side, u: number): Footing {
  const half = TURN.rate * TURN.seconds * TURN.planted / 2, swept = TURN.rate * TURN.seconds * (1 - TURN.planted), left = side === "L";
  const s = ((u + (left ? 0 : 0.5)) % 1 + 1) % 1;
  const out = left ? FEET.toeOut : -FEET.toeOut, ball: Vec3 = [left ? BALL[0] : -BALL[0], BALL[1], BALL[2]];
  // The ball's home: the flat foot's at the ankle's home.
  const home = add([left ? FEET.width : -FEET.width, ANKLE, FEET.ahead[side]], rotate(fromEuler([0, out, 0]), ball));
  const place = (angle: number, pitch: number, height: number, toe: number, support: number): Footing => {
    const [x, z] = turnedBy([home[0], home[2]], angle), sole = [pitch, out + FEET.pivot * angle, 0] as const;
    const at = sub([x, home[1] + height, z], rotate(fromEuler([...sole]), ball));
    return { at, sole: [...sole], toe, support, knee: FEET.knee };
  };
  if (s < TURN.planted) {
    // Planted: the heel rises a little off the floor as the foot pivots on its ball, and settles as it is carried round.
    const w = s / TURN.planted, pitch = FEET.heel * Math.sin(Math.PI * w);
    return place(half - 2 * half * w, pitch, 0, -pitch, 1);
  }
  const w = (s - TURN.planted) / (1 - TURN.planted);
  // The heel peels first and the toe drops last, so the step reads as lifted, not slid.
  const pitch = 0.3 * Math.sin(Math.PI * Math.min(1, w * 1.4)) - 0.12 * Math.sin(Math.PI * Math.max(0, w * 1.6 - 0.6));
  const toe = -Math.max(0, pitch) * (1 - smooth(w / 0.35));
  return place(-half + (2 * half + swept) * smooth(w) - swept * w, pitch, FEET.lift * Math.sin(Math.PI * w) ** 1.5, toe, 0);
}

/**
 * The turn's stand: STAND's arms and carriage with its weight centred between the feet (STAND rests it on the right
 * leg), so the weight rocks evenly over each planted foot and a left turn is a right one mirrored.
 */
const CENTRED: Frame = {
  ...STAND, Hips: [0.02, 0, 0], Spine: [-0.02, 0, 0], Chest: [-0.045, 0, 0], Neck: [0.03, 0, 0], Head: [-0.005, 0, 0], $root: [0, -0.012, 0],
};

/** The left turn's body: square to the facing, a touch into the turn, the weight rocking over the planted foot. */
function turnBody(u: number): Frame {
  // The weight over the left foot while the right steps (u 0.06–0.5), and back; the body highest over each planted
  // foot mid-step. The standing hip hitches up and the chest leans back over it.
  const shift = Math.sin(TAU * (u - 0.03)), dip = Math.cos(TAU * 2 * (u - 0.3));
  return plus(CENTRED, {
    Hips: [0, 0.02 * shift, -0.03 * shift], Spine: [0, 0.01, 0.015 * shift], Chest: [0, 0.02, 0.01 * shift],
    Neck: [0, 0.015, 0], Head: [0, 0.015, -0.01],
    "UpperArm.L": [0.05 * shift, 0, 0.03], "UpperArm.R": [-0.05 * shift, 0, -0.06], "Forearm.R": [-0.08, 0, 0],
    $root: [0.03 * shift, 0.006 * dip, 0],
  });
}

const KEYS = 64;
const turnLeft = bakePerson({
  id: "person/turn-left", rig: "PERSON", duration: TURN.seconds, loop: true,
  ...loop(24, turnBody),
  curves: Object.fromEntries(SIDES.flatMap(side => [
    [`plant.${side}`, [[0, 1]]], [`support.${side}`, curve(KEYS, u => turnFoot(side, u).support, true)],
  ])) as Record<string, Key1[]>,
  events: [[0, "footstep"], [0.5, "footstep"]],
}, { feet: (side, u) => turnFoot(side, u), count: KEYS });

/** Turning in place, each way, the rate they were authored at and where a turn starts (AnimationSet `locomotion.turn`). */
export const turn = {
  left: turnLeft, right: deriveClip("person/turn-right", () => mirrored(turnLeft.def, "person/turn-right")), rate: TURN.rate, start: TURN.start,
} as const;

const LEAN = 0.06;
export const bank = defineClip({ id: "person/bank", rig: "PERSON", duration: 1, additive: true, bones: { root: [[0, 0, 0, -LEAN]] } });
/** Lateral acceleration (m/s²) the lean's soft limit is scaled to: the sprint (RUN_SPEED, 7 m/s) under the turn keys (π rad/s) leans 0.72 of LEAN. */
export const BANK = { clip: bank, accel: 24 } as const;

export const TURN_CLIPS: readonly Clip[] = [turn.left, turn.right, bank];
