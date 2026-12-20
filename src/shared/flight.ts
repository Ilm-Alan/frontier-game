// The arcade flight model: full 3D, client-predicted and stepped by
// the system shard from the pilot's input. A fast, arcade-tuned flight sim:
// - A held turn key builds to its full rate over HANDLING.rampSeconds, so a tap nudges the nose and a hold turns
// steadily; let go, the turn stops within HANDLING.response. Every axis turns in the ship's own frame, with no
// preferred horizon. Roll is held where the pilot leaves it; cosmetic yaw bank belongs to client rendering.
// - Powered motion follows the nose, keeping speed; collision momentum remains in world space until damped.
// - Throttle stays where set, targeting its share of top speed. Lower settings shed speed; Space at zero brakes hard.
// - A knock off a solid releases the engines briefly; its world-space momentum never changes the attitude.
// Ordinary solids bounce; near-surface orbital shells preserve tangential flight. Civilian traffic is non-solid.
// Units: metres, seconds, radians. +y up; a body's nose is local +z, its up +y, its right −x (yaw 0 faces +z).
import { registerWords } from "./copy";
import { SHIP_STOCK } from "../../content/ships";
import { isFlatKind, UPGRADE_FLIGHT, type FlightKey, type ShipUpgrade, type UpgradeFlightKey } from "./content/types";

export type Vec3 = [number, number, number];
/** x, y, z, w. */
export type Quat = [number, number, number, number];

// ---- math --------------------------------------------------------------------------------------------------------

/** Vector outputs may alias their inputs; omitted outputs return independent values. */
export function add(a: readonly number[], b: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  out[0] = a[0]! + b[0]!; out[1] = a[1]! + b[1]!; out[2] = a[2]! + b[2]!;
  return out;
}
export function sub(a: readonly number[], b: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  out[0] = a[0]! - b[0]!; out[1] = a[1]! - b[1]!; out[2] = a[2]! - b[2]!;
  return out;
}
export function scale(a: readonly number[], s: number, out: Vec3 = [0, 0, 0]): Vec3 {
  out[0] = a[0]! * s; out[1] = a[1]! * s; out[2] = a[2]! * s;
  return out;
}
export const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
export function cross(a: readonly number[], b: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const x = a[1]! * b[2]! - a[2]! * b[1]!, y = a[2]! * b[0]! - a[0]! * b[2]!, z = a[0]! * b[1]! - a[1]! * b[0]!;
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}
export const length = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);
export const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
export function normalize(a: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const l = length(a);
  out[0] = l > 0 ? a[0]! / l : 0; out[1] = l > 0 ? a[1]! / l : 0; out[2] = l > 0 ? a[2]! / l : 1;
  return out;
}
/** `q` applied to `v`. */
export function rotate(q: readonly number[], v: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!, vx = v[0]!, vy = v[1]!, vz = v[2]!;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}
/** `a` after `b` (apply b, then a). */
export function multiply(a: readonly number[], b: readonly number[], out: Quat = [0, 0, 0, 1]): Quat {
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!, bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}
export const conjugate = (q: readonly number[]): Quat => [-q[0]!, -q[1]!, -q[2]!, q[3]!];
export function normalizeQuat(q: readonly number[], out: Quat = [0, 0, 0, 1]): Quat {
  const l = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1;
  out[0] = q[0]! / l; out[1] = q[1]! / l; out[2] = q[2]! / l; out[3] = q[3]! / l;
  return out;
}
export function axisAngle(axis: readonly number[], angle: number, out: Quat = [0, 0, 0, 1]): Quat {
  const s = Math.sin(angle / 2);
  out[0] = axis[0]! * s; out[1] = axis[1]! * s; out[2] = axis[2]! * s; out[3] = Math.cos(angle / 2);
  return out;
}
/** The rotation that turns local +z to `forward` and local +y as near `up` as it can. */
export function lookRotation(forward: readonly number[], up?: readonly number[], out: Quat = [0, 0, 0, 1]): Quat {
  const l = length(forward);
  const fx = l > 0 ? forward[0]! / l : 0, fy = l > 0 ? forward[1]! / l : 0, fz = l > 0 ? forward[2]! / l : 1;
  const ux = up?.[0] ?? 0, uy = up?.[1] ?? 1, uz = up?.[2] ?? 0;
  let xx = uy * fz - uz * fy, xy = uz * fx - ux * fz, xz = ux * fy - uy * fx;
  if (Math.hypot(xx, xy, xz) < 1e-6) {
    if (Math.abs(fx) < 0.9) { xx = 0; xy = -fz; xz = fy; }
    else { xx = -fy; xy = fx; xz = 0; }
  }
  const xl = Math.hypot(xx, xy, xz);
  xx = xl > 0 ? xx / xl : 0; xy = xl > 0 ? xy / xl : 0; xz = xl > 0 ? xz / xl : 1;
  const yx = fy * xz - fz * xy, yy = fz * xx - fx * xz, yz = fx * xy - fy * xx;
  const trace = xx + yy + fz;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    out[0] = (yz - fy) * s; out[1] = (fx - xz) * s; out[2] = (xy - yx) * s; out[3] = 0.25 / s;
  } else if (xx > yy && xx > fz) {
    const s = 2 * Math.sqrt(1 + xx - yy - fz);
    out[0] = 0.25 * s; out[1] = (yx + xy) / s; out[2] = (fx + xz) / s; out[3] = (yz - fy) / s;
  } else if (yy > fz) {
    const s = 2 * Math.sqrt(1 + yy - xx - fz);
    out[0] = (yx + xy) / s; out[1] = 0.25 * s; out[2] = (fy + yz) / s; out[3] = (fx - xz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + fz - xx - yy);
    out[0] = (fx + xz) / s; out[1] = (fy + yz) / s; out[2] = 0.25 * s; out[3] = (xy - yx) / s;
  }
  return normalizeQuat(out, out);
}
/** Spherical interpolation, the short way round. */
export function slerp(a: readonly number[], b: readonly number[], t: number, out: Quat = [0, 0, 0, 1]): Quat {
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!;
  let [bx, by, bz, bw] = b as Quat;
  let cos = ax * bx + ay * by + az * bz + aw * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (cos > 0.9995) {
    out[0] = ax + (bx - ax) * t; out[1] = ay + (by - ay) * t; out[2] = az + (bz - az) * t; out[3] = aw + (bw - aw) * t;
    return normalizeQuat(out, out);
  }
  const angle = Math.acos(cos), sin = Math.sin(angle);
  const wa = Math.sin((1 - t) * angle) / sin, wb = Math.sin(t * angle) / sin;
  out[0] = ax * wa + bx * wb; out[1] = ay * wa + by * wb; out[2] = az * wa + bz * wb; out[3] = aw * wa + bw * wb;
  return out;
}

const FORWARD: Vec3 = [0, 0, 1], UP: Vec3 = [0, 1, 0], RIGHT: Vec3 = [-1, 0, 0];
export const forwardOf = (q: readonly number[], out?: Vec3) => rotate(q, FORWARD, out);
export const upOf = (q: readonly number[], out?: Vec3) => rotate(q, UP, out);
export const rightOf = (q: readonly number[], out?: Vec3) => rotate(q, RIGHT, out);

// ---- stats -------------------------------------------------------------------------------------------------------

/**
 * A ship's flight numbers: SHIP_STOCK's (content/ships.ts; every hull flies alike) times its captain's active upgrades'
 * multipliers (content/upgrades.ts), with its hull's own size, or the flight sandbox's live overrides.
 * - maxSpeed m/s at full throttle; accel m/s² also sets the throttle's rising speed request.
 * - brake m/s² sets the falling request and held braking; idle overspeed sheds at one third that rate.
 * - warpPace × divides a Warp's seconds (shared/flight-path.ts `warpPlan`); 1 is stock, and it is independent of local flight.
 * - pitchRate, yawRate, rollRate rad/s at full input.
 * - Powered motion follows the nose. driftGrip 1/s damps external collision motion independently.
 * - radius m: the hull's thickness, and keel m: the half-length of its spine (each hull's own, for its model). The hull
 * collides as spheres of `radius` strung along the nose from −keel to +keel (keelOffsets), so a long ship's nose and
 * tail meet what they touch.
 */
export type FlightStats = Record<FlightKey, number>;

/** The handling constants every hull shares (not authored per ship). */
export const HANDLING = {
  /**
 * Seconds for a turn key held from rest to build the turn to its full rate, at an even angular acceleration: a tap
 * of a twentieth of a second nudges the nose a degree or so, and a hold settles into its steady rate.
 */
  rampSeconds: 0.2,
  /** Seconds for a turn rate to fall about two-thirds of the way to a smaller (or reversed) input: the nose stops at once. */
  response: 0.06,
  /** Normal restitution and tangent retention: skim along a surface rather than ricochet far away. */
  restitution: 0.35,
  friction: 0.96,
  /** A brief engine release, proportional to inward speed, only for bounces. */
  stun: 0.18,
  stunAt: 60,
  stunFrom: 4,
  /**
   * A head-on collision at the ship's own top speed costs `shieldBite` of full Shields. The cost grows with the square
   * of inward speed as a share of top speed, so grazes and glancing hits stay cheap. A living ship keeps at least one point.
   */
  shieldBite: 0.9,
  /**
 * Simulation substep, seconds: client and server integrate the same steps whatever their frame rate (the server's
 * 0.1 s tick is 12 of them). Near ordinary solids a step is split further so the hull never travels more than half its
 * radius between contact checks, at any speed (stepFlight), so no hull passes through the thinnest plate.
 */
  substep: 1 / 120,
} as const;

/** The sandbox's slider ranges and labels for each tunable stat (src/client/dev/tuning.ts). */
export const FLIGHT_TUNING: Readonly<Record<FlightKey, { min: number; max: number; step: number; label: string; unit: string }>> = registerWords("flight tuning labels", "control", {
  maxSpeed: { min: 20, max: 400, step: 5, label: "Top speed", unit: "m/s" },
  accel: { min: 5, max: 200, step: 1, label: "Acceleration", unit: "m/s²" },
  brake: { min: 10, max: 500, step: 5, label: "Braking", unit: "m/s²" },
  warpPace: { min: 0.5, max: 2, step: 0.05, label: "Warp pace", unit: "×" },
  pitchRate: { min: 0.2, max: 5, step: 0.05, label: "Pitch rate", unit: "rad/s" },
  yawRate: { min: 0.2, max: 5, step: 0.05, label: "Turn rate", unit: "rad/s" },
  rollRate: { min: 0.2, max: 8, step: 0.05, label: "Roll rate", unit: "rad/s" },
  driftGrip: { min: 0, max: 5, step: 0.05, label: "Knock damping", unit: "1/s" },
  radius: { min: 1, max: 20, step: 0.1, label: "Hull radius", unit: "m" },
  keel: { min: 0, max: 40, step: 0.1, label: "Hull half-length", unit: "m" },
}, tuning => Object.values(tuning).map(({ label }) => label));
export const FLIGHT_KEYS = Object.keys(FLIGHT_TUNING) as FlightKey[];

/**
 * Apply the flight kinds' upgrades (UPGRADE_FLIGHT) in place to caller-owned stock or full flight stats: each kind's
 * highest tier among `upgrades`, as only the highest learned is active. A flat kind (speed, acceleration, braking) adds
 * its amount; warp pace multiplies.
 */
export function applyFlightUpgrades(stats: Record<UpgradeFlightKey, number>, upgrades: readonly Pick<ShipUpgrade, "kind" | "gain" | "amount">[]): void {
  const gains = new Map<UpgradeFlightKey, number>(), amounts = new Map<UpgradeFlightKey, number>();
  for (const upgrade of upgrades) for (const key of UPGRADE_FLIGHT[upgrade.kind] ?? []) {
    if (isFlatKind(upgrade.kind)) amounts.set(key, Math.max(amounts.get(key) ?? 0, upgrade.amount ?? 0));
    else gains.set(key, Math.max(gains.get(key) ?? 1, upgrade.gain ?? 1));
  }
  for (const [key, gain] of gains) stats[key] *= gain;
  for (const [key, amount] of amounts) stats[key] += amount;
}

/** A hull's flight numbers: SHIP_STOCK's with `upgrades` applied and the hull's size, then any overrides (absolute values) on top. */
export function flightStats(
  hull: { readonly radius: number; readonly keel: number },
  upgrades: readonly Pick<ShipUpgrade, "kind" | "gain" | "amount">[],
  overrides: Readonly<Partial<Record<FlightKey, number>>> = {},
): FlightStats {
  const stats: FlightStats = { ...SHIP_STOCK.flight, radius: hull.radius, keel: hull.keel };
  applyFlightUpgrades(stats, upgrades);
  for (const [key, value] of Object.entries(overrides)) if (value !== undefined) stats[key as FlightKey] = value;
  return stats;
}
/** Clamps sandbox overrides to FLIGHT_TUNING's ranges, dropping unknown keys and non-numbers. */
export function cleanOverrides(patch: Readonly<Record<string, unknown>>): Partial<FlightStats> {
  const clean: Partial<FlightStats> = {};
  for (const key of FLIGHT_KEYS) {
    const value = patch[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    clean[key] = Math.min(FLIGHT_TUNING[key].max, Math.max(FLIGHT_TUNING[key].min, value));
  }
  return clean;
}

// ---- state and input ---------------------------------------------------------------------------------------------

/**
 * Keyboard steering in [−1, 1]. Pitch +1 raises the nose, yaw +1 turns right, roll +1 lowers the right wing.
 * Throttle up and down are held controls; down wins when both are held.
 */
export interface FlightInput {
  pitch: number; yaw: number; roll: number;
  throttleUp: boolean; throttleDown: boolean;
}
export const IDLE_INPUT: Readonly<FlightInput> = { pitch: 0, yaw: 0, roll: 0, throttleUp: false, throttleDown: false };

export interface FlightState {
  position: Vec3;
  velocity: Vec3;
  /** World-space collision motion, separate from nose-following propulsion. */
  drift: Vec3;
  /** Pilot-controlled pitch, yaw and deliberate roll; cosmetic bank is never simulated. */
  orientation: Quat;
  /** Smoothed body turn rates, rad/s. */
  spin: Vec3;
  /** The persistent engine setting, 0–1. */
  throttle: number;
  /** Seconds of engine release after a solid impact. */
  stun: number;
}

export function restingState(position: Vec3, orientation: Quat): FlightState {
  return {
    position: [...position], velocity: [0, 0, 0], drift: [0, 0, 0], orientation: [...orientation], spin: [0, 0, 0],
    throttle: 0, stun: 0,
  };
}
export const cloneState = (s: FlightState): FlightState => ({
  ...s, position: [...s.position], velocity: [...s.velocity], drift: [...s.drift], orientation: [...s.orientation], spin: [...s.spin],
});
export const speedOf = (s: Pick<FlightState, "velocity">) => length(s.velocity);

// ---- collision ---------------------------------------------------------------------------------------------------

/** Static solids: spheres, oriented boxes (with the generator's 24-corner chamfer), and ellipsoidal tanks. */
export type Collider = (
  | { kind: "SPHERE"; center: Vec3; radius: number }
  | { kind: "BOX"; center: Vec3; orientation: Quat; half: Vec3; bevel?: number }
  | { kind: "ELLIPSOID"; center: Vec3; orientation: Quat; half: Vec3 }
) & { response?: "SLIDE" };
/** The static world flight meets: its solids. */
export interface FlightWorld {
  /** Visits every collider that may lie within `reach` of `center`. */
  colliders(center: Vec3, reach: number, visit: (collider: Collider) => void): void;
  /**
   * Visits the bound (centre and radius) of every whole object that may lie within `reach` of `center`, holding all its
   * solids: a planet's shell, a station, a site, a field. A long sweep passes open space by them without listing pieces,
   * and Warp goes round them. `loose` marks a field's or a site's pieces, which a Warp at speed may pass through; a
   * planet's shell and a station never are. A world without it is taken to have solids everywhere
   * and no objects to go round.
   */
  objects?(center: Vec3, reach: number, visit: (center: Vec3, radius: number, loose: boolean) => void): void;
}
export const EMPTY_WORLD: FlightWorld = { colliders() {}, objects() {} };
/** The radius of a sphere about a solid's centre that holds it. */
export function colliderBound(solid: Collider): number {
  return solid.kind === "SPHERE" ? solid.radius : solid.kind === "BOX" ? length(solid.half) : Math.max(...solid.half);
}

export interface Contact { depth: number; normal: Vec3 }

// Internal scratch never escapes a contact. The flight solver supplies its result too: no per-probe allocation.
const nearestSurface: Vec3 = [0, 0, 0];
const flightContact: Contact = { depth: 0, normal: [0, 0, 0] };
const INVERSE_SQRT3 = 1 / Math.sqrt(3);

function contactResult(depth: number, x: number, y: number, z: number, rotation: Quat | null, out?: Contact): Contact {
  out ??= { depth: 0, normal: [0, 0, 0] };
  out.depth = depth;
  if (rotation) {
    const [qx, qy, qz, qw] = rotation;
    const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
    out.normal[0] = x + qw * tx + qy * tz - qz * ty;
    out.normal[1] = y + qw * ty + qz * tx - qx * tz;
    out.normal[2] = z + qw * tz + qx * ty - qy * tx;
  } else {
    out.normal[0] = x; out.normal[1] = y; out.normal[2] = z;
  }
  return out;
}

function nearerSurface(x: number, y: number, z: number, qx: number, qy: number, qz: number, best: number): number {
  const dx = x - qx, dy = y - qy, dz = z - qz, squared = dx * dx + dy * dy + dz * dz;
  if (squared >= best) return best;
  nearestSurface[0] = qx; nearestSurface[1] = qy; nearestSurface[2] = qz;
  return squared;
}

/** Symmetry reduces the chamfered hull's surface to three face rectangles, three edge rectangles and one triangle. */
function nearestBoxSurface(x: number, y: number, z: number, hx: number, hy: number, hz: number, bevel: number): void {
  if (!bevel) {
    nearestSurface[0] = Math.min(x, hx); nearestSurface[1] = Math.min(y, hy); nearestSurface[2] = Math.min(z, hz);
    return;
  }
  const ix = hx - bevel, iy = hy - bevel, iz = hz - bevel;
  let best = nearerSurface(x, y, z, hx, Math.min(y, iy), Math.min(z, iz), Infinity);
  best = nearerSurface(x, y, z, Math.min(x, ix), hy, Math.min(z, iz), best);
  best = nearerSurface(x, y, z, Math.min(x, ix), Math.min(y, iy), hz, best);
  const xy = Math.max(ix, Math.min(hx, (x - y + hx + hy - bevel) / 2));
  best = nearerSurface(x, y, z, xy, hx + hy - bevel - xy, Math.min(z, iz), best);
  const xz = Math.max(ix, Math.min(hx, (x - z + hx + hz - bevel) / 2));
  best = nearerSurface(x, y, z, xz, Math.min(y, iy), hx + hz - bevel - xz, best);
  const yz = Math.max(iy, Math.min(hy, (y - z + hy + hz - bevel) / 2));
  best = nearerSurface(x, y, z, Math.min(x, ix), yz, hy + hz - bevel - yz, best);
  const off = (x + y + z - hx - hy - hz + 2 * bevel) / 3;
  const qx = x - off, qy = y - off, qz = z - off;
  if (qx >= ix && qy >= iy && qz >= iz) nearerSurface(x, y, z, qx, qy, qz, best);
}

/** The Euclidean nearest point, not an expanded-axis approximation (which invents invisible tank corners). */
function nearestEllipsoidSurface(x: number, y: number, z: number, hx: number, hy: number, hz: number, inside: boolean): void {
  const ax = hx * hx, ay = hy * hy, az = hz * hz, shortest = Math.min(ax, ay, az);
  // Inside, a zero component on the shortest axis can put the nearest point at the Lagrange multiplier's pole.
  if (inside && (ax !== shortest || x < 1e-9) && (ay !== shortest || y < 1e-9) && (az !== shortest || z < 1e-9)) {
    const qx = ax > shortest ? ax * x / (ax - shortest) : 0;
    const qy = ay > shortest ? ay * y / (ay - shortest) : 0;
    const qz = az > shortest ? az * z / (az - shortest) : 0;
    const metric = qx * qx / ax + qy * qy / ay + qz * qz / az;
    if (metric <= 1) {
      const lift = Math.sqrt(shortest * (1 - metric));
      nearestSurface[0] = ax === shortest ? lift : qx;
      nearestSurface[1] = ax !== shortest && ay === shortest ? lift : qy;
      nearestSurface[2] = ax !== shortest && ay !== shortest && az === shortest ? lift : qz;
      return;
    }
  }
  let lo = inside ? -shortest : 0, hi = inside ? 0 : Math.max(hx, hy, hz) * Math.hypot(x, y, z);
  let lambda = (lo + hi) / 2;
  for (let k = 0; k < 64; k++) {
    const dx = ax + lambda, dy = ay + lambda, dz = az + lambda;
    const fx = ax * x * x / (dx * dx), fy = ay * y * y / (dy * dy), fz = az * z * z / (dz * dz);
    const f = fx + fy + fz - 1;
    if (Math.abs(f) < 1e-13 || hi - lo < 1e-13) break;
    if (f > 0) lo = lambda; else hi = lambda;
    const derivative = -2 * (fx / dx + fy / dy + fz / dz);
    const next = lambda - f / derivative;
    lambda = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  nearestSurface[0] = ax * x / (ax + lambda);
  nearestSurface[1] = ay * y / (ay + lambda);
  nearestSurface[2] = az * z / (az + lambda);
}

/** Sphere penetration and escape normal; callers in a hot loop reuse `out`, while ordinary callers own their result. */
export function contact(center: Vec3, radius: number, collider: Collider, out?: Contact): Contact | null {
  const dx = center[0] - collider.center[0], dy = center[1] - collider.center[1], dz = center[2] - collider.center[2];
  if (collider.kind === "SPHERE") {
    const l = Math.hypot(dx, dy, dz), depth = radius + collider.radius - l;
    if (depth <= 0) return null;
    return l > 1e-9 ? contactResult(depth, dx / l, dy / l, dz / l, null, out) : contactResult(depth, 0, 1, 0, null, out);
  }
  const [qx, qy, qz, qw] = collider.orientation;
  const tx = 2 * (-qy * dz + qz * dy), ty = 2 * (-qz * dx + qx * dz), tz = 2 * (-qx * dy + qy * dx);
  const lx = dx + qw * tx - qy * tz + qz * ty, ly = dy + qw * ty - qz * tx + qx * tz, lz = dz + qw * tz - qx * ty + qy * tx;
  const x = Math.abs(lx), y = Math.abs(ly), z = Math.abs(lz), sx = lx < 0 ? -1 : 1, sy = ly < 0 ? -1 : 1, sz = lz < 0 ? -1 : 1;
  const [hx, hy, hz] = collider.half;
  if (x >= hx + radius || y >= hy + radius || z >= hz + radius) return null;
  let inside: boolean;
  if (collider.kind === "BOX") {
    let gap = hx - x, nx = 1, ny = 0, nz = 0;
    if (hy - y < gap) { gap = hy - y; nx = 0; ny = 1; }
    if (hz - z < gap) { gap = hz - z; nx = 0; ny = 0; nz = 1; }
    const bevel = collider.bevel ?? 0;
    if (bevel) {
      const xy = (hx + hy - bevel - x - y) * Math.SQRT1_2;
      if (xy < gap) { gap = xy; nx = Math.SQRT1_2; ny = Math.SQRT1_2; nz = 0; }
      const xz = (hx + hz - bevel - x - z) * Math.SQRT1_2;
      if (xz < gap) { gap = xz; nx = Math.SQRT1_2; ny = 0; nz = Math.SQRT1_2; }
      const yz = (hy + hz - bevel - y - z) * Math.SQRT1_2;
      if (yz < gap) { gap = yz; nx = 0; ny = Math.SQRT1_2; nz = Math.SQRT1_2; }
      const xyz = (hx + hy + hz - 2 * bevel - x - y - z) * INVERSE_SQRT3;
      if (xyz < gap) { gap = xyz; nx = ny = nz = INVERSE_SQRT3; }
    }
    if (gap >= 0) return gap + radius > 0 ? contactResult(gap + radius, nx * sx, ny * sy, nz * sz, collider.orientation, out) : null;
    // A facet-distance bound rejects most near-station probes before finding the actual nearest edge/vertex.
    if (-gap >= radius) return null;
    nearestBoxSurface(x, y, z, hx, hy, hz, bevel);
    inside = false;
  } else {
    const metric = x * x / (hx * hx) + y * y / (hy * hy) + z * z / (hz * hz);
    inside = metric < 1;
    if (!inside && Math.min(hx, hy, hz) * (Math.sqrt(metric) - 1) >= radius) return null;
    nearestEllipsoidSurface(x, y, z, hx, hy, hz, inside);
  }
  const ox = x - nearestSurface[0], oy = y - nearestSurface[1], oz = z - nearestSurface[2], l = Math.hypot(ox, oy, oz);
  const depth = radius + (inside ? l : -l);
  if (depth <= 0) return null;
  if (l < 1e-9) {
    const nx = lx / (hx * hx), ny = ly / (hy * hy), nz = lz / (hz * hz), length = Math.hypot(nx, ny, nz);
    return contactResult(depth, nx / length, ny / length, nz / length, collider.orientation, out);
  }
  const sign = inside ? -1 : 1;
  return contactResult(depth, sign * ox * sx / l, sign * oy * sy / l, sign * oz * sz / l, collider.orientation, out);
}

/**
 * Where along the nose (m from the ship's origin) the hull's collision spheres sit: −keel to +keel, at most `radius`
 * apart (so the chain is never thinner than √(radius² − (radius/2)²) between two of them), one sphere when keel is 0.
 */
export function keelOffsets(stats: Pick<FlightStats, "radius" | "keel">): number[] {
  const gaps = Math.ceil((2 * stats.keel) / stats.radius);
  return gaps > 0 ? Array.from({ length: gaps + 1 }, (_, i) => -stats.keel + (2 * stats.keel * i) / gaps) : [0];
}

/** First contact fraction [0,1] of a swept hull sphere. Optional scratch is caller-owned and must not alias inputs. */
export function flightPathEntry(
  position: Vec3, velocity: Vec3, radius: number, seconds: number, solid: Collider,
  scratch?: { position: Vec3; velocity: Vec3; inverse: Quat },
): number | null {
  const p = sub(position, solid.center, scratch?.position), v = scale(velocity, seconds, scratch?.velocity);
  if (solid.kind !== "SPHERE") {
    const inverse = scratch?.inverse ?? [0, 0, 0, 1] as Quat;
    inverse[0] = -solid.orientation[0]; inverse[1] = -solid.orientation[1];
    inverse[2] = -solid.orientation[2]; inverse[3] = solid.orientation[3];
    rotate(inverse, p, p); rotate(inverse, v, v);
    if (solid.kind === "BOX") {
      let near = 0, far = 1;
      for (let k = 0; k < 3; k++) {
        const extent = solid.half[k]! + radius, origin = p[k]!, direction = v[k]!;
        if (Math.abs(direction) < 1e-12) {
          if (Math.abs(origin) > extent) return null;
        } else {
          const a = (-extent - origin) / direction, b = (extent - origin) / direction;
          near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
          if (near > far) return null;
        }
      }
      return near;
    }
    for (let k = 0; k < 3; k++) { p[k] = p[k]! / (solid.half[k]! + radius); v[k] = v[k]! / (solid.half[k]! + radius); }
  } else {
    const extent = solid.radius + radius;
    for (let k = 0; k < 3; k++) { p[k] = p[k]! / extent; v[k] = v[k]! / extent; }
  }
  const c = dot(p, p) - 1;
  if (c <= 0) return 0;
  const a = dot(v, v), b = dot(p, v), discriminant = b * b - a * c;
  if (a <= 0 || b >= 0 || discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * Ordinary solids lose inward velocity to HANDLING.restitution and keep the tangent's HANDLING.friction.
 * The ship leaves at no more than normal speed. Returns the inward speed, 0 when the ship was not closing.
 */
function bounce(velocity: Vec3, normal: Vec3, maxSpeed: number): number {
  const inward = dot(velocity, normal);
  if (inward >= 0) return 0;
  const out = -inward * HANDLING.restitution;
  velocity[0] = (velocity[0] - normal[0] * inward) * HANDLING.friction + normal[0] * out;
  velocity[1] = (velocity[1] - normal[1] * inward) * HANDLING.friction + normal[1] * out;
  velocity[2] = (velocity[2] - normal[2] * inward) * HANDLING.friction + normal[2] * out;
  const speed = length(velocity);
  if (speed > maxSpeed) for (let k = 0; k < 3; k++) velocity[k] = velocity[k]! * maxSpeed / speed;
  return -inward;
}

/** Orbital shells remove only inward speed: no rebound, tangent friction, stun or control interruption. */
function slide(velocity: Vec3, normal: Vec3): number {
  const inward = dot(velocity, normal);
  if (inward >= 0) return 0;
  for (let k = 0; k < 3; k++) velocity[k] = velocity[k]! - normal[k]! * inward;
  return -inward;
}

/**
 * Recover an embedded hull, then sweep every keel sphere to its earliest shell contact. Spend the remaining time
 * along the tangent, sweeping again in case another hull sphere or body blocks it. A bounded contact loop leaves
 * unspent travel in place, never advances through an unresolved shell. Attitude and thrust still run every substep.
 */
function moveAlongShells(position: Vec3, forward: Vec3, velocity: Vec3, stats: FlightStats, offsets: readonly number[],
  solids: readonly Collider[], seconds: number, center: Vec3, normal: Vec3): number {
  let impact = 0;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const solid of solids) {
      if (solid.kind !== "SPHERE" || solid.response !== "SLIDE") continue;
      for (const offset of offsets) {
        for (let k = 0; k < 3; k++) center[k] = position[k]! + forward[k]! * offset;
        const hit = contact(center, stats.radius, solid, flightContact);
        if (!hit) continue;
        for (let k = 0; k < 3; k++) position[k] = position[k]! + hit.normal[k]! * (hit.depth + 1e-6);
        impact = Math.max(impact, slide(velocity, hit.normal));
        moved = true;
      }
    }
    if (!moved) break;
  }
  let remaining = seconds;
  for (let pass = 0; pass < 8 && remaining > 0; pass++) {
    const a = dot(velocity, velocity);
    let first = remaining, found = false;
    for (const solid of solids) {
      if (solid.kind !== "SPHERE" || solid.response !== "SLIDE") continue;
      const radius = solid.radius + stats.radius;
      for (const offset of offsets) {
        const x = position[0] + forward[0] * offset - solid.center[0];
        const y = position[1] + forward[1] * offset - solid.center[1];
        const z = position[2] + forward[2] * offset - solid.center[2];
        const b = x * velocity[0] + y * velocity[1] + z * velocity[2];
        if (a === 0 || b >= 0) continue;
        const c = x * x + y * y + z * z - radius * radius, discriminant = b * b - a * c;
        if (discriminant < 0) continue;
        const time = c <= 0 ? 0 : c / (-b + Math.sqrt(discriminant));
        if (time > first) continue;
        first = time; found = true;
        normal[0] = x + velocity[0] * time; normal[1] = y + velocity[1] * time; normal[2] = z + velocity[2] * time;
        normalize(normal, normal);
      }
    }
    for (let k = 0; k < 3; k++) position[k] = position[k]! + velocity[k]! * first;
    if (!found) break;
    impact = Math.max(impact, slide(velocity, normal));
    for (let k = 0; k < 3; k++) position[k] = position[k]! + normal[k]! * 1e-6;
    remaining -= first;
  }
  return impact;
}

/** Resolves hull penetration: orbital shells slide, ordinary solids bounce. */
function collide(position: Vec3, forward: Vec3, velocity: Vec3, stats: FlightStats, offsets: readonly number[], solids: readonly Collider[],
  result: { impact: number; bounced: number }, center: Vec3): void {
  let impact = 0, bounced = 0;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const offset of offsets) for (const solid of solids) {
      for (let k = 0; k < 3; k++) center[k] = position[k]! + forward[k]! * offset;
      const hit = contact(center, stats.radius, solid, flightContact);
      if (!hit) continue;
      position[0] += hit.normal[0] * hit.depth; position[1] += hit.normal[1] * hit.depth; position[2] += hit.normal[2] * hit.depth;
      if (solid.response === "SLIDE") {
        impact = Math.max(impact, slide(velocity, hit.normal));
      } else {
        const inward = bounce(velocity, hit.normal, stats.maxSpeed);
        impact = Math.max(impact, inward);
        bounced = Math.max(bounced, inward);
      }
      moved = true;
    }
    if (!moved) break;
  }
  result.impact = impact; result.bounced = bounced;
}

/** Whether the hull at `position` overlaps the static world, past a hair. */
function overlaps(position: readonly number[], forward: Vec3, stats: FlightStats, offsets: readonly number[], solids: readonly Collider[], center: Vec3): boolean {
  for (const offset of offsets) {
    for (let k = 0; k < 3; k++) center[k] = position[k]! + forward[k]! * offset;
    for (const solid of solids) if ((contact(center, stats.radius, solid, flightContact)?.depth ?? 0) > 1e-3) return true;
  }
  return false;
}

/** The 26 directions of a cube's faces, edges and corners: the ways a caught ship tries. */
const EXITS: readonly Vec3[] = [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(z => [x, y, z] as Vec3)))
  .filter(d => d.some(v => v !== 0)).map(d => normalize(d));
/** Placement search step and initial world-query reach, m. */
const EXIT = { step: 0.25, reach: 40 } as const;

/**
 * A solid restored around a ship is a placement, not an impact. Find the nearest clear hull pose along cube-face,
 * edge and corner directions, checking the whole static world so an adjacent rock cannot trap it.
 * The finite space world always has an exit; expand the query only when a dense cluster needs a longer move.
 */
export function clearFlightOverlap(state: FlightState, stats: FlightStats, world: FlightWorld): boolean {
  const offsets = keelOffsets(stats), forward = forwardOf(state.orientation), center: Vec3 = [0, 0, 0];
  const solids: Collider[] = [], hullReach = stats.keel + stats.radius;
  world.colliders(state.position, hullReach, solid => solids.push(solid));
  if (!overlaps(state.position, forward, stats, offsets, solids, center)) return false;
  const at: Vec3 = [0, 0, 0];
  let queried = 0;
  for (let metres = EXIT.step; ; metres += EXIT.step) {
    if (metres > queried) {
      queried = Math.max(EXIT.reach, queried * 2);
      solids.length = 0;
      world.colliders(state.position, hullReach + queried, solid => solids.push(solid));
    }
    for (const direction of EXITS) {
      for (let k = 0; k < 3; k++) at[k] = state.position[k]! + direction[k]! * metres;
      if (overlaps(at, forward, stats, offsets, solids, center)) continue;
      state.position = [...at];
      // Do not immediately drive back into the solid from the corrected side.
      const inward = Math.min(0, dot(state.velocity, direction)), drift = Math.min(0, dot(state.drift, direction));
      for (let k = 0; k < 3; k++) {
        state.velocity[k] = state.velocity[k]! - direction[k]! * inward;
        state.drift[k] = state.drift[k]! - direction[k]! * drift;
      }
      if (inward < 0 || dot(forward, direction) < 0) state.throttle = 0;
      return true;
    }
  }
}

/**
 * Whether a hull carried in a straight line from `from` to `to` (each with its own nose) stays clear of the static world,
 * to `slack` of its radius: the pilot's solver meets solids substep by substep, so the chord between two of its poses may
 * cut a little into a corner it flew round. Solids the hull already sinks into at `from` are passed over, so it can leave them.
 */
export function hullPathClear(from: Pick<FlightState, "position" | "orientation">, to: Pick<FlightState, "position" | "orientation">,
  stats: FlightStats, world: FlightWorld, slack: number): boolean {
  const span = distance(from.position, to.position), allowed = stats.radius * slack;
  const middle = scale(add(from.position, to.position), 0.5), solids: Collider[] = [];
  world.colliders(middle, span / 2 + stats.keel + stats.radius, solid => solids.push(solid));
  if (!solids.length) return true;
  const offsets = keelOffsets(stats), start = forwardOf(from.orientation), end = forwardOf(to.orientation);
  const forward: Vec3 = [0, 0, 0], center: Vec3 = [0, 0, 0];
  const sunk = (solid: Collider) => offsets.some(offset => {
    for (let k = 0; k < 3; k++) center[k] = from.position[k]! + start[k]! * offset;
    return (contact(center, stats.radius, solid, flightContact)?.depth ?? 0) > allowed;
  });
  const met = solids.filter(solid => !sunk(solid));
  const steps = Math.max(1, Math.ceil(span / (stats.radius * 0.5)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    for (let k = 0; k < 3; k++) forward[k] = start[k]! + (end[k]! - start[k]!) * t;
    normalize(forward, forward);
    for (const offset of offsets) {
      for (let k = 0; k < 3; k++) center[k] = from.position[k]! + (to.position[k]! - from.position[k]!) * t + forward[k]! * offset;
      for (const solid of met) if ((contact(center, stats.radius, solid, flightContact)?.depth ?? 0) > allowed) return false;
    }
  }
  return true;
}

// ---- stepping ----------------------------------------------------------------------------------------------------

/** The hull's steering rates. */
type TurnRates = Pick<FlightStats, "pitchRate" | "yawRate" | "rollRate">;
const turnRotation: Quat = [0, 0, 0, 1];
/**
 * One substep of one axis's turn rate, rad/s: `have` toward `want` (both signed, `want` within ±`full`) as the hull turns.
 * The helm's mouse steering plans its braking with exactly this rule.
 */
export function spinToward(have: number, want: number, full: number, h: number): number {
  const follow = 1 - Math.exp(-h / HANDLING.response), climb = full * h / HANDLING.rampSeconds;
  if (want * have >= 0 && Math.abs(want) > Math.abs(have)) return have + Math.sign(want) * Math.min(Math.abs(want - have), climb);
  if (want * have < 0) return Math.abs(have) * (1 - follow) <= climb ? 0 : have * (1 - follow);
  return have + (want - have) * follow;
}
/**
 * One substep of attitude: a turn rate building toward the input climbs at its full rate per HANDLING.rampSeconds, and
 * one falling (to rest, a lighter input or the other way) eases within HANDLING.response, through rest before it
 * builds the other way; each about the attitude's own axes, so the attitude has no preferred way up: held keys
 * turn it about one steady axis, never flipping. Roll is held where the pilot leaves it.
 */
export function turnShip(s: FlightState, input: Pick<FlightInput, "pitch" | "yaw" | "roll">, stats: TurnRates, h: number) {
  for (let k = 0; k < 3; k++) {
    const full = k === 0 ? stats.pitchRate : k === 1 ? stats.yawRate : stats.rollRate;
    s.spin[k] = spinToward(s.spin[k]!, (k === 0 ? input.pitch : k === 1 ? input.yaw : input.roll) * full, full, h);
  }
  // Apply the body-local turn: pitch about −x, yaw right about −y, roll about the nose (+z).
  const rate = length(s.spin);
  if (rate > 1e-9) {
    const scale = Math.sin(rate * h / 2) / rate;
    turnRotation[0] = -s.spin[0] * scale;
    turnRotation[1] = -s.spin[1] * scale;
    turnRotation[2] = s.spin[2] * scale;
    turnRotation[3] = Math.cos(rate * h / 2);
    multiply(s.orientation, turnRotation, s.orientation);
    normalizeQuat(s.orientation, s.orientation);
  }
}

/**
 * Takes `orientation` as the ship's nose, as a pilot's reported attitude does: the powered velocity (what follows the nose,
 * not the drift) turns with it, so the speed is the hull's still and a swing of the nose is not a loss of speed (it would
 * otherwise keep only the cosine of the angle until the throttle made it good).
 */
export function adoptOrientation(s: FlightState, orientation: Readonly<Quat>) {
  // Either attitude may come off the wire (rounded to millionths, so not quite unit): their noses are taken as directions, or the
  // difference would carry a radial part and the speed would change by a part in a million.
  const before = unitForward(s.orientation), after = unitForward(orientation);
  const powered = (s.velocity[0]! - s.drift[0]!) * before[0]! + (s.velocity[1]! - s.drift[1]!) * before[1]! + (s.velocity[2]! - s.drift[2]!) * before[2]!;
  for (let k = 0; k < 3; k++) s.velocity[k] = s.velocity[k]! + (after[k]! - before[k]!) * powered;
  s.orientation = [orientation[0]!, orientation[1]!, orientation[2]!, orientation[3]!];
}
const unitForward = (q: readonly number[]): Vec3 => normalize(forwardOf(q));

/** Propulsion follows the nose; world-space collision momentum recovers independently. */
function thrust(s: FlightState, input: FlightInput, stats: FlightStats, h: number, powered: number) {
  const v = s.velocity, drift = s.drift, f = forwardOf(s.orientation);
  s.stun = Math.max(0, s.stun - h);
  const knocked = s.stun > 0;
  const rate = input.throttleDown ? -stats.brake : input.throttleUp ? stats.accel : 0;
  s.throttle = Math.max(0, Math.min(1, s.throttle + rate * h / stats.maxSpeed));
  // Throttle down held at zero is the hard brake: target speed 0 (still steerable).
  const braked = input.throttleDown && s.throttle === 0;
  if (length(drift) > 1e-9) {
    const decay = Math.exp(-stats.driftGrip * h);
    for (let k = 0; k < 3; k++) drift[k] = drift[k]! * decay;
  } else drift[0] = drift[1] = drift[2] = 0;
  for (let k = 0; k < 3; k++) v[k] = f[k]! * powered + drift[k]!;
  const moving = length(v);
  const target = braked ? 0 : s.throttle * stats.maxSpeed;
  const ahead = dot(v, f), current = ahead <= 0 ? ahead : moving;
  if (!braked && !knocked && target > 0 && current < target) {
    const change = Math.min(stats.accel * h, target - current);
    for (let k = 0; k < 3; k++) v[k] = v[k]! + f[k]! * change;
  } else if (moving > (knocked && !braked ? stats.maxSpeed : target)) {
    const cap = knocked && !braked ? stats.maxSpeed : target;
    const braking = input.throttleDown ? stats.brake : stats.brake / 3;
    const kept = Math.max(cap, moving - braking * h) / moving;
    for (let k = 0; k < 3; k++) { v[k] = v[k]! * kept; drift[k] = drift[k]! * kept; }
  }
}

/** Result of a step: the new state and the hardest impact across its substeps. */
interface FlightStep { state: FlightState; impact: number }

/**
 * Advances normal flight by `dt` seconds in fixed substeps (HANDLING.substep; a `dt` that is not a whole number of
 * them is split evenly), each split again near ordinary solids until it carries the hull at most half its radius.
 * Never mutates `from`.
 */
export function stepFlight(from: FlightState, input: FlightInput, stats: FlightStats, dt: number, world: FlightWorld = EMPTY_WORLD): FlightStep {
  const s = cloneState(from);
  if (!(dt > 0)) return { state: s, impact: 0 };
  const top = Math.max(stats.maxSpeed, speedOf(s));
  const solids: Collider[] = [];
  world.colliders(s.position, stats.radius + stats.keel + top * dt + 50, c => solids.push(c));
  const shells = solids.some(solid => solid.kind === "SPHERE" && solid.response === "SLIDE");
  const offsets = solids.length ? keelOffsets(stats) : [];
  const subdivisions = solids.some(solid => solid.response !== "SLIDE")
    ? Math.max(1, Math.ceil(top * HANDLING.substep / (stats.radius * 0.5))) : 1;
  const steps = Math.max(1, Math.round(dt / HANDLING.substep)) * subdivisions;
  const h = dt / steps;
  let impact = 0;
  const hit = { impact: 0, bounced: 0 }, center: Vec3 = [0, 0, 0], normal: Vec3 = [0, 0, 0], forward: Vec3 = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    forwardOf(s.orientation, forward);
    const powered = (s.velocity[0] - s.drift[0]) * forward[0] + (s.velocity[1] - s.drift[1]) * forward[1]
      + (s.velocity[2] - s.drift[2]) * forward[2];
    for (let k = 0; k < 3; k++) s.drift[k] = s.velocity[k]! - forward[k]! * powered;
    turnShip(s, input, stats, h);
    thrust(s, input, stats, h, powered);
    if (!solids.length) {
      for (let k = 0; k < 3; k++) s.position[k] = s.position[k]! + s.velocity[k]! * h;
      continue;
    }
    forwardOf(s.orientation, forward);
    const vx = s.velocity[0], vy = s.velocity[1], vz = s.velocity[2];
    if (shells) impact = Math.max(impact, moveAlongShells(s.position, forward, s.velocity, stats, offsets, solids, h, center, normal));
    else for (let k = 0; k < 3; k++) s.position[k] = s.position[k]! + s.velocity[k]! * h;
    collide(s.position, forward, s.velocity, stats, offsets, solids, hit, center);
    // Collision response becomes inertial motion, never a new powered heading.
    if (Math.hypot(s.velocity[0] - vx, s.velocity[1] - vy, s.velocity[2] - vz) > 1e-6)
      for (let k = 0; k < 3; k++) s.drift[k] = s.velocity[k]!;
    if (hit.bounced >= HANDLING.stunFrom) s.stun = Math.max(s.stun, HANDLING.stun * Math.min(1, hit.bounced / HANDLING.stunAt));
    impact = Math.max(impact, hit.impact);
  }
  return { state: s, impact };
}

/** A part in its solid's axes, placed with the solid at `position`, `orientation`. */
export function posePart(part: Collider, position: readonly number[], orientation: Quat, out?: Collider): Collider {
  if (!out || out.kind !== part.kind) out = part.kind === "SPHERE"
    ? { kind: "SPHERE", center: [0, 0, 0], radius: part.radius }
    : { kind: "BOX", center: [0, 0, 0], orientation: [0, 0, 0, 1], half: part.half };
  rotate(orientation, part.center, out.center);
  add(position, out.center, out.center);
  if (out.kind === "SPHERE" && part.kind === "SPHERE") out.radius = part.radius;
  else if (out.kind === "BOX" && part.kind === "BOX") {
    out.half = part.half;
    multiply(orientation, part.orientation, out.orientation);
  }
  return out;
}

/** The Shields cost of a collision for a ship of `max` full Shields and `topSpeed` m/s: nonfatal (it stops at one point, or at what was left if less), never raising or reviving the pool. */
export function collisionShields(defense: { shields: number }, max: number, topSpeed: number, impact: number): void {
  const bite = max * HANDLING.shieldBite * (Math.max(0, impact) / topSpeed) ** 2;
  if (defense.shields > 0) defense.shields = Math.max(Math.min(1, defense.shields), defense.shields - bite);
}

/** Steering that turns the nose onto a world direction `aim` flat, with pitch and yaw: what the autopilots send. */
export function steerToward(s: Pick<FlightState, "orientation">, aim: readonly number[], gain = 3): { pitch: number; yaw: number } {
  const local = rotate(conjugate(s.orientation), aim);
  const yaw = Math.atan2(-local[0], local[2]), pitch = Math.atan2(local[1], Math.hypot(local[0], local[2]));
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  // Behind the ship: turn hard the shorter way rather than chase a near-zero error.
  return { yaw: clamp(yaw * gain), pitch: clamp(pitch * gain) };
}
