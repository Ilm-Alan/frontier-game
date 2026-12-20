// The baker's rays (the bake): a CPU traversal of src/engine/bvh.ts's SAH tree over
// the station's static triangles, closest hit and any hit, with a per-triangle mask so a query can pass through what
// does not stop it (the glazing passes the probes' and the bounce's rays and stops the sun only where it casts).
import type { Bvh } from "../../src/engine/bvh";

/**
 * What a triangle stops: bits a query's mask selects. `bounce`: the bounce's and the probes' rays (glass passes them);
 * `sun`: the sun's (glass and strips that occlude nothing pass it); `lamp`: a lamp's shadow rays (as the sun's, and
 * emitters pass them too: a lamp's own glowing face never shadows its light).
 */
export const STOPS = { bounce: 1, sun: 2, lamp: 4 } as const;

/** The closest hit of `Tracer.closest`: the triangle (input order), its distance and barycentrics; `triangle` −1 for a miss. */
export interface Hit { triangle: number; t: number; u: number; v: number }

/** A tracer's arrays, in shared memory so every worker traces the same tree without copying it. */
export interface TracerData {
  /** The BVH's nodes (src/engine/bvh.ts layout). */
  nodes: Float32Array;
  /** Per leaf slot: v0 and the two edges (9 floats), the input triangle, and what it stops. */
  corners: Float32Array;
  triangle: Uint32Array;
  stops: Uint8Array;
}

/** A typed array of `length` elements over a SharedArrayBuffer. */
export function shared<T extends Float32Array | Uint32Array | Uint8Array | Int32Array | Uint16Array>(
  make: new (buffer: SharedArrayBuffer) => T, bytesPer: number, length: number,
): T {
  return new make(new SharedArrayBuffer(Math.max(4, Math.ceil(length * bytesPer / 4) * 4)));
}

/** Lays the tree's triangles out in leaf order, in shared memory. `triangles`: 9 floats each; `stops`: STOPS bits each. */
export function tracerData(bvh: Bvh, triangles: Float32Array, stops: Uint8Array): TracerData {
  const n = bvh.order.length;
  const nodes = shared(Float32Array, 4, bvh.nodes.length);
  nodes.set(bvh.nodes);
  const corners = shared(Float32Array, 4, n * 9), triangle = shared(Uint32Array, 4, n), leafStops = shared(Uint8Array, 1, n);
  for (let i = 0; i < n; i++) {
    const t = bvh.order[i]!;
    const o = t * 9, c = i * 9;
    for (let k = 0; k < 3; k++) {
      corners[c + k] = triangles[o + k]!;
      corners[c + 3 + k] = triangles[o + 3 + k]! - triangles[o + k]!;
      corners[c + 6 + k] = triangles[o + 6 + k]! - triangles[o + k]!;
    }
    triangle[i] = t;
    leafStops[i] = stops[t]!;
  }
  return { nodes, corners, triangle, stops: leafStops };
}

export class Tracer {
  /** Nodes as floats and as their u32 words (links and counts). */
  private readonly box: Float32Array;
  private readonly word: Uint32Array;
  private readonly corners: Float32Array;
  private readonly triangle: Uint32Array;
  private readonly stops: Uint8Array;
  private readonly stack = new Int32Array(128);
  /** Rays traced so far (the bake reports them per stage: a cost no other process on the machine moves). */
  rays = 0;

  constructor(data: TracerData) {
    this.box = data.nodes;
    this.word = new Uint32Array(data.nodes.buffer, data.nodes.byteOffset, data.nodes.length);
    this.corners = data.corners;
    this.triangle = data.triangle;
    this.stops = data.stops;
  }

  /**
 * The nearest triangle selected by `mask` along (o, d) within (0, far), or null. `out` is filled and returned so a
 * worker's loop allocates nothing.
   */
  closest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, mask: number, out: Hit): Hit | null {
    return this.walk(ox, oy, oz, dx, dy, dz, far, mask, out, false) ? out : null;
  }

  /** Whether anything selected by `mask` lies along (o, d) within (0, far). */
  blocked(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, mask: number): boolean {
    return this.walk(ox, oy, oz, dx, dy, dz, far, mask, SCRATCH, true);
  }

  private walk(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, mask: number, out: Hit, any: boolean): boolean {
    this.rays++;
    const box = this.box, word = this.word, corners = this.corners, stack = this.stack, stops = this.stops;
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
    let best = far, found = -1, bu = 0, bv = 0;
    let top = 0;
    let node = 0;
    for (;;) {
      const b = node * 8;
      const count = word[b + 7]!;
      if (count > 0) {
        const first = word[b + 3]!;
        for (let i = first; i < first + count; i++) {
          if ((stops[i]! & mask) === 0) continue;
          const c = i * 9;
          const e1x = corners[c + 3]!, e1y = corners[c + 4]!, e1z = corners[c + 5]!;
          const e2x = corners[c + 6]!, e2y = corners[c + 7]!, e2z = corners[c + 8]!;
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-12 && det < 1e-12) continue;
          const inv = 1 / det;
          const tx = ox - corners[c]!, ty = oy - corners[c + 1]!, tz = oz - corners[c + 2]!;
          const u = (tx * px + ty * py + tz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t <= 0 || t >= best) continue;
          if (any) return true;
          best = t; found = i; bu = u; bv = v;
        }
      } else {
        // Both children: visit the nearer first, push the other.
        const left = word[b + 3]!;
        const l = left * 8, r = l + 8;
        const nearL = slab(box, l, ox, oy, oz, ix, iy, iz, best);
        const nearR = slab(box, r, ox, oy, oz, ix, iy, iz, best);
        if (nearL < Infinity && nearR < Infinity) {
          if (nearL <= nearR) { stack[top++] = left + 1; node = left; } else { stack[top++] = left; node = left + 1; }
          continue;
        }
        if (nearL < Infinity) { node = left; continue; }
        if (nearR < Infinity) { node = left + 1; continue; }
      }
      // Pop the next node whose box still lies nearer than the best hit (it may have been pushed before that was found).
      let next = -1;
      while (top > 0) {
        const candidate = stack[--top]!;
        if (slab(box, candidate * 8, ox, oy, oz, ix, iy, iz, best) < Infinity) { next = candidate; break; }
      }
      if (next < 0) break;
      node = next;
    }
    if (found < 0) return false;
    out.triangle = this.triangle[found]!;
    out.t = best;
    out.u = bu;
    out.v = bv;
    return true;
  }
}

const SCRATCH: Hit = { triangle: -1, t: 0, u: 0, v: 0 };

/** Where the ray enters the node's box within (0, far), or Infinity if it misses. */
function slab(box: Float32Array, b: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, far: number): number {
  let t0 = (box[b]! - ox) * ix, t1 = (box[b + 4]! - ox) * ix;
  let lo = t0 < t1 ? t0 : t1, hi = t0 < t1 ? t1 : t0;
  t0 = (box[b + 1]! - oy) * iy; t1 = (box[b + 5]! - oy) * iy;
  lo = Math.max(lo, t0 < t1 ? t0 : t1); hi = Math.min(hi, t0 < t1 ? t1 : t0);
  t0 = (box[b + 2]! - oz) * iz; t1 = (box[b + 6]! - oz) * iz;
  lo = Math.max(lo, t0 < t1 ? t0 : t1); hi = Math.min(hi, t0 < t1 ? t1 : t0);
  return hi >= Math.max(lo, 0) && lo < far ? Math.max(lo, 0) : Infinity;
}
