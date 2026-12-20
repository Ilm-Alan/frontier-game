// Authored room kit: reusable local room geometry, including its real furniture, dressing and curved glazed helms.
// The module builder supplies its layout explicitly; this file never reads a hull's default cabin.
import type { Manifold } from "manifold-3d";
import { coplanarOverlaps, type Body } from "../core/coplanar";
import { manifold, toMesh, withManifoldScope } from "../core/manifold";
import { compose, concat, transform, type AnchorSpec, type MeshData, type Part } from "../core/mesh";
import { fnv1a, rng } from "../core/random";
import { revolve } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { type CabinFurniture, type CabinLayout, type CabinRoom, type CabinViewport, type Facing } from "../../src/shared/content";
import { CABIN_DOOR_HEIGHT } from "../../src/shared/room-kit";
import { braidedRug, BRAIDS, decorPiece, painting, pennant, planterClimber, type Painting } from "./decor";
import { box, glowing, glowPart, pillow, post, prism, ring, rod, round, type Glow } from "./interiors/solids";
import { outline as roundedOutline, SCONCE_HEIGHT, WALL_DETAIL } from "./interiors/structure";
import { authoredSide, type DefaultFurnishing } from "./interiors/defaults";
import { hullOf, laidIn, shipPart, surfacePaint, type ShipPaint, type SurfacePaint } from "./parts";

/** A cabin as the pack holds it: its meshes and its anchors. */
export interface Cabin { parts: Part[]; anchors: AnchorSpec[] }

/**
 * A home's finishes (each hull's own, after its proto2 paint-overs): what every
 * surface of the kit is painted. The big surfaces (deck, walls, ceilings, wainscot) paint procedural recipes
 * (src/shared/recipes.ts), the boards and home walls in the paint's colour (parts.ts SURFACES); everything else is
 * clean ship-finish colour.
 */
export interface HomeFinish {
  /** The deck's paint (`tile`: boards or checks laid along the keel). */
  floor: SurfacePaint;
  /** The walls' and the ceilings' paints (`field`). */
  wall: SurfacePaint;
  ceiling: SurfacePaint;
  /** Skirting, cornice, door linings and architraves, window frames, glazing bars. */
  trim: ShipPaint;
  /** A panelled dado of `paint` (`field`) up to `height` m over the deck under a rail in trim. */
  wainscot?: { height: number; paint: SurfacePaint };
  /** Bands round the walls, (bottom, top) m over the deck. */
  stripes?: { bands: readonly (readonly [number, number])[]; paint: ShipPaint };
  /** Beams across the ceilings between the lamps. */
  beams?: ShipPaint;
  /** Joinery: beds, tables, shelves, wardrobes, door leaves. */
  wood: ShipPaint;
  /** Galley and locker cupboards. */
  cabinet: ShipPaint;
  /** Counter, desk and bar tops. */
  top: ShipPaint;
  /** Sofas, armchairs, seat pads, the helm seats, headboards. */
  upholstery: ShipPaint;
  /** Sheets, pillows, lamp shades. */
  linen: ShipPaint;
  /** Quilts, runners, throw cushions. */
  throw: ShipPaint;
  /** Curtains. */
  drapes: ShipPaint;
  /** Handles, rails, stools' posts, lamp rims, the pad's rim. */
  metal: ShipPaint;
  /** Planter troughs and the fountain's basin. */
  planter: ShipPaint;
}

/** A place on a room's wall: its `side` wall of room `room`, `at` along it (z on a side wall, x on an end wall). */
interface WallSpot { room: string; side: Facing; at: number }
/** The small things a home's surfaces carry: a stack of books, a vase of white flowers, a bowl of apples, a brass kettle, a mug, a gold cup. */
export type Prop = "BOOKS" | "FLOWERS" | "FRUIT" | "KETTLE" | "MUG" | "CUP";

/**
 * A home's dressing built into its walls (each hull's own, after its paint-overs): coves, sconces, curtains, panels and
 * pilasters. Its furniture and loose dressing are decor items, placed by the rooms' styles.
 */
export interface HomeDressing {
  /** Rooms with a cove: a warm strip along the head of each wall under the cornice. */
  coves?: readonly string[];
  /** Wall sconces, hung over the tallest piece a room takes (./interiors/structure.ts SCONCE_HEIGHT). */
  sconces?: readonly WallSpot[];
  /**
 * Curtains at the viewport whose span on the spot's wall holds `at`, drawn back clear of the glass, from a brass rod
 * over it down to `foot` m over the deck (the deck when none): a drape either side, or `only` the one at its `from`
 * or `to` end.
   */
  curtains?: readonly (WallSpot & { foot?: number; only?: "FROM" | "TO" })[];
  /** Panelled rooms (`panelling`): moulded frames over the dado, or battens between bays. */
  panels?: readonly { room: string; style: "FRAMES" | "BATTENS" }[];
  /** Chamfered rooms with a pilaster at each corner of their walls. */
  pilasters?: readonly string[];
}

/**
 * The frames round the doorways and viewports: how far each reaches across the wall's face, and how far the
 * door and viewport frames stand proud of it (past the dado rail, which stops against them). The walls and their
 * linings stop `buried` m in under a frame's outer edge: a wall cut to the opening alone puts its reveal in the
 * frame's own faces, which z-fight.
 */
const FRAME = { door: 0.1, viewport: 0.09, proud: 0.045, buried: 0.02 } as const;
/** Walls this thick stand outside each room's box; neighbouring rooms' boxes are two walls apart. */
const WALL = 0.1;
/** A glass room's ceiling ring, m in from its walls, round the vault's opening. */
const RIM = 0.5;

const GLASS = { family: "glass" } as const;
/**
 * The downlights: a lit disc `radius` m under the ceiling in a rim, each a brass-rimmed recessed downlight
 * (src/shared/fixtures.ts BRASS_DOWNLIGHT, the high one under a ceiling above `HIGH_CEILING` m) in a cone about
 * straight down: a pool on the deck and a scallop down the walls near it, the ceiling and the walls' heads left to the
 * lamps and the bounce (pools and a darker falloff, never an even wash). Lamps stand at least 1.4 m apart, so no two
 * merge into one fixture (build/core/lights.ts FIXTURE).
 */
const DOWNLIGHT = { radius: 0.11, rim: 0.16, pitch: 2.2 } as const;
const HIGH_CEILING = 4.5;
/** A lamp's shade (table, desk and floor lamps): warm linen lit from inside, its light out of its top and bottom. */
const SHADE: Glow = { name: "interior-shades-authored", kind: "SHADED_LAMP", occludes: true };
/** A wall sconce's tulip: its light off the wall it is mounted on. */
const TULIP: Glow = { name: "interior-practicals-authored", kind: "BRASS_SCONCE" };
/** A cove: a warm strip along the head of the walls under the cornice, washing the ceiling and the walls' heads. */
const COVE: Glow = { name: "interior-coves-authored", kind: "CORNICE_COVE" };
/** A display shelf's visible edge strip; the cabin's practical lamps light the displayed objects. */
const DISPLAY: Glow = { name: "cabin-display", glow: "displayEdge" };
/** A display case's cream-gold backing, shown directly behind its cups rather than lighting its narrow cavity. */
const BACKLIT: Glow = { name: "cabin-backlit", glow: "backlit" };

const SEAM: ShipPaint = { swatch: "graphite", value: [0.05, 0.3] };
const SCREEN: ShipPaint = { swatch: "cyan", value: [0.85, 1] };
const CONSOLE: ShipPaint = { swatch: "slate", value: [0.2, 0.8] };
const WATER: ShipPaint = { swatch: "cyan", value: [0.4, 0.85] };
const SOIL: ShipPaint = { swatch: "soil", value: [0, 0.15] };
const LEAVES: readonly ShipPaint[] = [{ swatch: "sage", value: [0.1, 0.55] }, { swatch: "sage", value: [0.4, 0.9] }];
const BUTTONS: readonly ShipPaint[] = [{ swatch: "ochre", value: [0.6, 1] }, { swatch: "terracotta", value: [0.5, 0.9] }, { swatch: "cyan", value: [0.6, 1] }];
const SPINES: readonly ShipPaint[] = [
  { swatch: "terracotta", value: [0.25, 0.8] }, { swatch: "slate", value: [0.3, 0.9] }, { swatch: "ochre", value: [0.3, 0.8] },
  { swatch: "cyan", value: [0.15, 0.55] }, { swatch: "sage", value: [0.2, 0.7] }, { swatch: "cream", value: [0.5, 0.9] },
];
/**
 * Trophies: painted gold, whatever a home's metal (polished brass read as dark brown silhouettes against a lit case's
 * back; the paint-overs' cups are bright gold).
 */
const GOLD: ShipPaint = { swatch: "ochre", value: [0.45, 1] };
/** A vase of flowers: the vase, the stems and leaves, the white petals; a bowl's apples. */
const VASE: ShipPaint = { swatch: "cream", value: [0.55, 0.95] };
const STEMS: ShipPaint = { swatch: "sage", value: [0.15, 0.6] };
const PETALS: ShipPaint = { swatch: "cream", value: [0.85, 1] };
const APPLES: ShipPaint = { swatch: "terracotta", value: [0.15, 0.5] };
/** Moulded wall panels: a bay about `bay` m wide, its moulding `width` wide and `proud` off the wall, `gap` in from what bounds it. */
const PANEL = { bay: 1.3, width: 0.035, proud: 0.014, gap: 0.16 } as const;
/**
 * A home's soft furnishings in their real materials, in the colours its finish picks: the upholstered shells of seats,
 * headboards and the bar's front in leather (their loose cushions in cloth, `laidIn` where they are built); linen,
 * throws and drapes in cloth.
 */
function furnished(f: HomeFinish): HomeFinish {
  return {
    ...f, upholstery: laidIn(f.upholstery, "leather"),
    linen: laidIn(f.linen, "cloth"), throw: laidIn(f.throw, "cloth"), drapes: laidIn(f.drapes, "cloth"),
  };
}

/** A solid and its finish: a ship paint, or a glow. */
type Piece = [Manifold, ShipPaint | Glow];

// ---- solids ---------------------------------------------------------------------------------------------------

/** A room's shared deck outline, grown `grow` m outward: rounded bow, chamfered octagon or rectangle. */
function outline({ box: [x0, z0, x1, z1], chamfer, bowRadius }: CabinRoom, grow: number): Vec2[] {
  if (bowRadius) return roundedOutline({ box: [x0, z0, x1, z1], bowRadius }, grow);
  const [a0, b0, a1, b1] = [x0 - grow, z0 - grow, x1 + grow, z1 + grow];
  const c = chamfer ? Math.min(chamfer + grow * (Math.SQRT2 - 1), (a1 - a0) / 2 - 0.01, (b1 - b0) / 2 - 0.01) : 0;
  return c > 0
    ? [[a0 + c, b0], [a1 - c, b0], [a1, b0 + c], [a1, b1 - c], [a1 - c, b1], [a0 + c, b1], [a0, b1 - c], [a0, b0 + c]]
    : [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
}

/** A band lining a room's walls from `y0` to `y1`, `proud` m off them. */
const lining = (room: CabinRoom, y0: number, y1: number, proud: number) =>
  prism(outline(room, 0.02), y0, y1).subtract(prism(outline(room, -proud), y0 - 1, y1 + 1));

/** The inward normal of a room's wall on `side`, as (x, z). */
const INWARD: Readonly<Record<Facing, Vec2>> = { PORT: [1, 0], STARBOARD: [-1, 0], FORE: [0, -1], AFT: [0, 1] };
/** The plane of a room's wall on `side`: its x for PORT and STARBOARD, its z for FORE and AFT. */
const planeOf = ({ box: [x0, z0, x1, z1] }: CabinRoom, side: Facing): number => ({ PORT: x0, STARBOARD: x1, AFT: z0, FORE: z1 })[side];

/**
 * A box against the wall on `side` (its plane at `at`): `u` along the wall (z for PORT and STARBOARD, x for FORE and
 * AFT), `y` up, `w` inward off the wall's face (negative into the wall).
 */
function onWall(side: Facing, at: number, u: readonly [number, number], y: readonly [number, number], w: readonly [number, number], bevel = 0.01): Manifold {
  const [nx, nz] = INWARD[side], across = side === "PORT" || side === "STARBOARD";
  const [p, q] = [at + (across ? nx : nz) * w[0], at + (across ? nx : nz) * w[1]].sort((a, b) => a - b) as [number, number];
  return across ? box([p, y[0], u[0]], [q, y[1], u[1]], bevel) : box([u[0], y[0], p], [u[1], y[1], q], bevel);
}

/** A cylinder through the wall on `side` (its plane at `at`), `r` round at (`u`, `y`), from `w0` to `w1` inward. */
function throughWall(side: Facing, at: number, u: number, y: number, r: number, w0: number, w1: number): Manifold {
  const [nx, nz] = INWARD[side], across = side === "PORT" || side === "STARBOARD", mid = at + (across ? nx : nz) * (w0 + w1) / 2;
  const disc = manifold().Manifold.cylinder(w1 - w0, r, r, 40, true);
  return across ? disc.rotate([0, 90, 0]).translate([mid, y, u]) : disc.translate([u, y, mid]);
}

// ---- the glass vault ------------------------------------------------------------------------------------------

/** How high a glass room's vault rises over its ceiling: its sides at 45°, a flat top at least 0.8 m across. */
function riseOf({ box: [x0, z0, x1, z1] }: CabinRoom): number {
  return Math.max(0.3, Math.min(1.2, (Math.min(x1 - x0, z1 - z0) - 2 * RIM) / 2 - 0.4));
}

/**
 * The vault over a glass room's opening, its 45° faces pushed `t` m inward (negative outward) and its foot `below` m
 * under the ceiling at `top`.
 */
function vault(room: CabinRoom, top: number, t: number, below: number): Manifold {
  const rise = riseOf(room);
  const foot = outline(room, -(RIM + t - below)).map(([x, z]): Vec3 => [x, top - below, z]);
  const crown = outline(room, -(RIM + rise)).map(([x, z]): Vec3 => [x, top + rise - t, z]);
  return hullOf([...foot, ...crown]);
}

// ---- furniture ------------------------------------------------------------------------------------------------

/** Degrees about +y that turn a piece's front (+z) to face `face`. */
const FRONT: Readonly<Record<Facing, number>> = { FORE: 0, STARBOARD: 90, AFT: 180, PORT: -90 };
export const OPPOSITE: Readonly<Record<Facing, Facing>> = { FORE: "AFT", AFT: "FORE", PORT: "STARBOARD", STARBOARD: "PORT" };

/** A piece's frame: its width (across its front), depth and height, its finishes, and where a local point stands. */
interface Fit {
  W: number; D: number; H: number; f: HomeFinish; rand: () => number;
  /** Whether a plant may grow at local (x, z): clear of the decor PLANT spots. */
  open(x: number, z: number): boolean;
}

/**
 * The way a piece's front faces: its `face`, but a desk's user faces it (the desk's front the other way); a piece
 * without one turns its long side out from the nearer of the walls behind it.
 */
export function frontOf(item: CabinFurniture, room: CabinRoom | undefined): Facing {
  if (item.face) return item.kind === "DESK" ? OPPOSITE[item.face] : item.face;
  const [x0, z0, x1, z1] = item.box;
  if (x1 - x0 >= z1 - z0) return !room || z0 - room.box[1] <= room.box[3] - z1 ? "FORE" : "AFT";
  return !room || x0 - room.box[0] <= room.box[2] - x1 ? "STARBOARD" : "PORT";
}

/** Books standing along a shelf at `y` from `x0` to `x1`, `depth` deep from `z0`, up to `tall` m, with a few gaps. */
function books(rand: () => number, x0: number, x1: number, y: number, z0: number, depth: number, tall: number): Piece[] {
  const { Manifold } = manifold(), out: Piece[] = [];
  let x = x0 + 0.02;
  while (x < x1 - 0.06) {
    if (rand() < 0.07) { x += 0.12 + rand() * 0.15; continue; }
    const width = 0.025 + rand() * 0.035, height = Math.min(tall, 0.17 + rand() * 0.12), deep = depth * (0.75 + rand() * 0.25);
    if (x + width > x1 - 0.02) break;
    out.push([Manifold.cube([width, height, deep]).translate([x, y, z0]), SPINES[Math.floor(rand() * SPINES.length)]!]);
    x += width + 0.003;
  }
  return out;
}

/** A leafy plant `size` m tall rooted at (x, y, z): blades fanning out and up round a heart, in two greens. */
function plant(fit: Fit, x: number, y: number, z: number, size: number): Piece[] {
  const out: Piece[] = [];
  const count = 7 + Math.floor(fit.rand() * 4);
  for (let k = 0; k < count; k++) {
    const turn = ((k + fit.rand() * 0.6) / count) * 2 * Math.PI, rise = 0.5 + fit.rand() * 0.7, reach = size * (0.7 + fit.rand() * 0.4);
    const [dx, dz] = [Math.cos(turn), Math.sin(turn)], [px, pz] = [-dz, dx];
    const along = (t: number, lift: number): Vec3 => [x + dx * reach * Math.cos(rise) * t, y + reach * Math.sin(rise) * t + lift, z + dz * reach * Math.cos(rise) * t];
    const blade = (t: number, half: number, lift: number): Vec3[] => {
      const [cx, cy, cz] = along(t, lift);
      return [[cx + px * half, cy, cz + pz * half], [cx - px * half, cy, cz - pz * half], [cx + px * half, cy + 0.012, cz + pz * half], [cx - px * half, cy + 0.012, cz - pz * half]];
    };
    out.push([hullOf([...blade(0, 0.015, 0), ...blade(0.5, 0.07 * size / 0.5, 0.04 * size), ...blade(1, 0.005, -0.08 * size)]), LEAVES[k % 2]!]);
  }
  out.push([manifold().Manifold.sphere(size * 0.22, 10).scale([1, 0.8, 1]).translate([x, y + size * 0.12, z]), LEAVES[0]!]);
  return out;
}

/** A gold cup's profile (radius, height) for a cup 0.2 m tall: a foot, a stem, a deep bowl with a rolled lip. */
const CUP: readonly Vec2[] = [[0, 0], [0.05, 0], [0.05, 0.015], [0.016, 0.03], [0.012, 0.08], [0.03, 0.1], [0.055, 0.14], [0.066, 0.19], [0.072, 0.2], [0.06, 0.2], [0, 0.11]];

/** Four legs `side` m square, `inset` m in from the corners of the W × D footprint, up to `y`. */
function legs(W: number, D: number, y: number, side: number, inset: number): Manifold[] {
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => {
    const cx = sx! * (W / 2 - inset - side / 2), cz = sz! * (D / 2 - inset - side / 2);
    return box([cx - side / 2, 0, cz - side / 2], [cx + side / 2, y, cz + side / 2], 0.008);
  });
}

/**
 * Wooden legs as `legs` lays them, each shod in a brass sabot 45 mm up its foot, 4 mm proud of it all round: the leg
 * stands a hair up inside its shoe so their soles never share the deck's plane.
 */
function shodLegs(f: HomeFinish, W: number, D: number, y: number, side: number, inset: number): Piece[] {
  return [
    ...legs(W, D, y - 0.003, side, inset).map((leg): Piece => [leg.translate([0, 0.003, 0]), f.wood]),
    ...legs(W, D, 0.045, side + 0.008, inset - 0.004).map((sabot): Piece => [sabot, f.metal]),
  ];
}

/** A table lamp's brass urn (radius, height) for the bedside size: a foot, a swelling body, a neck to the stem. */
const URN: readonly Vec2[] = [[0, 0], [0.072, 0], [0.072, 0.014], [0.05, 0.028], [0.078, 0.09], [0.07, 0.15], [0.03, 0.2], [0.022, 0.22], [0, 0.22]];

/** A table lamp standing at (x, y, z), `size` × the bedside one: a brass urn, a stem, a linen shade that glows. */
function tableLamp(f: HomeFinish, x: number, y: number, z: number, size = 1): Piece[] {
  const s = size, y0 = y + 0.27 * s, y1 = y + 0.46 * s;
  const shade = post(0.15 * s, y0, y1, x, z, 36, 0.1 * s).subtract(post(0.143 * s, y0 - 0.01, y1 + 0.01, x, z, 36, 0.093 * s));
  return [
    [revolve(URN.map(([r, h]): Vec2 => [r * s, h * s]), 28).translate([x, y, z]), f.metal],
    [post(0.009 * s, y + 0.21 * s, y0 + 0.07 * s, x, z, 10), f.metal],
    [shade, SHADE],
  ];
}

/** Pieces built facing +z with the wall's face at z 0, hung on the wall `side` (its plane at `at`) at `u` along it. */
function hung(pieces: readonly Piece[], side: Facing, at: number, u: number): Piece[] {
  const across = side === "PORT" || side === "STARBOARD", turn = FRONT[OPPOSITE[side]];
  return pieces.map(([solid, paint]): Piece => [solid.rotate([0, turn, 0]).translate(across ? [at, 0, u] : [u, 0, at]), paint]);
}

/** A wall sconce `y` m up, built on the wall (z 0, out +z): a brass plate, an arm out from it, a glowing tulip on it. */
function sconce(f: HomeFinish, y: number): Piece[] {
  const z = 0.15, y0 = y - 0.02, y1 = y + 0.13;
  return [
    [box([-0.045, y - 0.1, 0], [0.045, y + 0.08, 0.018], 0.008), f.metal],
    [box([-0.012, y - 0.07, 0.01], [0.012, y - 0.046, z], 0.008), f.metal],
    [post(0.028, y - 0.07, y0 + 0.01, 0, z, 16, 0.02), f.metal],
    [post(0.045, y0, y1, 0, z, 28, 0.08).subtract(post(0.04, y0 + 0.015, y1 + 0.01, 0, z, 28, 0.075)), TULIP],
  ];
}

/**
 * Open shelving W wide: sides, a back, `n` shelves with books on them (or `stock`'s), a crown when `crown`, and for a
 * display case (`lit`) a strip of it under each shelf's front edge and its back lit (BACKLIT).
 */
function shelving(fit: Fit, carcass: ShipPaint, crown: boolean, stock?: (y: number, tall: number) => Piece[], lit?: Glow): Piece[] {
  const { W, D, H, f } = fit, out: Piece[] = [];
  const top = crown ? H - 0.06 : H, n = Math.max(2, Math.floor(top / 0.42)), pitch = (top - 0.1) / n;
  out.push([box([-W / 2, 0, -D / 2], [-W / 2 + 0.035, top, D / 2]), carcass], [box([W / 2 - 0.035, 0, -D / 2], [W / 2, top, D / 2]), carcass]);
  out.push([box([-W / 2 + 0.03, 0, -D / 2], [W / 2 - 0.03, top, -D / 2 + 0.02], 0.005), carcass]);
  if (lit) out.push([box([-W / 2 + 0.035, 0.1, -D / 2 + 0.02], [W / 2 - 0.035, top - 0.03, -D / 2 + 0.026], 0.002), BACKLIT]);
  // The bottom shelf over a dark kick set back under its front, as cabinetmakers build a case off the deck.
  out.push([box([-W / 2 + 0.03, 0.07, -D / 2 + 0.02], [W / 2 - 0.03, 0.1, D / 2 - 0.02], 0.01), carcass]);
  out.push([box([-W / 2 + 0.035, 0.002, -D / 2 + 0.025], [W / 2 - 0.035, 0.07, D / 2 - 0.06], 0.004), SEAM]);
  for (let k = 1; k <= n; k++) {
    const y = 0.1 + k * pitch;
    out.push([box([-W / 2 + 0.03, y - 0.03, -D / 2 + 0.02], [W / 2 - 0.03, y, D / 2 - 0.005], 0.006), carcass]);
    if (lit) out.push([box([-W / 2 + 0.06, y - 0.042, D / 2 - 0.075], [W / 2 - 0.06, y - 0.03, D / 2 - 0.045], 0.003), lit]);
  }
  for (let k = 0; k < n; k++) {
    const y = 0.1 + k * pitch, tall = pitch - 0.07;
    out.push(...(stock ? stock(y, tall) : books(fit.rand, -W / 2 + 0.035, W / 2 - 0.035, y, -D / 2 + 0.03, D - 0.06, tall)));
  }
  if (crown) out.push([box([-W / 2 - 0.02, top, -D / 2], [W / 2 + 0.02, H, D / 2 + 0.02], 0.015), f.trim]);
  return out;
}

/** Cupboard doors across a front at z `front` from `y0` to `y1`: their seams and a handle on each. */
function doors(W: number, front: number, y0: number, y1: number, width: number, handleY: number, metal: ShipPaint): Piece[] {
  const n = Math.max(1, Math.round(W / width)), out: Piece[] = [];
  for (let k = 1; k < n; k++) {
    const x = -W / 2 + (k * W) / n;
    out.push([box([x - 0.006, y0, front - 0.004], [x + 0.006, y1, front + 0.006], 0.002), SEAM]);
  }
  for (let k = 0; k < n; k++) {
    const x = -W / 2 + ((k + 0.5) * W) / n;
    out.push([box([x - 0.07, handleY - 0.012, front], [x + 0.07, handleY + 0.012, front + 0.03], 0.006), metal]);
  }
  return out;
}

/**
 * A seat: plinth, base, back and arms, cushions on the seat and against the back (none of them: a bench), `pillows`
 * throw cushions against the back, patterned and plain by turns, and a throw: a sofa's or bench's (`SEAT`) striped
 * linen folded over the seat by the right arm and down its front, an armchair's (`ARM`) cloth draped over its right
 * arm, banded in linen.
 */
function seat(fit: Fit, arms: boolean, backed: boolean, pillows: number, blanket?: "SEAT" | "ARM"): Piece[] {
  const { W, D, H, f } = fit, arm = arms ? Math.min(0.17, W * 0.18) : 0, back = backed ? 0.22 : 0, seatTop = backed ? 0.44 : H;
  const armTop = Math.min(H, 0.64);
  const out: Piece[] = [[box([-W / 2 + 0.02, 0, -D / 2 + 0.02], [W / 2 - 0.02, 0.1, D / 2 - 0.02]), f.metal]];
  // The wooden frame under the cushions, set in a hair from the leather's faces so none shares its plane.
  out.push([box([-W / 2 + 0.008, 0.1, -D / 2 + 0.008], [W / 2 - 0.008, seatTop - 0.12, D / 2 - 0.012], 0.02), f.wood]);
  if (backed) out.push([box([-W / 2, 0.2, -D / 2], [W / 2, H, -D / 2 + back], 0.06), f.upholstery]);
  if (arms) for (const s of [-1, 1]) out.push([box([s < 0 ? -W / 2 : W / 2 - arm, 0.2, -D / 2], [s < 0 ? -W / 2 + arm : W / 2, armTop, D / 2], 0.05), f.upholstery]);
  const inner = W - 2 * arm, n = Math.max(1, Math.round(inner / 0.75)), cushion = laidIn(f.upholstery, "cloth");
  for (let k = 0; k < n; k++) {
    const x0 = -W / 2 + arm + (k * inner) / n, x1 = x0 + inner / n;
    out.push([box([x0 + 0.008, seatTop - 0.13, -D / 2 + back], [x1 - 0.008, seatTop, D / 2 - 0.02], 0.05), cushion]);
    if (backed) out.push([box([x0 + 0.012, seatTop, -D / 2 + back - 0.02], [x1 - 0.012, H - 0.05, -D / 2 + back + 0.13], 0.06), cushion]);
  }
  for (let k = 0; k < pillows; k++) {
    const s = k % 2 ? -1 : 1, x = s * (W / 2 - arm - 0.26 - (k >> 1) * 0.36), lean = k % 2 ? 8 : -6;
    const cushion = box([-0.21, -0.17, -0.075], [0.21, 0.17, 0.075], 0.06).rotate([-14, lean, 0]).translate([x, seatTop + 0.15, -D / 2 + back + 0.13]);
    out.push([cushion, k % 2 ? f.linen : f.throw]);
    // The patterned one's motif: a band of the other cloth across its face.
    if (k % 2 === 0) out.push([box([-0.212, -0.04, -0.077], [0.212, 0.04, 0.077], 0.01).rotate([-14, lean, 0]).translate([x, seatTop + 0.15, -D / 2 + back + 0.13]), f.linen]);
  }
  if (blanket === "SEAT") {
    // Folded over the seat by the right arm, down its front to above the plinth; three stripes across it.
    const x0 = W / 2 - arm - 0.62, x1 = W / 2 - arm - 0.14, z0 = -D / 2 + back + 0.08, top = seatTop + 0.025;
    out.push([box([x0, seatTop - 0.01, z0], [x1, top, D / 2 + 0.012], 0.012), f.linen], [box([x0, 0.16, D / 2 - 0.004], [x1, top, D / 2 + 0.014], 0.008), f.linen]);
    for (const at of [0.12, 0.22, 0.32]) out.push([box([x0 + at, seatTop - 0.008, z0 + 0.01], [x0 + at + 0.035, top + 0.003, D / 2 + 0.017], 0.004), f.throw], [box([x0 + at, 0.17, D / 2 - 0.002], [x0 + at + 0.035, top + 0.003, D / 2 + 0.017], 0.004), f.throw]);
  }
  if (blanket === "ARM") {
    // Over the arm's top and down both its faces, a hand's breadth fore of the arm's middle; two linen bands across,
    // standing `proud` off the throw on every face so none lies in the throw's.
    const drape = (z0: number, z1: number, proud: number): Manifold[] => [
      box([W / 2 - arm - 0.012 - proud, armTop - 0.01 - proud, z0], [W / 2 + 0.012 + proud, armTop + 0.022 + proud, z1], 0.01),
      box([W / 2 - 0.002 - proud, 0.24 - proud, z0], [W / 2 + 0.014 + proud, armTop + 0.02 + proud, z1], 0.006),
      box([W / 2 - arm - 0.014 - proud, seatTop - 0.02 - proud, z0], [W / 2 - arm + 0.002 + proud, armTop + 0.02 + proud, z1], 0.006),
    ];
    out.push(...drape(-0.16, 0.26, 0).map((solid): Piece => [solid, f.throw]));
    for (const z of [-0.09, 0.15]) out.push(...drape(z, z + 0.035, 0.004).map((solid): Piece => [solid, f.linen]));
  }
  return out;
}

/** One piece of furniture in its own frame: its front +z, its footprint centred on the origin, the deck at y 0. */
function piece(kind: CabinFurniture["kind"], fit: Fit): Piece[] {
  const { W, D, H, f } = fit;
  switch (kind) {
    case "BED": {
      // The paint-overs' made bed: a cream duvet over the mattress, hanging over its sides and turned down at the head;
      // a throw folded across the foot (a quarter of the bed at most, so the duvet reads), banded in linen; two pillows
      // propped against the headboard, a cushion of the throw's cloth before each, an accent cushion in the middle.
      const hb = 0.08, head = -D / 2 + hb, n = W >= 1.3 ? 2 : 1, foot = Math.min(0.48, D * 0.22), out: Piece[] = [
        [box([-W / 2 + 0.06, 0, head + 0.06], [W / 2 - 0.06, 0.07, D / 2 - 0.06]), SEAM],
        [box([-W / 2, 0.07, head], [W / 2, 0.28, D / 2], 0.03), f.wood],
        [box([-W / 2 + 0.04, 0.28, head + 0.02], [W / 2 - 0.04, H, D / 2 - 0.03], 0.06), f.linen],
        [box([-W / 2 - 0.012, H - 0.17, head + 0.52], [W / 2 + 0.012, H + 0.06, D / 2 + 0.012], 0.05), f.linen],
        [box([-W / 2 - 0.006, H - 0.03, head + 0.42], [W / 2 + 0.006, H + 0.09, head + 0.64], 0.045), f.linen],
        [box([-W / 2 - 0.022, H - 0.2, D / 2 - foot], [W / 2 + 0.022, H + 0.08, D / 2 + 0.024], 0.025), f.throw],
        [box([-W / 2, 0, -D / 2], [W / 2, H + 0.65, head], 0.03), f.wood],
        [box([-W / 2 + 0.09, H + 0.06, head - 0.01], [W / 2 - 0.09, H + 0.55, head + 0.05], 0.03), f.upholstery],
      ];
      for (const [z, w] of [[D / 2 - foot + 0.06, 0.035], [D / 2 - foot / 2 - 0.01, 0.02], [D / 2 - 0.1, 0.035]] as const)
        out.push([box([-W / 2 - 0.025, H - 0.19, z], [W / 2 + 0.025, H + 0.083, z + w], 0.004), f.linen]);
      for (let k = 0; k < n; k++) {
        const w = (W - 0.2) / n, x = -W / 2 + 0.1 + (k + 0.5) * w;
        out.push([box([-w / 2 + 0.03, -0.2, -0.07], [w / 2 - 0.03, 0.2, 0.07], 0.065).rotate([-16, 0, 0]).translate([x, H + 0.2, head + 0.13]), f.linen]);
        out.push([box([-w / 2 + 0.08, -0.16, -0.06], [w / 2 - 0.08, 0.16, 0.06], 0.055).rotate([-22, 0, 0]).translate([x, H + 0.15, head + 0.27]), f.throw]);
      }
      out.push([box([-0.2, -0.13, -0.055], [0.2, 0.13, 0.055], 0.05).rotate([-26, 0, 0]).translate([0, H + 0.13, head + 0.4]), f.linen]);
      out.push([box([-0.202, -0.035, -0.057], [0.202, 0.035, 0.057], 0.01).rotate([-26, 0, 0]).translate([0, H + 0.13, head + 0.4]), f.throw]);
      return out;
    }
    case "NIGHTSTAND": case "SIDEBOARD": {
      const plinth = kind === "SIDEBOARD" ? 0.14 : 0.1;
      return [
        ...legs(W, D, plinth + 0.02, 0.04, 0.02).map((leg): Piece => [leg, f.wood]),
        [box([-W / 2 + 0.01, plinth, -D / 2], [W / 2 - 0.01, H - 0.03, D / 2 - 0.01]), f.wood],
        [box([-W / 2, H - 0.03, -D / 2], [W / 2, H, D / 2 + 0.01], 0.01), kind === "SIDEBOARD" ? f.top : f.wood],
        [box([-W / 2 + 0.03, H - 0.18, D / 2 - 0.014], [W / 2 - 0.03, H - 0.165, D / 2 + 0.002], 0.003), SEAM],
        ...doors(W, D / 2 - 0.01, plinth + 0.04, H - 0.2, 0.55, H - 0.11, f.metal),
        // The bedside lamp; a sideboard's at its end.
        ...tableLamp(f, kind === "SIDEBOARD" ? W / 2 - 0.3 : 0, H, -0.03),
      ];
    }
    case "PARTITION": return shelving(fit, f.wood, false);
    case "SHELF": return shelving(fit, f.wood, false);
    case "BOOKCASE": return shelving(fit, f.wood, true);
    case "TROPHY_WALL": return shelving(fit, f.cabinet, true, (y, tall) => {
      // Gold cups, a shelf full: big ones and small by turns.
      const out: Piece[] = [], n = Math.max(1, Math.floor((W - 0.1) / 0.3));
      for (let k = 0; k < n; k++) {
        const x = -W / 2 + 0.05 + ((k + 0.5) * (W - 0.1)) / n, height = Math.min(tall - 0.03, (k % 2 ? 0.22 : 0.3) + fit.rand() * 0.06);
        out.push([revolve(CUP.map(([r, h]) => [r * height / 0.2, h * height / 0.2] as Vec2), 24).translate([x, y, -0.02]), GOLD]);
      }
      return out;
    }, DISPLAY);
    case "WARDROBE": case "LOCKER": {
      const face = kind === "LOCKER" ? f.cabinet : f.wood, n = W > 0.9 ? 2 : 1, out: Piece[] = [
        [box([-W / 2 + 0.03, 0, -D / 2 + 0.03], [W / 2 - 0.03, 0.08, D / 2 - 0.06]), SEAM],
        [box([-W / 2, 0.08, -D / 2], [W / 2, H - 0.06, D / 2 - 0.03]), face],
        [box([-W / 2 - 0.02, H - 0.06, -D / 2], [W / 2 + 0.02, H, D / 2 + 0.01], 0.015), f.trim],
      ];
      for (let k = 0; k < n; k++) {
        const x0 = -W / 2 + (k * W) / n, x1 = x0 + W / n, inner = kind === "LOCKER" ? 0.08 : 0.1;
        out.push([box([x0 + 0.015, 0.12, D / 2 - 0.04], [x1 - 0.015, H - 0.1, D / 2], 0.01), face]);
        if (kind === "WARDROBE") out.push([box([x0 + inner, 0.32, D / 2 - 0.01], [x1 - inner, H - 0.32, D / 2 + 0.012], 0.01), face]);
        else for (let v = 0; v < 4; v++) out.push([box([x0 + inner, H - 0.42 - v * 0.06, D / 2 - 0.005], [x1 - inner, H - 0.4 - v * 0.06, D / 2 + 0.006], 0.003), SEAM]);
        const hx = n === 2 ? (k ? x0 + 0.06 : x1 - 0.06) : x1 - 0.08;
        out.push([box([hx - 0.012, H * 0.45, D / 2], [hx + 0.012, H * 0.45 + 0.24, D / 2 + 0.035], 0.006), f.metal]);
      }
      return out;
    }
    case "SOFA": return seat(fit, true, true, 3, "SEAT");
    case "ARMCHAIR": return seat(fit, true, true, 1, "ARM");
    case "BENCH": return seat(fit, false, false, 1, "SEAT");
    case "WINDOW_SEAT": return seat(fit, false, false, 0).concat([-W / 2 + 0.08, W / 2 - 0.5].map((x, k): Piece =>
      [box([x, H - 0.02, -D / 2 + 0.03], [x + 0.42, H + 0.3, -D / 2 + 0.18], 0.06), k ? f.linen : f.throw]));
    case "CHAIR": return [
      ...shodLegs(f, W, D, 0.42, 0.04, 0.02),
      [box([-W / 2, 0.4, -D / 2], [W / 2, 0.46, D / 2]), f.wood],
      [box([-W / 2 + 0.02, 0.46, -D / 2 + 0.05], [W / 2 - 0.02, 0.5, D / 2 - 0.02]), laidIn(f.upholstery, "cloth")],
      ...[-1, 1].map((s): Piece => [box([s < 0 ? -W / 2 : W / 2 - 0.045, 0.46, -D / 2], [s < 0 ? -W / 2 + 0.045 : W / 2, H, -D / 2 + 0.045], 0.01), f.wood]),
      [box([-W / 2 + 0.045, 0.6, -D / 2 + 0.005], [W / 2 - 0.045, H - 0.03, -D / 2 + 0.045], 0.01), f.upholstery],
    ];
    case "STOOL": {
      // A chrome column and foot ring, a wooden seat pan, the leather cushion on it.
      const r = Math.min(W, D) / 2;
      return [
        [post(r * 0.8, 0, 0.03), f.metal], [post(0.03, 0.03, H - 0.07, 0, 0, 12), f.metal],
        [ring(r * 0.62, r * 0.7, 0.26, 0.285), f.metal], [post(r * 0.9, H - 0.07, H - 0.045, 0, 0, 24), f.wood],
        [post(r, H - 0.045, H, 0, 0, 24, r * 0.94), f.upholstery],
      ];
    }
    case "COFFEE_TABLE": case "TABLE": case "DESK": {
      const top = kind === "DESK" ? f.top : f.wood, out: Piece[] = [[box([-W / 2, H - 0.05, -D / 2], [W / 2, H, D / 2], 0.015), top]];
      if (kind === "DESK") {
        out.push([box([W / 2 - 0.44, 0, -D / 2 + 0.02], [W / 2 - 0.02, H - 0.05, D / 2 - 0.02]), f.wood]);
        out.push(...[0.2, 0.42].map((y): Piece => [box([W / 2 - 0.42, y, D / 2 - 0.024], [W / 2 - 0.04, y + 0.012, D / 2 - 0.012], 0.003), SEAM]));
        out.push(...[0.12, 0.33, 0.56].map((y): Piece => [box([W / 2 - 0.27, y, D / 2 - 0.02], [W / 2 - 0.19, y + 0.022, D / 2 + 0.012], 0.006), f.metal]));
        out.push(...[-1, 1].map((s): Piece => [box([-W / 2 + 0.03, 0, s * (D / 2 - 0.03) - 0.025], [-W / 2 + 0.08, H - 0.05, s * (D / 2 - 0.03) + 0.025], 0.008), f.wood]));
        out.push([box([-W / 2 + 0.08, 0.35, -D / 2 + 0.03], [W / 2 - 0.44, H - 0.05, -D / 2 + 0.05], 0.005), f.wood]);
        out.push(...tableLamp(f, -W / 2 + 0.22, H, -D / 2 + 0.17, 0.8));
        return out;
      }
      out.push(...shodLegs(f, W, D, H - 0.05, kind === "TABLE" ? 0.07 : 0.05, 0.04));
      if (kind === "TABLE") {
        out.push([box([-W / 2 + 0.06, H - 0.14, -D / 2 + 0.06], [W / 2 - 0.06, H - 0.05, D / 2 - 0.06], 0.01), f.wood]);
        out.push([W >= D ? box([-W / 2 + 0.12, H, -0.16], [W / 2 - 0.12, H + 0.006, 0.16]) : box([-0.16, H, -D / 2 + 0.12], [0.16, H + 0.006, D / 2 - 0.12]), f.throw]);
      } else {
        // Its low shelf in the counter tops' finish, against the wood of the frame.
        out.push([box([-W / 2 + 0.05, 0.1, -D / 2 + 0.05], [W / 2 - 0.05, 0.13, D / 2 - 0.05], 0.01), f.top]);
        out.push([box([-W / 2 + 0.1, H, -D / 2 + 0.1], [-W / 2 + 0.34, H + 0.035, -D / 2 + 0.28], 0.006), SPINES[0]!]);
        out.push([box([-W / 2 + 0.12, H + 0.035, -D / 2 + 0.11], [-W / 2 + 0.32, H + 0.06, -D / 2 + 0.26], 0.006), SPINES[1]!]);
      }
      return out;
    }
    case "SIDE_TABLE": {
      // A brass foot, a wooden column under a brass collar, the round wooden top.
      const r = Math.min(W, D) / 2;
      return [
        [post(r * 0.6, 0, 0.03), f.metal], [post(0.03, 0.03, H - 0.03, 0, 0, 12), f.wood], [post(0.042, H - 0.09, H - 0.03, 0, 0, 16), f.metal],
        [post(r, H - 0.03, H), f.wood], ...tableLamp(f, 0, H, 0),
      ];
    }
    case "COUNTER": case "BAR": {
      const bar = kind === "BAR", over = bar ? 0.22 : 0.02, body = bar ? f.wood : f.cabinet, front = D / 2 - over - (bar ? 0 : 0.0);
      const out: Piece[] = [
        [box([-W / 2, 0, -D / 2], [W / 2, 0.1, front - 0.07], 0.01), SEAM],
        [box([-W / 2, 0.1, -D / 2], [W / 2, H - 0.04, front], 0.01), body],
        [box([-W / 2, H - 0.04, -D / 2], [W / 2, H, D / 2], 0.012), f.top],
      ];
      if (bar) {
        out.push([box([-W / 2 + 0.05, 0.2, front - 0.01], [W / 2 - 0.05, H - 0.12, front + 0.05], 0.03), f.upholstery]);
        out.push([box([-W / 2 + 0.05, 0.16, D / 2 - 0.04], [W / 2 - 0.05, 0.2, D / 2], 0.012), f.metal]);
        // A tea service, with books at one end; no alcoholic bottle silhouettes in a home.
        for (const [kind, x] of [["BOOKS", -W / 2 + 0.23], ["KETTLE", 0], ["MUG", W / 2 - 0.6]] as const) {
          out.push(...prop(kind, f, fit.rand).map(([shape, paint]): Piece =>
            [shape.translate([x, H, -D / 2 + 0.22]), paint]));
        }
        return out;
      }
      out.push(...doors(W, front, 0.14, H - 0.08, 0.55, H - 0.15, f.metal));
      if (W >= 1.2) {
        const x = -W / 2 + W * 0.3;
        out.push([box([x - 0.24, H, -D / 2 + 0.1], [x + 0.24, H + 0.008, D / 2 - 0.12], 0.003), f.metal]);
        out.push([box([x - 0.2, H + 0.008, -D / 2 + 0.14], [x + 0.2, H + 0.011, D / 2 - 0.16], 0.001), SEAM]);
        out.push([box([x - 0.02, H, -D / 2 + 0.04], [x + 0.02, H + 0.3, -D / 2 + 0.08], 0.008), f.metal]);
        out.push([box([x - 0.02, H + 0.26, -D / 2 + 0.04], [x + 0.02, H + 0.3, -D / 2 + 0.24], 0.008), f.metal]);
      }
      if (W >= 1.5) {
        const x = W / 2 - W * 0.28;
        out.push([box([x - 0.28, H, -D / 2 + 0.08], [x + 0.28, H + 0.008, D / 2 - 0.1], 0.003), SEAM]);
        for (const [dx, dz] of [[-0.13, -0.1], [0.13, -0.1], [-0.13, 0.1], [0.13, 0.1]] as const) out.push([ring(0.05, 0.08, H + 0.008, H + 0.016, x + dx, dz), f.metal]);
      }
      return out;
    }
    case "FLOOR_LAMP": return [
      // A weighted iron foot under a brass cap, the brass stem, the shade.
      [post(0.15, 0, 0.02), SEAM], [post(0.13, 0.02, 0.03, 0, 0, 24, 0.11), f.metal], [post(0.014, 0.03, H - 0.27, 0, 0, 12), f.metal],
      [post(0.2, H - 0.34, H - 0.02, 0, 0, 24, 0.13).subtract(post(0.188, H - 0.35, H - 0.01, 0, 0, 24, 0.118)), SHADE],
    ];
    case "PLANTER": {
      const out: Piece[] = [
        [box([-W / 2, 0, -D / 2], [W / 2, H - 0.05, D / 2], 0.03), f.planter],
        [box([-W / 2 - 0.02, H - 0.05, -D / 2 - 0.02], [W / 2 + 0.02, H, D / 2 + 0.02], 0.015), f.trim],
        [box([-W / 2 + 0.04, H - 0.06, -D / 2 + 0.04], [W / 2 - 0.04, H - 0.02, D / 2 - 0.04], 0.01), SOIL],
      ];
      // Planted close, every 0.3 m along (the paint-overs' planters overflow), clear of the decor plant spots.
      const long = W >= D, n = Math.max(1, Math.round((long ? W : D) / 0.3));
      for (let k = 0; k < n; k++) {
        const t = -0.5 + (k + 0.5) / n, x = long ? t * (W - 0.15) : 0, z = long ? 0 : t * (D - 0.15);
        if (fit.open(x, z)) out.push(...plant(fit, x, H - 0.03, z, 0.42 + fit.rand() * 0.24));
      }
      return out;
    }
    case "FOUNTAIN": {
      // A hollow basin (its water showing round the pedestal under the rim), the pedestal's soil in the middle.
      const r = Math.min(W, D) / 2;
      return [
        [post(r - 0.03, 0, H - 0.06, 0, 0, 40).subtract(post(r - 0.09, H - 0.2, H, 0, 0, 40)), f.planter], [ring(r - 0.07, r + 0.02, H - 0.08, H, 0, 0, 40), f.metal],
        [post(r - 0.09, H - 0.2, H - 0.12, 0, 0, 40), WATER], [post(0.24, 0, H - 0.02, 0, 0, 32), f.planter],
        [ring(0.2, 0.26, H - 0.02, H + 0.01, 0, 0, 32), f.metal], [post(0.2, H - 0.03, H, 0, 0, 32), SOIL],
      ];
    }
    case "HELM_SEAT": {
      const back: Vec3[] = [-1, 1].flatMap(s => [
        [s * (W / 2 - 0.05), 0.56, -D / 2 + 0.08], [s * (W / 2 - 0.05), 0.56, -D / 2 + 0.2],
        [s * (W / 2 - 0.08), H, -D / 2 - 0.04], [s * (W / 2 - 0.08), H, -D / 2 + 0.08],
      ] as Vec3[]);
      return [
        [post(0.26, 0, 0.05, 0, 0, 24), SEAM], [post(0.07, 0.05, 0.42, 0, 0, 16), f.metal],
        [box([-W / 2 + 0.04, 0.4, -D / 2 + 0.06], [W / 2 - 0.04, 0.46, D / 2 - 0.02], 0.02), SEAM],
        [box([-W / 2 + 0.06, 0.46, -D / 2 + 0.12], [W / 2 - 0.06, 0.6, D / 2], 0.05), f.upholstery],
        [hullOf(back), f.upholstery],
        [hullOf(back.map(([x, y, z]): Vec3 => [x * 1.06, y - 0.03, z - 0.05])), SEAM],
        ...[-1, 1].map((s): Piece => [box([s < 0 ? -W / 2 : W / 2 - 0.08, 0.62, -D / 2 + 0.16], [s < 0 ? -W / 2 + 0.08 : W / 2, 0.7, D / 2 - 0.08], 0.03), f.upholstery]),
      ];
    }
    case "CONSOLE": {
      // A desk sloping up away from the pilot: its front edge lower, screens and buttons on the slope.
      const zf = D / 2, yf = H - 0.22, zb = -D / 2 + 0.16, yb = H;
      const at = (x: number, t: number, lift: number): Vec3 => [x, yf + (yb - yf) * t + lift, zf + (zb - zf) * t];
      const slab = (x0: number, x1: number, t0: number, t1: number, lift: number, thick: number) =>
        hullOf([at(x0, t0, lift), at(x1, t0, lift), at(x0, t1, lift), at(x1, t1, lift), at(x0, t0, lift + thick), at(x1, t0, lift + thick), at(x0, t1, lift + thick), at(x1, t1, lift + thick)]);
      const out: Piece[] = [
        [hullOf([[-W / 2, 0.1, -D / 2], [W / 2, 0.1, -D / 2], [-W / 2, 0.1, zf - 0.08], [W / 2, 0.1, zf - 0.08], [-W / 2, yb, -D / 2], [W / 2, yb, -D / 2], [-W / 2, yb, zb], [W / 2, yb, zb], [-W / 2, yf, zf], [W / 2, yf, zf], [-W / 2, yf - 0.1, zf], [W / 2, yf - 0.1, zf]]), CONSOLE],
        [box([-W / 2 + 0.04, 0, -D / 2 + 0.04], [W / 2 - 0.04, 0.1, zf - 0.14]), SEAM],
        [box([-W / 2 - 0.02, yb - 0.02, -D / 2 - 0.02], [W / 2 + 0.02, yb + 0.03, zb + 0.02], 0.012), f.trim],
      ];
      const screens = Math.max(2, Math.round(W / 0.8));
      for (let k = 0; k < screens; k++) {
        const x0 = -W / 2 + 0.08 + (k * (W - 0.16)) / screens, x1 = x0 + (W - 0.16) / screens - 0.06;
        out.push([slab(x0, x1, 0.4, 0.92, 0, 0.012), SCREEN]);
        for (let b = 0; b < 4; b++) {
          const bx = x0 + 0.04 + (b * (x1 - x0 - 0.08)) / 3;
          out.push([slab(bx - 0.025, bx + 0.025, 0.12, 0.26, 0, 0.018), BUTTONS[(k + b) % 3]!]);
        }
      }
      return out;
    }
    default: throw new Error(`homeOf: no ${kind} in the old home kit (build/ship/interiors builds it)`);
  }
}

// ---- the dressing ---------------------------------------------------------------------------------------------

/** A pleated drape `width` across from `y0` up to `y1`: its folds a wave in plan, the cloth 14 mm thick, its back at z 0. */
function pleated(width: number, y0: number, y1: number): Manifold {
  const folds = Math.max(3, Math.round(width / 0.09)), n = folds * 6, back: Vec2[] = [], front: Vec2[] = [];
  for (let k = 0; k <= n; k++) {
    const x = -width / 2 + (k / n) * width, z = 0.032 * (0.5 - 0.5 * Math.cos((k / n) * folds * 2 * Math.PI));
    back.push([x, z]);
    front.push([x, z + 0.014]);
  }
  return prism([...back, ...front.reverse()], y0, y1);
}

/**
 * Curtains at viewport `v`: a brass rod on two brackets over its frame (held `0.06` m inside the wall's run `span`), a
 * ball finial at each end, and a pleated drape at each of `ends` (the viewport's `from` end, its `to` end), drawn back
 * to the frame's outer edge clear of the glass, from the rod down to `foot` m over the deck.
 */
function curtains(v: CabinViewport, F: number, foot: number, f: HomeFinish, [lo, hi]: readonly [number, number], ends: readonly ("FROM" | "TO")[]): Piece[] {
  const { Manifold } = manifold(), y = F + v.head + 0.17;
  const u0 = Math.max(v.from - 0.44, lo + 0.06), u1 = Math.min(v.to + 0.44, hi - 0.06), mid = (u0 + u1) / 2, half = (u1 - u0) / 2;
  // hung lays local +x along the wall toward `to` on the starboard and aft walls, toward `from` on the others.
  const flip = v.side === "PORT" || v.side === "FORE" ? -1 : 1;
  const out: Piece[] = [[rod([-half, y, 0.09], [half, y, 0.09], 0.016, 16), f.metal]];
  for (const s of [-1, 1]) {
    out.push([Manifold.sphere(0.034, 16).translate([s * (half + 0.025), y, 0.09]), f.metal]);
    out.push([box([s * (half - 0.14) - 0.012, y - 0.022, 0], [s * (half - 0.14) + 0.012, y + 0.012, 0.1], 0.006), f.metal]);
  }
  for (const end of ends) {
    const e = end === "FROM" ? -1 : 1, outer = e * (half - 0.03), inner = (end === "FROM" ? v.from : v.to) - mid + e * 0.02;
    out.push([pleated(Math.abs(outer - inner), F + foot + 0.012, y - 0.03).translate([((outer + inner) / 2) * flip, 0, 0.05]), f.drapes]);
  }
  return hung(out, v.side, v.at, mid);
}

/**
 * A wall shelf `length` m long, its top at `y`, on two brass brackets, books standing along its local −x half (the
 * other half left for a plant or a prop): built on the wall (z 0, out +z).
 */
function wallShelf(length: number, y: number, f: HomeFinish, rand: () => number): Piece[] {
  return [
    [box([-length / 2, y - 0.035, 0], [length / 2, y, 0.25], 0.01), f.wood],
    ...[-1, 1].map((s): Piece => [hullOf([[s * (length / 2 - 0.12) - 0.012, y - 0.035, 0], [s * (length / 2 - 0.12) + 0.012, y - 0.035, 0], [s * (length / 2 - 0.12) - 0.012, y - 0.035, 0.18], [s * (length / 2 - 0.12) + 0.012, y - 0.035, 0.18], [s * (length / 2 - 0.12) - 0.012, y - 0.22, 0], [s * (length / 2 - 0.12) + 0.012, y - 0.22, 0]]), f.metal]),
    ...books(rand, -length / 2, -0.02, y, 0.03, 0.19, 0.3),
  ];
}

/** A gold cup's plinth: a wooden block it stands on. */
const PLINTH = { w: 0.12, h: 0.05 } as const;

/** A prop in its own frame, standing on y 0 at the origin, its front +z. */
function prop(kind: Prop, f: HomeFinish, rand: () => number): Piece[] {
  const { Manifold } = manifold();
  switch (kind) {
    case "BOOKS": {
      // Three or four books lying flat, each turned a little on the one below.
      const out: Piece[] = [];
      for (let k = 0, y = 0, n = 3 + Math.floor(rand() * 2); k < n; k++) {
        const w = 0.2 + rand() * 0.07, d = 0.14 + rand() * 0.05, t = 0.025 + rand() * 0.022;
        out.push([box([-w / 2, 0, -d / 2], [w / 2, t, d / 2], 0.004).rotate([0, (rand() - 0.5) * 24, 0]).translate([0, y, 0]), SPINES[Math.floor(rand() * SPINES.length)]!]);
        y += t;
      }
      return out;
    }
    case "FLOWERS": {
      // A cream vase, a spray of stems and leaves out of it, white blooms at their tips.
      const out: Piece[] = [[revolve([[0, 0], [0.05, 0], [0.064, 0.07], [0.05, 0.17], [0.033, 0.21], [0.042, 0.23], [0, 0.23]], 28), VASE]];
      for (let k = 0; k < 11; k++) {
        const a = k * 2.39 + rand() * 0.5, r = 0.05 + rand() * 0.12, tip: Vec3 = [Math.cos(a) * r, 0.36 + rand() * 0.18, Math.sin(a) * r];
        out.push([rod([tip[0] * 0.15, 0.2, tip[2] * 0.15], tip, 0.003, 5), STEMS]);
        out.push([Manifold.sphere(0.028 + rand() * 0.012, 10).scale([1, 0.55, 1]).translate(tip), PETALS]);
        if (k % 3 === 0) out.push([hullOf([[tip[0] * 0.4, 0.26, tip[2] * 0.4], [tip[0] * 0.4 + 0.004, 0.27, tip[2] * 0.4], [tip[0] * 0.9, 0.31, tip[2] * 0.9 + 0.03], [tip[0] * 0.9 + 0.03, 0.3, tip[2] * 0.9], [tip[0] * 0.9, 0.305, tip[2] * 0.9]]), STEMS]);
      }
      return out;
    }
    case "FRUIT": {
      // A turned wooden bowl, red apples heaped in it.
      const out: Piece[] = [[revolve([[0, 0], [0.07, 0], [0.075, 0.012], [0.15, 0.07], [0.142, 0.075], [0.065, 0.02], [0, 0.02]], 32), f.wood]];
      for (const [x, y, z] of [[-0.05, 0.05, 0.02], [0.05, 0.05, -0.02], [0, 0.05, -0.06], [0.01, 0.05, 0.06], [0, 0.1, 0]] as const)
        out.push([Manifold.sphere(0.038, 14).scale([1, 0.92, 1]).translate([x, y, z]), APPLES]);
      return out;
    }
    case "KETTLE": return [
      [revolve([[0, 0], [0.085, 0], [0.095, 0.05], [0.08, 0.13], [0.04, 0.16], [0.012, 0.17], [0.012, 0.19], [0, 0.19]], 28), f.metal],
      [rod([0, 0.06, 0.07], [0, 0.15, 0.16], 0.012), f.metal],
      [rod([-0.05, 0.15, -0.02], [-0.03, 0.24, -0.02], 0.007), f.metal], [rod([0.05, 0.15, -0.02], [0.03, 0.24, -0.02], 0.007), f.metal],
      // The bail's turned wooden grip, cool to the hand.
      [rod([-0.032, 0.24, -0.02], [0.032, 0.24, -0.02], 0.011, 12), f.wood],
    ];
    case "MUG": return [
      [post(0.04, 0, 0.09, 0, 0, 20).subtract(post(0.034, 0.008, 0.1, 0, 0, 20)), VASE],
      [box([-0.006, 0.02, 0.038], [0.006, 0.07, 0.07], 0.005).subtract(box([-0.01, 0.032, 0.04], [0.01, 0.058, 0.058], 0.002)), VASE],
    ];
    case "CUP": {
      const height = 0.3;
      return [
        [box([-PLINTH.w / 2, 0, -PLINTH.w / 2], [PLINTH.w / 2, PLINTH.h, PLINTH.w / 2], 0.008), f.wood],
        [revolve(CUP.map(([r, h]) => [r * height / 0.2, h * height / 0.2] as Vec2), 24).translate([0, PLINTH.h, 0]), GOLD],
      ];
    }
  }
}

/** A wall-hung piece's footprint (fixed decor, or the reach of a wall decor spot's presets): its box, on `side` of `room`. */
interface Hanging { what: string; room: string; side: Facing; min: Vec3; max: Vec3 }
/** How far trim keeps from a hanging's edge, m. */
const HANG_GAP = 0.04;
/** The kinds of an authored home's dressing an item draws (a HOME recipe's kind). */
export const HOME_KINDS = ["PAINTING", "PENNANT", "RUG", "PRESET", "CLIMBER", "SHELF", "PROP", "LAMP"] as const;
export type HomeKind = (typeof HOME_KINDS)[number];

/** The box round solids. */
function solidBounds(solids: readonly Manifold[]): [Vec3, Vec3] {
  const { min, max } = manifold().Manifold.union([...solids]).boundingBox();
  return [[...min] as Vec3, [...max] as Vec3];
}

function panelling(cabin: CabinLayout, room: CabinRoom, viewports: readonly CabinViewport[], f: HomeFinish, style: "FRAMES" | "BATTENS", hangings: readonly Hanging[]): Piece[] {
  const F = cabin.floor, [x0, z0, x1, z1] = room.box, top = F + room.ceiling, out: Piece[] = [];
  const low = F + (f.wainscot ? f.wainscot.height + 0.05 : 0.1) + PANEL.gap, high = top - 0.3, w = PANEL.width;
  for (const side of ["PORT", "STARBOARD", "AFT", "FORE"] as const) {
    const plane = planeOf(room, side), across = side === "PORT" || side === "STARBOARD", [a, b] = across ? [z0, z1] : [x0, x1];
    // What breaks the wall: its doorways (a door two walls' widths out from the room's box) and viewports.
    const breaks: [number, number][] = [];
    for (const { at: [dx, dz], width, normal } of cabin.doors)
      if ((normal === "Z") === !across && Math.abs((across ? dx : dz) - plane) <= WALL + 0.05) breaks.push([(across ? dz : dx) - width / 2 - 0.1, (across ? dz : dx) + width / 2 + 0.1]);
    for (const v of viewports) if (v.side === side && Math.abs(v.at - plane) < 0.05) breaks.push([v.from - 0.12, v.to + 0.12]);
    // The hangings on this wall as (u0, u1, y0, y1) with the gap round them.
    const hung = hangings.filter(h => h.room === room.id && h.side === side).map(({ min, max }) =>
      [(across ? min[2] : min[0]) - HANG_GAP, (across ? max[2] : max[0]) + HANG_GAP, min[1] - HANG_GAP, max[1] + HANG_GAP] as const);
    // Lay the wall out; a hanging the trim crosses joins the breaks and the wall is laid out again. Only this room's
    // run of the wall: a neighbour's viewport on the same plane ends nothing here.
    for (;;) {
      const trim: { u: Vec2; inner?: Vec2 }[] = [];
      const sorted = breaks.filter(([lo, hi]) => hi > a && lo < b).sort((p, q) => p[0] - q[0]);
      let from = a;
      for (const [lo, hi] of [...sorted, [b, b] as [number, number]]) {
        const length = lo - from;
        if (length > 0.6) {
          const n = Math.max(1, Math.round(length / PANEL.bay));
          for (let k = 0; k <= n; k++) {
            const u = from + (k * length) / n;
            if (style === "BATTENS") trim.push({ u: [Math.max(from, u - 0.04), Math.min(lo, u + 0.04)] });
            if (style === "FRAMES" && k < n) {
              const u0 = u + PANEL.gap / 2 + (k ? 0 : PANEL.gap / 2), u1 = from + ((k + 1) * length) / n - PANEL.gap / 2 - (k === n - 1 ? PANEL.gap / 2 : 0);
              trim.push({ u: [u0, u1], inner: [u0 + w, u1 - w] });
            }
          }
        }
        from = Math.max(from, hi);
      }
      const [y0, y1] = style === "BATTENS" ? [F + 0.1, top - 0.12] : [low, high];
      const crossed = hung.find(([h0, h1, hy0, hy1]) => trim.some(({ u: [u0, u1], inner }) => h0 < u1 && h1 > u0 && hy0 < y1 && hy1 > y0
        && !(inner && h0 >= inner[0] && h1 <= inner[1] && hy0 >= y0 + w && hy1 <= y1 - w)));
      if (crossed) {
        if (breaks.some(([p, q]) => p === crossed[0] && q === crossed[1])) throw new Error(`panelling: ${room.id} ${side}'s trim still crosses a hanging at ${crossed[0].toFixed(2)}…${crossed[1].toFixed(2)}`);
        breaks.push([crossed[0], crossed[1]]);
        continue;
      }
      for (const { u, inner } of trim)
        out.push([inner
          ? onWall(side, plane, u, [y0, y1], [0, PANEL.proud], 0.006).subtract(onWall(side, plane, inner, [y0 + w, y1 - w], [-1, 1], 0.001))
          : onWall(side, plane, u, [y0, y1], [0, 0.024], 0.008), f.trim]);
      break;
    }
  }
  return out;
}

// ---- the home -------------------------------------------------------------------------------------------------

/** The room a deck point (x, z) stands in. */
const roomAt = (cabin: CabinLayout, x: number, z: number) =>
  cabin.rooms.find(({ box: [x0, z0, x1, z1] }) => x >= x0 - 0.05 && x <= x1 + 0.05 && z >= z0 - 0.05 && z <= z1 + 0.05);
/** The room `id` of a cabin. */
function roomNamed(cabin: CabinLayout, id: string): CabinRoom {
  const room = cabin.rooms.find(r => r.id === id);
  if (!room) throw new Error(`homeOf: no room ${id}; rooms: ${cabin.rooms.map(r => r.id).join(", ")}`);
  return room;
}

/** A viewport's opening (`grow` m bigger all round), from `w0` to `w1` off its wall's face. */
function opening(v: CabinViewport, floor: number, grow: number, w0: number, w1: number): Manifold {
  const y0 = floor + v.sill, y1 = floor + v.head;
  if (v.round) return throughWall(v.side, v.at, (v.from + v.to) / 2, (y0 + y1) / 2, (v.to - v.from) / 2 + grow, w0, w1);
  return onWall(v.side, v.at, [v.from - grow, v.to + grow], [y0 - grow, y1 + grow], [w0, w1], grow > 0 ? 0.02 : 0.001);
}

/** A doorway's box: `half` m either side of its centre across, from `y0` to `y1`, `through` m either side of its wall. */
function doorway({ at: [x, z], normal }: CabinLayout["doors"][number], half: number, y0: number, y1: number, through: number, bevel = 0.001): Manifold {
  return normal === "Z" ? box([x - half, y0, z - through], [x + half, y1, z + through], bevel) : box([x - through, y0, z - half], [x + through, y1, z + half], bevel);
}

/**
 * Build one reusable authored module's bare shell: its furniture and dressing are items (./interiors/items.ts); its walls
 * stop their trim behind its default style's tall pieces and keep their panels clear of its wall pieces (`furnishing`).
 */
export function authoredCabin(key: string, cabin: CabinLayout, f: HomeFinish, d: HomeDressing, furnishing: DefaultFurnishing): Cabin {
  return withManifoldScope(() => homeParts(key, cabin, furnished(f), d, furnishing));
}

function homeParts(hullId: string, cabin: CabinLayout, f: HomeFinish, d: HomeDressing, furnishing: DefaultFurnishing): Cabin {
  const { Manifold } = manifold();
  const F = cabin.floor, pieces: Piece[] = [], glass: Manifold[] = [], lamps: Part[] = [];
  /** The big surfaces, each painted by its recipe: the decks, the walls, the ceilings and the wainscot. */
  const decks: Manifold[] = [], walls: Manifold[] = [], ceilings: Manifold[] = [], dados: Manifold[] = [];
  /** The trim along the walls that nothing wall-hung may cross. */
  const wallTrim: Manifold[] = [];
  /** Every solid as its own body, for the check that no two fight in one plane. */
  const bodies: Body[] = [];
  const meshed = (name: string, solid: Manifold): MeshData => {
    const mesh = toMesh(solid);
    bodies.push({ name, mesh, closed: true });
    return mesh;
  };
  const viewports = cabin.viewports;
  // As on the Wayfarer, the three authored spans describe one aperture in the curved shell, not flat panes
  // intersecting a solid corner. Keep the spans available to panelling so its straight trim stops before the glass.
  const canopies = cabin.rooms.filter(room => room.bowRadius && room.glass).map(room => {
    const [x0, , x1, z1] = room.box;
    const fore = viewports.find(v => v.side === "FORE" && Math.abs(v.at - z1) < 0.01);
    const sides = viewports.filter(v => (v.side === "PORT" && Math.abs(v.at - x0) < 0.01
      || v.side === "STARBOARD" && Math.abs(v.at - x1) < 0.01) && Math.abs(v.to - z1) < 0.01);
    if (!fore || sides.length !== 2) throw new Error(`homeOf: ${hullId} ${room.id} needs fore and both side canopy spans`);
    const aft = Math.min(...sides.map(v => v.from));
    return { room, fore, aft, panes: [fore, ...sides],
      opening: (grow: number) => pillow([x0 - 2, F + fore.sill - grow, aft - grow],
        [x1 + 2, F + fore.head + grow, z1 + 2], 0.32 + grow, 24),
    };
  });
  const flatViewports = viewports.filter(v => !canopies.some(canopy => canopy.panes.includes(v)));

  const head = F + CABIN_DOOR_HEIGHT;
  /** Whether wall dressing or a standing piece at (x, z), `reach` m to either side, would stand in a doorway's opening. */
  const inDoorway = ([x, , z]: readonly number[], reach: number) => cabin.doors.some(({ at: [dx, dz], width, normal }) => normal === "Z"
    ? Math.abs(z! - dz) < 0.9 && Math.abs(x! - dx) < width / 2 + FRAME.door + reach
    : Math.abs(x! - dx) < 0.9 && Math.abs(z! - dz) < width / 2 + FRAME.door + reach);

  // Everything the walls and their linings are cut by: the doorways and the viewports, each out to under
  // its frame (FRAME.buried in from the frame's edge), so no face of theirs lies in a face of the frame.
  const cuts = Manifold.union([
    ...cabin.doors.map(door => doorway(door, door.width / 2 + FRAME.door - FRAME.buried, F - 0.01, head + FRAME.door - FRAME.buried, WALL + 0.05)),
    ...flatViewports.map(v => opening(v, F, FRAME.viewport - FRAME.buried, -WALL - 0.05, 0.05)),
    ...canopies.map(canopy => canopy.opening(FRAME.viewport - FRAME.buried)),
  ]);
  // Tall built-ins replace the wall lining behind their backs. A dado rail continuing through a bookcase
  // intersects its books and shelves; changing finish colours can expose that formerly hidden shared surface.
  const trimCuts = Manifold.union([
    cuts,
    ...furnishing.bodies.filter(body => body.height > 1.2).map(({ box: [x0, z0, x1, z1], height }) =>
      box([x0 - 0.015, F - 0.01, z0 - 0.015], [x1 + 0.015, F + height + 0.015, z1 + 0.015], 0.001)),
  ]);

  const keel: [number, number] = [Infinity, -Infinity];
  let tallest = 0;
  for (const room of cabin.rooms) {
    const top = F + room.ceiling, [x0, z0, x1, z1] = room.box;
    keel[0] = Math.min(keel[0], z0 - 1); keel[1] = Math.max(keel[1], z1 + 1);
    tallest = Math.max(tallest, room.ceiling + (room.glass ? riseOf(room) : 0.1));
    // Match the modular kit's shell seam: portals end at the shared wall centre, while the pressure shell and deck
    // stop 3mm short. Their exposed end caps must not coincide with the portal/threshold's half-pack cap.
    const shellOut = WALL - 0.003;
    decks.push(prism(outline(room, shellOut), F - 0.12, F));
    walls.push(prism(outline(room, shellOut), F, top).subtract(prism(outline(room, 0), F - 1, top + 1)).subtract(cuts));
    for (const band of [lining(room, F, F + 0.1, 0.03).subtract(trimCuts), lining(room, top - 0.12, top, 0.06).subtract(trimCuts)]) {
      pieces.push([band, f.trim]);
      wallTrim.push(band);
    }
    if (f.wainscot) {
      const dado = F + f.wainscot.height;
      dados.push(lining(room, F + 0.1, dado, 0.025).subtract(trimCuts));
      const rail = lining(room, dado, dado + 0.05, 0.04).subtract(trimCuts);
      pieces.push([rail, f.trim]);
      wallTrim.push(rail);
    }
    for (const [b0, b1] of f.stripes?.bands ?? []) pieces.push([lining(room, F + b0, F + b1, 0.008).subtract(trimCuts), f.stripes!.paint]);

    // The lamps: a grid over a room's ceiling; round a glass room's ceiling ring.
    const faces: Manifold[] = [];
    const lampAt = ([x, z]: Vec2) => {
      faces.push(post(DOWNLIGHT.radius, top - 0.012, top + 0.008, x, z, 24));
      pieces.push([ring(DOWNLIGHT.radius, DOWNLIGHT.rim, top - 0.008, top + 0.01, x, z, 24), f.metal]);
    };
    if (room.glass) {
      const rise = riseOf(room);
      ceilings.push(prism(outline(room, WALL), top, top + 0.12).subtract(prism(outline(room, -RIM), top - 1, top + 1)));
      glass.push(vault(room, top, 0, 0).subtract(vault(room, top, 0.025, 0.1)));
      // Glazing bars across the vault both ways, about a metre apart, their feet set in the ceiling ring over its soffit.
      const shell = vault(room, top, -0.035, -0.01).subtract(vault(room, top, 0.05, 0.1)), bars: Manifold[] = [];
      const nx = Math.max(1, Math.round((x1 - x0 - 2 * RIM) / 1.1)), nz = Math.max(1, Math.round((z1 - z0 - 2 * RIM) / 1.1));
      for (let i = 1; i < nx; i++) { const x = x0 + RIM + (i * (x1 - x0 - 2 * RIM)) / nx; bars.push(box([x - 0.035, top - 1, z0 - 1], [x + 0.035, top + rise + 1, z1 + 1], 0.001)); }
      for (let k = 1; k < nz; k++) { const z = z0 + RIM + (k * (z1 - z0 - 2 * RIM)) / nz; bars.push(box([x0 - 1, top - 1, z - 0.035], [x1 + 1, top + rise + 1, z + 0.035], 0.001)); }
      if (bars.length) pieces.push([shell.intersect(Manifold.union(bars)), f.trim]);
      round(outline(room, -RIM / 2), DOWNLIGHT.pitch).forEach(lampAt);
    } else {
      ceilings.push(prism(outline(room, WALL), top, top + 0.1));
      const nx = Math.max(1, Math.round((x1 - x0) / DOWNLIGHT.pitch)), nz = Math.max(1, Math.round((z1 - z0) / DOWNLIGHT.pitch));
      for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) lampAt([x0 + ((i + 0.5) * (x1 - x0)) / nx, z0 + ((k + 0.5) * (z1 - z0)) / nz]);
      if (f.beams) {
        const long = z1 - z0 >= x1 - x0, n = long ? nz : nx;
        for (let k = 1; k < n; k++) {
          const t = k / n;
          pieces.push([long
            ? box([x0, top - 0.18, z0 + t * (z1 - z0) - 0.08], [x1, top, z0 + t * (z1 - z0) + 0.08], 0.02)
            : box([x0 + t * (x1 - x0) - 0.08, top - 0.18, z0], [x0 + t * (x1 - x0) + 0.08, top, z1], 0.02), f.beams]);
        }
      }
    }
    lamps.push(glowPart({ name: `interior-lamps-${room.id.toLowerCase()}`, kind: room.ceiling > HIGH_CEILING ? "BRASS_DOWNLIGHT_HIGH" : "BRASS_DOWNLIGHT" }, faces.map(face => meshed(`downlight ${room.id}`, face))));
    // A cove: a strip along the head of each straight wall under the cornice.
    if (d.coves?.includes(room.id)) {
      const c = room.chamfer ?? 0;
      for (const side of ["PORT", "STARBOARD", "AFT", "FORE"] as const) {
        const along = side === "PORT" || side === "STARBOARD" ? [z0 + c + 0.1, z1 - c - 0.1] as const : [x0 + c + 0.1, x1 - c - 0.1] as const;
        const cove = onWall(side, planeOf(room, side), along, [top - 0.155, top - 0.13], [0.004, 0.03], 0.004).subtract(trimCuts);
        pieces.push([cove, COVE]);
        wallTrim.push(cove);
      }
    }
  }

  // The doorways: a lining and architraves round each, a threshold, and a door's two leaves folded back against the
  // wall of the room they fit (an arch has none).
  for (const door of cabin.doors) {
    const half = door.width / 2, [dx, dz] = door.at, alongX = door.normal === "Z";
    const neighbours = cabin.rooms.filter(({ box: [x0, z0, x1, z1] }) => alongX
      ? dx > x0 && dx < x1 && (Math.abs(dz - z0) < 0.15 || Math.abs(dz - z1) < 0.15)
      : dz > z0 && dz < z1 && (Math.abs(dx - x0) < 0.15 || Math.abs(dx - x1) < 0.15));
    let portal = doorway(door, half + FRAME.door, F, head + FRAME.door, WALL + FRAME.proud, 0.015).subtract(doorway(door, half, F - 1, head, 1));
    let threshold = doorway(door, half, F - 0.01, F + 0.006, WALL, 0.003);
    // External connection portals own only their inward half; the adjoining module owns the other.
    if (neighbours.length === 1) {
      const [x0, z0, x1, z1] = neighbours[0]!.box, mid = alongX ? dz : dx;
      const inward = Math.sign(alongX ? (z0 + z1) / 2 - dz : (x0 + x1) / 2 - dx);
      const [a, b] = inward > 0 ? [mid, mid + 100] : [mid - 100, mid];
      const mine = alongX ? box([-100, F - 1, a], [100, F + 20, b], 0.001) : box([a, F - 1, -100], [b, F + 20, 100], 0.001);
      portal = portal.intersect(mine); threshold = threshold.intersect(mine);
    }
    pieces.push([portal, f.trim], [threshold, f.metal]);
    if (!door.arch) pieces.push(...leaves(cabin, door, f));
  }

  // The viewports: a frame round each, a sill under the rectangular ones standing just over the frame's foot, the glass
  // midway through the wall.
  for (const v of flatViewports) {
    pieces.push([opening(v, F, FRAME.viewport, -WALL - 0.01, FRAME.proud).subtract(opening(v, F, 0, -1, 1)), f.trim]);
    if (!v.round) pieces.push([onWall(v.side, v.at, [v.from - 0.14, v.to + 0.14], [F + v.sill - 0.048, F + v.sill + 0.012], [-0.02, WALL_DETAIL - 0.01], 0.012), f.trim]);
    glass.push(opening(v, F, 0, -0.06, -0.04));
  }
  for (const { room, fore, aft, opening: apertureOf } of canopies) {
    const [x0, , x1, z1] = room.box, top = F + room.ceiling, sill = F + fore.sill, head = F + fore.head;
    const band = (outer: number, inner: number, y0: number, y1: number) =>
      prism(outline(room, outer), y0, y1).subtract(prism(outline(room, inner), y0 - 1, y1 + 1));
    const aperture = apertureOf(0);
    pieces.push([band(WALL + 0.01, -FRAME.proud, F, top).intersect(apertureOf(FRAME.viewport)).subtract(aperture), f.trim]);
    glass.push(band(0.06, 0.04, sill, head).intersect(aperture));
    // The low dashboard coaming and overhead brow follow the pressure shell, clear of body-width deck space.
    const bow = box([x0 - 1, F - 1, aft + 0.32], [x1 + 1, top + 1, z1 + 1], 0.001);
    pieces.push([band(0.02, -0.18, sill - 0.25, sill - 0.065).intersect(bow), f.top]);
    pieces.push([band(0.02, -0.12, head + 0.055, head + 0.22).intersect(bow), f.trim]);
  }

  // The default style's wall pieces: the panelling keeps clear of them, and no trim may cross one (checked below).
  const hangings: Hanging[] = furnishing.hangings.map(({ item, side: flight, along: [u0, u1], y: [y0, y1], depth }) => {
    const room = cabin.rooms[0]!, side = authoredSide(flight) as Facing, plane = planeOf(room, side), [ix, iz] = INWARD[side];
    const [w0, w1] = [plane, plane + (ix || iz) * depth].sort((a, b) => a - b) as [number, number];
    const across = side === "PORT" || side === "STARBOARD";
    return { what: item, room: room.id, side, min: across ? [w0, F + y0, u0] : [u0, F + y0, w0], max: across ? [w1, F + y1, u1] : [u1, F + y1, w1] };
  });
  const hang = (what: string, room: string, side: Facing, [min, max]: readonly [Vec3, Vec3]) => hangings.push({ what, room, side, min, max });

  // The sconces on the walls, over the tallest piece any item makes.
  for (const { room: id, side, at } of d.sconces ?? []) {
    const plane = planeOf(roomNamed(cabin, id), side);
    if (inDoorway(side === "PORT" || side === "STARBOARD" ? [plane, 0, at] : [at, 0, plane], 0.2)) continue;
    const solids = hung(sconce(f, F + SCONCE_HEIGHT - 0.1), side, plane, at);
    hang("sconce", id, side, solidBounds(solids.map(([solid]) => solid)));
    pieces.push(...solids);
  }

  // The architecture's dressing: curtains at the windows, panels and pilasters.
  for (const { room: id, side, at, foot, only } of d.curtains ?? []) {
    const room = roomNamed(cabin, id), plane = planeOf(room, side), across = side === "PORT" || side === "STARBOARD";
    const v = viewports.find(v => v.side === side && Math.abs(v.at - plane) < 0.05 && !v.round && at >= v.from && at <= v.to);
    if (!v) throw new Error(`homeOf: ${hullId}'s curtains at ${id} ${side} ${at} hang at no window`);
    pieces.push(...curtains(v, F, foot ?? 0, f, across ? [room.box[1], room.box[3]] : [room.box[0], room.box[2]], only ? [only] : ["FROM", "TO"]));
  }
  for (const { room: id, style } of d.panels ?? []) {
    const panels = panelling(cabin, roomNamed(cabin, id), viewports, f, style, hangings);
    pieces.push(...panels);
    wallTrim.push(...panels.map(([solid]) => solid));
  }
  for (const id of d.pilasters ?? []) {
    const room = roomNamed(cabin, id);
    for (const [x, z] of outline(room, 0)) {
      const pilaster = post(0.07, F + 0.1, F + room.ceiling - 0.12, x, z, 16);
      pieces.push([pilaster, f.trim]);
      wallTrim.push(pilaster);
    }
  }
  // No wall-hung piece crosses the walls' trim: skirting, cornice, dado rail, coves, battens, mouldings, pilasters.
  const crossings = hangings.flatMap(({ what, room, side, min, max }) => withManifoldScope(() => {
    const over = box(min, max, 0.001), hit = wallTrim.find(solid => solid.intersect(over).volume() > 1e-9);
    if (!hit) return [];
    const { min: t0, max: t1 } = hit.intersect(over).boundingBox(), at = (v: readonly number[]) => v.map(c => c.toFixed(2)).join(", ");
    return [`  ${what} on ${room} ${side} (${at(min)} … ${at(max)}) meets trim at ${at(t0)} … ${at(t1)}`];
  }));
  if (crossings.length) throw new Error(`homeOf: ${hullId} has wall-hung pieces over trim:\n${crossings.join("\n")}`);

  // Each finish's pieces as one solid, so pieces of one finish meeting flush share one face instead of fighting over
  // it; each glow's emitters a mesh each (its lights are fitted per emitter), a part a glow.
  const finishes = new Map<string, [ShipPaint, Manifold[]]>(), glows = new Map<Glow, MeshData[]>();
  for (const [solid, paint] of pieces) {
    if (glowing(paint)) { glows.set(paint, [...(glows.get(paint) ?? []), meshed(paint.name, solid)]); continue; }
    const key = JSON.stringify(paint), finish = finishes.get(key);
    if (finish) finish[1].push(solid); else finishes.set(key, [paint, [solid]]);
  }
  const meshes = [...finishes.entries()].map(([key, [paint, solids]]): [MeshData, ShipPaint] => [meshed(key, Manifold.union(solids)), paint]);
  for (const [glow, emitters] of glows) lamps.push(glowPart(glow, emitters));

  /** A big surface's part: its solids as one mesh under its paint. */
  const surface = (name: string, solids: readonly Manifold[], family: "tile" | "field", paint: SurfacePaint): Part =>
    ({ name, mesh: concat(solids.map((solid, k) => meshed(`${name} ${k}`, solid)), name), paint: surfacePaint(paint, family), occludes: true });
  const parts: Part[] = [
    ...shipPart("cabin", meshes, [F, F + tallest], keel),
    surface("cabin-deck", decks, "tile", f.floor),
    surface("cabin-walls", walls, "field", f.wall),
    surface("cabin-ceilings", ceilings, "field", f.ceiling),
    ...(f.wainscot ? [surface("cabin-wainscot", dados, "field", f.wainscot.paint)] : []),
    ...(glass.length ? [{ name: "cabin-glass", mesh: concat(glass.map(pane => meshed("glass", pane)), "cabin-glass"), paint: GLASS, occludes: false }] : []),
    ...lamps,
  ];
  // No two solids may share a plane's area facing the same way: the depth buffer can't order them, so they shimmer.
  const fights = coplanarOverlaps(bodies);
  if (fights.length)
    throw new Error(`homeOf: ${hullId} has faces in one plane (z-fighting):\n${fights.map(({ a, b, area, at, normal }) =>
      `  ${a} | ${b}: ${(area * 1e4).toFixed(1)} cm² at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`).join("\n")}`);
  return { parts, anchors: [] };
}

/** A door's two leaves folded back flat against a wall either side of it, in whichever room they fit clear. */
function leaves(cabin: CabinLayout, door: CabinLayout["doors"][number], f: HomeFinish): Piece[] {
  const [dx, dz] = door.at, half = door.width / 2, leaf = half - 0.02, head = cabin.floor + CABIN_DOOR_HEIGHT - 0.02, F = cabin.floor;
  const along = door.normal === "Z" ? dx : dz;
  const spans = [[along - half - 0.1 - leaf, along - half - 0.1], [along + half + 0.1, along + half + 0.1 + leaf]] as const;
  // Each side of the wall: the room there, its face's plane, the wall's side as that room sees it, and the strip (u
  // along the wall, w off it) a leaf folded back there takes.
  const sides = ([-1, 1] as const).map(s => {
    const face = (door.normal === "Z" ? dz : dx) + s * WALL;
    const room = door.normal === "Z" ? roomAt(cabin, dx, face + s * 0.2) : roomAt(cabin, face + s * 0.2, dz);
    const side: Facing = door.normal === "Z" ? (s > 0 ? "AFT" : "FORE") : (s > 0 ? "PORT" : "STARBOARD");
    return { room, face, side, w: [Math.min(face, face + s * 0.12), Math.max(face, face + s * 0.12)] as const };
  }).filter(({ room }) => room);
  // How many of the leaves there would stand outside the room's wall or in a piece of furniture.
  const clash = ({ room, w }: (typeof sides)[number]) => spans.reduce((n, [a, b]) => {
    const [lo, hi] = door.normal === "Z" ? [room!.box[0], room!.box[2]] : [room!.box[1], room!.box[3]];
    const blocked = cabin.furniture.filter(({ box: [x0, z0, x1, z1] }) => {
      const [u0, u1, w0, w1] = door.normal === "Z" ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
      return u1 > a && u0 < b && w1 > w[0] && w0 < w[1];
    }).length;
    return n + (a < lo || b > hi ? 1 : 0) + blocked;
  }, 0);
  const best = sides.reduce((a, b) => (clash(b) < clash(a) ? b : a));
  return spans.flatMap(([a, b], k): Piece[] => {
    const handle = k ? a + 0.08 : b - 0.08;
    return [
      [onWall(best.side, best.face, [a, b], [F + 0.01, head], [0.03, 0.075], 0.012), f.wood],
      [onWall(best.side, best.face, [a + 0.1, b - 0.1], [F + 0.25, F + 0.95], [0.07, 0.085], 0.008), f.wood],
      [onWall(best.side, best.face, [a + 0.1, b - 0.1], [F + 1.15, head - 0.2], [0.07, 0.085], 0.008), f.wood],
      [onWall(best.side, best.face, [handle - 0.015, handle + 0.015], [F + 0.95, F + 1.12], [0.075, 0.11], 0.008), f.metal],
    ];
  });
}

// ---- items --------------------------------------------------------------------------------------------------------

/** An authored item's solids (in its home's finish and glows) and its flat-painted decor. */
export interface HomeItem { pieces: Piece[]; parts: Part[] }

/**
 * An authored home's furniture piece `kind` `size` ([width across its front, depth]) `height` m, in the home's finish:
 * front +z, centred, on the deck. A desk's user faces it, so its front is built facing −z (`frontOf`).
 */
export function homePiece(kind: CabinFurniture["kind"], [W, D]: readonly [number, number], height: number, finish: HomeFinish): HomeItem {
  const fit: Fit = { W, D, H: height, f: furnished(finish), rand: rng(fnv1a(`piece:${kind}`)), open: () => true };
  const turn = kind === "DESK" ? 180 : 0;
  return { pieces: piece(kind, fit).map(([solid, paint]): Piece => [solid.rotate([0, turn, 0]), paint]), parts: [] };
}

/**
 * An authored home's dressing `kind` in the home's finish, item-local: a wall piece on the wall at z 0 facing +z, any
 * other at y 0 on what it stands on or hangs from, let down `drop` m under it (a ceiling lamp's cord, a plant set into a
 * planter's soil). `variant`: a painting's scene, a
 * pennant's style, a rug's braid, a preset's model, a prop; `size`: a painting's or rug's [across, along], a climber's
 * [width, height], a shelf's length; `scale`: a preset's, or a painting's mat.
 */
export function homeDress(kind: HomeKind, variant: string | undefined, size: readonly [number, number] | undefined, scale: number | undefined, drop: number | undefined, finish: HomeFinish): HomeItem {
  const f = furnished(finish), rand = rng(fnv1a(`dress:${kind}:${variant ?? ""}`));
  switch (kind) {
    case "PAINTING": return { pieces: [], parts: painting(variant as Painting, size![0], size![1], undefined, scale) };
    case "PENNANT": return { pieces: [], parts: pennant(Number(variant ?? 0)) };
    case "RUG": return { pieces: [], parts: braidedRug(size![0], size![1], BRAIDS[variant as keyof typeof BRAIDS]) };
    case "PRESET": {
      const s = scale ?? 1;
      return { pieces: [], parts: decorPiece(variant!, compose([0, -(drop ?? 0), 0], [0, 0, 0, 1], [s, s, s])) };
    }
    case "CLIMBER": return { pieces: [], parts: planterClimber(size![1], size![0]).map(part => ({ ...part, mesh: transform(part.mesh, compose([0, -(drop ?? 0), 0])) })) };
    case "SHELF": return { pieces: wallShelf(size![0], 0, f, rand), parts: [] };
    case "PROP": return { pieces: prop(variant as Prop, f, rand), parts: [] };
    case "LAMP": return { pieces: tableLamp(f, 0, 0, 0), parts: [] };
  }
}
