// The person's feet through a stride (locomotion.ts): each foot's path in the actor's frame, from the clip's speed and a
// few landmarks. A contact rolls heel → flat → ball: the heel stays put while the sole comes down onto the floor, the flat
// sole travels back at exactly the clip's speed (the ground IK holds it in the world there: `support`), then the heel
// peels up over the ball, which stays put while the Toe bends back to the floor, until the toe leaves it. The swing back
// to the next touchdown is a spline through the gait's landmarks, leaving at the ground's speed and clawing back into
// the landing (`catch` of the ground's speed: a sprint's foot can't swing back at full speed), so a foot never jerks.
import { RIGS } from "../../../shared/rigs";
import { add, fromEuler, rotate, sub, type Vec3 } from "../quat";
import { ANKLE, type Side, type Step } from "./ik";

const ball = RIGS.PERSON.bones.find(b => b.name === "Toe.L")!.position;
/** The ball of the foot from the ankle, in the left foot's frame (the right's is its mirror). */
export const BALL: Vec3 = [ball[0], ball[1], ball[2]];
/** The heel's contact from the ankle, in the foot's frame. */
const HEEL: Vec3 = [0, -ANKLE, -0.045];

export const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * A cubic Hermite spline through `keys` ([t, ...values], t ascending) at `t`: Catmull-Rom tangents inside, `start`
 * and `end` (values per unit t) at the ends.
 */
export function hermite(keys: readonly (readonly number[])[], t: number, start: readonly number[], end: readonly number[]): number[] {
  const n = keys.length, width = keys[0]!.length - 1;
  let i = 0;
  while (i < n - 2 && t > keys[i + 1]![0]!) i++;
  const k0 = keys[i]!, k1 = keys[i + 1]!, t0 = k0[0]!, t1 = k1[0]!, h = t1 - t0;
  const tangent = (j: number, c: number) => j === 0 ? start[c]! : j === n - 1 ? end[c]!
    : (keys[j + 1]![c + 1]! - keys[j - 1]![c + 1]!) / (keys[j + 1]![0]! - keys[j - 1]![0]!);
  const s = Math.min(1, Math.max(0, (t - t0) / h)), s2 = s * s, s3 = s2 * s;
  return Array.from({ length: width }, (_, c) => (2 * s3 - 3 * s2 + 1) * k0[c + 1]! + (s3 - 2 * s2 + s) * h * tangent(i, c)
    + (-2 * s3 + 3 * s2) * k1[c + 1]! + (s3 - s2) * h * tangent(i + 1, c));
}

export interface Gait {
  /** Metres a second the cycle is authored for, and its length in seconds (a step is half of it). */
  speed: number;
  duration: number;
  /** The ankles' half-width, and each sole's toe-out (radians; the left's toward the left). */
  width: number;
  toeOut: number;
  /** Touchdown: the ankle's distance ahead of the hips, the sole's pitch (− toe up: a heel strike). */
  reach: number;
  strike: number;
  /** Seconds the heel rolls onto the flat sole. */
  heel: number;
  /** Where the flat sole's ankle lifts its heel (behind the hips, so negative). */
  lift: number;
  /** Seconds the heel peels up over the ball, and the sole's pitch as the toe leaves the floor. */
  roll: number;
  push: number;
  /** The swing between toe-off and touchdown: [share of the swing, ankle ahead, ankle height, sole pitch]. */
  swing: readonly (readonly [s: number, z: number, y: number, pitch: number])[];
  /** The share of the ground's speed the foot is clawing back at as it lands. */
  catch: number;
  /** Metres a second the ankle is still coming down as the foot lands (it meets the floor rather than skimming in). */
  drop?: number;
}

/** A foot at a moment: its Step, and whether it bears weight (1 on the flat sole: the ground IK holds it there). */
export interface Footing extends Step { support: number }

/** A gait's foot paths: `foot(side, u)` at share u of the cycle (the left lands at u = 0, the right at 0.5). */
export interface Stride {
  readonly gait: Gait;
  /** The share of the cycle a foot is on the floor. */
  readonly duty: number;
  /** The share of the cycle from touchdown to the heel lifting (the flat sole's end). */
  readonly flat: number;
  foot(side: Side, u: number): Footing;
}

export function stride(gait: Gait): Stride {
  const { speed: v, duration: T } = gait;
  const sole = (side: Side, pitch: number) => fromEuler([pitch, side === "L" ? gait.toeOut : -gait.toeOut, 0]);
  const ballOf = (side: Side): Vec3 => [side === "L" ? BALL[0] : -BALL[0], BALL[1], BALL[2]];
  /** The contact, seconds τ after touchdown: [ankle, pitch, toe]; the ankle relative to the side's home (x 0). */
  const landing = (side: Side) => {
    const heel = rotate(sole(side, gait.strike), HEEL);
    return { ankle: [0, -heel[1], gait.reach] as Vec3, heel: add([0, -heel[1], gait.reach], heel) };
  };
  const flatStart = (side: Side) => {
    const { heel } = landing(side);
    return sub([heel[0], heel[1], heel[2] - v * gait.heel], rotate(sole(side, 0), HEEL));
  };
  const tFlat = gait.heel, tLift = tFlat + (flatStart("L")[2] - gait.lift) / v, tOff = tLift + gait.roll;
  if (!(tLift > tFlat) || tOff >= T) throw new Error("A gait's contact must fit its cycle");
  const contact = (side: Side, tau: number): [Vec3, number, number] => {
    if (tau < tFlat) {
      const pitch = gait.strike * (1 - smooth(tau / tFlat)), { heel } = landing(side);
      return [sub([heel[0], heel[1], heel[2] - v * tau], rotate(sole(side, pitch), HEEL)), pitch, 0];
    }
    const flat = flatStart(side);
    if (tau < tLift) return [[flat[0], flat[1], flat[2] - v * (tau - tFlat)], 0, 0];
    const s = (tau - tLift) / gait.roll, pitch = gait.push * s * s;
    const ballAt = add([flat[0], flat[1], gait.lift], rotate(sole(side, 0), ballOf(side)));
    return [sub([ballAt[0], ballAt[1], ballAt[2] - v * (tau - tLift)], rotate(sole(side, pitch), ballOf(side))), pitch, -pitch];
  };
  // The swing's ends: leaving and landing at the contact's own velocity (per second → per share of the swing).
  const swingTime = T - tOff, dt = 1e-4;
  const swingKeys = (side: Side) => {
    const [a0, p0] = contact(side, tOff), [a1, p1] = contact(side, tOff - dt);
    const [b0, q0] = contact(side, 0), [b1, q1] = contact(side, dt);
    const start = [(a0[2] - a1[2]) / dt * swingTime, (a0[1] - a1[1]) / dt * swingTime, (p0 - p1) / dt * swingTime];
    const end = [(b1[2] - b0[2]) / dt * swingTime * gait.catch, ((b1[1] - b0[1]) / dt - (gait.drop ?? 0)) * swingTime, (q1 - q0) / dt * swingTime];
    return { keys: [[0, a0[2], a0[1], p0], ...gait.swing, [1, b0[2], b0[1], q0]], start, end, toe: -p0, x: [a0[0], b0[0]] as const };
  };
  const swings = { L: swingKeys("L"), R: swingKeys("R") };
  return {
    gait, duty: tOff / T, flat: tLift / T,
    foot(side, u) {
      const tau = (((u + (side === "L" ? 0 : 0.5)) % 1 + 1) % 1) * T, x = side === "L" ? gait.width : -gait.width;
      const yaw = side === "L" ? gait.toeOut : -gait.toeOut;
      if (tau < tOff) {
        const [ankle, pitch, toe] = contact(side, tau);
        return { at: [x + ankle[0], ankle[1], ankle[2]], sole: [pitch, yaw, 0], toe, support: tau >= tFlat && tau < tLift ? 1 : 0 };
      }
      const s = (tau - tOff) / swingTime, { keys, start, end, toe, x: [x0, x1] } = swings[side];
      const [z, y, pitch] = hermite(keys, s, start, end);
      return { at: [x + x0 + (x1 - x0) * smooth(s), y!, z!], sole: [pitch!, yaw, 0], toe: toe * (1 - smooth(s / 0.3)), support: 0 };
    },
  };
}
