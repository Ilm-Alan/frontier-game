// Locomotion in any direction off the facing (directions.ts, turns.ts): a foot path that travels at any angle, and a
// body turned and leaned toward it with the helmet held level to the front.
//
// A course is a stride (gait.ts) whose feet travel along `travel` instead of straight ahead. A contact pivots on the
// heel or the ball (whichever the sole's pitch rolls it onto), rides the floor at exactly the clip's speed against the
// travel while the sole holds its pitch (`support`: the ground IK holds it there), and leaves over the ball or the heel.
// Each sole keeps its own yaw (a strafing foot points between the travel and the facing), and every pivot is taken in
// the sole's own frame, so a heel or a ball stays put on the floor while the foot rolls over it whatever way it points.
import { RIGS } from "../../../shared/rigs";
import { bakedClip, loop, type Clip, type ClipDef, type Frame, type Key1, type Key3, type QuatKey } from "../clip";
import { add, conjugate, fromEuler, multiply, rotate, scaleAt, sub, toEuler, type Quat, type Vec3 } from "../quat";
import { yawQuat } from "../../../shared/protocol/entities";
import { hermite, smooth, type Footing } from "./gait";
import { ANKLE, bakePerson, SIDES, type Side } from "./ik";

const toe = RIGS.PERSON.bones.find(b => b.name === "Toe.L")!.position;
/** The ball (the Toe's joint) and the heel's contact from the ankle, in the left foot's frame (the right mirrors x). */
const BALL: Vec3 = [toe[0], toe[1], toe[2]];
const HEEL: Vec3 = [0, -ANKLE, -0.045];
const ballOf = (side: Side): Vec3 => [side === "L" ? BALL[0] : -BALL[0], BALL[1], BALL[2]];

const pitchQuat = (p: number): Quat => [Math.sin(p / 2), 0, 0, Math.cos(p / 2)];
/** A direction on the floor at `angle` off the facing (+ toward the left). */
export const heading = (angle: number): Vec3 => [Math.sin(angle), 0, Math.cos(angle)];
/** A lateral stride sends the swinging foot 10 cm around the support leg; forward/back motion needs no detour. */
export const swingBow = (travel: number): number => 0.1 * Math.abs(Math.sin(travel));

export interface Course {
  /** Metres a second, and the cycle's seconds (a step is half of it). */
  speed: number;
  duration: number;
  /** The direction the body travels (radians off the facing, + toward the left; π backwards). */
  travel: number;
  /** Each foot's home on the floor (the actor's frame), and its sole's yaw (+ toward the left). */
  home: Readonly<Record<Side, readonly [x: number, z: number]>>;
  yaw: Readonly<Record<Side, number>>;
  /** Touchdown: the ankle's distance along the travel from its home, the sole's pitch (+ heel up, onto the ball). */
  reach: number;
  strike: number;
  /** Seconds the sole rolls from `strike` to `hold`, the pitch it bears weight at (0 flat, + up on the ball). */
  heel: number;
  hold: number;
  /** Where the ankle (along the travel from its home, so negative) leaves the weight. */
  lift: number;
  /** Seconds the sole rolls off the floor, and its pitch as it leaves (+ over the ball, − over the heel). */
  roll: number;
  push: number;
  /** The swing from leaving to touchdown: [share of the swing, along the travel, ankle height, sole pitch]. */
  swing: readonly (readonly [s: number, along: number, y: number, pitch: number])[];
  /** The share of the ground's speed the foot claws back at as it lands. */
  catch: number;
  /** Metres a second the ankle is still coming down as the foot lands (gait.ts Gait `drop`). */
  drop?: number;
}

/** A course's foot paths: `foot(side, u)` at share u (the left lands at u = 0, the right at 0.5). */
export interface Path {
  readonly course: Course;
  /** The share of the cycle a foot is on the floor. */
  readonly duty: number;
  foot(side: Side, u: number): Footing;
}

export function course(c: Course): Path {
  const v = c.speed, T = c.duration, d = heading(c.travel), back = (t: number): Vec3 => [-d[0] * v * t, 0, -d[2] * v * t];
  const sole = (side: Side, pitch: number) => multiply(yawQuat(c.yaw[side]), pitchQuat(pitch));
  const home = (side: Side): Vec3 => [c.home[side][0], 0, c.home[side][1]];
  /** The point a sole pivots on: the ball rolling up onto the toes, the heel rolling back onto it. */
  const pivot = (side: Side, from: number, to: number) => (Math.max(from, to) > c.hold + 1e-9 ? ballOf(side) : HEEL);
  const along = (side: Side, at: Vec3) => (at[0] - home(side)[0]) * d[0] + (at[2] - home(side)[2]) * d[2];
  const contacts = Object.fromEntries(SIDES.map(side => {
    const strikeOff = pivot(side, c.strike, c.hold), rollOff = pivot(side, c.push, c.hold);
    const touch = add(home(side), [d[0] * c.reach, 0, d[2] * c.reach]);
    const lean = rotate(sole(side, c.strike), strikeOff);
    const p0: Vec3 = [touch[0] + lean[0], ANKLE + strikeOff[1], touch[2] + lean[2]];
    const flat = sub(add(p0, back(c.heel)), rotate(sole(side, c.hold), strikeOff));
    const tLift = c.heel + (along(side, flat) - c.lift) / v;
    const lifted = add(flat, back(tLift - c.heel)), q0 = add(lifted, rotate(sole(side, c.hold), rollOff));
    return [side, { strikeOff, rollOff, p0, flat, tLift, q0 }];
  })) as Record<Side, { strikeOff: Vec3; rollOff: Vec3; p0: Vec3; flat: Vec3; tLift: number; q0: Vec3 }>;
  const tLift = contacts.L.tLift, tOff = tLift + c.roll;
  if (!(tLift > c.heel) || tOff >= T) throw new Error("A course's contact must fit its cycle");
  /** The contact τ seconds after touchdown: [ankle, sole pitch]. */
  const contact = (side: Side, tau: number): [Vec3, number] => {
    const k = contacts[side];
    if (tau < c.heel) {
      const pitch = c.strike + (c.hold - c.strike) * smooth(tau / c.heel);
      return [sub(add(k.p0, back(tau)), rotate(sole(side, pitch), k.strikeOff)), pitch];
    }
    if (tau < tLift) return [add(k.flat, back(tau - c.heel)), c.hold];
    const s = (tau - tLift) / c.roll, pitch = c.hold + (c.push - c.hold) * s * s;
    return [sub(add(k.q0, back(tau - tLift)), rotate(sole(side, pitch), k.rollOff)), pitch];
  };
  // The swing's ends leave and land at the contact's own velocity (per second → per share of the swing).
  const swingTime = T - tOff, dt = 1e-4;
  const swingOf = (side: Side) => {
    const [a0, p0] = contact(side, tOff), [a1, p1] = contact(side, tOff - dt);
    const [b0, q0] = contact(side, 0), [b1, q1] = contact(side, dt);
    const start = [(along(side, a0) - along(side, a1)) / dt * swingTime, (a0[1] - a1[1]) / dt * swingTime, (p0 - p1) / dt * swingTime];
    const end = [(along(side, b1) - along(side, b0)) / dt * swingTime * c.catch, ((b1[1] - b0[1]) / dt - (c.drop ?? 0)) * swingTime, (q1 - q0) / dt * swingTime];
    const across = (at: Vec3) => sub(sub(at, home(side)), [d[0] * along(side, at), 0, d[2] * along(side, at)]);
    const keys: (readonly number[])[] = [[0, along(side, a0), a0[1], p0], ...c.swing, [1, along(side, b0), b0[1], q0]];
    return { keys, start, end, toe: p0 > 0 ? -p0 : 0, across: [across(a0), across(b0)] as const };
  };
  const swings = { L: swingOf("L"), R: swingOf("R") };
  const euler = (side: Side, pitch: number): Vec3 => toEuler(sole(side, pitch));
  return {
    course: c, duty: tOff / T,
    foot(side, u) {
      const tau = (((u + (side === "L" ? 0 : 0.5)) % 1 + 1) % 1) * T;
      if (tau < tOff) {
        const [at, pitch] = contact(side, tau);
        return { at, sole: euler(side, pitch), toe: pitch > 0 ? -pitch : 0, support: tau >= c.heel && tau < tLift ? 1 : 0 };
      }
      const s = (tau - tOff) / swingTime, { keys, start, end, toe: bend, across: [x0, x1] } = swings[side];
      const [a, y, pitch] = hermite(keys, s, start, end), w = smooth(s), h = home(side);
      const out = swingBow(c.travel) * Math.sin(Math.PI * s) / (Math.hypot(h[0], h[2]) || 1);
      const at: Vec3 = [h[0] * (1 + out) + d[0] * a! + x0[0] + (x1[0] - x0[0]) * w, y!, h[2] * (1 + out) + d[2] * a! + x0[2] + (x1[2] - x0[2]) * w];
      return { at, sole: euler(side, pitch!), toe: bend * (1 - smooth(s / 0.3)), support: 0 };
    },
  };
}

/** Feet homes ±`width` across a line turned `turn` from the facing's (+ toward the left), as Course `home`. */
export const homes = (width: number, turn: number): Course["home"] => {
  const x = width * Math.cos(turn), z = -width * Math.sin(turn);
  return { L: [x, z], R: [-x, -z] };
};
/** Sole yaws: each toed out by `out`, both turned `turn` toward the travel, as Course `yaw`. */
export const soles = (out: number, turn: number): Course["yaw"] => ({ L: turn + out, R: turn - out });

// ---- the body ------------------------------------------------------------------------------------------------------

const CHAIN = ["Hips", "Spine", "Chest", "Neck", "Head"] as const;

export interface Turn {
  /** Radians the lean (the body's tilt off upright) swings round from the facing: the travel, or its back. */
  lean: number;
  /** How much of the tilt stays once turned (a sideways lean reads deeper than a forward one). */
  tilt: number;
  /** The hips' and the chest's turn toward the travel (radians, + left); the spine shares them, the neck turns the chest's back out. */
  hips: number;
  chest: number;
  /** Metres the pelvis rides lower (a foot reaching across the body needs the leg's length). */
  sink?: number;
}

/**
 * `frame` turned for travel off the facing: the spine's bones (Hips → Head) each keep their own twist about the up
 * axis plus their share of the turn, and their tilt is swung round by `lean`. The neck takes out part of the twist
 * under it and the helmet comes out level, keeping a quarter of the frame's look. The arms and legs ride their
 * parents. `$root` swings round with the lean.
 */
export function turned(frame: Frame, turn: Turn): Frame {
  const share: Record<(typeof CHAIN)[number], number> = {
    Hips: turn.hips, Spine: turn.hips + 0.45 * (turn.chest - turn.hips), Chest: turn.chest, Neck: 0.45 * turn.chest, Head: 0,
  };
  const out: Record<string, Vec3> = {};
  // Down the chain: each bone's world turn split into its twist about the up axis and the tilt left over.
  let world: Quat = [0, 0, 0, 1], above: Quat = [0, 0, 0, 1];
  for (const name of CHAIN) {
    world = multiply(world, fromEuler(frame[name] ?? [0, 0, 0]));
    const twist = 2 * Math.atan2(world[1], world[3]), tilt: Quat = [0, 0, 0, 1];
    if (name !== "Head") scaleAt(tilt, 0, multiply(world, yawQuat(-twist)), 0, turn.tilt);
    const kept = name === "Head" ? 0.25 : name === "Neck" ? 0.6 : 1;
    const next = multiply(multiply(multiply(yawQuat(turn.lean), tilt), yawQuat(-turn.lean)), yawQuat(kept * twist + share[name]));
    out[name] = toEuler(multiply(conjugate(above), next));
    above = next;
  }
  const root = frame.$root;
  const c = Math.cos(turn.lean), s = Math.sin(turn.lean);
  return { ...frame, ...out, ...(root ? { $root: [root[0] * c + root[2] * s, root[1] + (turn.sink ?? 0), -root[0] * s + root[2] * c] as Vec3 } : {}) };
}

// ---- clips ---------------------------------------------------------------------------------------------------------

/** Keys a cycle's legs and contacts: dense enough that a foot's landing or lift-off bends only its neighbouring spans. */
const CYCLE_KEYS = 128;
/** A looping cycle on `path` with `body` over it: the feet baked by the ground IK, a footstep at each landing. */
export function cycle(id: string, path: Path, body: (u: number) => Frame): Clip {
  const baked = bakedClip(id);
  if (baked) return baked;
  const { duration, speed } = path.course;
  const curves = Object.fromEntries(SIDES.flatMap(side => [
    [`plant.${side}`, [[0, 1]]],
    [`support.${side}`, Array.from({ length: CYCLE_KEYS }, (_, i) => [i / CYCLE_KEYS, path.foot(side, i / CYCLE_KEYS).support])],
  ])) as Record<string, Key1[]>;
  return bakePerson({
    id, rig: "PERSON", duration, loop: true, speed,
    ...loop(32, body), curves, events: [[0, "footstep"], [0.5, "footstep"]],
  }, { feet: (side, u) => path.foot(side, u), count: CYCLE_KEYS });
}

/** A looping clip with every key moved half a cycle on (a mirrored cycle's feet back in the left-first phase). */
export function halfShifted(def: ClipDef): ClipDef {
  const shift = <K extends readonly number[]>(keys: readonly K[]) =>
    keys.map(key => [((key[0]! + 0.5) % 1), ...key.slice(1)] as unknown as K).sort((a, b) => a[0]! - b[0]!);
  const table = <K extends readonly number[]>(t: Readonly<Record<string, readonly K[]>> | undefined) =>
    t && Object.fromEntries(Object.entries(t).map(([name, keys]) => [name, shift(keys)]));
  return {
    ...def,
    bones: table<Key3>(def.bones), quats: table<QuatKey>(def.quats),
    moves: table<Key3>(def.moves as Record<string, readonly Key3[]>) as ClipDef["moves"],
    curves: table<Key1>(def.curves as Record<string, readonly Key1[]>) as ClipDef["curves"],
  };
}
