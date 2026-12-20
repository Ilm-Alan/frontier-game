// Shared committed flight geometry and absolute-clock travel, evaluated identically by server and clients.
import {
  add, axisAngle, colliderBound, contact, cross, distance, dot, flightPathEntry, forwardOf, HANDLING, length, multiply, normalize, rotate, scale, sub, upOf,
  type Collider, type FlightState, type FlightStats, type FlightWorld, type Quat, type Vec3,
} from "./flight";
import type { StarSystem } from "./space";

export interface FlightPathRide {
  kind: "WARP";
  originId: string; destinationId: string; startedAt: number; arrivesAt: number;
  route: FlightPathRoute;
}
/** Whether `ride` has come about and jumped by `now` (server ms): only then does it look and sound like Warp. */
export const flightPathJumped = (ride: FlightPathRide, now: number): boolean => now >= ride.startedAt + ride.route.alignSeconds * 1000;
/**
 * One turn of a ride: from the previous turn's end (the departure, for the first) until `until` seconds in, the nose
 * swings about the fixed `axis` at up to `rate` rad/s (0 flies straight). It turns as the pilot's keys do: from rest
 * it builds to `rate` at the route's `turnRate` per `HANDLING.rampSeconds`, and by its end eases back to rest at
 * `turnRate` per twice `HANDLING.response`, the lag a released key's easing out leaves. A turn too short for both builds
 * only as far as it can.
 */
export interface PathTurn { until: number; axis: Vec3; rate: number }
/**
 * Immutable committed route. Its speed never follows its shape: it holds `startSpeed` for `alignSeconds`, then speeds
 * up at `acceleration` and slows at it to `endSpeed` at `seconds`, never holding a speed between, so a ride is at its
 * fastest midway; its turns only bend that travel. A Warp's acceleration is its own, from its distance (`warpPlan`).
 */
export interface FlightPathRoute {
  /** Where the ride leaves, and the ship's attitude there: the ride's nose starts along its nose, its roll carried. */
  start: Vec3; departure: Quat;
  /** In time order; the last ends at `seconds`. */
  turns: PathTurn[];
  /** Where it drops out, at `seconds`. */
  end: Vec3; seconds: number;
  /** Speed at the departure and at the arrival, where the ride hands the ship back to plain flight (m/s). */
  startSpeed: number; endSpeed: number;
  /** m/s² it speeds up and slows down at. */
  acceleration: number;
  /** The hull's own turn rate by its keys (rad/s), which sets how fast its turns build and ease (`PathTurn`). */
  turnRate: number;
  /** Seconds it first flies at `startSpeed`, its first turns bringing the nose onto the jump (`warpRide`); 0 for none. */
  alignSeconds: number;
}
export const FLIGHT_PATH = {
  /**
   * A Warp's length: 2·`warpHalvingSeconds`·log₂(1 + metres / `warpReach`) at stock pace (`warpPlan`), so every doubling
   * of the distance adds the same seconds and a crossing to another planet takes seconds, not minutes. A ride speeds up
   * at no less than `warpAcceleration`, so a hop within a region is over sooner than its length.
   */
  warpHalvingSeconds: 1,
  warpReach: 1000,
  warpAcceleration: 25_000,
  /**
   * A solid a Warp passes through rather than go round (`warpRide`): one the hull crosses in under this many seconds at
   * the ride's speed there, a frame at 60 Hz, so no frame shows it. Never a planet's shell or a station.
   */
  passSeconds: 1 / 60,
} as const;

/** How long past its end a ride carries on in plain flight, for a late tick or a client ahead of the next state (s). */
const RIDE_OVERRUN = 0.25;
/** Metres a swept chord may bow from the curve it stands for, checked with the hull. */
const SAGITTA = 1;
/** The longest chord swept against the solids themselves; longer spans are only asked whether any solid is near. */
const CHORD_METRES = 1000;
/** Metres a solved arrival may miss its end by and keep solving; it is placed there exactly when the ride ends whole. */
const ARRIVAL_SLACK = 1e-6;
/** The most a solved arrival may miss its end by at all. */
const ARRIVAL_MISS = 1e-3;

/** Conservative sphere sweep against curved tanks uses their enclosing oriented box. */
const sweepBound = (solid: Collider): Collider => solid.kind === "ELLIPSOID"
  ? { kind: "BOX", center: solid.center, orientation: solid.orientation, half: solid.half }
  : solid;
/** Spacing of the solid's own-shape probes inside its bound. */
const PROBE_METRES = 2;
/**
 * Metres a sweep that starts in contact may close in without counting: a tank's contact depth is approximate, and a
 * ship drawing along a solid it was parked by must not read as closing in.
 */
const GRAZE = 1;
/**
 * Where a sphere of `reach` swept from `a` to `b` first comes into `solid`, by its own shape, as a fraction of the way;
 * one that starts in contact counts only from deeper than it started, so a ship parked close can always draw away.
 * Spheres sweep exactly; a box's or tank's bound is sharper-cornered than its own shape, so within the bound its own
 * shape is probed.
 */
function entry(a: Vec3, b: Vec3, reach: number, solid: Collider): number | null {
  const delta = sub(b, a);
  if (flightPathEntry(a, delta, reach, 1, sweepBound(solid)) === null) return null;
  const depth = contact(a, reach, solid)?.depth ?? 0, inside = reach - (depth > 0 ? depth + GRAZE : 1e-6);
  if (!(inside > 0)) return 0;
  if (solid.kind === "SPHERE") return flightPathEntry(a, delta, inside, 1, solid);
  const bound = sweepBound(solid), into = flightPathEntry(a, delta, inside, 1, bound);
  if (into === null) return null;
  const out = 1 - (flightPathEntry(b, scale(delta, -1), inside, 1, bound) ?? 0);
  const steps = Math.max(1, Math.ceil((out - into) * length(delta) / PROBE_METRES));
  for (let step = 0; step <= steps; step++) {
    const t = into + (out - into) * step / steps;
    if (contact(add(a, scale(delta, t)), inside, solid)) return t;
  }
  return null;
}

/** A route's speed in time: `startSpeed` until `holding`, up at `acceleration` to `peak` at `accelerating`, then down. */
interface Timing { acceleration: number; peak: number; holding: number; accelerating: number }
function timing(route: FlightPathRoute): Timing {
  const { startSpeed: start, endSpeed: end, acceleration, seconds, alignSeconds: holding } = route;
  if (![start, end, acceleration, seconds, holding].every(Number.isFinite) || !(acceleration > 0 && seconds > 0) ||
      start < 0 || end < 0 || holding < 0 || holding >= seconds) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  const span = seconds - holding;
  if (span + 1e-9 < Math.abs(start - end) / acceleration) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  const peak = Math.max(start, end, (acceleration * span + start + end) / 2);
  return { acceleration, peak, holding, accelerating: holding + (peak - start) / acceleration };
}
/** A ride's top speed (m/s), where it stops speeding up and starts to slow. */
export function flightPathPeak(route: FlightPathRoute): number {
  return timing(route).peak;
}
/** The seconds `timing` takes over `metres` from `start` to `end` speed. */
function secondsFor(metres: number, start: number, end: number, acceleration: number): number {
  if (!(metres > 0) || metres + 1e-6 < Math.abs(start * start - end * end) / (2 * acceleration)) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  return (2 * Math.sqrt(acceleration * metres + (start * start + end * end) / 2) - start - end) / acceleration;
}

/** A stretch of one turn at one acceleration, from `at` seconds in for `seconds`, starting at `metres` along. */
interface PathPiece {
  at: number; seconds: number; metres: number; speed: number; acceleration: number;
  /** Its turn's rate at its start and the rate's change (`PathTurn`). */
  start: Vec3; heading: Vec3; orientation: Quat; axis: Vec3; rate: number; climb: number;
  /** The heading's share along the axis, its part square to the axis, and that part turned a quarter about it. */
  lift: number; flat: Vec3; side: Vec3;
}
const plans = new WeakMap<FlightPathRoute, { pieces: PathPiece[]; length: number }>();

function travelled(piece: PathPiece, s: number): number {
  return piece.speed * s + piece.acceleration * s * s / 2;
}
/** The angle `piece` has turned its nose `s` seconds in. */
function turned(piece: PathPiece, s: number): number {
  return piece.rate * s + piece.climb * s * s / 2;
}
/** Eight-point Gauss–Legendre nodes and weights on [−1, 1]. */
const GAUSS = [
  [-0.9602898564975363, 0.1012285362903763], [-0.7966664774136267, 0.2223810344533745], [-0.525532409916329, 0.3137066458778873],
  [-0.1834346424956498, 0.362683783378362], [0.1834346424956498, 0.362683783378362], [0.525532409916329, 0.3137066458778873],
  [0.7966664774136267, 0.2223810344533745], [0.9602898564975363, 0.1012285362903763],
] as const;
/** The most a climbing turn's nose swings over one span of `GAUSS`, rad. */
const GAUSS_SWING = 0.25;
/**
 * A point `s` seconds into `piece`: its start moved by ∫₀ˢ (speed + acceleration·u)·(cos θ(u), sin θ(u)) du along its
 * heading and across toward its turn (θ: `turned`), plus its travel along the axis. A steady turn's is in closed form,
 * by series where the turn is too slight for that to keep its precision; a climbing turn's (a coming about, slow and
 * brief) is summed by Gauss–Legendre spans short enough to be exact to rounding.
 */
function pieceAt(piece: PathPiece, s: number): Vec3 {
  let along = 0, across = 0;
  if (piece.climb === 0) {
    const x = piece.rate * s;
    let c0: number, s0: number, c1: number, s1: number;
    if (Math.abs(x) < 1e-3) {
      const x2 = x * x;
      c0 = 1 - x2 / 6; s0 = x / 2 - x * x2 / 24; c1 = 0.5 - x2 / 8; s1 = x / 3 - x * x2 / 30;
    } else {
      const sin = Math.sin(x), half = Math.sin(x / 2);
      c0 = sin / x; s0 = 2 * half * half / x; c1 = sin / x - 2 * half * half / (x * x); s1 = (sin - x * Math.cos(x)) / (x * x);
    }
    const v = piece.speed * s, a = piece.acceleration * s * s;
    along = v * c0 + a * c1; across = v * s0 + a * s1;
  } else {
    const swing = Math.max(Math.abs(piece.rate), Math.abs(piece.rate + piece.climb * s)) * s;
    const spans = Math.max(1, Math.ceil(swing / GAUSS_SWING)), width = s / spans;
    for (let span = 0; span < spans; span++) {
      for (const [node, weight] of GAUSS) {
        const u = width * (span + (node + 1) / 2), theta = turned(piece, u), w = weight * width / 2 * (piece.speed + piece.acceleration * u);
        along += w * Math.cos(theta); across += w * Math.sin(theta);
      }
    }
  }
  const up = piece.lift * travelled(piece, s), { start, axis, flat, side } = piece;
  return [
    start[0] + axis[0] * up + flat[0] * along + side[0] * across,
    start[1] + axis[1] * up + flat[1] * along + side[1] * across,
    start[2] + axis[2] * up + flat[2] * along + side[2] * across,
  ];
}

/** A stretch of a turn until `until`: about `axis` at `rate` rad/s at its start, changing by `climb` rad/s². */
interface Stretch { until: number; axis: Vec3; rate: number; climb: number }
/** `turn`, from `began`, as it builds, holds and eases (`PathTurn`). */
function easing(turn: PathTurn, began: number, turnRate: number): Stretch[] {
  const { until, axis, rate } = turn, sign = Math.sign(rate), span = until - began;
  if (sign === 0) return [{ until, axis, rate: 0, climb: 0 }];
  const up = turnRate / HANDLING.rampSeconds, down = turnRate / (2 * HANDLING.response);
  const peak = Math.min(Math.abs(rate), span / (1 / up + 1 / down)), rising = peak / up, held = span - rising - peak / down;
  const stretches: Stretch[] = [{ until: began + rising, axis, rate: 0, climb: sign * up }];
  if (held > 1e-12 * span) stretches.push({ until: began + rising + held, axis, rate: sign * peak, climb: 0 });
  stretches.push({ until, axis, rate: sign * peak, climb: -sign * down });
  return stretches;
}

function pathPlan(route: FlightPathRoute) {
  const cached = plans.get(route);
  if (cached) return cached;
  const time = timing(route), { turns, seconds, turnRate } = route, last = turns.at(-1);
  if (!last || Math.abs(last.until - seconds) > 1e-9 * Math.max(1, seconds) || !(turnRate > 0) || !Number.isFinite(turnRate))
    throw new Error("FLIGHT_PATH_UNAVAILABLE");
  const stretches: Stretch[] = [];
  for (let index = 0, before = 0; index < turns.length; before = turns[index]!.until, index++) {
    const turn = turns[index]!;
    if (!(turn.until > before) || !Number.isFinite(turn.rate) || !turn.axis.every(Number.isFinite) || Math.abs(length(turn.axis) - 1) > 1e-6)
      throw new Error("FLIGHT_PATH_UNAVAILABLE");
    stretches.push(...easing(turn, before, turnRate));
  }
  const cuts = [time.holding, time.accelerating, seconds, ...stretches.slice(0, -1).map(stretch => stretch.until)];
  cuts.sort((a, b) => a - b);
  const pieces: PathPiece[] = [];
  let at = 0, metres = 0, position = [...route.start] as Vec3, heading = forwardOf(route.departure), orientation = [...route.departure] as Quat;
  let index = 0;
  for (const cut of cuts) {
    const span = Math.min(cut, seconds) - at;
    if (span <= 1e-12) continue;
    const middle = at + span / 2;
    while (index < stretches.length - 1 && stretches[index]!.until <= middle) index++;
    const turn = stretches[index]!, began = index > 0 ? stretches[index - 1]!.until : 0;
    const acceleration = middle < time.holding ? 0 : middle < time.accelerating ? time.acceleration : -time.acceleration;
    const speed = at < time.holding ? route.startSpeed : at < time.accelerating ? route.startSpeed + time.acceleration * (at - time.holding)
      : time.peak - time.acceleration * (at - time.accelerating);
    const lift = dot(heading, turn.axis), flat = sub(heading, scale(turn.axis, lift));
    const piece: PathPiece = {
      at, seconds: span, metres, speed, acceleration, start: position, heading, orientation, axis: turn.axis,
      rate: turn.rate + turn.climb * (at - began), climb: turn.climb, lift, flat, side: cross(turn.axis, flat),
    };
    pieces.push(piece);
    const swing = axisAngle(turn.axis, turned(piece, span));
    position = pieceAt(piece, span); heading = rotate(swing, heading); orientation = multiply(swing, orientation);
    metres += travelled(piece, span); at = Math.min(cut, seconds);
  }
  if (!pieces.length) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  const plan = { pieces, length: metres };
  plans.set(route, plan);
  return plan;
}

/** The piece `elapsed` seconds into `route` lies in, and the seconds into it, clamped to the trip. */
function locate(route: FlightPathRoute, elapsed: number): { piece: PathPiece; local: number } {
  const { pieces } = pathPlan(route), t = Math.max(0, Math.min(route.seconds, elapsed));
  let index = 0;
  while (index < pieces.length - 1 && pieces[index + 1]!.at <= t) index++;
  const piece = pieces[index]!;
  return { piece, local: Math.min(piece.seconds, t - piece.at) };
}
/** Where `route` is `elapsed` seconds in and which way it is heading, before any arrival is placed or overrun. */
function poseAt(route: FlightPathRoute, elapsed: number): { position: Vec3; heading: Vec3 } {
  const { piece, local } = locate(route, elapsed);
  return { position: pieceAt(piece, local), heading: rotate(axisAngle(piece.axis, turned(piece, local)), piece.heading) };
}

/** Analytic integration of the route's speed in time, clamped to the trip. */
export function flightPathAlong(route: FlightPathRoute, elapsed: number): { metres: number; speed: number } {
  const { piece, local } = locate(route, elapsed);
  return { metres: piece.metres + travelled(piece, local), speed: piece.speed + piece.acceleration * local };
}

/** A unit vector square to `v`: the axis of a turn whose rate is 0, which never reads it. */
function square(v: Vec3): Vec3 {
  return normalize(cross(v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
}

/** What every route tried for one ride shares: where and how it leaves, and its speeds. */
type RideBase = Omit<FlightPathRoute, "turns" | "end" | "seconds">;
/**
 * A Warp's acceleration over `metres` (straight) at `pace` (`FlightStats.warpPace`, which scales its speeds and shortens
 * its seconds alike): what speeds up over its first half and slows over its second to arrive in `FLIGHT_PATH`'s
 * seconds, but never under `warpAcceleration`, so a short hop is over sooner.
 */
function warpPlan(metres: number, pace: number, startSpeed: number, endSpeed: number): number {
  if (!(pace > 0) || !(metres >= 0)) throw new Error("WARP_UNAVAILABLE");
  const seconds = Math.max(1e-3, 2 * FLIGHT_PATH.warpHalvingSeconds * Math.log2(1 + metres / FLIGHT_PATH.warpReach) / pace);
  // a²T² + a(2T(s + e) − 4m) − (s − e)² = 0: up from s and down to e, covering m in T.
  const lag = 4 * metres - 2 * seconds * (startSpeed + endSpeed), skew = 2 * seconds * (startSpeed - endSpeed);
  const needed = (lag + Math.sqrt(lag * lag + skew * skew)) / (2 * seconds * seconds);
  return Math.max(FLIGHT_PATH.warpAcceleration * pace * pace, needed);
}
/** What a Warp reads of the hull: its pace, the speed it hands back, its size, and the turn rates it turns at. */
type RideStats = Pick<FlightStats, "warpPace" | "maxSpeed" | "radius" | "keel" | "pitchRate" | "yawRate">;
/** The hull's own turn rate by its keys, the slower of pitch and yaw: a coming about's, and how fast every turn builds and eases. */
const keyRate = (stats: Pick<FlightStats, "pitchRate" | "yawRate">) => Math.min(stats.pitchRate, stats.yawRate);
/** A ride's speeds and where it leaves; with `onward`, those of the ride going on to `onward.end`, ending here at `onward.speed`. */
function rideBase(from: FlightState, stats: RideStats, end: Vec3, about: Opening | null, onward?: { end: Vec3; speed: number }): RideBase {
  const startSpeed = length(from.velocity);
  return {
    start: [...from.position], departure: [...from.orientation], startSpeed, endSpeed: onward?.speed ?? stats.maxSpeed,
    acceleration: warpPlan(distance(about?.position ?? from.position, onward?.end ?? end), stats.warpPace, startSpeed, stats.maxSpeed),
    turnRate: keyRate(stats), alignSeconds: about?.turn.until ?? 0,
  };
}

/** A ride's coming about: the turn that brings its nose onto the jump, and where it leaves the ship. */
interface Opening { turn: PathTurn; position: Vec3 }
/** Where coming about by `turn` from `from`, at its own speed, its turns building and easing by `turnRate`, leaves the ship, and its heading there. */
function cameAbout(from: FlightState, turnRate: number, turn: PathTurn): { position: Vec3; heading: Vec3 } {
  const speed = length(from.velocity);
  return poseAt({
    start: from.position, departure: from.orientation, turns: [turn, { until: turn.until + 1, axis: turn.axis, rate: 0 }], end: from.position,
    seconds: turn.until + 1, startSpeed: speed, endSpeed: speed, acceleration: 1, turnRate, alignSeconds: turn.until,
  }, turn.until);
}
/** Seconds a turn spends building and easing per `turnRate` of its rate (`PathTurn`). */
const EASE_LAG = HANDLING.rampSeconds + 2 * HANDLING.response;
/** The fastest a `PathTurn` at `rate` over `span` seconds actually turns, building and easing by `turnRate`. */
function reached(rate: number, span: number, turnRate: number): number {
  return Math.min(Math.abs(rate), span * turnRate / EASE_LAG);
}
/** The seconds a `PathTurn` at `rate`, building and easing by `turnRate`, takes to swing the nose `angle`. */
function turnSeconds(angle: number, rate: number, turnRate: number): number {
  // Building and easing cover half the angle a held turn would over their time.
  const ramps = rate * EASE_LAG / turnRate;
  return angle >= rate * ramps / 2 ? angle / rate + ramps / 2 : Math.sqrt(2 * angle * EASE_LAG / turnRate);
}
/**
 * How a ride comes about onto `end` before it jumps: at the ship's own speed, about one steady axis, as the pilot's own
 * keys turn the hull at its `turnRate`, until the nose lies on `end`. It turns the bearing `end` was off the nose and
 * the little more its arc carries it aside, never a loop. Null when `end` lies so close beside the ship that no such
 * turn faces it.
 */
function opening(from: FlightState, turnRate: number, end: Vec3): Opening | null {
  const nose = forwardOf(from.orientation), to = sub(end, from.position);
  // Dead astern, to rounding, it comes about as a yaw would; the axis is kept square to the nose.
  const bent = cross(nose, to), sideways = length(bent) > 1e-9 * length(to) ? bent : upOf(from.orientation);
  const axis = normalize(sub(sideways, scale(nose, dot(sideways, nose))));
  // Come round for `seconds`: where the ship is, and how far `end` lies ahead of the nose and aside of it toward the turn.
  const after = (seconds: number) => {
    const turn = { until: seconds, axis, rate: turnRate }, { position, heading } = cameAbout(from, turnRate, turn), toward = sub(end, position);
    return { seconds, turn, position, ahead: dot(heading, toward), aside: dot(cross(heading, toward), axis) };
  };
  // Scanned a degree of turn at a time for the first moment the end crosses the nose ahead, then halved down onto it.
  const step = Math.PI / 180 / turnRate, longest = turnSeconds(2 * Math.PI, turnRate, turnRate);
  let low = { seconds: 0, aside: 1 };
  for (let seconds = step; seconds <= longest; seconds += step) {
    const next = after(seconds);
    if (next.aside > 0) { low = next; continue; }
    if (next.ahead <= 0) return null;
    let high = next;
    for (let halving = 0; halving < 64 && high.seconds - low.seconds > 1e-15 * high.seconds; halving++) {
      const middle = after((low.seconds + high.seconds) / 2);
      if (middle.aside > 0) low = middle; else high = middle;
    }
    return { turn: high.turn, position: high.position };
  }
  return null;
}

/** Which Warp a ride is: one aimed at a world on the nose, or a Quick Warp to the ship's own region's arrival. */
export type WarpKind = "AIMED" | "QUICK";
/**
 * Warp's own route to `ends`, ignoring the world: on along the nose where its line meets the arrival. Otherwise an aimed
 * Warp, lined up already, turns onto the end as it rides (`arrive`), as fast as that takes; a Quick Warp, which may leave
 * facing anywhere, first comes about onto it at the hull's own turn rate (`opening`) and jumps straight there. Each
 * takes the other's way where its own has none. With `onward`, the route is the first part of a ride that goes on to
 * `onward.end`, reaching `ends.end` at `onward.speed`: its speeds are that ride's (`rideBase`).
 */
function planRide(
  from: FlightState, stats: RideStats, ends: WarpEnds, kind: WarpKind, onward?: { end: Vec3; speed: number },
): { base: RideBase; route: FlightPathRoute } {
  const riding = () => {
    const base = rideBase(from, stats, ends.end, null, onward);
    return { base, route: arrive(base, [], ends.end, !ends.turns) };
  };
  if (!ends.turns) return riding();
  const comingAbout = () => {
    const about = opening(from, keyRate(stats), ends.end);
    if (!about) throw new Error("FLIGHT_PATH_UNAVAILABLE");
    const base = rideBase(from, stats, ends.end, about, onward), { turn } = about;
    const seconds = turn.until + secondsFor(distance(about.position, ends.end), base.startSpeed, base.endSpeed, base.acceleration);
    const route: FlightPathRoute = { ...base, turns: [turn, { until: seconds, axis: turn.axis, rate: 0 }], end: ends.end, seconds };
    if (distance(poseAt(route, seconds).position, ends.end) > ARRIVAL_MISS) throw new Error("FLIGHT_PATH_UNAVAILABLE");
    return { base, route };
  };
  const [way, otherwise] = kind === "AIMED" ? [riding, comingAbout] : [comingAbout, riding];
  try {
    return way();
  } catch {
    return otherwise();
  }
}

/**
 * The ride through the turns `fixed` and then one turn onto `end`, ending there: that turn's rate and the ride's seconds
 * are solved together by damped Newton steps from `guess` seconds (`fixed` empty: the straight ride's) and `rate` (none:
 * the arc onto the end), each halved at most six times before the search gives up: a step that must shrink further is
 * lost in a fold no way round needs. It stops within `slack` metres of the end (the exact `ARRIVAL_SLACK` unless a
 * search only needs to know roughly where a way goes), and never by a turn swinging past `swing` (`AROUND.swing`: a
 * ride never turns back on itself, but where it came about aside first to get round). A `straight` ride (no `fixed`)
 * has its end on the nose's line and never turns.
 */
function arrive(
  base: RideBase, fixed: readonly PathTurn[], end: Vec3, straight: boolean,
  { guess, rate: startRate, slack = ARRIVAL_SLACK, swing = AROUND.swing }: { guess?: number; rate?: number; slack?: number; swing?: number } = {},
): FlightPathRoute {
  const nose = forwardOf(base.departure), from = fixed.at(-1)?.until ?? 0;
  const run = guess ?? secondsFor(distance(base.start, end), base.startSpeed, base.endSpeed, base.acceleration);
  if (straight) return { ...base, turns: [{ until: run, axis: square(nose), rate: 0 }], end, seconds: run };
  let axis = square(nose);
  // Where the last turn starts depends on it only through the ride's speed, which reads `seconds` only once the ride has
  // stopped speeding up: one pose serves every rate at a `seconds`, and every `seconds` while still speeding up at `from`.
  type Pose = { position: Vec3; heading: Vec3 };
  let early: Pose | null = null, latest: { seconds: number; pose: Pose } | null = null;
  const leadAt = (route: FlightPathRoute): Pose => {
    if (!fixed.length) return { position: base.start, heading: nose };
    const speeding = from <= timing(route).accelerating;
    if (speeding && early) return early;
    if (latest?.seconds === route.seconds) return latest.pose;
    const pose = poseAt(route, from);
    if (speeding) early = pose;
    latest = { seconds: route.seconds, pose };
    return pose;
  };
  const solve = (rate: number, seconds: number) => {
    // A turn too short to build to its rate is the same turn at the rate it reaches; one past a full turn a second has
    // lost its way (its building alone would take most of a second).
    if (!(seconds > from + 1e-6) || Math.abs(rate) > Math.min(FASTEST_TURN, reached(rate, seconds - from, base.turnRate))) return null;
    try {
      // Where the last turn starts never depends on that turn, so a route built on the axis last found finds this one.
      let route: FlightPathRoute = { ...base, turns: [...fixed, { until: seconds, axis, rate }], end, seconds };
      const lead = leadAt(route);
      const toward = sub(end, lead.position), bent = cross(lead.heading, toward);
      const turn = length(bent) > 1e-12 * length(toward) ? normalize(bent) : square(lead.heading);
      if (distance(turn, axis) > 0) {
        axis = turn;
        route = { ...base, turns: [...fixed, { until: seconds, axis, rate }], end, seconds };
      }
      const miss = sub(poseAt(route, seconds).position, end);
      const bearing = Math.acos(Math.max(-1, Math.min(1, dot(lead.heading, toward) / length(toward))));
      return { route, along: dot(miss, lead.heading), across: dot(miss, cross(axis, lead.heading)), miss: length(miss), bearing };
    } catch {
      return null;
    }
  };
  let seconds = run, rate = 0, current = solve(rate, seconds);
  if (!current) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  // A circle's arc onto a point turns twice its bearing off the nose.
  const first = startRate ?? 2 * current.bearing / (seconds - from), firstTry = solve(first, seconds);
  if (firstTry) { current = firstTry; rate = first; }
  for (let step = 0; step < 60 && current.miss > slack; step++) {
    const dRate = 1e-7 / (seconds - from), dSeconds = 1e-7 * seconds;
    const byRate = solve(rate + dRate, seconds), bySeconds = solve(rate, seconds + dSeconds);
    if (!byRate || !bySeconds) break;
    const a = (byRate.along - current.along) / dRate, b = (bySeconds.along - current.along) / dSeconds;
    const c = (byRate.across - current.across) / dRate, d = (bySeconds.across - current.across) / dSeconds, det = a * d - b * c;
    if (!(Math.abs(det) > 0)) break;
    const stepRate = (b * current.across - d * current.along) / det, stepSeconds = (c * current.along - a * current.across) / det;
    let taken = false;
    for (let share = 1; share > 1e-2 && !taken; share /= 2) {
      const next = solve(rate + share * stepRate, seconds + share * stepSeconds);
      if (next && next.miss < current.miss) {
        current = next; rate += share * stepRate; seconds += share * stepSeconds; taken = true;
      }
    }
    if (!taken) break;
  }
  if (current.miss > Math.max(ARRIVAL_MISS, slack) || Math.abs(rate) * (seconds - from) > swing) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  return current.route;
}

/**
 * A ride into `ends.end` coming in along the clear way `guide` lies on (`approach`), through `world`: the two arcs (a
 * biarc, its two tangent runs equal) from where it leaves along its heading (an aimed Warp's start along its nose, a
 * Quick Warp's after coming about onto the guide), to the end along the way. Its first part, onto their joint at the
 * speed the ride has there, is planned and gone round as any ride (`passRound`); the second turns on from there onto
 * the end, and is gone round in its turn. Stopped in the first part, it stops there.
 */
function guided(
  from: FlightState, stats: RideStats, ends: WarpEnds, kind: WarpKind, world: FlightWorld, guide: Vec3,
): { ride: WarpRide; met: Vec3 | null; close: boolean } {
  const { end } = ends, way = normalize(sub(end, guide));
  const about = kind === "QUICK" ? opening(from, keyRate(stats), guide) : null;
  const lead = about ? { position: about.position, heading: normalize(sub(guide, about.position)) } : { position: from.position, heading: forwardOf(from.orientation) };
  // Tangent runs of `run` along the heading from the lead and back along the way from the end; the joint halfway between.
  const span = sub(end, lead.position), both = add(lead.heading, way), bend = 2 * (1 - dot(lead.heading, way));
  if (!(bend > 1e-9)) throw new Error("FLIGHT_PATH_UNAVAILABLE");
  const reach = dot(span, both), run = (Math.sqrt(reach * reach + 2 * bend * dot(span, span)) - reach) / bend;
  const joint = scale(add(add(lead.position, scale(lead.heading, run)), sub(end, scale(way, run))), 0.5), inward = distance(joint, end);
  // The ride's speed at the joint, as if the way were straight: speeding up from the start, or slowing to the end.
  const { startSpeed: s, endSpeed: e, acceleration: a } = rideBase(from, stats, end, about);
  const whole = distance(from.position, joint) + inward, top = Math.sqrt(a * whole + (s * s + e * e) / 2);
  const there = whole - inward <= (top * top - s * s) / (2 * a) ? Math.sqrt(s * s + 2 * a * (whole - inward)) : Math.sqrt(e * e + 2 * a * inward);
  const toJoint = { ...ends, end: joint, turns: true }, onward = { end, speed: there };
  const first = planRide(from, stats, toJoint, kind, onward), part = passRound(first.base, first.route, toJoint, stats, world);
  if (part.met) return part;
  const base = { ...first.base, endSpeed: e }, fixed = part.ride.route.turns;
  const route = arrive(base, fixed, end, false, { guess: part.ride.route.seconds + secondsFor(inward, there, e, a) });
  return passRound(base, route, ends, stats, world);
}

/** A ride's ends: where it leaves along which nose, where it drops out, the run-in at each, and whether it turns. */
interface WarpEnds { start: Vec3; nose: Vec3; end: Vec3; runIn: number; turns: boolean }

/**
 * Where Warp to a region's arrival drops out: the point of the arrival's spread nearest the nose's line. Where the line
 * passes through the spread the ride flies straight on and drops out at its nearest pass, never turning; beside the
 * arrival, with no room to turn onto it, it is the run-in alone, on along the nose. The run-in, the metres the ride
 * brakes over from the ship's own speed at a ride to the arrival's pace, keeps the end ahead of the ship.
 */
function warpEnds(system: StarSystem, from: FlightState, destinationId: string, stats: Pick<FlightStats, "warpPace" | "maxSpeed">): WarpEnds {
  const arrival = system.warpAnchors.get(destinationId);
  if (!arrival || !(stats.warpPace > 0)) throw new Error("WARP_UNAVAILABLE");
  const { center, radius } = arrival.spread, start = [...from.position] as Vec3, nose = forwardOf(from.orientation);
  const speed = length(from.velocity), acceleration = warpPlan(distance(start, center), stats.warpPace, speed, stats.maxSpeed);
  const runIn = Math.max(1, speed ** 2 / acceleration);
  const nearest = add(start, scale(nose, Math.max(runIn, dot(sub(center, start), nose)))), miss = distance(nearest, center);
  if (miss <= radius) return { start, nose, end: nearest, runIn, turns: false };
  const end = add(center, scale(sub(nearest, center), radius / miss));
  if (distance(start, end) < 4 * runIn) return { start, nose, end: add(start, scale(nose, runIn)), runIn, turns: false };
  return { start, nose, end, runIn, turns: true };
}

/** Warp's route to an authored warp point, ignoring the world (`warpRide` goes round what lies on it). */
export function warpRoute(system: StarSystem, from: FlightState, destinationId: string, stats: RideStats, kind: WarpKind): FlightPathRoute {
  try {
    return planRide(from, stats, warpEnds(system, from, destinationId, stats), kind).route;
  } catch {
    throw new Error("WARP_UNAVAILABLE");
  }
}

/** A committed Warp: its route, and the seconds into it where it ends (the route's, or earlier where knocked out). */
export interface WarpRide { route: FlightPathRoute; seconds: number }
interface Bound { center: Vec3; radius: number }
interface Hit { metres: number; at: Vec3; solid: Collider }
/** The fastest any turn of a ride is asked to turn (rad/s): a full turn a second, which the keys' building takes most of a second to reach. */
const FASTEST_TURN = 2 * Math.PI;
/**
 * Going round: the most things one ride goes round, and the most ways round it tries in all, finding earlier ones again
 * included; the turn rates (rad/s) tried for a way round, from an estimate doubled up to `FASTEST_TURN` or halved down
 * to the slowest, then halved `refine` times toward the slowest that clears; the steps a turn is scanned in for where it
 * comes abreast a thing; the most any turn of a way round may swing (a ride never turns back on itself); the metres a
 * way round tried is solved to (`slack`, under the hull's sweep margin); where no way round clears, the steps (rad) and
 * the most of them a ride comes about off its end's line first, how many in a row may fail to carry it `progress`
 * metres further before it gives up; and the metres from its start within which a solid met is flown into, never gone
 * round (`close`).
 */
const AROUND = {
  objects: 8, tries: 16, slowest: 1e-5, refine: 8, scan: 32, scanTurn: Math.PI / 4, swing: Math.PI, slack: 0.5,
  aside: Math.PI / 18, asides: 17, patience: 2, progress: 1, close: 3000,
} as const;
/**
 * A way into an arrival: the metres of straight way back from the end that must be clear of anything whole, where the
 * guide is set; how many times the way may be turned off what lies on it; and the angle (rad) it clears each by.
 */
const GUIDE = { reach: 50_000, turns: 4, lean: Math.PI / 90 } as const;
/**
 * The guide onto a clear way into `end`, for a ride coming in along `heading`: null where the straight way back along it
 * keeps `clear` of everything whole (a planet's shell, a station) for `GUIDE.reach`. Otherwise that way turned off each
 * whole thing on it, the least that clears it with `GUIDE.lean` to spare, and the guide `GUIDE.reach` out along it, or
 * null where no such turn clears.
 */
function approach(end: Vec3, heading: Vec3, world: FlightWorld, clear: number): Vec3 | null {
  let back = scale(heading, -1);
  for (let turn = 0; turn <= GUIDE.turns; turn++) {
    const far = add(end, scale(back, GUIDE.reach));
    let blocker = null as Bound | null, nearest = Infinity;
    world.objects?.(scale(add(end, far), 0.5), GUIDE.reach / 2 + clear, (center, radius, loose) => {
      if (loose) return;
      const along = Math.max(0, Math.min(GUIDE.reach, dot(sub(center, end), back)));
      if (distance(add(end, scale(back, along)), center) < radius + clear && along < nearest) {
        nearest = along;
        blocker = { center, radius: radius + clear };
      }
    });
    if (!blocker) return turn === 0 ? null : far;
    // Off it: the way back turned from the thing's centre in their common plane until it only grazes the thing.
    const toward = sub(blocker.center, end), gap = length(toward), inward = scale(toward, 1 / gap);
    const lean = Math.asin(Math.min(1, blocker.radius / gap)) + GUIDE.lean;
    let aside = sub(back, scale(inward, dot(back, inward)));
    if (length(aside) < 1e-9) aside = square(inward);
    back = add(scale(inward, Math.cos(lean)), scale(normalize(aside), Math.sin(lean)));
  }
  return null;
}
/**
 * Warp to an authored warp point through `world`, as `kind`. Its speed never drops for a turn, and every turn builds
 * and eases as the pilot's keys do (`PathTurn`): it turns onto its end as `planRide` does, and round what a solid on it
 * belongs to (`passRound`). Stopped past its first 3 km, where its arrival hides behind something whole it comes in
 * instead by a clear way into the arrival (`approach`, `guided`). Failing that, it comes about first at the hull's own
 * turn rate onto a heading off its end's line on the side it met the solid, ever wider by `AROUND.aside` while each
 * carries the ride further, and curves back onto its end through the ride, going round again from there. Only where
 * none of those clears (a heap the ship is parked against, a moon it is nosed into) is the ship knocked out of Warp just
 * short of the solid, at its own top speed, and plain flight meets it.
 */
export function warpRide(
  system: StarSystem, from: FlightState, destinationId: string, stats: RideStats, world: FlightWorld, kind: WarpKind,
): WarpRide {
  let ends: WarpEnds, planned: { base: RideBase; route: FlightPathRoute };
  try {
    ends = warpEnds(system, from, destinationId, stats);
    planned = planRide(from, stats, ends, kind);
  } catch {
    throw new Error("WARP_UNAVAILABLE");
  }
  const first = passRound(planned.base, planned.route, ends, stats, world);
  if (!first.met || first.close) return first.ride;
  // Stopped past its first 3 km: where the way into its end is blocked, the ride comes in by a clear way instead.
  const clear = stats.keel + stats.radius + SAGITTA + stats.maxSpeed * RIDE_OVERRUN;
  const guide = approach(ends.end, poseAt(planned.route, planned.route.seconds).heading, world, clear);
  if (guide) {
    try {
      const by = guided(from, stats, ends, kind, world, guide);
      if (!by.met || by.close) return by.ride;
    } catch {
      // No ride by the way in.
    }
  }
  const toward = normalize(sub(ends.end, from.position)), nose = forwardOf(from.orientation), turnRate = keyRate(stats);
  let side = sub(first.met, scale(toward, dot(first.met, toward)));
  if (length(side) < 1e-6 * length(first.met)) side = sub(upOf(from.orientation), scale(toward, dot(upOf(from.orientation), toward)));
  const away = normalize(cross(toward, normalize(side)));
  // Each wider heading must carry the ride further before it is stopped than any before it; `AROUND.patience` in a row
  // that do not, and wider ones will not either.
  let furthest = flightPathAlong(first.ride.route, first.ride.seconds).metres, stalled = 0;
  for (let step = 1; step <= AROUND.asides && stalled < AROUND.patience; step++) {
    const heading = rotate(axisAngle(away, step * AROUND.aside), toward), bent = cross(nose, heading);
    const angle = Math.atan2(length(bent), dot(nose, heading));
    if (!(angle > 1e-6)) continue;
    const turn = { until: turnSeconds(angle, turnRate, turnRate), axis: length(bent) > 1e-9 ? normalize(bent) : away, rate: turnRate };
    const about = { turn, position: cameAbout(from, turnRate, turn).position };
    let reached = -Infinity;
    try {
      const base = rideBase(from, stats, ends.end, about);
      const guess = turn.until + secondsFor(distance(about.position, ends.end), base.startSpeed, base.endSpeed, base.acceleration);
      const aside = passRound(base, arrive(base, [turn], ends.end, false, { guess, swing: Infinity }), ends, stats, world);
      if (!aside.met) return aside.ride;
      reached = flightPathAlong(aside.ride.route, aside.ride.seconds).metres;
    } catch {
      // No ride onto the end from this heading.
    }
    if (reached > furthest + AROUND.progress) { furthest = reached; stalled = 0; } else stalled++;
  }
  return first.ride;
}

/**
 * `route` through `world`, going round what a solid on it belongs to: a turn away held until the ship is abreast, the
 * slowest that keeps the hull clear, then one turn onto the arrival (`goRound`). A solid the hull crosses within
 * `FLIGHT_PATH.passSeconds` at the ride's speed there is passed through unseen, unless it is a planet's shell or a
 * station's (`passable`); what is not is gone round (`roundOf`), unless it is met within `AROUND.close` of the start,
 * where the ride flies into it. Where a solid is met too soon after a way round to turn again, that way round is found
 * again round both. Where none clears, the ride knocked out just short of the solid, `met`: the first solid's side the
 * course met it on, from its centre (null when whole), and whether it was `close`.
 */
function passRound(
  base: RideBase, planned: FlightPathRoute, ends: WarpEnds, stats: RideStats, world: FlightWorld,
): { ride: WarpRide; met: Vec3 | null; close: boolean } {
  // A ride keeps the hull itself (`hull` round its keel) off what it meets; a whole object it goes round keeps the
  // arrival's overrun at the speed the ride hands back from the hull too, as does a knock-out short of a solid (the
  // first part of a guided ride ends at Warp speed, but hands back none of it).
  const hull = stats.radius + SAGITTA, overrun = stats.maxSpeed * RIDE_OVERRUN;
  const passes = passable(stats, world), around: Bound[] = [];
  // Each way round taken: the route it bent and the turns of that route it kept, so a later one can start from there.
  const taken: { route: FlightPathRoute; kept: PathTurn[] }[] = [];
  let tries = AROUND.tries, route = planned, met: Vec3 | null = null;
  const tryRound = (stage: { route: FlightPathRoute; kept: PathTurn[] }, at: Vec3) =>
    tries-- > 0 ? goRound(base, stage.route, stage.kept, around, at, ends, stats.keel, hull) : null;
  for (;;) {
    const hit = firstHit(route, stats.keel, hull, world, passes);
    if (!hit) return { ride: { route, seconds: route.seconds }, met: null, close: false };
    const knockOut = (close = false) => ({ ride: { route, seconds: secondsAt(route, Math.max(0, hit.metres - overrun - stats.keel)) }, met, close });
    if (hit.metres <= AROUND.close) {
      met ??= sub(hit.at, hit.solid.center);
      return knockOut(true);
    }
    if (around.length === AROUND.objects) return knockOut();
    const seconds = secondsAt(route, hit.metres);
    around.push(roundOf(hit.solid, ends, stats.keel + hull + overrun, overrun, world));
    met ??= sub(hit.at, around[0]!.center);
    // The turns finished before the hit stand; the one it came in, and the arrival's, are found again.
    let stage = { route, kept: route.turns.slice(0, -1).filter(turn => turn.until <= seconds) };
    let detour = tryRound(stage, hit.at);
    // No room left to turn after the last way round: take an earlier one again, round everything so far.
    for (let back = taken.length - 1; !detour && back >= 0 && tries > 0; back--) {
      stage = taken[back]!;
      detour = tryRound(stage, hit.at);
      if (detour) taken.length = back;
    }
    if (!detour) return knockOut();
    taken.push(stage);
    route = detour;
  }
}

/**
 * Whether a Warp passes through `solid` unseen, entering it at `speed` and changing speed at `acceleration`: the hull
 * crosses it within a frame at the slower of its speeds in and out, and it is not whole.
 */
function passable(stats: Pick<FlightStats, "radius" | "keel">, world: FlightWorld): Passes {
  const hull = 2 * (stats.keel + stats.radius);
  return (solid, speed, acceleration) => {
    const across = 2 * colliderBound(solid) + hull;
    const slowest = acceleration < 0 ? Math.sqrt(Math.max(0, speed * speed + 2 * acceleration * across)) : speed;
    if (across >= slowest * FLIGHT_PATH.passSeconds) return false;
    let whole = false;
    world.objects?.(solid.center, 0, (_center, _radius, loose) => { if (!loose) whole = true; });
    return !whole;
  };
}

/**
 * What a solid the ride may not pass is gone round by, as the sphere a way round keeps the hull out of: the smallest
 * whole object holding it (a planet's shell, a station), `margin` wider, unless that comes within `clear` of either end;
 * otherwise the solid's own bound, which a ride leaving or arriving beside it can go round.
 */
function roundOf(solid: Collider, ends: WarpEnds, clear: number, margin: number, world: FlightWorld): Bound {
  let whole = null as Bound | null;
  world.objects?.(solid.center, 0, (center, radius, loose) => { if (!loose && (!whole || radius < whole.radius)) whole = { center, radius }; });
  if (whole && distance(ends.start, whole.center) > whole.radius + clear && distance(ends.end, whole.center) > whole.radius + clear)
    return { center: whole.center, radius: whole.radius + margin };
  return { center: solid.center, radius: colliderBound(solid) };
}

/**
 * The ride round the last of `around` after the turns `kept` of `route`: one more turn, the turn `route` was making
 * there and a turn away from the object's centre on the side the course met it (`at`), held until the ship comes abreast
 * the object, then `arrive`'s turn onto the end. The turn away is the slowest that keeps the hull (`keel` long, `reach`
 * round) out of every bound gone round with no turn swinging past `AROUND.swing`. Null when none up to `FASTEST_TURN`
 * does.
 */
function goRound(
  base: RideBase, route: FlightPathRoute, kept: readonly PathTurn[], around: readonly Bound[], at: Vec3, ends: WarpEnds, keel: number, reach: number,
): FlightPathRoute | null {
  const object = around.at(-1)!, from = kept.at(-1)?.until ?? 0, { seconds } = route, { end } = ends;
  const { position, heading } = poseAt(route, from), was = route.turns[kept.length]!;
  const across = (v: Vec3) => sub(v, scale(heading, dot(v, heading)));
  const turning = scale(across(was.axis), was.rate);
  // Dead centre, it passes over the top as the ship flies.
  let away = across(sub(at, object.center));
  if (length(away) < 1e-6 * object.radius) away = across(upOf(base.departure));
  if (length(away) < 1e-6) away = square(heading);
  const outward = normalize(cross(heading, normalize(away)));
  const bounds: FlightWorld = {
    colliders(center, reach, visit) {
      for (const o of around) if (distance(center, o.center) - o.radius < reach) visit({ kind: "SPHERE", center: o.center, radius: o.radius });
    },
    objects(center, reach, visit) {
      for (const o of around) if (distance(center, o.center) - o.radius < reach) visit(o.center, o.radius, false);
    },
  };
  // A way round at `rate`, or why not: "short" of clearing (or no way at all), or swinging "over" a half turn. Its turn
  // onto the end is found only roughly (`AROUND.slack`); the way round chosen is found exactly at the last.
  const attempt = (rate: number): FlightPathRoute | "short" | "over" => {
    const spin = add(turning, scale(outward, rate)), speed = length(spin), axis = speed > 0 ? scale(spin, 1 / speed) : square(heading);
    try {
      const abreast = closest({ ...base, turns: [...kept, { until: seconds, axis, rate: speed }], end, seconds }, from, seconds, object.center);
      if (abreast === null) return "short";
      if (speed * (abreast - from) > AROUND.swing) return "over";
      const taken = arrive(base, [...kept, { until: abreast, axis, rate: speed }], end, false, { guess: seconds, slack: AROUND.slack });
      const last = taken.turns.at(-1)!;
      if (Math.abs(last.rate) * (taken.seconds - abreast) > AROUND.swing) return "over";
      return firstHit(taken, keel, reach, bounds, null) ? "short" : taken;
    } catch {
      return "short";
    }
  };
  // Turned at `rate` from `from`, the ship is about rate·∫v(t)(t − from)dt aside by the time it comes abreast.
  const ahead = dot(sub(object.center, position), heading), passed = flightPathAlong(route, from).metres;
  const abreastAt = secondsAt(route, passed + Math.max(0, ahead));
  let moment = 0;
  for (let step = 0; step < 16; step++) {
    const t = from + (abreastAt - from) * (step + 0.5) / 16;
    moment += flightPathAlong(route, t).speed * (t - from) * (abreastAt - from) / 16;
  }
  const aside = Math.max(keel + reach, object.radius + keel + reach - length(across(sub(at, object.center))));
  let fast = Math.min(FASTEST_TURN, Math.max(AROUND.slowest, moment > 0 ? aside / moment : AROUND.slowest));
  let tried = attempt(fast), slow = 0;
  while (tried === "over" && fast > AROUND.slowest) { fast /= 2; tried = attempt(fast); }
  while (tried === "short" && fast < FASTEST_TURN) { slow = fast; fast *= 2; tried = attempt(fast); }
  // Short at `slow` and over at `fast`: any way round lies between.
  for (let step = 0; tried === "over" && step < AROUND.refine; step++) {
    const middle = (slow + fast) / 2;
    tried = attempt(middle);
    if (tried === "short") slow = middle; else fast = middle;
  }
  if (typeof tried === "string") return null;
  let found = tried;
  if (slow === 0) {
    // Clear at the first try: come down until it is not.
    for (slow = fast / 2; slow > AROUND.slowest; slow /= 2) {
      const below = attempt(slow);
      if (typeof below === "string") break;
      fast = slow; found = below;
    }
    if (slow <= AROUND.slowest) slow = 0;
  }
  for (let step = 0; step < AROUND.refine; step++) {
    const middle = (slow + fast) / 2, taken = attempt(middle);
    if (typeof taken === "string") slow = middle; else { fast = middle; found = taken; }
  }
  // Found roughly: found exactly from there, which stays clear (the bounds hold more than the slack).
  const last = found.turns.at(-1)!;
  try {
    const exact = arrive(base, found.turns.slice(0, -1), end, false, { guess: found.seconds, rate: last.rate });
    return firstHit(exact, keel, reach, bounds, null) ? null : exact;
  } catch {
    return null;
  }
}

/**
 * When `route`, between `from` and `to` seconds, comes nearest `center`: closing on it at `from`, the moment it starts to
 * draw away. Null when it is not closing at `from`, or still is at `to`. Scanned in at least `AROUND.scan` steps, none
 * turning the heading more than `AROUND.scanTurn`: a way round held over a long ride can circle back between coarser
 * steps and miss the moment it passed.
 */
function closest(route: FlightPathRoute, from: number, to: number, center: Vec3): number | null {
  const closing = (t: number) => {
    const { position, heading } = poseAt(route, t);
    return dot(heading, sub(position, center)) < 0;
  };
  if (!closing(from)) return null;
  const fastest = Math.max(...route.turns.map((turn, i) => reached(turn.rate, turn.until - (route.turns[i - 1]?.until ?? 0), route.turnRate)));
  const steps = Math.max(AROUND.scan, Math.ceil(fastest * (to - from) / AROUND.scanTurn));
  let low = from;
  for (let step = 1; step <= steps; step++) {
    let high = from + (to - from) * step / steps;
    if (closing(high)) { low = high; continue; }
    while (high - low > 1e-6) {
      const middle = (low + high) / 2;
      if (closing(middle)) low = middle; else high = middle;
    }
    return high;
  }
  return null;
}

/**
 * Where along `route` a ball of `reach` swept round the keel's length first comes into a solid it may not pass
 * (`passes`, given the ride's speed where it comes in; null: none passes); null when it never does. A ship that starts
 * close to a solid only counts if it closes in further.
 */
function firstHit(route: FlightPathRoute, keel: number, reach: number, world: FlightWorld, passes: Passes | null): Hit | null {
  for (const piece of pathPlan(route).pieces) {
    const hit = stopAlong(piece, 0, piece.seconds, keel, reach, world, passes);
    if (hit) return { metres: piece.metres + hit.metres, at: hit.at, solid: hit.solid };
  }
  return null;
}
type Passes = (solid: Collider, speed: number, acceleration: number) => boolean;
/** The seconds into `piece` at which it has come `metres` along it. */
function pieceSecondsAt(piece: PathPiece, metres: number): number {
  const { speed, acceleration } = piece;
  if (Math.abs(acceleration) < 1e-9) return metres / Math.max(speed, 1e-9);
  return (Math.sqrt(Math.max(0, speed * speed + 2 * acceleration * metres)) - speed) / acceleration;
}
/**
 * Metres into `piece`, between `from` and `to` seconds in, where the hull first comes within `reach` of a solid, the
 * point there and the solid; null when it never does. A span with no solid within reach of the ball round it is passed
 * whole; one with is halved, down to chords short and straight enough to sweep, so open space costs a few questions
 * however long the ride.
 */
function stopAlong(
  piece: PathPiece, from: number, to: number, keel: number, reach: number, world: FlightWorld, passes: Passes | null,
): { metres: number; at: Vec3; solid: Collider } | null {
  const a = pieceAt(piece, from), b = pieceAt(piece, to), span = distance(a, b);
  const start = travelled(piece, from), travel = travelled(piece, to) - start;
  if (!(travel > 1e-9)) return null;
  // The curve between lies in the ellipse round the chord whose points are `travel` from its two ends together.
  const bow = Math.sqrt(Math.max(0, travel * travel - span * span)) / 2;
  if (travel > CHORD_METRES || bow > SAGITTA) {
    if (world.objects) {
      let near = false;
      world.objects(scale(add(a, b), 0.5), travel / 2 + keel + reach, () => { near = true; });
      if (!near) return null;
    }
    const middle = (from + to) / 2;
    return stopAlong(piece, from, middle, keel, reach, world, passes) ?? stopAlong(piece, middle, to, keel, reach, world, passes);
  }
  const toward = normalize(sub(b, a)), swept = span + 2 * keel;
  const sweepStart = sub(a, scale(toward, keel)), sweepEnd = add(b, scale(toward, keel));
  let first = Infinity, met = null as Collider | null;
  world.colliders(scale(add(sweepStart, sweepEnd), 0.5), swept / 2 + reach, solid => {
    const hit = entry(sweepStart, sweepEnd, reach, solid);
    if (hit === null || hit >= first) return;
    if (passes) {
      // The ride's speed where the hull comes in, along a piece whose speed changes steadily.
      const into = start + Math.max(0, Math.min(span, hit * swept - keel)) * travel / span;
      if (passes(solid, piece.speed + piece.acceleration * pieceSecondsAt(piece, into), piece.acceleration)) return;
    }
    first = hit; met = solid;
  });
  if (!met) return null;
  const into = Math.max(0, Math.min(span, first * swept - keel));
  return { metres: start + into * travel / span, at: add(a, scale(toward, into)), solid: met };
}
/** The seconds into `route` at which it has come `metres`. */
function secondsAt(route: FlightPathRoute, metres: number): number {
  let low = 0, high = route.seconds;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (flightPathAlong(route, mid).metres < metres) low = mid; else high = mid;
  }
  return low;
}

/**
 * Absolute server-clock evaluation; reconnecting or a delayed tick cannot change the trip's duration. The nose follows
 * the route's travel direction and the departure's roll is carried along it (a turn of the nose turns the whole ship, up
 * included), so the ride keeps the attitude it was given and never turns to a planned facing. It ends at `arrivesAt`,
 * the route's end or earlier where a solid knocked it out (`warpRide`), in plain flight: at full throttle, along its
 * course there, at the speed the route hands back (`endSpeed`), carrying on in a straight line for a short overrun.
 * `roll` is the pilot's own turn about the nose, relative to the route's attitude: it rides on the pose and never
 * changes the route.
 */
export function flightPathState(ride: FlightPathRide, now: number, roll?: Pick<FlightState, "orientation" | "spin">): FlightState {
  const route = ride.route, arrived = now >= ride.arrivesAt;
  const ends = Math.min(route.seconds, (ride.arrivesAt - ride.startedAt) / 1000), whole = ends >= route.seconds - 1e-6;
  const elapsed = arrived ? whole ? route.seconds : ends : Math.max(0, (now - ride.startedAt) / 1000);
  const { piece, local } = locate(route, elapsed);
  const turn = axisAngle(piece.axis, turned(piece, local)), direction = rotate(turn, piece.heading);
  let position = arrived && whole ? [...route.end] as Vec3 : pieceAt(piece, local);
  let orientation = multiply(turn, piece.orientation);
  if (arrived) position = add(position, scale(direction, route.endSpeed * Math.min(RIDE_OVERRUN, (now - ride.arrivesAt) / 1000)));
  if (roll) orientation = multiply(orientation, roll.orientation);
  const handed = arrived ? route.endSpeed : piece.speed + piece.acceleration * local;
  return {
    position, orientation,
    spin: [0, 0, roll?.spin[2] ?? 0],
    velocity: handed > 0 ? scale(direction, handed) : [0, 0, 0],
    drift: [0, 0, 0],
    throttle: 1, stun: 0,
  };
}
