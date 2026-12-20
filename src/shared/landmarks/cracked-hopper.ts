import { add, multiply, rotate, type Vec3, type Collider } from "../flight";
import { modelRotation } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const splitDegrees: Vec3 = [0, 0, -13], splitOffset: Vec3 = [11, -4, 8];
const splitRotation = modelRotation(splitDegrees);
export const gateDegrees: Vec3 = [42, 0, 8], gateCenter: Vec3 = [9, -45, 34], gateSize: Vec3 = [20, 2.5, 18];
export const hopperUpper = { low: 8, high: 26, width: 37.5, back: -32, front: 32 };
export const hopperLower = { low: -40, high: -34, width: 10, back: 10, front: 30 };
/** The cradle the hopper stands in on deck: a corner post at each upper corner down to a skid each side, tied across under the funnel at `ties` (z). */
export const hopperFrame = { x: 38.9, z: 33.4, post: 1.3, top: 27, skid: -50, skidHalf: 42, ties: [-33.4, 0] } as const;

/** Where a point of the left half (x < 0 as built) stands, or of the right half, peeled off along the seam. */
export const splitPoint = (side: number, point: Vec3): Vec3 => side < 0 ? point : add(splitOffset, rotate(splitRotation, point));
/** The funnel's front face (z) at height `y`: near vertical, the spout sits under it. */
const frontAt = (y: number) => y >= hopperUpper.low ? hopperUpper.front
  : hopperLower.front + (hopperUpper.front - hopperLower.front) * Math.max(0, y - hopperLower.high) / (hopperUpper.low - hopperLower.high);

/**
 * The load bound for the furnaces: scrap plate offcuts, burnt capacitor drums and baled scrap. `size` is a piece's
 * longest reach in the hopper's axes; `turn` Euler degrees as the modeller turns it.
 */
export type HopperLoad = "PLATE" | "CAPACITOR" | "BALE";
export interface HopperPiece { kind: HopperLoad; at: Vec3; turn: Vec3; size: number }
const fract = (v: number) => v - Math.floor(v);
const LOAD_ORDER: readonly HopperLoad[] = ["PLATE", "CAPACITOR", "PLATE", "BALE", "CAPACITOR"];

/**
 * The hopper clipped the Works going out (+z), so its load kept going when the plate tore: out of the tear's front V
 * and over the front lip of its mouth, fanning wider and thinner down the freight lane. Each piece is pushed on down
 * the lane until it clears those already placed.
 */
export const HOPPER_SPILL: readonly HopperPiece[] = (() => {
  const pieces: HopperPiece[] = [], count = 44;
  for (let i = 0; i < count; i++) {
    const kind = LOAD_ORDER[i % LOAD_ORDER.length]!, grade = fract(i * 0.7548777), size = kind === "PLATE" ? 8 + grade * 5 : kind === "CAPACITOR" ? 8 + grade * 4 : 8 + grade * 2.5;
    const u = fract(i * 0.618034 + 0.31), a = i * 2.399963, r = Math.sqrt(fract(i * 0.381966 + 0.17));
    const fromTear = i % 3 !== 2;
    let origin: Vec3;
    if (fromTear) {
      const y = 22 - 46 * u, left: Vec3 = [0, y, frontAt(y)], right = splitPoint(1, left);
      origin = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2, (left[2] + right[2]) / 2 + 3];
    } else origin = [-30 + 60 * u, 29, hopperUpper.front];
    let d = 8 + 215 * ((i + 0.5) / count) ** 1.6;
    const place = (): Vec3 => {
      const spread = 2 + d * 0.28;
      return [origin[0] + d * 0.1 + Math.cos(a) * spread * r, origin[1] + (fromTear ? 0 : d * 0.12) + Math.sin(a) * spread * r * 0.6, origin[2] + d];
    };
    let at = place();
    while (pieces.some(other => Math.hypot(other.at[0] - at[0], other.at[1] - at[1], other.at[2] - at[2]) < (other.size + size) * 0.55)) { d += 2; at = place(); }
    pieces.push({ kind, at, turn: [i * 37 % 360, i * 71 % 360, i * 53 % 360], size });
  }
  return pieces;
})();

/** What never got out: packed in the bottom of the funnel, caught across the tear's front V, and in the jammed-open spout. */
export const HOPPER_JAM: readonly HopperPiece[] = [
  { kind: "BALE", at: [-5, -26, 17], turn: [8, 20, -6], size: 6 },
  { kind: "BALE", at: [-9, -18, 9], turn: [-12, 35, 10], size: 6.5 },
  { kind: "CAPACITOR", at: [-2, -17, 21], turn: [70, 15, 0], size: 7 },
  { kind: "PLATE", at: [-14, -8, 2], turn: [20, 60, 70], size: 9 },
  { kind: "CAPACITOR", at: [-12, -14, 6], turn: [0, 90, 10], size: 7 },
  { kind: "PLATE", at: [-4, -30, 22], turn: [10, 0, 80], size: 6 },
  { kind: "BALE", at: [-16, -10, 20], turn: [5, 10, -8], size: 6 },
  { kind: "BALE", at: [-22, 4, -10], turn: [-6, 25, 4], size: 7 },
  { kind: "BALE", at: [-20, -2, 14], turn: [0, -15, 12], size: 7 },
  { kind: "CAPACITOR", at: [-24, 2, -4], turn: [5, 80, 30], size: 8 },
  { kind: "PLATE", at: [-8, 2, 22], turn: [80, 10, 40], size: 8 },
  { kind: "CAPACITOR", at: [3, -8, 30], turn: [10, 30, 70], size: 8 },
  { kind: "PLATE", at: [7, 12, 34], turn: [75, -20, 15], size: 10 },
  { kind: "BALE", at: [6, -20, 33], turn: [15, 25, 5], size: 6 },
  { kind: "CAPACITOR", at: [-2, -44, 21], turn: [75, 0, 20], size: 7 },
];

/** The spilled pieces lying clearest of their neighbours: they tumble (shared/station-motion.ts). */
export const HOPPER_TUMBLING: readonly number[] = HOPPER_SPILL
  .map((piece, i) => ({ i, clear: Math.min(...HOPPER_SPILL.filter((_, j) => j !== i).map(other => Math.hypot(other.at[0] - piece.at[0], other.at[1] - piece.at[1], other.at[2] - piece.at[2]) - other.size / 2)) - piece.size / 2 }))
  .sort((a, b) => b.clear - a.clear).slice(0, 5).map(({ i }) => i).sort((a, b) => a - b);

// Each band follows the planar taper; short strips keep rectangular proxies out of the mouth and torn seam.
const hopperSolids: Extract<Collider, { kind: "BOX" }>[] = [];
for (const side of [-1, 1]) {
  const append = (center: Vec3, half: Vec3, degrees: Vec3 = [0, 0, 0]) => {
    const orientation = modelRotation(degrees);
    hopperSolids.push({ kind: "BOX", center: splitPoint(side, center), half, orientation: side < 0 ? orientation : multiply(splitRotation, orientation) });
  };
  const band = (low: number, high: number, width0: number, width1: number, back0: number, back1: number, front0: number, front1: number) => {
    const y = (low + high) / 2, height = high - low, width = (width0 + width1) / 2;
    const back = (back0 + back1) / 2, front = (front0 + front1) / 2;
    const dx = side * (width1 - width0);
    append([side * (width - 1.5), y, (back + front) / 2], [1.5, Math.hypot(height, dx) / 2, (front - back) / 2], [0, 0, -Math.atan2(dx, height) * 180 / Math.PI]);
    for (const edge of [-1, 1]) {
      const dz = edge < 0 ? back1 - back0 : front1 - front0;
      append([side * width / 2, y, (edge < 0 ? back : front) - edge * 1.5],
        [width / 2, Math.hypot(height, dz) / 2, 1.5], [Math.atan2(dz, height) * 180 / Math.PI, 0, 0]);
    }
  };
  const low = hopperLower, high = hopperUpper;
  band(low.low, low.high, low.width, low.width, low.back, low.back, low.front, low.front);
  for (let i = 0; i < 6; i++) {
    const a = i / 6, b = (i + 1) / 6;
    band(low.high + (high.low - low.high) * a, low.high + (high.low - low.high) * b,
      low.width + (high.width - low.width) * a, low.width + (high.width - low.width) * b,
      low.back + (high.back - low.back) * a, low.back + (high.back - low.back) * b,
      low.front + (high.front - low.front) * a, low.front + (high.front - low.front) * b);
  }
  band(high.low, high.high, high.width, high.width, high.back, high.back, high.front, high.front);
  // The cradle: corner posts, the skid, and its half of each snapped tie.
  const { x, z, post, top, skid, skidHalf, ties } = hopperFrame;
  for (const end of [-1, 1]) append([side * x, (top + skid) / 2, end * z], [post, (top - skid) / 2, post]);
  append([side * x, skid, 0], [1.5, 1.5, skidHalf]);
  for (const tz of ties) append([side * x / 2, skid, tz], [x / 2, 1.2, 1.2]);
}

export const colliders: LandmarkCollider[] = [
  ...hopperSolids,
  { kind: "BOX", center: gateCenter, half: gateSize.map(v => v / 2) as Vec3, orientation: modelRotation(gateDegrees) },
  { kind: "BOX", center: [-12, 8, -35], half: [4, 5, 1.5] },
  { kind: "BOX", center: [-30, -5, -34], half: [1, 13, 1] },
  { kind: "BOX", center: [-22, 8, -34], half: [8, 1, 1] },
];
