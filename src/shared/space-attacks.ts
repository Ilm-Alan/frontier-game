// A space enemy's special (content SpaceSignature): the fixed volumes it warns of, built of the two shapes a pilot learns
// to read, a sphere and a corridor, laid where its target's course takes it, and the windup a pilot needs to clear one.
import type { SpaceSignature } from "./content";
import {
  add, cross, dot, length, normalize, restingState, scale, steerToward, stepFlight, sub,
  type FlightInput, type FlightState, type FlightStats, type FlightWorld, type Vec3,
} from "./flight";
import type { SpaceVolume } from "./protocol/space";
import { crossesBoundary, withinBoundary } from "./space-boundary";

/** A ship's course: where it will be `seconds` on if its pilot changes nothing. */
export type Course = (seconds: number) => Vec3;
/** The course of a ship at `position` holding `velocity`. */
export const straightCourse = (position: Vec3, velocity: Vec3): Course => seconds => add(position, scale(velocity, seconds));
/** The longest stretch of a course flown in one step (s), so each step looks only at the solids near it. */
const COURSE_STEP = 0.25;
/** The controls that hold `state`'s turn: each turn rate as its share of the hull's, no throttle key. */
export const heldInput = (state: FlightState, stats: FlightStats): FlightInput => ({
  pitch: state.spin[0] / stats.pitchRate, yaw: state.spin[1] / stats.yawRate, roll: state.spin[2] / stats.rollRate,
  throttleUp: false, throttleDown: false,
});
/**
 * The course of a ship in `state`, the flight the shard has taken: the flight model carried on from it, the throttle
 * where it is set and each turn rate held, round `world`'s solids. A ship turning turns on, one flying straight flies
 * on. Times asked in rising order are flown once.
 */
export function heldCourse(state: FlightState, stats: FlightStats, world: FlightWorld): Course {
  const input = heldInput(state, stats);
  let flown = 0, at = state;
  return seconds => {
    if (seconds < flown) { flown = 0; at = state; }
    while (flown < seconds) {
      const step = Math.min(COURSE_STEP, seconds - flown);
      at = stepFlight(at, input, stats, step, world).state;
      flown += step;
    }
    return [...at.position];
  };
}

/** A warned volume meets a ship's current sphere; no launch-time hit commitment or projected-screen geometry. */
export function spaceAttackContains(volume: SpaceVolume, position: Vec3, shipRadius = 0): boolean {
  return volume.shape === "CORRIDOR" ? crossesBoundary(volume.from, volume.to, position, shipRadius, volume.radius)
    : withinBoundary(position, volume.center, volume.radius, shipRadius);
}
/** Where a volume's discharge comes from, for cover: a corridor's caster end, a sphere's centre. */
export const volumeSource = (volume: SpaceVolume): Vec3 => volume.shape === "CORRIDOR" ? volume.from : volume.center;

/** A barrage's spheres stand at least this many radii apart along their line, so a pilot can see each and weave between. */
const BARRAGE_SPACING = 2.2;

/** The volume of a cast meant for its target: a sweep's middle corridor, any other special's first. */
const meant = (signature: SpaceSignature) => signature.kind === "SWEEP" ? ((signature.count ?? 1) - 1) >> 1 : 0;
/**
 * Where `signature` is aimed at a target on `course`: where the course has it as the volume meant for it discharges.
 * An enemy casts only a special whose reach takes that point in.
 */
export const signatureAim = (signature: SpaceSignature, course: Course): Vec3 =>
  course(signature.windup + meant(signature) * (signature.stagger ?? 0));
/**
 * The volumes `signature` warns of, cast at server ms `now` by a caster at `caster` facing `nose`, at a target on
 * `course`; the first discharges `windup` seconds on, the rest `stagger` seconds apart. They are laid by its aim
 * (`signatureAim`), so a pilot who changes nothing is caught and any who does may get clear.
 */
export function signatureVolumes(signature: SpaceSignature, caster: Vec3, nose: Vec3, course: Course, now: number): SpaceVolume[] {
  const count = signature.kind === "BARRAGE" || signature.kind === "SWEEP" ? signature.count ?? 1 : 1;
  const stagger = signature.stagger ?? 0, radius = signature.radius;
  const at = (k: number) => now + (signature.windup + k * stagger) * 1000;
  if (signature.kind === "PULSE") return [{ shape: "SPHERE", center: [...caster], radius, resolvesAt: at(0) }];
  const aim = signatureAim(signature, course), toward = normalize(sub(aim, caster));
  switch (signature.kind) {
    case "BLAST": return [{ shape: "SPHERE", center: aim, radius, resolvesAt: at(0) }];
    case "LANCE": return [{ shape: "CORRIDOR", from: [...caster], to: add(caster, scale(toward, signature.range)), radius, resolvesAt: at(0) }];
    case "BARRAGE": {
      // The first where its course has it then, the rest on down that flight (or on along the line of fire, if it
      // holds still).
      const travel = sub(course(signature.windup + stagger), aim), gap = length(travel);
      const line = gap > stagger ? scale(travel, 1 / gap) : toward, step = Math.max(gap, BARRAGE_SPACING * radius);
      return Array.from({ length: count }, (_, k) => ({ shape: "SPHERE" as const, center: add(aim, scale(line, k * step)), radius, resolvesAt: at(k) }));
    }
    case "SWEEP": {
      // A fan in the plane of the line of fire and the target's flight (or the caster's wings), each corridor beside the
      // last at the target's range and the first on the side the target flies toward: the fan closes on the target, and
      // its middle corridor discharges as its course brings it there.
      const on = meant(signature), after = (count - 1 - on) * stagger;
      const travel = sub(course(signature.windup + (count - 1) * stagger), aim);
      let side = sub(travel, scale(toward, dot(travel, toward)));
      if (length(side) < after) side = cross(toward, cross(nose, toward));
      if (length(side) < 1e-3) side = cross(toward, Math.abs(toward[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
      side = normalize(side);
      const reach = Math.max(length(sub(aim, caster)), radius), step = 2 * Math.atan(radius / reach);
      return Array.from({ length: count }, (_, k) => {
        const angle = (on - k) * step;
        const dir = normalize(add(scale(toward, Math.cos(angle)), scale(side, Math.sin(angle))));
        return { shape: "CORRIDOR" as const, from: [...caster] as Vec3, to: add(caster, scale(dir, signature.range)), radius, resolvesAt: at(k) };
      });
    }
  }
}

/** Seconds a pilot takes to see a warning begin, find the way out of it and start to fly it. */
export const REACTION_SECONDS = 1;
/** The clearing flight's step and the longest it is flown (s). */
const CLEAR_STEP = 1 / 30, CLEAR_LIMIT = 15;
/**
 * Seconds a ship flying on `stats` (its radius `shipRadius`) needs to get clear of a sphere or corridor of `radius`
 * from the hardest place a pilot typically is in it, flying out the quickest way it can (full throttle, turning off
 * a corridor's length): the slower of starting held still at its centre with the nose along its length, and of
 * flying through its centre along its length at top speed.
 */
export function clearSeconds(shape: SpaceVolume["shape"], radius: number, stats: FlightStats, shipRadius: number): number {
  const volume: SpaceVolume = shape === "SPHERE" ? { shape, center: [0, 0, 0], radius, resolvesAt: 0 }
    : { shape, from: [0, 0, -1e4], to: [0, 0, 1e4], radius, resolvesAt: 0 };
  // Out of a sphere any way is as near; out of a corridor, square off its length.
  const out: Vec3 = shape === "SPHERE" ? [0, 0, 1] : [1, 0, 0];
  let worst = 0;
  for (const speed of [0, stats.maxSpeed]) {
    let state = restingState([0, 0, 0], [0, 0, 0, 1]);
    state.velocity = [0, 0, speed];
    state.throttle = speed / stats.maxSpeed;
    let t = 0;
    while (spaceAttackContains(volume, state.position, shipRadius) && t < CLEAR_LIMIT) {
      state = stepFlight(state, { ...steerToward(state, out), roll: 0, throttleUp: true, throttleDown: false }, stats, CLEAR_STEP).state;
      t += CLEAR_STEP;
    }
    worst = Math.max(worst, t);
  }
  return worst;
}
/**
 * A special's windup (seconds to its first discharge): the time a pilot flying `stats` needs to see it and clear its
 * volume from the hardest place they typically are in it, so a pilot who reacts always gets out and one who does
 * not is always caught. Its later volumes discharge after it, never sooner.
 */
export const windupFor = (signature: Pick<SpaceSignature, "kind" | "radius">, stats: FlightStats, shipRadius: number) =>
  REACTION_SECONDS + clearSeconds(signature.kind === "LANCE" || signature.kind === "SWEEP" ? "CORRIDOR" : "SPHERE", signature.radius, stats, shipRadius);
