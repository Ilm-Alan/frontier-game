import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { glow } from "../core/paint";
import { compose, concat, transform, type MeshData, type Paint, type Part } from "../core/mesh";
import { loft, revolve } from "../core/shapes";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { block } from "../core/primitives";
import { FLAT_RANGE, RECIPES, type RecipeRef } from "../../src/shared/recipes";

type ShipSlot = "hull" | "cockpit" | "engines" | "wings";
interface ShipPartSpec {
  slot: ShipSlot; variant: string;
  build(rng: () => number): Part[];
  /** Where each other slot attaches, in this part's frame; the hull's sockets place the rest (generateShip). */
  sockets: Readonly<Partial<Record<ShipSlot, Mat4>>>;
  /** Anchors the part carries (the engines' nozzles), each with its bell's outer radius at the lip. */
  anchors?: readonly { position: Vec3; index: number; radius: number }[];
}

/**
 * The fixed swatches: a finish recipe in its palette ramp (over part of it, where the swatch painted only part), or an
 * owned painting (chrome, brass, canopy). No scheme changes them.
 */
const SWATCHES = {
  /** Glass canopies and windows seen from outside. */
  canopy: { recipe: "canopy" },
  graphite: { recipe: "matte", ramp: "graphite" },
  ochre: { recipe: "enamel", ramp: "ochre" },
  cyan: { recipe: "enamel", ramp: "cyan" },
  terracotta: { recipe: "enamel", ramp: "terracotta" },
  /** The homes' racing red upholstery. */
  crimson: { recipe: "enamel", ramp: "crimson" },
  /** The cabin's walls: the rooms' wall chalk. */
  chalk: { recipe: "matte", ramp: "chalk" },
  deck: { recipe: "matte", ramp: "deck" },
  slate: { recipe: "matte", ramp: "slate" },
  /** Polished chrome and brass (bands and fittings only), outside and in the homes. */
  chrome: { recipe: "chrome" },
  brass: { recipe: "brass" },
  /** Black rubber: grips, bellows, seals; the graphite ramp's darkest quarter. */
  rubber: { recipe: "rough", ramp: "graphite", range: [0, 0.25] },
  /** The cabins' wooden joinery. */
  wood: { recipe: "wood", ramp: "wood" },
  /** The cabins' warm enamel walls and ceilings (the armour's cream ramp). */
  cream: { recipe: "enamel", ramp: "armour" },
  /** The Pioneer's garden panels. */
  sage: { recipe: "matte", ramp: "sage" },
  /** Planter soil: wood's palette, never its varnish. */
  soil: { recipe: "matte", ramp: "wood" },

  arctic: { recipe: "matte", tint: "colour", color: "#D9DBDA", range: FLAT_RANGE },
} as const satisfies Readonly<Record<string, Omit<Paint, "family">>>;
export type ShipSwatch = keyof typeof SWATCHES;
/** The scheme colour a tinted piece takes. */
export type ShipTint = "primary" | "secondary" | "accent";
const SCHEME_TINT = { primary: "schemePrimary", secondary: "schemeSecondary", accent: "schemeAccent" } as const;
/** The ships' riveted plating, from the `hull` recipe that paints it. */
const HULL_PLATE = RECIPES.hull.plates!;
/**
 * Engine exhaust: the one light the hull carries, deep in each bell's throat. A held amber, well under white once the
 * emissive gain lifts it, so the bells keep their colour; Space draws the flame at the anchors.
 */
const EXHAUST = glow("exhaust");

// ---- paint ----------------------------------------------------------------------------------------------------

/**
 * A scheme colour or a fixed swatch, over a value range (0 dark … 1 light) of its ramp (the mesh's v), laid in `finish`
 * where the thing is made of another material than the swatch's own: a cabin's upholstery in leather, its cushions,
 * bedding and drapes in cloth, in the colour their home picks.
 */
export type ShipPaint = ({ tint: ShipTint; value?: readonly [number, number] } | { swatch: ShipSwatch; value?: readonly [number, number] }) & { finish?: ShipFinish };
/** The materials a ship paint may be laid in over its own (the soft furnishings'), and the recipe each paints with. */
const SHIP_FINISHES = { cloth: "cloth", leather: "matte" } as const;
export type ShipFinish = keyof typeof SHIP_FINISHES;
/** `paint` laid in `finish`: its colour and value, another material. */
export const laidIn = (paint: ShipPaint, finish: ShipFinish): ShipPaint => ({ ...paint, finish });
/**
 * The Paint a ShipPaint paints with (its value lives in the mesh's v): a scheme tint in enamel, or the `hull` recipe where
 * the piece is plated; a swatch as SWATCHES; either in its `finish` when it has one. Weapons paint as actors.
 */
export function shipPaint(paint: ShipPaint, plated = false, family: "trim" | "actor" = "trim"): Paint {
  if ("swatch" in paint) {
    const swatch: Omit<Paint, "family"> = SWATCHES[paint.swatch];
    if (!paint.finish) return { family, ...swatch };
    // Laid in another material: a ramp keeps its span, a colour leaves flat paint's range (FLAT_RANGE) with the flat paint.
    const { range, ...colour } = swatch;
    return { family, ...colour, ...(swatch.ramp && range && { range }), recipe: SHIP_FINISHES[paint.finish] };
  }
  return { family, recipe: paint.finish ? SHIP_FINISHES[paint.finish] : plated ? "hull" : "enamel", tint: SCHEME_TINT[paint.tint] };
}
/**
 * A home's big surface (its deck, walls, ceilings, wainscot): a field recipe, coloured by `color` where the recipe is
 * coloured by its paint (the boards, the home walls).
 */
export interface SurfacePaint { recipe: RecipeRef; color?: string }
/** The homes' paint-coloured surfaces: honey oak and walnut boards; cream, sage and fleet white walls. */
export const SURFACES = {
  oak: { recipe: "boards", color: "#9E6A40" },
  walnut: { recipe: "boards", color: "#6A3D27" },
  cream: { recipe: "home-wall", color: "#E8DCC3" },
  sage: { recipe: "home-wall", color: "#AAB19A" },
  fleetWhite: { recipe: "home-wall", color: "#C8CBCB" },
} as const satisfies Readonly<Record<string, SurfacePaint>>;
/** A big surface's paint as `family` (`tile` decks, `field` walls). */
export const surfacePaint = ({ recipe, color }: SurfacePaint, family: "tile" | "field"): Paint =>
  ({ family, recipe, ...(color && { tint: "colour" as const, color }) });
/**
 * Height span the painted value falls off over: the whole ship, never per part, so no ramp repeats panel by panel. The
 * Wayfarer's (and every fitting's that borrows the paint); a bigger hull spans its own (`HullDesign.span`).
 */
export const SHIP_SPAN: readonly [number, number] = [-2.9, 3.4];
/**
 * The keel's run (z, tail to nose) u follows, clamped to it: the Wayfarer's; a longer hull runs its own (`HullDesign.keel`).
 */
export const SHIP_KEEL: readonly [number, number] = [-11, 10.5];
/** Of a vertex's painted value, how much comes from its height (the rest from how far its normal faces up). */
const HEIGHT_SHARE = 0.45;

/**
 * Value UVs: u the vertex's place along the keel in metres (clamped to `keel`), v its value from its height in `span`
 * and how far its normal faces up (light on top, darker underneath), remapped through the paint's `value`.
 */
export function painted(mesh: MeshData, paint: ShipPaint, span: readonly [number, number] = SHIP_SPAN, keel: readonly [number, number] = SHIP_KEEL): MeshData {
  const count = mesh.positions.length / 3, uvs = new Float32Array(count * 2);
  const [lo, hi] = paint.value ?? [0, 1];
  for (let v = 0; v < count; v++) {
    const rise = Math.min(1, Math.max(0, (mesh.positions[v * 3 + 1]! - span[0]) / (span[1] - span[0])));
    const up = 0.5 + 0.5 * mesh.normals[v * 3 + 1]!;
    uvs[v * 2] = Math.min(keel[1], Math.max(keel[0], mesh.positions[v * 3 + 2]!));
    uvs[v * 2 + 1] = lo + (hi - lo) * (HEIGHT_SHARE * rise + (1 - HEIGHT_SHARE) * up);
  }
  return { ...mesh, uvs };
}

/**
 * Where a skin's vertex lies on the hull plating: its place `[u, v]` in the metres the ship is built at (the design's
 * lines times its scale), u along the keel and v round the section, from the grid's own corner.
 */
export type PlateMap = (position: Vec3) => Vec2;

/** `mesh` with its detail coordinates from `map`: metres to the plating's tiles, the grid's corner kept off the wrap. */
function plated(mesh: MeshData, map: PlateMap): MeshData {
  const count = mesh.positions.length / 3, detail = new Float32Array(count * 2), { tile, origin } = HULL_PLATE;
  for (let v = 0; v < count; v++) {
    const [along, round] = map([mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!]);
    detail[v * 2] = (along + origin[0]) / tile;
    detail[v * 2 + 1] = (round + origin[1]) / tile;
  }
  return { ...mesh, detail };
}

/**
 * Parts of value-UV'd pieces, one per paint (ShipPaint without its value, plated or not): each piece's paint as
 * `shipPaint`, its value already in its v.
 */
export function paintGroups(name: string, pieces: readonly (readonly [MeshData, ShipPaint, boolean?])[], family: "trim" | "actor" = "trim"): Part[] {
  const groups = new Map<string, { paint: Paint; meshes: MeshData[] }>();
  for (const [mesh, ship, plates] of pieces) {
    const paint = shipPaint(ship, !!plates && "tint" in ship, family), key = JSON.stringify(paint);
    const group = groups.get(key);
    if (group) group.meshes.push(mesh);
    else groups.set(key, { paint, meshes: [mesh] });
  }
  return [...groups.values()].map(({ paint, meshes }, k): Part => {
    const part = groups.size === 1 ? name : `${name}-${k}`;
    return { name: part, mesh: concat(meshes, part), paint, occludes: true, uvs: "value" };
  });
}

/**
 * The parts of ship pieces, each painted by its own paint (over `span` and `keel`, as `painted`), a piece with a
 * `PlateMap` plated (its tinted paint then the `hull` recipe): one part per paint (`paintGroups`).
 */
export function shipPart(
  name: string, pieces: readonly (readonly [Manifold | MeshData, ShipPaint, PlateMap?])[], span?: readonly [number, number], keel?: readonly [number, number],
  family: "trim" | "actor" = "trim",
): Part[] {
  return paintGroups(name, pieces.map(([piece, paint, plates]) => {
    const mesh = painted("positions" in piece ? piece : toMesh(piece), paint, span, keel);
    return [plates ? plated(mesh, plates) : mesh, paint, !!plates] as const;
  }), family);
}

/** The finishes every part shares. */
const CHROME: ShipPaint = { swatch: "chrome" };
const BRASS: ShipPaint = { swatch: "brass" };
const RUBBER: ShipPaint = { swatch: "rubber" };
/** The bells' and nozzles' dark heat-blued metal. */
const SOOT: ShipPaint = { swatch: "graphite", value: [0, 0.55] };

// ---- solids ---------------------------------------------------------------------------------------------------

/**
 * The hull's section: a rounded superellipse, half width `hw`, from `bottom` to `top`, widest at `waist` of its
 * height (the window band). The belly's exponent is the higher, so it flattens onto the cradle's saddles; the crown's
 * lower, so it rounds like a rocket's. `points` at equal arc length, so neighbouring facets turn well under the
 * normals' 30° crease and the hull shades as one smooth shell.
 */
const SECTION = { points: 40, waist: 0.58, crown: 2.5, belly: 3.2 } as const;
export function section(hw: number, bottom: number, top: number): Vec2[] {
  const { points, waist, crown, belly } = SECTION;
  const centre = bottom + (top - bottom) * waist, rise = top - centre, fall = centre - bottom;
  // Densely round the curve from the belly's centre, counter-clockwise seen from +z: the starboard (+x) side upward.
  const dense: Vec2[] = [];
  const samples = 720;
  for (let k = 0; k <= samples; k++) {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / samples, c = Math.cos(a), s = Math.sin(a), n = s >= 0 ? crown : belly;
    dense.push([hw * Math.sign(c) * Math.abs(c) ** (2 / n), centre + (s >= 0 ? rise : fall) * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  const run = [0];
  for (let k = 1; k < dense.length; k++) run.push(run[k - 1]! + Math.hypot(dense[k]![0] - dense[k - 1]![0], dense[k]![1] - dense[k - 1]![1]));
  const length = run[run.length - 1]!, out: Vec2[] = [];
  // Half a step off the belly's centre, so the section is symmetric about x = 0 point for point.
  for (let j = 0, k = 1; j < points; j++) {
    const at = ((j + 0.5) * length) / points;
    while (run[k]! < at) k++;
    const t = (at - run[k - 1]!) / (run[k]! - run[k - 1]!), [a, b] = [dense[k - 1]!, dense[k]!];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
/** Hull stations along the keel: z, half width, belly, crown. */
export type Station = readonly [z: number, hw: number, bottom: number, top: number];
/**
 * Closed loft of `section`s at `stations`, grown by `grow` metres all round (negative shrinks), its end caps too: a
 * grown skin's caps then stand clear of the body's, never in one plane with them (each paint is its own part).
 */
export function lofted(stations: readonly Station[], grow = 0): Manifold {
  const last = stations.length - 1;
  const mesh = loft(stations.map(([, hw, b, t]) => section(hw + grow, b - grow, t + grow)), stations.map(([z], k) => compose([0, 0, k === 0 ? z - grow : k === last ? z + grow : z])));
  return fromMesh(mesh);
}

/**
 * Stations every `step` metres through `keys` by monotone cubic interpolation (Fritsch–Carlson), so the hull's lines
 * run smooth along the keel without overshooting a key: no bulge, no ripple, the keys exactly where they were.
 */
function faired(keys: readonly Station[], step: number): Station[] {
  const zs = keys.map(([z]) => z), n = keys.length;
  const h = zs.slice(1).map((z, i) => z - zs[i]!);
  const channels = [1, 2, 3].map(c => {
    const y = keys.map(key => key[c]!), d = h.map((hi, i) => (y[i + 1]! - y[i]!) / hi);
    const m = y.map((_, i) => {
      if (i === 0) return d[0]!;
      if (i === n - 1) return d[n - 2]!;
      const [a, b] = [d[i - 1]!, d[i]!];
      if (a * b <= 0) return 0;
      const w1 = 2 * h[i]! + h[i - 1]!, w2 = h[i]! + 2 * h[i - 1]!;
      return (w1 + w2) / (w1 / a + w2 / b);
    });
    return { y, m };
  });
  const out: Station[] = [];
  for (let i = 0; i < n - 1; i++) {
    const count = Math.max(1, Math.ceil(h[i]! / step));
    for (let j = 0; j < count; j++) {
      const t = j / count, t2 = t * t, t3 = t2 * t;
      const [h00, h10, h01, h11] = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2];
      const [hw, bottom, top] = channels.map(({ y, m }) => h00 * y[i]! + h10 * h[i]! * m[i]! + h01 * y[i + 1]! + h11 * h[i]! * m[i + 1]!);
      out.push([zs[i]! + h[i]! * t, hw!, bottom!, top!]);
    }
  }
  out.push(keys[n - 1]!);
  return out;
}

/** A closed triangle mesh as a Manifold, its vertices welded at 0.1 mm (the loft splits them at creases and caps). */
function fromMesh(mesh: MeshData): Manifold {
  const { Manifold, Mesh } = manifold();
  const ids = new Map<string, number>(), remap = new Uint32Array(mesh.positions.length / 3), welded: number[] = [];
  for (let v = 0; v < remap.length; v++) {
    const p = [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!];
    const key = p.map(c => Math.round(c * 1e4)).join(",");
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, id = welded.length / 3); welded.push(...p); }
    remap[v] = id;
  }
  const triVerts = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < triVerts.length; i++) triVerts[i] = remap[mesh.indices[i]!]!;
  const solid = new Manifold(new Mesh({ numProp: 3, vertProperties: new Float32Array(welded), triVerts }));
  if (solid.status() !== "NoError") throw new Error(`fromMesh: ${solid.status()}`);
  return solid.asOriginal();
}

/** A solid of revolution about +z from (radius, z) pairs, wound either way. */
export function lathe(profile: readonly Vec2[], at: Vec3, segments = 24): Manifold {
  // revolve turns (radius, height) about +y and wants the profile counter-clockwise; lay +y onto +z.
  const area = profile.reduce((sum, [r, z], i) => { const [r1, z1] = profile[(i + 1) % profile.length]!; return sum + r * z1 - r1 * z; }, 0);
  return revolve(area < 0 ? [...profile].reverse() : [...profile], segments).rotate([90, 0, 0]).translate(at);
}

/** The convex hull of points. */
export const hullOf = (points: readonly Vec3[]) => manifold().Manifold.hull(points as Vec3[]);

/**
 * An airfoil's outline from its leading edge `lead` to its trailing edge `trail` (positions along the chord axis),
 * `thick` at its thickest, a rounded nose and a fine tail. `place(along, across)` puts each outline point in space.
 */
function airfoil(lead: number, trail: number, thick: number, place: (along: number, across: number) => Vec3, points = 12): Vec3[] {
  // A NACA four-digit thickness form, normalised to 1 at its thickest (x ≈ 0.3).
  const form = (x: number) => (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4) / 0.15;
  const out: Vec3[] = [];
  for (let k = 0; k <= points; k++) {
    const x = (1 - Math.cos((Math.PI * k) / points)) / 2, along = lead + (trail - lead) * x, half = (thick / 2) * Math.max(form(x), 0.04);
    out.push(place(along, half), place(along, -half));
  }
  return out;
}

// ---- a hull's design ------------------------------------------------------------------------------------------

/** An airfoil section of a fin: `r` out from its root along its span, its chord from `lead` to `trail` (z), `thick`. */
export interface Chord { r: number; lead: number; trail: number; thick: number }
/**
 * A fin standing out from `at` (x, y) at `angle` degrees from straight up (positive toward starboard, +x): its chords
 * root to tip (each neighbouring pair one convex panel, so the edges can curve), a chrome bullet on its tip when `pod`.
 */
interface Fin { at: readonly [number, number]; angle: number; chords: readonly Chord[]; pod: boolean }
/** A wing's airfoil section (both sides) at (x, y), its chord from `lead` to `trail` (z). */
interface WingChord { x: number; y: number; lead: number; trail: number; thick: number }
/**
 * An engine bell on its axis (x, y): a chrome collar (radius, z) closing the hull or pod onto it, ending aft; a flared
 * bell (throat to lip); the light a ring in the throat round a chrome plug, at `glow`.
 */
interface Bell { at: readonly [number, number]; collar: readonly Vec2[]; throat: Vec2; lip: Vec2; wall: number; glow: number }
/** A streamlined nacelle (radius, z): a chrome spinner, its pod, the scheme's band and chrome rings, and its bell. */
interface Nacelle { spinner: readonly Vec2[]; pod: readonly Vec2[]; band: readonly [number, number]; rings: readonly (readonly [number, number])[]; bell: Bell }
/**
 * A porthole through the hull's skin, its glass `r` round, centred at (z, y): on both sides, or on `side` alone (−1
 * port, +1 starboard). With `run` it is a picture window, a stadium `run` metres longer along the keel.
 */
export interface Porthole { z: number; y: number; r: number; run?: number; side?: -1 | 1 }
/**
 * The installed Heart's look: its housing on the crown aft (slots either side of the spine, from `z0`
 * forward, `pitch` apart, in a deck `half` wide from `floor` up), its ports low on each flank (centres z at height
 * `y`, glass radius `r`), and the Heart Stripe (flank pinstripes between heights `flank`, from the tail to `flankTo`;
 * a pair either side of the spine between `spine` offsets over `crown` z, from `crownFloor` up), `grow` proud.
 */
interface HeartLook {
  slots: { x: readonly [number, number]; z0: number; count: number; length: number; pitch: number; half: number; floor: number };
  ports: { z: readonly number[]; y: number; r: number; bezel: number };
  stripe: { flank: readonly [number, number]; flankTo: number; spine: readonly [number, number]; crown: readonly [number, number]; crownFloor: number; grow: number };
}

/**
 * A hull: everything its modules and its cabin are built from. Its cabin (./interior.ts) is the cavity inside these
 * lines, so the portholes and the hatch agree inside and out.
 */
export interface HullDesign {
  /** Its content/ships.ts id. */
  id: string;
  /** The part variants its modules are rooted as (content/ships.ts `parts`), and its Heart engines', if any. */
  variants: { hull: string; cockpit: string; engines: string; wings: string; heart?: string };
  /** The hull's lines, tail to nose: the keys the stations are faired through. */
  hull: readonly Station[];
  /** The canopy bubble over the forward hull, tail to nose: its lower half sits inside the hull. */
  canopy: readonly Station[];
  /**
 * The canopy's chrome frame: hoops across it at `hoops` (z), between `low` and `high` (y) and `half` either side, and
 * a ridge along its crown from `ridge` up.
   */
  frame: { hoops: readonly number[]; low: number; ridge: number; high: number; half: number };
  /**
 * Glass domes on the crown besides the canopy (tail to nose, their lower halves inside the hull), each in a chrome
 * sill with hoops at `hoops` (z): the cabin's cavity rises into them.
   */
  domes: readonly { stations: readonly Station[]; hoops: readonly number[] }[];
  /** Chrome bands round the hull at its section joints (z ranges), clear of the portholes and the hatch; the plates run between them. */
  bands: readonly (readonly [number, number])[];
  /**
 * The crown band (`CROWN`: its width is the same in metres on every hull), from the tail (`back`) to forward
 * (`front`), closing to a point at `point` under the canopy's back; with `gap`, a pair of racing stripes either side
 * of a spine `gap` metres half wide. It is cut from the skin above `floor` (y).
   */
  stripe: { back: number; front: number; point: number; floor: number; gap?: number };
  /** The speed flash through the window line (`FLASH`): its z from the tail to where it comes to a point at the nose. */
  flash: readonly [number, number];
  /** The crown's lamp and antenna, at these z along the keel. */
  crown: { lamp: number; antenna: number };
  /**
 * The two-tone break: graphite below `y` from the tail to `sweep`, then rising `rise` metres a metre to the nose,
 * so the belly colour runs up into the nose like a 1950s two-tone; a chrome spear `spear` tall rides the line.
   */
  break: { y: number; sweep: number; rise: number; spear: number };
  /** The chrome nose, about the nose's axis height `y`: (radius, z) from the hull's end to the point. */
  nose: { y: number; profile: readonly Vec2[] };
  bells: readonly Bell[];
  nacelles: readonly Nacelle[];
  /** The `wings` slot: fins, and planar wings (sections root to tip, each pair one panel) when there are any. */
  fins: readonly Fin[];
  wing: readonly WingChord[];
  /** Rubber-shod skids along the belly: `x` either side, between heights `y` and along `z`. */
  skids?: { x: number; y: readonly [number, number]; z: readonly [number, number] };
  windows: readonly Porthole[];
  /** The port hatch (−x side): z range, sill and head height. */
  hatch: { z: readonly [number, number]; bottom: number; head: number };
  /** The paint's height span and keel run (`painted`). */
  span: readonly [number, number];
  keel: readonly [number, number];
  heart?: HeartLook;
  /**
 * How much bigger than its lines the hull is built: every module scaled about the ship's origin once it is made, so
 * the lines, the livery and the paint's span and keel stay as drawn. It grows the hull toward its cabin's gameplay
 * scale without trying to contain it (the cabin is bigger on the inside); content/ships.ts
 * `flight.radius` and `keel` follow it.
   */
  scale: number;
  /**
 * Chrome speed whiskers along the nose's flanks (the streamliner's): a line at each height `y`, from `z[0]` to `z[1]`,
 * each lower one ending `stagger` metres shorter, so they fan back from the nose.
   */
  whiskers?: { z: readonly [number, number]; y: readonly number[]; stagger: number };
  /** The roundel on each flank, centred at (z, y): an accent disc in a primary ring (ROUNDEL). */
  roundel: { z: number; y: number };
}

// ---- the hull's lines -----------------------------------------------------------------------------------------

/** A hull's faired lines: its stations a quarter metre apart, its canopy's and its domes' a fifth, tail to nose. */
export interface Lines { hull: readonly Station[]; canopy: readonly Station[]; domes: readonly (readonly Station[])[] }
const lined = new WeakMap<HullDesign, Lines>();
function linesOf(design: HullDesign): Lines {
  let lines = lined.get(design);
  if (!lines) lined.set(design, lines = {
    hull: faired(design.hull, 0.25), canopy: faired(design.canopy, 0.2), domes: design.domes.map(dome => faired(dome.stations, 0.2)),
  });
  return lines;
}

/** The station of `stations` at `z`, along the faired lines. */
function stationAt(stations: readonly Station[], z: number): Station {
  const first = stations[0]!, last = stations[stations.length - 1]!;
  if (z <= first[0]) return [z, first[1], first[2], first[3]];
  if (z >= last[0]) return [z, last[1], last[2], last[3]];
  const i = stations.findIndex(([at]) => at >= z);
  const [a, b] = [stations[i - 1]!, stations[i]!];
  const t = (z - a[0]) / (b[0] - a[0]);
  return [z, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}

/**
 * A porthole's opening along x through its side (`window.side`: −1 port, +1 starboard; both when it has none): `depth`
 * long, `grow` wider than its glass, at `x` (0: centred, or the hull's centreline for one side).
 */
export function porthole(window: Porthole, depth: number, grow = 0, x = 0, segments = ROUND): Manifold {
  const { Manifold } = manifold();
  const r = window.r + grow, run = window.run ?? 0, reach = ((window.side ?? 0) * depth) / 2;
  const disc = (z: number) => Manifold.cylinder(depth, r, r, segments, true).rotate([0, 90, 0]).translate([x + reach, window.y, z]);
  return run ? Manifold.hull([disc(window.z - run / 2), disc(window.z + run / 2)]) : disc(window.z);
}

/** The two-tone line's height at `z`. */
const breakAt = (d: HullDesign, z: number) => d.break.y + Math.max(0, z - d.break.sweep) * d.break.rise;
/**
 * The livery's value plan: which part of each column's value run a surface paints, so the ship
 * reads by value at the chase camera before colour. A light hull, the secondary deep on the crown band, the flash and
 * the chevrons, the lightest primary for the painted light lines (the bands' pinstripes, the fins' chevrons).
 */
const LIVERY = { hull: [0.3, 1] as const, deep: [0, 0.3] as const, light: [0.95, 1] as const } as const;
/**
 * The Air Racer's lines, in metres as built, the same on every hull (the bigger hull shows more calm cream): the crown
 * band's half width at the tail and forward and its pinstripe's width, the speed flash's half height and pinstripe, the
 * wings' chevrons (their chord fractions, `across`: how far the strip reaches either side of the airfoil).
 */
const CROWN = { back: 0.62, front: 0.36, pinstripe: 0.06 } as const;
const FLASH = { half: 0.5, pinstripe: 0.06 } as const;
const CHEVRONS: readonly (readonly [number, number])[] = [[0.28, 0.4], [0.5, 0.62]];
/** Two offset rows of checks, large enough to stay graphic rather than read as surface noise. */
const CHEQUER = { rows: 2, cells: 12, inset: 0.002 } as const;
/** Smooth turned parts: segments round every lathe. */
const ROUND = 32;

/**
 * The hull's skin on the plate sheet (HULL_PLATE): u runs along the keel through the bays between the chrome bands, each
 * a whole number of plates long so the plates start square against a band, and v round the section from the belly's
 * centre, the same either side, so the rows meet under the crown band.
 */
function hullPlating(d: HullDesign): PlateMap {
  const stations = linesOf(d).hull, scale = d.scale, [plate] = HULL_PLATE.plate;
  const edges = [stations[0]![0], ...d.bands.flat(), stations[stations.length - 1]![0]];
  const bays: { z0: number; z1: number; u0: number; per: number }[] = [];
  for (let k = 0, u0 = 0; k < edges.length; k += 2) {
    const [z0, z1] = [edges[k]!, edges[k + 1]!], plates = Math.max(1, Math.round(((z1 - z0) * scale) / plate));
    bays.push({ z0, z1, u0, per: (plates * plate) / (z1 - z0) });
    u0 += plates * plate;
  }
  // Each section's outline and its arc length from the belly's centre to every point (half a step in, as the section is).
  const outlines = new Map<number, { ring: Vec2[]; arcs: number[]; length: number }>();
  const outlineAt = (z: number) => {
    const key = Math.round(z * 100);
    let outline = outlines.get(key);
    if (!outline) {
      const [, hw, bottom, top] = stationAt(stations, key / 100), ring = section(hw, bottom, top), n = ring.length;
      const edge = (j: number) => Math.hypot(ring[(j + 1) % n]![0] - ring[j]![0], ring[(j + 1) % n]![1] - ring[j]![1]);
      const arcs = [edge(n - 1) / 2];
      for (let j = 1; j < n; j++) arcs.push(arcs[j - 1]! + edge(j - 1));
      outlines.set(key, outline = { ring, arcs, length: arcs[n - 1]! + edge(n - 1) / 2 });
    }
    return outline;
  };
  return ([x, y, z]) => {
    let bay = bays[0]!;
    for (const b of bays) if (b.z0 <= z) bay = b;
    const { ring, arcs, length } = outlineAt(Math.min(stations[stations.length - 1]![0], Math.max(stations[0]![0], z)));
    let nearest = Infinity, arc = 0;
    for (let j = 0; j < ring.length; j++) {
      const [ax, ay] = ring[j]!, [bx, by] = ring[(j + 1) % ring.length]!, [ex, ey] = [bx - ax, by - ay];
      const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
      const gap = (x - ax - t * ex) ** 2 + (y - ay - t * ey) ** 2;
      if (gap < nearest) { nearest = gap; arc = arcs[j]! + t * Math.hypot(ex, ey); }
    }
    arc %= length;
    return [bay.u0 + Math.min(z - bay.z0, bay.z1 - bay.z0) * bay.per, Math.min(arc, length - arc) * scale];
  };
}

/** Turned pods: keel metres and cylindrical arc metres, measured from the underside of the nearest nacelle. */
function nacellePlating(d: HullDesign): PlateMap {
  const pods = d.nacelles.map(n => ({
    x: n.bell.at[0], y: n.bell.at[1], start: Math.min(...n.pod.map(([, z]) => z)),
    radius: Math.max(...n.pod.map(([r]) => r)),
  }));
  return ([x, y, z]) => {
    let pod = pods[0];
    if (!pod) throw new Error(`nacellePlating: ${d.id} has no nacelles`);
    let nearest = Infinity;
    for (const candidate of pods) {
      const distance = (x - candidate.x) ** 2 + (y - candidate.y) ** 2;
      if (distance < nearest) { nearest = distance; pod = candidate; }
    }
    const angle = Math.atan2(x - pod.x, pod.y - y);
    return [(z - pod.start) * d.scale, (angle < 0 ? angle + 2 * Math.PI : angle) * pod.radius * d.scale];
  };
}

/** The port flank's x at height `y` on `z`'s section (negative). */
function portAt(d: HullDesign, z: number, y: number): number {
  const [, hw, bottom, top] = stationAt(linesOf(d).hull, z), ring = section(hw, bottom, top);
  for (let j = 0; j < ring.length; j++) {
    const [ax, ay] = ring[j]!, [bx, by] = ring[(j + 1) % ring.length]!;
    if (ax < 0 && bx < 0 && (ay - y) * (by - y) <= 0 && ay !== by) return ax + ((bx - ax) * (y - ay)) / (by - ay);
  }
  throw new Error(`portAt: ${d.id}'s section at z ${z} has no port flank at y ${y}`);
}

/** The lamps' light: a nav lamp's red (port) and green (starboard), and the crown lamp's warm white, at their display values. */
const LAMPS = {
  port: glow("navPort"),
  starboard: glow("navStarboard"),
  crown: glow("runningWarm"),
} as const;

function hullPart(d: HullDesign): ShipPartSpec {
  return {
    slot: "hull", variant: d.variants.hull,
    sockets: { cockpit: compose([0, 0, 0]), engines: compose([0, 0, 0]), wings: compose([0, 0, 0]) },
    build() {
      const { Manifold } = manifold();
      const stations = linesOf(d).hull, plates = hullPlating(d), scale = d.scale;
      const body = lofted(stations);
      const skin = (grow: number, region: Manifold) => lofted(stations, grow).intersect(region);
      const [h0, h1] = d.hatch.z;
      const hatchGap = block([-3, -1.2, h0 - 0.12], [0, 1.2, h1 + 0.12], 0.01);
      const [tail, nose] = [stations[0]![0] - 0.5, stations[stations.length - 1]![0] + 0.5];
      const { y: breakY, sweep, spear: spearHeight } = d.break;
      // Two-tone: the hull split at the break line, the belly in graphite, a chrome spear along the line (broken by
      // the hatch). The region below the line is the union of its flat run's and its rise's, each convex.
      const below = (lift: number) => Manifold.union([
        hullOf([-3, 3].flatMap(x => [[x, -3, tail], [x, breakY + lift, tail], [x, -3, sweep], [x, breakY + lift, sweep]] as Vec3[])),
        hullOf([-3, 3].flatMap(x => [[x, -3, sweep], [x, breakY + lift, sweep], [x, -3, nose], [x, breakAt(d, nose) + lift, nose]] as Vec3[])),
      ]);
      const belowBreak = below(0);
      const upper = body.subtract(belowBreak), belly = body.intersect(belowBreak);
      const spear = skin(0.022, below(spearHeight / 2).subtract(below(-spearHeight / 2)).intersect(block([-3, -3, tail], [3, 3, nose - 1.4], 0.001))).subtract(hatchGap);
      // Portholes: dark glass flush in the skin, each in a thick chrome rim: the cabin's own openings, each through
      // its own side only.
      const panes = d.windows.map(window => skin(0.012, porthole(window, 6)));
      const rims = d.windows.map(window => skin(0.05, porthole(window, 6, 0.1)).subtract(porthole(window, 6)));
      const windowCuts = Manifold.union(d.windows.map(window => porthole(window, 6, 0.1)));
      // The crown band down the crown, from the tail collar forward, narrowing to a point under the canopy's back, over
      // a slightly wider band of the lightest primary: a painted light line along both its edges. With a `gap` it is a
      // pair of racing stripes either side of the spine, light lines along all four edges. Its width is in metres.
      const { back: backZ, front: frontZ, point, floor, gap } = d.stripe, [backHalf, frontHalf] = [CROWN.back / scale, CROWN.front / scale];
      const pin = CROWN.pinstripe / scale;
      const crownBand = (widen: number) => hullOf([1, -1].flatMap(s => [
        [s * (backHalf + widen), floor, backZ - widen], [s * (backHalf + widen), 3, backZ - widen], [s * (frontHalf + widen), floor, frontZ], [s * (frontHalf + widen), 3, frontZ],
      ] as Vec3[]).concat([[0, floor, point + 4 * widen], [0, 3, point + 4 * widen]]));
      const spine = (half: number) => block([-half, floor, tail], [half, 3, nose], 0.001);
      const crown = gap ? skin(0.027, crownBand(0).subtract(spine(gap / scale))) : skin(0.027, crownBand(0));
      const crownPin = gap ? skin(0.022, crownBand(pin).subtract(spine(gap / scale - pin))) : skin(0.022, crownBand(pin));
      // The speed flash through the window line on both flanks: full height to past the last window, then to a point
      // at the nose, broken by the hatch and the portholes, over a slightly wider pinstripe.
      const flashY = d.windows[0]!.y, flashHalf = FLASH.half / scale, flashPin = FLASH.pinstripe / scale;
      const [flashTail, flashTip] = d.flash, flashFull = Math.max(...d.windows.map(window => window.z + (window.run ?? 0) / 2)) + 0.5;
      const flashSolid = (widen: number) => hullOf([-4, 4].flatMap(x => [
        [x, flashY - flashHalf - widen, flashTail - widen], [x, flashY + flashHalf + widen, flashTail - widen], [x, flashY - flashHalf - widen, flashFull],
        [x, flashY + flashHalf + widen, flashFull], [x, flashY, flashTip + 4 * widen],
      ] as Vec3[]));
      // The flash stops a pinstripe short of the hatch's gap, so its light line borders the gap as it borders the rest.
      const flash = skin(0.014, flashSolid(0)).subtract(block([-3, -1.2 - flashPin, h0 - 0.12 - flashPin], [0, 1.2 + flashPin, h1 + 0.12 + flashPin], 0.01)).subtract(windowCuts);
      const flashLine = skin(0.01, flashSolid(flashPin)).subtract(hatchGap).subtract(windowCuts);
      // Chrome bands at the section joints, between which the plates run.
      const bands = Manifold.union(d.bands.map(([z0, z1]) => skin(0.03, block([-3, -2, z0], [3, 3, z1], 0.01))));
      // Only hulls with exposed runners add hardware below the pressure shell.
      const skid = d.skids;
      const skids = skid ? Manifold.union([-skid.x, skid.x].map(x =>
        block([x - 0.16, skid.y[0], skid.z[0]], [x + 0.16, skid.y[1], skid.z[1]], 0.08))) : null;
      // The roundel on each flank: the accent disc in its primary ring, over the flash.
      const roundelDisc = (radius: number) => Manifold.union([-1, 1].map(side => onFlank(d, side, Manifold.cylinder(3, radius, radius, ROUND * 2))));
      const disc = skin(ROUNDEL.proud, roundelDisc(roundelRadius(d) * (1 - ROUNDEL.ring)));
      const ring = skin(ROUNDEL.proud, roundelDisc(roundelRadius(d))).subtract(roundelDisc(roundelRadius(d) * (1 - ROUNDEL.ring)));
      // The port hatch: the hull skin proud of itself as a door leaf, in a chrome frame, with a brass handle and a
      // chrome step under it.
      const hatchOpening = block([-3, d.hatch.bottom, h0], [0, d.hatch.head, h1], 0.001);
      const hatchFrame = skin(0.045, block([-3, d.hatch.bottom - 0.09, h0 - 0.09], [0, d.hatch.head + 0.09, h1 + 0.09], 0.02)).subtract(hatchOpening);
      const hatchLeaf = skin(0.02, hatchOpening);
      const [, hatchHw] = stationAt(stations, (h0 + h1) / 2);
      const handle = block([-hatchHw - 0.1, 0.04, h1 - 0.24], [-hatchHw, 0.12, h1 - 0.1], 0.025);
      const [stepLow, stepHigh] = [d.hatch.bottom - 0.2, d.hatch.bottom - 0.11], stepX = portAt(d, (h0 + h1) / 2, (stepLow + stepHigh) / 2);
      const step = block([stepX - 0.16, stepLow, h0 + 0.12], [stepX + 0.08, stepHigh, h1 - 0.12], 0.025);
      const needle = lathe(d.nose.profile, [0, d.nose.y, 0], ROUND);
      const whiskers = (d.whiskers?.y ?? []).map((y, i) =>
        skin(0.03, block([-4, y - 0.025, d.whiskers!.z[0]], [4, y + 0.025, d.whiskers!.z[1] - i * d.whiskers!.stagger], 0.005)));
      // The crown's lamp (a chrome seat and a warm lens) and antenna (a base, a whip leaning aft, a ball on its tip),
      // standing on the crown's centreline.
      const crownAt = (z: number) => stationAt(stations, z)[3];
      const lampY = crownAt(d.crown.lamp), mastY = crownAt(d.crown.antenna), mast = 0.055 * (stations[stations.length - 1]![0] - stations[0]![0]);
      const lampSeat = Manifold.cylinder(0.08, 0.2, 0.16, 24).rotate([-90, 0, 0]).translate([0, lampY - 0.03, d.crown.lamp]);
      const lens = Manifold.sphere(0.14, 20).scale([1, 0.7, 1]).translate([0, lampY + 0.05, d.crown.lamp]);
      const whip = Manifold.union([
        Manifold.cylinder(0.12, 0.08, 0.05, 16).rotate([-90, 0, 0]).translate([0, mastY - 0.03, d.crown.antenna]),
        Manifold.cylinder(mast, 0.016, 0.007, 8).rotate([-100, 0, 0]).translate([0, mastY + 0.06, d.crown.antenna]),
        Manifold.sphere(0.034, 12).translate([0, mastY + 0.06 + mast * Math.sin((80 * Math.PI) / 180), d.crown.antenna - mast * Math.cos((80 * Math.PI) / 180)]),
      ]);
      return [
        ...shipPart("hull", [
          [upper, { tint: "primary", value: LIVERY.hull }, plates],
          [belly, { swatch: "graphite" }],
          [crown, { tint: "secondary", value: LIVERY.deep }, plates],
          [crownPin, { tint: "primary", value: LIVERY.light }, plates],
          [flash, { tint: "secondary", value: LIVERY.deep }, plates],
          [flashLine, { tint: "primary", value: LIVERY.light }, plates],
          ...(skids ? [[skids, RUBBER] as const] : []),
          [Manifold.union([bands, spear, needle, ...rims, hatchFrame, step, lampSeat, whip, ...whiskers]), CHROME],
          [disc, { tint: "accent" }],
          [ring, { tint: "primary", value: LIVERY.light }],
          [Manifold.union(panes), { swatch: "canopy", value: [0.1, 0.7] }],
          [hatchLeaf, { tint: "primary", value: [0.1, 0.75] }, plates],
          [handle, BRASS],
        ], d.span, d.keel),
        { name: "crown-lamp", mesh: toMesh(lens), paint: LAMPS.crown, occludes: false },
      ];
    },
  };
}

// ---- the roundel ----------------------------------------------------------------------------------------------

/** The roundel (every hull alike, in metres): its radius, the ring's share of it, and how far it stands proud of the skin (over the flash). */
const ROUNDEL = { radius: 0.62, ring: 0.12, proud: 0.03 } as const;
/** A hull's roundel radius in its own lines (they are scaled by `HullDesign.scale` once built). */
const roundelRadius = (d: HullDesign) => ROUNDEL.radius / d.scale;
/** `solid` built along +z from its plane, turned to stand out along x on `side` (−1 port, +1 starboard) at the roundel. */
const onFlank = (d: HullDesign, side: number, solid: Manifold) => solid.rotate([0, side * 90, 0]).translate([0, d.roundel.y, d.roundel.z]);

function cockpitPart(d: HullDesign): ShipPartSpec {
  return {
    slot: "cockpit", variant: d.variants.cockpit, sockets: {},
    build() {
      const { Manifold } = manifold();
      const { hull: stations, canopy: bubbleStations } = linesOf(d);
      const glass = lofted(bubbleStations), hull = lofted(stations);
      const canopy = glass.subtract(lofted(stations, -0.05));
      const bubble = lofted(bubbleStations, 0.03);
      const [back, front] = [bubbleStations[0]![0], bubbleStations[bubbleStations.length - 1]![0]];
      const { hoops, low, ridge, high, half } = d.frame;
      // The chrome frame: hoops across the glass where the cabin's own hoops stand, a ridge along its crown, and a sill
      // where the bubble meets the hull.
      const frame = Manifold.union([
        ...hoops.map(z => bubble.intersect(block([-half, low, z - 0.06], [half, high, z + 0.06], 0.005))),
        bubble.intersect(block([-0.06, ridge, back - 0.1], [0.06, high, front + 0.1], 0.005)),
        lofted(bubbleStations, 0.04).intersect(lofted(stations, 0.05)).subtract(hull),
      ]).subtract(lofted(stations, -0.05));
      // Each dome: its glass over the hull, in a chrome sill where it meets the hull, with hoops across it.
      const domes = linesOf(d).domes.flatMap((domeStations, i): [Manifold, ShipPaint][] => {
        const domeBubble = lofted(domeStations, 0.03);
        const domeFrame = Manifold.union([
          ...d.domes[i]!.hoops.map(z => domeBubble.intersect(block([-4, -4, z - 0.06], [4, 6, z + 0.06], 0.005))),
          lofted(domeStations, 0.04).intersect(lofted(stations, 0.05)).subtract(hull),
        ]).subtract(lofted(stations, -0.05));
        return [[lofted(domeStations).subtract(lofted(stations, -0.05)), { swatch: "canopy" }], [domeFrame, CHROME]];
      });
      return shipPart("cockpit", [[canopy, { swatch: "canopy" }], [frame, CHROME], ...domes], d.span, d.keel);
    },
  };
}

// ---- the engines ----------------------------------------------------------------------------------------------

/**
 * The installed Heart's light: one warm-white glow, hotter than the borrowed cell's exhaust, for the
 * core showing through the tail and for the exhaust it drives, so the upgrade adds no material.
 */
const HEART_EXHAUST = glow("exhaustHot");

/**
 * The Heart Stripe (the first flight's livery): the Heart's own light drawn down the ship, a pinstripe
 * along each flank over the two-tone line (broken by the hatch) and a pair either side of the crown's spine from the
 * Heart's housing forward to the canopy, which is what the chase camera sees. It stands proud of the skin and the
 * scheme's stripe, so it reads over any scheme. It is drawn in the Heart engines' own glow, and shown, burned down to
 * ochre, only while the owner has it fitted (ShipState.accentId): the pack keeps it apart as `heart-stripe`.
 */
function heartStripe(d: HullDesign, heart: HeartLook): MeshData {
  const { Manifold } = manifold();
  const stations = linesOf(d).hull, look = heart.stripe;
  const skin = (min: Vec3, max: Vec3) => lofted(stations, look.grow).intersect(block(min, max, 0.01));
  const [h0, h1] = d.hatch.z, [low, high] = look.flank, [inner, outer] = look.spine, [crown0, crown1] = look.crown;
  const flanks = skin([-3, low, stations[0]![0] + 0.4], [3, high, look.flankTo]).subtract(block([-3, -1, h0 - 0.12], [0, 1.2, h1 + 0.12], 0.01));
  const crown = Manifold.union([skin([-outer, look.crownFloor, crown0], [-inner, 3, crown1]), skin([inner, look.crownFloor, crown0], [outer, 3, crown1])]);
  return toMesh(Manifold.union([flanks, crown]));
}

/** A flared bell from `throat` to `lip` with walls `wall` thick, its rim rolled in chrome. */
function bell(throat: Vec2, lip: Vec2, wall: number, at: readonly [number, number]): { shell: Manifold; rim: Manifold } {
  const [r0, z0] = throat, [r1, z1] = lip, mid: Vec2 = [r0 + (r1 - r0) * 0.38, z0 + (z1 - z0) * 0.55];
  const outer = [[r0 + wall, z0 + 0.02], [mid[0] + wall, mid[1]], [r1 + wall, z1]] as Vec2[], inner = [[r1, z1], [mid[0], mid[1]], [r0, z0 + 0.02]] as Vec2[];
  const shell = lathe([...outer, ...inner], [at[0], at[1], 0], ROUND);
  const rim = lathe([[r1 - 0.01, z1 + 0.06], [r1 + wall + 0.03, z1 + 0.06], [r1 + wall + 0.03, z1 - 0.01], [r1 - 0.01, z1 - 0.01]], [at[0], at[1], 0], ROUND);
  return { shell, rim };
}

/**
 * The engines: the borrowed power cell's, or with `heart` the same engines with the Heart installed: its warm core
 * light through slots in a graphite housing on the crown and through ports in the flanks, a ring of it glowing where
 * each collar meets its bell (and round each nacelle's band), and a hotter exhaust. One `engine` anchor at each
 * bell's lip, where Space draws the flame.
 */
function enginesPart(d: HullDesign, heart: HeartLook | null): ShipPartSpec {
  const bells = [...d.nacelles.map(n => n.bell), ...d.bells];
  return {
    slot: "engines", variant: heart ? d.variants.heart! : d.variants.engines, sockets: {},
    anchors: bells.map((b, index) => ({ position: [b.at[0], b.at[1], b.lip[1]] as Vec3, index, radius: b.lip[0] + b.wall })),
    build() {
      const { Manifold } = manifold();
      const bodies: Manifold[] = [], chequerLight: Manifold[] = [], chequerDark: Manifold[] = [], housings: Manifold[] = [], chrome: Manifold[] = [], soot: Manifold[] = [], glows: MeshData[] = [];
      const turned = (profile: readonly Vec2[], [x, y]: readonly [number, number]) => lathe(profile, [x, y, 0], ROUND);
      const ring = (r0: number, r1: number, z0: number, z1: number, at: readonly [number, number]) => turned([[r0, z0], [r1, z0], [r1, z1], [r0, z1]], at);
      for (const n of d.nacelles) {
        const r = Math.max(...n.pod.map(([radius]) => radius)), at = n.bell.at;
        bodies.push(turned(n.pod, at));
        chrome.push(turned(n.spinner, at), ...n.rings.map(([z0, z1]) => ring(r - 0.2, r + 0.03, z0, z1, at)));
        // The dark cells sit proud of the light ring but inside each row's ends: no shared end planes.
        const [band0, band1] = n.band, rowLength = (band1 - band0) / CHEQUER.rows;
        chequerLight.push(ring(r - 0.2, r + 0.03, band0, band1, at));
        for (let row = 0; row < CHEQUER.rows; row++)
          for (let cell = row % 2; cell < CHEQUER.cells; cell += 2) {
            const a0 = (2 * Math.PI * cell) / CHEQUER.cells, a1 = (2 * Math.PI * (cell + 1)) / CHEQUER.cells;
            const z0 = band0 + row * rowLength + CHEQUER.inset, z1 = band0 + (row + 1) * rowLength - CHEQUER.inset;
            const wedge = hullOf([z0, z1].flatMap(z => [[at[0], at[1], z], ...[a0, a1].map(a => [at[0] + 3 * Math.sin(a), at[1] - 3 * Math.cos(a), z] as Vec3)] as Vec3[]));
            chequerDark.push(ring(r - 0.2, r + 0.034, z0, z1, at).intersect(wedge));
          }
        if (heart) {
          housings.push(ring(r - 0.2, r + 0.06, n.band[0] - 0.55, n.band[0] - 0.45, at), ring(r - 0.2, r + 0.06, n.band[1] + 0.45, n.band[1] + 0.55, at));
          glows.push(toMesh(ring(r - 0.2, r + 0.025, n.band[0] - 0.47, n.band[1] + 0.47, at)));
        }
      }
      for (const b of bells) {
        const { shell, rim } = bell(b.throat, b.lip, b.wall, b.at);
        // The light is a ring round a chrome plug, a spike reaching back into the bell; the throat behind it is soot.
        const [throat, aft] = [b.throat[0], b.collar.length ? b.collar[b.collar.length - 1]![1] : b.throat[1]];
        const plug = throat * 0.42, reach = b.glow - b.lip[1];
        chrome.push(rim, turned([[0, b.glow + 0.02], [plug, b.glow + 0.02], [plug * 0.72, b.glow - 0.3 * reach], [0, b.glow - 0.62 * reach]], b.at));
        soot.push(shell, ring(0, throat + 0.06, b.glow + 0.01, aft + 0.02, b.at));
        glows.push(toMesh(ring(plug - 0.02, throat - 0.01, b.glow - 0.03, b.glow, b.at)));
        if (b.collar.length) {
          chrome.push(turned(b.collar, b.at));
          // A ring of core light where the collar meets the bell.
          if (heart) glows.push(toMesh(ring(throat, Math.max(...b.collar.map(([radius]) => radius)) - 0.02, aft - 0.06, aft + 0.01, b.at)));
        }
      }
      if (heart) {
        // The Heart's housing on the crown: a graphite deck over the hull's skin, open in slots down either side of
        // the spine, with the core light a little below its face. And a port of it low on each flank.
        const stations = linesOf(d).hull, slotted = heart.slots;
        const skin = (grow: number, solid: Manifold) => lofted(stations, grow).intersect(solid);
        const deckLength = slotted.pitch * (slotted.count - 1) + slotted.length + 0.24;
        const deck = skin(0.05, block([-slotted.half, slotted.floor, slotted.z0 - 0.12], [slotted.half, 3, slotted.z0 - 0.12 + deckLength], 0.01));
        const slots = Manifold.union([-1, 1].flatMap(s => Array.from({ length: slotted.count }, (_, k) => {
          const z = slotted.z0 + k * slotted.pitch, [x0, x1] = slotted.x;
          return block([s < 0 ? -x1 : x0, slotted.floor, z], [s < 0 ? -x0 : x1, 3, z + slotted.length], 0.01);
        })));
        const { z: portZ, y, r, bezel } = heart.ports;
        const across = (radius: number, z: number) => Manifold.cylinder(6, radius, radius, 24, true).rotate([0, 90, 0]).translate([0, y, z]);
        const ports = Manifold.union(portZ.map(z => across(r, z)));
        const bezels = Manifold.union(portZ.map(z => skin(0.05, across(r + bezel, z)))).subtract(ports);
        housings.push(deck.subtract(slots));
        chrome.push(bezels);
        glows.push(toMesh(skin(0.025, slots)), toMesh(skin(0.02, ports)));
      }
      const pieces: [Manifold, ShipPaint, PlateMap?][] = [
        [Manifold.union(bodies), { tint: "primary" }, nacellePlating(d)],
        [Manifold.union(chequerLight), { tint: "primary", value: LIVERY.light }],
        [Manifold.union(chequerDark), { tint: "accent" }],
        [Manifold.union(housings), { swatch: "graphite" }],
        [Manifold.union(chrome), CHROME],
        [Manifold.union(soot), SOOT],
      ];
      return [
        ...shipPart("engines", pieces.filter(([solid]) => !solid.isEmpty()), d.span, d.keel),
        { name: "exhaust", mesh: concat(glows, "exhaust"), paint: heart ? HEART_EXHAUST : EXHAUST, occludes: false },
        ...(heart ? [{ name: "heart-stripe", mesh: heartStripe(d, heart), paint: HEART_EXHAUST, occludes: false, apart: true } as const] : []),
      ];
    },
  };
}

// ---- the fins and wings ---------------------------------------------------------------------------------------

/** A fin's outline points at `chord`, grown by `grow`. */
function finSection(fin: Fin, chord: Chord, grow: number): Vec3[] {
  const a = (fin.angle * Math.PI) / 180, [dx, dy] = [Math.sin(a), Math.cos(a)], [nx, ny] = [Math.cos(a), -Math.sin(a)];
  return airfoil(chord.lead, chord.trail, chord.thick + grow, (along, across) =>
    [fin.at[0] + chord.r * dx + across * nx, fin.at[1] + chord.r * dy + across * ny, along]);
}
/** The chrome bullet on a fin's tip, about the tip chord's line: (radius, z) from its nose to its tail. */
function finPod(fin: Fin): Manifold {
  const a = (fin.angle * Math.PI) / 180, { r, lead, trail } = fin.chords[fin.chords.length - 1]!;
  const z0 = lead + 0.45, z1 = trail - 0.4, len = z0 - z1;
  const profile: Vec2[] = [[0, z0], [0.08, z0 - 0.04 * len], [0.16, z0 - 0.14 * len], [0.21, z0 - 0.32 * len], [0.21, z0 - 0.72 * len], [0.15, z0 - 0.92 * len], [0, z1]];
  return lathe(profile, [fin.at[0] + r * Math.sin(a), fin.at[1] + r * Math.cos(a), 0], ROUND);
}

/**
 * The `wings` slot: the fins in the scheme's secondary with a chrome leading edge and a chrome bullet on each tip that
 * has one, and the design's planar wings (if any) in the primary with a chrome leading edge.
 */
function wingsPart(d: HullDesign): ShipPartSpec {
  return {
    slot: "wings", variant: d.variants.wings, sockets: {},
    build() {
      const { Manifold } = manifold();
      const fins: Manifold[] = [], planes: Manifold[] = [], finGraphics: Manifold[] = [], wingGraphics: Manifold[] = [], chrome: Manifold[] = [];
      const lamps: Part[] = [];
      const wingPlates: PlateMap = ([x, , z]) => [(z - d.keel[0]) * d.scale, (x + 10) * d.scale];
      for (const fin of d.fins) {
        fin.chords.slice(1).forEach((chord, k) => {
          const root = fin.chords[k]!;
          // A grown skin's outer ends stand their growth past the fin's own, so the two ends are never one plane (a
          // fin standing on a wing tip, r 0, has its root in the open too).
          const out = (grow: number): Chord => (k === fin.chords.length - 2 ? { ...chord, r: chord.r + grow } : chord);
          const base = (grow: number): Chord => (k === 0 && root.r === 0 ? { ...root, r: -grow } : root);
          fins.push(hullOf([...finSection(fin, root, 0), ...finSection(fin, chord, 0)]));
          chrome.push(hullOf([...finSection(fin, base(0.035), 0.035).slice(0, 8), ...finSection(fin, out(0.035), 0.035).slice(0, 8)]));
          const skin = hullOf([...finSection(fin, base(0.02), 0.02), ...finSection(fin, out(0.02), 0.02)]);
          const angle = (fin.angle * Math.PI) / 180, dx = Math.sin(angle), dy = Math.cos(angle), nx = Math.cos(angle), ny = -Math.sin(angle);
          for (const [start, end] of CHEVRONS) {
            const region = hullOf([base(0.02), out(0.02)].flatMap(c => [start, end].flatMap(t => [-1, 1].map(across => [
              fin.at[0] + c.r * dx + across * nx, fin.at[1] + c.r * dy + across * ny, c.lead + (c.trail - c.lead) * t,
            ] as Vec3))));
            finGraphics.push(skin.intersect(region));
          }
        });
        if (fin.pod) chrome.push(finPod(fin));
        // The Voyager has fins rather than planar wings: its two upper tips carry the navigation lamps.
        if (!d.wing.length && Math.cos(fin.angle * Math.PI / 180) > 0 && fin.angle !== 0) {
          const tip = fin.chords[fin.chords.length - 1]!, angle = fin.angle * Math.PI / 180;
          const position: Vec3 = [fin.at[0] + tip.r * Math.sin(angle), fin.at[1] + tip.r * Math.cos(angle), tip.lead - 0.1];
          chrome.push(Manifold.sphere(0.12, 16).translate(position));
          lamps.push({
            name: position[0] > 0 ? "port-lamp" : "starboard-lamp",
            mesh: toMesh(Manifold.sphere(0.085, 16).translate([position[0], position[1] + 0.09, position[2]])),
            paint: position[0] > 0 ? LAMPS.port : LAMPS.starboard, occludes: false,
          });
        }
      }
      for (const s of [-1, 1]) {
        const sectionOf = (spec: WingChord, grow: number) =>
          airfoil(spec.lead, spec.trail, spec.thick + grow, (along, across) => [s * spec.x, spec.y + across, along]);
        d.wing.slice(1).forEach((tip, k) => {
          const root = d.wing[k]!;
          const out = (grow: number): WingChord => (k === d.wing.length - 2 ? { ...tip, x: tip.x + grow } : tip);
          planes.push(hullOf([...sectionOf(root, 0), ...sectionOf(tip, 0)]));
          chrome.push(hullOf([...sectionOf(root, 0.03).slice(0, 8), ...sectionOf(out(0.03), 0.03).slice(0, 8)]));
          const skin = hullOf([...sectionOf(root, 0.02), ...sectionOf(out(0.02), 0.02)]);
          for (const [start, end] of CHEVRONS) {
            const region = hullOf([root, out(0.02)].flatMap(c => [start, end].flatMap(t => [-1, 1].map(across => [
              s * c.x, c.y + across, c.lead + (c.trail - c.lead) * t,
            ] as Vec3))));
            wingGraphics.push(skin.intersect(region));
          }
        });
        const tip = d.wing[d.wing.length - 1];
        if (tip) {
          const position: Vec3 = [s * tip.x, tip.y + tip.thick / 2 + 0.04, tip.lead + (tip.trail - tip.lead) * 0.2];
          chrome.push(Manifold.sphere(0.12, 16).scale([1, 0.5, 1]).translate(position));
          lamps.push({
            name: s > 0 ? "port-lamp" : "starboard-lamp",
            mesh: toMesh(Manifold.sphere(0.085, 16).scale([1, 0.6, 1]).translate([position[0], position[1] + 0.035, position[2]])),
            paint: s > 0 ? LAMPS.port : LAMPS.starboard, occludes: false,
          });
        }
      }
      const body = lofted(linesOf(d).hull);
      const pieces: [Manifold, ShipPaint, PlateMap?][] = [
        [Manifold.union(fins).subtract(body), { tint: "secondary", value: LIVERY.deep }],
        [Manifold.union(planes).subtract(body), { tint: "primary", value: LIVERY.hull }, wingPlates],
        [Manifold.union(finGraphics).subtract(body), { tint: "primary", value: LIVERY.light }],
        [Manifold.union(wingGraphics).subtract(body), { tint: "secondary", value: LIVERY.deep }, wingPlates],
        [Manifold.union(chrome).subtract(body), CHROME],
      ];
      return [...shipPart("wings", pieces.filter(([solid]) => !solid.isEmpty()), d.span, d.keel), ...lamps];
    },
  };
}

/**
 * A hull's modules: its hull, canopy, engines (and its Heart engines, if it has them) and wings, each scaled by the
 * design's `scale` about the ship's origin (its meshes, its anchors, and its sockets' offsets).
 */
export function shipParts(d: HullDesign): ShipPartSpec[] {
  const specs = [hullPart(d), cockpitPart(d), enginesPart(d, null), ...(d.heart ? [enginesPart(d, d.heart)] : []), wingsPart(d)];
  const s = d.scale, frame = compose([0, 0, 0], [0, 0, 0, 1], [s, s, s]);
  return specs.map((spec): ShipPartSpec => ({
    ...spec,
    build: rng => spec.build(rng).map(part => ({ ...part, mesh: transform(part.mesh, frame) })),
    sockets: Object.fromEntries(Object.entries(spec.sockets).map(([slot, m]) => [slot, m.map((v, i) => (i >= 12 && i < 15 ? v * s : v)) as Mat4])),
    anchors: spec.anchors?.map(({ position: [x, y, z], index, radius }) => ({ position: [x * s, y * s, z * s] as Vec3, index, radius: radius * s })),
  }));
}
