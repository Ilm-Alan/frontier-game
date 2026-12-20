// Shared presentation clock: authored machine collapses, landing dust, and lamp shutdown.
// A corpse keeps its clip's fall; geometry fitting sets the fallen body down on the floor (wreckRest).
import { quat, type Quat, type Vec3 } from "../../engine/math";
import type { RigKind } from "../../shared/rigs";

export type MachineRig = Exclude<RigKind, "PERSON">;

/** Seconds after the killing blow. Collapse ends at `land`; one small landing reaction ends at `settled`. */
export const MACHINE_DEATH = {
  jolt: 0.14,
  rigs: {
    CART: { collapseFrom: 0.12, land: 0.68, settled: 0.98 },
    HOVER: { collapseFrom: 0.22, land: 0.75, settled: 1.05 },
    HEAVY: { collapseFrom: 0.3, land: 1.1, settled: 1.4 },
    WALKER: { collapseFrom: 0.25, land: 1.15, settled: 1.45 },
    CRANE: { collapseFrom: 0.35, land: 1.55, settled: 1.9 },
  },
} as const;

/** Lamps hold briefly, then fail with a dimming stutter; a settled wreck stays dark. */
export const LAMPS_OUT = { hold: 0.08, seconds: 0.6, hertz: 11, dips: 0.55 } as const;

/** How bright a machine's lamps are `t` seconds after its killing blow, 1 (alive) to 0 (dark); never over 1. */
export function lampsAt(t: number): number {
  const s = (t - LAMPS_OUT.hold) / LAMPS_OUT.seconds;
  if (s <= 0) return 1;
  if (s >= 1) return 0;
  const fade = (1 - s) * (1 - s);
  const stutter = 0.5 - 0.5 * Math.cos(2 * Math.PI * LAMPS_OUT.hertz * (t - LAMPS_OUT.hold));
  return fade * (1 - LAMPS_OUT.dips * stutter * (1 - s * 0.5));
}

/** Rigid machine vertices in bind space, each carried by one bone. No mass or collision simulation. */
export interface MachineSkin {
  readonly points: Float32Array;
  readonly bones: Uint8Array;
}

/** How a wreck is set down, in the root's frame: every point p of the authored pose goes to turn·p + shift. */
export interface WreckRest { turn: Quat; shift: Vec3 }

/**
 * The settle: the most it tips in all (radians), the underside's least cell (m: the lowest point of each is a possible
 * support), the most supports it rolls through, the cells across the floor plan's longer side at most, and how far
 * over its lowest point (m) the underside counts as what it stands on.
 */
const REST = { tilt: 0.5, cell: 0.04, steps: 32, grid: 96, stands: 0.3 } as const;
let posed = new Float32Array(0);
const under = new Int32Array(REST.grid * REST.grid);
let undersides = new Int32Array(0);

/**
 * Sets the current authored pose down on the floor (y 0 of the root's frame) as a dropped rigid body settles: it tips
 * about its lowest point toward its middle until another point meets the floor, rolls on over it while the middle lies
 * beyond, then tips about the two until a third does, and on until its middle stands over the three. `skinning`
 * includes the clip's root transform, not the entity's world placement. The tip and positive clearance close with
 * `ground` (0–1), so a hovering machine descends and settles as it lands rather than snapping down on the killing
 * blow; penetration is always lifted out. Lifted alone, never turned, a collapse that lists and pitches the whole
 * machine stood a cart on one wheel, the wheel across from it 19 cm in the air.
 */
export function wreckRest({ points, bones }: MachineSkin, skinning: Readonly<Float32Array>, ground: number, out: WreckRest): WreckRest {
  const count = points.length / 3, share = Math.max(0, Math.min(1, ground));
  if (posed.length < points.length) posed = new Float32Array(points.length);
  let lowest = -1, cy = 0, x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < count; i++) {
    const m = bones[i]! * 16, x = points[i * 3]!, y = points[i * 3 + 1]!, z = points[i * 3 + 2]!;
    for (let k = 0; k < 3; k++) posed[i * 3 + k] = skinning[m + k]! * x + skinning[m + 4 + k]! * y + skinning[m + 8 + k]! * z + skinning[m + 12 + k]!;
    cy += posed[i * 3 + 1]!;
    x0 = Math.min(x0, posed[i * 3]!); z0 = Math.min(z0, posed[i * 3 + 2]!); x1 = Math.max(x1, posed[i * 3]!); z1 = Math.max(z1, posed[i * 3 + 2]!);
    if (lowest < 0 || posed[i * 3 + 1]! < posed[lowest * 3 + 1]!) lowest = i;
  }
  out.turn[0] = out.turn[1] = out.turn[2] = 0; out.turn[3] = 1;
  out.shift[0] = out.shift[1] = out.shift[2] = 0;
  if (lowest < 0) return out;
  const pivot: Vec3 = [posed[lowest * 3]!, posed[lowest * 3 + 1]!, posed[lowest * 3 + 2]!];
  // The underside: the lowest point in each cell of the floor plan, the only points a small tip can set down.
  const cell = Math.max(REST.cell, (x1 - x0) / REST.grid, (z1 - z0) / REST.grid);
  under.fill(-1);
  for (let i = 0; i < count; i++) {
    const c = Math.min(REST.grid - 1, Math.floor((posed[i * 3]! - x0) / cell)), r = Math.min(REST.grid - 1, Math.floor((posed[i * 3 + 2]! - z0) / cell));
    const k = r * REST.grid + c, held = under[k]!;
    if (held < 0 || posed[i * 3 + 1]! < posed[held * 3 + 1]!) under[k] = i;
  }
  // Its weight is taken over the middle of what it stands on, at its body's mean height. The mean of every vertex sat
  // out over a heavy machine's finely built tool arm and tipped it 19° onto that arm.
  let candidates = 0, sx = 0, sz = 0, standing = 0;
  if (undersides.length < under.length) undersides = new Int32Array(under.length);
  for (let k = 0; k < under.length; k++) {
    const i = under[k]!;
    if (i < 0) continue;
    undersides[candidates++] = i;
    if (posed[i * 3 + 1]! - pivot[1] > REST.stands) continue;
    sx += posed[i * 3]!; sz += posed[i * 3 + 2]!; standing++;
  }
  const middle: Vec3 = [sx / standing, cy / count, sz / standing];

  const settle: Settle = { turn: [0, 0, 0, 1], shift: [0, 0, 0], tilted: 0 };
  let supports = [lowest];
  for (let step = 0; step < REST.steps && settle.tilted < REST.tilt; step++) {
    const a = placed(settle, supports[0]!), c = placedPoint(settle, middle);
    let dx: number, dz: number;
    if (supports.length === 1) { dx = c[0] - a[0]; dz = c[2] - a[2]; } else {
      // About the line through the two supports, toward the side the middle lies on.
      const b = placed(settle, supports[1]!), length = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (length < 1e-3) { supports = [supports[1]!]; continue; }
      const ex = (b[0] - a[0]) / length, ez = (b[2] - a[2]) / length, along = (c[0] - a[0]) * ex + (c[2] - a[2]) * ez;
      dx = c[0] - a[0] - along * ex; dz = c[2] - a[2] - along * ez;
    }
    const next = tip(settle, a, dx, dz, candidates);
    if (next < 0) break;
    const reached = placed(settle, next), middleNow = placedPoint(settle, middle);
    if (supports.length === 1) {
      // On the second support's far side the middle carries it over that one: it rolls on there.
      const ex = reached[0] - a[0], ez = reached[2] - a[2], span = ex * ex + ez * ez;
      const along = span > 1e-8 ? ((middleNow[0] - a[0]) * ex + (middleNow[2] - a[2]) * ez) / span : 1;
      supports = along >= 1 ? [next] : [supports[0]!, next];
      continue;
    }
    // Three supports: at rest if the middle stands over them, else over the edge it leans past, from its two ends.
    const corners = [a, placed(settle, supports[1]!), reached];
    const weights = barycentric(corners, middleNow[0], middleNow[2]);
    const past = weights.indexOf(Math.min(...weights));
    if (weights[past]! >= 0) break;
    supports = [supports[0]!, supports[1]!, next].filter((_, k) => k !== past);
  }
  // Partly landed, the tip about the first contact closes with `ground`, and the drift a roll gives with it.
  const whole = quat.rotate(settle.turn, pivot), drift: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) drift[k] = settle.shift[k]! + whole[k]! - pivot[k]!;
  const turn = share < 1 ? quat.slerp([0, 0, 0, 1], settle.turn, share) : settle.turn;
  const turned = quat.rotate(turn, pivot), shift: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) shift[k] = pivot[k]! - turned[k]! + drift[k]! * share;
  let bottom = Infinity;
  for (let i = 0; i < count; i++) {
    SCRATCH[0] = posed[i * 3]!; SCRATCH[1] = posed[i * 3 + 1]!; SCRATCH[2] = posed[i * 3 + 2]!;
    bottom = Math.min(bottom, quat.rotate(turn, SCRATCH, SCRATCH)[1] + shift[1]);
  }
  shift[1] -= bottom * (bottom < 0 ? 1 : share);
  for (let k = 0; k < 4; k++) out.turn[k] = turn[k]!;
  for (let k = 0; k < 3; k++) out.shift[k] = shift[k]!;
  return out;
}

interface Settle { turn: Quat; shift: Vec3; tilted: number }
const SCRATCH: Vec3 = [0, 0, 0];
/** Point `at` of the authored pose where the settle so far puts it. */
function placedPoint(settle: Settle, at: Readonly<Vec3>): Vec3 {
  const p = quat.rotate(settle.turn, at);
  for (let k = 0; k < 3; k++) p[k] = p[k]! + settle.shift[k]!;
  return p;
}
/** Posed point `i` where the settle so far puts it. */
function placed(settle: Settle, i: number): Vec3 {
  return placedPoint(settle, [posed[i * 3]!, posed[i * 3 + 1]!, posed[i * 3 + 2]!]);
}

/**
 * Tips the body about the floor line through support `a` across horizontal (dx, dz) toward it, until the first
 * underside point out on that side comes down to the support's height, within what is left of REST.tilt. Returns that
 * point, or −1 where none does (the body is left as it is).
 */
function tip(settle: Settle, a: Readonly<Vec3>, dx: number, dz: number, candidates: number): number {
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) return -1;
  dx /= length; dz /= length;
  let angle = REST.tilt - settle.tilted, touched = -1;
  for (let n = 0; n < candidates; n++) {
    const i = undersides[n]!, p = placed(settle, i), lever = (p[0] - a[0]) * dx + (p[2] - a[2]) * dz;
    if (lever < 1e-3) continue;
    const meets = Math.atan2(Math.max(0, p[1] - a[1]), lever);
    if (meets < angle) { angle = meets; touched = i; }
  }
  if (touched < 0) return -1;
  // About up × (dx, 0, dz), which lowers that side, turning about `a`.
  const r = quat.axisAngle([dz, 0, -dx], angle);
  settle.turn = quat.multiply(r, settle.turn);
  const moved = quat.rotate(r, [settle.shift[0] - a[0], settle.shift[1] - a[1], settle.shift[2] - a[2]]);
  for (let k = 0; k < 3; k++) settle.shift[k] = moved[k]! + a[k]!;
  settle.tilted += angle;
  return touched;
}

/** The barycentric weights of (x, z) in the floor plan's triangle of `corners`; all non-negative inside it. */
function barycentric([a, b, c]: readonly Vec3[], x: number, z: number): number[] {
  const area = (b![0] - a![0]) * (c![2] - a![2]) - (c![0] - a![0]) * (b![2] - a![2]);
  if (Math.abs(area) < 1e-9) return [-1, -1, -1];
  const wb = ((x - a![0]) * (c![2] - a![2]) - (c![0] - a![0]) * (z - a![2])) / area;
  const wc = ((b![0] - a![0]) * (z - a![2]) - (x - a![0]) * (b![2] - a![2])) / area;
  return [1 - wb - wc, wb, wc];
}
