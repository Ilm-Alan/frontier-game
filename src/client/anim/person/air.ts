// The jump (Air): directional take-offs and flight poses, the long forward leap, and landings soft and hard.
//
// The game's jump leaves the floor at JUMP_SPEED (8.49 m/s) the frame it is pressed and lifts the feet 1.8 m: a person's
// spring, so the take-off shows the push it never had time for as the legs extend off the floor. A running jump
// keeps its long reaching split along travel; stationary, walking and backward jumps stay compact but their feet
// reach along travel too. In flight the feet hang free (`plant` 0); a landing plants
// them and compresses before it settles, deeper and slower from a fall. The neck stays level through the whole arc
// (course.ts `turned`); a key may `nod` it down after a chest pitched deep, so the neck stays in its range.
import { GRAVITY, JUMP_SPEED, WALK_SPEED } from "../../../shared/ground";
import type { Action } from "../animator";
import { loop, seq, type Clip, type ClipDef, type Frame, type Key1 } from "../clip";
import { turned, type Turn } from "./course";
import { hermite } from "./gait";
import { bakePerson, SIDES, type Side } from "./ik";
import { fists, plus, STAND, STANCE } from "./locomotion";

/** The neck levels the helmet over whatever the body does. */
const LEVEL = { lean: 0, tilt: 1, hips: 0, chest: 0 } as const;
/** An ankle in the actor's frame and its sole: [x, y, z, pitch (+ toes down), yaw, toe bend]. */
type Foot = readonly [x: number, y: number, z: number, pitch: number, yaw: number, toe: number];
const stanceFoot = (side: Side, dz = 0): Foot => {
  const { at, sole } = STANCE[side];
  return [at[0], at[1], at[2] + dz, 0, sole![1], 0];
};

interface Key {
  t: number;
  body: Frame;
  feet: Readonly<Record<Side, Foot>>;
  /** How far the ground IK holds the feet (1 on the floor, 0 in the air). */
  plant: number;
  /** Radians the helmet drops from level, going down with a chest pitched deep over the knees. */
  nod?: number;
}

/** A one-shot keyed by whole poses at seconds `t`: the body splined, the feet's paths eased through their keys. */
function keyed(id: string, keys: readonly Key[], extra: Partial<ClipDef> = {}, turn: Turn = LEVEL): Clip {
  const seconds = keys[keys.length - 1]!.t;
  const scalar = (pick: (key: Key) => number): Key1[] => keys.map(key => [key.t / seconds, pick(key)]);
  const zero = [0, 0, 0, 0, 0, 0];
  return bakePerson({
    id, rig: "PERSON", duration: seconds,
    ...seq(keys.map(key => [key.t / seconds, plus(turned(key.body, turn), { Head: [key.nod ?? 0, 0, 0] })] as const)),
    curves: Object.fromEntries(SIDES.flatMap(side => [[`plant.${side}`, scalar(key => key.plant)], [`support.${side}`, scalar(key => key.plant)]])),
    ...extra,
  }, {
    feet: (side, u) => {
      const [x, y, z, pitch, yaw, toe] = hermite(keys.map(key => [key.t / seconds, ...key.feet[side]]), u, zero, zero);
      return { at: [x!, y!, z!], sole: [pitch!, yaw!, 0], toe: toe! };
    },
    count: 40,
  });
}

// ---- the flight ----------------------------------------------------------------------------------------------------

/**
 * A flight pose that never holds still: `pose(u)` round a loop of `seconds`, which the animator plays on the idle's
 * clock under the blend by vertical speed (the arms paddle a little, the knees cycle, the hips turn with them).
 */
function drifting(id: string, seconds: number, pose: (u: number) => Key, turn: Turn = LEVEL): Clip {
  const KEYS = 16;
  return bakePerson({
    id, rig: "PERSON", duration: seconds, loop: true,
    ...loop(KEYS, u => turned(pose(u).body, turn)),
    curves: { "plant.L": [[0, 0]], "plant.R": [[0, 0]], "support.L": [[0, 0]], "support.R": [[0, 0]] },
  }, {
    feet: (side, u) => {
      const [x, y, z, pitch, yaw, toe] = pose(u).feet[side];
      return { at: [x, y, z], sole: [pitch, yaw, 0], toe };
    },
    count: KEYS,
  });
}
const TAU = Math.PI * 2;

/**
 * Rising: tall and driving up, the left knee punched high, the right leg trailing long with the toe pointed, the right
 * fist driving up past the chin and the left swung back.
 */
const RISE = (u: number): Key => {
  const s = Math.sin(TAU * u), c = Math.cos(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...STAND, Hips: [0.04, -0.08 + 0.03 * s, 0.01 * c], Spine: [0.02, 0.04, 0], Chest: [-0.04, 0.1 - 0.03 * s, 0], Neck: [0, 0, 0], Head: [0, 0, 0],
      "Clavicle.L": [0, -0.05, 0.04], "Clavicle.R": [0, 0.05, -0.1],
      "UpperArm.L": [0.55 + 0.08 * s, 0, 0.3], "Forearm.L": [-0.85, 0, 0], "Hand.L": [0.1, 0, 0],
      "UpperArm.R": [-1.15 - 0.08 * s, 0, -0.25], "Forearm.R": [-1.25 + 0.06 * c, 0, 0], "Hand.R": [0.1, 0, 0],
      ...fists(0.9), $root: [0, -0.02, 0],
    },
    feet: { L: [0.12, 0.47 + 0.02 * c, 0.3 - 0.02 * s, 0.5, 0.1, 0], R: [-0.1, 0.17 - 0.02 * c, -0.33 + 0.02 * s, 1.1, -0.05, 0.3] },
  };
};
/**
 * The apex: gathered and floating, the left knee tucked high and the right lower and back; the right fist up by the
 * helmet and the left out behind, both elbows bent, paddling a little for balance.
 */
const APEX = (u: number): Key => {
  const s = Math.sin(TAU * u), c = Math.cos(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...STAND, Hips: [0.08, -0.06 + 0.03 * s, 0.03], Spine: [0.04, 0.03, -0.01], Chest: [-0.02, 0.06 - 0.03 * s, -0.01], Neck: [0, 0, 0], Head: [0, 0, 0],
      "Clavicle.L": [0, 0, 0.06], "Clavicle.R": [0, 0, -0.03],
      "UpperArm.L": [0.25 - 0.1 * s, 0, 0.55 + 0.05 * c], "Forearm.L": [-0.75, 0, 0], "Hand.L": [0.1, 0.1, 0],
      "UpperArm.R": [-0.75 + 0.1 * s, 0, -0.45 - 0.05 * c], "Forearm.R": [-0.95 + 0.08 * c, 0, 0], "Hand.R": [0.2, 0, 0],
      ...fists(0.6), $root: [0, 0, 0],
    },
    feet: { L: [0.13, 0.48 + 0.03 * s, 0.22, 0.4, 0.15, 0], R: [-0.12, 0.28 - 0.03 * s, -0.14 + 0.02 * c, 0.6, -0.12, 0.1] },
  };
};
/**
 * Falling: the left leg reaching down ahead for the floor, the right knee still up behind; the left arm up and out with
 * the elbow bent, the right lower and forward, the chest back; the arms paddle and the knees cycle as it drops.
 */
const FALL = (u: number): Key => {
  const s = Math.sin(TAU * u), c = Math.cos(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...STAND, Hips: [-0.03, 0.05 + 0.03 * s, -0.02], Spine: [-0.03, -0.02, 0.01], Chest: [-0.08, -0.04 - 0.02 * s, 0.01], Neck: [0, 0, 0], Head: [0, 0, 0],
      "Clavicle.L": [0, 0, 0.12], "Clavicle.R": [0, 0, -0.06],
      "UpperArm.L": [-0.6 + 0.12 * s, 0, 0.95 + 0.05 * c], "Forearm.L": [-0.85, 0, 0], "Hand.L": [0, 0.2, 0],
      "UpperArm.R": [-0.35 - 0.1 * s, 0, -0.75 - 0.05 * c], "Forearm.R": [-0.6, 0, 0], "Hand.R": [0, -0.15, 0],
      ...fists(0.4), $root: [0, 0.01, 0],
    },
    feet: { L: [0.14, 0.12 + 0.02 * s, 0.16, 0.2, 0.17, 0], R: [-0.15, 0.38 - 0.03 * s, -0.16 + 0.02 * c, 0.5, -0.17, 0] },
  };
};
export const rise = drifting("person/rise", 1.1, RISE);
export const apex = drifting("person/apex", 1.3, APEX);
export const fall = drifting("person/fall", 1.2, FALL);

/** Quiet upright flight: both knees gather, then both soles reach down without a running split. */
const COMPACT_RISE = (u: number): Key => {
  const s = Math.sin(TAU * u), c = Math.cos(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...STAND, Hips: [0.04, 0, 0], Spine: [0.01, 0, 0], Chest: [-0.04, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0],
      "UpperArm.L": [-0.45 + 0.025 * s, 0, 0.34], "UpperArm.R": [-0.45 - 0.025 * s, 0, -0.34],
      "Forearm.L": [-0.95, 0, 0], "Forearm.R": [-0.95, 0, 0],
      "Hand.L": [0.08, 0, 0], "Hand.R": [0.08, 0, 0],
      ...fists(0.65), $root: [0, -0.01, 0],
    },
    feet: { L: [0.13, 0.29 + 0.015 * c, 0.04, 0.65, 0.1, 0.1], R: [-0.13, 0.29 - 0.015 * c, 0.04, 0.65, -0.1, 0.1] },
  };
};
const COMPACT_APEX = (u: number): Key => {
  const s = Math.sin(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...COMPACT_RISE(u).body, Hips: [0.06, 0, 0], Chest: [-0.02, 0, 0],
      "UpperArm.L": [-0.25 + 0.03 * s, 0, 0.48], "UpperArm.R": [-0.25 - 0.03 * s, 0, -0.48],
      "Forearm.L": [-0.8, 0, 0], "Forearm.R": [-0.8, 0, 0], ...fists(0.45), $root: [0, 0, 0],
    },
    feet: { L: [0.14, 0.33 + 0.015 * s, 0.07, 0.4, 0.12, 0], R: [-0.14, 0.33 - 0.015 * s, 0.07, 0.4, -0.12, 0] },
  };
};
const COMPACT_FALL = (u: number): Key => {
  const s = Math.sin(TAU * u);
  return {
    t: 0, plant: 0,
    body: {
      ...COMPACT_RISE(u).body, Hips: [-0.02, 0, 0], Spine: [-0.01, 0, 0], Chest: [-0.03, 0, 0],
      "UpperArm.L": [-0.18 + 0.025 * s, 0, 0.62], "UpperArm.R": [-0.18 - 0.025 * s, 0, -0.62],
      "Forearm.L": [-0.6, 0, 0], "Forearm.R": [-0.6, 0, 0], ...fists(0.3), $root: [0, 0.01, 0],
    },
    feet: { L: [0.16, 0.13 + 0.01 * s, 0.04, 0.15, 0.14, 0], R: [-0.16, 0.13 - 0.01 * s, 0.04, 0.15, -0.14, 0] },
  };
};

// ---- leaving the floor ---------------------------------------------------------------------------------------------

/** The take-off's seconds: the legs extend off the floor, toes last, into the rise. */
const TAKEOFF = 0.24;
/**
 * The take-off: the actor is already climbing at JUMP_SPEED, so the clip starts deep (the push it never had time to
 * show) and extends through the toes as the floor falls away, the arms swinging up.
 */
const TAKEOFF_KEYS: readonly Key[] = [
  {
    t: 0, plant: 0,
    body: plus(STAND, {
      Hips: [0.2, 0, 0], Spine: [0.12, 0, 0], Chest: [0.12, 0, 0],
      "UpperArm.L": [0, 0, 0.05], "UpperArm.R": [0, 0, -0.05], "Forearm.L": [-0.4, 0, 0], "Forearm.R": [-0.4, 0, 0],
      $root: [0, -0.17, 0],
    }),
    feet: { L: stanceFoot("L"), R: stanceFoot("R") },
  },
  {
    t: 0.06, plant: 0,
    body: plus(STAND, {
      Hips: [0.02, 0, 0], Spine: [-0.02, 0, 0], Chest: [-0.06, 0, 0],
      "UpperArm.L": [-0.22, 0, 0.1], "UpperArm.R": [-0.22, 0, -0.1], "Forearm.L": [-0.6, 0, 0], "Forearm.R": [-0.6, 0, 0],
      $root: [0, 0, 0],
    }),
    feet: { L: [0.16, -0.02, 0, 0.9, 0.15, 0.4], R: [-0.16, -0.02, 0, 0.9, -0.15, 0.4] },
  },
  { ...COMPACT_RISE(0), t: 0.14, feet: { L: [0.14, 0.18, 0.03, 0.75, 0.12, 0.2], R: [-0.14, 0.18, 0.03, 0.75, -0.12, 0.2] } },
  { ...COMPACT_RISE(0), t: TAKEOFF },
];
export const takeoff = keyed("person/takeoff", TAKEOFF_KEYS);

/** The leap's seconds: off a run, a long jump. */
const LEAP = 0.45;
/**
 * The leap: a running jump is a long jump. The right foot springs off its toe as the left knee drives up and forward,
 * the chest pitched over it, the right fist punching up past the chin and the left swung back (the run's own
 * opposition, thrown wide); at full stretch the trailing leg streams long behind, then the shoulders gather toward
 * the apex as the launch releases. It blends in over 0.12 s from the stride, with the left foot up off the floor ahead
 * under the knee and the right just behind the hips, on its toe. Off the left foot the Animator plays the whole jump
 * mirrored (AnimationSet `air`).
 */
const LEAP_KEYS: readonly Key[] = [
  {
    t: 0, plant: 0,
    body: plus(STAND, { Hips: [0.18, 0, 0.045], Spine: [0.1, 0, 0], Chest: [0.1, 0, 0],
      "UpperArm.L": [0.35, 0, 0.05], "Forearm.L": [-0.2, 0, 0],
      "UpperArm.R": [-0.7, 0, -0.05], "Forearm.R": [-0.65, 0, 0], $root: [0.034, -0.1, 0] }),
    feet: { L: [0.1, 0.3, 0.15, 0.5, 0.05, 0], R: [-0.1, 0.15, -0.2, 0.9, -0.05, 0.3] },
  },
  {
    t: 0.08, plant: 0,
    body: {
      ...STAND, Hips: [0.2, 0, 0], Spine: [0.1, 0, 0], Chest: [0.12, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0],
      "Clavicle.L": [0, 0.05, 0.02], "Clavicle.R": [0, 0.05, -0.08],
      "UpperArm.L": [0.75, 0, 0.25], "Forearm.L": [-0.5, 0, 0], "Hand.L": [0.1, 0, 0],
      "UpperArm.R": [-1.3, 0, -0.2], "Forearm.R": [-1.1, 0, 0], "Hand.R": [0.1, 0, 0],
      ...fists(0.9), $root: [0, -0.04, 0],
    },
    feet: { L: [0.12, 0.42, 0.25, 0.6, 0.1, 0], R: [-0.1, 0.3, -0.45, 1.2, -0.05, 0.4] },
  },
  {
    t: 0.26, plant: 0,
    body: {
      ...STAND, Hips: [0.14, 0, 0], Spine: [0.06, 0, 0], Chest: [0.06, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0],
      "Clavicle.L": [0, -0.03, 0.03], "Clavicle.R": [0, 0.05, -0.09],
      "UpperArm.L": [0.65, 0, 0.3], "Forearm.L": [-0.7, 0, 0], "Hand.L": [0.1, 0, 0],
      "UpperArm.R": [-1.2, 0, -0.22], "Forearm.R": [-1.2, 0, 0], "Hand.R": [0.1, 0, 0],
      ...fists(0.9), $root: [0, -0.03, 0],
    },
    feet: { L: [0.12, 0.46, 0.28, 0.55, 0.1, 0], R: [-0.1, 0.24, -0.4, 1.15, -0.05, 0.35] },
  },
  { ...RISE(0), body: APEX(0).body, t: LEAP },
];
export const leap = keyed("person/leap", LEAP_KEYS);

// ---- touching down -------------------------------------------------------------------------------------------------

/**
 * The soft landing: the soles plant, the knees and hips take the weight in one compression a frame or two after the
 * feet, the chest following through over them and the arms dropping a beat later, then the body rises out of it into
 * the stance with the head last.
 */
export const land = keyed("person/land", [
  { t: 0, plant: 1, body: { ...COMPACT_FALL(0).body, $root: [0, -0.03, 0] }, feet: { L: stanceFoot("L", 0.04), R: stanceFoot("R", -0.02) } },
  {
    t: 0.08, plant: 1,
    body: plus(STAND, {
      Hips: [0.18, 0.04, 0.03], Spine: [0.08, 0, 0], Chest: [0.1, 0, 0],
      "UpperArm.L": [-0.25, 0, 0.35], "UpperArm.R": [-0.25, 0, -0.35], "Forearm.L": [-0.35, 0, 0], "Forearm.R": [-0.35, 0, 0],
      $root: [0.02, -0.13, 0.02],
    }),
    feet: { L: stanceFoot("L", 0.04), R: stanceFoot("R", -0.02) },
  },
  {
    t: 0.17, plant: 1,
    body: plus(STAND, {
      Hips: [0.12, 0.02, 0.02], Spine: [0.08, 0, 0], Chest: [0.14, 0, 0],
      "UpperArm.L": [-0.12, 0, 0.1], "UpperArm.R": [-0.12, 0, -0.1], "Forearm.L": [-0.3, 0, 0], "Forearm.R": [-0.3, 0, 0],
      $root: [0.01, -0.09, 0.01],
    }),
    feet: { L: stanceFoot("L", 0.04), R: stanceFoot("R", -0.02) },
  },
  { t: 0.42, plant: 1, body: STAND, feet: { L: stanceFoot("L"), R: stanceFoot("R") } },
], { events: [[0, "footstep"]] });

/**
 * The hard landing, from a fall (AnimationSet `air.hard`): the person lands wide and drops deep into it, the chest
 * pitched over the knees and the right fist driven down beside the right boot, the left arm flung back for balance;
 * it holds the crouch a beat, then drives up out of it, overshooting tall before it settles, the head coming up last.
 */
const landHard = keyed("person/land-hard", [
  { t: 0, plant: 1, body: { ...FALL(0).body, $root: [0, -0.04, 0] }, feet: { L: [0.22, 0.09, 0.12, 0, 0.3, 0], R: [-0.22, 0.09, -0.08, 0, -0.3, 0] } },
  {
    t: 0.1, plant: 1, nod: 0.24,
    body: plus(STAND, {
      Hips: [0.42, 0.06, 0.04], Spine: [0.2, 0, -0.04], Chest: [0.22, -0.06, -0.03],
      "Clavicle.R": [0, 0, 0.05], "UpperArm.R": [-0.5, 0, -0.05], "Forearm.R": [-0.25, 0, 0], "Hand.R": [0.2, 0, 0],
      "UpperArm.L": [0.75, 0, 0.55], "Forearm.L": [-0.4, 0, 0],
      $root: [0.034, -0.36, -0.05],
    }),
    feet: { L: [0.22, 0.09, 0.12, 0, 0.3, 0], R: [-0.22, 0.09, -0.08, 0, -0.3, 0] },
  },
  {
    t: 0.28, plant: 1, nod: 0.14,
    body: plus(STAND, {
      Hips: [0.38, 0.05, 0.04], Spine: [0.18, 0, -0.03], Chest: [0.18, -0.05, -0.02],
      "Clavicle.R": [0, 0, 0.04], "UpperArm.R": [-0.45, 0, -0.08], "Forearm.R": [-0.3, 0, 0], "Hand.R": [0.15, 0, 0],
      "UpperArm.L": [0.6, 0, 0.5], "Forearm.L": [-0.45, 0, 0],
      $root: [0.034, -0.33, -0.04],
    }),
    feet: { L: [0.22, 0.09, 0.12, 0, 0.3, 0], R: [-0.22, 0.09, -0.08, 0, -0.3, 0] },
  },
  {
    t: 0.55, plant: 1,
    body: plus(STAND, { Hips: [-0.04, 0, 0], Spine: [-0.03, 0, 0], Chest: [-0.05, 0, 0], $root: [0, 0.015, 0] }),
    feet: { L: [0.2, 0.09, 0.1, 0, 0.25, 0], R: [-0.2, 0.09, -0.06, 0, -0.25, 0] },
  },
  { t: 0.8, plant: 1, body: STAND, feet: { L: stanceFoot("L"), R: stanceFoot("R") } },
], { events: [[0, "footstep"]] });

const compact = {
  takeoff,
  rise: drifting("person/compact-rise", 1.1, COMPACT_RISE),
  apex: drifting("person/compact-apex", 1.3, COMPACT_APEX),
  fall: drifting("person/compact-fall", 1.2, COMPACT_FALL),
};
/** Comfortable hip/sole turns, as in the gait: a back-step reaches back with its knees still facing forward. */
const TURNS = [
  { hips: 0, chest: 0, feet: 0 },
  { hips: 0.3, chest: 0.1, feet: 0.8 },
  { hips: 0.85, chest: 0.32, feet: 1.2 },
  { hips: -0.3, chest: -0.1, feet: -0.35 },
  { hips: 0, chest: 0, feet: 0 },
] as const;

// Each sample shares the same push/reach/lift. Lateral homes follow the hips, while the leg's reach follows travel;
// keeping homes fixed in facing space would cancel the leading leg's reach on a crossed-foot strafe.
const poses = Array.from({ length: 16 }, (_, index) => {
  if (index === 0) return { compact, leap: { takeoff: leap, rise, apex, fall } };
  const angle = index * TAU / 16, signed = angle > Math.PI ? angle - TAU : angle;
  const position = Math.abs(signed) / (Math.PI / 4), lo = Math.min(3, Math.floor(position));
  const a = TURNS[lo]!, b = TURNS[lo + 1]!, blend = position - lo, sign = Math.sign(signed);
  const hips = (a.hips + (b.hips - a.hips) * blend) * sign;
  const chest = (a.chest + (b.chest - a.chest) * blend) * sign;
  const yaw = (a.feet + (b.feet - a.feet) * blend) * sign;
  const s = Math.sin(angle), c = Math.cos(angle), hc = Math.cos(hips), hs = Math.sin(hips);
  const turn: Turn = { lean: angle, tilt: 1 - 0.2 * Math.abs(s), hips, chest };
  const directed = (key: Key): Key => {
    const foot = ([x, y, z, pitch, sole, toe]: Foot): Foot => [x * hc + z * s, y, -x * hs + z * c, pitch, sole + yaw, toe];
    return { ...key, feet: { L: foot(key.feet.L), R: foot(key.feet.R) } };
  };
  const field = (size: "compact" | "leap", keys: readonly Key[], rising: (u: number) => Key,
    floating: (u: number) => Key, falling: (u: number) => Key) => {
    const id = `person/air-${index}-${size}`;
    return {
      takeoff: keyed(`${id}-takeoff`, keys.map(directed), {}, turn),
      rise: drifting(`${id}-rise`, 1.1, u => directed(rising(u)), turn),
      apex: drifting(`${id}-apex`, 1.3, u => directed(floating(u)), turn),
      fall: drifting(`${id}-fall`, 1.2, u => directed(falling(u)), turn),
    };
  };
  return {
    compact: field("compact", TAKEOFF_KEYS, COMPACT_RISE, COMPACT_APEX, COMPACT_FALL),
    leap: field("leap", LEAP_KEYS, RISE, APEX, FALL),
  };
});

/**
 * The flight's blend (AnimationSet `air`): all rise above `speed` m/s up, all fall below it down. A jump runs from
 * +JUMP_SPEED to −JUMP_SPEED, so the apex holds the middle 40 % of it, however long the ground's gravity makes it last.
 * A landing is hard falling faster than `hard`: an impact speed, a drop of about 3 m under standard gravity (a jump lands
 * at JUMP_SPEED). Lighter ground takes a longer fall to land as hard. Energy fades in above walking speed, reaching
 * full at `leap`.
 */
export const AIR = {
  poses, speed: JUMP_SPEED * 0.6, compactSpeed: WALK_SPEED,
  hard: Math.sqrt(2 * GRAVITY * 3), leap: 4, gravity: GRAVITY,
} as const;
export const AIR_CLIPS: readonly Clip[] = [
  ...poses.flatMap(pose => [...Object.values(pose.compact), ...Object.values(pose.leap)]),
  land, landHard,
];
/** Launches blend through the arm drive and release; landings retain their immediate contact. */
export const AIR_ACTIONS: Readonly<Record<string, Action>> = {
  takeoff: { clip: takeoff, layer: "full", fade: 0.12 },
  leap: { clip: leap, layer: "full", fade: 0.12 },
  land: { clip: land, layer: "full", fade: 0.05 },
  "land-hard": { clip: landHard, layer: "full", fade: 0.05 },
};
