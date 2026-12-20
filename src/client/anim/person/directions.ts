// The person's 16-way locomotion. The five left-half profiles describe forward motion,
// the forward diagonal, the side-step, the backward diagonal and the backpedal. A course at any travel angle
// interpolates their gait parameters before solving the legs; it never interpolates opposing knee poses to invent
// a new direction. The uniform field samples this construction every 22.5°, bounding the runtime blend by that angle.
// Every course shares the left touchdown at phase 0 and the right at 0.5. The right half mirrors the left half a
// half-cycle later, preserving those contacts. Contact velocity is always the course's own travel direction.
//
// Speeds are the game's (src/shared/ground.ts, as src/client/input/toggles.ts groundPace asks for them): RUN_SPEED ahead,
// aside and on the forward diagonals; BACK_SPEED back and on the back diagonals; the walks WALK_SPEED like the core walk.
import { deriveClip, mirrored, type Clip, type Frame } from "../clip";
import { fromEuler, multiply, toEuler, type Vec3 } from "../quat";
import { course, cycle, halfShifted, homes, soles, swingBow, turned, type Course, type Path, type Turn } from "./course";
import { yawQuat } from "../../../shared/protocol/entities";
import { fists, pump, run, runBody, RUN, walk, walkBody, WALK } from "./locomotion";
import { BACK_SPEED, WALK_SPEED } from "../../../shared/ground";

const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2, EIGHTH = Math.PI / 4;
const wave = (u: number, at: number, k = 1) => Math.cos(TAU * k * (u - at));

// ---- going back ----------------------------------------------------------------------------------------------------

/**
 * The backpedal's body (the left foot lands behind at u = 0). Tall and a little forward over the balls of the feet;
 * the pelvis lowest just after each landing and highest in the flight; the hips turn with the leg reaching back and
 * the chest against them, both squared off so they snap across; the arms pump hard and short from the shoulder,
 * elbows near square, against the legs.
 */
function backRunBody(u: number): Frame {
  const hipsYaw = 0.15 * pump(u, 0.96), chestYaw = -0.16 * pump(u, 0.02), roll = 0.045 * wave(u, 0.08);
  const a = pump(u, 0.04);
  return {
    Hips: [0.07, hipsYaw, roll], Spine: [0.06, 0.45 * (chestYaw - hipsYaw), -0.5 * roll], Chest: [0.08 + 0.02 * wave(u, 0.3, 2), 0.55 * (chestYaw - hipsYaw), -0.4 * roll],
    Neck: [0, 0, 0], Head: [0, 0, 0],
    "Clavicle.L": [0, -0.06 * a, 0], "Clavicle.R": [0, -0.06 * a, 0],
    "UpperArm.L": [-0.1 - 0.75 * a, 0, 0.14], "Forearm.L": [-1.45 - 0.25 * a, 0, 0], "Hand.L": [0.1, 0, 0],
    "UpperArm.R": [-0.1 + 0.75 * a, 0, -0.14], "Forearm.R": [-1.45 + 0.25 * a, 0, 0], "Hand.R": [0.1, 0, 0],
    ...fists(1),
    $root: [0.014 * wave(u, 0.1), -0.068 + 0.018 * wave(u, 0.32, 2), 0],
  };
}
/**
 * The backward walk's body: upright, the pelvis riding low over each leg and swaying out over it, the hips turning
 * with the leg reaching back and the chest against them, the arms swinging from the shoulder against the legs.
 */
function backWalkBody(u: number): Frame {
  const hipsYaw = 0.12 * wave(u, 0.98), chestYaw = -0.08 * wave(u, 0.03), roll = 0.08 * wave(u, 0.25);
  const a = wave(u, 0.05);
  return {
    Hips: [0.03, hipsYaw, roll], Spine: [0.02, 0.45 * (chestYaw - hipsYaw), -0.5 * roll], Chest: [0.03, 0.55 * (chestYaw - hipsYaw), -0.4 * roll],
    Neck: [0, 0, 0], Head: [0, 0, 0],
    "Clavicle.L": [0, -0.04 * a, 0], "Clavicle.R": [0, -0.04 * a, 0],
    "UpperArm.L": [-0.08 - 0.36 * a, 0, 0.13], "Forearm.L": [-0.4 - 0.3 * Math.max(0, a), 0, 0], "Hand.L": [0, 0.1, 0],
    "UpperArm.R": [-0.08 + 0.36 * a, 0, -0.13], "Forearm.R": [-0.4 - 0.3 * Math.max(0, -a), 0, 0], "Hand.R": [0, -0.1, 0],
    ...fists(0.5),
    $root: [0.042 * wave(u, 0.25), -0.08 + 0.035 * wave(u, 0.27, 2), 0],
  };
}

/**
 * The backpedal: on the balls of the feet throughout, landing on the ball behind and leaving off it in front, before
 * the leg reaches its full length (the knee bends 24° or more at its straightest, so it never snaps through locked).
 */
const BACK_RUN: Omit<Course, "travel" | "home" | "yaw"> = {
  speed: BACK_SPEED, duration: 0.6,
  reach: 0.26, strike: 0.45, heel: 0.035, hold: 0.2, lift: -0.145, roll: 0.03, push: 0.5,
  swing: [[0.12, -0.3, 0.17, 0.55], [0.35, -0.12, 0.3, 0.65], [0.65, 0.14, 0.3, 0.65], [0.88, 0.27, 0.18, 0.48]], catch: 0.5,
};
/**
 * The backward walk, the walk's roll run in reverse: the toe reaches back and touches first, the heel rolls down under
 * the hips, and the foot leaves off its heel in front with the toe raised. At WALK_SPEED: 2.8 steps a second of 0.9 m.
 */
const BACK_WALK: Omit<Course, "travel" | "home" | "yaw"> = {
  speed: WALK_SPEED, duration: 0.72,
  reach: 0.4, strike: 0.35, heel: 0.1, hold: 0, lift: -0.18, roll: 0.12, push: -0.55,
  swing: [[0.3, -0.13, 0.17, -0.2], [0.65, 0.2, 0.16, 0.2], [0.88, 0.36, 0.08, 0.3]], catch: 1,
};

// ---- directions ----------------------------------------------------------------------------------------------------

interface Direction {
  /** The travel off the facing (+ toward the left). */
  travel: number;
  walk: Turn & { course: Partial<Course>; width: number; tracks: number; feet: number };
  run: Turn & { course: Partial<Course>; width: number; tracks: number; feet: number };
}
/**
 * The left-hand directions: the turns of the hips, chest and soles toward the travel, the lean's swing, and the feet's
 * tracks (`tracks`: how far the line across the two homes turns, so the trailing foot crosses on its own track).
 */
const LEFT = {
  forwardLeft: {
    travel: EIGHTH,
    walk: { lean: EIGHTH, tilt: 1, hips: 0.3, chest: 0.1, feet: 0.45, width: 0.11, tracks: 0.45, sink: -0.012, course: {} },
    run: { lean: EIGHTH, tilt: 0.9, hips: 0.3, chest: 0.1, feet: 0.45, width: 0.095, tracks: 0.4, course: {} },
  },
  left: {
    travel: QUARTER,
    walk: {
      lean: QUARTER, tilt: 0.8, hips: 0.85, chest: 0.32, feet: 1, width: 0.15, tracks: 1.35, sink: -0.03,
      course: { strike: -0.12, duration: 0.7, reach: 0.3, lift: -0.2, roll: 0.1, push: 0.5 },
    },
    // The strafe's legs cross: the trailing foot lands crossed in front, further from its own hip, so the strafe
    // rides 6 mm under the sprint, leaves the floor sooner and claws back at 0.45; the knee still bends 15° or more at
    // its straightest.
    run: {
      lean: QUARTER, tilt: 0.6, hips: 0.85, chest: 0.32, feet: 1, width: 0.15, tracks: 1.35, sink: -0.006,
      course: { swing: RUN.gait.swing.map(([s, z, y, p]) => [s, z, y * 0.85, p] as const), catch: 0.45, lift: -0.1 },
    },
  },
  backLeft: {
    travel: Math.PI - EIGHTH,
    walk: { lean: -EIGHTH, tilt: 1, hips: -0.3, chest: -0.1, feet: -0.35, width: 0.11, tracks: -0.4, sink: -0.012, course: {} },
    run: { lean: -EIGHTH, tilt: 1, hips: -0.3, chest: -0.1, feet: -0.35, width: 0.1, tracks: -0.35, course: {} },
  },
} as const satisfies Record<string, Direction>;

/** A core gait (gait.ts) as a course's contact and swing: flat-footed under the weight. */
const ahead = ({ gait }: typeof WALK | typeof RUN): Omit<Course, "travel" | "home" | "yaw"> => {
  const { swing, reach, strike, heel, lift, roll, push, catch: claw, drop, speed, duration } = gait;
  return { speed, duration, reach, strike, heel, hold: 0, lift, roll, push, swing, catch: claw, drop };
};
/** Each left-hand and backward cycle's course and turned body, by clip id: what its start and stop lead in and out of. */
const PARTS = new Map<string, { path: Path; body: (u: number) => Frame }>();
/** A direction's cycle: its course on the floor and its body turned over it. */
function directed(id: string, travel: number, base: Omit<Course, "travel" | "home" | "yaw">, toeOut: number,
  turn: Direction["walk"], body: (u: number) => Frame): Clip {
  const path = course({ ...base, ...turn.course, travel, home: homes(turn.width, turn.tracks), yaw: soles(toeOut, turn.feet) });
  const posed = (u: number) => turned(body(u), turn);
  PARTS.set(id, { path, body: posed });
  return cycle(id, path, posed);
}

const left = {
  forwardLeft: [
    directed("person/walk-forward-left", LEFT.forwardLeft.travel, ahead(WALK), WALK.gait.toeOut, LEFT.forwardLeft.walk, walkBody),
    directed("person/run-forward-left", LEFT.forwardLeft.travel, ahead(RUN), RUN.gait.toeOut, LEFT.forwardLeft.run, u => runBody(u)),
  ],
  left: [
    directed("person/strafe-left-walk", LEFT.left.travel, ahead(WALK), WALK.gait.toeOut, LEFT.left.walk, walkBody),
    directed("person/strafe-left-run", LEFT.left.travel, ahead(RUN), RUN.gait.toeOut, LEFT.left.run, u => runBody(u)),
  ],
  backLeft: [
    directed("person/back-walk-left", LEFT.backLeft.travel, BACK_WALK, 0.12, LEFT.backLeft.walk, backWalkBody),
    directed("person/back-run-left", LEFT.backLeft.travel, BACK_RUN, 0.1, LEFT.backLeft.run, backRunBody),
  ],
};
const straightBack = { lean: 0, tilt: 1, hips: 0, chest: 0, feet: 0, width: 0.1, tracks: 0, course: {} };
const backWalk = directed("person/back-walk", Math.PI, BACK_WALK, 0.12, { ...straightBack, width: 0.12 }, backWalkBody);
const backRun = directed("person/back-run", Math.PI, BACK_RUN, 0.1, straightBack, backRunBody);

/** The right-hand mirror of a left-hand cycle, half a cycle on so its left foot lands at u = 0. */
const rightOf = (clip: Clip) => {
  const id = clip.id.replace("left", "right");
  return deriveClip(id, () => halfShifted(mirrored(clip.def, id)));
};

/** The two forward profiles use exactly the same contact/swing construction as the turned courses. */
for (const [clip, stride, body] of [[walk, WALK, walkBody], [run, RUN, runBody]] as const) {
  PARTS.set(clip.id, {
    path: course({ ...ahead(stride), travel: 0, home: homes(stride.gait.width, 0), yaw: soles(stride.gait.toeOut, 0) }),
    body,
  });
}
const PROFILES = [[walk, run], left.forwardLeft, left.left, left.backLeft, [backWalk, backRun]] as const;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const angleBetween = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
/** A swing landmark in its course's coordinates, without its separate outward bow. */
function swingAt(path: Path, s: number): readonly [along: number, height: number, pitch: number] {
  const c = path.course, foot = path.foot("L", path.duty + (1 - path.duty) * s);
  const h = c.home.L, bow = 1 + swingBow(c.travel) * Math.sin(Math.PI * s) / Math.hypot(...h);
  const along = (foot.at[0] - h[0] * bow) * Math.sin(c.travel) + (foot.at[2] - h[1] * bow) * Math.cos(c.travel);
  const pitch = toEuler(multiply(yawQuat(-c.yaw.L), fromEuler(foot.sole!)))[0];
  return [along, foot.at[1], pitch];
}
/** One rule for every intermediate angle: interpolate course parameters, then run the same course and leg bake. */
function directionAt(travel: number, mode: 0 | 1): Clip {
  const at = travel / EIGHTH, i = Math.min(PROFILES.length - 2, Math.floor(at)), t = at - i;
  const a = PARTS.get(PROFILES[i]![mode]!.id)!, b = PARTS.get(PROFILES[i + 1]![mode]!.id)!;
  const ac = a.path.course, bc = b.path.course;
  const tracks = angleBetween(Math.atan2(-ac.home.L[1], ac.home.L[0]), Math.atan2(-bc.home.L[1], bc.home.L[0]), t);
  // Where the home line follows the travel, an alternating crossover collapses both legs onto one track.
  // Use a leading/trailing side-step there: wider homes, shorter excursions and an earlier toe-off. The eighth
  // power smoothly concentrates the change at the degenerate alignment, not at a named direction or angle.
  const sideStep = Math.sin(travel - tracks) ** 8;
  // The brisk walk's feet travel far faster than the old walk's: its side-step takes shorter excursions and rolls longer
  // over the heel and ball, and the pelvis sinks lower in a lane a little wider, so no leg is stretched and the shins stay clear.
  const excursion = lerp(1, mode === 0 ? 0.6 : 0.75, sideStep), toeOff = lerp(1, mode === 0 ? 0.5 : 0.2, sideStep);
  const width = lerp(lerp(Math.hypot(...ac.home.L), Math.hypot(...bc.home.L), t), mode === 0 ? 0.36 : 0.3, sideStep);
  const scalar = (key: "speed" | "duration" | "reach" | "strike" | "heel" | "hold" | "lift" | "roll" | "push" | "catch" | "drop") =>
    lerp(ac[key] ?? 0, bc[key] ?? 0, t) * (key === "reach" || key === "lift" ? excursion : key === "heel" || key === "roll" ? toeOff : 1);
  const parameters: Course = {
    travel, home: homes(width, tracks),
    yaw: { L: angleBetween(ac.yaw.L, bc.yaw.L, t), R: angleBetween(ac.yaw.R, bc.yaw.R, t) },
    speed: scalar("speed"), duration: scalar("duration"), reach: scalar("reach"), strike: scalar("strike"),
    heel: scalar("heel"), hold: scalar("hold"), lift: scalar("lift"), roll: scalar("roll"), push: scalar("push"),
    catch: scalar("catch"), drop: scalar("drop"),
    swing: Array.from({ length: 9 }, (_, j) => {
      const s = (j + 1) / 10, x = swingAt(a.path, s), y = swingAt(b.path, s);
      return [s, lerp(x[0], y[0], t) * excursion, lerp(x[1], y[1], t), lerp(x[2], y[2], t)] as const;
    }),
  };
  let path = course(parameters);
  if (mode === 0) {
    // A walk keeps double support while shortening its side-step, instead of turning into a small running hop.
    parameters.duration = lerp(parameters.duration, parameters.duration * path.duty / 0.56, sideStep);
    path = course(parameters);
  }
  const body = (u: number): Frame => {
    const x = a.body(u), y = b.body(u);
    const frame = Object.fromEntries(Object.entries(x).map(([name, v]) => [
      name, v.map((value, k) => lerp(value, y[name]?.[k] ?? 0, t)) as Vec3,
    ]));
    // Level the head after interpolation, just as the authored turned profiles do.
    const posed = turned(frame, { lean: 0, tilt: 1, hips: 0, chest: 0 });
    const root = posed.$root!;
    // Room to flex into the wider stance; no ankle is stretched to reach it.
    return { ...posed, $root: [root[0], root[1] - (mode === 0 ? 0.07 : 0.035) * sideStep, root[2]] };
  };
  return cycle(`person/${mode === 0 ? "walk" : "run"}-left-${travel * 180 / Math.PI}`, path, body);
}
const BETWEEN = Array.from({ length: 4 }, (_, i) => [directionAt((i + 0.5) * EIGHTH, 0), directionAt((i + 0.5) * EIGHTH, 1)]);
const LEFT_FIELD: readonly (readonly Clip[])[] = [
  PROFILES[0], BETWEEN[0]!, PROFILES[1], BETWEEN[1]!, PROFILES[2], BETWEEN[2]!, PROFILES[3], BETWEEN[3]!, PROFILES[4],
];
/** Forward, then leftward around the facing in uniform 22.5° steps; each station has its walk and run. */
export const GAIT_FIELD: readonly (readonly Clip[])[] = [
  ...LEFT_FIELD, ...LEFT_FIELD.slice(1, -1).reverse().map(clips => clips.map(rightOf)),
];
export const DIRECTION_CLIPS: readonly Clip[] = GAIT_FIELD.slice(1).flat();
/** Each cycle's travel off the facing (radians, + left), also used by the review camera. */
export const TRAVEL: Readonly<Record<string, number>> = Object.fromEntries(GAIT_FIELD.flatMap((clips, i) =>
  clips.map(clip => [clip.id, (i <= 8 ? i : i - 16) * Math.PI / 8]),
));
