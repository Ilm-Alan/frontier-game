// Fields (Discovery and content): space's terrain of rock and ice belts,
// debris and wreck fields, dust lanes and drifting cargo. A field is content (content/types.ts FieldSource): an area, a
// seed, layers of sizes and density, a kind that picks its models and a tint, thinning by distance from the system's
// clear lanes. This module makes its pieces from that alone, the same on every client and server and never rerolled:
// its named rocks, placed once (`<field>:<index>`, the ones mining, races and caches name), and its strewn pieces,
// made a cell at a time (`<field>:<layer>:<i>:<j>:<k>:<n>`), so a region is only ever built where someone flies or
// looks (the client streams them by region round the eye, the server only the cells its solids are asked of).
// Collision: a piece GRAVEL in radius or more collides. Rocks use a sphere ROCK_SOLID of their radius;
// wrecks use fitted hull and fin primitives. Gravel and dust never collide.
import type { FieldSource } from "./content/types";
import { add, axisAngle, contact, cross, distance, multiply, normalize, rotate, scale, type Collider, type Quat, type Vec3 } from "./flight";
import { modelRotation, shellPanels } from "./collision-shapes";
import { random } from "./random";
import { MINED_GROWTH, MINING_FIELDS } from "../../content/mining";

export type FieldKind = "ROCK" | "ICE" | "DEBRIS" | "DUST" | "CARGO";
export const FIELD_KINDS: readonly FieldKind[] = ["ROCK", "ICE", "DEBRIS", "DUST", "CARGO"];

/** One piece of a field: `model` its root (FIELD_MODELS), `radius` its bounding radius, the model scaled to it. */
export interface Piece { id: string; model: string; position: Vec3; rotation: Quat; radius: number }

/** A piece under this radius (m) is gravel: it never collides, and the server never makes it. */
export const GRAVEL = 2;
/** A piece's collider is this share of its drawn radius (a rock's lumps stick out past it). */
export const ROCK_SOLID = 0.82;
/** A collidable piece keeps this far (m) outside a lane's clear tube, so a hull flying the tube's edge never grazes it. */
export const LANE_MARGIN = 15;
/** Near a lane, a field without its own `lane` rule thins to this share at the clear edge and is full this far beyond. */
const NEAR_LANE = { share: 0.15, ramp: 1500 } as const;
/** A strewn layer's cells hold about this many pieces in its densest knots (and are at least four of its largest across). */
const PIECES_PER_CELL = 8;

/**
 * The models pieces are drawn with: rocks and ice in three size classes (build/space/rocks.ts, a bounding radius of 1,
 * scaled to the piece), scrap plate scaled to the piece and old hardware
 * at its true size (build/space/salvage.ts), and dust, which is drawn as soft light, never a mesh. Hulks (20 m and up) are
 * the old days' wrecks scaled to the piece: whole freighters and their broken halves (build/space/wreck.ts, about 50 m
 * long as built), and the old hardware grown to ship size, propellant tanks and girder frames; freight
 * (shared/space.ts SPACE_MODELS.cargo) is at its true size.
 */
export const FIELD_MODELS = {
  rocks: { small: ["rock-s-0", "rock-s-1", "rock-s-2", "rock-s-3"], medium: ["rock-m-0", "rock-m-1", "rock-m-2", "rock-m-3"], large: ["rock-l-0", "rock-l-1", "rock-l-2"] },
  ice: { small: ["ice-s-0", "ice-s-1", "ice-s-2", "ice-s-3"], medium: ["ice-m-0", "ice-m-1", "ice-m-2", "ice-m-3"], large: ["ice-l-0", "ice-l-1", "ice-l-2"] },
  scrap: ["salvage-plate", "salvage-capacitor"],
  hulks: ["wreck", "wreck-bow", "wreck-aft", "wreck-aft", "debris-tank", "debris-girder"],
  cargo: ["cargo:CRATES", "cargo:CASES", "cargo:CANISTERS"],
  dust: "dust",
} as const;
/**
 * Pieces drawn only at their true size: each model's bounding radius as built (m). A unit root (the debris) is scaled to
 * it; a hulk and freight are built at it.
 */
const TRUE_SIZE = {
  "debris-girder": { radius: 6.1, built: 1 }, "debris-hull": { radius: 4.4, built: 1 }, "debris-tank": { radius: 2.3, built: 1 }, "debris-strut": { radius: 2.9, built: 1 },
  wreck: { radius: 27, built: 27 }, "wreck-bow": { radius: 27, built: 27 }, "wreck-aft": { radius: 27, built: 27 },
  "cargo:CRATES": { radius: 2.7, built: 2.7 }, "cargo:CASES": { radius: 2.7, built: 2.7 }, "cargo:CANISTERS": { radius: 2.7, built: 2.7 },
} as const satisfies Readonly<Record<string, { radius: number; built: number }>>;
/** The debris models a scrap field strews at their true size. */
export const HARDWARE = ["debris-girder", "debris-hull", "debris-tank", "debris-strut"] as const;
const HARDWARE_RADIUS = Math.max(...HARDWARE.map(model => TRUE_SIZE[model].radius));
const CARGO_RADIUS = Math.max(...FIELD_MODELS.cargo.map(model => TRUE_SIZE[model].radius));
/** The scale a piece's model is drawn at: its radius over the model's own. */
export const pieceScale = (piece: Piece) => piece.radius / ((TRUE_SIZE as Readonly<Record<string, { built: number }>>)[piece.model]?.built ?? 1);
/** The modeller's bend about the broken keel, shared with the drawn bow. */
export const WRECK_BEND = { pivot: 8.5, degrees: [22, 14, 0] as Vec3, offset: [1.2, -1.6, -11.2] as Vec3 };
export const WRECK_FINS = [{ degrees: 90, reach: 9 }, { degrees: 210, reach: 9 }, { degrees: 330, reach: 6.2 }] as const;
type HullSolid = Exclude<Collider, { kind: "SPHERE" }>;
const box = (center: Vec3, half: Vec3, orientation: Quat = [0, 0, 0, 1]): HullSolid => ({ kind: "BOX", center, half, orientation });
const bendRotation = modelRotation(WRECK_BEND.degrees);
const bent = (solid: HullSolid): HullSolid => ({
  ...solid, center: add(WRECK_BEND.offset, rotate(bendRotation, add(solid.center, [0, 0, WRECK_BEND.pivot]))),
  orientation: multiply(bendRotation, solid.orientation),
});
// The solid forward hull and bridge, then four surviving walls around the hollow broken end.
// No primitive spans the empty space between the bent bow and the cargo hold.
const BOW_SOLIDS: readonly HullSolid[] = [
  box([0, 0.1, -14.8], [5.1, 4.8, 2.3]),
  box([0, 0, -18.6], [4.15, 3.8, 1.5]),
  box([0, -0.2, -21.6], [2.9, 2.7, 1.5]),
  box([0, -0.3, -24], [1.2, 1.2, 1.5]),
  box([0, 4.5, -16], [2.1, 1.2, 2.6]),
  box([5.05, 0, -11.1], [0.35, 3.7, 1.4]),
  box([-5.05, 0, -11.1], [0.35, 3.7, 1.4]),
  box([0, -4.65, -11.1], [3.8, 0.35, 1.4]),
  box([0, 4.8, -11.1], [3.8, 0.35, 1.4]),
].map(bent);
// Preserve the port and crown tears between ribs, not the intact spine or rear crown.
const AFT_SOLIDS: HullSolid[] = [
  box([5.25, 0, -0.2], [0.45, 3.5, 8.4]),
  box([0, -4.8, -0.2], [4.4, 0.4, 8.4]),
  box([0, 4.8, -0.2], [0.4, 0.3, 8.2]),
  box([0, -4.55, -0.2], [0.5, 0.35, 8.2]),
  box([0, 5.05, 7.15], [2, 0.3, 1.05]),
  box([0, 0.1, 10.2], [5.1, 4.8, 2.2]),
  box([0, 0.05, 14.3], [4.7, 4.35, 1.9]),
  box([0, 0, 17.7], [3.8, 3.6, 1.7]),
  box([0, 0, 19.5], [3.2, 3.1, 0.3]),
  ...[-2.1, 2.1].flatMap(x => shellPanels({
    center: [x, 1, 21.1], height: 3.8, bottom: 1.2, top: 2.3, thickness: 0.25, sides: 8,
  })),
];
// The ribs are added after the shell is torn. Follow their curved shoulders with short
// plates rather than closing the hold with a solid cross-section or sealing its tears.
for (let z = -7; z <= 7; z += 2) {
  AFT_SOLIDS.push(
    box([0, 4.65, z], [3, 0.3, 0.22]),
    box([-4, 3.8, z], [1.4, 0.3, 0.22], modelRotation([0, 0, 40])),
    box([4, 3.8, z], [1.4, 0.3, 0.22], modelRotation([0, 0, -40])),
    box([-4.95, 0.1, z], [0.3, 2.75, 0.22]),
    box([-4, -3.3, z], [1.4, 0.3, 0.22], modelRotation([0, 0, -40])),
  );
}
for (const { degrees, reach } of WRECK_FINS) {
  const orientation = axisAngle([0, 0, 1], degrees * Math.PI / 180), width = (reach - 3) / 3;
  for (let i = 0; i < 3; i++) {
    const r = 3 + width * (i + 0.5);
    const leading = 9.5 + (r - 3) / (reach - 3) * (8 + (reach - 3) * 0.55);
    const trailing = 18.5 + (r - 3) / (reach - 3) * (1.5 + (reach - 3) * 0.3);
    AFT_SOLIDS.push(box(rotate(orientation, [r, 0, (leading + trailing) / 2]),
      [width / 2, 0.3, (trailing - leading) / 2 + 0.6], orientation));
  }
}
/** A whole hulk in model coordinates; floating plates around its break remain decorative. */
export const HULK_SOLIDS: readonly HullSolid[] = [...BOW_SOLIDS, ...AFT_SOLIDS];
const WRECK_SOLIDS: Readonly<Record<string, readonly HullSolid[]>> = {
  wreck: HULK_SOLIDS, "wreck-bow": BOW_SOLIDS, "wreck-aft": AFT_SOLIDS,
};

/** Sphere-collision rocks may tumble; asymmetric collidable hulls must retain their physics pose. */
export function pieceRotation(piece: Piece, solid: boolean, axis: Vec3, rate: number, seconds: number): Quat {
  return piece.model === "salvage-cache" || (solid && WRECK_SOLIDS[piece.model])
    ? piece.rotation : multiply(axisAngle(axis, rate * seconds), piece.rotation);
}

// ---- resolved fields ---------------------------------------------------------------------------------------------

export type FieldArea =
  | { shape: "BALL"; radius: number; flatten: number }
  | { shape: "BAND"; along: Vec3; across: Vec3; up: Vec3; length: number; width: number; thickness: number }
  | { shape: "TUBE"; to: Vec3; radius: number };
/** A strewn layer: `density` pieces a cubic metre in its densest knots, made in cubes `cell` metres across. */
export interface FieldLayer { density: number; minRadius: number; maxRadius: number; cell: number }
/** Bounds the actual pieces, including hardware whose authored true size exceeds the sampled radius. */
export function fieldLayerRadius(kind: FieldKind, layer: FieldLayer): number {
  if (layer.maxRadius < GRAVEL) return layer.maxRadius;
  return Math.max(layer.maxRadius, kind === "DEBRIS" ? HARDWARE_RADIUS : kind === "CARGO" ? CARGO_RADIUS : 0);
}
/** A clear lane's straight run, `clear` metres round it. */
export interface LaneRun { a: Vec3; b: Vec3; clear: number }
/** A resolved clear lane (content/types.ts LaneSource): its line from station `from` to station `to`. */
export interface Lane { id: string; from: string; to: string; points: readonly Vec3[]; clear: number }
export interface Field {
  id: string; name: string; level: number; kind: FieldKind;
  /** The physical site it belongs to, null for a free field. */
  siteId: string | null;
  center: Vec3; area: FieldArea; seed: number;
  rocks: Piece[]; layers: FieldLayer[];
  /** Linear RGB its pieces' paint is multiplied by. */
  tint: Vec3;
  clump: { size: number; gaps: number } | null;
  lane: { share: number; ramp: number };
  ore: { common: string; seam: string; seamShare: number } | null;
  /** Nothing of it reaches farther than this from `center`. */
  bounds: number;
  /** The lanes' runs near it, and the spheres its strewn pieces keep out of (shells, stations, solids, gates). */
  runs: readonly LaneRun[];
  keepOut: readonly { center: Vec3; radius: number }[];
}

// ---- drawing pieces ------------------------------------------------------------------------------------------------

export function randomRotation(next: () => number): Quat {
  const u = next(), v = next(), w = next(), a = Math.sqrt(1 - u), b = Math.sqrt(u), turnV = 2 * Math.PI * v, turnW = 2 * Math.PI * w;
  return [a * Math.sin(turnV), a * Math.cos(turnV), b * Math.sin(turnW), b * Math.cos(turnW)];
}
/** A radius between `min` and `max`, small ones far more common. */
const pieceRadius = (next: () => number, min: number, max: number) => min * Math.pow(max / min, Math.pow(next(), 2.2));
const pick = <T>(set: readonly T[], u: number): T => set[Math.floor(u * set.length)]!;
const sized = (set: { small: readonly string[]; medium: readonly string[]; large: readonly string[] }, radius: number, u: number) =>
  pick(radius < 12 ? set.small : radius < 45 ? set.medium : set.large, u);
const real = (model: keyof typeof TRUE_SIZE) => ({ model, radius: TRUE_SIZE[model].radius });
/** A piece of `kind` about `radius` big: its model, and its radius as drawn (hardware and freight at their true size). */
function pieceOf(kind: FieldKind, radius: number, u: number): { model: string; radius: number } {
  switch (kind) {
    case "ROCK": return { model: sized(FIELD_MODELS.rocks, radius, u), radius };
    case "ICE": return { model: sized(FIELD_MODELS.ice, radius, u), radius };
    case "DEBRIS":
      if (radius >= 20) return { model: pick(FIELD_MODELS.hulks, u), radius };
      // Two in three pieces are hardware at its own size, the rest scrap plate of any; gravel is all scrap.
      if (radius < GRAVEL) return { model: pick(FIELD_MODELS.scrap, u), radius };
      return u < 2 / 3 ? real(pick(HARDWARE, u * 1.5)) : { model: pick(FIELD_MODELS.scrap, (u - 2 / 3) * 3), radius };
    case "CARGO":
      return radius >= GRAVEL ? real(pick(FIELD_MODELS.cargo, u)) : { model: "salvage-plate", radius };
    case "DUST": return radius >= 6 ? { model: FIELD_MODELS.dust, radius } : { model: sized(FIELD_MODELS.rocks, radius, u), radius };
  }
}
/** Whether a piece of `field` collides: gravel and dust never. */
export const pieceSolid = (field: Field, piece: Piece) => field.kind !== "DUST" && piece.radius >= GRAVEL;
/** A wreck piece's solids in the system's frame: the piece never moves, so they are placed once. */
const WRECK_PLACED = new WeakMap<Piece, readonly Collider[]>();
function placedSolids(piece: Piece, solids: readonly HullSolid[]): readonly Collider[] {
  let placed = WRECK_PLACED.get(piece);
  if (!placed) {
    const size = pieceScale(piece);
    WRECK_PLACED.set(piece, placed = solids.map(s => ({
      kind: s.kind, center: add(piece.position, rotate(piece.rotation, scale(s.center, size))),
      half: scale(s.half, size), orientation: multiply(piece.rotation, s.orientation),
    })));
  }
  return placed;
}
/** Visits a piece's fitted wreck solids, or its rotation-invariant rock sphere. */
export function pieceColliders(piece: Piece, visit: (collider: Collider) => void) {
  const solids = WRECK_SOLIDS[piece.model];
  if (!solids) {
    visit({ kind: "SPHERE", center: piece.position, radius: piece.radius * ROCK_SOLID });
    return;
  }
  for (const c of placedSolids(piece, solids)) visit(c);
}

/**
 * Rocks binned in a grid of cubes over a ball, so the few near a place are found without asking every one: the
 * placement and mining checks at load, and flight's collider queries after. `gather` returns a superset of the rocks
 * within `reach`, in no order; callers apply their own exact test.
 */
class RockGrid {
  /** Rocks binned so far, and the largest of their radii. */
  added = 0;
  largest = 0;
  private readonly bins = new Map<number, number[]>();
  private readonly cell: number;
  private readonly n: number;
  private readonly low: Vec3;
  constructor(readonly rocks: readonly Piece[], center: readonly number[], half: number, cell: number) {
    this.cell = Math.max(cell, 2 * half / GRID_AXIS_MAX);
    this.n = Math.ceil(2 * half / this.cell) + 1;
    this.low = [center[0]! - half, center[1]! - half, center[2]! - half];
  }
  private axis(x: number, a: number) { return Math.min(this.n - 1, Math.max(0, Math.floor((x - this.low[a]!) / this.cell))); }
  add(index: number) {
    const rock = this.rocks[index]!, key = (this.axis(rock.position[0]!, 0) * this.n + this.axis(rock.position[1]!, 1)) * this.n + this.axis(rock.position[2]!, 2);
    const bin = this.bins.get(key);
    if (bin) bin.push(index); else this.bins.set(key, [index]);
    this.added++;
    this.largest = Math.max(this.largest, rock.radius);
  }
  /**
   * Fills `out` with the indices of the rocks that may stand within `reach` of (x, y, z), in no order, and says so; false
   * (and `out` empty) where the grid would not spare much (the cubes spanned are over half those occupied, or hold over half of the rocks): ask every rock.
   */
  gather(x: number, y: number, z: number, reach: number, out: number[]): boolean {
    out.length = 0;
    const i0 = this.axis(x - reach, 0), i1 = this.axis(x + reach, 0), j0 = this.axis(y - reach, 1), j1 = this.axis(y + reach, 1), k0 = this.axis(z - reach, 2), k1 = this.axis(z + reach, 2);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) * (k1 - k0 + 1) * 2 > this.bins.size) return false;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      const bin = this.bins.get((i * this.n + j) * this.n + k);
      if (bin) for (let b = 0; b < bin.length; b++) out.push(bin[b]!);
    }
    if (out.length * 2 <= this.rocks.length) return true;
    out.length = 0;
    return false;
  }
}
/** Cubes per axis a grid is cut into at most. */
const GRID_AXIS_MAX = 2048;
/** A field's named rocks are binned for flight's queries from this many up, in cubes at least this many metres across (fewer, or bigger cubes, cost more to look up than they save). */
const ROCK_GRID_FROM = 16;
const ROCK_GRID_CELL = 256;
const ROCK_GRIDS = new WeakMap<Field, RockGrid>();

/** A field's named rocks round `center`: inside its ball (squashed to `flatten` vertically), never overlapping. */
function namedRocks(center: Vec3, area: { radius: number; flatten: number }, spec: { count: number; minRadius: number; maxRadius: number }, seed: number, prefix: string, kind: FieldKind): Piece[] {
  const next = random(seed), rocks: Piece[] = [];
  // A candidate keeps 4 m and both radii off every rock, so only those within the largest such gap can crowd it.
  const gap = 2 * spec.maxRadius + 4, grid = new RockGrid(rocks, center, area.radius, gap), near: number[] = [];
  for (let i = 0; i < spec.count; i++) {
    const radius = pieceRadius(next, spec.minRadius, spec.maxRadius);
    for (let attempt = 0; attempt < 8; attempt++) {
      // Uniform in the sphere, denser toward the middle by the cube-root skew.
      const dir = normalize([next() * 2 - 1, next() * 2 - 1, next() * 2 - 1]);
      const reach = area.radius * Math.pow(next(), 0.6);
      const position = add(center, [dir[0] * reach, dir[1] * reach * area.flatten, dir[2] * reach]);
      const subset = grid.gather(position[0], position[1], position[2], gap + 1, near);
      let crowded = false;
      for (let n = 0, count = subset ? near.length : rocks.length; n < count; n++) {
        const other = rocks[subset ? near[n]! : n]!;
        if (distance(other.position, position) < other.radius + radius + 4) { crowded = true; break; }
      }
      if (crowded) continue;
      rocks.push({ id: `${prefix}:${i}`, model: sized(kind === "ICE" ? FIELD_MODELS.ice : FIELD_MODELS.rocks, radius, next()), position, rotation: randomRotation(next), radius });
      grid.add(rocks.length - 1);
      break;
    }
  }
  return rocks;
}

// ---- resolving -----------------------------------------------------------------------------------------------------

/** What a field resolves against: its place's solids, and the system's lanes and keep-outs. */
export interface FieldContext {
  /** Solids its named rocks keep clear of, without filling a wreck's open hold or break. */
  hull: readonly Collider[];
  lanes: readonly Lane[];
  /** Everything strewn pieces keep out of, the field's own hull among them. */
  keepOut: readonly { center: Vec3; radius: number }[];
  /** Turns an authored place into system coordinates. */
  at(at: { from: string; offset: readonly number[] }): Vec3;
}
/** sRGB hex `#rrggbb` as linear RGB. */
function linearHex(hex: string): Vec3 {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(0), channel(1), channel(2)];
}

/**
 * Resolves `source` as field `id` of `name` and `level` about `center` (its place's, or its own `at`). Nothing here
 * checks the source: the content check does (content/validate-space.ts).
 */
export function resolveField(id: string, name: string, level: number, siteId: string | null, center: Vec3, source: FieldSource, context: FieldContext): Field {
  const a = source.area;
  let area: FieldArea, extent: number;
  if (a.shape === "BALL") {
    area = { shape: "BALL", radius: a.radius, flatten: a.flatten };
    extent = a.radius;
  } else if (a.shape === "BAND") {
    const along = normalize(a.along), across = normalize(a.across);
    area = { shape: "BAND", along, across, up: normalize(cross(along, across)), length: a.length, width: a.width, thickness: a.thickness };
    extent = Math.hypot(a.length, a.width, a.thickness);
  } else {
    const to = context.at(a.to);
    area = { shape: "TUBE", to, radius: a.radius };
    extent = distance(center, to) + a.radius;
  }
  const layers: FieldLayer[] = (source.strew ?? []).map(layer => {
    const density = layer.density / 1e9;
    return { density, minRadius: layer.minRadius, maxRadius: layer.maxRadius, cell: Math.max(4 * layer.maxRadius, Math.cbrt(PIECES_PER_CELL / density)) };
  });
  const kind = source.kind;
  let rocks: Piece[] = [];
  if (source.rocks && a.shape === "BALL") {
    const r = source.rocks;
    rocks = namedRocks(center, a, r, source.seed, id, kind);
    // Growing the mined rocks after placement keeps every rock's place and index; the hull test sees their final size.
    const mined = new Set(Object.values(MINING_FIELDS[id]?.rocks ?? {}).flat().map(index => `${id}:${index}`));
    for (const rock of rocks) if (mined.has(rock.id)) rock.radius *= MINED_GROWTH;
    rocks = rocks.filter(rock => context.hull.every(h => !contact(rock.position, rock.radius + 3, h)));
    if (r.model) for (const rock of rocks) rock.model = r.model;
  }
  const ore = source.ore ? { ...source.ore } : null;
  const lane = source.lane ?? NEAR_LANE;
  const clump = source.clump ?? null;
  const largest = Math.max(0, ...layers.map(layer => fieldLayerRadius(kind, layer)), ...rocks.map(r => r.radius));
  const bounds = Math.max(extent + largest, ...rocks.map(r => distance(center, r.position) + r.radius));
  // The lanes' runs that pass within reach of its pieces, and the keep-outs that could hold one.
  const runs: LaneRun[] = [];
  for (const l of context.lanes) for (let i = 1; i < l.points.length; i++) {
    const run = { a: l.points[i - 1]!, b: l.points[i]!, clear: l.clear };
    if (toRun(center, run) < bounds + l.clear + lane.ramp) runs.push(run);
  }
  const keepOut: { center: Vec3; radius: number }[] = [];
  // The axis tests only pass over what the exact one would: nothing a metre or more clear on one axis is near.
  const holds = (k: { center: Vec3; radius: number }) => {
    const limit = bounds + k.radius + 1;
    return Math.abs(k.center[0] - center[0]) <= limit && Math.abs(k.center[1] - center[1]) <= limit && Math.abs(k.center[2] - center[2]) <= limit
      && distance(k.center, center) < bounds + k.radius;
  };
  for (const k of context.keepOut) if (holds(k)) keepOut.push(k);
  for (const r of rocks) {
    const k = { center: r.position, radius: r.radius };
    if (holds(k)) keepOut.push(k);
  }
  const field: Field = {
    id, name, level, kind, siteId, center, area, seed: source.seed, rocks, layers,
    tint: source.tint ? linearHex(source.tint) : [1, 1, 1], clump, lane, ore, bounds, runs, keepOut,
  };
  if (rocks.length >= ROCK_GRID_FROM) {
    const grid = new RockGrid(rocks, center, bounds, ROCK_GRID_CELL);
    for (let index = 0; index < rocks.length; index++) grid.add(index);
    ROCK_GRIDS.set(field, grid);
  }
  // A named wreck's solids are placed here, not at the first flight near it.
  for (const rock of rocks) {
    const solids = WRECK_SOLIDS[rock.model];
    if (solids && rock.radius >= GRAVEL) placedSolids(rock, solids);
  }
  return field;
}

// ---- the area, its knots and the lanes -----------------------------------------------------------------------------

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** Metres from (x, y, z) to the line from `a` to `b`. */
function toSegment(x: number, y: number, z: number, a: readonly number[], b: readonly number[]): number {
  const abx = b[0]! - a[0]!, aby = b[1]! - a[1]!, abz = b[2]! - a[2]!;
  const t = Math.min(1, Math.max(0, ((x - a[0]!) * abx + (y - a[1]!) * aby + (z - a[2]!) * abz) / (abx * abx + aby * aby + abz * abz)));
  return Math.hypot(x - (a[0]! + abx * t), y - (a[1]! + aby * t), z - (a[2]! + abz * t));
}
/** Metres from `p` to the line of `run`. */
const toRun = (p: readonly number[], run: LaneRun) => toSegment(p[0]!, p[1]!, p[2]!, run.a, run.b);
/** Metres from `p` to the nearest point of lane `lane`'s line. */
export function laneDistance(lane: Lane, p: readonly number[]): number {
  let best = Infinity;
  for (let i = 1; i < lane.points.length; i++) best = Math.min(best, toSegment(p[0]!, p[1]!, p[2]!, lane.points[i - 1]!, lane.points[i]!));
  return best;
}
/** The area's density at `p`, 1 at its heart falling to 0 at its edge. */
function areaShare(field: Field, p: readonly number[]): number {
  const a = field.area, c = field.center, dx = p[0]! - c[0]!, dy = p[1]! - c[1]!, dz = p[2]! - c[2]!;
  if (a.shape === "BALL") {
    const u = (dx ** 2 + (dy / a.flatten) ** 2 + dz ** 2) / a.radius ** 2;
    return u < 1 ? 1 - u : 0;
  }
  if (a.shape === "BAND") {
    const along = Math.abs(dx * a.along[0] + dy * a.along[1] + dz * a.along[2]) / a.length, across = Math.abs(dx * a.across[0] + dy * a.across[1] + dz * a.across[2]) / a.width;
    const up = Math.abs(dx * a.up[0] + dy * a.up[1] + dz * a.up[2]) / a.thickness;
    return along < 1 && across < 1 && up < 1 ? (1 - across * across) * (1 - up * up) * (1 - along ** 4) : 0;
  }
  const u = (toSegment(p[0]!, p[1]!, p[2]!, c, a.to) / a.radius) ** 2;
  return u < 1 ? 1 - u : 0;
}
/** At least how far `p` is from the field's area, m (0 inside): a ball's as the sphere about its squashed one. */
export const areaGap = (field: Field, p: readonly number[]): number => gapAt(field, p[0]!, p[1]!, p[2]!);
function gapAt(field: Field, x: number, y: number, z: number): number {
  const a = field.area, c = field.center, dx = x - c[0]!, dy = y - c[1]!, dz = z - c[2]!;
  if (a.shape === "BALL") return Math.max(0, Math.hypot(dx, dy, dz) - a.radius);
  if (a.shape === "BAND") return Math.hypot(
    Math.max(0, Math.abs(dx * a.along[0] + dy * a.along[1] + dz * a.along[2]) - a.length), Math.max(0, Math.abs(dx * a.across[0] + dy * a.across[1] + dz * a.across[2]) - a.width),
    Math.max(0, Math.abs(dx * a.up[0] + dy * a.up[1] + dz * a.up[2]) - a.thickness));
  return Math.max(0, toSegment(x, y, z, c, a.to) - a.radius);
}
/** A smooth value noise in [0, 1) over the integer lattice, from `seed`. */
function noise(seed: number, x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  return lerp(plane(seed, ix, iy, iz, u, v), plane(seed, ix, iy, iz + 1, u, v), w);
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function lattice(seed: number, i: number, j: number, k: number): number {
  let h = Math.imul(seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791), 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const plane = (seed: number, ix: number, iy: number, k: number, u: number, v: number) =>
  lerp(lerp(lattice(seed, ix, iy, k), lattice(seed, ix + 1, iy, k), u), lerp(lattice(seed, ix, iy + 1, k), lattice(seed, ix + 1, iy + 1, k), u), v);
/** The field's knots and gaps at `p`: 1 in a knot, falling to 0 across a gap. */
function clumpShare(field: Field, p: readonly number[]): number {
  const c = field.clump;
  if (!c) return 1;
  const x = p[0]! / c.size, y = p[1]! / c.size, z = p[2]! / c.size;
  const n = 0.65 * noise(field.seed, x, y, z) + 0.35 * noise(field.seed ^ 0x5bd1e995, x * 2.3 + 17.1, y * 2.3 - 4.7, z * 2.3 + 9.3);
  return smoothstep(c.gaps - 0.12, c.gaps + 0.12, n);
}
/**
 * The lanes' share at `p` for a piece `solid` metres round (0 for gravel): none where a collidable one would reach into a
 * clear tube (with LANE_MARGIN), `lane.share` at the tube's edge (and for gravel inside it), full `lane.ramp` beyond.
 */
function laneShare(field: Field, p: readonly number[], solid: number): number {
  let gap = Infinity;
  for (const run of field.runs) gap = Math.min(gap, toRun(p, run) - run.clear);
  if (gap === Infinity) return 1;
  if (solid > 0 && gap < solid + LANE_MARGIN) return 0;
  const { share, ramp } = field.lane;
  return gap <= 0 ? share : share + (1 - share) * smoothstep(0, ramp, gap);
}
/** The share of a field's full density a piece `solid` metres round would have at `p`: its area, knots and lanes. */
export function densityAt(field: Field, p: readonly number[], solid = 0): number {
  const area = areaShare(field, p);
  return area > 0 ? area * clumpShare(field, p) * laneShare(field, p, solid) : 0;
}

// ---- strewn cells --------------------------------------------------------------------------------------------------

/** A count drawn from a Poisson distribution of mean `mean`. */
function poisson(next: () => number, mean: number): number {
  if (mean <= 0) return 0;
  if (mean > 40) {
    const g = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    return Math.max(0, Math.round(mean + Math.sqrt(mean) * g));
  }
  const limit = Math.exp(-mean);
  let n = 0;
  for (let p = next(); p > limit; p *= next()) n++;
  return n;
}
/**
 * Recently made cells (flight asks the same few many times a second; the client streams a few thousand round the eye),
 * by a number hashed from their field, layer and place, which a hit confirms. Two generations, so most hits move
 * nothing: a cell asked for again from the old one moves to the young one, and a full young one becomes the old one.
 */
interface CachedCell { field: Field; layer: number; i: number; j: number; k: number; pieces: readonly Piece[] }
let youngCells = new Map<number, CachedCell>(), oldCells = new Map<number, CachedCell>();
const CELL_GENERATION = 8192;
const NONE: readonly Piece[] = [];
/** Each field's number in the cells' keys. */
const FIELD_NUMBERS = new WeakMap<Field, number>();
let fieldsNumbered = 0;

function isCell(cell: CachedCell | undefined, field: Field, layer: number, i: number, j: number, k: number): cell is CachedCell {
  return cell !== undefined && cell.field === field && cell.layer === layer && cell.i === i && cell.j === j && cell.k === k;
}
/** The strewn pieces of layer `layer` of `field` in cell (i, j, k) of its grid: the same everywhere, every time. */
export function fieldCell(field: Field, layer: number, i: number, j: number, k: number): readonly Piece[] {
  let number = FIELD_NUMBERS.get(field);
  if (number === undefined) FIELD_NUMBERS.set(field, number = fieldsNumbered++);
  // Two 32-bit hashes in one exact double (53 bits); a collision only costs the other cell its place.
  const grid = number * 64 + layer;
  const high = Math.imul(grid, 0x9e3779b1) ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791);
  const low = (Math.imul(i, 0x85ebca6b) + Math.imul(j, 0xc2b2ae35)) ^ Math.imul(k, 0x27d4eb2d) ^ Math.imul(grid, 0x165667b1);
  const key = (high >>> 0) * 2097152 + (low >>> 11);
  const young = youngCells.get(key);
  if (isCell(young, field, layer, i, j, k)) return young.pieces;
  let cell = oldCells.get(key);
  if (isCell(cell, field, layer, i, j, k)) oldCells.delete(key);
  else cell = { field, layer, i, j, k, pieces: makeCell(field, layer, i, j, k) };
  if (youngCells.size >= CELL_GENERATION) {
    oldCells = youngCells;
    youngCells = new Map();
  }
  youngCells.set(key, cell);
  return cell.pieces;
}
function makeCell(field: Field, li: number, i: number, j: number, k: number): readonly Piece[] {
  const layer = field.layers[li]!, c = layer.cell, half = (c * Math.sqrt(3)) / 2, center = field.center;
  const mx = (i + 0.5) * c, my = (j + 0.5) * c, mz = (k + 0.5) * c;
  if (Math.hypot(mx - center[0]!, my - center[1]!, mz - center[2]!) - half > field.bounds || gapAt(field, mx, my, mz) > half + fieldLayerRadius(field.kind, layer)) return NONE;
  const next = random((field.seed ^ Math.imul(li + 1, 0x9e3779b1) ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) >>> 0);
  const count = poisson(next, layer.density * c * c * c);
  const pieces: Piece[] = [];
  pieceLoop: for (let n = 0; n < count; n++) {
    const size = pieceRadius(next, layer.minRadius, layer.maxRadius), u = next();
    const position: Vec3 = [(i + next()) * c, (j + next()) * c, (k + next()) * c];
    const rotation = randomRotation(next), keep = next();
    const { model, radius } = pieceOf(field.kind, size, u);
    const piece: Piece = { id: `${field.id}:${li}:${i}:${j}:${k}:${n}`, model, position, rotation, radius };
    const solid = pieceSolid(field, piece) ? radius : 0;
    if (keep >= densityAt(field, position, solid)) continue;
    if (solid) {
      for (const out of field.keepOut) {
        const limit = out.radius + radius + 1;
        if (Math.abs(position[0] - out.center[0]) <= limit && Math.abs(position[1] - out.center[1]) <= limit && Math.abs(position[2] - out.center[2]) <= limit
          && distance(position, out.center) < out.radius + radius) continue pieceLoop;
      }
      for (const placed of pieces) if (distance(placed.position, position) < placed.radius + radius) continue pieceLoop;
    }
    pieces.push(piece);
  }
  return pieces.length ? pieces : NONE;
}
/** The cell of a layer's grid that `x` (one axis, m) falls in. */
const cellOf = (layer: FieldLayer, x: number) => Math.floor(x / layer.cell);
/** Resolved field geometry is immutable; cache its world-axis bounds, not the observer's much larger query cube. */
const AREA_BOXES = new WeakMap<Field, { min: Vec3; max: Vec3 }>();
function areaBox(field: Field) {
  let box = AREA_BOXES.get(field);
  if (box) return box;
  const min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0], area = field.area;
  for (let i = 0; i < 3; i++) {
    if (area.shape === "TUBE") {
      min[i] = Math.min(field.center[i]!, area.to[i]!) - area.radius;
      max[i] = Math.max(field.center[i]!, area.to[i]!) + area.radius;
    } else {
      const extent = area.shape === "BALL" ? area.radius * (i === 1 ? area.flatten : 1)
        : Math.abs(area.along[i]!) * area.length + Math.abs(area.across[i]!) * area.width + Math.abs(area.up[i]!) * area.thickness;
      min[i] = field.center[i]! - extent;
      max[i] = field.center[i]! + extent;
    }
  }
  box = { min, max };
  AREA_BOXES.set(field, box);
  return box;
}
/**
 * Visits every cell of layer `layer` of `field` within `reach` of `p` (a cell's whole cube: its pieces may stand up to
 * its largest radius outside it), with its pieces; empty and unreachable cells aside.
 */
export function fieldCells(field: Field, layer: number, p: readonly number[], reach: number, visit: (pieces: readonly Piece[], i: number, j: number, k: number) => void) {
  if (distance(p, field.center) - reach > field.bounds) return;
  const l = field.layers[layer]!, largest = fieldLayerRadius(field.kind, l), grow = reach + largest, box = areaBox(field);
  // Piece centres stay inside the area. Keep their boundary cells whole, including pieces reaching into the query.
  const x0 = Math.max(cellOf(l, p[0]! - grow), cellOf(l, box.min[0])), x1 = Math.min(cellOf(l, p[0]! + grow), cellOf(l, box.max[0]));
  const y0 = Math.max(cellOf(l, p[1]! - grow), cellOf(l, box.min[1])), y1 = Math.min(cellOf(l, p[1]! + grow), cellOf(l, box.max[1]));
  const z0 = Math.max(cellOf(l, p[2]! - grow), cellOf(l, box.min[2])), z1 = Math.min(cellOf(l, p[2]! + grow), cellOf(l, box.max[2]));
  const c = l.cell, half = (c * Math.sqrt(3)) / 2, px = p[0]!, py = p[1]!, pz = p[2]!;
  for (let i = x0; i <= x1; i++) {
    const mx = (i + 0.5) * c, gx = Math.max(0, Math.abs(px - mx) - c / 2);
    for (let j = y0; j <= y1; j++) {
      const my = (j + 0.5) * c, gy = Math.max(0, Math.abs(py - my) - c / 2);
      for (let k = z0; k <= z1; k++) {
        // Cells whose cube lies wholly beyond reach, or outside the field's area, are passed over without being made.
        const mz = (k + 0.5) * c;
        if (Math.hypot(gx, gy, Math.max(0, Math.abs(pz - mz) - c / 2)) > grow || gapAt(field, mx, my, mz) > half + largest) continue;
        const pieces = fieldCell(field, layer, i, j, k);
        if (pieces.length) visit(pieces, i, j, k);
      }
    }
  }
}
const NEAR_ROCKS: number[] = [];
let gathering = false;
const ascending = (a: number, b: number) => a - b;
/** Visits the solids of every collidable piece of `field` that may lie within `reach` of `p`, the `broken` named rocks aside. */
export function fieldColliders(field: Field, p: readonly number[], reach: number, broken: ReadonlySet<string>, visit: (collider: Collider) => void) {
  if (distance(p, field.center) - reach > field.bounds) return;
  if (field.kind === "DUST") return;
  const rocks = field.rocks, grid = ROCK_GRIDS.get(field);
  // The named rocks nearby, in their own order, from the grid; where it cannot serve (it does not hold them all, or a visit asks again) each rock is asked.
  if (grid && grid.rocks === rocks && grid.added === rocks.length && !gathering && grid.gather(p[0]!, p[1]!, p[2]!, reach + grid.largest + 1, NEAR_ROCKS)) {
    NEAR_ROCKS.sort(ascending);
    gathering = true;
    try {
      for (let n = 0; n < NEAR_ROCKS.length; n++) {
        const rock = rocks[NEAR_ROCKS[n]!]!;
        if (rock.radius >= GRAVEL && distance(p, rock.position) - rock.radius < reach && !broken.has(rock.id)) pieceColliders(rock, visit);
      }
    } finally { gathering = false; }
  } else {
    for (const rock of rocks) if (rock.radius >= GRAVEL && distance(p, rock.position) - rock.radius < reach && !broken.has(rock.id)) pieceColliders(rock, visit);
  }
  for (const [i, layer] of field.layers.entries()) {
    if (layer.maxRadius < GRAVEL) continue;
    fieldCells(field, i, p, reach, pieces => {
      for (const piece of pieces) if (piece.radius >= GRAVEL && distance(p, piece.position) - piece.radius < reach) pieceColliders(piece, visit);
    });
  }
}
