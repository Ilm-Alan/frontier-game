// The `chest` pack: every treasure chest and quest container is a find that belongs where it
// sits, one root per model (src/shared/content/types.ts CHEST_MODELS). The client draws hinged finds shut until opened;
// a stashed expedition sack keeps its rolled-shut shape while searched.
// A hinged model's lid is an anchor carrying its meshes as children; most have a latch (a clip, catch, hasp or strap) on an anchor
// of its own at its foot. Each anchor's `swing` is the turn that opens it, about the anchor's x axis (a lid swings back,
// negative; a latch tips out, positive) or, for a leaf on an upright hinge, its y axis (a door). A lid may be several
// leaves that open together (a locker's two doors, each its own anchor). Every lid's hinge is its lowest back edge, so
// whatever it swings through lies behind it, never in its box; a door's hinge is its outer edge. A model's origin is
// the surface under its middle; it faces +z. Sizes are a little over life, so a find reads from a few metres off on the
// ledge it's tucked on.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { AssetDocument, Paint, Part } from "../core/mesh";
import { extrude, roundedRect } from "../core/shapes";
import type { Vec3 } from "../core/types";
import { CHEST_MODELS, isPlainFind, type ChestModel, type PlainFind } from "../../src/shared/content/types";
import type { PaletteClass } from "../../src/shared/look";
import { FLAT_RANGE, type RecipeRef } from "../../src/shared/recipes";
import { made, meshPart, PAINTS, tone } from "../core/paint";
import { block } from "../core/primitives";

/** A mesh of a model: its name (the model's id prefixes it), its solid in the model's space, its paint, whether it occludes. */
type Piece = readonly [name: string, solid: Manifold, paint: Paint, occludes?: boolean];
/** A moving part: its pivot in the model's space, its opening turn (radians) about `axis` (x unless it says y), and its pieces. */
interface Hinged { at: Vec3; swing: number; axis?: "x" | "y"; pieces: Piece[] }
/** A find's fixed pieces, the lid (one leaf, or the leaves of a pair of doors) and the latch, if it has one. */
interface Find { fixed: Piece[]; lid: Hinged | readonly Hinged[]; latch?: Hinged }

/** A finish in a palette colour; flat matte paint, paper and plastic over FLAT_RANGE. */
const paint = (recipe: RecipeRef, cls: PaletteClass, t: number): Paint =>
  ({ family: "trim", recipe, tint: "colour", color: tone(cls, t), ...(recipe === "matte" && { range: FLAT_RANGE }) });
/** Leather: matte down into its dark folds, over the gain's whole span. */
const hide = (cls: PaletteClass, t: number): Paint => ({ family: "trim", recipe: "matte", tint: "colour", color: tone(cls, t) });
const STEEL = paint("metal", "slate", 0.62), IRON = paint("metal", "graphite", 0.42), CHROME = paint("polished", "slate", 0.85);
const BRASS = paint("polished", "ochre", 0.55), RUBBER = paint("rough", "graphite", 0.2);

// ---- shapes ---------------------------------------------------------------------------------------------------------

/** A slab `w` (x) by `d` (z) from `y0` to `y1`, its upright corners rounded to `r`, centred on x and z. */
function slab(w: number, d: number, y0: number, y1: number, r: number): Manifold {
  return extrude(roundedRect(w, d, r, 6), y1 - y0).rotate([90, 0, 0]).translate([0, (y0 + y1) / 2, 0]);
}
/** `slab`'s box hollowed `wall` thick, open at the top, with a floor `wall` thick. */
function box(w: number, d: number, y0: number, y1: number, r: number, wall: number): Manifold {
  return slab(w, d, y0, y1, r).subtract(slab(w - 2 * wall, d - 2 * wall, y0 + wall, y1 + 0.05, Math.max(0.002, r - wall)));
}
/** A lid over `slab(w, d, …)`: a top `top` thick at `y1`, its skirt down to `y0`, `wall` thick, open below. */
function cap(w: number, d: number, y0: number, y1: number, r: number, wall: number, top = wall): Manifold {
  return slab(w, d, y0, y1, r).subtract(slab(w - 2 * wall, d - 2 * wall, y0 - 0.05, y1 - top, Math.max(0.002, r - wall)));
}
/** A rod along x from `x0` to `x1` through (y, z). */
function rodX(x0: number, x1: number, y: number, z: number, r: number, segments = 16): Manifold {
  return manifold().Manifold.cylinder(x1 - x0, r, r, segments).rotate([0, 90, 0]).translate([x0, y, z]);
}
/** A rod up y from `y0` to `y1` at (x, z). */
function rodY(y0: number, y1: number, x: number, z: number, r: number, segments = 16): Manifold {
  return manifold().Manifold.cylinder(y1 - y0, r, r, segments).rotate([-90, 0, 0]).translate([x, y0, z]);
}
/** A rod along z from `z0` to `z1` through (x, y). */
function rodZ(z0: number, z1: number, x: number, y: number, r: number, segments = 16): Manifold {
  return manifold().Manifold.cylinder(z1 - z0, r, r, segments).translate([x, y, z0]);
}
/** A flat disc `h` thick lying at `y`, an ellipse `a` (x) by `b` (z) round (x, z). */
function disc(a: number, b: number, h: number, x: number, y: number, z: number, segments = 32): Manifold {
  return manifold().Manifold.cylinder(h, 1, 1, segments).rotate([-90, 0, 0]).scale([a, 1, b]).translate([x, y, z]);
}
/** A round cord through `points`: capsules joining each to the next. */
function tube(points: readonly Vec3[], r: number, segments = 10): Manifold {
  const { Manifold } = manifold();
  const ball = (p: Vec3) => Manifold.sphere(r, segments).translate(p);
  return Manifold.union(points.slice(1).map((p, k) => Manifold.hull([ball(points[k]!), ball(p)])));
}
/** `n` + 1 points round centre `c` at radius `a` in the plane of unit axes `u` and `v`, from angle `t0` to `t1`. */
function arc(c: Vec3, u: Vec3, v: Vec3, a: number, t0: number, t1: number, n: number): Vec3[] {
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = t0 + ((t1 - t0) * k) / n, cu = a * Math.cos(t), sv = a * Math.sin(t);
    return [c[0] + u[0] * cu + v[0] * sv, c[1] + u[1] * cu + v[1] * sv, c[2] + u[2] * cu + v[2] * sv] as Vec3;
  });
}
/** A dent pressed `depth` into a surface at `at` whose outward normal is `n`, by a ball of radius `r`. */
function dent(at: Vec3, n: Vec3, r: number, depth: number): Manifold {
  const off = r - depth;
  return manifold().Manifold.sphere(r, 32).translate([at[0] + n[0] * off, at[1] + n[1] * off, at[2] + n[2] * off]);
}
const union = (solids: Manifold[]) => manifold().Manifold.union(solids);

// ---- the finds ------------------------------------------------------------------------------------------------------

/**
 * A dented biscuit tin for the dockhands' dog biscuits. Crimson enamel with a cream band and a cream oval on its lid,
 * a crimson paw print on that. Its lid lifts off and tips back; inside, tissue and two bone biscuits.
 */
function biscuitTin(): Find {
  const W = 0.4, D = 0.28, H = 0.12, R = 0.05, WALL = 0.008;
  const knock = dent([0.1, 0.026, D / 2], [0, 0, 1], 0.05, 0.004);
  const body = union([box(W, D, 0, H, R, WALL), slab(W + 0.008, D + 0.008, 0, 0.012, R + 0.004)]).subtract(knock);
  const band = slab(W + 0.004, D + 0.004, 0.045, 0.085, R + 0.002).subtract(slab(W - 0.004, D - 0.004, 0, 0.2, R - 0.002));
  const lw = W + 0.012, ld = D + 0.012, l0 = 0.095, l1 = 0.135;
  const lid = union([cap(lw, ld, l0, l1, R + 0.006, 0.006), slab(lw + 0.006, ld + 0.006, l0, l0 + 0.008, R + 0.009).subtract(slab(lw - 0.004, ld - 0.004, 0, 1, R))]);
  const plaque = disc(0.12, 0.08, 0.004, 0, l1, 0.005);
  // The paw: its pad and four toes, proud of the oval.
  const paw = union([disc(0.026, 0.021, 0.003, 0, l1 + 0.004, 0.022),
    ...[[-0.034, -0.008], [-0.013, -0.028], [0.013, -0.028], [0.034, -0.008]].map(([x, z]) => disc(0.01, 0.012, 0.003, x!, l1 + 0.004, z! + 0.012))]);
  // Inside: the tissue and two bone biscuits on it.
  const tissue = slab(W - 0.03, D - 0.03, WALL, WALL + 0.006, R - 0.012);
  const bone = (x: number, z: number, turn: number) => {
    const { Manifold } = manifold(), half = 0.035, k = 0.011;
    const ends = [-1, 1].flatMap(s => [-1, 1].map(t => Manifold.sphere(k, 12).translate([s * half, 0, t * k * 0.8])));
    return Manifold.union([Manifold.hull([Manifold.sphere(0.008, 12).translate([-half, 0, 0]), Manifold.sphere(0.008, 12).translate([half, 0, 0])]), ...ends])
      .scale([1, 0.7, 1]).rotate([0, turn, 0]).translate([x, WALL + 0.014, z]);
  };
  const tin = paint("enamel", "crimson", 0.55), cream = paint("enamel", "armour", 0.78);
  return {
    fixed: [["body", body, tin], ["band", band, cream], ["tissue", tissue, paint("cloth", "chalk", 0.85)],
      ["biscuits", union([bone(-0.07, 0.02, 20), bone(0.06, -0.03, -35)]), paint("matte", "ochre", 0.62)]],
    lid: { at: [0, l0, -ld / 2], swing: (-112 * Math.PI) / 180, pieces: [["lid", lid, tin], ["plaque", plaque, cream], ["paw", paw, tin]] },
  };
}

/**
 * The Loader's Lunchbox (Cargo Spine, on the north stack): a sage enamel worker's lunch pail with a domed lid for the
 * flask, dented on its crown, a chrome bail and two steel clasps. Inside, a checked napkin and a bitter orange.
 */
function lunchbox(): Find {
  const W = 0.4, D = 0.22, H = 0.17, WALL = 0.008, R = D / 2 + 0.006;
  const { Manifold } = manifold();
  const body = union([box(W, D, 0.012, H, 0.025, WALL), slab(W - 0.02, D - 0.02, 0, 0.014, 0.02)]);
  // The dome: a half drum along x on the body's rim, its ends closed.
  const half = block([-W / 2 - 0.01, H, -R - 0.01], [W / 2 + 0.01, H + R + 0.01, R + 0.01], 0.001);
  const drum = rodX(-W / 2 - 0.004, W / 2 + 0.004, H, 0, R, 48).intersect(half);
  const hollow = rodX(-W / 2 + 0.003, W / 2 - 0.003, H, 0, R - 0.007, 48).intersect(block([-W, H - 0.05, -R], [W, H + R, R], 0.001));
  const crown = Math.PI * 0.3;
  const dome = drum.subtract(hollow).subtract(dent([-0.09, H + R * Math.cos(crown), R * Math.sin(crown)], [0, Math.cos(crown), Math.sin(crown)], 0.07, 0.006));
  // Rolled steel beads at the seam: the body's rim and the dome's.
  const bead = slab(W + 0.006, D + 0.006, H - 0.014, H, 0.028).subtract(slab(W - 0.01, D - 0.01, 0, 1, 0.02));
  const domeBead = slab(W + 0.016, 2 * R + 0.008, H, H + 0.012, 0.006).subtract(slab(W - 0.004, 2 * R - 0.012, 0, 1, 0.002));
  // The bail: two pivots on the crown's ends and the wire arching over it.
  const top = H + R;
  const bail = union([tube(arc([0, top + 0.004, 0], [1, 0, 0], [0, 1, 0], 0.11, 0, Math.PI, 16), 0.0055),
    ...[-1, 1].map(s => rodX(s * 0.11 - 0.012, s * 0.11 + 0.012, top - 0.006, 0, 0.012, 12))]);
  // The clasps: each from its foot on the body's front up over the lid's rim.
  const clasps = union([-0.13, 0.13].map(x => block([x - 0.018, H - 0.045, D / 2 - 0.002], [x + 0.018, H + 0.035, D / 2 + 0.01], 0.003)));
  const napkin = block([-W / 2 + 0.02, 0.012 + WALL, -D / 2 + 0.02], [W / 2 - 0.02, 0.012 + WALL + 0.008, D / 2 - 0.02], 0.003);
  const orange = Manifold.sphere(0.04, 24).scale([1, 0.92, 1]).translate([0.1, 0.012 + WALL + 0.045, 0.01]);
  const enamel = paint("enamel", "sage", 0.15);
  return {
    fixed: [["body", body, enamel], ["bead", bead, STEEL], ["napkin", napkin, paint("cloth", "crimson", 0.5)], ["orange", orange, paint("enamel", "terracotta", 0.75)]],
    lid: { at: [0, H, -R - 0.004], swing: (-108 * Math.PI) / 180, pieces: [["dome", dome, enamel], ["dome-bead", domeBead, STEEL], ["bail", bail, CHROME]] },
    latch: { at: [0, H - 0.045, D / 2 + 0.004], swing: 0.5, pieces: [["clasps", clasps, STEEL]] },
  };
}

/**
 * The Customs Seizure Case (Cargo Spine, on the south stack): a slate steel strongbox the customs office forgot it
 * impounded, a crimson band round its lid, steel corners, a leather carry strap and a hasp on its front closed by a
 * lead seal on a wire. Inside, a bundle of papers under a tag.
 */
function seizureCase(): Find {
  const W = 0.52, D = 0.34, H = 0.17, WALL = 0.01, L = 0.055;
  const body = union([box(W, D, 0.02, H, 0.02, WALL), ...[-1, 1].map(s => block([s * 0.17 - 0.03, 0, -D / 2 + 0.02], [s * 0.17 + 0.03, 0.022, D / 2 - 0.02], 0.004))]);
  const corners = union([-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * W / 2 - 0.03, 0.02, sz * D / 2 - 0.03], [sx * W / 2 + 0.004, H - 0.005, sz * D / 2 + 0.004], 0.004)
    .translate([sx < 0 ? 0.026 : 0, 0, sz < 0 ? 0.026 : 0]))));
  const lid = union([cap(W + 0.01, D + 0.01, H, H + L, 0.022, 0.01), block([-W / 2 + 0.05, H + L - 0.002, -D / 2 + 0.05], [W / 2 - 0.05, H + L + 0.008, D / 2 - 0.05], 0.004)]);
  const band = slab(W + 0.016, D + 0.016, H + 0.016, H + 0.036, 0.025).subtract(slab(W, D, 0, 1, 0.02));
  // The carry strap across the lid's middle, between two steel loops.
  const loops = union([-1, 1].map(s => block([s * 0.1 - 0.015, H + L, -0.02], [s * 0.1 + 0.015, H + L + 0.018, 0.02], 0.004)));
  const strap = tube([[-0.1, H + L + 0.012, 0], [-0.06, H + L + 0.05, 0], [0.06, H + L + 0.05, 0], [0.1, H + L + 0.012, 0]], 0.009);
  // The hasp, hinged on the body under the lid, folded up over a staple on the lid, the seal hanging on its wire.
  const foot = H - 0.04, front = D / 2 + 0.008;
  const hasp = union([block([-0.03, foot, front - 0.006], [0.03, foot + 0.09, front + 0.004], 0.004), rodX(-0.035, 0.035, foot, front - 0.004, 0.007, 12)]);
  const wire = tube([[0, foot + 0.07, front + 0.006], [0.012, foot + 0.035, front + 0.012], [0.004, foot + 0.005, front + 0.012]], 0.0018, 6);
  const seal = manifold().Manifold.cylinder(0.008, 0.018, 0.018, 20, true).translate([0.004, foot - 0.012, front + 0.012]);
  const papers = block([-0.15, 0.02 + WALL, -0.1], [0.12, 0.02 + WALL + 0.035, 0.08], 0.004);
  const tag = block([0.06, 0.02 + WALL + 0.035, -0.02], [0.14, 0.02 + WALL + 0.037, 0.03], 0.0008);
  const steel = paint("metal", "slate", 0.48);
  return {
    fixed: [["body", body, steel], ["corners", corners, IRON], ["papers", papers, paint("matte", "chalk", 0.8)], ["tag", tag, paint("matte", "crimson", 0.55)]],
    lid: { at: [0, H, -(D + 0.01) / 2], swing: (-105 * Math.PI) / 180, pieces: [["lid", lid, steel], ["band", band, paint("enamel", "crimson", 0.5)],
      ["loops", loops, IRON], ["strap", strap, hide("soil", 0.4)]] },
    latch: { at: [0, foot, front - 0.004], swing: 1.35, pieces: [["hasp", hasp, IRON], ["wire", wire, STEEL, false], ["seal", seal, paint("metal", "chalk", 0.5)]] },
  };
}

/**
 * The Press Fitter's Stash (Fabrication Court, on the press's crown): a terracotta enamel fitter's toolbox with a
 * ridged lid, an upright chrome handle with a rubber grip and a steel catch. Inside, a graphite tray with a spanner
 * and loose bolts.
 */
function fitterToolbox(): Find {
  const W = 0.52, D = 0.22, H = 0.18, WALL = 0.008;
  const { Manifold } = manifold();
  const body = union([box(W, D, 0.012, H, 0.012, WALL), slab(W - 0.03, D - 0.02, 0, 0.014, 0.01)]);
  const lip = block([-W / 2 - 0.004, H - 0.012, -D / 2 - 0.004], [W / 2 + 0.004, H, D / 2 + 0.004], 0.003).subtract(block([-W / 2 + WALL, 0, -D / 2 + WALL], [W / 2 - WALL, 1, D / 2 - WALL], 0.001));
  // The ridged lid: its rim and a narrower ridge, hulled, hollowed from below.
  const ridge = (inset: number, y0: number) => Manifold.hull([block([-W / 2 - 0.004 + inset, y0, -D / 2 - 0.004 + inset], [W / 2 + 0.004 - inset, H + 0.018, D / 2 + 0.004 - inset], 0.004),
    block([-W / 2 + 0.01 + inset, H + 0.06 - inset, -D * 0.27 + inset], [W / 2 - 0.01 - inset, H + 0.07 - inset, D * 0.27 - inset], 0.004)]);
  const lid = ridge(0, H).subtract(ridge(0.008, H - 0.02));
  const handle = union([...[-1, 1].map(s => block([s * 0.12 - 0.012, H + 0.06, -0.012], [s * 0.12 + 0.012, H + 0.115, 0.012], 0.004)),
    rodX(-0.13, 0.13, H + 0.11, 0, 0.009)]);
  const grip = rodX(-0.075, 0.075, H + 0.11, 0, 0.016, 20);
  const foot = H - 0.05, front = D / 2;
  const catchPlate = union([block([-0.028, foot, front - 0.002], [0.028, foot + 0.085, front + 0.008], 0.003), rodX(-0.012, 0.012, foot + 0.05, front + 0.016, 0.006, 12)]);
  const tray = box(W - 0.03, D - 0.03, H - 0.07, H - 0.02, 0.008, 0.005);
  const spanner = union([block([-0.12, 0, -0.008], [0.08, 0.006, 0.008], 0.002),
    manifold().Manifold.cylinder(0.006, 0.022, 0.022, 20).rotate([-90, 0, 0]).translate([0.1, 0, 0]).subtract(block([0.105, -0.01, -0.009], [0.14, 0.02, 0.009], 0.001)),
    manifold().Manifold.cylinder(0.006, 0.018, 0.018, 20).rotate([-90, 0, 0]).translate([-0.135, 0, 0]).subtract(rodY(-0.01, 0.02, -0.135, 0, 0.01, 6))])
    .rotate([0, 12, 0]).translate([0.02, H - 0.065, 0.01]);
  const bolts = union([[-0.17, -0.03], [-0.15, 0.02], [-0.19, 0.035], [0.17, -0.04]].map(([x, z]) => rodY(H - 0.065, H - 0.05, x!, z!, 0.007, 6)));
  const enamel = paint("enamel", "terracotta", 0.52);
  return {
    fixed: [["body", body, enamel], ["lip", lip, enamel], ["tray", tray, paint("enamel", "graphite", 0.45)], ["spanner", spanner, STEEL], ["bolts", bolts, CHROME]],
    lid: { at: [0, H, -D / 2 - 0.004], swing: (-105 * Math.PI) / 180, pieces: [["lid", lid, enamel], ["handle", handle, CHROME], ["grip", grip, RUBBER]] },
    latch: { at: [0, foot, front + 0.003], swing: 0.45, pieces: [["catch", catchPlate, STEEL]] },
  };
}

/**
 * The Welder's Rod Tin (Fabrication Court, on the welding bay's hood): an olive enamel rod oven, a drum lying on two
 * saddles with graphite end caps, a dial on one and its cord off the other, a hatch along its top on a pin, a strap
 * handle and a front toggle. Inside, a bundle of rods.
 */
function rodTin(): Find {
  const L = 0.56, R = 0.09, Y = 0.035 + R, CUT = 0.025, WALL = 0.006;
  const shell = rodX(-L / 2, L / 2, Y, 0, R, 48).subtract(rodX(-L / 2 + 0.012, L / 2 - 0.012, Y, 0, R - WALL, 48));
  const opening = block([-L / 2 + 0.05, Y + CUT, -R - 0.01], [L / 2 - 0.05, Y + R + 0.01, R + 0.01], 0.001);
  const hatch = shell.intersect(opening), drum = shell.subtract(opening);
  const caps = union([-1, 1].map(s => rodX(s > 0 ? L / 2 - 0.012 : -L / 2 - 0.012, s > 0 ? L / 2 + 0.012 : -L / 2 + 0.012, Y, 0, R + 0.01, 48)));
  const bands = union([-1, 1].map(s => rodX(s * (L / 2 - 0.05) - 0.008, s * (L / 2 - 0.05) + 0.008, Y, 0, R + 0.004, 48).subtract(opening)));
  const saddles = union([-1, 1].map(s => block([s * 0.17 - 0.025, 0, -R * 0.8], [s * 0.17 + 0.025, Y - R * 0.55, R * 0.8], 0.006)
    .subtract(rodX(s * 0.17 - 0.03, s * 0.17 + 0.03, Y, 0, R + 0.004, 48))));
  const hinge = -Math.sqrt(R * R - CUT * CUT);
  const pin = rodX(-L / 2 + 0.06, L / 2 - 0.06, Y + CUT, hinge - 0.004, 0.006, 12);
  const handle = union([...[-1, 1].map(s => block([s * 0.07 - 0.01, Y + R - 0.004, -0.012], [s * 0.07 + 0.01, Y + R + 0.03, 0.012], 0.003)),
    block([-0.08, Y + R + 0.022, -0.014], [0.08, Y + R + 0.034, 0.014], 0.004)]);
  const dialFace = rodX(L / 2 + 0.012, L / 2 + 0.018, Y + 0.02, 0.02, 0.026, 28);
  const needle = block([L / 2 + 0.018, Y + 0.018, 0.012], [L / 2 + 0.021, Y + 0.022, 0.04], 0.0008);
  const cord = tube([[-L / 2 - 0.012, Y - 0.03, 0.02], [-L / 2 - 0.05, Y - 0.06, 0.05], [-L / 2 - 0.07, 0.012, 0.1], [-L / 2 - 0.02, 0.012, 0.17], [-L / 2 + 0.06, 0.012, 0.19]], 0.009);
  const foot = Y - 0.02, front = R;
  const toggle = union([block([-0.02, foot, front - 0.006], [0.02, foot + 0.06, front + 0.006], 0.003), rodX(-0.024, 0.024, foot + 0.055, front + 0.008, 0.006, 12)]);
  const rods = union(Array.from({ length: 9 }, (_, k) => rodX(-L / 2 + 0.03, L / 2 - 0.03, Y - R + 0.016 + (k % 3) * 0.009, -0.025 + Math.floor(k / 3) * 0.014 + (k % 3) * 0.004, 0.004, 8)));
  const enamel = paint("enamel", "olive", 0.7);
  return {
    fixed: [["drum", drum, enamel], ["caps", caps, IRON], ["bands", bands, IRON], ["saddles", saddles, IRON], ["pin", pin, STEEL],
      ["dial", dialFace, paint("enamel", "armour", 0.85)], ["needle", needle, paint("enamel", "crimson", 0.5)], ["cord", cord, RUBBER], ["rods", rods, STEEL]],
    lid: { at: [0, Y + CUT, hinge], swing: (-115 * Math.PI) / 180, pieces: [["hatch", hatch, enamel], ["handle", handle, STEEL]] },
    latch: { at: [0, foot, front], swing: 0.55, pieces: [["toggle", toggle, STEEL]] },
  };
}

/**
 * The Rigger's Tool Roll (Heavy Lift Bay, on the east catwalk): an olive canvas roll left lying flat, the tools' heads
 * under its flap, their handles out of the pockets in front (a crimson screwdriver among the spanners), and a leather
 * strap buckled over both. Opened, the strap drops, the flap falls back flat behind it and the spanners' heads show.
 */
function toolRoll(): Find {
  const W = 0.7, D = 0.36, T = 0.025, FOLD = 0.055, FLAP = 0.02;
  const { Manifold } = manifold();
  const base = union([block([-W / 2, 0, -D / 2], [W / 2, T, D / 2], 0.008),
    rodX(-W / 2, W / 2, FOLD / 2, -D / 2 + 0.005, FOLD / 2, 20).intersect(block([-W, 0, -D / 2 - 0.05], [W, FOLD, -D / 2 + 0.005], 0.001))]);
  // The pocket band across the front half, its stitched seams between the tools.
  const xs = [-0.25, -0.14, -0.03, 0.08, 0.2];
  const pockets = block([-W / 2 + 0.02, T, -0.01], [W / 2 - 0.02, T + 0.022, D / 2 - 0.03], 0.006)
    .subtract(union([-0.195, -0.085, 0.025, 0.14, 0.26].map(x => block([x - 0.002, T + 0.017, -0.02], [x + 0.002, T + 0.03, D], 0.0005))));
  // The tools, heads to the back under the flap, ends out of the pockets: three spanners, a screwdriver, a marlinspike.
  const y = T + 0.006, tip = D / 2 + 0.012;
  const spanner = (x: number, length: number, head: number) => union([block([x - 0.008, y - 0.004, -0.02 - length], [x + 0.008, y + 0.004, tip], 0.002),
    Manifold.cylinder(0.008, head, head, 20).rotate([-90, 0, 0]).translate([x, y - 0.004, -0.02 - length]).subtract(block([x - head * 0.45, y - 0.01, -0.02 - length - head * 1.2], [x + head * 0.45, y + 0.01, -0.02 - length], 0.001)),
    Manifold.cylinder(0.008, head * 0.8, head * 0.8, 20).rotate([-90, 0, 0]).translate([x, y - 0.004, tip]).subtract(rodY(0, 1, x, tip, head * 0.45, 12))]);
  const steelTools = union([spanner(xs[0]!, 0.11, 0.026), spanner(xs[1]!, 0.09, 0.022), spanner(xs[2]!, 0.07, 0.019),
    rodZ(-0.13, 0.1, xs[3]!, y, 0.004, 8), Manifold.cylinder(0.26, 0.002, 0.009, 12).translate([xs[4]!, y, -0.15]), rodZ(0.11, 0.14, xs[4]!, y + 0.002, 0.012, 14)]);
  const handle = rodZ(0.1, tip + 0.03, xs[3]!, y + 0.004, 0.013, 14);
  // The flap over the back half, hinged at the top of the fold.
  const flap = block([-W / 2, FOLD - 0.022, -D / 2 + 0.005], [W / 2, FOLD, FLAP], 0.008);
  // The strap: stitched up the roll's front, then back over the pockets and the flap with a brass buckle on the
  // pockets. Unbuckled, its loose run flips forward off the front edge, its end on the floor.
  const front = D / 2 + 0.008, leather = hide("soil", 0.38);
  const foot = block([-0.03, 0.002, front - 0.004], [0.03, FOLD + 0.006, front + 0.002], 0.002);
  const strap = block([-0.03, FOLD, -0.06], [0.03, FOLD + 0.006, front + 0.002], 0.002);
  const buckle = block([-0.034, FOLD + 0.004, 0.08], [0.034, FOLD + 0.01, 0.11], 0.002).subtract(block([-0.026, 0, 0.086], [0.026, 1, 0.104], 0.001));
  // Laid open the flap falls just past flat, its far edge on the floor.
  const swing = -(Math.PI + Math.asin(FOLD / (FLAP + D / 2)));
  const canvas = paint("cloth", "olive", 0.62);
  return {
    fixed: [["base", base, canvas], ["pockets", pockets, paint("cloth", "olive", 0.48)], ["tools", steelTools, STEEL], ["handle", handle, paint("enamel", "crimson", 0.5)],
      ["strap-foot", foot, leather]],
    lid: { at: [0, FOLD, -D / 2 + 0.005], swing, pieces: [["flap", flap, canvas]] },
    latch: { at: [0, FOLD + 0.006, front + 0.002], swing: Math.PI + Math.asin(FOLD / (front + 0.06)), pieces: [["strap", strap, leather], ["buckle", buckle, BRASS]] },
  };
}

/**
 * The Crane Driver's Tuck Box (Heavy Lift Bay, on the north-west stub by the Reactor door): a varnished wooden tuck box
 * with plank seams, steel corner angles and lid straps, rope handles and a brass catch with its padlock hanging open.
 * Inside, a folded blanket and a crimson flask with its chrome cup.
 */
function tuckBox(): Find {
  const W = 0.56, D = 0.34, H = 0.24, WALL = 0.018, L = 0.06;
  const seams = union([0.08, 0.16].flatMap(y => [-1, 1].map(s => block([-W, y - 0.002, s * D / 2 - 0.004], [W, y + 0.002, s * D / 2 + 0.004], 0.0005))));
  const body = box(W, D, 0, H, 0.006, WALL).subtract(seams);
  const angles = union([-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * W / 2 - 0.035, 0.005, sz * D / 2 - 0.035], [sx * W / 2 + 0.004, H - 0.008, sz * D / 2 + 0.004], 0.003)
    .subtract(block([sx * W / 2 - 0.04, 0, sz * D / 2 - 0.04], [sx * W / 2 - 0.002, H, sz * D / 2 - 0.002], 0.001).translate([sx < 0 ? 0.044 : 0, 0, sz < 0 ? 0.044 : 0])))));
  const rope = union([-1, 1].flatMap(s => [tube(arc([s * (W / 2 + 0.012), 0.175, 0], [0, 0, 1], [0, -1, 0], 0.055, 0, Math.PI, 12), 0.008),
    rodX(s > 0 ? W / 2 - 0.002 : -W / 2 - 0.01, s > 0 ? W / 2 + 0.01 : -W / 2 + 0.002, 0.175, 0.055, 0.012, 10),
    rodX(s > 0 ? W / 2 - 0.002 : -W / 2 - 0.01, s > 0 ? W / 2 + 0.01 : -W / 2 + 0.002, 0.175, -0.055, 0.012, 10)]));
  const lid = block([-W / 2 - 0.008, H, -D / 2 - 0.008], [W / 2 + 0.008, H + L, D / 2 + 0.008], 0.008).subtract(block([-W / 2 + 0.01, H - 0.02, -D / 2 + 0.01], [W / 2 - 0.01, H + L - 0.016, D / 2 - 0.01], 0.002));
  const straps = union([-0.17, 0.17].map(x => union([block([x - 0.022, H + L - 0.002, -D / 2 - 0.012], [x + 0.022, H + L + 0.003, D / 2 + 0.012], 0.0015),
    block([x - 0.022, H + 0.01, D / 2 + 0.008], [x + 0.022, H + L + 0.003, D / 2 + 0.013], 0.0015)])));
  const foot = H - 0.05, front = D / 2 + 0.004;
  const catchPlate = union([block([-0.022, foot, front - 0.002], [0.022, foot + 0.09, front + 0.006], 0.003), tube(arc([0, foot + 0.03, front + 0.012], [1, 0, 0], [0, 1, 0], 0.012, Math.PI, 2 * Math.PI, 8), 0.003, 8)]);
  const padlock = block([-0.016, foot - 0.012, front + 0.006], [0.016, foot + 0.018, front + 0.022], 0.005);
  const blanket = block([-W / 2 + 0.03, WALL, -D / 2 + 0.03], [0.08, WALL + 0.06, D / 2 - 0.03], 0.02);
  const flask = rodY(WALL, WALL + 0.19, 0.17, 0, 0.042, 28), cup = rodY(WALL + 0.19, WALL + 0.215, 0.17, 0, 0.046, 28);
  return {
    fixed: [["body", body, paint("wood", "wood", 0.45)], ["angles", angles, IRON], ["rope", rope, paint("cloth", "armour", 0.5)],
      ["blanket", blanket, paint("cloth", "olive", 0.6)], ["flask", flask, paint("enamel", "crimson", 0.55)], ["cup", cup, CHROME]],
    lid: { at: [0, H, -D / 2 - 0.008], swing: (-105 * Math.PI) / 180, pieces: [["lid", lid, paint("wood", "wood", 0.5)], ["straps", straps, IRON]] },
    latch: { at: [0, foot, front + 0.001], swing: 0.5, pieces: [["catch", catchPlate, BRASS], ["padlock", padlock, BRASS]] },
  };
}

/**
 * The Drone Tech's Parts Case (Recovery Deck, on the hoist's beam): a graphite organiser case kept from the strays, its
 * clear lid in a graphite frame, two chrome clips and a fold-down handle. Its compartments hold coils, springs, fuses
 * and bolts in their colours.
 */
function partsCase(): Find {
  const W = 0.46, D = 0.3, H = 0.07, WALL = 0.006, L = 0.032;
  const body = box(W, D, 0, H, 0.015, WALL);
  const cells = 4, rows = 3;
  const dividers = union([...Array.from({ length: cells - 1 }, (_, k) => block([-W / 2 + ((k + 1) * W) / cells - 0.002, WALL, -D / 2 + WALL], [-W / 2 + ((k + 1) * W) / cells + 0.002, H - 0.006, D / 2 - WALL], 0.0005)),
    ...Array.from({ length: rows - 1 }, (_, k) => block([-W / 2 + WALL, WALL, -D / 2 + ((k + 1) * D) / rows - 0.002], [W / 2 - WALL, H - 0.006, -D / 2 + ((k + 1) * D) / rows + 0.002], 0.0005))]);
  const cell = (i: number, j: number): Vec3 => [-W / 2 + ((i + 0.5) * W) / cells, WALL, -D / 2 + ((j + 0.5) * D) / rows];
  const { Manifold } = manifold();
  const coils = union([[0, 0], [2, 1], [3, 2]].flatMap(([i, j]) => [-0.02, 0.02].map(dx => { const [x, y, z] = cell(i!, j!); return rodY(y, y + 0.028, x + dx, z, 0.016, 18); })));
  const springs = union([[1, 0], [0, 2]].flatMap(([i, j]) => [-0.025, 0, 0.025].map(dz => { const [x, y, z] = cell(i!, j!); return tube(Array.from({ length: 13 }, (_, k) => [x - 0.03 + k * 0.005, y + 0.012 + 0.008 * Math.sin(k * 1.6), z + dz + 0.008 * Math.cos(k * 1.6)] as Vec3), 0.0025, 6); })));
  const fuses = union([[3, 0], [1, 2]].flatMap(([i, j]) => [-0.03, 0, 0.03].map(dx => { const [x, y, z] = cell(i!, j!); return rodZ(z - 0.025, z + 0.025, x + dx, y + 0.008, 0.008, 12); })));
  const bolts = union([[1, 1], [2, 0], [0, 1], [2, 2], [3, 1]].flatMap(([i, j], n) => [-1, 0, 1].map(k => { const [x, y, z] = cell(i!, j!); return Manifold.cylinder(0.008, 0.009, 0.009, 6).rotate([-90, 0, 0]).translate([x + k * 0.025, y, z + ((k + n) % 2) * 0.02 - 0.01]); })));
  const frame = cap(W + 0.008, D + 0.008, H, H + L, 0.018, 0.012, 0.008).subtract(slab(W - 0.06, D - 0.06, H + L - 0.012, H + L + 0.01, 0.01));
  const glass = slab(W - 0.05, D - 0.05, H + L - 0.008, H + L - 0.004, 0.012);
  const label = block([-0.08, H + 0.006, D / 2 + 0.003], [0.08, H + 0.022, D / 2 + 0.006], 0.001);
  const foot = H - 0.03, front = D / 2;
  const clips = union([-0.15, 0.15].map(x => block([x - 0.016, foot, front - 0.001], [x + 0.016, foot + 0.05, front + 0.009], 0.003)));
  const handle = union([tube([[-0.07, H - 0.012, front + 0.006], [-0.07, H - 0.035, front + 0.03], [0.07, H - 0.035, front + 0.03], [0.07, H - 0.012, front + 0.006]], 0.007)]);
  const plastic = paint("matte", "graphite", 0.42);
  return {
    fixed: [["body", body, plastic], ["dividers", dividers, plastic], ["coils", coils, paint("metal", "terracotta", 0.6)], ["springs", springs, STEEL],
      ["fuses", fuses, paint("enamel", "crimson", 0.55)], ["bolts", bolts, BRASS], ["handle", handle, plastic]],
    lid: { at: [0, H, -(D + 0.008) / 2], swing: (-108 * Math.PI) / 180, pieces: [["frame", frame, plastic], ["glass", glass, { family: "glass" }, false],
      ["label", label, paint("matte", "chalk", 0.85)]] },
    latch: { at: [0, foot, front + 0.004], swing: 0.6, pieces: [["clips", clips, CHROME]] },
  };
}

/**
 * The Ship-Spotter's Pack (Observation, on the berth cradle's crown, the best seat for traffic): a brown leather
 * satchel, its flap held by two buckled straps, its shoulder strap fallen behind it. Opened, the flap falls back on its
 * strap and shows the binoculars and the crimson logbook inside.
 */
function satchel(): Find {
  const W = 0.38, D = 0.13, H = 0.28;
  const { Manifold } = manifold();
  const shape = (inset: number, top: number) => Manifold.hull([slab(W - 2 * inset, D - 2 * inset, inset, inset + 0.02, 0.045 - inset), slab(W - 0.03 - 2 * inset, D - 0.02 - 2 * inset, top - 0.02, top, 0.04 - inset)]);
  const body = shape(0, H).subtract(shape(0.007, H + 0.05));
  const ends = union([-1, 1].map(s => block([s * (W / 2 - 0.006) - 0.01, H * 0.62, -0.012], [s * (W / 2 - 0.006) + 0.01, H * 0.62 + 0.03, 0.012], 0.004)));
  const strap = tube([[-W / 2 + 0.004, H * 0.62 + 0.015, 0], [-W / 2 - 0.015, H * 0.45, -0.07], [-W / 2 + 0.01, 0.012, -0.2], [0, 0.009, -0.24],
    [W / 2 - 0.01, 0.012, -0.2], [W / 2 + 0.015, H * 0.45, -0.07], [W / 2 - 0.004, H * 0.62 + 0.015, 0]], 0.009);
  // The flap, over the mouth and down the front, its corners rounded.
  const fd = D / 2 + 0.008;
  const flap = union([slab(W + 0.004, D + 0.016, H, H + 0.012, 0.035),
    Manifold.hull([block([-W / 2, H * 0.56, fd - 0.01], [W / 2, H + 0.012, fd], 0.004), slab(W - 0.08, 0.01, H * 0.48, H * 0.5, 0.004).translate([0, 0, fd - 0.005])])]);
  const binoculars = union([-0.03, 0.03].map(x => rodY(0.03, H - 0.012, x - 0.07, -0.01, 0.024, 20)));
  const bridge = block([-0.1, H - 0.05, -0.02], [-0.04, H - 0.03, 0.0], 0.004);
  const logbook = block([0.02, 0.01, -0.04], [0.16, H - 0.02, -0.02], 0.004);
  const foot = 0.055;
  const straps = union([-0.1, 0.1].map(x => block([x - 0.015, foot, fd - 0.004], [x + 0.015, H * 0.6, fd + 0.003], 0.002)));
  const buckles = union([-0.1, 0.1].map(x => block([x - 0.02, H * 0.47, fd], [x + 0.02, H * 0.47 + 0.032, fd + 0.006], 0.002)
    .subtract(block([x - 0.013, H * 0.47 + 0.006, fd - 0.01], [x + 0.013, H * 0.47 + 0.026, fd + 0.01], 0.001))));
  const leather = hide("wood", 0.42), dark = hide("soil", 0.32);
  return {
    fixed: [["body", body, leather], ["ends", ends, BRASS], ["shoulder", strap, dark], ["binoculars", binoculars, RUBBER], ["bridge", bridge, CHROME],
      ["logbook", logbook, paint("cloth", "crimson", 0.5)]],
    lid: { at: [0, H, -D / 2 - 0.008], swing: (-158 * Math.PI) / 180, pieces: [["flap", flap, leather]] },
    latch: { at: [0, foot, fd], swing: 1.2, pieces: [["straps", straps, dark], ["buckles", buckles, BRASS]] },
  };
}

/**
 * The Gardener's Seed Box (Garden Terrace, on top of the potting bench's hutch): a pale pine slatted box with a sloped
 * sage lid, a wooden knob and a brass hook; a trowel and a ball of twine beside it. Inside, seed packets on end.
 */
function seedBox(): Find {
  const W = 0.48, D = 0.3, H = 0.13, POST = 0.03, SLAT = 0.012;
  const posts = union([-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * W / 2 - (sx > 0 ? POST : 0), 0, sz * D / 2 - (sz > 0 ? POST : 0)], [sx * W / 2 + (sx < 0 ? POST : 0), H, sz * D / 2 + (sz < 0 ? POST : 0)], 0.003))));
  const slats = union([[0.008, 0.06], [0.072, H - 0.004]].flatMap(([y0, y1]) => [
    ...[-1, 1].map(s => block([-W / 2 + 0.004, y0!, s * D / 2 - SLAT / 2], [W / 2 - 0.004, y1!, s * D / 2 + SLAT / 2], 0.002)),
    ...[-1, 1].map(s => block([s * W / 2 - SLAT / 2, y0!, -D / 2 + 0.004], [s * W / 2 + SLAT / 2, y1!, D / 2 - 0.004], 0.002))]));
  const floor = block([-W / 2 + 0.01, 0, -D / 2 + 0.01], [W / 2 - 0.01, 0.01, D / 2 - 0.01], 0.002);
  // The lid slopes down to the front: hinged along its back, higher edge.
  const back = H + 0.04, frontY = H;
  const { Manifold } = manifold();
  const lid = Manifold.hull([block([-W / 2 - 0.01, back - 0.022, -D / 2 - 0.012], [W / 2 + 0.01, back, -D / 2 + 0.01], 0.004),
    block([-W / 2 - 0.01, frontY, D / 2 - 0.01], [W / 2 + 0.01, frontY + 0.022, D / 2 + 0.014], 0.004)]);
  const knob = rodZ(D / 2 + 0.012, D / 2 + 0.03, 0, frontY + 0.012, 0.012, 14);
  const foot = H - 0.05, front = D / 2 + SLAT / 2;
  const hook = union([block([-0.004, foot, front - 0.002], [0.004, foot + 0.068, front + 0.004], 0.0015), rodX(-0.008, 0.008, foot + 0.004, front + 0.002, 0.006, 10)]);
  const packets = union(Array.from({ length: 7 }, (_, k) => block([-0.18 + k * 0.05, 0.01, -0.06], [-0.18 + k * 0.05 + 0.004, 0.105 - (k % 3) * 0.01, 0.06], 0.001)
    .rotate([0, 0, (k - 3) * 2.5]).translate([0, 0, (k % 2) * 0.02])));
  const tops = union(Array.from({ length: 7 }, (_, k) => block([-0.18 + k * 0.05 - 0.0005, 0.08 - (k % 3) * 0.01, -0.0605], [-0.18 + k * 0.05 + 0.0045, 0.105 - (k % 3) * 0.01, 0.0605], 0.0008)
    .rotate([0, 0, (k - 3) * 2.5]).translate([0, 0, (k % 2) * 0.02])));
  const blade = Manifold.hull([block([-0.03, 0, -0.03], [0.03, 0.008, 0.01], 0.002), block([-0.006, 0, 0.06], [0.006, 0.006, 0.07], 0.002)]).translate([W / 2 + 0.07, 0, 0.0]);
  const trowelHandle = rodZ(-0.12, -0.03, W / 2 + 0.07, 0.018, 0.016, 14);
  const twine = rodY(0, 0.06, -W / 2 - 0.08, 0.06, 0.04, 24);
  return {
    fixed: [["posts", posts, paint("wood", "wood", 0.78)], ["slats", slats, paint("wood", "wood", 0.82)], ["floor", floor, paint("wood", "wood", 0.7)],
      ["packets", packets, paint("matte", "chalk", 0.85)], ["packet-tops", tops, paint("enamel", "ochre", 0.6)], ["trowel", blade, STEEL],
      ["trowel-handle", trowelHandle, paint("wood", "wood", 0.4)], ["twine", twine, paint("cloth", "ochre", 0.5)]],
    lid: { at: [0, back - 0.022, -D / 2 - 0.012], swing: (-100 * Math.PI) / 180, pieces: [["lid", lid, paint("matte", "sage", 0.6)], ["knob", knob, paint("wood", "wood", 0.4)]] },
    latch: { at: [0, foot, front + 0.001], swing: 0.6, pieces: [["hook", hook, BRASS]] },
  };
}

/**
 * The Shift Medic's Kit (Reactor Heart, on the west stack): a cream enamel first-aid case with a raised crimson cross
 * on its lid, recessed grips at its ends and two steel catches. Inside, a crimson tray of bandage rolls and two vials.
 */
function medicKit(): Find {
  const W = 0.44, D = 0.26, H = 0.14, WALL = 0.008, L = 0.05;
  const { Manifold } = manifold();
  const grips = union([-1, 1].map(s => block([s * W / 2 - 0.012, H * 0.45, -0.05], [s * W / 2 + 0.012, H * 0.7, 0.05], 0.006)));
  const body = union([box(W, D, 0.01, H, 0.03, WALL), slab(W - 0.03, D - 0.03, 0, 0.012, 0.02)]).subtract(grips);
  const lid = Manifold.hull([cap(W + 0.008, D + 0.008, H, H + L - 0.015, 0.032, 0.008, 0.035), slab(W - 0.04, D - 0.04, H + L - 0.006, H + L, 0.02)])
    .subtract(slab(W - 0.008, D - 0.008, H - 0.05, H + L - 0.008, 0.026));
  const cross = union([block([-0.065, H + L - 0.002, -0.022], [0.065, H + L + 0.006, 0.022], 0.003), block([-0.022, H + L - 0.002, -0.065], [0.022, H + L + 0.006, 0.065], 0.003)]);
  const foot = H - 0.04, front = D / 2;
  const catches = union([-0.13, 0.13].map(x => block([x - 0.02, foot, front - 0.002], [x + 0.02, foot + 0.068, front + 0.008], 0.003)));
  const tray = box(W - 0.03, D - 0.03, 0.01 + WALL, 0.06, 0.02, 0.005);
  const rolls = union([[-0.14, -0.04], [-0.06, -0.04], [-0.14, 0.04]].map(([x, z]) => rodX(x! - 0.03, x! + 0.03, 0.055, z!, 0.032, 24)));
  const vials = union([0.06, 0.1].map(x => rodY(0.02, 0.1, x, 0.03, 0.013, 16)));
  const stoppers = union([0.06, 0.1].map(x => rodY(0.1, 0.115, x, 0.03, 0.011, 16)));
  const enamel = paint("enamel", "armour", 0.85);
  return {
    fixed: [["body", body, enamel], ["tray", tray, paint("enamel", "crimson", 0.45)], ["rolls", rolls, paint("cloth", "chalk", 0.9)],
      ["vials", vials, paint("enamel", "ochre", 0.6)], ["stoppers", stoppers, RUBBER]],
    lid: { at: [0, H, -(D + 0.008) / 2], swing: (-105 * Math.PI) / 180, pieces: [["lid", lid, enamel], ["cross", cross, paint("enamel", "crimson", 0.52)]] },
    latch: { at: [0, foot, front + 0.003], swing: 0.45, pieces: [["catches", catches, STEEL]] },
  };
}

/**
 * The Recovery Locker (Faraday Station, Recovery Deck, world.ts `recovery-crew-locker`): the drone tech's sidearm
 * locker, whose graphite carcass, shelves and pistol cases stand in the room as a measured prop (build/station/industry.ts
 * `recoveryLocker`, the same 0.9 × 2 × 0.5 m footprint at the same spot and turn). This is what moves: its two panelled
 * chalk doors on steel hinges with brass handles and the engineering-red stripe across them, each swinging out on the
 * hinge at its outer edge. The doors and the carcass's front are those of a supply locker (industry.ts `supplyLocker`).
 */
function recoveryLocker(): Find {
  const W = 0.9, H = 2, D = 0.5, face = D / 2 - 0.04, open = (110 * Math.PI) / 180;
  const door = (s: -1 | 1): Hinged => {
    const outer = s * (W / 2 - 0.05), [x0, x1] = [s * 0.025, outer].sort((a, b) => a - b) as [number, number];
    const hinge = s > 0 ? [W / 2 - 0.1, W / 2 - 0.04] as const : [-W / 2 + 0.04, -W / 2 + 0.1] as const;
    const side = s > 0 ? "right" : "left";
    return {
      at: [outer, 0, face + 0.01], swing: s * open, axis: "y",
      pieces: [
        [`door-${side}`, block([x0, 0.1, face - 0.01], [x1, H - 0.17, face + 0.03], 0.002), PAINTS.shell],
        [`handle-${side}`, block([s * 0.1 - 0.03, H * 0.42, face + 0.02], [s * 0.1 + 0.03, H * 0.62, face + 0.06], 0.002), PAINTS.brass],
        [`hinges-${side}`, union([0.3, H - 0.62].map(y => block([hinge[0], y, face + 0.025], [hinge[1], y + 0.12, face + 0.045], 0.002))), PAINTS.steel],
        [`stripe-${side}`, block([x0, H * 0.28, face + 0.025], [x1, H * 0.28 + 0.08, face + 0.05], 0.002), made("enamel", "crimson", 0.5)],
      ],
    };
  };
  return { fixed: [], lid: [door(-1), door(1)] };
}

/**
 * The Family Locker (Tycho, the old port's quarters): the locker each family of the shipyard kept by its can's door,
 * left packed when the yard shut. A waist-high steel cabinet on four short feet, bare and scuffed, with one door in
 * the yard's faded cyan on steel hinges at its right edge, a brass pull and a blank brass number plate. Inside, one
 * shelf; on it a cream biscuit tin with a cyan band, and under it a folded grey blanket. In play it reads from across
 * a street as a small cyan-doored cabinet beside a dead can's airlock, one at each door.
 */
function familyLocker(): Find {
  const W = 0.62, H = 1.15, D = 0.46, foot = 0.08, wall = 0.025, face = D / 2;
  const carcass = block([-W / 2, foot, -D / 2], [W / 2, H, face - 0.012], 0.006)
    .subtract(block([-W / 2 + wall, foot + wall, -D / 2 + wall], [W / 2 - wall, H - wall, face + 0.05], 0.003));
  const feet = union([-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * (W / 2 - 0.07) - 0.035, 0, sz * (D / 2 - 0.07) - 0.035], [sx * (W / 2 - 0.07) + 0.035, foot + 0.01, sz * (D / 2 - 0.07) + 0.035], 0.004))));
  const shelf = block([-W / 2 + wall - 0.002, 0.62, -D / 2 + wall - 0.002], [W / 2 - wall + 0.002, 0.64, face - 0.04], 0.002);
  const tin = slab(0.3, 0.2, 0.64, 0.76, 0.02).translate([-0.04, 0, -0.02]), band = slab(0.304, 0.204, 0.685, 0.715, 0.021).translate([-0.04, 0, -0.02]);
  const blanket = union([0, 1, 2].map(k => block([-0.2, foot + wall + k * 0.045, -0.15], [0.2, foot + wall + 0.04 + k * 0.045, 0.12], 0.012)));
  const hinge = W / 2 - 0.03;
  return {
    fixed: [["carcass", carcass, STEEL], ["feet", feet, IRON], ["shelf", shelf, STEEL], ["tin", tin, paint("enamel", "chalk", 0.82)],
      ["tin-band", band, paint("enamel", "cyan", 0.5)], ["blanket", blanket, paint("cloth", "slate", 0.5)]],
    lid: {
      at: [hinge, 0, face], swing: (110 * Math.PI) / 180, axis: "y",
      pieces: [
        ["door", block([-W / 2 + 0.012, foot + 0.012, face - 0.01], [W / 2 - 0.012, H - 0.012, face + 0.022], 0.003), paint("enamel", "cyan", 0.4)],
        ["pull", block([-W / 2 + 0.07, H * 0.5, face + 0.02], [-W / 2 + 0.11, H * 0.64, face + 0.055], 0.004), BRASS],
        ["plate", block([-0.07, H - 0.2, face + 0.02], [0.07, H - 0.13, face + 0.028], 0.002), BRASS],
        ["hinges", union([0.28, H - 0.3].map(y => block([hinge - 0.05, y, face + 0.02], [hinge + 0.012, y + 0.1, face + 0.036], 0.002))), STEEL],
      ],
    },
  };
}

const FINDS: Readonly<Record<Exclude<ChestModel, PlainFind>, () => Find>> = {
  "biscuit-tin": biscuitTin, lunchbox, "seizure-case": seizureCase, "fitter-toolbox": fitterToolbox, "rod-tin": rodTin, "tool-roll": toolRoll,
  "tuck-box": tuckBox, "parts-case": partsCase, satchel, "seed-box": seedBox, "medic-kit": medicKit, "recovery-locker": recoveryLocker,
  "family-locker": familyLocker,
};

const PLAIN: Readonly<Record<PlainFind, () => Part[]>> = { sack, "survey-stake": surveyStake };

/**
 * `survey-stake`: a surveyor's mark driven into open ground, a little over life so it reads across a block's top. A
 * steel stake with a foot collar, a brass disc for a head with a raised centre, and a short crimson pennant stiffened
 * along its top by a rod, as nothing flies a flag here. Never opened: it is pulled up whole. The pennant points +x.
 */
function surveyStake(): Part[] {
  const TOP = 0.8, HEAD = 0.15;
  const shaft = union([rodY(0, TOP, 0, 0, 0.022, 10), rodY(0, 0.035, 0, 0, 0.07, 14), rodX(0.02, 0.4, TOP - 0.13, 0, 0.008, 8)]);
  const head = union([disc(HEAD, HEAD, 0.028, 0, TOP, 0), disc(HEAD * 0.34, HEAD * 0.34, 0.012, 0, TOP + 0.028, 0)])
    .subtract(union([rodX(-HEAD, HEAD, TOP + 0.03, 0, 0.006, 6), rodZ(-HEAD, HEAD, 0, TOP + 0.03, 0.006, 6)]));
  const pennant = manifold().Manifold.hull([[0.03, TOP - 0.14], [0.4, TOP - 0.14], [0.03, TOP - 0.4]].flatMap(([x, y]) =>
    [-0.005, 0.005].map(z => manifold().Manifold.sphere(0.004, 6).translate([x!, y!, z]))));
  return [
    meshPart("survey-stake-shaft", toMesh(shaft), STEEL),
    meshPart("survey-stake-head", toMesh(head), BRASS),
    meshPart("survey-stake-pennant", toMesh(pennant), paint("cloth", "crimson", 0.5)),
  ];
}

/**
 * `sack`: a stashed expedition rucksack, lying on its back.
 * Rust canvas over a padded graphite back panel, rolled shut at its head, a slate wool bedroll with cream stripes
 * strapped across its foot; a big front pocket and two side pockets under brown leather flaps, two leather
 * compression straps round its girth with brass buckles on top, and one leather shoulder strap fallen out on the deck.
 * About 1.2 m long with its bedroll, 0.8 m across its strap and 0.4 m high, a little over life, so it reads at the
 * gameplay camera. Never opened in place: it's looted like a corpse. Its head faces +z.
 */
function sack(): Part[] {
  const { Manifold, CrossSection } = manifold();
  // The soft body: a hull of pillowy (superelliptic) cross-sections (z, width, height, foot, centre x) along z, full
  // at its foot and tapering to its head, `grow` metres larger all round (the straps and flaps are skins of it).
  type Row = readonly [z: number, w: number, h: number, y0: number, x?: number];
  const section = ([z, w, h, y0, x = 0]: Row, grow: number) => {
    const a = w / 2 + grow, b = h / 2 + grow;
    const points = Array.from({ length: 36 }, (_, k): [number, number] => {
      const c = Math.cos((k / 36) * 2 * Math.PI), s = Math.sin((k / 36) * 2 * Math.PI);
      return [a * Math.sign(c) * Math.abs(c) ** 0.75, b * Math.sign(s) * Math.abs(s) ** 0.75];
    });
    return extrude(new CrossSection([points]), 0.02).translate([x, y0 + h / 2, z + Math.sign(z) * grow]);
  };
  const hull = (rows: readonly Row[], grow: number) => Manifold.hull(rows.map(row => section(row, grow)));
  const BODY: Row[] = [[-0.42, 0.4, 0.2, 0.04], [-0.33, 0.52, 0.3, 0.015], [-0.05, 0.54, 0.34, 0.01], [0.25, 0.48, 0.3, 0.015], [0.37, 0.38, 0.21, 0.04]];
  // The front pocket, up top now the pack lies on its back, and the two side pockets.
  const POCKET: Row[] = [[-0.3, 0.26, 0.08, 0.27], [-0.24, 0.34, 0.14, 0.25], [0.06, 0.36, 0.15, 0.26], [0.13, 0.28, 0.09, 0.28]];
  const SIDE = (s: number): Row[] => [[-0.13, 0.1, 0.11, 0.08, s * 0.27], [-0.09, 0.14, 0.17, 0.05, s * 0.27], [0.07, 0.14, 0.17, 0.05, s * 0.27], [0.11, 0.1, 0.11, 0.08, s * 0.27]];
  // The roll-top, rolled shut across the head.
  const ROLL = { y: 0.15, z: 0.43, r: 0.085, half: 0.19 };
  const skin = (grow: number) => union([hull(BODY, grow), hull(POCKET, grow), hull(SIDE(-1), grow), hull(SIDE(1), grow),
    Manifold.hull([rodX(-ROLL.half - grow, ROLL.half + grow, ROLL.y, ROLL.z, ROLL.r * 0.8 + grow, 32),
      rodX(-ROLL.half + 0.03 - grow, ROLL.half - 0.03 + grow, ROLL.y, ROLL.z, ROLL.r + grow, 32)])]);
  const canvas = skin(0), outer = skin(0.012), shell = outer.subtract(skin(-0.001));
  // Each pocket's flap over its top, the front one's strap on down to its buckle.
  const pocketShell = (rows: readonly Row[], t: number) => hull(rows, t).subtract(hull(rows, -0.001));
  const flaps = union([pocketShell(POCKET, 0.01).intersect(block([-0.25, 0.35, -0.09], [0.25, 0.6, 0.3], 0.001)),
    ...[-1, 1].map(s => pocketShell(SIDE(s), 0.008).intersect(block([-0.4, 0.17, -0.2], [0.4, 0.4, 0.2], 0.001)))]);
  // Two girth straps round the body over the pocket, the roll's strap over it from the body's top to the deck, and
  // the front flap's strap.
  const GIRTH = [-0.18, 0.18];
  const straps = union([...GIRTH.map(z => shell.intersect(block([-0.45, 0.05, z - 0.024], [0.45, 0.6, z + 0.024], 0.001))),
    shell.intersect(block([-0.025, 0.04, 0.3], [0.025, 0.6, 0.7], 0.001)),
    pocketShell(POCKET, 0.016).intersect(block([-0.022, 0.3, -0.16], [0.022, 0.6, -0.07], 0.001))]);
  // Where a vertical line at (x, z) leaves `solid`'s top.
  const surface = (solid: Manifold, x: number, z: number) => solid.intersect(rodY(-1, 1, x, z, 0.001, 4)).boundingBox().max[1];
  // A brass buckle on `solid`'s top at (x, z) on a strap running along `run`, its frame across the strap and laid to the surface.
  const buckle = (solid: Manifold, x: number, z: number, run: "x" | "z") => {
    const [w, d] = run === "z" ? [0.058, 0.036] : [0.036, 0.058];
    const y = surface(solid, x, z), [dx, dz] = run === "x" ? [0.02, 0] : [0, 0.02];
    const slope = Math.atan2(surface(solid, x + dx, z + dz) - surface(solid, x - dx, z - dz), 0.04) * (180 / Math.PI);
    return block([-w / 2, -0.003, -d / 2], [w / 2, 0.007, d / 2], 0.003).subtract(block([-w / 2 + 0.008, -0.01, -d / 2 + 0.008], [w / 2 - 0.008, 0.02, d / 2 - 0.008], 0.001))
      .add(run === "z" ? rodX(-w / 2, w / 2, 0.002, 0, 0.003, 8) : rodZ(-d / 2, d / 2, 0, 0.002, 0.003, 8))
      .rotate(run === "z" ? [-slope, 0, 0] : [0, 0, slope]).translate([x, y, z]);
  };
  // The bedroll across the foot, two leather ties and two cream stripes round it.
  const BED = { y: 0.105, z: -0.53, r: 0.1, half: 0.31 };
  const bedroll = Manifold.hull([rodX(-BED.half, BED.half, BED.y, BED.z, BED.r * 0.86, 32), rodX(-BED.half + 0.02, BED.half - 0.02, BED.y, BED.z, BED.r, 32)]);
  const TIES = [-0.19, 0.19], ties = TIES.map(x => rodX(x - 0.02, x + 0.02, BED.y, BED.z, BED.r + 0.009, 32));
  const stripes = union([-0.25, -0.215, 0.215, 0.25].map(x => rodX(x - 0.008, x + 0.008, BED.y, BED.z, BED.r + 0.003, 32)));
  // The padded back panel the pack lies on, proud of the canvas round its foot.
  const panel = Manifold.hull([extrude(roundedRect(0.46, 0.07, 0.03, 6), 0.02).translate([0, 0.035, -0.36]), extrude(roundedRect(0.44, 0.07, 0.03, 6), 0.02).translate([0, 0.035, 0.32])]);
  // One leather shoulder strap fallen out from under its head on the deck to its right, flat and padded, a brass slider
  // where its webbing runs back under the foot.
  const flat = 0.3, lie = 0.014 / flat;
  const shoulder = tube([[0.2, 0.06 / flat, 0.27], [0.34, lie, 0.22], [0.45, lie, 0.1], [0.48, lie, -0.03], [0.5, lie, -0.15]], 0.042, 16).scale([1, flat, 1]);
  const tape = 0.008 / flat, webbing = tube([[0.5, tape, -0.17], [0.45, tape, -0.28], [0.32, tape, -0.33], [0.2, 0.03 / flat, -0.33]], 0.022, 8).scale([1, flat, 1]);
  const slider = block([-0.04, 0, -0.012], [0.04, 0.02, 0.012], 0.003).subtract(block([-0.03, -0.01, -0.02], [0.03, 0.03, 0.02], 0.001)).rotate([0, 20, 0]).translate([0.5, 0.004, -0.165]);
  const brass = union([buckle(pocketShell(POCKET, 0.016), 0, -0.115, "z"), ...GIRTH.map(z => buckle(outer, 0.1, z, "x")), buckle(outer, 0, ROLL.z, "z"),
    ...TIES.map((x, k) => buckle(ties[k]!, x, BED.z, "z")), slider]);
  const leather = hide("soil", 0.34);
  return [
    meshPart("sack-canvas", toMesh(canvas), paint("cloth", "terracotta", 0.36)),
    meshPart("sack-flaps", toMesh(flaps), hide("wood", 0.22)),
    meshPart("sack-straps", toMesh(union([straps, shoulder, ...ties])), leather),
    meshPart("sack-buckles", toMesh(brass), BRASS),
    meshPart("sack-panel", toMesh(union([panel, webbing])), paint("cloth", "graphite", 0.4)),
    meshPart("sack-bedroll", toMesh(bedroll), paint("cloth", "slate", 0.72)),
    meshPart("sack-stripes", toMesh(stripes), paint("cloth", "armour", 0.8)),
  ];
}

function findDocument(model: ChestModel, find: Find): AssetDocument {
  const part = ([name, solid, look, occludes = true]: Piece, at: Vec3 = [0, 0, 0]) =>
    meshPart(`${model}-${name}`, toMesh(solid.translate([-at[0], -at[1], -at[2]])), look, occludes);
  const anchor = (name: string, kind: "lid" | "latch", { at, swing, axis = "x", pieces }: Hinged) =>
    ({ name, position: at, extras: { anchor: kind, swing, axis }, children: pieces.map(piece => part(piece, at)) });
  const leaves = [find.lid].flat();
  return {
    id: "chest", root: model, parts: find.fixed.map(piece => part(piece)),
    anchors: [...leaves.map((leaf, k) => anchor(leaves.length > 1 ? `lid-${k}` : "lid", "lid", leaf)), ...(find.latch ? [anchor("latch", "latch", find.latch)] : [])],
  };
}

export function generateChest(): AssetDocument[] {
  return CHEST_MODELS.map(model => isPlainFind(model) ? { id: "chest", root: model, parts: PLAIN[model](), anchors: [] }
    : findDocument(model, FINDS[model]()));
}
