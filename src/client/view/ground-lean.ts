// How a thing stands on open ground's slope as drawn: the ground's lean under its footprint (a plane fitted to the
// drawn heights there, src/shared/terrain-drawn.ts) and the turn that stands it on that plane. Drawing only: the
// server's positions stay points on the walked grid, and decks and stone tops (level) leave a thing upright.
import type { Quat, Vec3 } from "../../engine/math";
import type { GroundWorld } from "../../shared/ground";
import { onTerrain, terrainHeight } from "../../shared/terrain";
import { drawnHeight } from "../../shared/terrain-drawn";

/**
 * A footprint is sampled at least this far either side of its middle, metres. A person's own is smaller than one of
 * the grid's triangles, and sampled alone it would flip its lean at each fold of the ground.
 */
const REACH = 0.75;
/** Samples a side across a footprint: corners, edges' middles and its middle. */
const SAMPLES = 3;

/**
 * The open ground's lean under a footprint: `min`–`max` (x, z) of a body's own space, turned `yaw` about y and stood at
 * `at`. Writes into `out` the up of the plane fitted to the drawn ground's heights across it, and returns how far that
 * plane stands over the walked ground at `at` (above a hollow or banked dust, below a crest or a rounded lip). Off open
 * ground (a deck, a stone's top, past the grid's edge, or no ground) it writes straight up and returns null.
 */
export function groundLean(world: GroundWorld | null, at: Readonly<Vec3>, yaw: number,
  min: Readonly<Vec3>, max: Readonly<Vec3>, out: Vec3): number | null {
  out[0] = 0; out[1] = 1; out[2] = 0;
  const terrain = world?.terrain;
  if (!terrain || !onTerrain(terrain, at[0], at[2]) || !world.open(at as Vec3)) return null;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const midU = (min[0] + max[0]) / 2, midV = (min[2] + max[2]) / 2;
  const halfU = Math.max(REACH, (max[0] - min[0]) / 2), halfV = Math.max(REACH, (max[2] - min[2]) / 2);
  // A least-squares plane h = mean + su·u + sv·v over a grid even about the footprint's middle.
  let sum = 0, uh = 0, vh = 0, uu = 0, vv = 0;
  for (let i = 0; i < SAMPLES; i++) for (let j = 0; j < SAMPLES; j++) {
    const u = halfU * (2 * i / (SAMPLES - 1) - 1), v = halfV * (2 * j / (SAMPLES - 1) - 1);
    // Own x runs to world (cos, −sin) in (x, z), own z to (sin, cos).
    const lu = midU + u, lv = midV + v;
    const h = drawnHeight(terrain, at[0] + lu * c + lv * s, at[2] - lu * s + lv * c);
    sum += h; uh += u * h; vh += v * h; uu += u * u; vv += v * v;
  }
  const mean = sum / (SAMPLES * SAMPLES), su = uh / uu, sv = vh / vv;
  const gx = su * c + sv * s, gz = -su * s + sv * c, length = Math.hypot(gx, 1, gz);
  out[0] = -gx / length; out[1] = 1 / length; out[2] = -gz / length;
  return mean - su * midU - sv * midV - terrainHeight(terrain, at[0], at[2]);
}

/** How far the drawn ground at `at` stands over the walked (a person's feet are set on it); 0 off open ground. */
export function drawnRise(world: GroundWorld | null, at: Readonly<Vec3>): number {
  const terrain = world?.terrain;
  if (!terrain || !onTerrain(terrain, at[0], at[2]) || !world.open(at as Vec3)) return 0;
  return drawnHeight(terrain, at[0], at[2]) - terrainHeight(terrain, at[0], at[2]);
}

/** The turn that takes straight up `share` of the way (0–1) to the unit `up`, the shortest way round, into `out`. */
export function leanTurn(up: Readonly<Vec3>, share: number, out: Quat): Quat {
  const x = up[0] * share, y = 1 - share + up[1] * share, z = up[2] * share, length = Math.hypot(x, y, z);
  // (0, 1, 0) × n is the axis; its half-angle quaternion is (axis, 1 + cos) normalised.
  const nx = x / length, ny = y / length, nz = z / length, w = 1 + ny, norm = Math.hypot(nz, nx, w);
  out[0] = nz / norm; out[1] = 0; out[2] = -nx / norm; out[3] = w / norm;
  return out;
}
