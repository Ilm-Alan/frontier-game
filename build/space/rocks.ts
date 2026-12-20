// `space-rocks`: the asteroids, ice and loose hardware of Sol's fields and belt (shared/space.ts SPACE_MODELS.rocks).
// Two families of eleven roots each in three size classes: stone (rock-s-0…3, rock-m-0…3, rock-l-0…2) and ice
// (ice-s-0…3, ice-m-0…3, ice-l-0…2), each centred on its origin with a bounding radius of exactly 1; the client scales
// each placed rock to its radius. Every rock has a far root, `<root>:far`: the same rock on a coarse sphere (80
// triangles), for a field's distant members. The pack also holds the salvage payloads and the wreck field's debris
// (salvage.ts), on the same radius convention.
//
// The look (rocks read as objects, not specks): chunky, faceted boulders. A subdivided sphere is
// stretched off round and swollen by one broad noise, then cut by many fracture planes into big flat faces whose
// edges are rolled into a narrow bevel, so every edge catches the sun. The weathered crust and the fresh fractures are
// painted apart (rust crust on warm-grey stone, ochre on dark stone, and so on), which is what makes a rock read as a
// chunk of stone at any size; the large are also pocked by a few craters. Normals crease at the facets' edges.
//
// Ice is frozen volatiles, not stone: the transfer-ice landmark's pale blue-white enamel crust (landmarks/transfer-ice.ts),
// stretched into long shards, cut deeper by more planes set against its own girth so every plane bites, with a hairline
// bevel and almost no relief, so its broken faces are big, flat and crisp in a brighter, colder white-blue; it is
// barely cratered.
//
// A far root keeps the near rock's seed, stretch, swell and fracture planes, so its silhouette is the near one's at
// a distance: its sphere's vertices are a subset of the near sphere's, placed exactly where the near rock's are and
// scaled by the near rock's reach, and each of its triangles takes the paint most of its area would wear up close.
import { checkRootPlanes } from "../core/coplanar";
import { creaseNormals, withValueUvs, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { rng } from "../core/random";
import { flat } from "../core/paint";
import { fbm3 } from "../textures/noise";
import { generateDebris, generateSalvage } from "./salvage";

type V3 = [number, number, number];

/** A size class: how many roots, the sphere's subdivisions, how many fracture planes and craters, how much it swells. */
interface SizeClass { count: number; detail: number; fractures: readonly [number, number]; craters: number; swell: number }
/** A family of rocks: its size classes, shape and paints. */
interface Family {
  prefix: "rock" | "ice";
  classes: Readonly<Record<"s" | "m" | "l", SizeClass>>;
  /** The y and z stretch: each `[least, spread]`, x staying 1. */
  stretch: readonly [readonly [number, number], readonly [number, number]];
  /**
 * How a fracture planes it: `at` its distance from the centre (relative to the stretched blob's reach along the
 * plane's normal when `girth`, else absolute), `bevel` the width (in units of the rock's radius) its edge rolls over,
 * `relief` the whisper of noise on a broken face.
   */
  fracture: { at: readonly [number, number]; girth: boolean; bevel: number; relief: number };
  /** The small noise's amplitude on the crust. */
  lumps: number;
  /** Crust and fracture paints, in turn down the roots. */
  paints: readonly { crust: Paint; fracture: Paint }[];
}

/** The ice's crust: the transfer-ice landmark's frost enamel (landmarks/transfer-ice.ts). */
const frost = (color: string): Paint => ({ family: "trim", recipe: "enamel", tint: "colour", color });

const FAMILIES: readonly Family[] = [
  {
    prefix: "rock",
    classes: {
      s: { count: 4, detail: 2, fractures: [5, 8], craters: 0, swell: 0.22 },
      m: { count: 4, detail: 3, fractures: [7, 10], craters: 2, swell: 0.2 },
      l: { count: 3, detail: 3, fractures: [8, 11], craters: 3, swell: 0.18 },
    },
    stretch: [[0.6, 0.3], [0.55, 0.35]],
    fracture: { at: [0.5, 0.86], girth: false, bevel: 0.035, relief: 0.012 },
    lumps: 0.035,
    /**
 * Stone first, warm grey and brown-grey crusts at mid values so a rock reads against black space both lit and in
 * the cool fill; the colour lives in the fresh fractures, umber and rust seams or pale broken stone, so a field
 * reads as stone, not fruit.
     */
    paints: [
      { crust: flat("chalk", 0.35), fracture: flat("wood", 0.25) },
      { crust: flat("soil", 0.9), fracture: flat("chalk", 0.55) },
      { crust: flat("chalk", 0.1), fracture: flat("terracotta", 0) },
      { crust: flat("graphite", 0.85), fracture: flat("deck", 0.3) },
    ],
  },
  {
    prefix: "ice",
    classes: {
      s: { count: 4, detail: 2, fractures: [7, 9], craters: 0, swell: 0.12 },
      m: { count: 4, detail: 3, fractures: [8, 11], craters: 0, swell: 0.12 },
      l: { count: 3, detail: 3, fractures: [9, 12], craters: 1, swell: 0.1 },
    },
    stretch: [[0.42, 0.2], [0.32, 0.2]],
    fracture: { at: [0.48, 0.84], girth: true, bevel: 0.01, relief: 0.003 },
    lumps: 0.02,
    /**
 * The landmark's frost hue a step down and greyer, dusted by the belt, so the broken faces stand out from it in a
 * brighter, colder white-blue.
     */
    paints: [
      { crust: frost("#7C95A3"), fracture: frost("#DDF1F9") },
      { crust: frost("#6E8899"), fracture: frost("#CFEAF7") },
      { crust: frost("#8AA4B0"), fracture: frost("#E6F6FB") },
    ],
  },
];
/**
 * Normals crease where faces turn more than this (degrees): low, so the coarse crust shades as flat facets (the
 * station's faceted foliage, in stone) and every fracture's edge is crisp.
 */
const CREASE = 16;
/** A far root's sphere subdivisions: 80 triangles, well under a hundred a part. */
const FAR_DETAIL = 1;
/** Where a far triangle samples which paint it wears: barycentric points spread over it. */
const FAR_SAMPLES: readonly V3[] = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]];

/** An icosahedron subdivided `detail` times onto the unit sphere: shared vertices, so displacement keeps it closed. */
function icosphere(detail: number): { points: V3[]; faces: [number, number, number][] } {
  const t = (1 + Math.sqrt(5)) / 2;
  const points: V3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(p => normalize(p as V3));
  let faces: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let level = 0; level < detail; level++) {
    const midpoints = new Map<number, number>();
    const mid = (a: number, b: number) => {
      const key = Math.min(a, b) * 1_000_003 + Math.max(a, b);
      let index = midpoints.get(key);
      if (index === undefined) {
        const pa = points[a]!, pb = points[b]!;
        index = points.push(normalize([pa[0] + pb[0], pa[1] + pb[1], pa[2] + pb[2]])) - 1;
        midpoints.set(key, index);
      }
      return index;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as [number, number, number][];
    });
  }
  return { points, faces };
}

function normalize(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * One rock's shape as the header says: where the point of the unit sphere in direction `n` lands, and whether a
 * fracture planed it off (it lies on a broken face).
 */
function rockShape(key: string, family: Family, spec: SizeClass): (n: V3) => { p: V3; cut: boolean } {
  const random = rng(key);
  const [[y0, ys], [z0, zs]] = family.stretch;
  const stretch: V3 = [1, y0 + random() * ys, z0 + random() * zs];
  const swell = fbm3(`${key}:swell`, 0.8, 2, 0.5), lumps = fbm3(`${key}:lumps`, 2.4, 2, 0.5);
  const { at: [near, far], girth, bevel: b, relief } = family.fracture, [low, high] = spec.fractures;
  const fractures = Array.from({ length: low + Math.floor(random() * (high - low + 1)) }, () => {
    const normal = normalize([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1]), at = near + random() * (far - near);
    return { normal, at: girth ? at * Math.hypot(normal[0] * stretch[0], normal[1] * stretch[1], normal[2] * stretch[2]) : at };
  });
  const craters = Array.from({ length: spec.craters }, () => ({
    center: normalize([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1]), radius: 0.16 + random() ** 2 * 0.22, depth: 0.05 + random() * 0.05,
  }));
  return n => {
    let r = 1 + swell(n) * spec.swell + lumps(n) * family.lumps, cut = false;
    for (const crater of craters) {
      const d = Math.acos(Math.min(1, dot(n, crater.center))) / crater.radius;
      if (d < 1.5) r += crater.depth * (d < 1 ? d * d - 1 : 0) + crater.depth * 0.35 * Math.exp(-((d - 1) * (d - 1)) / 0.04);
    }
    let p: V3 = [n[0] * r * stretch[0], n[1] * r * stretch[1], n[2] * r * stretch[2]];
    // A fracture planes off everything beyond it: a flat face whose edge rolls over `bevel` (the polynomial smooth
    // minimum of the point's height over the plane and zero), with a whisper of relief so a big face is stone, not glass.
    for (const { normal, at } of fractures) {
      const over = dot(p, normal) - at;
      if (over <= -b) continue;
      const h = Math.max(b - Math.abs(over), 0) / b;
      let kept = Math.min(over, 0) - (h * h * b) / 4;
      if (over > 0) { kept -= (0.5 + 0.5 * lumps([p[0] * 4, p[1] * 4, p[2] * 4])) * relief; cut = true; }
      p = [p[0] + normal[0] * (kept - over), p[1] + normal[1] * (kept - over), p[2] + normal[2] * (kept - over)];
    }
    return { p, cut };
  };
}

/** A rock's crust and fracture meshes, near and far. */
interface RockMeshes { crust: MeshData; fracture: MeshData }

/**
 * One rock, scaled so its near sphere's farthest vertex is 1 from the origin: its crust (the weathered sphere) and its
 * fractures as two meshes, near (every triangle wholly on a fracture face is fracture) and far (the coarse sphere,
 * each triangle painted as most of its samples land).
 */
function rockMeshes(key: string, family: Family, spec: SizeClass): { near: RockMeshes; far: RockMeshes } {
  const shape = rockShape(key, family, spec);
  const fine = icosphere(spec.detail);
  const placed = fine.points.map(shape);
  const reach = Math.max(...placed.map(({ p }) => Math.hypot(p[0], p[1], p[2])));
  const build = (positionsOf: readonly V3[], faces: readonly (readonly [number, number, number])[], scale: number, fractured: (face: number) => boolean): RockMeshes => {
    const crust: number[] = [], fracture: number[] = [];
    faces.forEach(([a, b, c], f) => (fractured(f) ? fracture : crust).push(a, b, c));
    // Each part keeps only the vertices it uses.
    const compact = (indices: readonly number[]): MeshData => {
      const remap = new Map<number, number>(), positions: number[] = [];
      const local = indices.map(v => {
        let id = remap.get(v);
        if (id === undefined) {
          remap.set(v, id = positions.length / 3);
          const p = positionsOf[v]!;
          positions.push(p[0] * scale, p[1] * scale, p[2] * scale);
        }
        return id;
      });
      return creaseNormals({ positions: new Float32Array(positions), normals: new Float32Array(positions.length), indices: new Uint32Array(local) }, CREASE);
    };
    return { crust: compact(crust), fracture: compact(fracture) };
  };
  const nearPoints = placed.map(({ p }) => p);
  const near = build(nearPoints, fine.faces, 1 / reach, f => fine.faces[f]!.every(v => placed[v]!.cut));
  // The coarse sphere's points are the first of the fine sphere's (each subdivision appends), so they land where the
  // near rock's do. Its chords cut inside the near surface, so it grows to the near rock's volume, as far as the unit
  // radius allows.
  const coarse = icosphere(FAR_DETAIL), farPoints = nearPoints.slice(0, coarse.points.length);
  const volume = (points: readonly V3[], faces: readonly (readonly [number, number, number])[]) => faces.reduce((sum, [a, b, c]) => {
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    return sum + (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
  }, 0);
  const grow = Math.min(Math.cbrt(volume(nearPoints, fine.faces) / volume(farPoints, coarse.faces)), reach / Math.max(...farPoints.map(p => Math.hypot(p[0], p[1], p[2]))));
  const far = build(farPoints, coarse.faces, grow / reach, f => {
    const [a, b, c] = coarse.faces[f]!.map(v => coarse.points[v]!) as [V3, V3, V3];
    const cut = FAR_SAMPLES.filter(([u, v, w]) => shape(normalize([a[0] * u + b[0] * v + c[0] * w, a[1] * u + b[1] * v + c[1] * w, a[2] * u + b[2] * v + c[2] * w])).cut);
    return cut.length * 2 > FAR_SAMPLES.length;
  });
  return { near, far };
}

const rockParts = (root: string, meshes: RockMeshes, paints: { crust: Paint; fracture: Paint }): Part[] =>
  ([[`${root}-crust`, meshes.crust, paints.crust], [`${root}-fracture`, meshes.fracture, paints.fracture]] as const)
    .filter(([, mesh]) => mesh.indices.length > 0)
    .map(([name, mesh, paint]) => ({ name, mesh, paint, occludes: true }));

/**
 * Mineral-bearing variants repartition the existing surface, never overlay it: no floating sparkles, depth fighting,
 * extra silhouette or changed normals. Strata cross the stone between `boundaries` (pairs along one seeded direction,
 * shared by near and far roots): a seam rock's two broad ones, a common ore rock's single thin vein.
 */
const STRATA = { seam: [-0.395, -0.305, 0.145, 0.295], ore: [0.16, 0.25] } as const;
function mineralParts(parts: readonly Part[], key: string, boundaries: readonly number[]): Part[] {
  const random = rng(`${key}:mineral`), normal = normalize([random() - 0.5, random() - 0.5, random() - 0.5]);
  const noise = fbm3(`${key}:mineral`, 3.5, 2, 0.5);
  const mineral: Paint = { family: "trim", recipe: "matte", tint: "colour", color: "#BCC6CE" };
  const out: Part[] = [];
  // Position, normal, value UV and the stratum coordinate. Intersections interpolate all surface attributes together.
  type Vertex = number[];
  const cut = (polygon: readonly Vertex[], boundary: number, below: boolean): Vertex[] => {
    const out: Vertex[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
      const insideA = below ? a[8]! <= boundary : a[8]! >= boundary;
      const insideB = below ? b[8]! <= boundary : b[8]! >= boundary;
      if (insideA) out.push(a);
      if (insideA !== insideB) {
        const t = (boundary - a[8]!) / (b[8]! - a[8]!);
        const intersection = a.map((value, axis) => value + (b[axis]! - value) * t);
        intersection[8] = boundary;
        out.push(intersection);
      }
    }
    return out;
  };
  for (const source of parts) {
    // Keep the original part's value coordinates when its surface is divided.
    const part = withValueUvs(source), mesh = part.mesh;
    const vertices: Vertex[] = [];
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      const p: V3 = [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!];
      vertices.push([...p, mesh.normals[v * 3]!, mesh.normals[v * 3 + 1]!, mesh.normals[v * 3 + 2]!,
        mesh.uvs![v * 2]!, mesh.uvs![v * 2 + 1]!, dot(p, normal) + 0.18 * noise(p)]);
    }
    const surfaces = [[], []] as Vertex[][][];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      let remaining = [vertices[mesh.indices[i]!]!, vertices[mesh.indices[i + 1]!]!, vertices[mesh.indices[i + 2]!]!];
      // A facet no boundary crosses, lying in a stratum narrower than it, stays stone: a stratum crosses the stone and
      // never floods a whole face that happens to lie along it.
      const lowest = Math.min(...remaining.map(v => v[8]!)), highest = Math.max(...remaining.map(v => v[8]!));
      const inside = boundaries.findIndex(boundary => boundary > lowest);
      if (inside % 2 === 1 && boundaries[inside]! >= highest) {
        const width = boundaries[inside]! - boundaries[inside - 1]!;
        const span = Math.max(...remaining.map((a, k) => { const b = remaining[(k + 1) % 3]!; return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!); }));
        if (span > width) {
          surfaces[0]!.push(remaining);
          continue;
        }
      }
      let band = 0;
      for (const boundary of boundaries) {
        const polygon = cut(remaining, boundary, true);
        if (polygon.length >= 3) surfaces[band % 2]!.push(polygon);
        remaining = cut(remaining, boundary, false);
        band++;
        if (!remaining.length) break;
      }
      if (remaining.length >= 3) surfaces[0]!.push(remaining);
    }
    for (const [kind, polygons] of surfaces.entries()) {
      if (!polygons.length) continue;
      const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
      for (const polygon of polygons) {
        const first = positions.length / 3;
        for (const v of polygon) {
          positions.push(v[0]!, v[1]!, v[2]!);
          normals.push(v[3]!, v[4]!, v[5]!);
          uvs.push(v[6]!, v[7]!);
        }
        for (let i = 1; i < polygon.length - 1; i++) indices.push(first, first + i, first + i + 1);
      }
      const isOre = kind === 1;
      out.push({
        ...part, name: `${part.name}-${isOre ? "mineral" : "stone"}`, smooth: true,
        paint: isOre ? mineral : part.paint, ...(isOre ? { extras: { mineral: true } } : {}),
        mesh: { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) },
      });
    }
  }
  return out;
}

export function generateRocks(): AssetDocument[] {
  const docs: AssetDocument[] = [...generateSalvage(), ...generateDebris()];
  for (const family of FAMILIES) {
    let k = 0;
    for (const [cls, spec] of Object.entries(family.classes) as [keyof Family["classes"], SizeClass][])
      for (let i = 0; i < spec.count; i++, k++) {
        const root = `${family.prefix}-${cls}-${i}`, paints = family.paints[k % family.paints.length]!;
        const { near, far } = rockMeshes(`space-rocks:${root}`, family, spec);
        docs.push({ id: "space-rocks", root, parts: rockParts(root, near, paints), anchors: [] });
        docs.push({ id: "space-rocks", root: `${root}:far`, parts: rockParts(`${root}-far`, far, paints), anchors: [] });
      }
  }
  for (let i = 0, count = docs.length; i < count; i++) {
    const doc = docs[i]!, root = doc.root ?? "", rock = root.startsWith("rock-");
    if (!rock && root !== "salvage-plate" && root !== "salvage-capacitor") continue;
    const key = root.replace(/:far$/, "");
    docs.push({ ...doc, root: `${root}:seam`, parts: mineralParts(doc.parts, key, STRATA.seam) });
    // Common ore shows only on rocks; plain salvage is its own hardware.
    if (rock) docs.push({ ...doc, root: `${root}:ore`, parts: mineralParts(doc.parts, key, STRATA.ore) });
  }
  checkRootPlanes("generateRocks", docs);
  return docs;
}
