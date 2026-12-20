// A home's fixed decor in flat paint (build/ship/interior.ts HomeDressing places it; each hull's own, after its
// paint-overs): the decor catalogue's presets set down as fixed pieces where they fit (ferns,
// pothos, the paper lantern, the kilim runner), and the home's own painted pieces: framed paintings, felt pennants and
// braided rag rugs. Each is built in its own frame (a painting's or pennant's back on the wall at z 0 facing +z, a rug
// on the deck at its middle), coloured from the palette ramps and their mixes as the decor presets
// are, and written as small as its drawing allows (build/core/optimize.ts).
import { manifold, toMesh } from "../core/manifold";
import { concat, transform, type MeshData, type Part } from "../core/mesh";
import { optimize } from "../core/optimize";
import { rng } from "../core/random";
import { frame } from "../core/shapes";
import type { Mat4, Vec3 } from "../core/types";
import { DECOR_MODELS } from "../decor/decor";
import { fern } from "../decor/fern";
import { paperLantern } from "../decor/lantern";
import { pothos } from "../decor/plants";
import { stadium } from "../decor/rug";
import { hash2, leafFan, leafMesh, leaves, mixHex, mosaic, noise2, normalize, roundSection, tube, type PathPoint } from "../decor/surface";
import { meshPart, tone } from "../core/paint";
import { FLAT_RANGE } from "../../src/shared/recipes";
import { FOLIAGE } from "../station/foliage";

// ---- the decor presets -------------------------------------------------------------------------------------------

/**
 * The light builds of the presets a home sets down many of (fewer, coarser fronds, vines, leaves and hoops): fixed decor
 * repeats them across the cabin, so their full builds would weigh down the home's pack; the player's own stay full.
 */
const LIGHT: Readonly<Record<string, () => Part[]>> = {
  "decor:fern": () => fern(true),
  "decor:pothos": () => pothos(true),
  "decor:paper-lantern": () => paperLantern(true),
};

/** Each preset's parts (its light build where it has one, else as its own pack writes them), built once. */
const presets = new Map<string, Part[]>();

/** The decor preset `model` (build/decor decor.ts, `decor:<name>`) set down by `place` as a fixed piece of the home. */
export function decorPiece(model: string, place: Mat4): Part[] {
  let parts = presets.get(model);
  if (!parts) {
    const build = LIGHT[model] ?? DECOR_MODELS[model];
    if (!build) throw new Error(`decorPiece: no decor preset ${model}; presets: ${Object.keys(DECOR_MODELS).join(", ")}`);
    presets.set(model, parts = optimize(build()));
  }
  return parts.map(part => ({ ...part, name: `decor-${part.name}`, mesh: transform(part.mesh, place) }));
}

// ---- conservatory climbers ----------------------------------------------------------------------------------------

/**
 * Pothos trained up three slender bamboo canes, rooted directly in a planter's soil. The canes splay along x,
 * leaves face the room (+z), and the whole planting stays shallow enough for a trough. Not a wall lattice: gaps
 * between the leafy stems leave the conservatory's pilasters and dome readable.
 */
export function planterClimber(height: number, width: number): Part[] {
  const { Manifold } = manifold(), random = rng(`home:climber:${height}:${width}`);
  const foliage = leaves(), stems: MeshData[] = [], canes = [];
  for (let v = 0; v < 3; v++) {
    const offset = (v - 1) * width * 0.24, top = height * (v === 1 ? 1 : 0.86 + v * 0.025);
    canes.push(Manifold.cylinder(top + 0.08, 0.012, 0.009, 8).rotate([-90, 0, 0]).translate([offset, -0.06, -0.04]));
    const path: PathPoint[] = [];
    const steps = Math.ceil(top / 0.075);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, phase = t * 22 + v * 2, radius = 0.025 + 0.015 * Math.sin(t * Math.PI);
      const at: Vec3 = [offset + Math.sin(phase) * radius, t * top, -0.04 + Math.cos(phase) * radius];
      path.push({ at, tangent: normalize([Math.cos(phase) * radius * 22, top, -Math.sin(phase) * radius * 22]), side: [1, 0, 0] });
      if (k < 2 || k % 2) continue;
      const size = (0.12 + random() * 0.055) * (1 - 0.25 * t);
      for (const sign of [-1, 1]) {
        const cx = at[0] + sign * size * 0.5, cy = at[1] - size * 0.2, cz = at[2] + 0.04 + random() * 0.045;
        const outline: Vec3[] = [
          [cx, cy + size * 0.34, cz], [cx - size * 0.22, cy + size * 0.5, cz],
          [cx - size * 0.52, cy + size * 0.32, cz], [cx - size * 0.5, cy - size * 0.1, cz],
          [cx, cy - size * 0.72, cz + 0.015], [cx + size * 0.5, cy - size * 0.1, cz],
          [cx + size * 0.52, cy + size * 0.32, cz], [cx + size * 0.22, cy + size * 0.5, cz],
        ];
        const tip: Vec3 = [cx, cy + size * 0.34, cz];
        const tangent = normalize([tip[0] - at[0], tip[1] - at[1], tip[2] - at[2]]);
        stems.push(tube([{ at, tangent, side: [0, 1, 0] }, { at: tip, tangent, side: [0, 1, 0] }], roundSection(0.003, 4), () => 1, false, 1));
        leafFan(foliage, [cx, cy, cz], outline, normalize([sign * 0.25, 0.35, 1]), 0.025, random(), 0, height);
      }
    }
    stems.push(tube(path, roundSection(0.006, 5), () => 1, false, 1));
  }
  return [
    meshPart("climber-canes", toMesh(Manifold.union(canes)), { family: "trim", recipe: "wood", tint: "colour", color: mixHex(tone("wood", 0.62), tone("ochre", 0.7), 0.3) }),
    meshPart("climber-stems", concat(stems, "climber-stems"), { family: "trim", recipe: "leaf", tint: "colour", color: tone("olive", 0.4) }),
    meshPart("climber-leaves", leafMesh(foliage), FOLIAGE),
  ];
}

// ---- paintings ----------------------------------------------------------------------------------------------------

/** The paintings a home hangs: each a scene in a dozen flat colours, a painter's posterised shapes. */
export type Painting = "CANYON" | "MESA" | "SPIRES" | "RACER" | "RACER_BANK";

/** A posterised run: the colour of the first step `t` falls under, the last past them all. */
function steps(t: number, edges: readonly number[], colors: readonly string[]): string {
  for (let k = 0; k < edges.length; k++) if (t < edges[k]!) return colors[k]!;
  return colors[edges.length]!;
}

/** A spire's silhouette: its top over u, a rounded peak `h` high, `w` wide either side of `c`; 0 off it. */
const spire = (u: number, c: number, w: number, h: number) => {
  const x = Math.abs(u - c) / w;
  return x < 1 ? h * (1 - x ** 2) ** 0.35 : 0;
};

/** Distance from (u, v) to the segment a–b, and how far along it (0 … 1). */
function toSegment(u: number, v: number, [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): [number, number] {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy)));
  return [Math.hypot(u - ax - dx * t, v - ay - dy * t), t];
}

/** The canyon's spires (centre, half width, height), left wall and right. */
const CANYON_LEFT: readonly (readonly [number, number, number])[] = [[0.07, 0.07, 0.9], [0.18, 0.06, 0.76], [0.29, 0.05, 0.6]];
const CANYON_RIGHT: readonly (readonly [number, number, number])[] = [[0.79, 0.06, 0.7], [0.91, 0.07, 0.86]];

/** The Wayfarer's: a red-rock canyon at sunset, spires either side, a river winding down through the trees to the viewer. */
function canyon(u: number, v: number, aspect: number): string {
  const gold = tone("ochre", 0.9), peach = mixHex(tone("ochre", 0.78), tone("terracotta", 0.78), 0.55);
  const rose = mixHex(tone("terracotta", 0.72), tone("slate", 0.7), 0.3), dusk = mixHex(tone("slate", 0.5), tone("cyan", 0.45), 0.3);
  const cloud = mixHex(tone("terracotta", 0.8), tone("armour", 0.95), 0.5), haze = mixHex(tone("slate", 0.6), tone("terracotta", 0.66), 0.45);
  const lit = mixHex(tone("terracotta", 0.66), tone("ochre", 0.7), 0.35), rock = tone("terracotta", 0.45), shade = mixHex(tone("terracotta", 0.25), tone("slate", 0.3), 0.4);
  const tree = tone("olive", 0.35), meadow = mixHex(tone("sage", 0.5), tone("olive", 0.6), 0.5), water = mixHex(tone("cyan", 0.55), tone("armour", 0.9), 0.3);
  const near = tone("olive", 0.2);
  const wobble = (noise2(u * 11 * aspect, v * 7, 21) - 0.5) * 0.05;
  // The walls: spires on a cliff rising to each side, each spire lit on its face toward the light in the gap, banded
  // by its strata.
  const strata = noise2(u * 3, v * 26, 24), rockAt = (lightward: boolean) => (lightward ? (strata > 0.6 ? lit : rock) : strata > 0.7 ? rock : shade);
  for (const [walls, side, cliff] of [[CANYON_LEFT, 1, 0.42 - u * 0.6], [CANYON_RIGHT, -1, 0.42 - (1 - u) * 0.6]] as const) {
    let tallest: readonly [number, number, number] | null = null, top = 0;
    for (const s of walls) {
      const h = spire(u, s[0], s[1], s[2]);
      if (h > top) { top = h; tallest = s; }
    }
    if (tallest && v < top + wobble * 0.4) return rockAt((u - tallest[0]) * side > -0.2 * tallest[1]);
    if (v < cliff + wobble * 0.4) return rockAt(strata > 0.45);
  }
  // The far range across the horizon.
  const ridge = 0.47 + 0.07 * noise2(u * 6, 0, 22) + 0.03 * noise2(u * 17, 0, 23);
  if (v > ridge) {
    if (v > 0.68 && noise2(u * 3.5, v * 16, 25) > 0.66) return cloud;
    return steps((v - ridge) / (1 - ridge) + wobble, [0.14, 0.38, 0.66], [gold, peach, rose, dusk]);
  }
  if (v > 0.36) return v > ridge - 0.05 ? haze : mixHex(haze, rock, 0.35);
  // The valley: a river winding down from the gap, trees along it, the near bank in shade.
  const bend = 0.52 + 0.11 * Math.sin(v * 13 + 1) * (1 - v * 1.6), width = 0.015 + 0.09 * (0.36 - v) / 0.36;
  if (Math.abs(u - bend) < width) return hash2(Math.floor(u * 160), Math.floor(v * 90), 26) > 0.93 ? tone("armour", 0.97) : water;
  if (v < 0.07) return near;
  return noise2(u * 16 * aspect, v * 22, 27) > 0.52 - (0.36 - v) * 0.4 ? tree : meadow;
}

/** The Pioneer's: a desert mesa at dusk over a still lake that mirrors it, a crescent moon in a teal sky. */
function mesa(u: number, v: number, aspect: number): string {
  const top = mixHex(tone("slate", 0.42), tone("cyan", 0.35), 0.45), mid = mixHex(tone("slate", 0.62), tone("terracotta", 0.66), 0.25);
  const glow = mixHex(tone("terracotta", 0.78), tone("ochre", 0.85), 0.5), gold = tone("ochre", 0.92);
  const lit = mixHex(tone("terracotta", 0.6), tone("ochre", 0.62), 0.3), rock = tone("terracotta", 0.4), shade = mixHex(tone("terracotta", 0.22), tone("slate", 0.32), 0.5);
  const far = mixHex(tone("slate", 0.55), tone("terracotta", 0.55), 0.35), shore = mixHex(tone("olive", 0.25), tone("slate", 0.2), 0.5);
  const moon = tone("armour", 0.97), star = tone("armour", 0.9);
  const horizon = 0.42, wobble = (noise2(u * 10 * aspect, v * 6, 31) - 0.5) * 0.05;
  /** The scene above the horizon at height y (the lake mirrors it). */
  const scene = (y: number, mirrored: boolean): string => {
    const butte = u > 0.06 && u < 0.44 ? Math.min(0.74, 0.74 - Math.max(0, 0.1 - (u - 0.06)) * 2.2 - Math.max(0, u - 0.36) * 3.6) : 0;
    const needle = spire(u, 0.24, 0.035, 0.88), height = Math.max(butte, needle) + wobble * 0.3;
    if (y < height) return u > 0.2 + (y - horizon) * 0.25 + (noise2(u * 4, y * 20, 32) - 0.5) * 0.05 ? (noise2(u * 2, y * 24, 33) > 0.6 ? lit : rock) : shade;
    const distant = horizon + 0.07 + 0.05 * noise2(u * 5, 0, 34);
    if (u > 0.55 && y < distant) return far;
    if (!mirrored) {
      const m = Math.hypot((u - 0.8) * aspect, y - 0.82), bite = Math.hypot((u - 0.815) * aspect, y - 0.835);
      if (m < 0.05 && bite > 0.045) return moon;
      if (y > 0.7 && hash2(Math.floor(u * 140 * aspect), Math.floor(y * 140), 35) > 0.993) return star;
    }
    return steps((y - horizon) / (1 - horizon) + wobble, [0.12, 0.3, 0.6], [gold, glow, mid, top]);
  };
  if (v >= horizon) return scene(v, false);
  if (v > horizon - 0.02) return shore;
  if (v < 0.06) return shore;
  // The lake: the scene mirrored, darkened, broken by ripples.
  const ripple = noise2(u * 3, v * 60, 36) > 0.7;
  const mirrored = scene(horizon + (horizon - v) * 1.1, true);
  return ripple ? mixHex(mirrored, glow, 0.35) : mixHex(mirrored, tone("slate", 0.3), 0.3);
}

/** The Pathfinder's: a city of tall spires against an orange sunset, a pale ringed planet high in the plum sky. */
function spires(u: number, v: number, aspect: number): string {
  const plum = mixHex(tone("terracotta", 0.3), tone("slate", 0.38), 0.55), rose = mixHex(tone("terracotta", 0.66), tone("slate", 0.62), 0.25);
  const orange = mixHex(tone("terracotta", 0.72), tone("ochre", 0.75), 0.5), gold = tone("ochre", 0.92);
  const tower = mixHex(tone("terracotta", 0.18), tone("slate", 0.25), 0.4), edge = mixHex(tone("terracotta", 0.55), tone("ochre", 0.6), 0.4);
  const mist = mixHex(tone("terracotta", 0.66), tone("armour", 0.85), 0.35), hill = mixHex(tone("olive", 0.22), tone("terracotta", 0.2), 0.5);
  const planet = tone("armour", 0.94), band = mixHex(tone("ochre", 0.8), tone("armour", 0.9), 0.4);
  const wobble = (noise2(u * 9 * aspect, v * 6, 41) - 0.5) * 0.05;
  // The towers: a cluster of needles, each its own height, their sunward (left) edges lit.
  const needles: readonly [number, number, number][] = [[0.42, 0.018, 0.62], [0.48, 0.025, 0.86], [0.53, 0.02, 0.7], [0.58, 0.03, 0.93], [0.64, 0.02, 0.76], [0.69, 0.026, 0.82], [0.75, 0.018, 0.6], [0.81, 0.022, 0.68], [0.3, 0.02, 0.5]];
  for (const [c, w, h] of needles) if (Math.abs(u - c) < w && v < h - Math.max(0, Math.abs(u - c) / w - 0.4) * 0.05) return u < c - w * 0.5 ? edge : tower;
  if (v < 0.24 + 0.06 * noise2(u * 5, 0, 42)) return hill;
  if (v < 0.33) return mist;
  // The planet: a pale disc banded across, its ring an ellipse round it.
  const px = (u - 0.22) * aspect, py = v - 0.74, r = Math.hypot(px, py);
  const ring = Math.abs(Math.hypot(px, py * 3.2) - 0.11);
  if (ring < 0.008 && !(r < 0.07 && py > 0)) return band;
  if (r < 0.07) return Math.sin((py + px * 0.3) * 90) > 0.6 ? band : planet;
  return steps((v - 0.33) / 0.67 + wobble, [0.12, 0.32, 0.6], [gold, orange, rose, plum]);
}

/** The Voyager's racing prints: a red-and-white racer streaking over a ringed planet, a flame behind it; `bank` tilts it. */
function racer(bank: boolean) {
  return (u: number, v: number, aspect: number): string => {
    const space = mixHex(tone("slate", 0.12), tone("cyan", 0.15), 0.3), star = tone("armour", 0.95), streak = mixHex(tone("slate", 0.45), tone("cyan", 0.5), 0.4);
    const white = tone("armour", 0.97), red = tone("terracotta", 0.42), chrome = mixHex(tone("cyan", 0.75), tone("armour", 0.9), 0.4);
    const flame = tone("ochre", 0.88), hot = mixHex(tone("terracotta", 0.66), tone("ochre", 0.7), 0.5);
    const bands = [tone("ochre", 0.72), tone("terracotta", 0.62), tone("armour", 0.88), tone("terracotta", 0.48)];
    const x = u * aspect, tail: [number, number] = bank ? [0.18 * aspect, 0.62] : [0.2 * aspect, 0.3], nose: [number, number] = bank ? [0.86 * aspect, 0.4] : [0.84 * aspect, 0.74];
    const [d, t] = toSegment(x, v, tail, nose);
    // The racer: a streamlined body tapering to its nose, a red stripe down it, a canopy forward, fins at the tail.
    const half = 0.075 * (t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25 * 0.85) * (t < 0.08 ? 0.75 + t * 3 : 1);
    if (d < half) {
      if (t > 0.6 && t < 0.74 && d < half * 0.55) return chrome;
      return d < half * 0.28 ? red : white;
    }
    if (t < 0.22 && d < half + 0.06 - t * 0.25) return red;
    // The flame streaming back from the tail.
    const [fd, ft] = toSegment(x, v, tail, [tail[0] - (nose[0] - tail[0]) * 0.35, tail[1] - (nose[1] - tail[1]) * 0.35]);
    if (fd < 0.045 * (1 - ft)) return fd < 0.02 * (1 - ft) ? flame : hot;
    // The planet low in the frame, banded, and its ring.
    const px = x - (bank ? 0.82 : 0.24) * aspect, py = v + (bank ? 0.02 : 0.05), r = Math.hypot(px, py);
    const ring = Math.abs(Math.hypot(px, py * 3.6) - 0.62);
    if (ring < 0.025 && !(r < 0.42 && py > 0.0)) return tone("armour", 0.86);
    if (r < 0.42) return bands[(((Math.floor((py + px * 0.25) * 9)) % 4) + 4) % 4]!;
    if (Math.abs(v - (0.5 + 0.35 * Math.sin(u * 3))) < 0.004 && noise2(u * 8, 0, 51) > 0.5) return streak;
    return hash2(Math.floor(x * 220), Math.floor(v * 220), 52) > 0.988 ? star : space;
  };
}

const SCENES: Readonly<Record<Painting, (u: number, v: number, aspect: number) => string>> = {
  CANYON: canyon, MESA: mesa, SPIRES: spires, RACER: racer(false), RACER_BANK: racer(true),
};

/** A frame's moulding: a gilt one, as the decor Earth painting's. */
const GILT = mixHex(tone("ochre", 0.55), tone("wood", 0.5), 0.35);
/** A painting's canvas cells (m): fine enough for its shapes to read at a few metres. */
const CELL = 0.007;

/**
 * `scene` framed `w` × `h` (outside) in a gilt frame `border` wide, a cream mat inside it when `mat` (m wide): its back
 * on the wall at z 0, facing +z, its middle at the origin.
 */
export function painting(scene: Painting, w: number, h: number, border = 0.045, mat = 0): Part[] {
  const depth = 0.035, iw = w - 2 * border - 2 * mat + 0.004, ih = h - 2 * border - 2 * mat + 0.004;
  const { Manifold } = manifold(), paint = SCENES[scene];
  const canvas = mosaic(iw, ih, Math.round(iw / CELL), Math.round(ih / CELL), depth * 0.6, (u, v) => paint(u, v, iw / ih));
  const moulding = frame({ x: -w / 2, y: -h / 2, w, h }, { x: -w / 2 + border, y: -h / 2 + border, w: w - 2 * border, h: h - 2 * border }, depth, 0.012).translate([0, 0, depth / 2]);
  return optimize([
    meshPart(`painting-${scene}-frame`, toMesh(moulding), { family: "trim", recipe: "enamel", tint: "colour", color: GILT }),
    meshPart(`painting-${scene}-backing`, toMesh(Manifold.cube([w - 0.01, h - 0.01, depth * 0.6 - 0.002], true).translate([0, 0, depth * 0.3])), mat ? { family: "trim", recipe: "matte", tint: "colour", color: tone("armour", 0.9), range: FLAT_RANGE } : { family: "trim", recipe: "wood", tint: "colour", color: tone("wood", 0.3) }),
    ...canvas.map(([color, mesh], k) => meshPart(`painting-${scene}-${k}`, mesh, { family: "trim", recipe: "matte", tint: "colour", color, range: FLAT_RANGE })),
  ]);
}

// ---- pennants -----------------------------------------------------------------------------------------------------

/** A pennant's felt: its long triangle's width at the dowel and its length. */
const PENNANT = { w: 0.24, h: 0.62, cell: 0.006 } as const;

/**
 * A racing pennant hung point down from a wooden dowel, its back on the wall at z 0 facing +z, the dowel's middle at
 * the origin: red felt with a cream header, and `style`'s motif (0 a chequered tip, 1 a gold lightning chevron, 2 cream
 * chevrons).
 */
export function pennant(style: number): Part[] {
  const { Manifold } = manifold(), { w, h, cell } = PENNANT;
  const red = tone("terracotta", 0.4), cream = tone("armour", 0.94), gold = tone("ochre", 0.8), black = tone("graphite", 0.15);
  const felt = (u: number, v: number): string | null => {
    if (Math.abs(u - 0.5) > 0.5 * v) return null;
    if (v > 0.86) return cream;
    if (Math.abs(u - 0.5) > 0.5 * v - 0.035) return cream;
    if (style === 0 && v < 0.32) return (Math.floor(u * 10) + Math.floor(v * 16)) % 2 ? black : cream;
    if (style === 1 && Math.abs(v - 0.55 - Math.abs(u - 0.5) * 1.2) < 0.05) return gold;
    if (style === 2 && [0.38, 0.6].some(c => Math.abs(v - c - Math.abs(u - 0.5) * 1.4) < 0.025)) return cream;
    return red;
  };
  const cloth = mosaic(w, h, Math.round(w / cell), Math.round(h / cell), 0.004, felt)
    .map(([color, mesh]): [string, MeshData] => [color, transform(mesh, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -h / 2 - 0.012, 0, 1])]);
  const dowel = Manifold.cylinder(w + 0.06, 0.007, 0.007, 10, true).rotate([0, 90, 0]).translate([0, 0, 0.012]);
  return optimize([
    meshPart("pennant-dowel", toMesh(dowel), { family: "trim", recipe: "wood", tint: "colour", color: tone("wood", 0.45) }),
    ...cloth.map(([color, mesh], k) => meshPart(`pennant-${style}-${k}`, mesh, { family: "trim", recipe: "cloth", tint: "colour", color })),
  ]);
}

// ---- braided rag rugs ---------------------------------------------------------------------------------------------

/** A braided rug's rings, heart to edge: each band's three rags (their colours) and how many rings it runs. */
export interface Braid { rags: readonly [string, string, string]; rings: number }

/**
 * The braids the homes lay, heart to edge: SUNSET, gold through orange to deep red (the Wayfarer's and the Voyager's paint-
 * overs); ROSE, cream and rose with a sage round (the Pioneer's); CLARET, gold and cream into claret (the Pathfinder's).
 */
export const BRAIDS: Readonly<Record<"SUNSET" | "ROSE" | "CLARET", readonly Braid[]>> = (() => {
  const gold = tone("ochre", 0.84), amber = tone("ochre", 0.62), cream = tone("armour", 0.88), orange = mixHex(tone("ochre", 0.6), tone("terracotta", 0.62), 0.55);
  const coral = tone("terracotta", 0.68), red = tone("terracotta", 0.42), deep = mixHex(tone("terracotta", 0.22), tone("slate", 0.25), 0.3);
  const rose = mixHex(tone("terracotta", 0.7), tone("armour", 0.9), 0.4), sage = mixHex(tone("sage", 0.6), tone("armour", 0.8), 0.3);
  const claret = mixHex(tone("terracotta", 0.3), tone("slate", 0.3), 0.35);
  return {
    SUNSET: [
      { rags: [gold, cream, amber], rings: 2 }, { rags: [amber, orange, gold], rings: 2 }, { rags: [orange, coral, amber], rings: 2 },
      { rags: [red, coral, orange], rings: 2 }, { rags: [red, deep, coral], rings: 2 }, { rags: [deep, red, deep], rings: 1 },
    ],
    ROSE: [
      { rags: [cream, rose, gold], rings: 2 }, { rags: [rose, cream, coral], rings: 2 }, { rags: [sage, cream, sage], rings: 1 },
      { rags: [coral, rose, red], rings: 2 }, { rags: [red, rose, coral], rings: 2 }, { rags: [red, deep, red], rings: 1 },
    ],
    CLARET: [
      { rags: [gold, cream, amber], rings: 2 }, { rags: [cream, gold, coral], rings: 2 }, { rags: [coral, red, cream], rings: 2 },
      { rags: [red, claret, coral], rings: 2 }, { rags: [claret, red, claret], rings: 2 },
    ],
  };
})();

/** A braid's bead along its ring (m), and how high its crown stands over its edges. */
const BEAD = { length: 0.05, crown: 0.007, lift: 0.004 } as const;

/**
 * A braided rag rug `across` × `along` (x, z; a round one when they are equal) on the deck at its middle: one braid
 * coiled round a middle run in stadium rings, each ring's loops slanting the other way from the last's, each loop one of
 * its band's three rags. As the decor rag rug (build/decor/rug.ts), drawn as flat crowned beads for a rug that stays down.
 */
export function braidedRug(across: number, along: number, bands: readonly Braid[]): Part[] {
  const rings = bands.reduce((n, band) => n + band.rings, 0), width = across / 2 / rings, c = Math.max(0, (along - across) / 2);
  const meshes = new Map<string, MeshData[]>();
  let ring = 0;
  for (const band of bands)
    for (let r = 0; r < band.rings; r++, ring++) {
      const d = (ring + 0.5) * width, total = 4 * c + 2 * Math.PI * d;
      const beads = Math.max(8, Math.round(total / BEAD.length)), length = total / beads, lean = (ring % 2 ? 1 : -1) * 0.3 * length;
      /** The ring's edge (`side` −1 inner, 0 crown, 1 outer) at arc length `s`, leaning with the braid. */
      const at = (s: number, side: number): [number, number, number] => {
        const p = stadium(c, d, s - side * lean), out = (side * width) / 2;
        return [p.x + p.nx * out, BEAD.lift + (side === 0 ? BEAD.crown : 0), p.z + p.nz * out];
      };
      for (let k = 0; k < beads; k++) {
        const s0 = k * length, s1 = s0 + length, color = band.rags[k % 3]!;
        const corners = [at(s0, -1), at(s0, 0), at(s0, 1), at(s1, -1), at(s1, 0), at(s1, 1)];
        const positions: number[] = [], normals: number[] = [], indices: number[] = [];
        // Two facets a bead, the inner and outer slopes of its crown, each flat-shaded and wound to face up.
        for (const [a, b] of [[0, 1], [1, 2]] as const) {
          const [p, q, s, t] = [corners[a]!, corners[b]!, corners[a + 3]!, corners[b + 3]!];
          const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = s[0] - p[0], vy = s[1] - p[1], vz = s[2] - p[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = (ny < 0 ? -1 : 1) * (Math.hypot(nx, ny, nz) || 1);
          const base = positions.length / 3;
          for (const v of [p, q, s, t]) { positions.push(...v); normals.push(nx / l, ny / l, nz / l); }
          indices.push(...(ny < 0 ? [0, 3, 1, 0, 2, 3] : [0, 1, 3, 0, 3, 2]).map(i => base + i));
        }
        const list = meshes.get(color) ?? [];
        list.push({ positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) });
        meshes.set(color, list);
      }
    }
  return [...meshes].map(([color, list], k) => meshPart(`rug-braid-${k}`, concat(list, `rug-braid-${k}`), { family: "trim", recipe: "cloth", tint: "colour", color }));
}
