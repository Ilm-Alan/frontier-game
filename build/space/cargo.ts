import type { Manifold } from "manifold-3d";
import { checkRootPlanes } from "../core/coplanar";
import { manifold, toMesh } from "../core/manifold";
import { glow } from "../core/paint";
import { concat, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { revolve } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { flat, tone } from "../core/paint";
import { block } from "../core/primitives";
import { mixHex } from "../decor/surface";
import { hullOf, paintGroups, painted, type ShipPaint } from "../ship/parts";
import { strut } from "./struts";

const PAINT = {
  rack: flat("graphite", 0.38),
  strap: flat("ochre", 0.5),
  // Weathered deal, not new pine: the wood ramp's lower half, greyed a little toward soil so it stays timber in the sun.
  wood: { family: "trim", recipe: "wood", tint: "colour", color: mixHex(tone("wood", 0.42), tone("soil", 0.6), 0.25) },
  woodLight: { family: "trim", recipe: "wood", tint: "colour", color: mixHex(tone("wood", 0.52), tone("chalk", 0.7), 0.25) },
  woodDark: { family: "trim", recipe: "wood", tint: "colour", color: mixHex(tone("wood", 0.32), tone("soil", 0.4), 0.3) },
  batten: flat("wood", 0.18),
  band: flat("graphite", 0.45),
  steel: flat("slate", 0.62),
  plate: flat("chalk", 0.95),
  pad: flat("armour", 0.8),
  shell: flat("terracotta", 0.5),
  button: flat("graphite", 0.35),
  hazard: flat("ochre", 0.72),
  hazardDark: flat("graphite", 0.28),
  label: flat("chalk", 1),
  /** The FRAGILE goblet. */
  goblet: flat("terracotta", 0.42),
  /** Cold-chain enamel: a white leaning cool. */
  can: { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("armour", 0.95), tone("cyan", 1), 0.1) },
  rib: flat("slate", 0.5),
  cap: { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("cyan", 0.7), tone("chalk", 1), 0.68) },
  frost: { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("cyan", 1), tone("armour", 1), 0.85) },
  readout: glow("cargoReadout"),
} as const satisfies Readonly<Record<string, Paint>>;

/**
 * The ship's own painted chrome, brass and glass, one part per swatch, each piece painted (build/ship/parts.ts `painted`)
 * down its own height: every fitting shows its painted sky on top and its ground below, wherever it stands.
 */
function swatchParts(name: string, pieces: readonly (readonly [Manifold | MeshData, ShipPaint])[]): Part[] {
  return paintGroups(name, pieces.map(([piece, paint]) => {
    const mesh = "positions" in piece ? piece : toMesh(piece);
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) [lo, hi] = [Math.min(lo, mesh.positions[i]!), Math.max(hi, mesh.positions[i]!)];
    return [painted(mesh, paint, [lo, Math.max(hi, lo + 0.01)]), paint] as const;
  }));
}
type Key = keyof typeof PAINT;
const CHROME: ShipPaint = { swatch: "chrome" };
const BRASS: ShipPaint = { swatch: "brass" };

/** A load's pieces gathered by paint, and its chrome and brass, made into one part per paint. */
class Load {
  private readonly solids = new Map<Key, (Manifold | MeshData)[]>();
  readonly metal: [Manifold | MeshData, ShipPaint][] = [];
  add(key: Key, ...pieces: (Manifold | MeshData)[]): void {
    const list = this.solids.get(key);
    if (list) list.push(...pieces);
    else this.solids.set(key, pieces);
  }
  parts(root: string): Part[] {
    const parts: Part[] = [...this.solids].map(([key, pieces]) => {
      const solids = pieces.filter((piece): piece is Manifold => !("positions" in piece));
      const meshes = pieces.filter((piece): piece is MeshData => "positions" in piece);
      if (solids.length) meshes.push(toMesh(manifold().Manifold.union(solids)));
      const name = `${root}-${key}`, paint = PAINT[key];
      return { name, mesh: concat(meshes, name), paint, occludes: paint.family !== "emissive" };
    });
    return [...parts, ...swatchParts(`${root}-metal`, this.metal)];
  }
}

/** A box between two corners with every edge rounded to `r` (the hull of its corners' spheres). */
function rounded(min: Vec3, max: Vec3, r: number): Manifold {
  const { Manifold } = manifold();
  const spheres: Manifold[] = [];
  for (const x of [min[0] + r, max[0] - r]) for (const y of [min[1] + r, max[1] - r]) for (const z of [min[2] + r, max[2] - r])
    spheres.push(Manifold.sphere(r, 16).translate([x, y, z]));
  return Manifold.hull(spheres);
}
/** Everything with z between z0 and z1. */
const span = (z0: number, z1: number) => manifold().Manifold.cube([10, 10, z1 - z0]).translate([-5, -5, z0]);

/**
 * The strongback every load hangs from: two graphite rails along the keel, two cross members, chrome clamp pads standing
 * proud of the rails (flush, their faces would share the rails' planes).
 */
function rack(load: Load): void {
  for (const x of [-1.15, 1.15]) {
    load.add("rack", block([x - 0.09, -0.1, -1.95], [x + 0.09, 0, 1.95], 0.02));
    for (const z of [-1.8, 1.8]) load.metal.push([block([x - 0.15, -0.045, z - 0.14], [x + 0.15, 0.012, z + 0.14], 0.015), CHROME]);
  }
  for (const z of [-1.55, 1.55]) load.add("rack", block([-1.24, -0.1, z - 0.06], [1.24, -0.03, z + 0.06], 0.015));
}

/**
 * Webbing round a load across the keel at `z`: flat strips along `path` (x, y), the load's outline from one rail to
 * the other, with a brass buckle on its +x side at `buckle` (y).
 */
function webbing(load: Load, path: readonly Vec2[], z: number, buckle: number): void {
  const t = 0.018, w = 0.075;
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1]!, path[k]!], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], [nx, ny] = [-dy, dx];
    const points: Vec3[] = [];
    for (const [px, py, s] of [[a[0], a[1], -1], [b[0], b[1], 1]] as const)
      for (const across of [-t, t]) for (const along of [-w, w]) points.push([px + s * dx * t + nx * across, py + s * dy * t + ny * across, z + along]);
    load.add("strap", hullOf(points));
  }
  const x = Math.max(...path.map(([px]) => px));
  load.metal.push([block([x, buckle - 0.08, z - 0.1], [x + 0.05, buckle + 0.08, z + 0.1], 0.01), BRASS]);
}

// ---- crates --------------------------------------------------------------------------------------------------------

/** A battened wooden crate (`wood` its boards) or, with `steel`, a ribbed steel box with chrome corners. */
function crate(load: Load, min: Vec3, max: Vec3, wood: Key | "steel"): void {
  const [x0, y0, z0] = min, [x1, y1, z1] = max, [yc, zc] = [(y0 + y1) / 2, (z0 + z1) / 2];
  const plate = (x: number) => block([x - 0.012, yc - 0.12, zc + 0.05], [x + 0.012, yc + 0.12, zc + 0.43], 0.004);
  if (wood === "steel") {
    load.add("steel", block(min, max, 0.03));
    for (const z of [zc - 0.37, zc - 0.12, zc + 0.12, zc + 0.37]) load.add("steel", block([x0 - 0.025, y0 - 0.025, z - 0.03], [x1 + 0.025, y1 + 0.025, z + 0.03], 0.01));
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1])
      load.metal.push([block([x - 0.07, y - 0.07, z - 0.07], [x + 0.07, y + 0.07, z + 0.07], 0.02), CHROME]);
    load.add("plate", plate(x0), plate(x1));
    return;
  }
  load.add(wood, block(min, max, 0.02));
  // Battens along all twelve edges, a Z brace across each side and the bottom.
  const e = 0.055, battens: (Manifold | MeshData)[] = [];
  for (const y of [y0, y1]) for (const z of [z0, z1]) battens.push(block([x0, y - e, z - e], [x1, y + e, z + e], 0.015));
  for (const x of [x0, x1]) for (const z of [z0, z1]) battens.push(block([x - e, y0, z - e], [x + e, y1, z + e], 0.015));
  for (const x of [x0, x1]) for (const y of [y0, y1]) battens.push(block([x - e, y - e, z0], [x + e, y + e, z1], 0.015));
  for (const x of [x0, x1]) battens.push(strut([x, y1 - 0.09, z0 + 0.09], [x, y0 + 0.09, z1 - 0.09], 0.04));
  battens.push(strut([x0 + 0.09, y0, z0 + 0.09], [x1 - 0.09, y0, z1 - 0.09], 0.04));
  load.add("batten", ...battens);
  // Two steel bands round it, and a chalk shipping plate on each side.
  for (const z of [zc - (z1 - z0) / 4, zc + (z1 - z0) / 4]) load.add("band", block([x0 - 0.015, y0 - 0.015, z - 0.035], [x1 + 0.015, y1 + 0.015, z + 0.035], 0.005));
  load.add("plate", plate(x0 - 0.015), plate(x1 + 0.015));
}

function crates(): Part[] {
  const load = new Load();
  rack(load);
  // The upper tier: two across, three along; the lower tier, a step in: two by two.
  const upper: (Key | "steel")[] = ["wood", "woodLight", "woodDark", "wood", "steel", "woodLight"];
  [-1.28, 0, 1.28].forEach((z, j) => [-0.77, 0.77].forEach((x, i) =>
    crate(load, [x - 0.74, -0.66, z - 0.61], [x + 0.74, -0.11, z + 0.61], upper[j * 2 + i]!)));
  const lower: (Key | "steel")[] = ["woodDark", "steel", "woodLight", "wood"];
  [-0.66, 0.66].forEach((z, j) => [-0.72, 0.72].forEach((x, i) =>
    crate(load, [x - 0.68, -1.15, z - 0.61], [x + 0.68, -0.67, z + 0.61], lower[j * 2 + i]!)));
  for (const z of [-0.66, 0.66])
    webbing(load, [[-1.58, -0.08], [-1.58, -0.66], [-1.46, -0.7], [-1.46, -1.19], [1.46, -1.19], [1.46, -0.7], [1.58, -0.66], [1.58, -0.08]], z, -0.4);
  return load.parts("crates");
}

// ---- instrument cases ----------------------------------------------------------------------------------------------

/** Slabs a stripe wide across n = (1, 1, 1)/√3, a period apart, round `center`: diagonal on every face of a box. */
function stripes(center: Vec3, period: number, width: number): Manifold {
  const n: Vec3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const u: Vec3 = [1 / Math.SQRT2, -1 / Math.SQRT2, 0], v: Vec3 = [1 / Math.sqrt(6), 1 / Math.sqrt(6), -2 / Math.sqrt(6)];
  const c0 = n[0] * center[0] + n[1] * center[1] + n[2] * center[2], slabs: Manifold[] = [];
  for (let c = c0 - 2; c < c0 + 2; c += period) {
    const points: Vec3[] = [];
    for (const d of [c, c + width]) for (const su of [-3, 3]) for (const sv of [-3, 3])
      points.push([n[0] * d + u[0] * su + v[0] * sv, n[1] * d + u[1] * su + v[1] * sv, n[2] * d + u[2] * su + v[2] * sv]);
    slabs.push(hullOf(points));
  }
  return manifold().Manifold.union(slabs);
}

/**
 * The FRAGILE stamp on the face through `at` facing `normal`, its up `up`: a terracotta goblet (bowl, stem, foot) on a
 * chalk disc in a terracotta ring.
 */
function goblet(load: Load, at: Vec3, normal: Vec3, up: Vec3): void {
  const right: Vec3 = [up[1] * normal[2] - up[2] * normal[1], up[2] * normal[0] - up[0] * normal[2], up[0] * normal[1] - up[1] * normal[0]];
  const point = (x: number, y: number, out: number): Vec3 => [0, 1, 2].map(i => at[i]! + right[i]! * x + up[i]! * y + normal[i]! * out) as Vec3;
  const flatShape = (outline: readonly Vec2[], out0: number, out1: number, size = 1.15) =>
    hullOf(outline.flatMap(([x, y]) => [point(x * size, y * size, out0), point(x * size, y * size, out1)]));
  const disc = (radius: number) => Array.from({ length: 32 }, (_, k) => [radius * Math.cos((k * Math.PI) / 16), radius * Math.sin((k * Math.PI) / 16)] as Vec2);
  load.add("label", flatShape(disc(0.26), -0.01, 0.014, 1));
  load.add("goblet", flatShape(disc(0.3), -0.01, 0.01, 1).subtract(flatShape(disc(0.26), -0.02, 0.02, 1)));
  const bowl: Vec2[] = [[-0.13, 0.17], [0.13, 0.17], [0.11, 0.05], [0.05, -0.02], [-0.05, -0.02], [-0.11, 0.05]];
  load.add("goblet", flatShape(bowl, 0, 0.024), flatShape([[-0.02, -0.01], [0.02, -0.01], [0.02, -0.15], [-0.02, -0.15]], 0, 0.024),
    flatShape([[-0.1, -0.15], [0.1, -0.15], [0.1, -0.19], [-0.1, -0.19]], 0, 0.024));
}

/**
 * A padded instrument case between `min` and `max` (long along z): cream padding buttoned in a diamond, terracotta
 * end caps behind chrome rims, a hazard band round its middle, latches and a brass handle on each end, and the goblet
 * on its bottom and, when `side` is ±1, on that outer side.
 */
function instrumentCase(load: Load, min: Vec3, max: Vec3, side: -1 | 0 | 1): void {
  const [x0, y0, z0] = min, [x1, y1, z1] = max, [xc, yc, zc] = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  const grow = (g: number, r: number) => rounded([x0 - g, y0 - g, z0 - g], [x1 + g, y1 + g, z1 + g], r);
  const cap = 0.3;
  load.add("pad", rounded(min, max, 0.16));
  load.add("shell", grow(0.03, 0.18).intersect(span(z0 - 1, z0 + cap)), grow(0.03, 0.18).intersect(span(z1 - cap, z1 + 1)));
  load.metal.push([grow(0.045, 0.19).intersect(span(z0 + cap - 0.03, z0 + cap + 0.03)), CHROME], [grow(0.045, 0.19).intersect(span(z1 - cap - 0.03, z1 - cap + 0.03)), CHROME]);
  const band = grow(0.02, 0.17).intersect(span(zc - 0.32, zc + 0.32)), striped = stripes([xc, yc, zc], 0.26, 0.13);
  load.add("hazard", band.intersect(striped));
  load.add("hazardDark", band.subtract(striped));
  // Quilting buttons in a diamond over the faces that show: the bottom, and the outer side.
  const { Manifold } = manifold();
  const button = (at: Vec3, squash: Vec3) => Manifold.sphere(0.035, 8).scale(squash).translate(at);
  const buttons: Manifold[] = [];
  for (let row = 0; row < 3; row++)
    for (let z = z0 + cap + 0.2 + (row % 2) * 0.16; z < z1 - cap - 0.15; z += 0.32) {
      if (Math.abs(z - zc) < 0.45) continue;
      if (Math.abs(z - (zc - 1.0)) > 0.4) buttons.push(button([x0 + 0.25 + ((x1 - x0 - 0.5) * row) / 2, y0, z], [1, 0.5, 1]));
      if (side && Math.abs(z - (zc + 1.0)) > 0.4) buttons.push(button([side > 0 ? x1 : x0, y0 + 0.25 + ((y1 - y0 - 0.5) * row) / 2, z], [0.5, 1, 1]));
    }
  load.add("button", ...buttons);
  goblet(load, [xc, y0, zc - 1.0], [0, -1, 0], [0, 0, 1]);
  if (side) goblet(load, [side > 0 ? x1 : x0, yc, zc + 1.0], [side, 0, 0], [0, 1, 0]);
  // On each end cap: two chrome latches and a brass handle.
  for (const [z, s] of [[z0 - 0.03, -1], [z1 + 0.03, 1]] as const) {
    for (const x of [xc - 0.25, xc + 0.25]) load.metal.push([block([x - 0.06, yc + 0.12, z - 0.03], [x + 0.06, yc + 0.28, z + 0.03], 0.008), CHROME]);
    const out = z + s * 0.09;
    load.metal.push([strut([xc - 0.18, yc - 0.12, z], [xc - 0.18, yc - 0.12, out], 0.022), BRASS], [strut([xc - 0.18, yc - 0.12, out], [xc + 0.18, yc - 0.12, out], 0.022), BRASS],
      [strut([xc + 0.18, yc - 0.12, out], [xc + 0.18, yc - 0.12, z], 0.022), BRASS]);
  }
}

function cases(): Part[] {
  const load = new Load();
  rack(load);
  instrumentCase(load, [-0.55, -1.1, -1.8], [0.55, -0.1, 1.8], 0);
  instrumentCase(load, [-1.56, -0.95, -1.65], [-0.62, -0.1, 1.65], -1);
  instrumentCase(load, [0.62, -0.95, -1.65], [1.56, -0.1, 1.65], 1);
  for (const z of [-0.95, 0.95])
    webbing(load, [[-1.6, -0.08], [-1.6, -0.98], [-0.62, -0.98], [-0.55, -1.13], [0.55, -1.13], [0.62, -0.98], [1.6, -0.98], [1.6, -0.08]], z, -0.5);
  return load.parts("cases");
}

// ---- cold-chain canisters ------------------------------------------------------------------------------------------

/** The canisters' axes (x) at height AXIS, their radius and the body's half length (the caps beyond it). */
const CANISTER = { xs: [-1.04, 0, 1.04], axis: -0.62, radius: 0.48, half: 1.33, ribs: [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9], clamps: [-0.75, 0.75] } as const;

function canisters(): Part[] {
  const { Manifold } = manifold();
  const load = new Load();
  rack(load);
  const { axis, radius: r, half } = CANISTER;
  // A turned profile (radius, along +z) about the canister at x, toward +z or (with `s` −1) toward −z.
  const turned = (profile: Vec2[], x: number, s: 1 | -1 = 1) => revolve(profile, 40).rotate([s * 90, 0, 0]).translate([x, axis, 0]);
  const ringAt = (r0: number, r1: number, z0: number, z1: number, x: number) => turned([[r0, z0], [r1, z0], [r1, z1], [r0, z1]], x);
  const capProfile: Vec2[] = [[0, half - 0.02], [r + 0.02, half - 0.02], [r + 0.02, half + 0.1], [r - 0.02, half + 0.24], [r - 0.13, half + 0.35], [r - 0.3, half + 0.42], [0, half + 0.44]];
  for (const x of CANISTER.xs) {
    load.add("can", Manifold.cylinder(2 * half, r, r, 48, true).translate([x, axis, 0]));
    for (const s of [1, -1] as const) {
      load.add("cap", turned(capProfile, x, s));
      load.add("frost", turned([[r - 0.02, half - 0.06], [r + 0.04, half - 0.06], [r + 0.04, half + 0.04], [r - 0.02, half + 0.04]], x, s));
    }
    load.add("rib", ...CANISTER.ribs.map(z => ringAt(r - 0.03, r + 0.035, z - 0.025, z + 0.025, x)));
    load.add("strap", ...CANISTER.clamps.map(z => ringAt(r - 0.03, r + 0.06, z - 0.06, z + 0.06, x)));

    const tip = half + 0.44;
    load.metal.push([ringAt(0.11, 0.15, tip + 0.06, tip + 0.1, x), BRASS], [turned([[0, tip - 0.02], [0.04, tip - 0.02], [0.04, tip + 0.08], [0, tip + 0.08]], x), BRASS],
      [strut([x - 0.13, axis, tip + 0.08], [x + 0.13, axis, tip + 0.08], 0.015), BRASS], [strut([x, axis - 0.13, tip + 0.08], [x, axis + 0.13, tip + 0.08], 0.015), BRASS]);
    // A cyan readout in a graphite bezel: on the outer side, or underneath on the middle canister.
    const normal: Vec3 = x === 0 ? [0, -1, 0] : [Math.sign(x), 0, 0];
    const pane = (out: number, a: number, l: number) => {
      const [c, d] = [out, out + 0.025].map((o): Vec3 => [x + normal[0] * (r + o), axis + normal[1] * (r + o), 1.12]) as [Vec3, Vec3];
      const extent: Vec3 = normal[0] ? [0, a, l] : [a, 0, l];
      return block([Math.min(c[0], d[0]) - extent[0], Math.min(c[1], d[1]) - extent[1], c[2] - extent[2]], [Math.max(c[0], d[0]) + extent[0], Math.max(c[1], d[1]) + extent[1], c[2] + extent[2]], 0.006);
    };
    load.add("rack", pane(-0.012, 0.11, 0.14));
    load.add("readout", pane(0, 0.07, 0.1));
  }
  // Two graphite saddles over the three, clamping them to the rack.
  const saddles = CANISTER.clamps.map(z => {
    const bar = block([-1.58, -0.42, z - 0.08], [1.58, -0.08, z + 0.08], 0.02);
    return bar.subtract(Manifold.union(CANISTER.xs.map(x => Manifold.cylinder(1, r + 0.06, r + 0.06, 40, true).translate([x, axis, z]))));
  });
  load.add("rack", ...saddles);
  return load.parts("canisters");
}

export function generateCargo(): AssetDocument[] {
  const docs: AssetDocument[] = [
    { id: "space-cargo", root: "cargo:CRATES", anchors: [], dark: true, parts: crates() },
    { id: "space-cargo", root: "cargo:CASES", anchors: [], dark: true, parts: cases() },
    { id: "space-cargo", root: "cargo:CANISTERS", anchors: [], dark: true, parts: canisters() },
  ];
  checkRootPlanes("generateCargo", docs);
  return docs;
}
