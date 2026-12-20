// Breakable hardware in space-rocks: normalised to the same radius convention as rocks.
// The socket belongs to the landmark; only the ribbed payload disappears when gathered.
//
// The wreck field's debris, from the old days (generateDebris): a bent truss girder section, a curved torn hull panel
// on its ribs, a dented pressure tank with its broken fitting and a snapped strut on its joint. Built at true size in
// metres from human-sized members, then centred and scaled to the rocks' unit radius. Their true
// radii, which a field places them at so they keep their human scale: girder 6.1 m, hull panel 4.4 m, tank 2.3 m,
// strut 2.9 m. Dead and weathered: chalky faded paint and rust-brown primer, dull steel, scorched tears, no lamps.
// Each has a far root (`<root>:far`) built the same way from a handful of coarse members, under a hundred triangles a
// part, on the near root's centre and scale.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { rng } from "../core/random";
import { sweep } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { flat, made } from "../core/paint";
import { block } from "../core/primitives";
import { lathe } from "../ship/parts";
import { strut } from "./struts";

export function generateSalvage(): AssetDocument[] {
  const { Manifold: M } = manifold();
  const part = (name: string, solid: Manifold, paint: Part["paint"]): Part => ({ name, mesh: toMesh(solid), paint, occludes: true });
  const enamel = flat("armour", 0.6), frame = flat("graphite", 0.35), metal: Part["paint"] = { ...flat("slate", 0.8), recipe: "metal" }, brass = flat("ochre", 0.55);
  const plate = block([-0.62, -0.07, -0.44], [0.62, 0.07, 0.44], 0.04)
    .subtract(block([0.35, -0.2, 0.2], [0.85, 0.2, 0.75], 0.01).rotate([0, 27, 0]));
  const ribs = M.union([-0.28, 0, 0.28].map(z => block([-0.56, -0.14, z - 0.035], [0.5, -0.06, z + 0.035], 0.015)));
  const bolts = M.union([-1, 1].flatMap(x => [-1, 1].map(z => M.cylinder(0.035, 0.035, 0.035, 8).rotate([90, 0, 0]).translate(x * 0.49, 0.085, z * 0.32))));
  const capacitor = M.cylinder(1.2, 0.3, 0.3, 24, true);
  const capBands = M.union([-0.4, 0.4].map(z => M.cylinder(0.09, 0.34, 0.34, 24, true).translate(0, 0, z)));
  const terminals = M.union([-0.12, 0.12].map(x => M.cylinder(0.18, 0.055, 0.055, 12).translate(x, 0, 0.59)));
  const cacheBody = M.cylinder(1.3, 0.49, 0.49, 32, true);
  const rings = M.union([-0.52, 0.52].map(z => lathe([[0.47, -0.055], [0.56, -0.055], [0.56, 0.055], [0.47, 0.055]], [0, 0, z], 32)));
  const rails = M.union([0, 90, 180, 270].map(a => block([0.47, -0.055, -0.45], [0.54, 0.055, 0.45], 0.02).rotate([0, 0, a])));
  const end = M.cylinder(0.07, 0.37, 0.37, 24, true).translate(0, 0, 0.67);
  const latches = M.union([-1, 1].map(x => block([x * 0.3 - 0.045, -0.09, 0.69], [x * 0.3 + 0.045, 0.09, 0.74], 0.015)));
  return [
    { id: "space-rocks", root: "salvage-plate", anchors: [], parts: [part("severed-panel", plate, enamel), part("panel-stiffeners", ribs, frame), part("fasteners", bolts, metal)] },
    { id: "space-rocks", root: "salvage-capacitor", anchors: [], parts: [part("capacitor-drum", capacitor, frame), part("capacitor-bands", capBands, metal), part("capacitor-terminals", terminals, brass)] },
    { id: "space-rocks", root: "salvage-cache", anchors: [], parts: [part("payload-drum", cacheBody, enamel), part("retaining-bands", rings, brass), part("payload-rails", rails, frame), part("recessed-lid", end, frame), part("release-latches", latches, metal)] },
    ...pickupRoots(),
  ];
}

/** Small collected objects, not field hardware: bounds-centred and scaled to exactly unit vertex radius. */
function pickupRoot(root: string, pieces: readonly Piece[]): AssetDocument {
  const parts = pieces.map(([name, meshes, paint]) => ({ name, mesh: concat(meshes, `${root} ${name}`), paint, occludes: true }));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { mesh } of parts)
    for (let v = 0; v < mesh.positions.length; v++) {
      min[v % 3] = Math.min(min[v % 3]!, mesh.positions[v]!);
      max[v % 3] = Math.max(max[v % 3]!, mesh.positions[v]!);
    }
  const centre = min.map((low, axis) => (low + max[axis]!) / 2);
  let radius = 0;
  for (const { mesh } of parts)
    for (let v = 0; v < mesh.positions.length; v += 3)
      radius = Math.max(radius, Math.hypot(mesh.positions[v]! - centre[0]!, mesh.positions[v + 1]! - centre[1]!, mesh.positions[v + 2]! - centre[2]!));
  return {
    id: "space-rocks", root, anchors: [],
    parts: parts.map(part => ({ ...part, mesh: { ...part.mesh, positions: part.mesh.positions.map((p, v) => (p - centre[v % 3]!) / radius) } })),
  };
}

/** Broad material regions survive the gameplay camera; edges catch sunlight without emissive paint or greebles. */
function pickupRoots(): AssetDocument[] {
  const { Manifold: M } = manifold();
  const matrix = made("matte", "graphite", 0.25);
  const mineral = made("metal", "slate", 0.72);
  const edge = made("metal", "slate", 0.65);
  const backing = made("matte", "graphite", 0.22);
  const enamel = made("matte", "armour", 0.5);
  const ores = Array.from({ length: 3 }, (_, variant) => {
    const stone: Manifold[] = [], faces: Manifold[] = [];
    // Three interlocking, squat five-sided chunks. The short inset rings model narrow fracture bevels.
    for (let k = 0; k < 3; k++) {
      const r = 0.56 - k * 0.065, height = 0.62 + ((variant + k) % 3) * 0.13;
      const points = (z: number, inset: number): Vec3[] => Array.from({ length: 5 }, (_, i) => {
        const angle = (i * 2 * Math.PI) / 5 + variant * 0.23;
        const reach = (r - inset) * (i === (variant + k) % 5 ? 0.82 : 1);
        return [Math.cos(angle) * reach, Math.sin(angle) * reach, z];
      });
      const chunk = M.hull([
        ...points(-height / 2, 0.055), ...points(-height / 2 + 0.05, 0),
        ...points(height / 2 - 0.045, 0), ...points(height / 2, 0.045),
      ]);
      const fracture = M.cube([3, 3, 2], true).translate(0, 0, 1 + height * 0.12);
      const angle = (k * 2 * Math.PI) / 3 + variant * 0.37;
      const place = (solid: Manifold) => solid.rotate([14 + variant * 9, k * 19 - 17, k * 51 + variant * 23])
        .translate(Math.cos(angle) * 0.32, Math.sin(angle) * 0.29, (k - 1) * 0.13);
      stone.push(place(chunk.subtract(fracture)));
      faces.push(place(chunk.intersect(fracture)));
    }
    // Subtract the other chunks too: no buried mineral surfaces or overlapping material skins.
    const mineralSolid = M.union(faces), matrixSolid = M.union(stone).subtract(mineralSolid);
    return pickupRoot(`pickup:ore-${variant}`, [
      ["matrix", [toMesh(matrixSolid)], matrix],
      ["mineral-faces", [toMesh(mineralSolid)], mineral],
    ]);
  });
  // The enamel stands back from the chipped corner as from the edges, so their cut faces never share a plane.
  const panel = (inset: number, low: number, high: number) =>
    block([-0.8 + inset, -0.54 + inset, low], [0.8 - inset, 0.54 - inset, high], Math.min(0.025, (high - low) * 0.4))
      .subtract(M.cube([0.65 + 2 * inset, 0.65 + 2 * inset, 0.7], true).rotate([0, 0, 34]).translate(0.72, 0.48, 0));
  const bend = (solid: Manifold) => solid.warp(v => { if (v[0] > 0.1) v[2] += (v[0] - 0.1) * 0.42; });
  const skin = bend(panel(0, -0.035, 0.035));
  const paint = bend(panel(0.055, 0.028, 0.045));
  const underPlate = block([-0.65, -0.43, -0.18], [0.57, 0.41, -0.11], 0.025).rotate([0, 0, -19]);
  const scrap = pickupRoot("pickup:scrap", [
    ["exposed-edges", [toMesh(skin)], edge],
    ["enamel", [toMesh(paint)], enamel],
    ["dark-backing", [toMesh(underPlate)], backing],
  ]);
  const drum = lathe([[0, -0.7], [0.35, -0.7], [0.42, -0.63], [0.42, 0.58], [0.35, 0.65], [0, 0.65]], [0, 0, 0], 16);
  const bands = M.union([-0.46, 0.4].map(z =>
    lathe([[0.415, -0.07], [0.46, -0.045], [0.46, 0.045], [0.415, 0.07]], [0, 0, z], 16)));
  const terminals = M.union([-0.17, 0.17].map(x =>
    block([x - 0.065, -0.065, 0.62], [x + 0.065, 0.065, 0.88], 0.015)));
  const capacitor = pickupRoot("pickup:capacitor", [
    ["burnt-drum", [toMesh(drum)], backing],
    ["metal-bands", [toMesh(bands)], edge],
    ["terminals", [toMesh(terminals)], made("metal", "ochre", 0.6)],
  ]);
  return [...ores, scrap, capacitor];
}

/** Old paint and metal, weathered: the enamel sun-chalked to a matte finish, nothing lit. */
const OLD = {
  /** Red-oxide structural primer gone to dull rust-brown: girder chords and strut tubes. */
  primer: made("matte", "soil", 0.3),
  /** Hull enamel, its cream gone chalky. */
  enamel: made("matte", "armour", 0.34),
  /** The old livery's band across a hull plate, faded to a dull amber. */
  livery: made("matte", "wood", 0.36),
  /** A pressure tank's faded green. */
  tank: made("matte", "olive", 0.3),
  frame: flat("graphite", 0.3),
  steel: made("metal", "slate", 0.45),

  bronze: made("metal", "soil", 0.45),
  /** Torn and snapped edges, burnt dark. */
  scorch: made("metal", "graphite", 0.1),
} as const satisfies Readonly<Record<string, Paint>>;

/** One part of a debris root in metres: its name, its meshes and their paint. */
type Piece = readonly [name: string, meshes: readonly MeshData[], paint: Paint];

const DEGREES = Math.PI / 180;
/** sweep's mesh without its UVs, to concatenate with the solids (flat paints project nothing). */
const swept = (profile: Vec2[], path: Vec3[]): MeshData => {
  const { positions, normals, indices } = sweep(profile, path);
  return { positions, normals, indices };
};
/** A regular polygon of `sides` about the origin, `r` to its corners: a sweep's profile. */
const polygon = (sides: number, r: number, turn = 0): Vec2[] =>
  Array.from({ length: sides }, (_, k): Vec2 => [r * Math.cos(turn + (k * 2 * Math.PI) / sides), r * Math.sin(turn + (k * 2 * Math.PI) / sides)]);

/**
 * A debris root and its far root: both centred on the near root's bounds and scaled by the reach of either from there
 * (so both stay within the unit radius), parts named after the root.
 */
function debrisRoots(root: string, near: readonly Piece[], far: readonly Piece[]): AssetDocument[] {
  const merged = (pieces: readonly Piece[]) => pieces.map(([name, meshes, paint]) => [name, concat(meshes, `${root} ${name}`), paint] as const);
  const nearParts = merged(near), farParts = merged(far);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const [, { positions }] of nearParts)
    for (let v = 0; v < positions.length; v++) { min[v % 3] = Math.min(min[v % 3]!, positions[v]!); max[v % 3] = Math.max(max[v % 3]!, positions[v]!); }
  const centre = min.map((low, c) => (low + max[c]!) / 2);
  let reach = 0;
  for (const [, { positions }] of [...nearParts, ...farParts])
    for (let v = 0; v < positions.length; v += 3)
      reach = Math.max(reach, Math.hypot(positions[v]! - centre[0]!, positions[v + 1]! - centre[1]!, positions[v + 2]! - centre[2]!));
  const placed = (parts: typeof nearParts, prefix: string): Part[] => parts.map(([name, mesh, paint]) => ({
    name: `${prefix}-${name}`, paint, occludes: true,
    mesh: { ...mesh, positions: mesh.positions.map((p, v) => (p - centre[v % 3]!) / reach) },
  }));
  return [
    { id: "space-rocks", root, anchors: [], parts: placed(nearParts, root) },
    { id: "space-rocks", root: `${root}:far`, anchors: [], parts: placed(farParts, `${root}-far`) },
  ];
}

/**
 * A box-truss girder section 12 m long and a metre square, bent 34° a little past its middle so the chords on the
 * inside of the bend buckled outward, twisted a little through the bend; one end still on its bolted end plate, the
 * other torn off, its four chords snapped at different lengths and peeled apart, their tips scorched.
 */
function girder(coarse: boolean): Piece[] {
  const { Manifold: M } = manifold();
  const random = rng("space-rocks:debris-girder");
  const L = 6, H = 0.48, x0 = -0.2, x1 = 1.8, BEND = 34 * DEGREES, TWIST = 10 * DEGREES;
  const ends = [L, L - 0.8, L - 0.3, L - 1.4];
  // Each chord's corner (y, z), round the section so neighbours share a face.
  const corners: Vec2[] = [[H, H], [H, -H], [-H, -H], [-H, H]];
  const through = (x: number) => Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
  const smooth = (x: number) => through(x) ** 2 * (3 - 2 * through(x));
  // The centre line through the bend, integrated once.
  const STEPS = 200, line: Vec2[] = [[x0, 0]];
  for (let k = 1; k <= STEPS; k++) {
    const angle = BEND * smooth(x0 + ((x1 - x0) * (k - 0.5)) / STEPS), step = (x1 - x0) / STEPS, [px, py] = line[k - 1]!;
    line.push([px + Math.cos(angle) * step, py + Math.sin(angle) * step]);
  }
  const centre = (x: number): Vec2 => {
    if (x <= x0) return [x, 0];
    const [ex, ey] = line[STEPS]!;
    if (x >= x1) return [ex + (x - x1) * Math.cos(BEND), ey + (x - x1) * Math.sin(BEND)];
    const f = through(x) * STEPS, k = Math.floor(f), t = f - k, a = line[k]!, b = line[Math.min(STEPS, k + 1)]!;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  /** Chord `i`'s axis at `x`: buckled where the bend crushed it, peeled toward its torn end, twisted and bent. */
  const node = (i: number, x: number): Vec3 => {
    const [cy, cz] = corners[i]!;
    let y = cy, z = cz;
    const crush = Math.sin(Math.PI * through(x)), peel = (Math.max(0, x - (ends[i]! - 1.1)) / 1.1) ** 2;
    if (cy > 0) { z += Math.sign(cz) * 0.16 * crush; y -= 0.06 * crush; }
    y += Math.sign(cy) * 0.3 * peel;
    z += Math.sign(cz) * (i % 2 ? 0.22 : -0.1) * peel;
    const twist = TWIST * smooth(x), ty = y * Math.cos(twist) - z * Math.sin(twist), tz = y * Math.sin(twist) + z * Math.cos(twist);
    const angle = BEND * smooth(x), [px, py] = centre(x);
    return [px - ty * Math.sin(angle), py + ty * Math.cos(angle), tz];
  };
  const faces = [0, 1, 2, 3].map(i => [i, (i + 1) % 4] as const);
  const plate = (holes: boolean) => {
    const slab = M.cube([0.1, 1.36, 1.36], true).translate(-L - 0.05, 0, 0);
    return toMesh(holes ? slab.subtract(M.union([M.cylinder(0.4, 0.3, 0.3, 32, true), ...[-1, 1].flatMap(y => [-1, 1].map(z => M.cylinder(0.4, 0.045, 0.045, 12, true).translate(z * 0.58, y * 0.58, 0)))])
      .rotate([0, 90, 0]).translate(-L - 0.05, 0, 0)) : slab);
  };
  if (coarse) {
    const shortest = Math.min(...ends) - 0.2;
    return [
      ["chords", ends.map((end, i) => swept(polygon(4, 0.1, Math.PI / 4), [-L, (x0 + x1) / 2, end].map(x => node(i, x)))), OLD.primer],
      ["bracing", faces.map(([i, j]) => swept(polygon(3, 0.06), [-L, -2, 2, shortest].map((x, k) => node(k % 2 ? j : i, x)))), OLD.frame],
      ["end-plate", [plate(false)], OLD.steel],
    ];
  }
  const CHORD: Vec2[] = [[0.075, 0.055], [0.055, 0.075], [-0.055, 0.075], [-0.075, 0.055], [-0.075, -0.055], [-0.055, -0.075], [0.055, -0.075], [0.075, -0.055]];
  const TIP = 0.35;
  /** Points from `from` to `to` about `step` apart, both ends included. */
  const span = (from: number, to: number, step: number) => {
    const count = Math.max(1, Math.ceil((to - from) / step - 1e-6));
    return Array.from({ length: count + 1 }, (_, k) => from + ((to - from) * k) / count);
  };
  // The chords bend only through the bend and their peeled ends: straight runs between take one segment.
  const chordPath = (end: number) => [...span(-L, x0, L), ...span(x0, x1, 0.2).slice(1), ...span(x1, end - 1.1, L).slice(1), ...span(end - 1.1, end - TIP, 0.2).slice(1)];
  const chords = ends.map((end, i) => swept(CHORD, chordPath(end).map(x => node(i, x))));
  const tips = ends.map((end, i) => swept(CHORD, span(end - TIP, end, TIP / 2).map(x => node(i, x))));
  const stations = Array.from({ length: 8 }, (_, k) => -L + 1.5 * k);
  const bracing: MeshData[] = [];
  for (const [k, x] of stations.entries())
    for (const [i, j] of faces) {
      const reach = Math.min(ends[i]!, ends[j]!) - 0.1;
      if (x <= reach) bracing.push(strut(node(i, x), node(j, x), 0.045));
      const next = stations[k + 1] ?? L;
      if (next > reach || random() < 0.1) continue;
      const [a, b] = k % 2 ? [i, j] : [j, i], from = node(a, x), to = node(b, next);
      // Now and then a diagonal snapped at its middle, its stub left on the chord.
      const kept = random() < 0.1 ? 0.55 : 1;
      bracing.push(strut(from, from.map((c, n) => c + (to[n]! - c) * kept) as Vec3, 0.035));
    }
  const bolts = M.union([-1, 1].flatMap(y => [-1, 1].map(z => M.cylinder(0.05, 0.075, 0.075, 6, true).rotate([0, 90, 0]).translate(-L + 0.025, y * 0.58, z * 0.58))));
  return [
    ["chords", chords, OLD.primer],
    ["snapped-chord-tips", tips, OLD.scorch],
    ["battens-and-diagonals", bracing, OLD.frame],
    ["end-plate", [plate(true), toMesh(bolts)], OLD.steel],
  ];
}

/**
 * A torn plate off an old hull 14 m across: a curved panel 6 m square, cream enamel with the old livery's ochre band,
 * its T-section frames and stringers still riveted inside. Its upper corner is ripped away on a ragged diagonal and
 * a lower corner bitten off; the frames and stringers stand a little past the tear, and the tear's edge is scorched.
 */
function hullPanel(coarse: boolean): Piece[] {
  const { Manifold: M } = manifold();
  const random = rng("space-rocks:debris-hull");
  const R = 7, Z = 3.2, ARC = 25, T = 0.1, segments = coarse ? 28 : 96;
  // A wedge round the arc's middle, `arc` degrees either side: the plate's own, and a little narrower for what is
  // fixed to it so no face of theirs lies in the plate's edges.
  const wedge = (arc: number) => {
    const reach = R + 1, side = reach * Math.tan(arc * DEGREES);
    return M.hull([[0, 0, -Z - 1], [0, 0, Z + 1], ...[-1, 1].flatMap(s => [-1, 1].map((e): Vec3 => [reach, s * side, e * (Z + 1)]))]);
  };
  const shell = (inner: number, outer: number, z0: number, z1: number, arc = ARC) =>
    M.cylinder(z1 - z0, outer, outer, segments).subtract(M.cylinder(z1 - z0 + 0.2, inner, inner, segments).translate(0, 0, -0.1)).translate(0, 0, z0).intersect(wedge(arc));
  const INSET = ARC - 0.4;
  // The tears, each a line across the plate in (u, z), u metres round the arc, and the side it removes; ragged by
  // cutters stepped along it, each tilted its own way.
  const tears = [
    { from: [0.4, Z + 0.4], to: [3.5, -0.7], away: 1, count: coarse ? 2 : 6 },
    { from: [-3.5, -1.5], to: [-1.4, -Z - 0.4], away: -1, count: coarse ? 1 : 4 },
  ] as const;
  const cuts = tears.flatMap(({ from, to, away, count }) => {
    const d: Vec2 = [to[0] - from[0], to[1] - from[1]], length = Math.hypot(d[0], d[1]);
    const n: Vec2 = [away * Math.abs(d[1]) / length, away * Math.abs(d[0]) / length];
    return Array.from({ length: count }, (_, k) => {
      const t = (k + 0.5) / count, jog = coarse ? 0 : (random() - 0.5) * 0.3, tilt = coarse ? 0 : (random() - 0.5) * 44;
      return { u: from[0] + d[0] * t + n[0] * jog, z: from[1] + d[1] * t + n[1] * jog, n, width: (length / count) * (coarse ? 1.3 : 1.5), tilt };
    });
  });
  /** Every cutter of the tears, grown by `grow` and pushed `push` further off the plate. */
  const cutters = (grow: number, push: number) => M.union(cuts.map(({ u, z, n, width, tilt }) => {
    const depth = 4, angle = Math.atan2(-n[0], n[1]) / DEGREES + tilt;
    return M.cube([3, width + grow, depth + grow], true).translate(0, 0, depth / 2).rotate([angle, 0, 0])
      .translate(R, 0, z + n[1] * push).rotate([0, 0, ((u + n[0] * push) / R) / DEGREES]);
  }));
  const torn = cutters(0, 0);
  const skin = shell(R - T, R, -Z, Z).subtract(torn);
  // The band and frames stop short of the tear (the band where the scorch begins), so no face of theirs lies in the plate's.
  const band = shell(R - 0.01, R + 0.012, 0.75, 1.45, INSET).subtract(cutters(coarse ? 0.1 : 0.34, 0));
  const frames = M.union((coarse ? [-1.4, 1.4] : [-2.1, 0, 2.1]).map(z => coarse
    ? shell(R - T - 0.3, R - T + 0.01, z - 0.06, z + 0.06, INSET)
    : M.union([shell(R - T - 0.3, R - T + 0.01, z - 0.05, z + 0.05, INSET), shell(R - T - 0.36, R - T - 0.3, z - 0.12, z + 0.12, INSET)])))
    .subtract(cutters(0, coarse ? 0.2 : 0.35));
  if (coarse) return [["skin", [toMesh(skin)], OLD.enamel], ["livery-band", [toMesh(band)], OLD.livery], ["frames", [toMesh(frames)], OLD.frame]];
  // A puncture through the plate below the band, its petals gone, scorched round: three overlapping ragged blobs.
  const blobs = Array.from({ length: 3 }, (_, k) => {
    const [bt, bz] = [(random() - 0.5) * 0.5, (random() - 0.5) * 0.4 + (k - 1) * 0.12];
    return Array.from({ length: 7 }, (): Vec3 => [(random() - 0.5) * 2, bt + (random() - 0.5) * 0.7, bz + (random() - 0.5) * 0.55]);
  });
  const puncture = (scale: number) => M.union(blobs.map(points => M.hull(points.map(([r, t, z]): Vec3 => [r, t * scale, z * scale]))))
    .translate(R, 0, -1.05).rotate([0, 0, -10]);
  const holed = skin.subtract(puncture(1));
  const scorched = M.union([cutters(0.32, 0), puncture(1.45)]);
  const stringers = M.union([-18, -9, 0, 9, 18].map(phi => M.cube([0.16, 0.07, 2 * Z - 0.1], true).translate(R - T - 0.08 + 0.005, 0, 0).rotate([0, 0, phi])))
    .subtract(cutters(0, 0.2));
  return [
    ["skin", [toMesh(holed.subtract(scorched))], OLD.enamel],
    ["scorched-tear", [toMesh(holed.intersect(scorched))], OLD.scorch],
    ["livery-band", [toMesh(band)], OLD.livery],
    ["frames-and-stringers", [toMesh(frames), toMesh(stringers)], OLD.frame],
  ];
}

function pressureTank(coarse: boolean): Piece[] {
  const { Manifold: M } = manifold();
  const C = 1.15, R = 0.9, DOME = 0.8, TOP = C + DOME;
  const head = (rows: number, sign: number): Vec2[] =>
    Array.from({ length: rows + 1 }, (_, k): Vec2 => [R * Math.sin((k / rows) * Math.PI / 2), sign * (C + DOME * Math.cos((k / rows) * Math.PI / 2))]);
  const rows = coarse ? 2 : 6;
  const barrel = coarse ? [] : Array.from({ length: 13 }, (_, k): Vec2 => [R, -C + ((k + 1) * 2 * C) / 14]);
  const profile: Vec2[] = [...head(rows, -1), ...barrel, ...head(rows, 1).reverse()];
  const body = lathe(profile, [0, 0, 0], coarse ? 10 : 36);
  const rail = M.cube([0.24, 0.14, 2.3], true).translate(0, -R - 0.27, -0.15);
  if (coarse) return [
    ["bottle", [toMesh(body)], OLD.tank],
    ["fitting", [toMesh(M.cylinder(0.42, 0.24, 0.24, 6).translate(0, 0, TOP - 0.08)), toMesh(M.cube([0.3, 0.28, 0.3], true).translate(0, 0, TOP + 0.35))], OLD.steel],
    ["mounting-rail", [toMesh(rail)], OLD.primer],
  ];
  const dents = [
    { at: [R * Math.cos(40 * DEGREES), R * Math.sin(40 * DEGREES), 0.55], r: 0.42, depth: 0.2 },
    { at: [R * 0.55 * Math.cos(215 * DEGREES), R * 0.55 * Math.sin(215 * DEGREES), -C - 0.62], r: 0.3, depth: 0.1 },
    { at: [R * Math.cos(150 * DEGREES), R * Math.sin(150 * DEGREES), -0.7], r: 0.28, depth: 0.09 },
  ];
  const dent = (solid: Manifold) => solid.warp(v => {
    const axis = Math.min(C, Math.max(-C, v[2])), out = Math.hypot(v[0], v[1], v[2] - axis) || 1;
    let sink = 0;
    for (const { at, r, depth } of dents) sink += depth * Math.exp(-((v[0] - at[0]!) ** 2 + (v[1] - at[1]!) ** 2 + (v[2] - at[2]!) ** 2) / (r * r));
    v[0] -= (v[0] / out) * sink; v[1] -= (v[1] / out) * sink; v[2] -= ((v[2] - axis) / out) * sink;
  });
  const seam = lathe([[R - 0.02, -0.03], [R + 0.018, -0.03], [R + 0.018, 0.03], [R - 0.02, 0.03]], [0, 0, 0.05], 36);
  // The saddles wrap the underside only, each on two feet down to the rail.
  const straps = M.union([-0.75, 0.6].map(z => M.union([
    lathe([[R - 0.01, -0.05], [R + 0.035, -0.05], [R + 0.035, 0.05], [R - 0.01, 0.05]], [0, 0, z], 36).intersect(M.cube([3, 3, 1], true).translate(0, -1.5 + 0.35, z)),
    ...[-1, 1].map(x => block([x * 0.34 - 0.05, -R - 0.2, z - 0.04], [x * 0.34 + 0.05, -R + 0.25, z + 0.04], 0.015)),
    block([-0.4, -R - 0.225, z - 0.07], [0.4, -R - 0.185, z + 0.07], 0.01),
  ])));
  const railEnd = M.cube([0.6, 0.6, 0.6], true).rotate([24, 0, 31]).translate(0.05, -R - 0.27, 1.25);
  const bolts = M.union(Array.from({ length: 6 }, (_, k) => M.cylinder(0.05, 0.03, 0.03, 8).translate(0.24 * Math.cos(k * Math.PI / 3), 0.24 * Math.sin(k * Math.PI / 3), TOP + 0.19)));
  const flange = M.union([M.cylinder(0.24, 0.2, 0.2, 24).translate(0, 0, TOP - 0.05), M.cylinder(0.06, 0.3, 0.3, 32).translate(0, 0, TOP + 0.13), bolts]);
  const valve = block([-0.15, -0.14, TOP + 0.19], [0.15, 0.14, TOP + 0.5], 0.03);
  // The stem snapped on a slant just above the bonnet; the outlet pipe's run ends where it tore from its next joint.
  const stem = M.cylinder(0.2, 0.045, 0.045, 12).translate(0, 0, TOP + 0.5).subtract(M.cube([0.4, 0.4, 0.4], true).rotate([32, 0, 0]).translate(0, 0, TOP + 0.83));
  const pipe = swept(polygon(12, 0.055), [[0.12, 0, TOP + 0.36], [0.42, 0, TOP + 0.36], [0.56, 0.04, TOP + 0.24], [0.66, 0.1, TOP - 0.12]]);
  const pipeTip = swept(polygon(12, 0.055), [[0.66, 0.1, TOP - 0.12], [0.69, 0.115, TOP - 0.22]]);
  const cap = M.cylinder(0.1, 0.17, 0.17, 24).translate(0, 0, -TOP - 0.06);
  return [
    ["bottle", [toMesh(dent(body)), toMesh(dent(seam))], OLD.tank],
    ["saddle-straps", [toMesh(straps)], OLD.frame],
    ["mounting-rail", [toMesh(rail.subtract(railEnd))], OLD.primer],
    ["flange-and-cap", [toMesh(flange), toMesh(cap), toMesh(stem)], OLD.steel],
    ["valve-and-pipe", [toMesh(valve), pipe], OLD.bronze],
    ["torn-pipe-end", [pipeTip], OLD.scorch],
  ];
}

/**
 * A snapped strut, a tube 4.5 m long of a frame long gone: kinked near its broken end, which is torn ragged and
 * scorched and open; at its other end its clevis joint, the fork's pin still through the eye of the next member, of
 * which a short stub is left, snapped ragged too.
 */
function brokenStrut(coarse: boolean): Piece[] {
  const { Manifold: M } = manifold();
  const random = rng("space-rocks:debris-strut");
  const PIN = -2.2, STUB = -125, segments = coarse ? 6 : 20;
  // A tube along +x from the origin, `length` long, hollow unless coarse.
  const tube = (length: number, r: number) => {
    const outer = M.cylinder(length, r, r, segments).rotate([0, 90, 0]);
    return coarse ? outer : outer.subtract(M.cylinder(length + 0.2, r * 0.76, r * 0.76, segments).rotate([0, 90, 0]).translate(-0.1, 0, 0));
  };
  // Ragged cutters past a tube's end at `length` along +x: each tilted its own way.
  const ragged = (length: number) => M.union(Array.from({ length: 3 }, () =>
    M.cube([0.8, 0.8, 0.8], true).translate(0.4, 0, 0).rotate([0, (random() - 0.5) * 70, (random() - 0.5) * 60]).translate(length - 0.1 + random() * 0.18, 0, 0)));
  const TAIL = (t: Manifold) => t.rotate([0, -8, 14]).translate(1.7, 0, 0);
  const STUBBED = (t: Manifold) => t.rotate([0, STUB, 0]).translate(PIN, 0, 0);
  const main = tube(3.25, 0.17).translate(-1.5, 0, 0);
  const collar = M.cylinder(0.32, 0.21, 0.21, segments).rotate([0, 90, 0]).translate(-1.76, 0, 0);
  const lugs = M.union([-1, 1].map(s => M.hull([
    M.cube([0.12, 0.07, 0.3], true).translate(-1.74, s * 0.135, 0),
    M.cylinder(0.07, 0.17, 0.17, segments, true).rotate([90, 0, 0]).translate(PIN, s * 0.135, 0),
  ])));
  const eye = M.hull([
    M.cylinder(0.16, 0.17, 0.17, segments, true).rotate([90, 0, 0]).translate(PIN, 0, 0),
    STUBBED(M.cube([0.12, 0.16, 0.26], true).translate(0.45, 0, 0)),
  ]);
  const pin = M.union([M.cylinder(0.52, 0.06, 0.06, 12, true), ...[-1, 1].map(s => M.cylinder(0.06, 0.1, 0.1, 6, true).translate(0, 0, s * 0.22))]).rotate([90, 0, 0]).translate(PIN, 0, 0);
  if (coarse) return [
    ["tubes", [toMesh(main), toMesh(TAIL(tube(0.85, 0.17))), toMesh(STUBBED(tube(0.7, 0.15).translate(0.45, 0, 0)))], OLD.primer],
    ["joint", [toMesh(collar), toMesh(M.union([M.cube([0.5, 0.34, 0.34], true).translate(PIN + 0.22, 0, 0), STUBBED(M.cube([0.6, 0.16, 0.26], true).translate(0.2, 0, 0))]))], OLD.steel],
  ];
  // The last few centimetres before each ragged break are scorched: the tubes split by a zone round each break.
  const tailTube = tube(1.05, 0.17).subtract(ragged(0.85)), stubTube = tube(0.9, 0.15).subtract(ragged(0.7));
  const burnt = (length: number) => M.cube([1, 1, 1], true).translate(length - 0.25 + 0.5, 0, 0);
  const zone = M.union([TAIL(burnt(0.85)), STUBBED(burnt(0.7).translate(0.45, 0, 0))]);
  const whole = M.union([main, TAIL(tailTube), M.sphere(0.17, segments).translate(1.7, 0, 0), STUBBED(stubTube.translate(0.45, 0, 0))]);
  const tubes = whole.subtract(zone), scorch = whole.intersect(zone);
  const stubCollar = STUBBED(M.cylinder(0.24, 0.19, 0.19, segments).rotate([0, 90, 0]).translate(0.35, 0, 0));
  // Two clamp bands along the tube, one still carrying the tab a cross-brace was bolted to.
  const clamps = M.union([
    ...[-0.5, 0.75].map(x => M.cylinder(0.12, 0.2, 0.2, segments, true).rotate([0, 90, 0]).translate(x, 0, 0)),
    M.hull([M.cube([0.12, 0.05, 0.1], true).translate(0.75, 0, 0.17), M.cylinder(0.05, 0.08, 0.08, 12, true).rotate([90, 0, 0]).translate(0.75, 0, 0.32)])
      .subtract(M.cylinder(0.2, 0.03, 0.03, 12, true).rotate([90, 0, 0]).translate(0.75, 0, 0.32)),
  ]);
  return [
    ["tubes", [toMesh(tubes)], OLD.primer],
    ["snapped-ends", [toMesh(scorch)], OLD.scorch],
    ["clevis-and-eye", [toMesh(M.union([collar, lugs, eye, stubCollar, clamps]))], OLD.steel],
    ["pin", [toMesh(pin)], OLD.bronze],
  ];
}

export function generateDebris(): AssetDocument[] {
  return ([["debris-girder", girder], ["debris-hull", hullPanel], ["debris-tank", pressureTank], ["debris-strut", brokenStrut]] as const)
    .flatMap(([root, build]) => debrisRoots(root, build(false), build(true)));
}
