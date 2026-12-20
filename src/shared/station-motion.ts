// Station life: the small motion that makes a station read as a working place from the helm,
// machines doing their jobs, never anything turning for its own sake. Every pose and lamp here is a pure function of
// the shared server clock (seconds), so every client sees the same dish slew, the same lift and the same blink.
//
// A moving part is its own root in the `space-motion` pack (build/space/motion.ts), built in its structure's axes where
// it rests. Flight draws it as a standing receiver of its structure's baked sun field, casting nothing, so the bake
// stays right however it moves: a part whose sweep is small (`baked`) keeps its rest pose in that field
// (shared/standing-structures.ts `movers`), shading what it always shaded; one that travels is left out of it. Moving
// parts carry no collider: they are small, or stay inside their structure's solids.
import { add, axisAngle, normalize, rotate, sub, type Quat, type Vec3 } from "./flight";
import type { GLOW_COLORS } from "./fixtures";
import { FARADAY_SHAPE } from "./station-shape";
import { canisterDropPosition, canisterDropRadius } from "./landmarks/water-canister";
import { HOPPER_SPILL, HOPPER_TUMBLING } from "./landmarks/cracked-hopper";
import {
  DEPOT_SHAPES, DISH_SECONDARY, dishPoint, frameRadius, frameShare, launderLine, pourStream, WORKS_CHAIN, WORKS_DISH, WORKS_LADLE, YARD_CRANE, YARD_HOOP,
  YARD_RUNABOUT, YARD_WALKER,
} from "./depot-shape";

export const MOTION_PACK = "space-motion";
/** A moving part's root in the motion pack. */
export const motionRoot = (id: string) => `motion:${id}`;

/** Where a part stands now about its rest: turned `turn` about its `pivot`, then shifted `shift` (structure axes, metres); `level` scales its paint (a lamp's or window's light), 0 hides it. */
export interface PartPose { turn: Quat; shift: Vec3; level: number }
export interface MovingPart {
  id: string;
  /** Its standing structure (shared/standing-structures.ts id). */
  structure: string;
  pivot: Vec3;
  /** Its rest pose stays in its structure's sun field: it never moves far from it. */
  baked: boolean;
  pose(seconds: number): PartPose;
}
/**
 * A lamp drawn as a light point (no smaller than a few pixels however far, like the beacons'): at `at` in its
 * structure's axes (or riding `part`, in that part's rest axes), `size` metres, its catalogue `glow` (src/shared/fixtures.ts: its hue at its level) × `level(seconds)`.
 */
export interface MotionLamp { structure: string; part?: string; at: Vec3; size: number; glow: keyof typeof GLOW_COLORS; level(seconds: number): number }
/**
 * Many small light points along `path` (its structure's axes, or riding `part`), `count` of them, each `size` metres,
 * catalogue `glow` × `level(seconds)`: `flow`, blobs running down the path at `speed` m/s (molten iron in a stream);
 * `rise`, faint wisps lifting `speed` m/s up its structure's +y for `height` metres from points along it, wavering as
 * they go (heat over hot metal); `sparks`, short streaks thrown `speed` m/s from its first point in a cone about the
 * way to its second, each living `height` seconds (a weld's).
 */
export interface MotionSpray {
  structure: string; part?: string; kind: "flow" | "rise" | "sparks"; path: readonly Vec3[];
  count: number; size: number; glow: keyof typeof GLOW_COLORS; speed: number; height: number; level(seconds: number): number;
}

const REST: Quat = [0, 0, 0, 1];
const STILL: Vec3 = [0, 0, 0];
const DEG = Math.PI / 180;

// ---- clock shapes ------------------------------------------------------------------------------------------------

/** Hermite ease of `x` clamped to 0–1. */
export const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
/** Where `seconds` falls in a `period`, 0–period, shifted by `phase` seconds. */
export const within = (seconds: number, period: number, phase = 0) => (((seconds + phase) % period) + period) % period;
/** A lamp's flash: lit `on` seconds of every `period`, rising and falling over `edge` seconds (a filament, not a strobe). */
export function flash(seconds: number, period: number, on: number, phase = 0, edge = 0.08): number {
  const t = within(seconds, period, phase);
  return Math.min(ease(t / edge), ease((on - t) / edge));
}
/** An anti-collision strobe: two short white flashes a quarter second apart, every `period`. */
export const doubleFlash = (seconds: number, period: number, phase = 0) =>
  Math.max(flash(seconds, period, 0.07, phase, 0.02), flash(seconds, period, 0.07, phase - 0.28, 0.02));
/**
 * A travel along `stops` (each `[seconds into the cycle, value]`, the first at 0, the cycle `period` long, the value
 * wrapping to the first): eased between stops, held where two stops share a value.
 */
export function travel(seconds: number, period: number, stops: readonly (readonly [number, number])[], phase = 0): number {
  const t = within(seconds, period, phase);
  for (let k = stops.length - 1; k >= 0; k--) {
    const [at, value] = stops[k]!;
    if (t < at) continue;
    const [next, to] = k + 1 < stops.length ? stops[k + 1]! : [period, stops[0]![1]];
    return value + (to - value) * ease((t - at) / (next - at));
  }
  return stops[0]![1];
}
/** A steady hash of a string and a step, 0–1: the same everywhere. */
export function hashStep(id: string, step: number): number {
  let h = 2166136261 ^ step;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// ---- Faraday -----------------------------------------------------------------------------------------------------

const MAST_BASE = FARADAY_SHAPE.mast.center[1] - FARADAY_SHAPE.mast.half[1];
/**
 * Faraday's moving parts' places (build/space/faraday-spine.ts builds them there). The mast's two dishes, `at` their
 * height, `toward` the bearing their arm points (degrees, from +x toward +z), each slewing on its gimbal at the arm's
 * end (`mount` out) as it follows its relay; the red obstruction lamp over the whips. The freight lift on the spine's
 * north face carries a pod (`pod`, its half-size) from under the neck (`top`, the pod's middle) down to the cradle
 * boom (`bottom`), where the boom's trolley takes it out to the shipyard (`out`, z) and back.
 */
export const FARADAY_MOTION = {
  dishes: [{ at: MAST_BASE + 31, toward: -40, swing: 24, period: 150, phase: 0 }, { at: MAST_BASE + 44, toward: 150, swing: 18, period: 112, phase: 40 }],
  mount: 3.5,
  warning: [0, MAST_BASE + 55.5, 0] as Vec3,
  // `face`: the front of the lift's rails on the spine's north face.
  lift: { face: -FARADAY_SHAPE.spine.half[2] - 0.35, rails: 2.5, top: -69.9, bottom: -106.1, pod: [2.2, 2.0, 2.2] as Vec3, clamp: 0.4 },
  trolley: { deck: -108.1, out: -33 },
} as const;
/** The lift's pod middle's z off the spine's north face. */
export const LIFT_POD_Z = FARADAY_MOTION.lift.face - FARADAY_MOTION.lift.clamp - FARADAY_MOTION.lift.pod[2];
/** The lift's and the trolley's amber lamps where they rest, each on its housing (build/space/faraday-spine.ts): the lift's over its carriage, the trolley's on its deck's outer end. */
export const FREIGHT_LAMPS = {
  lift: [0, FARADAY_MOTION.lift.top + FARADAY_MOTION.lift.pod[1] + 0.45, FARADAY_MOTION.lift.face - 0.2] as Vec3,
  trolley: [0, FARADAY_MOTION.trolley.deck + 0.45, LIFT_POD_Z - FARADAY_MOTION.lift.pod[2] - 0.6] as Vec3,
} as const;
/**
 * The freight round, seconds into its cycle: the lift brings the pod down (0–22), hands it to the trolley (22–26), the
 * trolley runs it out to the cradle (26–46), waits while the fitters unload and reload it (46–64), brings it back
 * (64–84), the lift takes it (84–88) and carries it up (88–110) to wait under the neck (110–124).
 */
const FREIGHT = { period: 124, lift: [[0, 0], [22, 1], [88, 1], [110, 0]] as const, trolley: [[0, 0], [26, 0], [46, 1], [64, 1], [84, 0]] as const };
function freight(seconds: number): { lift: number; trolley: number } {
  const { lift } = FARADAY_MOTION;
  return {
    lift: (lift.bottom - lift.top) * travel(seconds, FREIGHT.period, FREIGHT.lift),
    trolley: (FARADAY_MOTION.trolley.out - LIFT_POD_Z) * travel(seconds, FREIGHT.period, FREIGHT.trolley),
  };
}
/** Whether the freight lift or its trolley is under way (their amber lamps turn while they move). */
function freightMoving(seconds: number): { lift: boolean; trolley: boolean } {
  const t = within(seconds, FREIGHT.period);
  return { lift: t < 22 || (t > 88 && t < 110), trolley: (t > 26 && t < 46) || (t > 64 && t < 84) };
}
/**
 * Homes whose lamps change on the wheel (build/space/faraday-wheel.ts picks them): a dark window whose lamp comes on
 * now and then, or a lit one that goes dark, each on its own few minutes' round.
 */
export const WHEEL_WINDOWS = { count: 18, period: 210 } as const;
/** A changing window's lamp: on or off through each `period` step by its hash, switching at its own moment in the step and easing over a second and a half. */
function windowLevel(id: string, seconds: number, litByDefault: boolean): number {
  const step = Math.floor(seconds / WHEEL_WINDOWS.period), into = seconds - step * WHEEL_WINDOWS.period;
  const on = (k: number) => (hashStep(id, k) < (litByDefault ? 0.7 : 0.35) ? 1 : 0);
  const at = hashStep(id, -1) * WHEEL_WINDOWS.period * 0.8, before = on(step - 1);
  return into < at ? before : before + (on(step) - before) * ease((into - at) / 1.5);
}

const FARADAY = "station:FARADAY";
const up: Vec3 = [0, 1, 0];
const faradayParts: MovingPart[] = [
  ...FARADAY_MOTION.dishes.map(({ at, toward, swing, period, phase }, k): MovingPart => ({
    id: `faraday:mast-dish-${k}`, structure: FARADAY, baked: false,
    pivot: [FARADAY_MOTION.mount * Math.cos(toward * DEG), at, FARADAY_MOTION.mount * Math.sin(toward * DEG)],
    // A slow slew one way, a hold on the relay, and back: never a constant spin.
    pose: seconds => ({ turn: axisAngle(up, swing * DEG * (travel(seconds, period, [[0, -1], [period * 0.42, 1], [period * 0.5, 1], [period * 0.92, -1]], phase))), shift: STILL, level: 1 }),
  })),
  { id: "faraday:warning-lamp", structure: FARADAY, baked: false, pivot: FARADAY_MOTION.warning, pose: seconds => ({ turn: REST, shift: STILL, level: 0.12 + 0.88 * flash(seconds, 2, 0.9, 0, 0.18) }) },
  { id: "faraday:lift", structure: FARADAY, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [0, freight(seconds).lift, 0], level: 1 }) },
  { id: "faraday:trolley", structure: FARADAY, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [0, 0, freight(seconds).trolley], level: 1 }) },
  {
    id: "faraday:pod", structure: FARADAY, baked: false, pivot: STILL,
    pose: seconds => { const { lift, trolley } = freight(seconds); return { turn: REST, shift: [0, lift, trolley], level: 1 }; },
  },
  ...Array.from({ length: WHEEL_WINDOWS.count }, (_, k): MovingPart => ({
    id: `faraday:window-${k}`, structure: FARADAY, baked: false, pivot: STILL,
    pose: seconds => ({ turn: REST, shift: STILL, level: windowLevel(`faraday:window-${k}`, seconds, k % 2 === 1) }),
  })),
];

const faradayLamps: MotionLamp[] = [
  // The obstruction lamp over the mast's whips, a slow red filament flash.
  { structure: FARADAY, at: FARADAY_MOTION.warning, size: 2.6, glow: "obstructionRed", level: seconds => flash(seconds, 2, 0.9, 0, 0.18) },
  // Anti-collision strobes at the wheel's four quarters and under the reactor, flashing together.
  ...[0, 90, 180, 270].map((d): MotionLamp => ({
    structure: FARADAY, at: [265 * Math.cos(d * DEG), 0, 265 * Math.sin(d * DEG)], size: 3.2, glow: "strobe", level: seconds => doubleFlash(seconds, 2.6),
  })),
  { structure: FARADAY, at: [0, FARADAY_SHAPE.reactor.center[1] - FARADAY_SHAPE.reactor.half[1] - 0.6, 0], size: 3.2, glow: "strobe", level: seconds => doubleFlash(seconds, 2.6) },
  // Steady position lamps at the solar boom's tips: red west, green east.
  { structure: FARADAY, at: [-FARADAY_SHAPE.solarBoom.half[0] - 0.6, FARADAY_SHAPE.solarBoom.center[1], 0], size: 2.2, glow: "boomRed", level: () => 1 },
  { structure: FARADAY, at: [FARADAY_SHAPE.solarBoom.half[0] + 0.6, FARADAY_SHAPE.solarBoom.center[1], 0], size: 2.2, glow: "boomGreen", level: () => 1 },
  // The free collars' landing lines run a pulse out from the mast to the collar, then its clamp lamps answer.
  ...[0, 2, 3, 5, 7].flatMap(k => collarChase(k)),
  // The freight lift's and trolley's amber lamps turn while they move.
  { structure: FARADAY, part: "faraday:lift", at: FREIGHT_LAMPS.lift, size: 0.7, glow: "freightAmber", level: seconds => (freightMoving(seconds).lift ? flash(seconds, 1.1, 0.5, 0, 0.12) : 0) },
  { structure: FARADAY, part: "faraday:trolley", at: FREIGHT_LAMPS.trolley, size: 0.7, glow: "freightAmber", level: seconds => (freightMoving(seconds).trolley ? flash(seconds, 1.1, 0.5, 0.4, 0.12) : 0) },
];
/** A free collar's approach: its landing line's bollards lit in turn outward, then its four clamp lamps together. */
function collarChase(k: number): MotionLamp[] {
  const collar = FARADAY_SHAPE.collars[k]!, [cx, , cz] = collar.center, a = Math.atan2(cz, cx), out = [Math.cos(a), Math.sin(a)] as const;
  const top = FARADAY_SHAPE.dockDeck.center[1] + FARADAY_SHAPE.dockDeck.half[1], r0 = Math.hypot(cx, cz) - collar.radius - 4.6;
  const bollards: number[] = [];
  for (let r = r0 - 1.5; r > 22; r -= 3) bollards.push(r);
  bollards.reverse();
  const period = 3.2, phase = k * 0.45, lamps: MotionLamp[] = bollards.map((r, i): MotionLamp => ({
    structure: FARADAY, at: [r * out[0] - 0.9 * out[1], top + 0.75, r * out[1] + 0.9 * out[0]], size: 0.95, glow: "collarAmber",
    level: seconds => flash(seconds, period, 0.34, phase - i * 0.22, 0.08),
  }));
  for (let c = 0; c < 4; c++) {
    const ca = a + (c * 90 + 45) * DEG, r1 = collar.radius + 2.6 - 0.2;
    lamps.push({ structure: FARADAY, at: [cx + r1 * Math.cos(ca), top + 0.65, cz + r1 * Math.sin(ca)], size: 1.1, glow: "collarAmber",
      level: seconds => flash(seconds, period, 0.5, phase - bollards.length * 0.22, 0.1) });
  }
  return lamps;
}

// ---- Gantry Works ------------------------------------------------------------------------------------------------

const WORKS = "station:GANTRY_WORKS";
/**
 * The Works' moving parts (build/space/depot-works.ts worksMovers builds them where they rest): the sun furnace's dish
 * trimming on its trunnions after the sun, `trim` degrees at most; each ladle tipping back `tip` degrees off its pour,
 * a round every `period` seconds; the casting chains stepping a mould on (WORKS_CHAIN.pitch) each round; the stacking
 * crane's trolley working along its bridge.
 */
export const WORKS_MOTION = { trim: 0.6, tip: 8, period: 24 } as const;
/**
 * The pour's round, seconds into it: the ladle tips forward (0–2.5) and pours (2.5–19), filling the mould under its
 * spout, and tips back (19–21.5); the chain into the hall steps a mould (`hall`, 20.6–21.6), then the chain under the
 * pour (`run`, 21.6–22.8), its last mould onto the emptied turntable, which turns it to the hall (`table`, 22.8–24),
 * so every mould stands where the next one stood as the round ends.
 */
function pourRound(seconds: number): { tip: number; stream: number; fill: number; hall: number; run: number; table: number } {
  const t = within(seconds, WORKS_MOTION.period), step = (from: number, span: number) => ease((t - from) / span);
  return {
    tip: travel(seconds, WORKS_MOTION.period, [[0, 1], [2.5, 0], [19, 0], [21.5, 1]]),
    stream: Math.min(ease((t - 2.2) / 0.4), ease((19.4 - t) / 0.5)),
    fill: t < 2.5 ? 0 : step(2.5, 14), hall: step(20.6, 1), run: step(21.6, 1.2), table: step(22.8, 1.2),
  };
}
/** The crane trolley's round along its bridge (z): out to a bay, a stop while it lifts, across to the far bay, a stop, and home. */
const CRANE_ROUND = { period: 46, stops: [[0, 0], [8, 12], [18, 12], [32, -10], [40, -10]] as const };
const WORKS_CRANE_X = DEPOT_SHAPES.WORKS.boxes.find(b => b.name === "ingot-crane")!.center[0];
const trunnions: Vec3 = [Math.cos(WORKS_DISH.yaw), 0, -Math.sin(WORKS_DISH.yaw)];
const SIDES = [["north", -1], ["south", 1]] as const;
const worksParts: MovingPart[] = [
  // Hunting after the sun: a small step one way, a hold, a step back past it, a hold.
  {
    id: "works:dish", structure: WORKS, baked: true, pivot: [...WORKS_DISH.pivot],
    pose: seconds => ({ turn: axisAngle(trunnions, WORKS_MOTION.trim * DEG * travel(seconds, 64, [[0, 0], [4, 1], [24, 1], [28, -0.7], [48, -0.7], [52, 0]])), shift: STILL, level: 1 }),
  },
  ...SIDES.flatMap(([side, s]): MovingPart[] => {
    const z = s * WORKS_LADLE.z, { first, pitch, turn } = WORKS_CHAIN, onward = (seconds: number): Vec3 => [pourRound(seconds).run * pitch, 0, 0];
    const last = first + (Math.round((turn - first) / pitch) - 1) * pitch;
    return [
      { id: `works:ladle-${side}`, structure: WORKS, baked: true, pivot: [WORKS_LADLE.x, WORKS_LADLE.y, z], pose: seconds => ({ turn: axisAngle([0, 0, 1], WORKS_MOTION.tip * DEG * pourRound(seconds).tip), shift: STILL, level: 1 }) },
      { id: `works:stream-${side}`, structure: WORKS, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: STILL, level: pourRound(seconds).stream }) },
      { id: `works:run-${side}`, structure: WORKS, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: onward(seconds), level: 1 }) },
      { id: `works:fill-${side}`, structure: WORKS, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: onward(seconds), level: pourRound(seconds).fill }) },
      {
        id: `works:arrive-${side}`, structure: WORKS, baked: false, pivot: [last, -8.9, z],
        pose: seconds => ({ turn: axisAngle(up, s * 90 * DEG * pourRound(seconds).table), shift: onward(seconds), level: 1 }),
      },
      { id: `works:turn-${side}`, structure: WORKS, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [0, 0, -s * pourRound(seconds).hall * pitch], level: 1 }) },
    ];
  }),
  { id: "works:crane-trolley", structure: WORKS, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [0, 0, travel(seconds, CRANE_ROUND.period, CRANE_ROUND.stops)], level: 1 }) },
];
const worksLamps: MotionLamp[] = [
  // The obstruction lamp on the secondary's crown, riding the dish.
  { structure: WORKS, part: "works:dish", at: [...dishPoint([0, DISH_SECONDARY + 2.9, 0])], size: 2.2, glow: "obstructionRed", level: seconds => flash(seconds, 2.4, 1, 0.6, 0.2) },
  // Where the stream meets the iron the glow swells and settles as the mould fills.
  ...SIDES.map(([, s]): MotionLamp => {
    const landing = pourStream(s * WORKS_LADLE.z).at(-1)!;
    return { structure: WORKS, at: [landing[0], landing[1] + 0.4, landing[2]], size: 3.4, glow: "moltenLanding",
      level: seconds => pourRound(seconds).stream * (0.75 + 0.15 * Math.sin(seconds * 4.1 + s) + 0.1 * Math.sin(seconds * 9.7)) };
  }),
  // The crane trolley's amber lamp turns while it runs.
  { structure: WORKS, part: "works:crane-trolley", at: [WORKS_CRANE_X, 9.6, 0], size: 0.6, glow: "freightAmber",
    level: seconds => { const t = within(seconds, CRANE_ROUND.period); return t < 8 || (t > 18 && t < 32) || t > 40 ? flash(seconds, 1.1, 0.5, 0, 0.12) : 0; } },
];
const worksSprays: MotionSpray[] = SIDES.flatMap(([, s]): MotionSpray[] => {
  const z = s * WORKS_LADLE.z, { from, to } = launderLine(z), { pour, turn } = WORKS_CHAIN;
  return [
    // Iron running down the stream while the ladle pours, and steadily down the launder and its fall into the ladle.
    { structure: WORKS, kind: "flow", path: pourStream(z).map((p): Vec3 => [...p]), count: 9, size: 0.75, glow: "moltenStream", speed: 5.5, height: 0, level: seconds => pourRound(seconds).stream },
    { structure: WORKS, kind: "flow", path: [[from[0], from[1] - 0.1, from[2]], [to[0], to[1] - 0.1, to[2]]], count: 6, size: 0.45, glow: "moltenStream", speed: 2.5, height: 0, level: () => 1 },
    { structure: WORKS, kind: "flow", path: [[to[0] + 0.2, to[1] - 0.45, z], [to[0] + 0.15, -0.3, z]], count: 3, size: 0.4, glow: "moltenStream", speed: 4, height: 0, level: () => 1 },
    // Heat lifting off the filled moulds past the pour and off the ladle's mouth.
    { structure: WORKS, kind: "rise", path: [[pour + 1, -8.2, z], [turn - 1, -8.2, z]], count: 10, size: 2.2, glow: "heatHaze", speed: 0.9, height: 4, level: () => 1 },
    { structure: WORKS, kind: "rise", path: [[WORKS_LADLE.x + 0.5, 0.5, z], [WORKS_LADLE.x + 4, 0.5, z]], count: 5, size: 2.8, glow: "heatHaze", speed: 1.1, height: 5, level: () => 1 },
  ];
});

// ---- Ellis Yard --------------------------------------------------------------------------------------------------

const YARD = "station:ELLIS_YARD";
const HOOP_INNER = YARD_HOOP.radius - YARD_HOOP.depth / 2, HOOP_CENTER: Vec3 = [...YARD_HOOP.center];
const SEAM = YARD_RUNABOUT.from + YARD_RUNABOUT.plated * (YARD_RUNABOUT.to - YARD_RUNABOUT.from);
const FIT = SEAM + 2.65;
/**
 * The Yard's moving parts' places (build/space/depot-yard.ts yardMovers builds them where they rest). The slip crane's
 * trolley rests at `fit` (x) with its hook down and the plate it slings laid in place on the hull, the next course
 * (`course` long) forward of her plated stern's `seam`; it carries the plate `lift` up and east to `east`, and back.
 * Its amber lamp stands on its deck at `lamp`. The hoop's crown trolley swings `swing` degrees either side of the
 * crown, its hook drawn `lift` up the radius to travel and `settle` up at the side stops; its amber lamp under it at
 * `lamp`. The hangar hoist draws its hook `lift` up off the hull frame. The spacewalker works `steps` stops `step`
 * degrees apart back round the hoop from YARD_WALKER.degrees.
 */
export const YARD_MOTION = {
  crane: { seam: SEAM, course: 5.2, fit: FIT, east: 40.5, lift: 3, lamp: [FIT + 2.1, YARD_CRANE.beam + 0.5, -1.2] as Vec3 },
  hoop: { swing: 12, lift: 3.2, settle: 1, lamp: [YARD_HOOP.center[0] + 2.4, YARD_HOOP.center[1] + HOOP_INNER - 4.85, YARD_HOOP.center[2] - 1.6] as Vec3 },
  hangar: { lift: 3.2 },
  walker: { step: 8, steps: 3 },
} as const;
/** A suited figure's axes where it rests: its feet `at`, `x` across it, `y` feet to head, `z` the way it faces its work. */
export interface FigureFrame { at: Vec3; x: Vec3; y: Vec3; z: Vec3 }
/** Where a point in a figure's own axes stands in its structure's. */
export const figurePoint = ({ at, x, y, z }: FigureFrame, p: Vec3): Vec3 => [0, 1, 2].map(k => at[k]! + x[k]! * p[0] + y[k]! * p[1] + z[k]! * p[2]) as Vec3;
/** The tip of a welder's torch in its figure's axes. */
export const TORCH: Vec3 = [0.08, 0.82, 0.72];
/**
 * The Yard's two welders: the spacewalker on the hoop's east face, feet to head out along the ring's radius, facing
 * the face (YARD_WALKER); and the fitter laid along the slip hull's plated stern, head aft, facing her skin, torch on
 * the seam where the crane sets the next plate.
 */
export const YARD_FIGURES: { walker: FigureFrame; fitter: FigureFrame } = (() => {
  const H = YARD_HOOP, t = YARD_WALKER.degrees * DEG, c = Math.cos(t), s = Math.sin(t), r = H.radius - 1.1, F = YARD_RUNABOUT;
  const skin = F.center[1] + frameRadius(F, frameShare(F, SEAM)) + 0.08, tip: Vec3 = [SEAM - 0.05, skin + 0.12, 0.5];
  return {
    walker: { at: [H.center[0] + H.width / 2 + 0.3 + YARD_WALKER.out, H.center[1] + r * c, H.center[2] + r * s], x: [0, -s, c], y: [0, c, s], z: [-1, 0, 0] },
    fitter: { at: [tip[0] + TORCH[1], tip[1] + TORCH[2], tip[2] - TORCH[0]], x: [0, 0, 1], y: [-1, 0, 0], z: [0, -1, 0] },
  };
})();
/**
 * The slip crane's round, seconds into it: held at the east end with the plate up (0–8), across to the fit (8–20),
 * lowered onto her (20–26), held while the fitter tacks the seam (`weld`), raised (46–52) and back east (52–64).
 */
const SLIP_ROUND = {
  period: 64, x: [[0, 1], [8, 1], [20, 0], [52, 0]] as const, lift: [[0, 1], [20, 1], [26, 0], [46, 0], [52, 1]] as const, weld: [[27.5, 44.5]] as const,
};
function slipCrane(seconds: number): Vec3 {
  const { crane } = YARD_MOTION;
  return [(crane.east - crane.fit) * travel(seconds, SLIP_ROUND.period, SLIP_ROUND.x), crane.lift * travel(seconds, SLIP_ROUND.period, SLIP_ROUND.lift), 0];
}
/**
 * The hoop crane's round: the crown trolley holds over her spine with its hook down (0–12), draws it up and runs
 * round toward her south flank (12–30), sets it down to its side stop and holds (31–47), draws it up and runs across
 * the crown to the north flank (47–75), holds there (75–87), and comes home and sets its hook down again (87–110).
 */
const HOOP_ROUND = (() => {
  const { lift: up, settle } = YARD_MOTION.hoop;
  return {
    period: 112, turn: [[0, 0], [18, 0], [30, 1], [52, 1], [70, -1], [92, -1], [104, 0]] as const,
    lift: [[0, 0], [12, 0], [17, up], [31, up], [35, settle], [47, settle], [51, up], [71, up], [75, settle], [87, settle], [91, up], [105, up], [110, 0]] as const,
  };
})();
function hoopCrane(seconds: number): { turn: Quat; out: Vec3 } {
  const a = YARD_MOTION.hoop.swing * DEG * travel(seconds, HOOP_ROUND.period, HOOP_ROUND.turn), lift = travel(seconds, HOOP_ROUND.period, HOOP_ROUND.lift);
  return { turn: axisAngle([1, 0, 0], a), out: [0, lift * Math.cos(a), lift * Math.sin(a)] };
}
/** The spacewalker's round: a weld at each stop, a move hand over hand back round the hoop to the next, and a long pull home. */
const WALK_ROUND = {
  period: 130, stops: [[0, 0], [16, 0], [26, 1], [42, 1], [52, 2], [68, 2], [78, 3], [94, 3]] as const,
  weld: [[1.5, 14.5], [27.5, 40.5], [53.5, 66.5], [79.5, 92.5]] as const,
};
const walkerTurn = (seconds: number) => axisAngle([1, 0, 0], -YARD_MOTION.walker.step * DEG * travel(seconds, WALK_ROUND.period, WALK_ROUND.stops));
/** The hangar hoist's round, phased off the others: its hook down at her spine, drawn up (18–25), held, let down (42–49). */
const HOIST_ROUND = { period: 58, phase: 20, lift: [[0, 0], [18, 0], [25, 1], [42, 1], [49, 0]] as const };
/**
 * A welding arc struck through `spans` of its round (`t` seconds into it): laid in beads of a few seconds, now and then
 * one left unstruck while the welder shifts, flickering every fifteenth of a second by its hash; 0 while out.
 */
function weldArc(id: string, seconds: number, t: number, spans: readonly (readonly [number, number])[]): number {
  if (!spans.some(([a, b]) => t > a && t < b) || hashStep(`${id}:bead`, Math.floor(seconds / 2.3)) < 0.25) return 0;
  const f = hashStep(id, Math.floor(seconds * 15));
  return f < 0.08 ? 0.15 : 0.5 + 0.5 * f;
}
const walkerArc = (seconds: number) => weldArc("yard:walker", seconds, within(seconds, WALK_ROUND.period), WALK_ROUND.weld);
const seamArc = (seconds: number) => weldArc("yard:seam", seconds, within(seconds, SLIP_ROUND.period), SLIP_ROUND.weld);
const yardParts: MovingPart[] = [
  { id: "yard:crane-trolley", structure: YARD, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [slipCrane(seconds)[0], 0, 0], level: 1 }) },
  { id: "yard:crane-floods", structure: YARD, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: [slipCrane(seconds)[0], 0, 0], level: 1 }) },
  { id: "yard:crane-hook", structure: YARD, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: slipCrane(seconds), level: 1 }) },
  { id: "yard:hoop-trolley", structure: YARD, baked: false, pivot: HOOP_CENTER, pose: seconds => ({ turn: hoopCrane(seconds).turn, shift: STILL, level: 1 }) },
  { id: "yard:hoop-hook", structure: YARD, baked: false, pivot: HOOP_CENTER, pose: seconds => { const { turn, out } = hoopCrane(seconds); return { turn, shift: out, level: 1 }; } },
  {
    id: "yard:hangar-hook", structure: YARD, baked: false, pivot: STILL,
    pose: seconds => ({ turn: REST, shift: [0, YARD_MOTION.hangar.lift * travel(seconds, HOIST_ROUND.period, HOIST_ROUND.lift, HOIST_ROUND.phase), 0], level: 1 }),
  },
  { id: "yard:walker", structure: YARD, baked: false, pivot: HOOP_CENTER, pose: seconds => ({ turn: walkerTurn(seconds), shift: STILL, level: 1 }) },
  { id: "yard:walker-arc", structure: YARD, baked: false, pivot: HOOP_CENTER, pose: seconds => ({ turn: walkerTurn(seconds), shift: STILL, level: walkerArc(seconds) }) },
  { id: "yard:seam-arc", structure: YARD, baked: false, pivot: STILL, pose: seconds => ({ turn: REST, shift: STILL, level: seamArc(seconds) }) },
];
const yardLamps: MotionLamp[] = [
  // The cranes' amber lamps turn while they run or hoist.
  {
    structure: YARD, part: "yard:crane-trolley", at: YARD_MOTION.crane.lamp, size: 0.7, glow: "freightAmber",
    level: seconds => { const t = within(seconds, SLIP_ROUND.period); return (t > 8 && t < 26) || t > 46 ? flash(seconds, 1.1, 0.5, 0, 0.12) : 0; },
  },
  {
    structure: YARD, part: "yard:hoop-trolley", at: YARD_MOTION.hoop.lamp, size: 0.7, glow: "freightAmber",
    level: seconds => { const t = within(seconds, HOOP_ROUND.period); return (t > 12 && t < 35) || (t > 47 && t < 75) || (t > 87 && t < 110) ? flash(seconds, 1.1, 0.5, 0.5, 0.12) : 0; },
  },
  // The welding arcs, blue-white and never steady.
  { structure: YARD, part: "yard:walker", at: figurePoint(YARD_FIGURES.walker, TORCH), size: 0.45, glow: "weldArc", level: walkerArc },
  { structure: YARD, at: figurePoint(YARD_FIGURES.fitter, TORCH), size: 0.45, glow: "weldArc", level: seamArc },
];
/** Sparks thrown off the work from a welder's torch, back out from the surface it faces. */
const sparksOff = (frame: FigureFrame, part: string | undefined, level: (seconds: number) => number): MotionSpray => ({
  structure: YARD, ...(part ? { part } : {}), kind: "sparks", path: [figurePoint(frame, TORCH), figurePoint(frame, [TORCH[0] + 0.3, TORCH[1] - 0.2, TORCH[2] - 1])],
  count: 26, size: 0.05, glow: "collarAmber", speed: 3.2, height: 0.7, level: seconds => (level(seconds) > 0 ? 1 : 0),
});
const yardSprays: MotionSpray[] = [sparksOff(YARD_FIGURES.walker, "yard:walker", walkerArc), sparksOff(YARD_FIGURES.fitter, undefined, seamArc)];

// ---- Landmarks ---------------------------------------------------------------------------------------------------

/**
 * The landmarks' loose pieces and last lamps (build/space/landmarks/ builds each piece where it rests, in its landmark's
 * own axes before poi.scale). Loose pieces tumble (`tumble`) where they lie clear of their neighbours, and stay jammed
 * where they touch: the telescope's displaced primary, the stern's brass fittings leading Moonward, the ring's
 * drifted shell fragments and the hopper's spilled scrap `hopperTumbling` (of its HOPPER_SPILL) about axes of their
 * own, the canister's first big ice drops `canisterSpinning` (of `canisterDrops`) about their long axes. The
 * greenhouse's slack tether sways about the line between its ends.
 */
export const LANDMARK_MOTION = {
  hopperTumbling: HOPPER_TUMBLING,
  telescopeMirror: [-22, -12, -37] as Vec3,
  sternFittings: Array.from({ length: 5 }, (_, k): Vec3 => [8 - k * 3, -10 + k * 5, 26 + k * 12]),
  ringFragments: Array.from({ length: 6 }, (_, i): Vec3 => [96 + i * 10, -25 - i * 6, 10 + i * 6]),
  canisterDrops: Array.from({ length: 7 }, (_, i) => canisterDropPosition(i)),
  canisterSpinning: [0, 1, 3, 6] as readonly number[],
  tether: { from: [15, -11, 0] as Vec3, to: [38, -18, 0] as Vec3 },
} as const;
const HOPPER = "site:GANTRY_SPILLED_HOPPER", TELESCOPE = "site:KESTREL_TELESCOPE", STERN = "site:KESTREL_ENGINE_SOCKETS";
const RING = "site:TRANSFER_LIFEBOATS", CANISTER = "site:TRANSFER_WATER_CANISTER", GREENHOUSE = "site:ELLIS_GREENHOUSE";
const SPOIL = "site:GANTRY_SPOIL_STACKS", SNARE = "site:OUTER_SATELLITE_SNARE";
/**
 * A loose piece `size` metres across as it stands (after its landmark's scale) turning at a steady rate about its own
 * fixed axis (`axis`, or one of its id's hash), the booster's breakup's way (content/ellis-approach.ts): slower the
 * bigger it is, each its own rate and sense.
 */
function tumble(id: string, structure: string, pivot: Vec3, size: number, axis?: Vec3): MovingPart {
  const z = hashStep(id, 1) * 2 - 1, a = hashStep(id, 2) * 2 * Math.PI, ring = Math.sqrt(1 - z * z);
  const spin = axis ?? [ring * Math.cos(a), z, ring * Math.sin(a)];
  const rate = (0.08 + 0.17 * hashStep(id, 3)) / Math.sqrt(size) * (hashStep(id, 4) < 0.5 ? -1 : 1), period = 2 * Math.PI / Math.abs(rate);
  return { id, structure, pivot, baked: false, pose: seconds => ({ turn: axisAngle(spin, rate * within(seconds, period, hashStep(id, 5) * period)), shift: STILL, level: 1 }) };
}
const { tether } = LANDMARK_MOTION, chordAxis = normalize(sub(tether.to, tether.from));
const landmarkParts: MovingPart[] = [
  ...LANDMARK_MOTION.hopperTumbling.map(i => tumble(`hopper:scrap-${i}`, HOPPER, HOPPER_SPILL[i]!.at, 2 * HOPPER_SPILL[i]!.size)),
  tumble("telescope:primary", TELESCOPE, LANDMARK_MOTION.telescopeMirror, 3 * 19.4),
  ...LANDMARK_MOTION.sternFittings.map((at, k) => tumble(`stern:fitting-${k}`, STERN, at, 2.5 * 7.8)),
  ...LANDMARK_MOTION.ringFragments.map((at, i) => tumble(`ring:fragment-${i}`, RING, at, 5 + i % 3 * 2)),
  ...LANDMARK_MOTION.canisterSpinning.map(i => tumble(`canister:drop-${i}`, CANISTER, LANDMARK_MOTION.canisterDrops[i]!, 2 * canisterDropRadius(i), [0, 0, 1])),
  // Slack between the greenhouse and the cold tug's arm, swinging slowly through its sag as the two drift on it.
  { id: "greenhouse:tether", structure: GREENHOUSE, baked: false, pivot: tether.from,
    pose: seconds => ({ turn: axisAngle(chordAxis, 22 * DEG * Math.sin(2 * Math.PI * within(seconds, 46) / 46)), shift: STILL, level: 1 }) },
];
/** Where build/space/landmarks/spoil-stacks.ts parks the exhausted loader: built about `from`, turned `turn` and set at `to`. */
export const LOADER_PARK = { from: [14, -24, 37] as Vec3, turn: [0, 0.5372996, 0, 0.8433914] as Quat, to: [-4, -16, 91] as Vec3 } as const;
const landmarkLamps: MotionLamp[] = [
  // The tended greenhouse's docking lamp on its aft collar's rim, a slow warm filament flash.
  { structure: GREENHOUSE, at: [0, 4, -26.7], size: 0.8, glow: "collarAmber", level: seconds => flash(seconds, 4, 1.3, 0, 0.4) },
  // Dead things keep one faint sign of life: the exhausted loader's fault lamp on its antenna, a brief dim red blink.
  { structure: SPOIL, at: add(LOADER_PARK.to, rotate(LOADER_PARK.turn, sub([11, -11.5, 30.8], LOADER_PARK.from))), size: 0.5, glow: "spoilRed", level: seconds => 0.7 * flash(seconds, 5, 0.45, 0, 0.15) },
  // And the first-generation sphere's beacon at the snare, still pinging on its last power, a slow fading white flash.
  { structure: SNARE, at: [-39, 42.6, 30], size: 1.3, glow: "snareStrobe", level: seconds => 0.8 * flash(seconds, 7, 0.9, 0, 0.45) },
];

// ---- the registry ------------------------------------------------------------------------------------------------

export const MOVING_PARTS: readonly MovingPart[] = [...faradayParts, ...worksParts, ...yardParts, ...landmarkParts];
export const MOTION_LAMPS: readonly MotionLamp[] = [...faradayLamps, ...worksLamps, ...yardLamps, ...landmarkLamps];
export const MOTION_SPRAYS: readonly MotionSpray[] = [...worksSprays, ...yardSprays];
/** Each structure's moving parts whose rest pose stays in its sun field. */
export const bakedMovers = (structure: string) => MOVING_PARTS.filter(part => part.structure === structure && part.baked).map(part => motionRoot(part.id));
