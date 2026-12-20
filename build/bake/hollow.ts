// Hollows: how shut in each vertex of a figure (a machine, a person) is by the figure's own parts, traced in its rest
// pose and kept in the spare byte of its vertex paint as 128 − 127 × hollow (build/core/pack.ts lays a bevel crest's
// share over it, above 128). The finish recipes paint with it (src/engine/paint.ts, a figure's wear): a hollow loses the
// ambient light about it and keeps the dirt nothing wipes out of it, on both renderers and under any light.
//
// It is the figure's rest pose, so it stays near: a wide reach would darken a chest for the arm that hangs before it
// and leave it dark with the arm raised.
import { buildBvh } from "../../src/engine/bvh";
import { NEUTRAL_PAINT } from "../../src/engine/pack-format";
import type { Part } from "../core/mesh";
import { STOPS, Tracer, tracerData } from "./trace";

/**
 * The trace: `rays` cosine-weighted directions a vertex, from `lift` metres off its surface. A vertex is as hollow as
 * `tight` of the share that meets the figure within `near` metres (a bolt's foot, a seam, the gap under a band) plus
 * the rest of the share that meets it within `far` (the inside of a cage, the underside of a body). A vertex none of
 * whose `sky` directions round the whole sphere leaves the figure within `out` metres lies inside another part: it
 * takes none, so the triangles it shares never carry its dark out past the part that buries it.
 */
export const HOLLOW = { rays: 40, near: 0.07, far: 0.36, tight: 0.55, lift: 0.004, sky: 14, out: 6 } as const;

/** `count` directions evenly over the sphere (a Fibonacci spiral). */
function sphere(count: number): (readonly [number, number, number])[] {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count, r = Math.sqrt(1 - y * y), phi = i * 2.399963229728653;
    return [r * Math.cos(phi), y, r * Math.sin(phi)] as const;
  });
}

/**
 * `parts` with each vertex's hollow in its paint's spare byte, traced against all of them that occlude; a part no
 * recipe paints (a glow, a lens's glass) keeps its own. A vertex's rays turn by a hash of where it stands and faces, so
 * two vertices welded there take one value.
 */
export function withHollows(parts: readonly Part[]): Part[] {
  const triangles: number[] = [];
  for (const { occludes, mesh: { positions: p, indices } } of parts) {
    if (!occludes) continue;
    for (const v of indices) triangles.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!);
  }
  if (!triangles.length) return [...parts];
  const corners = new Float32Array(triangles);
  const tracer = new Tracer(tracerData(buildBvh(corners), corners, new Uint8Array(corners.length / 9).fill(STOPS.bounce)));
  // Malley's method over a Fibonacci spiral: cosine-weighted directions about +z.
  const disc = Array.from({ length: HOLLOW.rays }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / HOLLOW.rays), phi = i * 2.399963229728653;
    return [r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(Math.max(0, 1 - r * r))] as const;
  });
  const around = sphere(HOLLOW.sky);
  const known = new Map<string, number>();
  return parts.map(part => {
    if (!part.paint.recipe) return part;
    const { positions: P, normals: N } = part.mesh, count = P.length / 3;
    const paints = part.mesh.paints ? part.mesh.paints.slice() : new Uint32Array(count).fill(NEUTRAL_PAINT);
    for (let v = 0; v < count; v++) {
      const px = P[v * 3]!, py = P[v * 3 + 1]!, pz = P[v * 3 + 2]!, nx = N[v * 3]!, ny = N[v * 3 + 1]!, nz = N[v * 3 + 2]!;
      const key = `${Math.round(px * 1e4)},${Math.round(py * 1e4)},${Math.round(pz * 1e4)},${Math.round(nx * 64)},${Math.round(ny * 64)},${Math.round(nz * 64)}`;
      let hollow = known.get(key);
      if (hollow === undefined) {
        const ox = px + nx * HOLLOW.lift, oy = py + ny * HOLLOW.lift, oz = pz + nz * HOLLOW.lift;
        hollow = 0;
        if (around.some(([x, y, z]) => !tracer.blocked(ox, oy, oz, x, y, z, HOLLOW.out, STOPS.bounce))) {
          // An orthonormal frame about the normal (Duff et al. 2017), turned about it by the vertex's own angle.
          const s = nz >= 0 ? 1 : -1, a = -1 / (s + nz), b = nx * ny * a;
          const tx0 = 1 + s * nx * nx * a, ty0 = s * b, tz0 = -s * nx, bx0 = b, by0 = s + ny * ny * a, bz0 = -ny;
          let hash = 0;
          for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x9e3779b1);
          const turn = ((hash >>> 0) / 4294967296) * 2 * Math.PI, ct = Math.cos(turn), st = Math.sin(turn);
          const tx = ct * tx0 + st * bx0, ty = ct * ty0 + st * by0, tz = ct * tz0 + st * bz0;
          const bx = -st * tx0 + ct * bx0, by = -st * ty0 + ct * by0, bz = -st * tz0 + ct * bz0;
          let near = 0, far = 0;
          for (const [x, y, z] of disc) {
            const dx = x * tx + y * bx + z * nx, dy = x * ty + y * by + z * ny, dz = x * tz + y * bz + z * nz;
            if (!tracer.blocked(ox, oy, oz, dx, dy, dz, HOLLOW.far, STOPS.bounce)) continue;
            far++;
            if (tracer.blocked(ox, oy, oz, dx, dy, dz, HOLLOW.near, STOPS.bounce)) near++;
          }
          hollow = (HOLLOW.tight * near + (1 - HOLLOW.tight) * far) / HOLLOW.rays;
        }
        known.set(key, hollow);
      }
      paints[v] = ((paints[v]! & 0x00ffffff) | ((128 - Math.round(127 * hollow)) << 24)) >>> 0;
    }
    return { ...part, mesh: { ...part.mesh, paints } };
  });
}
