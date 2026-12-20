// Solids and swept meshes. Manifold solids stay closed by construction; sweep, loft and facetedBlob build
// closed meshes directly. Every builder is deterministic: randomness only through rng(key).
import type { CrossSection, Manifold } from "manifold-3d";
import { manifold } from "./manifold";
import { creaseNormals, type MeshData } from "./mesh";
import { rng } from "./random";
import type { Mat4, Rect, Vec2, Vec3 } from "./types";

const CREASE_COS = Math.cos((30 * Math.PI) / 180);

/** Convex hull of 24 inset corners: every edge chamfered by `bevel`, centred on the origin. */
export function chamferedBox(size: Vec3, bevel: number): Manifold {
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  if (!(bevel > 0) || bevel >= Math.min(hx, hy, hz)) throw new Error(`chamferedBox: bevel ${bevel} does not fit ${size.join("×")}`);
  const corners: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    corners.push([x * (hx - bevel), y * (hy - bevel), z * hz]);
    corners.push([x * (hx - bevel), y * hy, z * (hz - bevel)]);
    corners.push([x * hx, y * (hy - bevel), z * (hz - bevel)]);
  }
  return manifold().Manifold.hull(corners);
}

/** A w×h rectangle centred on the origin with `segments` per rounded corner. */
export function roundedRect(w: number, h: number, radius: number, segments = 8): CrossSection {
  const { CrossSection } = manifold();
  if (radius <= 0) return CrossSection.square([w, h], true);
  if (radius * 2 >= Math.min(w, h)) throw new Error(`roundedRect: radius ${radius} does not fit ${w}×${h}`);
  const base = CrossSection.square([w - 2 * radius, h - 2 * radius], true);
  try {
    return base.offset(radius, "Round", 2, segments * 4);
  } finally {
    base.delete();
  }
}

/**
 * Extrudes along +z, centred on z = 0. Always passes scaleTop as [1, 1]: manifold-3d 3.5.3 reads a numeric scaleTop
 * as {x, 0} and silently halves the solid, so the volume is asserted against area × depth.
 */
export function extrude(section: CrossSection, depth: number): Manifold {
  const solid = section.extrude(depth, 0, 0, [1, 1], true);
  const volume = solid.volume(), expected = section.area() * depth;
  if (!(Math.abs(volume - expected) < 1e-6 * volume))
    throw new Error(`extrude: volume ${volume} m³ differs from area × depth ${expected} m³`);
  return solid;
}

/** A rectangular frame between `outer` and `inner`, `depth` deep and centred on z = 0, every edge chamfered by `bevel`. */
export function frame(outer: Rect, inner: Rect, depth: number, bevel: number): Manifold {
  if (inner.x <= outer.x || inner.y <= outer.y || inner.x + inner.w >= outer.x + outer.w || inner.y + inner.h >= outer.y + outer.h)
    throw new Error("frame: inner rect must sit strictly inside outer");
  const { Manifold } = manifold();
  const body = chamferedBox([outer.w, outer.h, depth], bevel).translate(outer.x + outer.w / 2, outer.y + outer.h / 2, 0);
  // The opening flares by 45° over the last `bevel` of each face, chamfering the inner edges.
  const beyond = bevel;
  const ring = (grow: number, z: number): Vec3[] => [
    [inner.x - grow, inner.y - grow, z], [inner.x + inner.w + grow, inner.y - grow, z],
    [inner.x + inner.w + grow, inner.y + inner.h + grow, z], [inner.x - grow, inner.y + inner.h + grow, z],
  ];
  const half = depth / 2;
  // A straight prism through the frame plus one flare per face (a single hull would take the flares' width throughout).
  const cutter = Manifold.union([
    Manifold.hull([...ring(0, -(half + beyond)), ...ring(0, half + beyond)]),
    Manifold.hull([...ring(0, half - bevel), ...ring(bevel + beyond, half + beyond)]),
    Manifold.hull([...ring(0, -(half - bevel)), ...ring(bevel + beyond, -(half + beyond))]),
  ]);
  const result = body.subtract(cutter);
  if (result.genus() !== 1) throw new Error(`frame: bevel ${bevel} leaves no solid ring between the chamfers`);
  return result;
}

/** An arched opening `width` wide and `height` tall (semicircular head), in a band `thickness` wide, `depth` deep. */
export function arch(width: number, height: number, thickness: number, depth: number, segments = 32): Manifold {
  const { CrossSection } = manifold();
  const r = width / 2, spring = height - r;
  if (spring < 0) throw new Error(`arch: height ${height} is below the half width ${r}`);
  const circle = segments * 2;
  const outer = CrossSection.union([
    CrossSection.square([width + 2 * thickness, spring]).translate(-(r + thickness), 0),
    CrossSection.circle(r + thickness, circle).translate(0, spring),
  ]);
  const inner = CrossSection.union([
    CrossSection.square([width, spring + 1]).translate(-r, -1),
    CrossSection.circle(r, circle).translate(0, spring),
  ]);
  return extrude(CrossSection.difference(outer, inner), depth);
}

/** Revolves a (radius, height) profile about +y. */
export function revolve(profile: Vec2[], segments: number): Manifold {
  const { CrossSection } = manifold();
  const section = new CrossSection([profile]);
  try {
    const solid = section.revolve(segments);
    try {
      return solid.rotate([-90, 0, 0]);
    } finally {
      solid.delete();
    }
  } finally {
    section.delete();
  }
}

export function subtract(base: Manifold, ...cuts: Manifold[]): Manifold {
  if (cuts.length === 0) return base;
  if (cuts.length === 1) return base.subtract(cuts[0]!);
  const cutter = manifold().Manifold.union(cuts);
  try {
    return base.subtract(cutter);
  } finally {
    cutter.delete();
  }
}

// ---- vector helpers -------------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a[0], a[1], a[2]);
  if (length === 0) throw new Error("Zero-length vector");
  return [a[0] / length, a[1] / length, a[2] / length];
}
/** Rodrigues rotation of `v` by the rotation taking unit `from` onto unit `to`. */
function rotateBetween(v: Vec3, from: Vec3, to: Vec3): Vec3 {
  const axis = cross(from, to), s = Math.hypot(...axis), c = dot(from, to);
  if (s < 1e-12) return v;
  const k: Vec3 = [axis[0] / s, axis[1] / s, axis[2] / s];
  const kv = cross(k, v), kd = dot(k, v);
  return [
    v[0] * c + kv[0] * s + k[0] * kd * (1 - c),
    v[1] * c + kv[1] * s + k[1] * kd * (1 - c),
    v[2] * c + kv[2] * s + k[2] * kd * (1 - c),
  ];
}
function signedArea(polygon: readonly Vec2[]): number {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}
function signedVolume(positions: readonly number[], indices: readonly number[]): number {
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const [ax, ay, az] = [positions[a]!, positions[a + 1]!, positions[a + 2]!];
    const [bx, by, bz] = [positions[b]!, positions[b + 1]!, positions[b + 2]!];
    const [cx, cy, cz] = [positions[c]!, positions[c + 1]!, positions[c + 2]!];
    volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return volume / 6;
}
function reverseWinding(indices: number[], from = 0): void {
  for (let t = from; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2]!, indices[t + 1]!];
}
/** Cap triangles of a simple polygon, as indices into its vertices. */
function capTriangles(polygon: readonly Vec2[]): number[] {
  return manifold().triangulate([polygon.map(p => [p[0], p[1]] as Vec2)]).flat();
}

/**
 * Sweeps a closed profile (x = side, y = up in the path frame) along a polyline with exact mitres and
 * rotation-minimising frames; capped unless `closed`. UVs: u = metres along the path, v = fraction of the profile
 * perimeter.
 */
export function sweep(profile: Vec2[], path: Vec3[], closed = false): MeshData {
  if (profile.length < 3 || path.length < 2) throw new Error("sweep: needs a profile of 3+ points and a path of 2+ points");
  const shape = signedArea(profile) < 0 ? [...profile].reverse() : profile;
  const m = shape.length, n = path.length;
  const segments = closed ? n : n - 1;
  const tangent: Vec3[] = [];
  for (let s = 0; s < segments; s++) tangent.push(normalize(sub(path[(s + 1) % n]!, path[s]!)));
  const reference: Vec3 = Math.abs(tangent[0]![1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  let up = normalize(sub(reference, tangent[0]!.map(c => c * dot(reference, tangent[0]!)) as Vec3));
  const ups: Vec3[] = [up];
  for (let s = 1; s < segments; s++) ups.push(up = normalize(rotateBetween(up, tangent[s - 1]!, tangent[s]!)));
  const frameOf = (s: number) => ({ t: tangent[s]!, up: ups[s]!, side: cross(tangent[s]!, ups[s]!) });

  // Profile columns: a vertex splits in two where its edges turn by more than 30°; the seam column closes v at 1.
  const edgeNormal: Vec2[] = [], edgeLength: number[] = [];
  for (let j = 0; j < m; j++) {
    const a = shape[j]!, b = shape[(j + 1) % m]!;
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    edgeLength.push(length);
    edgeNormal.push([dy / length, -dx / length]);
  }
  const perimeter = edgeLength.reduce((sum, length) => sum + length, 0);
  const columns: { point: Vec2; normal: Vec2; v: number }[] = [];
  const edgeStart: number[] = [], edgeEnd: number[] = [];
  let along = 0;
  for (let j = 0; j <= m; j++) {
    const k = j % m, before = edgeNormal[(k + m - 1) % m]!, after = edgeNormal[k]!;
    const v = j === m ? 1 : along / perimeter;
    const smooth = before[0] * after[0] + before[1] * after[1] >= CREASE_COS;
    const blended = Math.hypot(before[0] + after[0], before[1] + after[1]);
    if (j > 0) {
      edgeEnd[j - 1] = columns.length;
      columns.push({ point: shape[k]!, normal: smooth ? [(before[0] + after[0]) / blended, (before[1] + after[1]) / blended] : before, v });
    }
    if (j < m) {
      if (smooth && j > 0) edgeStart[j] = columns.length - 1;
      else {
        edgeStart[j] = columns.length;
        columns.push({ point: shape[k]!, normal: smooth ? [(before[0] + after[0]) / blended, (before[1] + after[1]) / blended] : after, v });
      }
      along += edgeLength[j]!;
    }
  }

  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const rings = closed ? n + 1 : n;
  let travelled = 0;
  for (let r = 0; r < rings; r++) {
    const k = r % n;
    if (r > 0) travelled += Math.hypot(...sub(path[k]!, path[(r - 1) % n]!));
    const incoming = closed ? (r + segments - 1) % segments : Math.max(0, r - 1);
    const outgoing = closed ? r % segments : Math.min(segments - 1, r);
    const a = frameOf(incoming), b = frameOf(outgoing);
    const bisector = normalize([a.t[0] + b.t[0], a.t[1] + b.t[1], a.t[2] + b.t[2]]);
    for (const column of columns) {
      const [x, y] = column.point;
      const q: Vec3 = [a.side[0] * x + a.up[0] * y, a.side[1] * x + a.up[1] * y, a.side[2] * x + a.up[2] * y];
      const shift = dot(q, bisector) / dot(a.t, bisector);
      positions.push(path[k]![0] + q[0] - a.t[0] * shift, path[k]![1] + q[1] - a.t[1] * shift, path[k]![2] + q[2] - a.t[2] * shift);
      const [nx, ny] = column.normal;
      const normal = normalize([
        a.side[0] * nx + a.up[0] * ny + b.side[0] * nx + b.up[0] * ny,
        a.side[1] * nx + a.up[1] * ny + b.side[1] * nx + b.up[1] * ny,
        a.side[2] * nx + a.up[2] * ny + b.side[2] * nx + b.up[2] * ny,
      ]);
      normals.push(...normal);
      uvs.push(travelled, column.v);
    }
  }
  const stride = columns.length;
  for (let r = 0; r < rings - 1; r++)
    for (let j = 0; j < m; j++) {
      const a = r * stride + edgeStart[j]!, b = r * stride + edgeEnd[j]!, c = (r + 1) * stride + edgeEnd[j]!, d = (r + 1) * stride + edgeStart[j]!;
      // Wind each quad to face along its profile normal.
      const g = cross(sub(vertex(positions, b), vertex(positions, a)), sub(vertex(positions, c), vertex(positions, a)));
      const want: Vec3 = [normals[a * 3]! + normals[b * 3]!, normals[a * 3 + 1]! + normals[b * 3 + 1]!, normals[a * 3 + 2]! + normals[b * 3 + 2]!];
      if (dot(g, want) >= 0) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  if (!closed) {
    const cap = capTriangles(shape);
    for (const [ring, sign, s] of [[0, -1, 0], [n - 1, 1, segments - 1]] as const) {
      const base = positions.length / 3, t = tangent[s]!, from = indices.length;
      for (let j = 0; j < m; j++) {
        const p = ring * stride + edgeStart[j]!;
        positions.push(positions[p * 3]!, positions[p * 3 + 1]!, positions[p * 3 + 2]!);
        normals.push(t[0] * sign, t[1] * sign, t[2] * sign);
        uvs.push(ring === 0 ? 0 : travelled, 0);
      }
      for (const i of cap) indices.push(base + i);
      orientTo(positions, indices, from, [t[0] * sign, t[1] * sign, t[2] * sign]);
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

function vertex(positions: readonly number[], i: number): Vec3 {
  return [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
}
/** Flips the triangles from `from` on when the first one faces away from `normal` (a planar cap). */
function orientTo(positions: readonly number[], indices: number[], from: number, normal: Vec3): void {
  const [a, b, c] = [indices[from]!, indices[from + 1]!, indices[from + 2]!];
  const g = cross(sub(vertex(positions, b), vertex(positions, a)), sub(vertex(positions, c), vertex(positions, a)));
  if (dot(g, normal) < 0) reverseWinding(indices, from);
}

/**
 * Skins equal-length sections (x, y in each station's local z = 0 plane) placed by `stations`, capped at both ends.
 * Normals split at 30°.
 */
export function loft(sections: readonly Vec2[][], stations: readonly Mat4[]): MeshData {
  if (sections.length < 2 || sections.length !== stations.length) throw new Error("loft: needs 2+ sections, one station each");
  const m = sections[0]!.length;
  if (m < 3 || sections.some(section => section.length !== m)) throw new Error("loft: every section needs the same 3+ points");
  // Counter-clockwise sections (all reversed together, keeping the point correspondence): the triangulator's caps then
  // face +z of their station, so the first cap is reversed to face back along the loft.
  const rings = signedArea(sections[0]!) < 0 ? sections.map(section => [...section].reverse()) : sections;
  const positions: number[] = [], indices: number[] = [];
  rings.forEach((section, k) => {
    const s = stations[k]!;
    for (const [x, y] of section) positions.push(s[0] * x + s[4] * y + s[12], s[1] * x + s[5] * y + s[13], s[2] * x + s[6] * y + s[14]);
  });
  for (let k = 0; k < sections.length - 1; k++)
    for (let j = 0; j < m; j++) {
      const a = k * m + j, b = k * m + ((j + 1) % m), c = (k + 1) * m + ((j + 1) % m), d = (k + 1) * m + j;
      indices.push(a, b, c, a, c, d);
    }
  for (const k of [0, sections.length - 1]) {
    // Caps get their own vertices so the crease pass keeps their edges hard.
    const base = positions.length / 3;
    for (let j = 0; j < m; j++) positions.push(positions[(k * m + j) * 3]!, positions[(k * m + j) * 3 + 1]!, positions[(k * m + j) * 3 + 2]!);
    const cap = capTriangles(rings[k]!);
    if (k === 0) for (let t = 0; t < cap.length; t += 3) indices.push(base + cap[t]!, base + cap[t + 2]!, base + cap[t + 1]!);
    else for (const i of cap) indices.push(base + i);
  }
  if (signedVolume(positions, indices) < 0) reverseWinding(indices);
  const count = positions.length / 3;
  return creaseNormals({ positions: new Float32Array(positions), normals: new Float32Array(count * 3), indices: new Uint32Array(indices) });
}

// ---- foliage --------------------------------------------------------------------------------------

const PHI = (1 + Math.sqrt(5)) / 2;
const ICOSAHEDRON_VERTICES: readonly Vec3[] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI],
  [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];
const ICOSAHEDRON_FACES: readonly Vec3[] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];
/**
 * A unit icosphere: the icosahedron's faces each split in four `detail` times, every point pushed out to the sphere.
 * Points are shared between faces (a smooth surface's vertices).
 */
export function icosphere(detail: number): { points: Vec3[]; faces: Vec3[] } {
  const points: Vec3[] = ICOSAHEDRON_VERTICES.map(v => normalize(v));
  let faces: Vec3[] = [...ICOSAHEDRON_FACES];
  for (let level = 0; level < detail; level++) {
    const midpoints = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let index = midpoints.get(key);
      if (index === undefined) {
        index = points.length;
        const pa = points[a]!, pb = points[b]!;
        points.push(normalize([pa[0] + pb[0], pa[1] + pb[1], pa[2] + pb[2]]));
        midpoints.set(key, index);
      }
      return index;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as Vec3[];
    });
  }
  return { points, faces };
}

/** Radial jitter of each lump vertex, as a fraction of the radius. */
const BLOB_JITTER = 0.3;

/**
 * A faceted foliage lump: a jittered icosahedron (detail 1: each face split in four), flat-shaded.
 * uv0.x is a per-facet variation in [0, 1), uv0.y the height within the lump (0 bottom, 1 top).
 */
export function facetedBlob(center: Vec3, radius: Vec3, detail: 0 | 1, rngKey: string | number): MeshData {
  const random = rng(rngKey);
  const { points, faces } = icosphere(detail);
  const placed = points.map(([x, y, z]) => {
    const scale = 1 + (random() - 0.5) * BLOB_JITTER;
    return [center[0] + x * radius[0] * scale, center[1] + y * radius[1] * scale, center[2] + z * radius[2] * scale] as Vec3;
  });
  const low = Math.min(...placed.map(p => p[1])), high = Math.max(...placed.map(p => p[1]));
  const count = faces.length * 3;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
  faces.forEach((face, f) => {
    const [a, b, c] = face.map(i => placed[i]!) as [Vec3, Vec3, Vec3];
    const normal = normalize(cross(sub(b, a), sub(c, a)));
    const variation = random();
    [a, b, c].forEach((p, k) => {
      const v = f * 3 + k;
      positions.set(p, v * 3);
      normals.set(normal, v * 3);
      uvs[v * 2] = variation;
      uvs[v * 2 + 1] = (p[1] - low) / (high - low);
    });
  });
  return { positions, normals, uvs, indices: Uint32Array.from({ length: count }, (_, i) => i) };
}

/**
 * A leaf mass's look: each lobe's surface pushed in and out by up to `jitter` of its radius (a leafy, not a ball,
 * outline, calm at gameplay distance); its normals bent `blend` of the way toward the whole mass's by default, so the
 * painted light bands across the mass as one form and the lobes read in its outline and their scallops; lobes smaller
 * than `fine` metres take a coarser sphere by default.
 */
const LEAF = { jitter: 0.05, blend: 0.45, fine: 0.18 } as const;
/** One lobe of a leaf mass: its centre and its radii along x, y and z (metres). */
export interface Lobe { at: Vec3; r: Vec3 }

/**
 * A planted leaf mass (ART: organic forms rely on smooth shapes and markings): overlapping smooth lobes about a mass
 * of centre `center` and radii `radius`, which shapes their light (LEAF; `blend` overrides its share). What one lobe
 * hides inside another is left out. uv0.x is one variation per lobe in [0, 1), so a lobe reads as one leaf cluster;
 * uv0.y the height in the mass. Lobes smaller than `fine` metres take the coarser sphere.
 */
export function leafLobes(lobes: readonly Lobe[], center: Vec3, radius: Vec3, rngKey: string | number, blend: number = LEAF.blend, fine: number = LEAF.fine): MeshData {
  const random = rng(rngKey);
  const smooth = icosphere(2), coarse = icosphere(1);
  const inside = (p: Vec3, skip: number) => lobes.some((lobe, k) => k !== skip
    && ((p[0] - lobe.at[0]) / lobe.r[0]) ** 2 + ((p[1] - lobe.at[1]) / lobe.r[1]) ** 2 + ((p[2] - lobe.at[2]) / lobe.r[2]) ** 2 < 0.94);
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  lobes.forEach((lobe, k) => {
    const { points, faces } = Math.min(...lobe.r) < fine ? coarse : smooth;
    const variation = random(), base = positions.length / 3;
    const placed = points.map(p => {
      const scale = 1 + (random() - 0.5) * 2 * LEAF.jitter;
      return [lobe.at[0] + p[0] * lobe.r[0] * scale, lobe.at[1] + p[1] * lobe.r[1] * scale, lobe.at[2] + p[2] * lobe.r[2] * scale] as Vec3;
    });
    const hidden = placed.map(p => inside(p, k));
    placed.forEach((q, i) => {
      const p = points[i]!;
      const own = normalize([p[0] / lobe.r[0], p[1] / lobe.r[1], p[2] / lobe.r[2]]);
      const mass = normalize([(q[0] - center[0]) / radius[0] ** 2, (q[1] - center[1]) / radius[1] ** 2, (q[2] - center[2]) / radius[2] ** 2]);
      positions.push(...q);
      normals.push(...normalize([own[0] + (mass[0] - own[0]) * blend, own[1] + (mass[1] - own[1]) * blend, own[2] + (mass[2] - own[2]) * blend]));
      uvs.push(variation, 0);
    });
    for (const [a, b, c] of faces) if (!(hidden[a] && hidden[b] && hidden[c])) indices.push(base + a, base + b, base + c);
  });
  let low = Infinity, high = -Infinity;
  for (let v = 1; v < positions.length; v += 3) low = Math.min(low, positions[v]!), high = Math.max(high, positions[v]!);
  for (let v = 0; v < uvs.length / 2; v++) uvs[v * 2 + 1] = (positions[v * 3 + 1]! - low) / (high - low || 1);
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

/**
 * A leaf mass of centre `center` and radii `radius`: a heart lobe a little low in it and a crown of lobes over its
 * upper surface (more for a larger mass), the lowest smallest, so it reads as a clustered plant, not a sphere. Lobes
 * smaller than `fine` metres take the coarser sphere.
 */
export function leafMass(center: Vec3, radius: Vec3, rngKey: string | number, fine: number = LEAF.fine): MeshData {
  const random = rng(`${rngKey}:lobes`);
  const count = Math.max(5, Math.min(9, Math.round(4 + Math.max(...radius) * 6)));
  const lobes: Lobe[] = [{ at: [center[0], center[1] - radius[1] * 0.08, center[2]], r: [radius[0] * 0.66, radius[1] * 0.66, radius[2] * 0.66] }];
  const turn = random() * Math.PI * 2;
  for (let k = 0; k < count; k++) {
    // A spiral over the mass from its crown down to just under its middle.
    const y = 0.92 - (1.25 * (k + 0.5)) / count, ring = Math.sqrt(1 - y * y), a = turn + k * 2.39996 + (random() - 0.5) * 0.5;
    const size = (0.4 + 0.12 * (y + 0.3) + random() * 0.08), reach = 1 - size * 0.92;
    lobes.push({
      at: [center[0] + Math.cos(a) * ring * reach * radius[0], center[1] + y * reach * radius[1], center[2] + Math.sin(a) * ring * reach * radius[2]],
      r: [size * radius[0], size * radius[1], size * radius[2]],
    });
  }
  return leafLobes(lobes, center, radius, rngKey, LEAF.blend, fine);
}
