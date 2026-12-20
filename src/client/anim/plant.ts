import { CURVES } from "./clip";
import type { RigIk } from "./ik";
import type { Pose } from "./pose";
import type { Quat, Vec3 } from "./quat";

/**
 * `off` and `turn`: where a lifting foot was held off its goal, or a landing one drawn off its spot (world metres,
 * radians), `release` easing them out (1 done); `drawn`: where the foot was drawn last frame (world); `seconds` and
 * `lift`: the length and toe clearance (metres) of the step it is taking (`settle` its progress), `to` and `toHeading`
 * where it sets the foot down (world); `armed`: the clip has set it down since its last turning step.
 */
interface Foot {
  at: Vec3; from: Vec3; to: Vec3; drawn: Vec3; planted: boolean; settle: number; heading: number; off: Vec3; turn: number;
  release: number; seconds: number; lift: number; toHeading: number; armed: boolean;
}
const SIDES = ["L", "R"] as const;
/**
 * What the actor's feet are doing: standing (both bear weight), turning in place (both bear weight but for the one the
 * turn's `support` curves step round; none steps on its own), moving (the gait's `support` curves bear weight),
 * settling (a stop's crossfade: none is held), or airborne (a whole jump: its takeoff curves release the last contact).
 */
type Footwork = "STANDING" | "TURNING" | "MOVING" | "SETTLING" | "AIRBORNE";
/**
 * A step's length (seconds) and its toe clearance (metres): standing, turning in place and walking. Standing, a step is
 * a shuffle: its clearance scales with how far the foot goes, the full `lift` from `reach` metres, never under `least`
 * of it. Turning, a step lasts the turn's swing (turns.ts TURN) at the clip's pace, though never slower than `pace` of
 * it (the turn easing off). Standing or turning, the foot is over its spot `over` of the way through a step, and comes
 * straight down onto it.
 */
const STEP = {
  still: { seconds: 0.26, lift: 0.04, reach: 0.2, least: 0.4 }, turn: { seconds: 0.22, lift: 0.035, pace: 0.5 },
  moving: { seconds: 0.22, lift: 0.075 }, over: 0.8,
} as const;
/** How far (metres) or turned (radians) a planted foot may be from its goal before it steps. */
const REPLANT = { moving: 0.15, still: 0.1, turn: 0.5, teleport: 1.4, drop: 0.5 } as const;
/** Seconds a lifting foot takes to ease from where it was held onto the clip's swing, and a landing one onto its spot. */
const RELEASE = 0.15;
/** Follow a new airborne path before the old release crosses its new lane or misses its swing-height phase. */
const SWING_RETARGET = 0.04;

/** Retarget a moving swing as one path; standing landings keep their softer release. */
function releaseOffset(out: Vec3, foot: Foot, moving: boolean): number {
  const r = foot.release, held = 1 - r * r * (3 - 2 * r);
  const lane = Math.min(1, r * RELEASE / SWING_RETARGET);
  const retarget = moving ? 1 - lane * lane * (3 - 2 * lane) : held;
  for (let k = 0; k < 3; k++) out[k] = foot.off[k]! * retarget;
  return retarget;
}

/** The pose's curve slots the planting reads, by side. */
const PLANT_SLOT = { L: CURVES.indexOf("plant.L"), R: CURVES.indexOf("plant.R") } as const;
const SUPPORT_SLOT = { L: CURVES.indexOf("support.L"), R: CURVES.indexOf("support.R") } as const;

export class FootPlant {
  private readonly feet: Record<"L" | "R", Foot>;
  private readonly goals: Record<"L" | "R", Vec3> = { L: [0, 0, 0], R: [0, 0, 0] };
  private readonly yaw = { L: 0, R: 0 };
  private readonly weights = { L: 0, R: 0 };
  private readonly released: Vec3 = [0, 0, 0];
  private readonly authored: Vec3 = [0, 0, 0];
  private readonly authoredTurn: Quat = [0, 0, 0, 1];
  /** The actor root's world position and heading last frame. */
  private readonly last: Vec3 = [0, 0, 0];
  private lastHeading: number;
  constructor(private readonly ik: RigIk, heading: number) {
    const foot = (): Foot => ({
      at: [0, 0, 0], from: [0, 0, 0], to: [0, 0, 0], drawn: [0, 0, 0], planted: false, settle: 0, heading, off: [0, 0, 0], turn: 0,
      release: 1, seconds: STEP.still.seconds, lift: 0, toHeading: heading, armed: true,
    });
    this.feet = { L: foot(), R: foot() };
    this.lastHeading = heading;
  }

  /**
 * Plants `pose`'s feet for `dt` seconds with the actor root at `at` facing `heading` (world yaw), its feet doing
 * `footwork`; `touchdown` is the frame a standing landing ends a flight. `pivot`: standing, the heading's turn since
 * last frame carries the planted feet round the root with it, so they neither twist the legs nor step. `pace`:
 * turning in place, the turn's clip's rate as authored, which a step keeps (no slower than STEP.turn.pace).
   */
  apply(pose: Pose, dt: number, at: Readonly<Vec3>, heading: number, footwork: Footwork, touchdown: boolean, pivot = false, pace = 1): void {
    const c = Math.cos(heading), s = Math.sin(heading), ankle = this.ik.ankleHeight;
    const turning = footwork === "TURNING", still = footwork === "STANDING" || turning;
    const turned = pivot && still ? wrap(heading - this.lastHeading) : 0;
    if (turned !== 0) for (const side of SIDES) {
      const foot = this.feet[side];
      if (!foot.planted) continue;
      carry(foot.at, at, turned);
      if (foot.settle > 0) carry(foot.from, at, turned);
      foot.heading += turned;
    }
    for (const side of SIDES) {
      const foot = this.feet[side], other = this.feet[side === "L" ? "R" : "L"];
      const o = (side === "L" ? 1 : 2) * 3, weight = pose.curve[PLANT_SLOT[side]]!;
      // A partly airborne directional blend is not a flat sole. Locking it at 50% keeps an obsolete lane planted
      // while the new gait has already swung round it. Whole-jump takeoffs retain their explicit weight fade.
      const bears = pose.curve[SUPPORT_SLOT[side]]!, lifts = bears < 0.5;
      const support = footwork !== "SETTLING" && weight > 0.5 && (still || bears > (footwork === "MOVING" ? 0.99 : 0.5));
      if (!lifts) foot.armed = true;
      const airborne = (footwork === "MOVING" || footwork === "AIRBORNE") && !support;
      const clearance = this.ik.footFrame(pose, side, this.authored, this.authoredTurn), floorOffset = clearance - this.authored[1];
      const targetHeading = heading + 2 * Math.atan2(this.authoredTurn[1], this.authoredTurn[3]);
      const dx = airborne ? this.authored[0] : pose.move[o]!;
      const dy = airborne ? this.authored[1] : pose.move[o + 1]!;
      const dz = airborne ? this.authored[2] : pose.move[o + 2]!;
      const tx = at[0] + dx * c + dz * s, tz = at[2] - dx * s + dz * c;
      const distance = Math.hypot(foot.at[0] - tx, foot.at[2] - tz);
      let swingWeight = 1;
      const plant = (y: number) => { foot.at[0] = tx; foot.at[1] = y; foot.at[2] = tz; };
      if (touchdown) {
        // Contact ends flight: the foot is planted on its goal on the floor and comes down onto it from where the
        // flight drew it off the body (not a walking replant with another upward recovery arc).
        plant(at[1] + ankle);
        for (let k = 0; k < 3; k++) foot.off[k] = foot.drawn[k]! - this.last[k]! + at[k]! - foot.at[k]!;
        foot.planted = true;
        foot.settle = 0;
        foot.release = Math.hypot(...foot.off) > REPLANT.teleport ? 1 : 0;
        foot.heading = targetHeading;
      } else if (!support) {
        if (foot.planted) {
          foot.off[0] = foot.drawn[0] - tx; foot.off[1] = foot.drawn[1] - at[1] - dy; foot.off[2] = foot.drawn[2] - tz;
          foot.turn = wrap(foot.heading - targetHeading);
          foot.release = 0;
        }
        foot.planted = false;
        foot.settle = 0;
        plant(at[1] + dy);
        foot.release = Math.min(1, foot.release + dt / RELEASE);
        const held = releaseOffset(this.released, foot, footwork === "MOVING");
        // A gait swing must find its new lane quickly. A whole jump already has its own 50 ms plant-weight fade;
        // keep its softer support release instead of multiplying that takeoff by another fast swing fade.
        if (airborne && footwork === "MOVING") swingWeight = held;
        for (let k = 0; k < 3; k++) foot.at[k] = foot.at[k]! + this.released[k]!;
        foot.heading = targetHeading + foot.turn * held;
      } else if (distance > REPLANT.teleport || Math.abs(foot.at[1] - at[1] - ankle) > REPLANT.drop) {
        // A discontinuous placement is not a step; old world support must not stretch a teleported leg.
        plant(at[1] + ankle);
        foot.planted = true;
        foot.settle = 0;
        foot.release = 1;
        foot.heading = targetHeading;
      } else if (!foot.planted) {
        if (still && foot.at[1] > at[1] + ankle + 0.025) {
          // Still in the air: it comes straight down onto its spot, lifting no further.
          foot.from.splice(0, 3, ...foot.at);
          foot.settle = 0.001;
          foot.seconds = STEP.still.seconds;
          foot.lift = 0;
          foot.turn = 0;
        } else {
          // Down before its release eased out: it lands where it is drawn.
          releaseOffset(this.released, foot, footwork === "MOVING");
          plant(at[1] + ankle);
          foot.at[0] += this.released[0]; foot.at[2] += this.released[2];
        }
        foot.release = 1;
        foot.planted = true;
        foot.heading = targetHeading;
      } else if (turning && lifts && foot.armed && foot.settle === 0 && other.settle === 0 && other.planted) {
        // The turn's clip lifts the foot: it steps (once a swing) from where it stood along the clip's swing to where
        // that sets it down, in one low arc whatever the clip's weight, while the other stands.
        foot.from.splice(0, 3, ...foot.drawn);
        foot.turn = wrap(foot.heading - targetHeading);
        foot.settle = 0.001;
        foot.armed = false;
        foot.seconds = STEP.turn.seconds;
        foot.lift = STEP.turn.lift;
      } else if (!turning && foot.settle === 0 && other.settle === 0 && (other.planted || !still)
        && (distance > (still ? REPLANT.still : REPLANT.moving) || Math.abs(wrap(targetHeading - foot.heading)) > REPLANT.turn)) {
        foot.from.splice(0, 3, ...foot.drawn);
        foot.turn = wrap(foot.heading - targetHeading);
        foot.settle = 0.001;
        foot.release = 1;
        foot.seconds = still ? STEP.still.seconds : STEP.moving.seconds;
        foot.lift = still ? STEP.still.lift * Math.max(STEP.still.least, Math.min(1, distance / STEP.still.reach)) : STEP.moving.lift;
      }
      if (foot.settle > 0) {
        foot.settle = Math.min(1, foot.settle + dt * (turning ? Math.max(STEP.turn.pace, pace) : 1) / foot.seconds);
        const u = foot.settle, eased = u * u * (3 - 2 * u), moving = footwork === "MOVING";
        let lane = eased;
        if (moving) {
          // This is an airborne replant too: do not spend 220 ms finishing a path in the obsolete lane.
          const r = Math.min(1, u * foot.seconds / SWING_RETARGET);
          lane = r * r * (3 - 2 * r);
          foot.to[0] = at[0] + this.authored[0] * c + this.authored[2] * s;
          foot.to[2] = at[2] - this.authored[0] * s + this.authored[2] * c;
        } else {
          // Standing, the foot is over its spot by STEP.over of the step and comes straight down onto it: where its
          // goal was then, though the body turns on over it, so it lands still.
          const r = Math.min(1, u / STEP.over);
          lane = r * r * (3 - 2 * r);
          if (u <= STEP.over) { foot.to[0] = tx; foot.to[2] = tz; foot.toHeading = targetHeading; }
        }
        foot.at[0] = foot.from[0] + (foot.to[0] - foot.from[0]) * lane;
        foot.at[1] = foot.from[1] + (at[1] + ankle - foot.from[1]) * eased + Math.sin(u * Math.PI) * foot.lift;
        foot.at[2] = foot.from[2] + (foot.to[2] - foot.from[2]) * lane;
        if (moving) foot.heading = targetHeading + foot.turn * (1 - lane);
        else foot.heading = foot.toHeading + foot.turn * (1 - lane);
        if (u === 1) { foot.settle = 0; foot.heading = moving ? targetHeading : foot.toHeading; }
      }
      // A landing foot still coming down: drawn off its spot by what is left of `off`.
      let held = 0;
      if (foot.planted && foot.release < 1) {
        foot.release = Math.min(1, foot.release + dt / RELEASE);
        const r = foot.release;
        held = 1 - r * r * (3 - 2 * r);
      }
      for (let k = 0; k < 3; k++) foot.drawn[k] = foot.at[k]! + foot.off[k]! * held;
      const ex = foot.drawn[0] - at[0], ez = foot.drawn[2] - at[2], goal = this.goals[side];
      goal[0] = ex * c - ez * s;
      goal[1] = foot.drawn[1] - at[1];
      goal[2] = ex * s + ez * c;
      this.yaw[side] = foot.heading - targetHeading;
      // Once released, an airborne leg is the authored FK leg, not another IK reconstruction of independently
      // blended ankle and knee channels. Its old support offset follows the new lane only through lift-off.
      this.weights[side] = weight * swingWeight;
      // Joint-space blends can put a rolled toe below the floor even though both source paths clear it, and a turn's
      // pitched sole (a heel peeling, a ball pivoting) under an ankle the plant holds. Ground IK only raises that FK
      // endpoint: it does not alter its lane or query the opposite leg.
      if (weight > 0.001 && (footwork === "MOVING" || footwork === "SETTLING" || turning || foot.settle > 0 && still)) {
        const minimum = -floorOffset + (support && foot.settle === 0 ? 0 : 0.005);
        if (goal[1] < minimum) { goal[1] = minimum; this.weights[side] = 1; }
      }
    }
    this.ik.plantFeet(pose, this.goals, this.yaw, this.weights);
    for (const side of SIDES) {
      this.ik.footFrame(pose, side, this.authored);
      const foot = this.feet[side], x = this.authored[0], z = this.authored[2];
      // The support curves say which feet bear weight as drawn: under way, a foot still easing onto its lane does not;
      // standing or turning in place, a foot bears weight unless it is stepping.
      if (footwork === "MOVING" && (!foot.planted || foot.settle > 0 || foot.release < 1))
        pose.curve[SUPPORT_SLOT[side]] = 0;
      else if (still) pose.curve[SUPPORT_SLOT[side]] = foot.planted && foot.settle === 0 ? 1 : 0;
      foot.drawn[0] = at[0] + x * c + z * s;
      foot.drawn[1] = at[1] + this.authored[1];
      foot.drawn[2] = at[2] - x * s + z * c;
    }
    for (let k = 0; k < 3; k++) this.last[k] = at[k]!;
    this.lastHeading = heading;
  }
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
/** Turns world point `p` `angle` about the up axis through `about` (+ toward the left, as a heading grows). */
function carry(p: Vec3, about: Readonly<Vec3>, angle: number): void {
  const c = Math.cos(angle), s = Math.sin(angle), x = p[0] - about[0], z = p[2] - about[2];
  p[0] = about[0] + x * c + z * s;
  p[2] = about[2] - x * s + z * c;
}

/** The pose's own ankle goals and plant weights, unanchored, by the rig's IK (the crew, whose clips are keyed to their pace). */
export function plantPose(pose: Pose, ik: RigIk): void {
  const goal = (o: number): Vec3 => [pose.move[o]!, pose.move[o + 1]!, pose.move[o + 2]!];
  ik.plantFeet(pose, { L: goal(3), R: goal(6) }, { L: 0, R: 0 }, { L: pose.curve[PLANT_SLOT.L]!, R: pose.curve[PLANT_SLOT.R]! });
}
