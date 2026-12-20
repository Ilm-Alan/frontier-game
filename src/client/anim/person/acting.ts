// Authoring the person's actions (abilities.ts, reactions.ts, defeat.ts): key poses on a timeline, played through with
// overlap, and baked onto the floor.
//
// A clip is written as a few key poses at their seconds (`Beat`). Between keys every channel eases on a cubic through
// its neighbours, stopping dead only where a key says `hold`, so nothing moves at constant speed and a pose can be
// passed through as well as hit. The body leads and the limbs follow (`LAG`): each bone samples the timeline a few
// frames behind the hips (the chest after the spine, the head after the neck, the fists after the elbows), which is the
// overlap the style rules ask for, and why the last key comes that long before the clip ends.
//
// Legs and arms then go through the person's IK (`act`): a foot with a goal is planted there with its sole flat (or
// rolled onto the ball, a knee down), and its plant curves tell the game's ground IK when it bears weight; a foot
// without one keeps the keyed leg (a body in the air, lying down). The clip's last pose is the idle's first, feet and
// all, so a one-shot hands back to the idle without a step.
import { bakedClip, compileClip, defineClip, MOVES, other, sampleChannel, seq, type Clip, type ClipDef, type Frame, type Key1, type Key3, type QuatKey } from "../clip";
import { Mixer, Pose } from "../pose";
import { add, aligning, conjugate, fromEuler, multiply, nlerpAt, rotate, sub, toEuler, unit, type Euler, type Quat, type Vec3 } from "../quat";
import { PERSON_COLLIDERS } from "../../../shared/person";
import { RIGS } from "../../../shared/rigs";
import { frameOf, PERSON_IK, SIDES, type Side } from "./ik";
import { idle } from "./locomotion";
export const TAU = Math.PI * 2;

// ---- the timeline --------------------------------------------------------------------------------------------------

/** A key pose at `t` seconds; `hold` stops every channel dead on it (a held beat), else it is passed through. */
export type Beat = readonly [t: number, pose: Frame, hold?: "hold"];

/**
 * Seconds each bone trails the hips by: the spine, then the chest, then the neck and head; the clavicles, the upper
 * arms, the forearms, the fists, the fingers; down the leg to the toe (a body in the air trails its feet).
 */
const LAGS: Readonly<Record<string, number>> = {
  Spine: 0.015, Chest: 0.03, Neck: 0.05, Head: 0.065, Clavicle: 0.04, UpperArm: 0.055, Forearm: 0.08, Hand: 0.1,
  Fingers: 0.11, Thumb: 0.11, Thigh: 0.01, Shin: 0.035, Foot: 0.055, Toe: 0.065,
};
const LAG = (name: string) => LAGS[name.replace(/\.(L|R)$/, "")] ?? 0;
/** The longest a bone trails: a one-shot's last key comes at least this long before its end. */
export const MAX_LAG = Math.max(...Object.values(LAGS));

/** A whole pose at `t` seconds of `beats`, each bone sampled `lag(name) × overlap` seconds late. */
export function timeline(beats: readonly Beat[], { overlap = 1, loop = 0 }: { overlap?: number; loop?: number } = {}): (t: number) => Frame {
  const names = [...new Set(beats.flatMap(([, pose]) => Object.keys(pose)))];
  const times = beats.map(([t]) => t);
  // Each channel's value at every beat (a beat that omits it holds the one before; the first takes the next that names it).
  const tracks: Record<string, Frame[string][]> = Object.fromEntries(names.map(name => {
    let last = beats.find(([, pose]) => pose[name])![1][name]!;
    return [name, beats.map(([, pose]) => (last = pose[name] ?? last))] as const;
  }));
  const holds = beats.map(([, , hold]) => hold === "hold");
  const n = beats.length;
  return t => Object.fromEntries(names.map(name => {
    const values = tracks[name]!;
    let s = t - LAG(name) * overlap;
    if (loop) s = ((s % loop) + loop) % loop;
    s = Math.min(times[n - 1]!, Math.max(times[0]!, s));
    let i = 0;
    while (i < n - 2 && s > times[i + 1]!) i++;
    const t0 = times[i]!, t1 = times[i + 1] ?? t0, h = t1 - t0;
    if (h <= 0) return [name, [...values[i]!] as Vec3];
    // Catmull-Rom tangents (value per second) inside, zero at the ends and on a held beat.
    const tangent = (j: number, c: number) => holds[j] || j === 0 || j === n - 1 ? 0
      : (values[j + 1]![c]! - values[j - 1]![c]!) / (times[j + 1]! - times[j - 1]!);
    const x = (s - t0) / h, x2 = x * x, x3 = x2 * x;
    return [name, [0, 1, 2].map(c => (2 * x3 - 3 * x2 + 1) * values[i]![c]! + (x3 - 2 * x2 + x) * h * tangent(i, c)
      + (-2 * x3 + 3 * x2) * values[i + 1]![c]! + (x3 - x2) * h * tangent(i + 1, c)) as Vec3];
  }));
}

/** Keys for `seconds` of `pose` at `rate` a second (a one-shot from 0 to its end, or a loop's keys round it). */
export function keyed(seconds: number, pose: (t: number) => Frame, { rate = 30, loop = false } = {}): Pick<ClipDef, "bones" | "moves"> {
  const n = Math.max(2, Math.round(seconds * rate));
  return seq(Array.from({ length: loop ? n : n + 1 }, (_, i) => [i / n, pose((i / n) * seconds)] as const));
}

// ---- poses ---------------------------------------------------------------------------------------------------------

/** `frame` with each named bone turned further by `delta` (Eulers added). */
export function plus(frame: Frame, delta: Frame): Frame {
  return { ...frame, ...Object.fromEntries(Object.entries(delta).map(([name, d]) => {
    const p = frame[name] ?? [0, 0, 0];
    return [name, [p[0] + d[0], p[1] + d[1], p[2] + d[2]] as Vec3];
  })) };
}

/** `frame` mirrored across x = 0 (clip.ts `mirrored` for one pose): sides swap, turns negate y and z, moves negate x. */
export function mirror(frame: Frame): Frame {
  return Object.fromEntries(Object.entries(frame).map(([name, [x, y, z]]) =>
    [other(name), name.startsWith("$") ? [-x, y, z] : [x, -y, -z]]));
}

/**
 * The model turned by `turn` (Euler about the actor's axes, about the floor between the feet) and moved so the Hips
 * stand at `hips` (the actor's frame): a body off its feet, placed by where its pelvis is.
 */
export function placed(turn: Euler, hips: Readonly<Vec3>): Frame {
  return { root: turn, $root: sub(hips, rotate(fromEuler(turn), [0, 1, 0])) };
}

/**
 * A bone turned so its length (its rest −y) runs along `along` and its front (rest +z, the way a hinge below it folds)
 * faces `front` as near as it can, in its parent's axes: a limb laid where it lies.
 */
export function aim(along: Readonly<Vec3>, front: Readonly<Vec3>): Euler {
  const a = unit(along), d = front[0] * a[0] + front[1] * a[1] + front[2] * a[2];
  return toEuler(aligning([0, -1, 0], [0, 0, 1], a, unit(sub(front, [a[0] * d, a[1] * d, a[2] * d]))));
}

/**
 * What a body down lies on: the colliders' capsules (PERSON_COLLIDERS, the suit's own volume), and the pieces that stand
 * proud of them: each boot's heel, sole corners, toe cap and ball, the fingers and the knee plates.
 */
const PROUD: readonly (readonly [bone: string, point: Readonly<Vec3>])[] = [
  ...SIDES.flatMap((side): (readonly [string, Readonly<Vec3>])[] => [
    [`Foot.${side}`, [0, -0.085, -0.06]], [`Foot.${side}`, [0, -0.09, 0.08]], [`Toe.${side}`, [0, -0.03, 0.08]], [`Toe.${side}`, [0, 0.02, 0.09]],
    [`Foot.${side}`, [0, 0.03, 0.06]], [`Shin.${side}`, [0, -0.06, 0.11]], [`Shin.${side}`, [0, -0.03, 0.1]], [`Shin.${side}`, [0, 0.03, 0.12]],
    ...[-1, 1].flatMap((x): [string, Vec3][] => [
      [`Foot.${side}`, [0.065 * x, -0.09, -0.07]], [`Foot.${side}`, [0.065 * x, -0.09, 0.09]], [`Toe.${side}`, [0.055 * x, -0.03, 0.08]],
      // The sole's toe corners of every boot built on armour.ts `boot` (the starter sets', the tiers').
      [`Toe.${side}`, [(side === "L" ? 0.009 : -0.009) + 0.047 * x, -0.032, 0.096]],
      [`Fingers.${side}`, [0.02 * x, -0.1, 0]], [`Fingers.${side}`, [0.02 * x, -0.06, 0.05]], [`Fingers.${side}`, [0.02 * x, -0.06, -0.05]],
    ]),
  ]),
];
/** The lowest point of `pose`'s body over the floor (y = 0 of the actor's frame). */
export function lowest(pose: Pose): number {
  let low = Infinity;
  for (const { bone, a, b, r } of PERSON_COLLIDERS) {
    const f = frameOf(pose, bone);
    low = Math.min(low, add(f.t, rotate(f.q, a))[1] - r, add(f.t, rotate(f.q, b))[1] - r);
  }
  for (const [bone, point] of PROUD) {
    const f = frameOf(pose, bone);
    low = Math.min(low, add(f.t, rotate(f.q, point))[1]);
  }
  return low;
}
/** `frame` (a body off its feet, `root` and `$root` keyed) lowered or raised to rest on the floor. */
export function onFloor(frame: Frame): Frame {
  const pose = new Pose("PERSON");
  new Mixer("PERSON").begin().add(compileClip({ id: "person/on-floor", rig: "PERSON", duration: 1, ...seq([[0, frame]]) }), 0, 1).apply(pose);
  const move = frame.$root ?? [0, 0, 0];
  return { ...frame, $root: [move[0], move[1] - lowest(pose), move[2]] };
}

// ---- standing ------------------------------------------------------------------------------------------------------

/** A foot's goal: the ankle (the actor's frame), the sole's turn (Euler about the actor's axes), the Toe's bend. */
export interface Plant {
  at: Vec3;
  sole?: Euler;
  toe?: number;
  /** How far the leg is solved onto the goal (1, the default) from the keyed leg (0). */
  ik?: number;
  /** Whether the foot bears weight, 0–1: the game holds it in the world above 0.5 (default `ik`; 0 while it steps). */
  plant?: number;
}

/** A foot standing: where the ankle is and how the sole is turned. */
export type Footing = Required<Pick<Plant, "at" | "sole">>;
/** Where the idle stands each foot: an action begins and ends here. */
export const HOME: Readonly<Record<Side, Footing>> = (() => {
  const pose = new Pose("PERSON");
  new Mixer("PERSON").begin().add(idle, 0, 1).apply(pose);
  const foot = (side: Side): Footing => {
    const move = new Float64Array(3);
    sampleChannel(idle.moves.find(ch => ch.slot === MOVES.indexOf(`foot.${side}`))!, 0, true, move, 0);
    return { at: [move[0]!, move[1]!, move[2]!], sole: toEuler(frameOf(pose, `Foot.${side}`).q) };
  };
  return { L: foot("L"), R: foot("R") };
})();

/** The ball of the foot from the ankle, in the foot's frame (Toe's offset; gait.ts BALL). */
const BALL = [...RIGS.PERSON.bones.find(bone => bone.name === "Toe.L")!.position] as Vec3;
/**
 * `foot` rolled up onto its ball by `pitch` (radians, + lifts the heel), the ball where it stood and the toe bent back
 * flat on the floor: a kneel's foot, a push-off's. It bears no weight the game should hold at standing height.
 */
export function onBall(foot: Readonly<Footing>, pitch: number): Plant {
  const sole: Euler = [foot.sole[0] + pitch, foot.sole[1], foot.sole[2]];
  const ball = add(foot.at, rotate(fromEuler(foot.sole), BALL));
  return { at: sub(ball, rotate(fromEuler(sole), BALL)), sole, toe: -pitch, plant: 0 };
}

/** The arm bones a solve over the pose (`act`'s `arms`) keys. */
export const ARMS = ["UpperArm.L", "Forearm.L", "Hand.L", "UpperArm.R", "Forearm.R", "Hand.R"] as const;
/**
 * A hand's socket turned for `grip` so its palm faces `facing` and its fingers run along `fingers` (as near as they can
 * across the palm's facing): the left palm is the hand's −x, the right's its +x, and the socket's +z runs past the
 * knuckles (src/shared/person.ts sockets).
 */
export function palm(side: Side, facing: Readonly<Vec3>, fingers: Readonly<Vec3>): Quat {
  const x = unit(side === "L" ? [-facing[0], -facing[1], -facing[2]] : facing), d = fingers[0] * x[0] + fingers[1] * x[1] + fingers[2] * x[2];
  return aligning([1, 0, 0], [0, 0, 1], x, unit(sub(fingers, [x[0] * d, x[1] * d, x[2] * d])));
}

// ---- baking --------------------------------------------------------------------------------------------------------

/**
 * `def` with its legs solved onto `feet` (null: the keyed leg) and its arms by `arms` (any solve over the pose, on
 * `armBones`), at `count` shares of it, when authored. The feet become the clip's `foot.L`/`foot.R` goals and its plant and
 * support curves, so the game's ground IK plants what the keys show. With `floor`, a body going down is held out of the
 * floor: wherever its lowest point (`lowest`) would dip under it, the model is lifted and the feet solved again.
 */
export function act(def: ClipDef, { feet, arms, armBones = [], count, floor = false }: {
  feet?: (side: Side, t: number) => Plant | null;
  arms?: (pose: Pose, t: number) => void;
  armBones?: readonly string[];
  count?: number;
  floor?: boolean;
}): Clip {
  const baked = bakedClip(def.id);
  if (baked) return baked;
  const n = count ?? Math.max(2, Math.round(def.duration * 30));
  const shares = Array.from({ length: def.loop ? n : n + 1 }, (_, i) => i / n);
  const solved = [...(feet ? SIDES.flatMap(side => [`Thigh.${side}`, `Shin.${side}`, `Foot.${side}`, `Toe.${side}`]) : []), ...armBones];
  const keyedClip = compileClip(def), pose = new Pose("PERSON"), mixer = new Mixer("PERSON");
  const quats: Record<string, QuatKey[]> = Object.fromEntries(solved.map(name => [name, []]));
  const moves: Record<string, Key3[]> = floor ? { root: [] } : {}, curves: Record<string, Key1[]> = {};
  if (feet) for (const side of SIDES) {
    moves[`foot.${side}`] = [];
    curves[`plant.${side}`] = [];
    curves[`support.${side}`] = [];
  }
  const goals: Record<Side, Vec3> = { L: [0, 0, 0], R: [0, 0, 0] }, weights = { L: 0, R: 0 };
  for (const u of shares) {
    const t = u * def.duration;
    mixer.begin().add(keyedClip, t, 1).apply(pose.reset());
    const plants = { L: feet?.("L", t) ?? null, R: feet?.("R", t) ?? null };
    for (const side of SIDES) {
      const plant = plants[side], w = plant ? plant.ik ?? 1 : 0;
      weights[side] = w;
      if (!plant || w <= 0) continue;
      goals[side] = plant.at;
      // The sole the solve keeps: the foot turned to it before the leg is solved under it.
      if (plant.sole) {
        const slot = pose.slot(`Foot.${side}`) * 4, want = multiply(conjugate(frameOf(pose, `Shin.${side}`).q), fromEuler(plant.sole));
        nlerpAt(pose.rot, slot, want, 0, 1);
      }
      if (plant.toe !== undefined) nlerpAt(pose.rot, pose.slot(`Toe.${side}`) * 4, fromEuler([plant.toe, 0, 0]), 0, w);
    }
    PERSON_IK.plantFeet(pose, goals, { L: 0, R: 0 }, weights, false);
    arms?.(pose, t);
    for (let pass = 0; floor && pass < 4; pass++) {
      const low = lowest(pose);
      if (low >= -0.002) break;
      pose.move[1] = pose.move[1]! - low;
      PERSON_IK.plantFeet(pose, goals, { L: 0, R: 0 }, weights, false);
      arms?.(pose, t);
    }
    if (floor) moves.root!.push([u, pose.move[0]!, pose.move[1]!, pose.move[2]!]);
    if (feet) for (const side of SIDES) {
      const plant = plants[side], at = frameOf(pose, `Foot.${side}`).t;
      moves[`foot.${side}`]!.push([u, at[0], at[1], at[2]]);
      const bears = plant ? plant.plant ?? weights[side] : 0;
      curves[`plant.${side}`]!.push([u, bears]);
      curves[`support.${side}`]!.push([u, bears]);
    }
    for (const name of solved) {
      const o = pose.slot(name) * 4;
      quats[name]!.push([u, pose.rot[o]!, pose.rot[o + 1]!, pose.rot[o + 2]!, pose.rot[o + 3]!]);
    }
  }
  return defineClip({
    ...def,
    bones: Object.fromEntries(Object.entries(def.bones ?? {}).filter(([name]) => !solved.includes(name))),
    quats: { ...def.quats, ...quats },
    moves: { ...def.moves, ...moves },
    curves: { ...curves, ...def.curves },
  });
}

/**
 * An upper-body clip as the layering takes it: over the stance and the stride, the spine at
 * half, so the hips and legs keep walking under it and the stride's twist still shows.
 */
export function upperBody(clip: Clip): Clip {
  const spine = [...clip.rotations].find(ch => ch.slot === new Pose("PERSON").slot("Spine"));
  if (spine) clip.mask[spine.slot] = 0.5;
  return clip;
}

/** Keys of a scalar channel from `[seconds, value]` beats, eased between them (a contact curve, the support hand). */
export function beats(seconds: number, keys: readonly (readonly [t: number, value: number])[], rate = 30): Key1[] {
  const pose = timeline(keys.map(([t, v]) => [t, { x: [v, 0, 0] }, "hold"] as const));
  const n = Math.max(2, Math.round(seconds * rate));
  return Array.from({ length: n + 1 }, (_, i) => [i / n, pose((i / n) * seconds).x![0]] as Key1);
}
