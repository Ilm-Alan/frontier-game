import type { Manifold } from "manifold-3d";
import { coplanarOverlaps, type Body } from "../../core/coplanar";
import { manifold, toMesh } from "../../core/manifold";
import { compose, concat, transform, type AnchorSpec, type MeshData, type Part } from "../../core/mesh";
import type { Mat4, Quat, Vec2, Vec3 } from "../../core/types";
import { yawQuat } from "../../core/primitives";
import { add, axisAngle, multiply, rotate } from "../../../src/shared/flight";
import type { CabinDoor, Family, FurnitureKind } from "../../../src/shared/content";
import { STATION_BACKBOARD_HEIGHT, type InteriorLayout } from "../../../src/shared/interior";
import { CABIN_DOOR_HEIGHT, HELM_SEAT_CUSHION, OUTWARD, planeOf, type DressKind, type InteriorSpace, type RoomDesign, type ScreenRole, type Side } from "../../../src/shared/room-kit";
import { DECOR_MODELS } from "../../decor/decor";
import { braidedRug, BRAIDS, decorPiece, painting } from "../decor";
import { hullOf, laidIn, shipPart, surfacePaint, type ShipPaint, type SurfacePaint } from "../parts";
import { box, glowing, glowPart, pillow, post, prism, ring, rod, type Glow } from "./solids";
import { alongZ, doorway, FRAME, onWall, opening, outline, roundedRect, SIDES, structure, WALL, WALL_DETAIL, type Piece } from "./structure";
import { finishOf, type InteriorFinish } from "./styles";
import { backedOn, defaultFurnishing, tallBody } from "./defaults";

/** A space as its pack holds it: its meshes, its anchors, and every solid as a body for the cross-space checks. */
export interface InteriorPack { parts: Part[]; anchors: AnchorSpec[]; bodies: Body[] }

/** Whether door `door` is in a wall of `space`. */
const doorOf = (space: InteriorSpace, { at: [x, z], normal }: CabinDoor) => {
  const [x0, z0, x1, z1] = space.box;
  return normal === "Z" ? x > x0 && x < x1 && (Math.abs(z - z0) < WALL * 1.5 || Math.abs(z - z1) < WALL * 1.5)
    : z > z0 && z < z1 && (Math.abs(x - x0) < WALL * 1.5 || Math.abs(x - x1) < WALL * 1.5);
};
const GLASS = { family: "glass" } as const;
/** Things in their own colours whatever the style: book spines, bins and crates, the tools' steel. */
const SPINES: readonly ShipPaint[] = [
  { swatch: "terracotta", value: [0.3, 0.6] }, { swatch: "ochre", value: [0.45, 0.8] }, { swatch: "sage", value: [0.25, 0.6] },
  { swatch: "crimson", value: [0.2, 0.5] }, { swatch: "cyan", value: [0.2, 0.5] }, { swatch: "cream", value: [0.6, 0.9] }, { swatch: "slate", value: [0.3, 0.7] },
];
const BINS: readonly ShipPaint[] = [{ swatch: "ochre", value: [0.5, 0.85] }, { swatch: "terracotta", value: [0.4, 0.7] }, { swatch: "sage", value: [0.4, 0.75] }, { swatch: "cyan", value: [0.35, 0.7] }];
const STEEL: ShipPaint = { swatch: "chrome" };
/** The workshop's clear, broad jar of parts. */
const PARTS_JAR: ShipPaint = { swatch: "canopy" };
/** The tool wall's pegboard, light behind the dark tools whatever the style. */
const PEGBOARD: ShipPaint = { swatch: "cream", value: [0.55, 0.85] };
/** An engine part's painted casing. */
const ENGINE: ShipPaint = { swatch: "slate", value: [0.45, 0.85] };

// ---- pieces -------------------------------------------------------------------------------------------------------

/** A screen's painting: its picture, and which of the picture's panels it shows (0 for a whole painting). */
interface Painting { picture: string; panel: number }
/**
 * A painted screen: what the client draws over a screen's glass, its middle on
 * the glass, its turn (its picture's x across, y up it, z out of the glass) and its size in metres.
 */
interface Show extends Painting { at: Vec3; turn: Quat; width: number; height: number }
/** `show` turned `degrees` about +y (as a solid's `rotate([0, degrees, 0])`), then moved by `by`. */
const moved = (show: Show, degrees: number, by: Vec3 = [0, 0, 0]): Show => {
  const q = axisAngle([0, 1, 0], (degrees * Math.PI) / 180);
  return { ...show, at: add(rotate(q, show.at), by), turn: multiply(q, show.turn) };
};

/**
 * A piece's frame: its width across its front, depth and height, and its finish. Its front faces +z, its back −z.
 * `shows`: what its screens show (the layout's); a screen whose role the style paints adds its `Show` to `painted`
 * (in the piece's frame) and leaves off its modelled readouts.
 */
interface Fit {
  W: number; D: number; H: number; f: InteriorFinish; screen: Glow; glyph: Glow; lit: Glow; practical: Glow; holo: Glow; core: Glow;
  shows: readonly ScreenRole[]; painted: Show[];
}
/**
 * What the style paints the piece's `k`th screen with, if anything: its role's picture, the panel after those the
 * piece's earlier screens of that role show.
 */
const pictureOf = ({ f, shows }: Fit, k: number): Painting | undefined => {
  const role = shows[k], picture = role && f.pictures[role];
  return picture ? { picture, panel: shows.slice(0, k).filter(earlier => earlier === role).length } : undefined;
};

/** A solid built on a desk's top (x across, y out of the top, z down the slope toward the front), set onto it. */
type OnTop = (x: number, t: number, lift?: number) => (solid: Manifold) => Manifold;
/**
 * A console's desk W wide, D deep, its top sloping up from `front` m at its front to `back` at its back, a screen on it;
 * `pictures`, each screen's painting, if any, from the left: its `Show` in the desk's frame. Its body is the first piece;
 * `onTop` sets a solid onto the top `t` of the way up it from the front. A `controlDeck` keeps the front of its top
 * clear for controls, its screens up the back of it.
 */
function desk(W: number, D: number, front: number, back: number, { f, screen, glyph }: Fit, screens = Math.max(1, Math.round(W / 0.7)), pictures: readonly (Painting | undefined)[] = [], { mounted = false, controlDeck = false }: { mounted?: boolean; controlDeck?: boolean } = {}): [Piece[], Show[], OnTop] {
  const zf = D / 2, zb = -D / 2 + 0.12, panelFrom = controlDeck ? 0.55 : 0.3, panelTo = controlDeck ? 0.92 : 0.9;
  const at = (x: number, t: number, lift: number): Vec3 => [x, front + (back - front) * t + lift, zf + (zb - zf) * t];
  const tilt = (Math.atan2(back - front, zf - zb) * 180) / Math.PI;
  const onTop: OnTop = (x, t, lift = 0) => solid => solid.rotate([tilt, 0, 0]).translate(at(x, t, lift));
  const slab = (x0: number, x1: number, t0: number, t1: number, lift: number, thick: number) =>
    hullOf([at(x0, t0, lift), at(x1, t0, lift), at(x0, t1, lift), at(x1, t1, lift), at(x0, t0, lift + thick), at(x1, t0, lift + thick), at(x0, t1, lift + thick), at(x1, t1, lift + thick)]);
  let body = hullOf([[-W / 2, 0.12, -D / 2], [W / 2, 0.12, -D / 2], [-W / 2, 0.12, zf - 0.14], [W / 2, 0.12, zf - 0.14], [-W / 2, back, -D / 2], [W / 2, back, -D / 2],
    [-W / 2, back, zb], [W / 2, back, zb], [-W / 2, front, zf], [W / 2, front, zf], [-W / 2, front - 0.14, zf], [W / 2, front - 0.14, zf]]);
  if (mounted) body = body.intersect(prism(roundedRect(-W / 2, -D / 2, W / 2, zf, 0.13, 12), 0.1, back + 0.01))
    .subtract(box([-W / 2 - 0.1, -0.1, zf - 0.26], [W / 2 + 0.1, 0.29, zf + 0.1], 0.035));
  const out: Piece[] = [
    [body, f.body],
    [mounted ? prism(roundedRect(-W / 2 + 0.13, -D / 2 + 0.04, W / 2 - 0.13, zf - 0.28, 0.1, 12), 0, 0.15)
      : box([-W / 2 + 0.05, 0, -D / 2 + 0.05], [W / 2 - 0.05, 0.12, zf - 0.2], 0.01), f.dark],
    [slab(-W / 2 - 0.015, W / 2 + 0.015, -0.03, 0.06, -0.01, 0.03), f.accent],
  ];
  if (mounted) for (const x of [-W / 2 + 0.18, W / 2 - 0.18]) {
    // Follow the sloping front of the lower carcass, with the plates and bolt heads standing proud of it.
    const slope = 0.14 / (front - 0.26);
    out.push([hullOf([0.35, 0.58].flatMap(y => [-0.045, 0.045].flatMap(dx =>
      [-0.005, 0.018].map(lift => [x + dx, y, zf - 0.14 + (y - 0.12) * slope + lift] as Vec3)))), f.dark]);
    for (const y of [0.4, 0.53]) {
      const z = zf - 0.14 + (y - 0.12) * slope;
      out.push([rod([x, y, z + 0.012], [x, y, z + 0.035], 0.013, 12), f.metal]);
    }
  }
  const shows: Show[] = [];
  // The top's slope, front to back: a screen's picture runs up it, turned back about x from upright.
  const rise = back - front, run = zb - zf, slope = Math.hypot(rise, run);
  for (let k = 0; k < screens; k++) {
    const x0 = -W / 2 + 0.07 + (k * (W - 0.14)) / screens, x1 = x0 + (W - 0.14) / screens - 0.05, w = x1 - x0;
    out.push([slab(x0, x1, panelFrom, panelTo, 0, 0.012), screen]);
    if (!controlDeck) out.push([slab(x0, x1, 0.12, 0.24, 0, 0.012), f.dark]);
    const picture = pictures[k];
    if (picture) {
      shows.push({ ...picture, at: at((x0 + x1) / 2, (panelFrom + panelTo) / 2, 0.012), turn: axisAngle([1, 0, 0], Math.atan2(run, rise)), width: w, height: slope * (panelTo - panelFrom) });
      continue;
    }
    // Its readouts: a few bars of differing length, standing a hair proud of the screen.
    for (let b = 0; b < 3; b++) {
      const t = panelFrom + (panelTo - panelFrom) * (0.2 + b * 0.25), length = w * (0.35 + 0.5 * (((k * 7 + b * 3) % 5) / 4));
      out.push([slab(x0 + 0.04, x0 + 0.04 + Math.min(length, w - 0.08), t, t + 0.05, 0.012, 0.003), glyph]);
    }
  }
  return [out, shows, onTop];
}

/** A seat W × D: its plinth, base, cloth cushion, leather back, and arms when `arms`. */
function seat({ W, D, H, f }: Fit, arms: boolean, base = 0.42): Piece[] {
  const arm = arms ? Math.min(0.16, W * 0.15) : 0, out: Piece[] = [
    [box([-W / 2 + 0.06, 0, -D / 2 + 0.06], [W / 2 - 0.06, 0.08, D / 2 - 0.1], 0.01), f.dark],
    [box([-W / 2, 0.08, -D / 2], [W / 2, base - 0.12, D / 2], 0.03), f.body],
    [box([-W / 2 + arm + 0.01, base - 0.12, -D / 2 + 0.24], [W / 2 - arm - 0.01, base, D / 2 - 0.01], 0.05), laidIn(f.upholstery, "cloth")],
    [box([-W / 2 + arm + 0.01, base - 0.12, -D / 2 + 0.01], [W / 2 - arm - 0.01, H, -D / 2 + 0.23], 0.05), laidIn(f.upholstery, "leather")],
  ];
  if (arms) for (const s of [-1, 1]) out.push([box([s < 0 ? -W / 2 : W / 2 - arm, base - 0.12, -D / 2], [s < 0 ? -W / 2 + arm : W / 2, base + 0.2, D / 2], 0.04), f.body]);
  return out;
}

// ---- the Fleet rooms' and the screen helms' furniture ------------------------------------------------------------------

/**
 * A wall display: a lit plinth under a framed screen set back in its frame, a wide one divided by slim mullions. Its
 * picture (the style's VIEW) is drawn over the glass; with none, a few readouts stand on it.
 */
function viewscreen(fit: Fit): Piece[] {
  const { W, D, H, f, screen, glyph, lit } = fit;
  const s0 = 0.9, s1 = H - 0.12, x0 = -W / 2 + 0.14, x1 = W / 2 - 0.14, zs = D / 2 - 0.12;
  const out: Piece[] = [
    [box([-W / 2 + 0.04, 0, -D / 2], [W / 2 - 0.04, 0.1, D / 2 - 0.06], 0.01), f.dark],
    [box([-W / 2, 0.1, -D / 2], [W / 2, 0.68, D / 2 - 0.03], 0.03), f.body],
    [box([-W / 2 - 0.02, 0.68, -D / 2], [W / 2 + 0.02, 0.73, D / 2 + 0.03], 0.015), f.top],
    [box([-W / 2 + 0.12, 0.6, D / 2 - 0.04], [W / 2 - 0.12, 0.63, D / 2 - 0.02], 0.004), lit],
    [box([-W / 2, 0.73, -D / 2], [W / 2, H, D / 2 - 0.06], 0.035).subtract(box([x0, s0, zs - 0.01], [x1, s1, D], 0.001)), f.trim],
    [box([x0 + 0.002, s0 + 0.002, -D / 2 + 0.1], [x1 - 0.002, s1 - 0.002, zs], 0.002), screen],
    [box([-W / 2 + 0.3, H - 0.05, D / 2 - 0.075], [W / 2 - 0.3, H - 0.035, D / 2 - 0.058], 0.004), lit],
  ];
  const bays = Math.max(1, Math.round(W / 1.6));
  for (let k = 1; k < bays; k++) {
    const u = x0 + (k * (x1 - x0)) / bays;
    out.push([box([u - 0.015, s0 - 0.02, zs - 0.02], [u + 0.015, s1 + 0.02, zs + 0.02], 0.004), f.dark]);
  }
  const view = pictureOf(fit, 0);
  if (view) {
    fit.painted.push({ ...view, at: [(x0 + x1) / 2, (s0 + s1) / 2, zs + 0.004], turn: [0, 0, 0, 1], width: x1 - x0 - 0.004, height: s1 - s0 - 0.004 });
    return out;
  }
  for (let k = 0; k < 9; k++) {
    const x = x0 + 0.12 + k * ((x1 - x0 - 0.3) / 8), h = (s1 - s0) * (0.15 + 0.3 * Math.abs(Math.sin(k * 1.7 + W)));
    out.push([box([x, s0 + 0.08, zs - 0.002], [x + 0.06, s0 + 0.08 + h, zs + 0.006], 0.002), glyph]);
  }
  return out;
}

/**
 * A holographic table: a white pedestal under a flat emitter lens, and over it a planet drawn in light (latitude and
 * meridian rings, a tilted orbit with its moon, four projection beams down to the lens).
 */
function holoTable({ W, D, H, f, lit, holo }: Fit): Piece[] {
  const { Manifold } = manifold(), r = Math.min(W, D) / 2, y0 = H + 0.62, R = 0.26;
  const out: Piece[] = [
    [post(r - 0.1, 0, 0.05, 0, 0, 48), f.dark],
    [post(r - 0.18, 0.05, H - 0.1, 0, 0, 48, r - 0.34), f.body],
    [post(r, H - 0.1, H, 0, 0, 48), f.trim],
    [ring(r - 0.02, r + 0.004, H - 0.085, H - 0.07, 0, 0, 48), lit],
    [post(r - 0.1, H, H + 0.02, 0, 0, 48), f.dark],
    [ring(r - 0.22, r - 0.19, H + 0.02, H + 0.026, 0, 0, 48), holo],
    [post(0.1, H + 0.02, H + 0.03, 0, 0, 24), holo],
  ];
  for (const lat of [-50, -20, 10, 40, 68]) {
    const rr = R * Math.cos((lat * Math.PI) / 180), y = y0 + R * Math.sin((lat * Math.PI) / 180);
    out.push([ring(rr - 0.005, rr + 0.005, y - 0.005, y + 0.005, 0, 0, 40), holo]);
  }
  for (const turn of [0, 60, 120]) out.push([ring(R - 0.005, R + 0.005, -0.005, 0.005, 0, 0, 40).rotate([90, 0, 0]).rotate([0, turn, 0]).translate([0, y0, 0]), holo]);
  const orbit = 0.4, tilt = (22 * Math.PI) / 180, spin = 0.9;
  out.push([ring(orbit - 0.005, orbit + 0.005, -0.004, 0.004, 0, 0, 56).rotate([0, 0, 22]).translate([0, y0, 0]), holo]);
  out.push([Manifold.sphere(0.035, 16).translate([orbit * Math.cos(spin) * Math.cos(tilt), y0 + orbit * Math.cos(spin) * Math.sin(tilt), orbit * Math.sin(spin)]), holo]);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    out.push([rod([0.16 * Math.cos(a), H + 0.03, 0.16 * Math.sin(a)], [0.05 * Math.cos(a), y0 - R - 0.04, 0.05 * Math.sin(a)], 0.004, 6), holo]);
  }
  return out;
}

/** The C of a settee's plan, `inset` m in from its outer edge, from its left tip round the back to its right: [section 0..5, x, z]. */
function curve(W: number, D: number, rc: number, inset: number): [number, number, number][] {
  const r = Math.max(rc - inset, 0.04), out: [number, number, number][] = [];
  const cl: Vec2 = [-W / 2 + rc, -D / 2 + rc], cr: Vec2 = [W / 2 - rc, -D / 2 + rc];
  for (let k = 0; k <= 4; k++) out.push([k / 4, -W / 2 + inset, D / 2 + (k / 4) * (-D / 2 + rc - D / 2)]);
  for (let k = 1; k <= 8; k++) { const a = Math.PI + (k / 8) * (Math.PI / 2); out.push([1 + k / 8, cl[0] + r * Math.cos(a), cl[1] + r * Math.sin(a)]); }
  for (let k = 1; k <= 4; k++) out.push([2 + k / 4, cl[0] + (k / 4) * (cr[0] - cl[0]), -D / 2 + inset]);
  for (let k = 1; k <= 8; k++) { const a = 1.5 * Math.PI + (k / 8) * (Math.PI / 2); out.push([3 + k / 8, cr[0] + r * Math.cos(a), cr[1] + r * Math.sin(a)]); }
  for (let k = 1; k <= 4; k++) out.push([4 + k / 4, W / 2 - inset, cr[1] + (k / 4) * (D / 2 - cr[1])]);
  return out;
}

/**
 * A curved settee wrapping a table, open toward its front: a lit plinth, a seat of cushions and a rounded back, loose
 * cushions along it.
 */
function settee({ W, D, f, lit }: Fit): Piece[] {
  const rc = Math.min(1.1, W / 2 - 0.3, D - 0.3), depth = 0.62;
  const band = (a: number, b: number, s0: number, s1: number, y0: number, y1: number): Manifold => {
    const outer = curve(W, D, rc, a).filter(([s]) => s >= s0 && s <= s1), inner = curve(W, D, rc, b).filter(([s]) => s >= s0 && s <= s1).reverse();
    return prism([...outer, ...inner].map(([, x, z]): Vec2 => [x, z]), y0, y1);
  };
  const out: Piece[] = [
    [band(0.07, depth - 0.07, 0, 5, 0, 0.06), f.dark],
    [band(0.06, 0.08, 0.25, 4.75, 0.03, 0.05), lit],
    [band(0, depth, 0, 5, 0.06, 0.3), f.body],
  ];
  for (const [s0, s1] of [[0, 1.5], [1.5, 3.5], [3.5, 5]] as const) out.push([band(0.2, depth - 0.01, s0, s1, 0.3, 0.44), laidIn(f.upholstery, "cloth")]);
  out.push([band(0, 0.2, 0, 5, 0.44, 0.84), laidIn(f.upholstery, "leather")], [band(0.02, 0.18, 0, 5, 0.84, 0.875), f.trim]);
  for (const x of [-W / 4, 0.1, W / 4 + 0.2]) out.push([box([-0.2, -0.16, -0.06], [0.2, 0.16, 0.06], 0.05).rotate([-14, 0, 0]).translate([x, 0.62, -D / 2 + 0.3]), laidIn(f.cushion, "cloth")]);
  return out;
}

/** A round-ended table on a pedestal, its top lit under its rim. */
function table({ W, D, H, f, lit }: Fit): Piece[] {
  const round = (inset: number, y0: number, y1: number) => prism(roundedRect(-W / 2 + inset, -D / 2 + inset, W / 2 - inset, D / 2 - inset, 10, 40), y0, y1);
  return [
    [round(0.35, 0, 0.05), f.dark],
    [round(0.5, 0.05, H - 0.07), f.body],
    [round(0, H - 0.05, H), f.top],
    [round(0.01, H - 0.07, H - 0.05), f.trim],
    [prism(roundedRect(-W / 2 + 0.07, -D / 2 + 0.07, W / 2 - 0.07, D / 2 - 0.07, 10, 40), H - 0.062, H - 0.05), lit],
  ];
}

/**
 * Stacked bunks along a wall (W its length, D its width, the head at the −x end, the open side +z): chrome posts, two
 * berths with mattresses, a pillow and a blanket each, a guard rail and a ladder, a reading light by each head and a
 * lit canopy.
 */
function bunk({ W, D, H, f, lit, practical }: Fit): Piece[] {
  const out: Piece[] = [
    [box([-W / 2 + 0.03, 0, -D / 2 + 0.03], [W / 2 - 0.03, 0.12, D / 2 - 0.03], 0.01), f.dark],
    [box([-W / 2 + 0.1, 0.05, D / 2 - 0.035], [W / 2 - 0.1, 0.075, D / 2 - 0.02], 0.004), lit],
    [box([-W / 2, H - 0.06, -D / 2], [W / 2, H, D / 2], 0.02), f.body],
    [box([-W / 2 + 0.1, H - 0.075, D / 2 - 0.08], [W / 2 - 0.1, H - 0.06, D / 2 - 0.05], 0.004), lit],
  ];
  for (const x of [-W / 2 + 0.04, W / 2 - 0.04]) for (const z of [-D / 2 + 0.04, D / 2 - 0.04]) out.push([rod([x, 0.12, z], [x, H - 0.06, z], 0.022, 10), f.metal]);
  for (const y of [0.24, 1.2]) {
    out.push([box([-W / 2, y, -D / 2], [W / 2, y + 0.14, D / 2], 0.025), f.body]);
    out.push([pillow([-W / 2 + 0.05, y + 0.14, -D / 2 + 0.05], [W / 2 - 0.05, y + 0.26, D / 2 - 0.05], 0.05), laidIn(f.upholstery, "cloth")]);
    out.push([pillow([-W / 2 + 0.1, y + 0.24, -D / 2 + 0.1], [-W / 2 + 0.6, y + 0.36, D / 2 - 0.1], 0.06), laidIn(f.cushion, "cloth")]);
    out.push([pillow([-W / 2 + 0.75, y + 0.25, -D / 2 + 0.07], [W / 2 - 0.07, y + 0.3, D / 2 - 0.07], 0.025), laidIn(f.dress.soft, "cloth")]);
    out.push([box([-W / 2 + 0.14, y + 0.62, -D / 2 + 0.02], [-W / 2 + 0.44, y + 0.66, -D / 2 + 0.08], 0.01), f.metal]);
    out.push([box([-W / 2 + 0.18, y + 0.605, -D / 2 + 0.03], [-W / 2 + 0.4, y + 0.618, -D / 2 + 0.07], 0.003), practical]);
  }
  // The upper berth's guard rail, open at the ladder end, and the ladder.
  out.push([rod([-W / 2 + 0.04, 1.72, D / 2 - 0.04], [W / 2 - 0.95, 1.72, D / 2 - 0.04], 0.02, 10), f.metal]);
  out.push([rod([W / 2 - 0.95, 1.5, D / 2 - 0.04], [W / 2 - 0.95, 1.72, D / 2 - 0.04], 0.02, 10), f.metal]);
  for (const x of [W / 2 - 0.55, W / 2 - 0.2]) out.push([rod([x, 0.38, D / 2 - 0.025], [x, 1.38, D / 2 - 0.025], 0.018, 8), f.metal]);
  for (let y = 0.55; y < 1.3; y += 0.22) out.push([rod([W / 2 - 0.55, y, D / 2 - 0.025], [W / 2 - 0.2, y, D / 2 - 0.025], 0.014, 8), f.metal]);
  return out;
}

/**
 * A reactor: a lit floor ring round a plinth, a cage of chrome struts and hoops about a glowing core column, capped
 * top and bottom, a conduit up into the ceiling.
 */
function reactor({ W, D, H, f, lit, core }: Fit): Piece[] {
  const r = Math.min(W, D) / 2, rc = r - 0.25, out: Piece[] = [
    [post(r, 0, 0.09, 0, 0, 48), f.dark],
    [ring(r - 0.07, r - 0.03, 0.09, 0.1, 0, 0, 48), lit],
    [post(rc + 0.1, 0.09, 0.28, 0, 0, 48, rc + 0.04), f.body],
    [ring(rc - 0.02, rc + 0.1, 0.28, 0.31, 0, 0, 48), f.metal],
    [post(0.2, 0.31, H - 0.4, 0, 0, 32), core],
    [ring(rc - 0.02, rc + 0.1, H - 0.4, H - 0.37, 0, 0, 48), f.metal],
    [post(rc + 0.04, H - 0.37, H - 0.18, 0, 0, 48, rc + 0.1), f.body],
    [post(0.3, H - 0.18, H, 0, 0, 32, 0.36), f.dark],
  ];
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + Math.PI / 6;
    out.push([rod([rc * Math.cos(a), 0.31, rc * Math.sin(a)], [rc * Math.cos(a), H - 0.4, rc * Math.sin(a)], 0.028, 10), f.metal]);
  }
  for (const t of [0.25, 0.5, 0.75]) {
    const y = 0.31 + t * (H - 0.71);
    out.push([ring(rc - 0.03, rc + 0.03, y, y + 0.04, 0, 0, 48), f.metal], [ring(0.2, 0.25, y + 0.1, y + 0.14, 0, 0, 32), f.metal]);
  }
  return out;
}

/** One piece in its own frame: its front +z, its footprint centred on the origin, the deck at y 0. */
function piece(kind: FurnitureKind, fit: Fit): Piece[] {
  const { W, D, H, f, screen, glyph, lit, practical } = fit;
  switch (kind) {
    case "HELM_SEAT": return [
      [post(0.24, 0, 0.06, 0, 0, 32), f.dark],
      [post(0.09, 0.06, 0.4, 0, 0, 24), f.metal],
      [box([-0.29, 0.4, -0.25], [0.29, HELM_SEAT_CUSHION, 0.3], 0.05), laidIn(f.upholstery, "leather")],
      [box([-0.27, 0.48, -0.34], [0.27, H - 0.12, -0.2], 0.05).rotate([-8, 0, 0]), laidIn(f.upholstery, "leather")],
      [box([-0.17, H - 0.16, -0.38], [0.17, H, -0.25], 0.04).rotate([-8, 0, 0]), f.body],
      ...[-1, 1].flatMap((s): Piece[] => [
        [box([s * 0.31 - 0.05, 0.5, -0.2], [s * 0.31 + 0.05, 0.66, 0.28], 0.025), f.body],
        [box([s * 0.31 - 0.035, 0.66, 0.06], [s * 0.31 + 0.035, 0.675, 0.24], 0.004), screen],
      ]),
    ];
    case "HELM": {
      // A horseshoe 0.72 m deep across the back of its box: the middle desk before the pilot and a wing either side
      // turned in toward the seat, reaching forward over the rest of the box. Its screens from the pilot's left: the
      // left wing's, the middle desk's, the right wing's.
      const dd = 0.72, mid = W * 0.46, wing = (W - mid) / 2 + 0.05, back = -D / 2 + dd / 2, n = Math.max(1, Math.round(mid / 0.7));
      const [middle, middleShows, onMiddle] = desk(mid, dd, H - 0.22, H, fit, n, Array.from({ length: n }, (_, k) => pictureOf(fit, 1 + k)));
      // A row of keys along each screen's apron, one lit.
      for (let k = 0; k < n; k++) for (let j = 0; j < 6; j++) {
        const x = -mid / 2 + 0.045 + ((k + 0.5) * (mid - 0.14)) / n + (j - 2.5) * 0.06;
        middle.push([onMiddle(x, 0.18, 0.012)(box([-0.02, 0, -0.016], [0.02, 0.008, 0.016], 0.003)), j === 2 ? glyph : f.metal]);
      }
      const out = middle.map(([solid, paint]): Piece => [solid.translate([0, 0, back]), paint]);
      fit.painted.push(...middleShows.map(show => moved(show, 0, [0, 0, back])));
      for (const s of [-1, 1]) {
        const [pieces, shows, onTop] = desk(wing, dd, H - 0.22, H, fit, 1, [pictureOf(fit, s < 0 ? 0 : n + 1)], { controlDeck: true });
        // The front of each wing's top is a dark control deck under the pilot's hand, by the middle desk: the throttle
        // in a slot through it on the left, the stick in a booted pocket on the right, each cut into the console's body.
        const deck = onTop(0, 0.27), hand = -s * 0.13;
        const cut = deck(s < 0 ? box([hand - 0.017, -0.07, -0.1], [hand + 0.017, 0.05, 0.1], 0.004) : post(0.07, -0.06, 0.05, hand, 0, 40));
        pieces[0] = [pieces[0]![0].subtract(cut), pieces[0]![1]];
        pieces.push([deck(prism(roundedRect(-wing / 2 + 0.07, -0.12, wing / 2 - 0.07, 0.12, 0.03, 12), 0, 0.006)).subtract(cut), f.dark]);
        for (const [z, paint] of [[-0.06, f.metal], [0, glyph], [0.06, f.metal]] as const)
          pieces.push([deck(box([s * 0.25 - 0.022, 0.006, z - 0.018], [s * 0.25 + 0.022, 0.014, z + 0.018], 0.003)), paint]);
        if (s < 0) {
          pieces.push([deck(prism(roundedRect(hand - 0.032, -0.115, hand + 0.032, 0.115, 0.02, 12), 0.006, 0.016)).subtract(cut), f.metal]);
          pieces.push([deck(box([hand - 0.014, -0.09, -0.093], [hand + 0.014, -0.035, 0.093], 0.002)), f.dark]);
          for (let k = 0; k < 5; k++)
            pieces.push([deck(box([hand + 0.04, 0.006, -0.083 + k * 0.04], [hand + 0.062, 0.009, -0.077 + k * 0.04], 0.001)), glyph]);
          pieces.push([deck(rod([hand, -0.05, 0], [hand, 0.115, 0.045], 0.012, 12)), f.metal]);
          pieces.push([deck(pillow([hand - 0.08, 0.104, 0.014], [hand + 0.08, 0.152, 0.074], 0.022, 12)), f.dark]);
          pieces.push([deck(post(0.013, 0.147, 0.158, hand, 0.044, 16)), f.accent]);
        } else {
          pieces.push([deck(ring(0.07, 0.085, 0.006, 0.016, hand, 0, 40)), f.metal]);
          pieces.push([deck(post(0.066, -0.075, -0.045, hand, 0, 40)), f.dark]);
          pieces.push([deck(post(0.062, -0.05, 0.035, hand, 0, 32, 0.028)), f.dark]);
          for (const [y, r] of [[-0.012, 0.05], [0.014, 0.043]] as const) pieces.push([deck(post(r, y, y + 0.008, hand, 0, 32)), f.dark]);
          pieces.push([deck(rod([hand, 0.03, 0], [hand, 0.075, 0.008], 0.013, 12)), f.metal]);
          // The grip, leaning back toward the pilot: a hat on its crown and a trigger under the forefinger.
          const grip = (solid: Manifold) => deck(solid.rotate([10, 0, 0]).translate([hand, 0.07, 0.008]));
          pieces.push([grip(post(0.024, 0, 0.09, 0, 0, 20, 0.021)), f.dark]);
          pieces.push([grip(pillow([-0.027, 0.075, -0.03], [0.027, 0.115, 0.026], 0.022, 12)), f.dark]);
          pieces.push([grip(post(0.008, 0.112, 0.12, 0, -0.005, 16)), f.accent]);
          pieces.push([grip(box([-0.008, 0.04, -0.034], [0.008, 0.065, -0.02], 0.003)), f.accent]);
        }
        out.push(...pieces.map(([solid, paint]): Piece => [solid.translate([s * wing / 2, 0, 0]).rotate([0, s * -24, 0]).translate([s * (mid / 2 - 0.02), 0, back + 0.04]), paint]));
        fit.painted.push(...shows.map(show => moved(moved(show, 0, [s * wing / 2, 0, 0]), s * -24, [s * (mid / 2 - 0.02), 0, back + 0.04])));
      }
      return out;
    }
    case "STATION": {
      // The board behind the desk: a tall display against the wall, the ship's state on it, all within its glass: a bar
      // chart low on its left, a plot over it, a scope on its right; or its painting. Its screens: the board's, then the
      // desk's from the left.
      const z = -D / 2 + 0.085, x0 = -W / 2 + 0.14, x1 = W / 2 - 0.14, s0 = H + 0.2, s1 = 2.0, span = s1 - s0;
      const [console, consoleShows] = desk(W, D - 0.08, H - 0.2, H, fit, undefined, [pictureOf(fit, 1), pictureOf(fit, 2), pictureOf(fit, 3)], { mounted: true });
      const out: Piece[] = [
        ...console.map(([solid, paint]): Piece => [solid.translate([0, 0, 0.04]), paint]),
        [box([-W / 2 + 0.05, H - 0.05, -D / 2], [W / 2 - 0.05, STATION_BACKBOARD_HEIGHT, -D / 2 + 0.08], 0.02), f.body],
        [box([x0, s0, -D / 2 + 0.07], [x1, s1, z], 0.004), screen],
      ];
      fit.painted.push(...consoleShows.map(show => moved(show, 0, [0, 0, 0.04])));
      const board = pictureOf(fit, 0);
      if (board) {
        fit.painted.push({ ...board, at: [(x0 + x1) / 2, (s0 + s1) / 2, z], turn: [0, 0, 0, 1], width: x1 - x0, height: span });
        return out;
      }
      for (let k = 0; k < 7; k++) {
        const x = x0 + 0.08 + k * 0.09, h = span * (0.12 + 0.3 * Math.abs(Math.sin(k * 1.7 + W)));
        out.push([box([x, s0 + 0.06, z - 0.002], [x + 0.055, s0 + 0.06 + h, z + 0.006], 0.002), glyph]);
      }
      const scope: Vec3 = [x1 - 0.33, s0 + span * 0.5, z - 0.002];
      out.push([ring(0.25, 0.27, 0, 0.008, 0, 0, 48).rotate([90, 0, 0]).translate(scope), glyph]);
      out.push([ring(0.12, 0.13, 0, 0.008, 0, 0, 32).rotate([90, 0, 0]).translate(scope), glyph]);
      out.push([box([scope[0] + 0.137, scope[1] - 0.01, z - 0.002], [scope[0] + 0.243, scope[1] + 0.01, z + 0.006], 0.002), glyph]);
      for (let k = 0; k < 12; k++) {
        const x = x0 + 0.08 + k * 0.06, y = s0 + span * 0.8 + 0.05 * Math.sin(k * 0.8 + W);
        out.push([box([x, y, z - 0.002], [x + 0.045, y + 0.022, z + 0.006], 0.002), glyph]);
      }
      return out;
    }
    case "CHART_TABLE": {
      // Its glass top, read from its front: the picture's up runs away from whoever stands there.
      const chart = pictureOf(fit, 0);
      if (chart) fit.painted.push({ ...chart, at: [0, H + 0.006, 0], turn: axisAngle([1, 0, 0], -Math.PI / 2), width: W - 0.16, height: D - 0.16 });
      return [
        [box([-W / 2 + 0.18, 0.04, -D / 2 + 0.18], [W / 2 - 0.18, H - 0.12, D / 2 - 0.18], 0.04), f.body],
        [box([-W / 2 + 0.12, 0, -D / 2 + 0.12], [W / 2 - 0.12, 0.08, D / 2 - 0.12], 0.01), f.dark],
        [box([-W / 2, H - 0.12, -D / 2], [W / 2, H, D / 2], 0.03), f.trim],
        [box([-W / 2 + 0.08, H - 0.005, -D / 2 + 0.08], [W / 2 - 0.08, H + 0.006, D / 2 - 0.08], 0.003), screen],
      ];
    }
    case "SOFA": {
      const n = Math.max(2, Math.round(W / 1.1)), arm = 0.16, out = seat(fit, true);
      out.splice(2, 1);
      for (let k = 0; k < n; k++) {
        const x0 = -W / 2 + arm + 0.01 + (k * (W - 2 * arm - 0.02)) / n, x1 = x0 + (W - 2 * arm - 0.02) / n;
        out.push([box([x0 + 0.005, 0.3, -D / 2 + 0.24], [x1 - 0.005, 0.44, D / 2 - 0.01], 0.05), laidIn(f.upholstery, "cloth")]);
      }
      out.push([box([-W / 2 + 0.4, 0.44, -D / 2 + 0.22], [-W / 2 + 0.85, 0.82, -D / 2 + 0.36], 0.06).rotate([-12, 0, 0]), laidIn(f.cushion, "cloth")]);
      out.push([box([W / 2 - 0.85, 0.44, -D / 2 + 0.22], [W / 2 - 0.4, 0.82, -D / 2 + 0.36], 0.06).rotate([-12, 0, 0]), laidIn(f.cushion, "cloth")]);
      return out;
    }
    case "ARMCHAIR": return seat(fit, true);
    case "CHAIR": return [
      [post(0.2, 0, 0.04, 0, 0, 24), f.dark],
      [post(0.035, 0.04, 0.42, 0, 0, 12), f.metal],
      [box([-W / 2 + 0.03, 0.42, -D / 2 + 0.05], [W / 2 - 0.03, 0.5, D / 2 - 0.02], 0.03), laidIn(f.upholstery, "cloth")],
      [box([-W / 2 + 0.05, 0.5, -D / 2 + 0.02], [W / 2 - 0.05, H, -D / 2 + 0.09], 0.03), laidIn(f.upholstery, "leather")],
    ];
    case "STOOL": return [
      [post(0.17, 0, 0.03, 0, 0, 24), f.dark],
      [post(0.03, 0.03, H - 0.06, 0, 0, 12), f.metal],
      [ring(0.13, 0.15, 0.26, 0.28, 0, 0, 24), f.metal],
      [post(0.19, H - 0.06, H, 0, 0, 24), laidIn(f.upholstery, "leather")],
      // A cushion on the seat, in the style's soft colour.
      [pillow([-0.15, H - 0.005, -0.15], [0.15, H + 0.045, 0.15], 0.022), laidIn(f.dress.soft, "cloth")],
    ];
    case "COFFEE_TABLE": return [
      // A dark kick set back under the pedestal, the pedestal in the carcasses' finish, the top over it.
      [box([-W / 2 + 0.13, 0, -D / 2 + 0.13], [W / 2 - 0.13, 0.06, D / 2 - 0.13], 0.01), f.dark],
      [box([-W / 2 + 0.12, 0.06, -D / 2 + 0.12], [W / 2 - 0.12, H - 0.06, D / 2 - 0.12], 0.02), f.body],
      [box([-W / 2, H - 0.06, -D / 2], [W / 2, H, D / 2], 0.025), f.top],
    ];
    case "SIDE_TABLE": case "NIGHTSTAND": case "SIDEBOARD": return [
      [box([-W / 2 + 0.05, 0, -D / 2 + 0.05], [W / 2 - 0.05, 0.1, D / 2 - 0.05], 0.01), f.dark],
      [box([-W / 2, 0.1, -D / 2], [W / 2, H - 0.04, D / 2], 0.02), f.body],
      [box([-W / 2 - 0.01, H - 0.04, -D / 2 - 0.01], [W / 2 + 0.01, H, D / 2 + 0.01], 0.012), f.top],
      [box([-W / 2 + 0.06, H * 0.55, D / 2 - 0.004], [W / 2 - 0.06, H * 0.55 + 0.015, D / 2 + 0.008], 0.003), f.metal],
      ...(kind === "SIDEBOARD" ? [[box([-W / 2 + 0.06, 0.106, D / 2 - 0.004], [W / 2 - 0.06, 0.13, D / 2 + 0.01], 0.003), lit] as Piece] : []),
    ];
    case "BAR": {
      // The tea counter, lit under its top; books, broad tea tins and a radio on its softly lit shelves.
      const out: Piece[] = [
        [box([-W / 2 + 0.04, 0, -D / 2], [W / 2 - 0.04, 0.12, D / 2 - 0.16], 0.01), f.dark],
        [box([-W / 2, 0.12, -D / 2], [W / 2, H - 0.05, D / 2 - 0.12], 0.02), f.body],
        [box([-W / 2 - 0.03, H - 0.05, -D / 2], [W / 2 + 0.03, H, D / 2], 0.02), f.top],
        [box([-W / 2 + 0.05, H - 0.1, D / 2 - 0.125], [W / 2 - 0.05, H - 0.07, D / 2 - 0.11], 0.004), lit],
        [box([-W / 2 + 0.02, 0.2, D / 2 - 0.128], [W / 2 - 0.02, 0.26, D / 2 - 0.1], 0.004), f.accent],
        [box([-W / 2 + 0.12, H + 0.15, -D / 2], [W / 2 - 0.12, H + 1.45, -D / 2 + 0.03], 0.01), f.dark],
      ];
      [0.3, 0.72, 1.14].forEach((lift, s) => {
        const y = H + lift;
        out.push([box([-W / 2 + 0.15, y, -D / 2 + 0.03], [W / 2 - 0.15, y + 0.03, -D / 2 + 0.27], 0.008), f.trim]);
        out.push([box([-W / 2 + 0.2, y - 0.012, -D / 2 + 0.2], [W / 2 - 0.2, y, -D / 2 + 0.23], 0.003), lit]);
        if (s === 2) return;
        const base = y + 0.03, z = -D / 2 + 0.15, span = W - 0.5;
        for (let b = 0; b < 3; b++) {
          const x = -span / 2 + (b + 0.5) * span / 3;
          if ((b + s) % 3 === 0) {
            out.push(...crewThing("ROW", [span / 3 - 0.12, 0], f, seeded(b + s * 7 + W))
              .map(([shape, paint]): Piece => [shape.translate([x, base, z]), paint]));
          } else if ((b + s) % 3 === 1) {
            // Squat, opaque tea tins: flat full-width lids and broad paper bands, never a bottle neck.
            for (const dx of [-0.11, 0.11]) {
              const tall = dx < 0 ? 0.17 : 0.13, paint = BINS[(b + s) % BINS.length]!;
              out.push([post(0.072, base, base + tall, x + dx, z, 24), paint],
                [post(0.076, base + tall, base + tall + 0.018, x + dx, z, 24), f.trim],
                [post(0.073, base + 0.045, base + 0.09, x + dx, z, 24), SPINES[5]!]);
            }
          } else if (s === 0) {
            out.push(...crewThing("BOOKS", undefined, f, seeded(W + b))
              .map(([shape, paint]): Piece => [shape.translate([x - 0.08, base, z]), paint]));
            out.push(...crewThing("MUG", undefined, f, seeded(b))
              .map(([shape, paint]): Piece => [shape.translate([x + 0.15, base, z]), paint]));
          } else {
            // A portable radio: speaker grille, tuning strip, two knobs and a carry handle.
            out.push([box([x - 0.17, base, z - 0.075], [x + 0.17, base + 0.19, z + 0.075], 0.018), f.body],
              [box([x + 0.04, base + 0.11, z + 0.076], [x + 0.14, base + 0.145, z + 0.081], 0.003), SPINES[5]!],
              [box([x - 0.12, base + 0.19, z - 0.025], [x + 0.12, base + 0.24, z + 0.025], 0.008)
                .subtract(box([x - 0.095, base + 0.185, z - 0.04], [x + 0.095, base + 0.223, z + 0.04])), f.trim]);
            for (let k = 0; k < 6; k++) out.push([box([x - 0.135, base + 0.035 + k * 0.022, z + 0.077],
              [x + 0.015, base + 0.042 + k * 0.022, z + 0.081], 0.002), f.dark]);
            for (const dx of [0.065, 0.125]) out.push([post(0.015, 0, 0.012, 0, 0, 16)
              .rotate([90, 0, 0]).translate([x + dx, base + 0.055, z + 0.089]), f.metal]);
          }
        }
      });
      return out;
    }
    case "PIT": {
      // A conversation pit let 0.32 m into the deck (build.ts drops the deck under it), open toward its front: a liner
      // and curb round it, a lit step light along its open edge, a bench round its back and both ends, a low table.
      const P = -0.32, seatTop = P + 0.42, out: Piece[] = [
        [box([-W / 2, P, -D / 2], [W / 2, 0.035, D / 2], 0.012).subtract(box([-W / 2 + 0.07, P - 1, -D / 2 + 0.07], [W / 2 - 0.07, 1, D / 2 - 0.07], 0.001)), f.trim],
        [box([-W / 2 + 0.7, -0.1, D / 2 - 0.072], [W / 2 - 0.7, -0.07, D / 2 - 0.06], 0.003), lit],
        [box([-0.75, P, -0.15], [0.75, P + 0.05, 0.45], 0.01), f.dark],
        [box([-0.6, P + 0.05, -0.05], [0.6, P + 0.34, 0.35], 0.02), f.dark],
        [box([-0.8, P + 0.34, -0.2], [0.8, P + 0.4, 0.5], 0.02), f.top],
      ];
      // Each bench: its plinth, then a run of loose cushions, seat and back, rounded and broken every 0.7 m or so.
      const bench = (a: Vec3, b: Vec3, back: "Z" | "X-" | "X+") => {
        out.push([box([a[0], P, a[2]], [b[0], seatTop - 0.12, b[2]], 0.02), f.body]);
        const alongX = back === "Z", [lo, hi] = alongX ? [a[0], b[0]] : [a[2], b[2]], n = Math.max(1, Math.round((hi - lo) / 0.7));
        for (let k = 0; k < n; k++) {
          const s0 = lo + ((hi - lo) * k) / n + 0.008, s1 = lo + ((hi - lo) * (k + 1)) / n - 0.008;
          // Depth in from the back (d0) to the front (d1), as x or z.
          const across = (d0: number, d1: number): [number, number] => back === "Z" ? [a[2] + d0, a[2] + d1] : back === "X-" ? [a[0] + d0, a[0] + d1] : [b[0] - d1, b[0] - d0];
          const cushion = (d0: number, d1: number, y0: number, y1: number, r: number) => {
            const [p, q] = across(d0, d1);
            out.push([alongX ? pillow([s0, y0, p], [s1, y1, q], r) : pillow([p, y0, s0], [q, y1, s1], r), laidIn(f.upholstery, "cloth")]);
          };
          cushion(0.2, (alongX ? b[2] - a[2] : b[0] - a[0]) - 0.005, seatTop - 0.13, seatTop + 0.03, 0.06);
          cushion(0.01, 0.24, seatTop - 0.02, seatTop + 0.44, 0.08);
        }
      };
      bench([-W / 2 + 0.08, 0, -D / 2 + 0.08], [W / 2 - 0.08, 0, -D / 2 + 0.72], "Z");
      bench([-W / 2 + 0.08, 0, -D / 2 + 0.74], [-W / 2 + 0.72, 0, D / 2 - 0.35], "X-");
      bench([W / 2 - 0.72, 0, -D / 2 + 0.74], [W / 2 - 0.08, 0, D / 2 - 0.35], "X+");
      for (const [x, z] of [[-W / 2 + 0.6, -D / 2 + 0.3], [W / 2 - 0.6, -D / 2 + 0.3], [-0.3, -D / 2 + 0.3]] as const)
        out.push([box([-0.2, -0.16, -0.06], [0.2, 0.16, 0.06], 0.05).rotate([-14, 0, 0]).translate([x, seatTop + 0.2, z]), laidIn(f.cushion, "cloth")]);
      return out;
    }
    case "BED": {
      // A platform bed: a plinth lit underneath, the platform deck, the mattress at its head under a duvet with two
      // pillows, and at its foot a long cushioned seat toward the door.
      const head = -D / 2, mat = Math.min(2.05, D - 0.4), out: Piece[] = [
        [box([-W / 2 + 0.08, 0, -D / 2 + 0.04], [W / 2 - 0.08, 0.1, D / 2 - 0.1], 0.01), f.dark],
        [box([-W / 2 + 0.1, 0.03, D / 2 - 0.105], [W / 2 - 0.1, 0.06, D / 2 - 0.09], 0.004), lit],
        [box([-W / 2, 0.1, -D / 2], [W / 2, 0.34, D / 2], 0.025), f.body],
        [pillow([-0.8, 0.33, head + 0.03], [0.8, 0.6, head + mat], 0.07), laidIn(f.cushion, "cloth")],
        [pillow([-0.83, 0.5, head + 0.62], [0.83, 0.66, head + mat + 0.03], 0.06), laidIn(f.upholstery, "cloth")],
        [pillow([-0.84, 0.6, head + mat - 0.45], [0.84, 0.69, head + mat - 0.12], 0.04), laidIn(f.cushion, "cloth")],
      ];
      for (const s of [-1, 1]) out.push([pillow([s * 0.4 - 0.33, 0.58, head + 0.08], [s * 0.4 + 0.33, 0.76, head + 0.48], 0.08).rotate([-12, 0, 0]), laidIn(f.cushion, "cloth")]);
      if (D - mat > 0.9) {
        // The bench end: one long seat cushion on the platform at the bed's foot, a low back against the mattress.
        const z0 = head + mat + 0.12, z1 = D / 2 - 0.06;
        out.push([pillow([-W / 2 + 0.12, 0.33, z0 + 0.12], [W / 2 - 0.12, 0.5, z1], 0.06), laidIn(f.upholstery, "leather")]);
        out.push([pillow([-W / 2 + 0.12, 0.33, z0 - 0.02], [W / 2 - 0.12, 0.78, z0 + 0.14], 0.06), laidIn(f.upholstery, "leather")]);
      }
      return out;
    }
    case "PARTITION": {
      // The lit headboard wall: a carcass standing out from the window, its face padded in tall panels under a capping
      // shelf, a soft light washing down from under the cap, a reading light either side; its back plain.
      const n = 3, out: Piece[] = [
        [box([-W / 2 + 0.03, 0, -D / 2 + 0.03], [W / 2 - 0.03, 0.08, D / 2 - 0.03], 0.01), f.dark],
        [box([-W / 2, 0.08, -D / 2], [W / 2, H - 0.06, D / 2 - 0.04], 0.02), f.body],
        [box([-W / 2 - 0.02, H - 0.06, -D / 2 - 0.02], [W / 2 + 0.02, H, D / 2 + 0.1], 0.015), f.top],
        [box([-W / 2 + 0.06, H - 0.085, D / 2 + 0.03], [W / 2 - 0.06, H - 0.065, D / 2 + 0.07], 0.004), lit],
      ];
      for (let k = 0; k < n; k++) {
        const x0 = -W / 2 + 0.12 + (k * (W - 0.24)) / n + 0.01, x1 = -W / 2 + 0.12 + ((k + 1) * (W - 0.24)) / n - 0.01;
        out.push([pillow([x0, 0.45, D / 2 - 0.06], [x1, H - 0.28, D / 2 + 0.03], 0.04), laidIn(f.upholstery, "leather")]);
      }
      for (const s of [-1, 1]) {
        const x = s * (W / 2 - 0.22), y = H - 0.16;
        out.push([box([x - 0.05, y - 0.05, D / 2 - 0.05], [x + 0.05, y + 0.05, D / 2 + 0.05], 0.01), f.metal]);
        out.push([post(0.045, y - 0.12, y - 0.05, x, D / 2 + 0.02, 16, 0.03), f.metal]);
        out.push([post(0.032, y - 0.125, y - 0.11, x, D / 2 + 0.02, 16), practical]);
      }
      return out;
    }
    case "BOOKCASE": {
      // The shelves of personal things: books in runs, a globe, framed pictures, a model ship, a pot, boxes; each shelf lit
      // softly from under the one above.
      const shelves = 5, out: Piece[] = [
        [box([-W / 2 + 0.03, 0, -D / 2], [W / 2 - 0.03, 0.08, D / 2 - 0.03], 0.01), f.dark],
        [box([-W / 2, 0.08, -D / 2], [W / 2, H, -D / 2 + 0.03], 0.01), f.dark],
      ];
      const bays = Math.max(2, Math.round(W / 0.9));
      for (let k = 0; k <= bays; k++) {
        const x = -W / 2 + 0.025 + (k * (W - 0.05)) / bays;
        out.push([box([x - 0.025, 0.08, -D / 2 + 0.03], [x + 0.025, H, D / 2], 0.008), f.body]);
      }
      const books = SPINES;
      for (let s = 0; s < shelves; s++) {
        const y = 0.08 + (s * (H - 0.12)) / (shelves - 1), next = 0.08 + ((s + 1) * (H - 0.12)) / (shelves - 1);
        out.push([box([-W / 2 + 0.05, y, -D / 2 + 0.03], [W / 2 - 0.05, y + 0.035, D / 2 - 0.01], 0.006), f.body]);
        if (s === shelves - 1) continue;
        out.push([box([-W / 2 + 0.08, next - 0.012, D / 2 - 0.07], [W / 2 - 0.08, next, D / 2 - 0.05], 0.003), lit]);
        const room = next - y - 0.06;
        for (let b = 0; b < bays; b++) {
          const xb = -W / 2 + 0.05 + (b * (W - 0.05)) / bays, xe = xb + (W - 0.05) / bays - 0.05, kind = (b * 3 + s * 2) % 5, base = y + 0.035;
          let x = xb + 0.03;
          // A run of books, then the bay's thing.
          for (let k = 0; x < xb + (xe - xb) * (kind === 4 ? 0.95 : 0.55); k++) {
            const t = 0.025 + ((k * 7 + b + s) % 4) * 0.008, h = room * (0.6 + ((k * 5 + s * 3 + b) % 5) * 0.07);
            out.push([box([x, base, -D / 2 + 0.06], [x + t, base + h, -D / 2 + 0.06 + Math.min(0.22, D - 0.12)], 0.004), books[(k + b * 2 + s) % books.length]!]);
            x += t + 0.004;
          }
          const cx = (x + 0.06 + xe) / 2, cz = -D / 2 + 0.17;
          if (kind === 0) out.push([post(0.012, base, base + 0.05, cx, cz, 12), f.metal], [manifold().Manifold.sphere(0.09, 24).translate([cx, base + 0.14, cz]), f.accent]);
          else if (kind === 1) out.push([box([cx - 0.11, base, cz - 0.02], [cx + 0.11, base + Math.min(0.26, room * 0.85), cz], 0.006), f.trim],
            [box([cx - 0.09, base + 0.02, cz], [cx + 0.09, base + Math.min(0.24, room * 0.85) - 0.02, cz + 0.004], 0.002), f.cushion]);
          else if (kind === 2) out.push([pillow([cx - 0.16, base + 0.05, cz - 0.04], [cx + 0.16, base + 0.12, cz + 0.04], 0.03), f.body],
            [box([cx - 0.008, base, cz - 0.008], [cx + 0.008, base + 0.06, cz + 0.008], 0.002), f.metal], [box([cx + 0.04, base + 0.1, cz - 0.003], [cx + 0.1, base + 0.17, cz + 0.003], 0.002), f.accent]);
          else if (kind === 3) out.push([post(0.06, base, base + 0.12, cx, cz, 16, 0.075), f.top], [manifold().Manifold.sphere(0.07, 16).scale([1, 0.8, 1]).translate([cx, base + 0.15, cz]), f.upholstery]);
          else if (xe - x > 0.2) out.push([box([cx - 0.09, base, cz - 0.08], [cx + 0.09, base + 0.1, cz + 0.08], 0.008), f.accent]);
        }
      }
      return out;
    }
    case "WARDROBE": {
      const doors = Math.max(2, Math.round(W / 0.6)), out: Piece[] = [
        [box([-W / 2 + 0.03, 0, -D / 2], [W / 2 - 0.03, 0.1, D / 2 - 0.05], 0.01), f.dark],
        [box([-W / 2, 0.1, -D / 2], [W / 2, H, D / 2], 0.02), f.body],
      ];
      for (let k = 1; k < doors; k++) {
        const x = -W / 2 + (k * W) / doors;
        out.push([box([x - 0.006, 0.14, D / 2 - 0.01], [x + 0.006, H - 0.04, D / 2 + 0.004], 0.002), f.dark]);
      }
      for (let k = 0; k < doors; k++) {
        const x = -W / 2 + ((k + (k % 2 ? 0.12 : 0.88)) * W) / doors;
        out.push([box([x - 0.012, 0.9, D / 2], [x + 0.012, 1.5, D / 2 + 0.03], 0.006), f.metal]);
      }
      return out;
    }
    case "DESK": return [
      [box([-W / 2, H - 0.05, -D / 2], [W / 2, H, D / 2], 0.02), f.top],
      [box([W / 2 - 0.45, 0, -D / 2 + 0.03], [W / 2 - 0.03, H - 0.05, D / 2 - 0.04], 0.02), f.body],
      // The pedestal's two drawer pulls.
      ...[0.25, 0.5].map((y): Piece => [box([W / 2 - 0.31, y, D / 2 - 0.05], [W / 2 - 0.17, y + 0.022, D / 2 - 0.015], 0.006), f.metal]),
      [box([-W / 2 + 0.03, 0, -D / 2 + 0.03], [-W / 2 + 0.07, H - 0.05, D / 2 - 0.04], 0.01), f.body],
      [box([-0.35, H, -D / 2 + 0.06], [0.25, H + 0.38, -D / 2 + 0.1], 0.01).rotate([-8, 0, 0]), f.dark],
      [box([-0.32, H + 0.04, -D / 2 + 0.1], [0.22, H + 0.35, -D / 2 + 0.11], 0.002).rotate([-8, 0, 0]), screen],
    ];
    case "WORKBENCH": {
      const legs = Math.max(2, Math.round(W / 1.4)) + 1, out: Piece[] = [
        [box([-W / 2, H - 0.07, -D / 2], [W / 2, H, D / 2], 0.015), f.top],
        [box([-W / 2 + 0.06, 0.18, -D / 2 + 0.06], [W / 2 - 0.06, 0.22, D / 2 - 0.06], 0.01), f.trim],
        // The tool wall over it: a board on the wall, a shelf, the tools hung on it.
        [box([-W / 2 + 0.1, H + 0.3, -D / 2], [W / 2 - 0.1, H + 1.35, -D / 2 + 0.04], 0.01), PEGBOARD],
        [box([-W / 2 + 0.1, H + 1.35, -D / 2], [W / 2 - 0.1, H + 1.39, -D / 2 + 0.28], 0.01), f.trim],
        [box([W / 2 - 0.5, H, D / 2 - 0.22], [W / 2 - 0.2, H + 0.12, D / 2 - 0.04], 0.01), STEEL],
      ];
      for (let k = 0; k < legs; k++) {
        const x = -W / 2 + 0.06 + (k * (W - 0.12)) / (legs - 1);
        out.push([box([x - 0.05, 0, -D / 2 + 0.03], [x + 0.05, H - 0.07, -D / 2 + 0.11], 0.01), f.dark]);
        out.push([box([x - 0.05, 0, D / 2 - 0.11], [x + 0.05, H - 0.07, D / 2 - 0.03], 0.01), f.dark]);
      }
      // The tools: spanners, hammers, saws and drivers in outline on the board, each hung on its peg.
      for (let k = 0; k < Math.round((W - 0.5) / 0.22); k++) {
        const x = -W / 2 + 0.35 + k * 0.22, kind = k % 4, y = H + 1.18, z = -D / 2 + 0.04;
        out.push([box([x - 0.008, y + 0.02, z], [x + 0.008, y + 0.036, z + 0.05], 0.003), f.dark]);
        if (kind === 0) out.push([box([x - 0.012, y - 0.32, z], [x + 0.012, y, z + 0.02], 0.005), STEEL], [ring(0.022, 0.04, -0.01, 0.01, 0, 0, 16).rotate([90, 0, 0]).translate([x, y - 0.34, z + 0.01]), STEEL]);
        else if (kind === 1) out.push([box([x - 0.014, y - 0.34, z], [x + 0.014, y, z + 0.025], 0.006), f.accent], [box([x - 0.07, y - 0.04, z], [x + 0.07, y + 0.01, z + 0.04], 0.008), STEEL]);
        else if (kind === 2) out.push([box([x - 0.05, y - 0.4, z], [x + 0.05, y - 0.05, z + 0.006], 0.002), STEEL], [box([x - 0.06, y - 0.08, z], [x + 0.06, y, z + 0.03], 0.01), f.accent]);
        else out.push([post(0.016, y - 0.16, y, x, z + 0.02, 12), f.accent], [post(0.005, y - 0.36, y - 0.16, x, z + 0.02, 8), STEEL]);
      }
      // On the bench: a jar of parts with a steel lid, a rag thrown down beside the vice.
      out.push([post(0.06, H, H + 0.16, -W / 2 + 0.6, -D / 2 + 0.3, 20), PARTS_JAR], [post(0.064, H + 0.16, H + 0.19, -W / 2 + 0.6, -D / 2 + 0.3, 20), STEEL]);
      for (let k = 0; k < 7; k++) out.push([box([-0.02, 0, -0.02], [0.02, 0.025, 0.02], 0.004).rotate([0, k * 37, 0]).translate([-W / 2 + 0.58 + (k % 3) * 0.02, H + 0.02 + k * 0.018, -D / 2 + 0.28 + (k % 2) * 0.03]), BINS[k % BINS.length]!]);
      out.push([pillow([-0.2, H, -0.15], [0.2, H + 0.03, 0.15], 0.012).rotate([0, 18, 0]).translate([W / 2 - 0.85, 0, 0.05]), laidIn(f.cushion, "cloth")]);
      // Task lights: lamps on jointed arms from the shelf, each shade pooling its light on the bench.
      for (const x of [-W / 3, 0, W / 3]) {
        const elbow: Vec3 = [x, H + 1.3, -D / 2 + 0.33], shade: Vec3 = [x, H + 0.82, -D / 2 + 0.42];
        out.push([rod([x, H + 1.39, -D / 2 + 0.22], elbow, 0.012, 8), f.dark], [rod(elbow, [x, shade[1] + 0.08, shade[2]], 0.012, 8), f.dark]);
        out.push([post(0.13, shade[1], shade[1] + 0.1, x, shade[2], 24, 0.05).subtract(post(0.11, shade[1] - 0.01, shade[1] + 0.08, x, shade[2], 24, 0.035)), f.accent]);
        out.push([post(0.1, shade[1] + 0.02, shade[1] + 0.035, x, shade[2], 24), practical]);
      }
      return out;
    }
    case "TOOL_CHEST": {
      const out: Piece[] = [
        [box([-W / 2, 0.08, -D / 2], [W / 2, H, D / 2], 0.02), f.accent],
        [box([-W / 2 + 0.06, 0, -D / 2 + 0.06], [W / 2 - 0.06, 0.08, D / 2 - 0.06], 0.01), f.dark],
      ];
      for (let k = 1; k < 6; k++) {
        const y = 0.08 + (k * (H - 0.08)) / 6;
        out.push([box([-W / 2 + 0.06, y - 0.008, D / 2 - 0.004], [W / 2 - 0.06, y + 0.008, D / 2 + 0.01], 0.003), f.dark]);
        out.push([box([-0.15, y - 0.06, D / 2], [0.15, y - 0.04, D / 2 + 0.025], 0.006), f.metal]);
      }
      return out;
    }
    case "RACK": {
      // The parts cage: steel shelving behind a mesh front in framed bays, bins and boxes on its shelves, a lamp inside.
      const bays = Math.max(2, Math.round(W / 1.1)), shelves = 4, out: Piece[] = [], face = D / 2 - 0.012;
      for (let k = 0; k <= bays; k++) {
        const x = -W / 2 + 0.04 + (k * (W - 0.08)) / bays;
        out.push([box([x - 0.04, 0, -D / 2], [x + 0.04, H, D / 2], 0.01), f.dark]);
      }
      out.push([box([-W / 2, H - 0.06, -D / 2], [W / 2, H, D / 2], 0.01), f.dark], [box([-W / 2, 0, -D / 2 + 0.02], [W / 2, 0.06, D / 2], 0.01), f.dark]);
      for (let s = 0; s < shelves; s++) {
        const y = 0.12 + (s * (H - 0.3)) / (shelves - 1);
        out.push([box([-W / 2 + 0.02, y, -D / 2 + 0.02], [W / 2 - 0.02, y + 0.04, D / 2 - 0.03], 0.008), f.trim]);
        if (s === shelves - 1) continue;
        for (let b = 0; b < bays; b++) {
          const xb = -W / 2 + 0.04 + (b * (W - 0.08)) / bays, step = (W - 0.08) / bays;
          for (let k = 0; k < 3; k++) {
            const x0 = xb + 0.08 + (k * (step - 0.16)) / 3, x1 = x0 + (step - 0.16) / 3 - 0.05;
            out.push([box([x0, y + 0.04, -D / 2 + 0.08], [x1, y + 0.24 + ((b + k + s) % 3) * 0.06, D / 2 - 0.08], 0.012), BINS[(b * 2 + k + s) % BINS.length]!]);
          }
        }
      }
      // The mesh: wires across each bay's front, upright and level, and a latch on each bay's door.
      for (let b = 0; b < bays; b++) {
        const xb = -W / 2 + 0.08 + (b * (W - 0.08)) / bays, xe = xb + (W - 0.08) / bays - 0.08, wires: Manifold[] = [];
        for (let x = xb + 0.06; x < xe - 0.02; x += 0.09) wires.push(rod([x, 0.08, face], [x, H - 0.08, face], 0.005, 6));
        for (let y = 0.2; y < H - 0.1; y += 0.18) wires.push(rod([xb + 0.01, y, face], [xe - 0.01, y, face], 0.005, 6));
        out.push([manifold().Manifold.union(wires), f.metal]);
        out.push([box([xe - 0.08, 1.0, face - 0.01], [xe - 0.02, 1.2, D / 2 + 0.01], 0.008), f.accent]);
      }
      out.push([post(0.06, H - 0.12, H - 0.06, 0, 0, 16), practical]);
      return out;
    }
    case "HOIST": {
      // A gantry hoist: an A-frame each end on castered feet, the beam across them, a trolley and its chain down to a
      // hook, and on straps from the hook an engine part (a thruster: casing, flanges, pipework, its bell) over a drip tray.
      const beam = H - 0.12, legX = W / 2 - 0.08, out: Piece[] = [
        [box([-0.06, beam - 0.1, -D / 2 + 0.05], [0.06, beam + 0.1, D / 2 - 0.05], 0.01), f.accent],
        [box([-0.55, 0.0, -0.55], [0.55, 0.05, 0.55], 0.01), f.dark],
        [box([-0.5, 0.05, -0.5], [0.5, 0.06, 0.5], 0.004), f.trim],
      ];
      for (const s of [-1, 1]) {
        const z = s * (D / 2 - 0.12);
        out.push([box([-legX, 0.06, z - 0.06], [legX, 0.16, z + 0.06], 0.01), f.accent]);
        for (const t of [-1, 1]) {
          out.push([rod([t * (legX - 0.08), 0.12, z], [0, beam - 0.02, z], 0.045, 10), f.accent]);
          out.push([post(0.05, 0, 0.06, t * (legX - 0.06), z, 12), f.dark]);
        }
        out.push([box([-0.12, beam - 0.18, z - 0.05], [0.12, beam + 0.12, z + 0.05], 0.01), f.dark]);
      }
      // The part: a thruster's casing banded in flanges, its feed pipes down the side, its bell below; 1.1 m across.
      const hook = 2.15, c0 = 1.05, c1 = 1.8, r = 0.5;
      out.push([box([-0.1, beam - 0.2, -0.12], [0.1, beam - 0.08, 0.12], 0.01), f.dark]);
      for (let y = beam - 0.25, k = 0; y > hook + 0.16; y -= 0.035, k++)
        out.push([ring(0.011, 0.022, -0.005, 0.005, 0, 0, 10).rotate([90, k % 2 ? 90 : 0, 0]).translate([0, y, 0]), f.metal]);
      out.push([box([-0.06, hook, -0.04], [0.06, hook + 0.14, 0.04], 0.01), f.accent]);
      for (const [x, z] of [[0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]] as const) out.push([rod([0, hook, 0], [x, c1 + 0.02, z], 0.014, 6), f.dark]);
      out.push(
        [post(r, c0, c1, 0, 0, 40), ENGINE],
        [post(r - 0.12, c1, c1 + 0.04, 0, 0, 40), f.dark],
        [ring(r, r + 0.05, c1 - 0.07, c1 + 0.01, 0, 0, 40), f.metal],
        [ring(r, r + 0.045, c0 + 0.28, c0 + 0.34, 0, 0, 40), f.metal],
        [ring(r, r + 0.012, c0 + 0.45, c0 + 0.55, 0, 0, 40), f.accent],
        [post(r - 0.1, c0 - 0.08, c0, 0, 0, 40), f.dark],
        [post(0.2, c0 - 0.55, c0 - 0.08, 0, 0, 40, r - 0.08).subtract(post(0.16, c0 - 0.6, c0 - 0.1, 0, 0, 40, r - 0.12)), f.metal],
      );
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.4, x = (r + 0.06) * Math.cos(a), z = (r + 0.06) * Math.sin(a);
        out.push([rod([x, c1 - 0.1, z], [x, c0 + 0.05, z], 0.026, 8), f.metal]);
      }
      return out;
    }
    case "FABRICATOR": return [
      [box([-W / 2 + 0.05, 0, -D / 2 + 0.05], [W / 2 - 0.05, 0.1, D / 2 - 0.05], 0.01), f.dark],
      [box([-W / 2, 0.1, -D / 2], [W / 2, 0.85, D / 2], 0.04), f.body],
      [box([-W / 2 + 0.08, 0.85, -D / 2 + 0.05], [W / 2 - 0.5, H, D / 2 - 0.12], 0.08), f.body],
      // Its build chamber: a dark window, a lit strip along its head over the work inside.
      [box([-W / 2 + 0.2, 0.95, D / 2 - 0.125], [W / 2 - 0.62, H - 0.15, D / 2 - 0.11], 0.01), f.dark],
      [box([-W / 2 + 0.24, H - 0.2, D / 2 - 0.105], [W / 2 - 0.66, H - 0.18, D / 2 - 0.095], 0.004), lit],
      [box([W / 2 - 0.42, 0.85, -D / 2 + 0.1], [W / 2 - 0.04, 1.15, D / 2 - 0.05], 0.02), f.dark],
      [box([W / 2 - 0.38, 1.0, D / 2 - 0.06], [W / 2 - 0.08, 1.14, D / 2 - 0.045], 0.003), screen],
      [box([-W / 2 - 0.01, 0.4, D / 2 - 0.01], [W / 2 + 0.01, 0.46, D / 2 + 0.006], 0.004), f.accent],
    ];
    case "CRATES": {
      const out: Piece[] = [], n = Math.max(1, Math.round(W / 0.8)), w = W / n;
      for (let k = 0; k < n; k++) {
        const x0 = -W / 2 + k * w + 0.01, x1 = x0 + w - 0.02, tall = k % 2 ? H : H * 0.6, y = tall * 0.4;
        out.push([box([x0, 0, -D / 2 + 0.02], [x1, tall, D / 2 - 0.02], 0.025), BINS[k % BINS.length]!]);
        out.push([box([x0 - 0.008, y, -D / 2 + 0.01], [x1 + 0.008, y + 0.06, D / 2 - 0.01], 0.006), f.dark]);
        // A hasp above the strap, holding the lid.
        out.push([box([(x0 + x1) / 2 - 0.035, y + 0.07, D / 2 - 0.03], [(x0 + x1) / 2 + 0.035, y + 0.14, D / 2 - 0.006], 0.004), f.metal]);
      }
      return out;
    }
    case "VIEWSCREEN": return viewscreen(fit);
    case "HOLO_TABLE": return holoTable(fit);
    case "SETTEE": return settee(fit);
    case "TABLE": return table(fit);
    case "BUNK": return bunk(fit);
    case "REACTOR": return reactor(fit);
    default: throw new Error(`interior: no ${kind} piece in the slot interiors' kit`);
  }
}

// ---- the build ----------------------------------------------------------------------------------------------------

/**
 * A bridge's canopy (a helm with a bow): its windows' one aperture round the bow, from the side spans' aft end forward
 * between the FORE span's sill and head, `grow` m bigger all round.
 */
export function canopyAperture(space: InteriorSpace, F: number, grow: number): Manifold {
  const [x0, , x1, z1] = space.box, fore = space.windows.find(v => v.side === "FORE")!;
  const aft = Math.min(...space.windows.filter(v => alongZ(v.side)).map(v => v.from));
  return pillow([x0 - 2, F + fore.sill - grow, aft - grow], [x1 + 2, F + fore.head + grow, z1 + 2], 0.32 + grow, 24);
}

/** The way a piece's front faces, as degrees about +y turning its +z there. */
const turnOf = (side: Side) => (Math.atan2(OUTWARD[side][0], OUTWARD[side][1]) * 180) / Math.PI;

/**
 * `space` of `layout` (its design `design`) in `style`: its pack's parts and the shell's pieces' painted screens, every
 * solid as a body for the checks. The shell is bare: its furniture and dressing are items (./items.ts), each its own
 * pack; its walls are built round its design's default style (./defaults.ts), and a helm's coffer hangs over the
 * default helm.
 */
export function interiorSpace(layout: InteriorLayout, spaceId: string, style: Family, design: RoomDesign): InteriorPack {
  const { Manifold } = manifold(), F = layout.floor;
  const space = layout.spaces.find(({ id }) => id === spaceId);
  if (!space) throw new Error(`interiorSpace: no space ${spaceId}`);
  const isBridge = design.role === "HELM", f = finishOf(style, isBridge), top = F + space.ceiling, [x0, z0, x1, z1] = space.box;
  const key = `${space.id}:${style}`;
  const pieces: Piece[] = [], glass: Manifold[] = [], bodies: Body[] = [], wallTrim: Manifold[] = [];
  const meshed = (name: string, solid: Manifold): MeshData => {
    const mesh = toMesh(solid);
    bodies.push({ name: `${key} ${name}`, mesh, closed: true });
    return mesh;
  };
  const name = (what: string) => `interior-${what}-${space.id.toLowerCase()}`;
  // The overhead lamps are panel downlights (a helm's wide ones, the fleet kit's slim strips, lit a segment every 3 m); the coves, strips and guide lights are every kit's, as the kit's own are its practical lamps.
  const lamp: Glow = { name: name("lamps"), kind: style === "FLEET" ? "PANEL_STRIP_LIGHT" : isBridge ? "PANEL_DOWNLIGHT_LARGE" : "PANEL_DOWNLIGHT" };
  const cove: Glow = { name: name("coves"), kind: "LIGHT_LINE" };
  const practical: Glow = { name: name("practicals"), kind: f.practical };
  const guide: Glow = { name: name("guides"), glow: "guideWhite" };
  const screen: Glow = { name: name("screens"), glow: f.screen };
  const glyph: Glow = { name: name("readouts"), glow: f.glyph };
  const lit: Glow = { name: name("strips"), kind: "ACCENT_STRIP" };
  const holo: Glow = { name: name("holos"), glow: f.holo };
  const core: Glow = { name: name("cores"), kind: f.core };
  const head = F + CABIN_DOOR_HEIGHT;
  const doors = layout.cabin.doors.filter(door => doorOf(space, door));

  // The bridge's three wall spans describe one canopy, not three panes. Its opening rounds back into the side
  // bulkheads; the shell and every band follow the same bow so there are no corner pillars or glazing seams.
  const canopy = isBridge && space.bowRadius ? space.windows.find(v => v.side === "FORE") : undefined;
  const canopyAft = canopy ? Math.min(...space.windows.filter(v => alongZ(v.side)).map(v => v.from)) : z1;
  const band = (outer: number, inner: number, y0: number, y1: number) =>
    prism(outline(space, outer), y0, y1).subtract(prism(outline(space, inner), y0 - 1, y1 + 1));
  // Everything the walls and their linings are cut by: the doorways and the windows, each out to under its frame.
  const cuts = Manifold.union([
    ...doors.map(door => doorway(door, door.width / 2 + FRAME.door - FRAME.buried, F - 0.01, head + FRAME.door - FRAME.buried, WALL + 0.05)),
    ...(canopy ? [canopyAperture(space, F, FRAME.window - FRAME.buried)]
      : space.windows.map(v => opening(space, v, F, FRAME.window - FRAME.buried, -WALL - 0.05, 0.08))),
  ]);
  // The shell stops a hair short of the middle of each wall, where the next space's pack (and a door portal's halves) meet.
  const shellOut = WALL - 0.003;
  const walls = prism(outline(space, shellOut), F, top).subtract(prism(outline(space, 0), F - 1, top + 1)).subtract(cuts);

  // The default style's wall pieces and the tall pieces backed against a wall (a bar's mirror and shelves, a bookcase,
  // a wardrobe, a tool wall) keep the ribs off their backs.
  const furnished = defaultFurnishing(design);
  const hangings = furnished.hangings.map(({ item, side, along: [u0, u1], y: [y0, y1], depth }) => {
    const plane = planeOf(space, side), [ox, oz] = OUTWARD[side], inward = alongZ(side) ? -ox : -oz;
    const [w0, w1] = [plane, plane + inward * depth].sort((a, b) => a - b) as [number, number];
    const min: Vec3 = alongZ(side) ? [w0, F + y0, u0] : [u0, F + y0, w0], max: Vec3 = alongZ(side) ? [w1, F + y1, u1] : [u1, F + y1, w1];
    return { item, side, min, max };
  });
  const backed = furnished.bodies.filter(tallBody);
  const hung = Object.fromEntries(SIDES.map(side => [side, [
    ...hangings.filter(h => h.side === side).map(({ min, max }): [number, number] => alongZ(side) ? [min[2] - 0.15, max[2] + 0.15] : [min[0] - 0.15, max[0] + 0.15]),
    ...backed.filter(body => backedOn(body, space, side))
      .map(({ box: [a, b, c, d] }): [number, number] => alongZ(side) ? [b - 0.15, d + 0.15] : [a - 0.15, c + 0.15]),
  ]])) as Record<Side, [number, number][]>;
  // The walls', ceiling's and deck's construction in the style (./structure.ts); a pit's footprint let down into the deck.
  const shell = layout.pieces.filter(p => p.space === space.id && !p.placement);
  const built = structure({
    space, F, doors, cuts, hung, f, glows: { lamp, cove, practical, guide },
    sunk: shell.filter(p => p.kind === "PIT").map(p => p.box),
    bridge: isBridge && furnished.helm ? { helm: furnished.helm } : null,
  });
  pieces.push(...built.pieces);
  wallTrim.push(...built.trim);

  // The doorways: a portal round each, a threshold, a lit line up each jamb, the leaves slid away into the wall. Each
  // space builds its own half, up to the middle of the wall: its pack stands alone.
  for (const door of doors) {
    const half = door.width / 2, [dx, dz] = door.at, big = 50, alongX = door.normal === "Z";
    // This space's side of the wall: +1 when it lies toward +z (or +x) of the door's middle.
    const s0 = alongX ? Math.sign((z0 + z1) / 2 - dz) : Math.sign((x0 + x1) / 2 - dx), mid = alongX ? dz : dx;
    const [w0, w1] = s0 > 0 ? [mid, mid + big] : [mid - big, mid];
    const mine = alongX ? box([-big, F - 1, w0], [big, top + 1, w1], 0.001) : box([w0, F - 1, -big], [w1, top + 1, big], 0.001);
    for (const [solid, paint] of [
      [doorway(door, half + FRAME.door, F, head + FRAME.door, WALL + FRAME.proud, 0.04).subtract(doorway(door, half, F - 1, head, 1)), f.trim],
      [doorway(door, half - 0.01, F - 0.01, F + 0.006, WALL, 0.003), f.metal],
    ] as const) pieces.push([solid.intersect(mine), paint]);
    // A lit line up each jamb's face on this side.
    for (const s of [-1, 1]) {
      const u = (alongX ? dx : dz) + s * (half + 0.035), [p, q] = [mid + s0 * (WALL + FRAME.proud - 0.02), mid + s0 * (WALL + FRAME.proud + 0.006)].sort((a, b) => a - b) as [number, number];
      pieces.push([alongX ? box([u - 0.012, F + 0.2, p], [u + 0.012, head - 0.15, q], 0.004) : box([p, F + 0.2, u - 0.012], [q, head - 0.15, u + 0.012], 0.004), lit]);
    }
  }

  if (canopy) {
    const sill = F + canopy.sill, head = F + canopy.head, aperture = canopyAperture(space, F, 0);
    pieces.push([band(WALL + 0.01, -FRAME.proud, F, top).intersect(canopyAperture(space, F, FRAME.window)).subtract(aperture), f.trim]);
    glass.push(band(0.06, 0.04, sill, head).intersect(aperture));
    const bow = box([x0 - 1, F - 1, canopyAft + 0.32], [x1 + 1, top + 1, z1 + 1], 0.001);
    // A continuous dark dashboard edge and brow, with the guide light tucked under the coaming.
    pieces.push([band(0.02, -0.23, sill - 0.25, sill - 0.065).intersect(bow), f.dark]);
    pieces.push([band(-0.215, -0.233, sill - 0.205, sill - 0.185)
      .intersect(box([x0 - 1, sill - 0.3, canopyAft + 0.36], [x1 + 1, sill, z1 + 1], 0.001)), lit]);
    pieces.push([band(0.02, -0.14, head + 0.055, head + 0.22).intersect(bow), f.trim]);
  } else for (const v of space.windows) {
    pieces.push([opening(space, v, F, FRAME.window, -WALL - 0.01, FRAME.proud).subtract(opening(space, v, F, 0, -1, 1)), f.trim]);
    if (!v.round) {
      // A helm's fore window keeps the way ahead clear: wider bays, an odd count, so no mullion stands on its middle.
      const ahead = isBridge && v.side === "FORE", even = Math.max(1, Math.round((v.to - v.from) / (ahead ? 1.9 : 1.5)));
      const bays = ahead && even % 2 === 0 ? even - 1 : even;
      for (let k = 1; k < bays; k++) {
        const u = v.from + (k * (v.to - v.from)) / bays;
        pieces.push([onWall(space, v.side, [u - 0.05, u + 0.05], [F + v.sill - 0.02, F + v.head + 0.02], [-WALL + 0.01, FRAME.proud - 0.015], 0.01), f.trim]);
      }
      pieces.push([onWall(space, v.side, [v.from - 0.12, v.to + 0.12], [F + v.sill - 0.05, F + v.sill + 0.012], [-0.02, WALL_DETAIL], 0.012), f.trim]);
    }
    glass.push(opening(space, v, F, 0, -0.06, -0.04));
  }

  // The shell's own pieces (a pit), and the painted screens on them (each a `screen` anchor the client draws on).
  const screens: AnchorSpec[] = [];
  for (const item of shell) {
    const [a, b, c, d] = item.box, across = item.face === "FORE" || item.face === "AFT", turn = turnOf(item.face), at: Vec3 = [(a + c) / 2, F, (b + d) / 2];
    const fit: Fit = { W: (across ? c - a : d - b) - 0.007, D: (across ? d - b : c - a) - 0.007, H: item.height, f, screen, glyph, lit, practical, holo, core, shows: item.shows ?? [], painted: [] };
    for (const [solid, paint] of piece(item.kind, fit)) pieces.push([solid.rotate([0, turn, 0]).translate(at), paint]);
    for (const show of fit.painted.map(show => moved(show, turn, at)))
      screens.push({ name: `screen-${screens.length}`, position: show.at, rotation: show.turn, extras: { anchor: "screen", picture: show.picture, panel: show.panel, width: show.width, height: show.height } });
  }

  // No default wall piece crosses the walls' trim.
  const crossings = hangings.flatMap(({ item, min, max }) => {
    const over = box(min, max, 0.001);
    return wallTrim.some(solid => solid.intersect(over).volume() > 1e-9)
      ? [`  ${item} (${min.map(v => v.toFixed(2)).join(", ")} … ${max.map(v => v.toFixed(2)).join(", ")}) meets the walls' trim`] : [];
  });
  if (crossings.length) throw new Error(`interiorSpace: ${key}'s default style hangs pieces over trim:\n${crossings.join("\n")}`);

  // Each finish's pieces as one solid, so pieces of one finish meeting flush share one face; each glow's emitters a
  // mesh each, a part a glow.
  const finishes = new Map<string, [ShipPaint, Manifold[]]>(), glows = new Map<Glow, MeshData[]>();
  for (const [solid, paint] of pieces) {
    if (glowing(paint)) { glows.set(paint, [...(glows.get(paint) ?? []), meshed(paint.name, solid)]); continue; }
    const name = JSON.stringify(paint), finish = finishes.get(name);
    if (finish) finish[1].push(solid); else finishes.set(name, [paint, [solid]]);
  }
  const meshes = [...finishes.entries()].map(([name, [paint, solids]]): [MeshData, ShipPaint] => [meshed(name, Manifold.union(solids)), paint]);
  const surface = (name: string, solids: readonly Manifold[], family: "tile" | "field", paint: SurfacePaint): Part =>
    ({ name, mesh: concat(solids.map((solid, k) => meshed(`${name} ${k}`, solid)), name), paint: surfacePaint(paint, family), occludes: true });
  const parts: Part[] = [
    ...shipPart("interior", meshes, [F, top + 0.1], [z0 - 1, z1 + 1]),
    surface("interior-deck", built.decks, "tile", f.floor),
    surface("interior-walls", [walls], "field", f.wall),
    surface("interior-ceilings", built.ceilings, "field", f.ceiling),
    ...(glass.length ? [{ name: "interior-glass", mesh: concat(glass.map(pane => meshed("glass", pane)), "interior-glass"), paint: GLASS, occludes: false }] : []),
    ...[...glows].map(([glow, emitters]) => glowPart(glow, emitters)),
  ];
  const fights = coplanarOverlaps(bodies);
  if (fights.length)
    throw new Error(`interiorSpace: ${key} has faces in one plane (z-fighting):\n${fights.map(({ a, b, area, at, normal }) =>
      `  ${a} | ${b}: ${(area * 1e4).toFixed(1)} cm² at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`).join("\n")}`);
  return { parts, anchors: screens, bodies };
}

/**
 * A lamp's linen shade: its cloth painted and shaded by the room like any fabric (darker over its top, away from the
 * light), lit by its bulb where the bulb is seen: the liner inside, the lamp's light (SHADED_LAMP), and a hem round its foot.
 */
const SHADE_CLOTH: ShipPaint = { swatch: "cream", value: [0.5, 0.75], finish: "cloth" };
/** A shade's glows: the liner carries the bulb's light; the hem only shows. */
interface Shade { liner: Glow; hem: Glow }

/**
 * A drum shade round (x, z) from `y0` to `y1`, `bottom` to `top` m round: its cloth, a glowing hem round its bottom
 * edge and a glowing liner inside it, none sharing a plane.
 */
function drumShade(x: number, z: number, y0: number, y1: number, bottom: number, top: number, segments: number, glows: Shade): Piece[] {
  const R = (y: number) => bottom + ((top - bottom) * (y - y0)) / (y1 - y0), t = 0.008;
  const shell = (a: number, b: number, out: number, inn: number) =>
    post(R(a) - out, a, b, x, z, segments, R(b) - out).subtract(post(R(a - 0.01) - inn, a - 0.01, b + 0.01, x, z, segments, R(b + 0.01) - inn));
  return [
    [shell(y0, y1, 0, t), SHADE_CLOTH],
    [shell(y0 - 0.002, y0 + 0.014, -0.003, t + 0.001), glows.hem],
    [shell(y0 + 0.004, y1 - 0.004, t + 0.001, 2 * t), glows.liner],
  ];
}

/** How far a picture stands off its wall: clear of the proudest wall panel (fleet's, 0.035 m). */
const PICTURE_OFF = 0.045;

/** A coffee's dark surface in a mug. */
const COFFEE: ShipPaint = { swatch: "wood", value: [0, 0.08] };
/** A jacket's lining, light against its cloth: seen in its open front and at its cuff. */
const JACKET_LINING: ShipPaint = { swatch: "cream", value: [0.55, 0.8], finish: "cloth" };
/** The decor presets a wall's CHART and BOARD hang (build/decor/wall-art.ts), each built standing on its wall at z 0. */
const WALL_DECOR = { CHART: "decor:star-chart", BOARD: "decor:postcard-board" } as const;

/** A repeatable random sequence in [0, 1) from `seed` (a dressing's place): its books never change between builds. */
function seeded(seed: number): () => number {
  let s = Math.floor(Math.abs(seed) * 1e4) % 2147483647 || 1;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

/** Books standing on y 0 from x `x0` to `x1`, `depth` deep back from z `front`, up to `tall` m, now and then a gap. */
function bookRow(rand: () => number, x0: number, x1: number, front: number, depth: number, tall: number): Piece[] {
  const out: Piece[] = [];
  for (let x = x0; x < x1 - 0.03;) {
    if (rand() < 0.06) { x += 0.05; continue; }
    const t = Math.min(0.025 + rand() * 0.03, x1 - x), h = tall * (0.65 + rand() * 0.35), d = depth * (0.8 + rand() * 0.2);
    out.push([box([x, 0, front - d], [x + t, h, front], 0.004), SPINES[Math.floor(rand() * SPINES.length)]!]);
    x += t + 0.003;
  }
  return out;
}

/**
 * The things a crew leaves about, each in its own frame standing on y 0 at the origin, its front +z: a stack of books,
 * a row of them between bookends (`size[0]` long), a mug, a cushion leaning back, a jacket hung over a seat's back (the
 * origin the back's top), a lidded box (`size` w × h), a wall shelf (`size[0]` long, built off the wall at z 0).
 */
function crewThing(kind: DressKind, size: readonly [number, number] | undefined, f: InteriorFinish, rand: () => number): Piece[] {
  switch (kind) {
    case "BOOKS": {
      // Three or four lying flat, each turned a little on the one below.
      const out: Piece[] = [];
      for (let k = 0, y = 0, n = 3 + Math.floor(rand() * 2); k < n; k++) {
        const w = 0.2 + rand() * 0.07, d = 0.14 + rand() * 0.05, t = 0.025 + rand() * 0.02;
        out.push([box([-w / 2, y, -d / 2], [w / 2, y + t, d / 2], 0.004).rotate([0, (rand() - 0.5) * 26, 0]), SPINES[Math.floor(rand() * SPINES.length)]!]);
        y += t + 0.001;
      }
      return out;
    }
    case "ROW": {
      const half = (size?.[0] ?? 0.5) / 2;
      return [
        ...bookRow(rand, -half + 0.015, half - 0.015, 0.09, 0.17, 0.27),
        ...[-1, 1].map((s): Piece => [box([s * half - 0.006, 0, -0.07], [s * half + 0.006, 0.16, 0.07], 0.003), f.metal]),
      ];
    }
    case "MUG": return [
      [post(0.042, 0, 0.1, 0, 0, 24).subtract(post(0.035, 0.008, 0.11, 0, 0, 24)), f.dress.mug],
      [post(0.034, 0.012, 0.075, 0, 0, 24), COFFEE],
      [box([-0.007, 0.022, 0.039], [0.007, 0.08, 0.078], 0.006).subtract(box([-0.01, 0.036, 0.041], [0.01, 0.066, 0.064], 0.002)).rotate([0, 60, 0]), f.dress.mug],
    ];
    case "CUSHION": return [[pillow([-0.21, -0.19, -0.065], [0.21, 0.19, 0.065], 0.06).rotate([-16, 0, 0]).translate([0, 0.2, 0]), laidIn(f.dress.soft, "cloth")]];
    case "JACKET": {
      // On a valet stand (a round foot, a post, a shoulder bar), so it stands wherever it is put: over the bar, thin as
      // cloth, its shoulders folded over, the front hanging long and open on the facing side (its lapels turned back
      // from a V of lining), one sleeve hanging down its side, the back short with the other sleeve tucked in, the
      // collar standing up behind the neck. Drawn about the bar's top, then lifted onto the stand.
      const BAR = 0.95;
      const j = laidIn(f.dress.jacket, "cloth");
      const panel = (top: number, bottom: number, z0: number, z1: number, flare: number, w: number) => hullOf([
        [-w, top, z0], [w, top, z0], [-w, top, z1], [w, top, z1],
        [-w - flare, bottom, z0 - flare * 0.4], [w + flare, bottom, z0 - flare * 0.4], [-w - flare, bottom, z1 - flare * 0.4], [w + flare, bottom, z1 - flare * 0.4],
      ]);
      // A lapel: a flap from the shoulder's front edge in to the V's point, standing proud of the front.
      const lapel = (s: number) => hullOf([
        [s * 0.05, -0.012, 0.117], [s * 0.15, -0.012, 0.117], [s * 0.012, -0.24, 0.117],
        [s * 0.05, -0.012, 0.131], [s * 0.15, -0.012, 0.131], [s * 0.012, -0.24, 0.131],
      ]).rotate([5, 0, 0]);
      const worn: Piece[] = [
        [pillow([-0.25, -0.03, -0.115], [0.25, 0.022, 0.115], 0.018), j],
        [panel(-0.01, -0.6, 0.085, 0.115, 0.05, 0.22).rotate([5, 0, 0]), j],
        [hullOf([[-0.055, -0.013, 0.1155], [0.055, -0.013, 0.1155], [0, -0.25, 0.1155], [-0.055, -0.013, 0.121], [0.055, -0.013, 0.121], [0, -0.25, 0.121]]).rotate([5, 0, 0]), JACKET_LINING],
        [lapel(-1), j], [lapel(1), j],
        [panel(-0.01, -0.33, -0.115, -0.085, 0.03, 0.23), j],
        [pillow([-0.045, -0.74, -0.035], [0.045, 0, 0.035], 0.03).rotate([4, 0, 3]).translate([0.29, -0.015, 0.07]), j],
        [pillow([-0.05, -0.75, -0.035], [0.05, -0.7, 0.035], 0.02).rotate([4, 0, 3]).translate([0.29, -0.015, 0.07]), JACKET_LINING],
        [pillow([-0.045, -0.3, -0.03], [0.045, 0, 0.03], 0.03).rotate([-6, 0, -8]).translate([-0.24, -0.02, -0.14]), j],
        [pillow([-0.13, 0.0, -0.11], [0.13, 0.075, -0.07], 0.015).rotate([-12, 0, 0]), j],
      ];
      return [
        // The hanging sleeve reaches further one side: the jacket sits a little off the post so it spreads evenly.
        ...worn.map(([solid, paint]): Piece => [solid.translate([-0.03, BAR, 0]), paint]),
        [post(0.2, 0, 0.03, 0, 0, 32), f.dark],
        [post(0.045, 0.03, 0.075, 0, 0, 24, 0.028), f.metal],
        [post(0.018, 0.075, BAR - 0.05, 0, 0, 16), f.metal],
        [box([-0.2, BAR - 0.09, -0.07], [0.2, BAR - 0.012, 0.07], 0.025), f.dark],
      ];
    }
    case "BOX": {
      const [w, h] = size ?? [0.45, 0.3], d = Math.min(w * 0.75, 0.36), paint = BINS[Math.floor(rand() * BINS.length)]!;
      return [
        [box([-w / 2, 0, -d / 2], [w / 2, h - 0.04, d / 2], 0.012), paint],
        [box([-w / 2 - 0.01, h - 0.05, -d / 2 - 0.01], [w / 2 + 0.01, h, d / 2 + 0.01], 0.01), f.dark],
        [box([-0.06, h * 0.42, d / 2 - 0.003], [0.06, h * 0.42 + 0.05, d / 2 + 0.004], 0.002), PEGBOARD],
      ];
    }
    case "SHELF": {
      // Two boards on brackets: the lower with books along most of it, a jar and a framed photo at its end; the upper
      // with a box and books leaning the other way.
      const half = (size?.[0] ?? 1) / 2, o = PICTURE_OFF, rise = 0.4, out: Piece[] = [];
      for (const lift of [0, rise]) {
        out.push([box([-half, lift - 0.03, o], [half, lift, o + 0.24], 0.008), f.body]);
        for (const s of [-1, 1]) {
          const b = s * (half - 0.14);
          out.push([box([b - 0.012, lift - 0.2, o], [b + 0.012, lift - 0.03, o + 0.025], 0.004), f.metal], [box([b - 0.012, lift - 0.06, o], [b + 0.012, lift - 0.031, o + 0.18], 0.004), f.metal]);
        }
      }
      out.push(...bookRow(rand, -half + 0.03, half * 0.25, o + 0.21, 0.17, 0.26));
      out.push(...bookRow(rand, -half * 0.2, half - 0.03, o + 0.21, 0.17, 0.3).map(([solid, paint]): Piece => [solid.translate([0, rise, 0]), paint]));
      const jar = half * 0.45, photo = half * 0.78, crate = -half * 0.6;
      out.push([post(0.05, 0, 0.13, jar, o + 0.12, 20), f.dress.mug], [post(0.054, 0.13, 0.15, jar, o + 0.12, 20), f.metal]);
      out.push([box([photo - 0.07, 0, o + 0.08], [photo + 0.07, 0.18, o + 0.1], 0.005).rotate([-10, 0, 0]), f.trim]);
      out.push([box([photo - 0.055, 0.02, o + 0.1], [photo + 0.055, 0.16, o + 0.104], 0.002).rotate([-10, 0, 0]), f.dress.soft]);
      out.push([box([crate - 0.12, rise, o + 0.04], [crate + 0.12, rise + 0.14, o + 0.21], 0.01), BINS[Math.floor(rand() * BINS.length)]!]);
      return out;
    }
    case "STANDARD": {
      // A standing lamp's foot and pole; its shade is the dressing's (glowing).
      return [[post(0.16, 0, 0.03, 0, 0, 28, 0.13), f.metal], [post(0.014, 0.03, 1.42, 0, 0, 10), f.metal]];
    }
    default: throw new Error(`interior dressing: no crew thing ${kind}`);
  }
}

// ---- items --------------------------------------------------------------------------------------------------------

/** An item drawn in a kit's finish (./items.ts packs it): its solids, its flat-painted decor and its painted screens. */
export interface ItemBuild { pieces: Piece[]; parts: Part[]; anchors: AnchorSpec[] }

/**
 * An item's glows, named as a room's are (`interior-<class>-item`), so a lighting mood sets an item's strips and lamps as
 * it sets the room's (shared/interior.ts moodTint).
 */
function itemGlows(f: InteriorFinish) {
  const name = (what: string) => `interior-${what}-item`;
  const shade: Shade = { liner: { name: name("shades"), kind: "SHADED_LAMP", occludes: true }, hem: { name: name("shades-hem"), glow: "linenHem", occludes: true } };
  const glows: Record<"screen" | "glyph" | "lit" | "practical" | "holo" | "core" | "aisle", Glow> = {
    screen: { name: name("screens"), glow: f.screen }, glyph: { name: name("readouts"), glow: f.glyph },
    lit: { name: name("strips"), kind: "ACCENT_STRIP" }, practical: { name: name("practicals"), kind: f.practical },
    holo: { name: name("holos"), glow: f.holo }, core: { name: name("cores"), kind: f.core }, aisle: { name: name("aisle"), glow: f.aisle },
  };
  return { ...glows, shade };
}

/** A screen painting as the anchor the client draws it on. */
const screenAnchor = (show: Show, k: number): AnchorSpec =>
  ({ name: `screen-${k}`, position: show.at, rotation: show.turn, extras: { anchor: "screen", picture: show.picture, panel: show.panel, width: show.width, height: show.height } });

/** A kit piece `kind` `size` ([width across its front, depth]) and `height`, in finish `f`: its front +z, centred, on the deck. */
export function kitPiece(kind: FurnitureKind, [w, d]: readonly [number, number], height: number, shows: readonly ScreenRole[], f: InteriorFinish): ItemBuild {
  const fit: Fit = { W: w - 0.007, D: d - 0.007, H: height, f, ...itemGlows(f), shows, painted: [] };
  return { pieces: piece(kind, fit), parts: [], anchors: fit.painted.map(screenAnchor) };
}

type Rect = readonly [number, number, number, number];
/**
 * The helm, in finish `f`: its console (`console`, item-local, facing its seats) and its seats (`seats`, facing the
 * console), and a lit bar on the deck where the pilot stands to take it (`stand`).
 */
export function kitHelm(console: Rect, seats: readonly Rect[], seatHeight: number, stand: readonly [number, number], f: InteriorFinish): ItemBuild {
  const glows = itemGlows(f), pieces: Piece[] = [], painted: Show[] = [];
  const place = (kind: FurnitureKind, [a, b, c, d]: Rect, H: number, turn: number, shows: readonly ScreenRole[]) => {
    const at: Vec3 = [(a + c) / 2, 0, (b + d) / 2];
    const fit: Fit = { W: c - a - 0.007, D: d - b - 0.007, H, f, ...glows, shows, painted: [] };
    for (const [solid, paint] of piece(kind, fit)) pieces.push([solid.rotate([0, turn, 0]).translate(at), paint]);
    painted.push(...fit.painted.map(show => moved(show, turn, at)));
  };
  place("HELM", console, 1, 180, ["HELM_DESK", "NAV", "HELM_DESK", "HELM_DESK"]);
  for (const seat of seats) place("HELM_SEAT", seat, seatHeight, 0, []);
  const [sx, sz] = stand;
  pieces.push([box([sx - 0.5, -0.01, sz + 0.02], [sx + 0.5, 0.005, sz + 0.04], 0.003), glows.aisle]);
  return { pieces, parts: [], anchors: painted.map(screenAnchor) };
}

/** The transporter pad: a stepped metal dais round a softly glowing disc, a fine ring set in it (the way aboard and off). */
export function transporterPad(): ItemBuild {
  const f = finishOf("FLEET", true), glass: Glow = { name: "interior-pad-item", glow: "padGlass" };
  return {
    pieces: [
      [ring(0.62, 0.7, 0, 0.025, 0, 0, 64), f.dark],
      [ring(0.5, 0.62, 0, 0.05, 0, 0, 64), f.metal],
      [post(0.5, 0, 0.055, 0, 0, 64), glass],
      [ring(0.3, 0.32, 0.055, 0.06, 0, 0, 48), f.metal],
      ...[0, 120, 240].map((a): Piece => [box([-0.035, 0.05, 0.53], [0.035, 0.075, 0.6], 0.008).rotate([0, a, 0]), f.metal]),
    ],
    parts: [], anchors: [],
  };
}

/**
 * A kit room's dressing `kind` in finish `f`, item-local (front +z): standing on the deck or on the top it is placed on
 * at y 0, a wall piece's back on the wall at z 0. `size` is its authored size; `height` its authored height over the deck
 * (a plant given one is the small one a counter takes). A rug lies `size[1]` across and `size[0]` along its front.
 */
export function kitDress(kind: DressKind, size: readonly [number, number] | undefined, height: number | undefined, f: InteriorFinish): ItemBuild {
  const glows = itemGlows(f), rand = seeded(kind.length * 31.7 + (size?.[0] ?? 0) * 7.3 + 1);
  const placed = (parts: readonly Part[], at: Mat4): ItemBuild => ({ pieces: [], parts: parts.map(part => ({ ...part, mesh: transform(part.mesh, at) })), anchors: [] });
  switch (kind) {
    case "RUG": {
      const [sz, sx] = size ?? [1.6, 1.2];
      if (f.dress.rug.startsWith("decor:")) {
        const [px, pz] = f.dress.rug === "decor:runner" ? [0.68, 2] : [1, 1], turned = (px < pz) !== (sx < sz);
        const build = DECOR_MODELS[f.dress.rug];
        if (!build) throw new Error(`interior dressing: no decor preset ${f.dress.rug}`);
        return placed(build(), compose([0, 0.002, 0], yawQuat(turned ? Math.PI / 2 : 0), turned ? [sz / px, 1, sx / pz] : [sx / px, 1, sz / pz]));
      }
      // A braided rug runs long along z: turned a quarter when the rug lies long along x.
      const long = sx > sz;
      return placed(braidedRug(Math.min(sx, sz), Math.max(sx, sz), BRAIDS[f.dress.rug as keyof typeof BRAIDS]), compose([0, 0.002, 0], yawQuat(long ? Math.PI / 2 : 0)));
    }
    case "PLANT": case "VINE": {
      const raised = kind === "VINE" || (height ?? 0) > 0.01;
      // The full build, not the homes' light one: a single plant stands near the camera.
      const model = kind === "VINE" ? "decor:pothos" : raised ? f.dress.small : f.dress.plant, build = DECOR_MODELS[model];
      if (!build) throw new Error(`interior dressing: no decor preset ${model}`);
      return placed(build(), compose([0, 0, 0], [0, 0, 0, 1], raised ? [1, 1, 1] : [1.9, 1.9, 1.9]));
    }
    case "PICTURE": {
      const [w, h] = size ?? [0.8, 0.6];
      return placed(painting(f.dress.scene, w, h, 0.045, 0.04), compose([0, 0, PICTURE_OFF]));
    }
    case "CHART": case "BOARD": {
      const w = (size ?? [0.8, 0.6])[0];
      return { pieces: [], parts: decorPiece(WALL_DECOR[kind], compose([0, 0, PICTURE_OFF], [0, 0, 0, 1], [w, w, 1])), anchors: [] };
    }
    case "LAMP": return {
      // A table lamp: a weighted foot, a stem, a drum shade glowing soft, its light out of its top and bottom.
      pieces: [
        [post(0.08, 0, 0.03, 0, 0, 24, 0.07), f.metal],
        [post(0.05, 0.03, 0.2, 0, 0, 24, 0.035), f.dark],
        [post(0.01, 0.2, 0.38, 0, 0, 10), f.metal],
        ...drumShade(0, 0, 0.3, 0.5, 0.16, 0.12, 36, glows.shade),
      ],
      parts: [], anchors: [],
    };
    case "THROW": return {
      // A throw: a folded blanket lying on the piece, its fold hanging over the front.
      pieces: [
        [pillow([-0.27, 0, -0.22], [0.27, 0.05, 0.2], 0.02).rotate([0, 8, 0]), laidIn(f.dress.soft, "cloth")],
        [pillow([-0.25, -0.18, 0.18], [0.25, 0.03, 0.235], 0.02).rotate([0, 8, 0]), laidIn(f.dress.soft, "cloth")],
      ],
      parts: [], anchors: [],
    };
    // A standing lamp's drum shade, lit from inside as a table lamp's.
    case "STANDARD": return { pieces: [...crewThing(kind, size, f, rand), ...drumShade(0, 0, 1.38, 1.66, 0.22, 0.17, 40, glows.shade)], parts: [], anchors: [] };
    default: return { pieces: crewThing(kind, size, f, rand), parts: [], anchors: [] };
  }
}
