// Baked occlusion for what moves in space (src/engine/space-light.ts): for each vertex of
// an object's meshes, traced at generation against the whole object, how much of the sky it sees past the object
// itself, the mean direction it sees it in (its bent normal) and how far that mean leans from the vertical of its
// hemisphere. The material pass reads it (`vertexOcclusion`), so a wing's root, the gap between a nacelle and the hull
// and the shade under a canopy's lip darken as a room's corners do in its bake, at no cost to a frame. It is the
// object's own: what stands around it in flight (the station, another ship) is the frame's.
import { buildBvh } from "../../src/engine/bvh";
import type { MeshData, Part } from "../core/mesh";
import { STOPS, Tracer, tracerData } from "./trace";

/**
 * The trace: `rays` cosine-weighted directions a vertex (a Fibonacci spiral on the disc lifted onto the hemisphere,
 * turned per vertex), each reaching `reach` metres (the scale of a hull's own crevices: a wing's chord, the gap under a
 * nacelle), from `lift` metres off the surface along its normal. A vertex with any surface within `layer` metres
 * straight out lies under a layer the object is built in or in a gap too narrow to see into (on the Wayfarer's hull, 4,054
 * of its 14,182 vertices, most with hull 2–11 cm above them), and is never seen: it takes none, so the triangles it
 * shares take none (the frame's GTAO alone darkens them) rather than carrying its dark a triangle's width out past the
 * layer's edge.
 */
export const OCCLUSION = { rays: 96, reach: 6, lift: 0.01, layer: 0.15 } as const;

/**
 * A vertex's occlusion word, as the pack keeps it (src/engine/pack-format.ts `occlusion`) and the material pass reads
 * it (src/engine/space-light.ts `spaceOcclusionModule`): bits 0–7 the visibility (unorm8, cosine-weighted share of the
 * hemisphere open), 8–15 and 16–23 the bent normal (octahedral, unorm8 each, in the mesh's space), 24–31 one plus the
 * length of the mean open direction × 254, so 0 is never a baked word: 0 is "none".
 */
export function occlusionWord(visibility: number, bent: readonly [number, number, number], lean: number): number {
  const l = Math.abs(bent[0]) + Math.abs(bent[1]) + Math.abs(bent[2]) || 1;
  let u = bent[0] / l, v = bent[1] / l;
  if (bent[2] < 0) [u, v] = [(1 - Math.abs(v)) * Math.sign(u || 1), (1 - Math.abs(u)) * Math.sign(v || 1)];
  const unorm8 = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return (unorm8(visibility) | (unorm8(u * 0.5 + 0.5) << 8) | (unorm8(v * 0.5 + 0.5) << 16) | ((1 + Math.round(Math.max(0, Math.min(1, lean)) * 254)) << 24)) >>> 0;
}

/** The parts that hide the sky: everything solid (glass, painted sunlight and what occludes nothing pass it), each copy placed. */
function occluderTriangles(parts: readonly Part[]): Float32Array {
  const out: number[] = [];
  for (const part of parts) {
    if (!part.occludes || part.paint.family === "glass" || part.paint.family === "sunlight") continue;
    const { positions: p, indices } = part.mesh;
    for (const m of part.instances ?? [null]) {
      const at = (v: number, k: number): number => {
        const x = p[v * 3]!, y = p[v * 3 + 1]!, z = p[v * 3 + 2]!;
        return m ? m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]! : p[v * 3 + k]!;
      };
      for (let t = 0; t < indices.length; t += 3)
        for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out.push(at(indices[t + c]!, k));
    }
  }
  return new Float32Array(out);
}

/**
 * The occlusion of every vertex of `targets` (meshes in the same space as `occluders`), one word each
 * (`occlusionWord`). Deterministic: each vertex turns the ray set by a hash of its index.
 */
export function bakeOcclusion(targets: readonly MeshData[], occluders: readonly Part[]): Uint32Array<ArrayBuffer>[] {
  const triangles = occluderTriangles(occluders);
  if (triangles.length === 0) return targets.map(mesh => new Uint32Array(mesh.positions.length / 3));
  const tracer = new Tracer(tracerData(buildBvh(triangles), triangles, new Uint8Array(triangles.length / 9).fill(STOPS.bounce)));
  // Malley's method over a Fibonacci spiral: cosine-weighted directions about +z.
  const disc = Array.from({ length: OCCLUSION.rays }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / OCCLUSION.rays), phi = i * 2.399963229728653;
    return [r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(Math.max(0, 1 - r * r))] as const;
  });
  return targets.map(mesh => {
    const count = mesh.positions.length / 3, words = new Uint32Array(count);
    const P = mesh.positions, N = mesh.normals;
    for (let v = 0; v < count; v++) {
      const nx = N[v * 3]!, ny = N[v * 3 + 1]!, nz = N[v * 3 + 2]!;
      // An orthonormal frame about the normal (Duff et al. 2017), turned about it by the vertex's own angle.
      const s = nz >= 0 ? 1 : -1, a = -1 / (s + nz), b = nx * ny * a;
      const tx0 = 1 + s * nx * nx * a, ty0 = s * b, tz0 = -s * nx, bx0 = b, by0 = s + ny * ny * a, bz0 = -ny;
      const turn = ((Math.imul(v + 1, 0x9e3779b1) >>> 0) / 4294967296) * 2 * Math.PI, ct = Math.cos(turn), st = Math.sin(turn);
      const tx = ct * tx0 + st * bx0, ty = ct * ty0 + st * by0, tz = ct * tz0 + st * bz0;
      const bx = -st * tx0 + ct * bx0, by = -st * ty0 + ct * by0, bz = -st * tz0 + ct * bz0;
      // Under a layer, or in a gap too narrow to see into: anything straight out.
      if (tracer.blocked(P[v * 3]! + nx * 0.005, P[v * 3 + 1]! + ny * 0.005, P[v * 3 + 2]! + nz * 0.005, nx, ny, nz, OCCLUSION.layer, STOPS.bounce)) continue;
      const ox = P[v * 3]! + nx * OCCLUSION.lift, oy = P[v * 3 + 1]! + ny * OCCLUSION.lift, oz = P[v * 3 + 2]! + nz * OCCLUSION.lift;
      let open = 0, sx = 0, sy = 0, sz = 0;
      for (const [x, y, z] of disc) {
        const dx = x * tx + y * bx + z * nx, dy = x * ty + y * by + z * ny, dz = x * tz + y * bz + z * nz;
        if (tracer.blocked(ox, oy, oz, dx, dy, dz, OCCLUSION.reach, STOPS.bounce)) continue;
        open++;
        sx += dx; sy += dy; sz += dz;
      }
      const length = Math.hypot(sx, sy, sz);
      words[v] = open === 0 || length === 0
        ? occlusionWord(0, [nx, ny, nz], 0)
        : occlusionWord(open / OCCLUSION.rays, [sx / length, sy / length, sz / length], length / open);
    }
    return words;
  });
}

/** `parts` with their occlusion baked against `occluders` (themselves among them); instanced parts take none. */
export function withOcclusion(parts: readonly Part[], occluders: readonly Part[]): Part[] {
  const baked = bakeOcclusion(parts.filter(part => !part.instances).map(part => part.mesh), occluders);
  let next = 0;
  return parts.map(part => (part.instances ? part : { ...part, mesh: { ...part.mesh, occlusion: baked[next++]! } }));
}
