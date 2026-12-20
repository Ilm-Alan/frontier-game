import type { Enemy, Patrol, SpawnPoint } from "../../shared/content";
import type { RigKind } from "../../shared/rigs";
import type { Navigation } from "../../shared/navigation";
import type { Vec3 } from "../../shared/protocol/envelope";

/**
 * Anything on its rounds (an enemy's patrol or stroll, a person's walk) walks on from a rest only with a player within
 * WAKE_RANGE m of it; otherwise it sleeps where it rests and looks again every WAKE_CHECK_MS. Far past what a captain
 * can pick out on open ground.
 */
export const WAKE_RANGE = 220, WAKE_CHECK_MS = 1000;
/**
 * How far (m) a spawn of each kind strolls from its spawn point: a cart or a hover skitters about, a walker or a heavy
 * keeps nearer, a crane stays at its work. A Prime, an Elite or a Boss keeps half that, so its fight stays where it was
 * placed. Camps stand far enough apart for these whole ranges that no pull from range brings three.
 */
const STROLL_RANGE: Readonly<Record<RigKind, number>> = { CART: 6, HOVER: 6, WALKER: 5, HEAVY: 4, CRANE: 0, PERSON: 4 };

export const STROLL = { least: 1.5, legs: [2, 10], rest: [4, 10], lookShare: 0.5, look: [0.5, 1.6], lookRest: [2, 5], tries: 4 } as const;

/** How far a point strolls (m; 0: it stands): none on rounds, else its kind's. */
export function strollRange(enemy: Pick<Enemy, "rig" | "rank">, point: Pick<SpawnPoint, "patrol">): number {
  return point.patrol ? 0 : (STROLL_RANGE[enemy.rig as RigKind] ?? 0) * (enemy.rank === "NORMAL" ? 1 : 0.5);
}

/** A spot's own sequence of draws in [0, 1) (mulberry32, seeded by its id): each life of it strolls the same way. */
export function strollDraws(id: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < id.length; i++) state = Math.imul(state ^ id.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A draw between `span`'s two ends. */
export const between = (span: readonly [number, number], draw: () => number) => span[0] + (span[1] - span[0]) * draw();

/**
 * Where a stroller standing at `at` walks next: a point within `range` of `home` (evenly over the disc) that it walks
 * straight to over floor it can tread, STROLL.least away at least; null when STROLL.tries draws find none.
 */
export function strollTo(navigation: Navigation, at: Vec3, home: Vec3, range: number, draw: () => number): Vec3 | null {
  const least = Math.min(STROLL.least, range / 2);
  for (let i = 0; i < STROLL.tries; i++) {
    const angle = draw() * 2 * Math.PI, reach = range * Math.sqrt(draw());
    const x = home[0] + Math.sin(angle) * reach, z = home[2] + Math.cos(angle) * reach;
    const span = Math.hypot(x - at[0], z - at[2]);
    if (span < least) continue;
    // The floor under the point is found by following the floor out to it a step at a time, as the walk will. Looked
    // for from high over it, a scrapper in a lava tube found the ground over the tube's roof and never strolled.
    const n = Math.ceil(span / 0.2);
    let y = at[1];
    for (let k = 1; k <= n && Number.isFinite(y); k++) y = navigation.floorUnder([at[0] + (x - at[0]) * k / n, y, at[2] + (z - at[2]) * k / n]);
    if (!Number.isFinite(y)) continue;
    const to: Vec3 = [x, y, z];
    if (navigation.walkSegment(at, to)) return to;
  }
  return null;
}

/** Radians of turn between the points a rounded corner is drawn with: well inside a patrol's set-off tolerance. */
const ARC_STEP = 0.05;

/** Stop `i` of a spawn's rounds: 0 its spawn point (facing the spawn's yaw), then its patrol's stops in order. */
export function roundStop(patrol: Patrol, home: Vec3, homeYaw: number, i: number): { position: Readonly<Vec3>; yaw?: number; rest: number } {
  if (!i) return { position: home, yaw: homeYaw, rest: patrol.pause };
  const stop = patrol.stops[i - 1]!;
  return { position: stop.position, ...(stop.yaw === undefined ? {} : { yaw: stop.yaw }), rest: stop.pause ?? patrol.pause };
}

/**
 * The walk from `from` to stop `bound` of the rounds and on through every stop it rests no time at, to the first it
 * rests at (`bound` of the result; once round at most). Each walked-through stop's corner is rounded off by the widest
 * arc that fits in half of each stretch beside it and keeps to walkable floor; where none does it stays a corner. A
 * stop it cannot reach ends the walk as near as the floors allow, bound for that stop.
 */
export function patrolWalk(navigation: Navigation, from: Vec3, patrol: Patrol, home: Vec3, homeYaw: number, bound: number): { path: Vec3[]; bound: number } {
  const count = patrol.stops.length + 1, path: Vec3[] = [], corners: number[] = [];
  let at = from, to = bound;
  for (let n = 1; ; n++) {
    const stop = roundStop(patrol, home, homeYaw, to), leg = navigation.findPath(at, [...stop.position], 0);
    path.push(...leg.path);
    if (!leg.arrives || stop.rest > 0 || n === count) break;
    if (leg.path.length) corners.push(path.length - 1);
    at = path.at(-1) ?? at;
    to = (to + 1) % count;
  }
  return { path: rounded(navigation, from, path, corners), bound: to };
}

/** `path` (walked from `from`) with each of its `corners` (indices) replaced by an arc where one fits. */
function rounded(navigation: Navigation, from: Vec3, path: readonly Vec3[], corners: readonly number[]): Vec3[] {
  if (!corners.length) return [...path];
  const out: Vec3[] = [];
  let next = 0;
  for (let i = 0; i < path.length; i++) {
    const corner = path[i]!;
    if (corners[next] !== i) {
      out.push(corner);
      continue;
    }
    next++;
    const arc = i + 1 < path.length ? arcAt(navigation, i ? path[i - 1]! : from, corner, path[i + 1]!) : null;
    if (arc) out.push(...arc);
    else out.push(corner);
  }
  return out;
}

/** The arc rounding the corner at `v` between the stretches from `a` and to `b`, its ends included; null if none fits. */
function arcAt(navigation: Navigation, a: Vec3, v: Vec3, b: Vec3): Vec3[] | null {
  const inX = v[0] - a[0], inZ = v[2] - a[2], outX = b[0] - v[0], outZ = b[2] - v[2];
  const inLength = Math.hypot(inX, inZ), outLength = Math.hypot(outX, outZ);
  if (inLength < 1e-6 || outLength < 1e-6) return null;
  const ux = inX / inLength, uz = inZ / inLength, wx = outX / outLength, wz = outZ / outLength;
  const cross = ux * wz - uz * wx, bend = Math.atan2(Math.abs(cross), ux * wx + uz * wz);
  // Straight on, or doubling back: nothing to round.
  if (bend < 1e-3 || bend > Math.PI - 1e-3) return null;
  const tangent = Math.min(inLength, outLength) / 2, radius = tangent / Math.tan(bend / 2), side = Math.sign(cross);
  const start: Vec3 = [v[0] - ux * tangent, v[1] + (a[1] - v[1]) * tangent / inLength, v[2] - uz * tangent];
  const end: Vec3 = [v[0] + wx * tangent, v[1] + (b[1] - v[1]) * tangent / outLength, v[2] + wz * tangent];
  // The centre lies to the inside of the turn, square off the way in from where the arc starts.
  const cx = start[0] - side * uz * radius, cz = start[2] + side * ux * radius;
  const from = Math.atan2(start[2] - cz, start[0] - cx), steps = Math.ceil(bend / ARC_STEP);
  const arc: Vec3[] = [start];
  for (let k = 1; k < steps; k++) {
    const angle = from + side * bend * k / steps, t = k / steps;
    arc.push([cx + radius * Math.cos(angle), start[1] + (end[1] - start[1]) * t, cz + radius * Math.sin(angle)]);
  }
  arc.push(end);
  for (let k = 1; k < arc.length; k++) if (!navigation.walkSegment(arc[k - 1]!, arc[k]!)) return null;
  return arc;
}
