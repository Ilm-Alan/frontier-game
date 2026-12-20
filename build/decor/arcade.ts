// The arcade's decor (content/items/arcade-cabinets.ts, arcade-prizes.ts): the Rock Cracker cabinet and the prizes its
// daily game pays out. Golden-age pulp: midnight-violet enamel, cream comet swooshes, gold and brass, chrome trim; no
// lettering anywhere (words belong to the HUD). Each built as decor.ts says: front +z, a floor piece on the deck at its
// footprint's middle, a table piece on the top it stands on, a wall piece's back on the wall at z 0 and its middle at y 0.
import type { CrossSection, Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { transform, type MeshData, type Part } from "../core/mesh";
import { glow, lamp, meshPart, tone } from "../core/paint";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import { hullOf } from "../ship/parts";
import { FLAT_RANGE } from "../../src/shared/recipes";
import { aim, colourPart, post, ring, swatchPart } from "./craft";
import { hash2, lathe, mixHex, mosaic, noise2 } from "./surface";

/** The arcade's colours: midnight violet enamel (deep and lifted), cream, gold, the button's red, charcoal stone. */
const VIOLET = mixHex(tone("slate", 0.3), tone("crimson", 0.3), 0.24);
const VIOLET_DEEP = mixHex(tone("slate", 0.1), tone("crimson", 0.15), 0.22);
const CREAM = tone("armour", 0.9);
const GOLD = tone("ochre", 0.85);
const RED = tone("crimson", 0.5);
const CHARCOAL = tone("graphite", 0.22);
/** Painted cells (surface.ts `mosaic`) as parts, one to a colour, placed by `at`. */
export const flatCells = (name: string, cells: readonly [string, MeshData][], at: Mat4, recipe: "matte" | "enamel" = "matte"): Part[] =>
  cells.map(([color, mesh], k) => meshPart(`${name}-${k}`, transform(mesh, at), { family: "trim", recipe, tint: "colour", color, range: FLAT_RANGE }));
export const translation = ([x, y, z]: Vec3): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** A rock's silhouette in a painting: a lumpy disc of radius `r` at (cx, cy), in the painting's own units. */
const rockAt = (u: number, v: number, cx: number, cy: number, r: number, seed: number) => {
  const a = Math.atan2(v - cy, u - cx), edge = r * (0.82 + 0.3 * noise2(Math.cos(a) * 2 + 3, Math.sin(a) * 2 + 3, seed));
  return Math.hypot(u - cx, v - cy) / edge;
};

// ---- the Rock Cracker cabinet ---------------------------------------------------------------------------------------

/**
 * The cabinet's side, (z, y): its back straight up, its base's front, the control deck jutting out and sloping back to
 * the screen, the screen leaning back up to the marquee's hood, the marquee standing out over it.
 */
const SIDE: readonly Vec2[] = [[-0.425, 0], [0.31, 0], [0.31, 0.86], [0.425, 0.92], [0.425, 0.99], [0.19, 1.06], [0.08, 1.56], [0.25, 1.6], [0.25, 1.9], [-0.425, 1.9]];
const CABINET = { half: 0.375, side: 0.025, screen: { from: [0.19, 1.06] as Vec2, to: [0.08, 1.56] as Vec2 } } as const;

/** `cs` (its x the cabinet's z, its y up) as a slab from x `x0` to `x1`. */
function slab(cs: CrossSection, x0: number, x1: number): Manifold {
  return manifold().Manifold.extrude(cs, x1 - x0).rotate([0, -90, 0]).translate([x1, 0, 0]);
}

/**
 * The marquee's translite over its lit panel: violet space, a big cratered asteroid, and the light shining through where
 * the art is clear (null): the crack splitting the rock, a comet's tail sweeping under it, a scatter of stars.
 */
function emblem(u: number, v: number, aspect: number): string | null {
  const x = u * aspect, cx = aspect * 0.5, d = rockAt(x, v, cx, 0.52, 0.4, 3);
  if (d < 1) {
    if (Math.abs(x - cx - 0.07 * Math.sin(v * 12)) < 0.045 * (1 - Math.abs(v - 0.52))) return null;
    const crater = [[cx - 0.17, 0.66, 0.08], [cx + 0.16, 0.38, 0.07]].some(([px, py, pr]) => Math.hypot(x - px!, v - py!) < pr!);
    return crater ? tone("graphite", 0.1) : x - cx + v - 0.52 > 0.12 ? tone("graphite", 0.4) : CHARCOAL;
  }
  // The comet's tail: a tapering band arcing in from the left under the rock and up to its head at the right.
  const s = u, arc = 0.16 + 0.95 * (s - 0.62) ** 2, width = 0.11 * s * (1 - Math.max(0, s - 0.85) / 0.15);
  if (s < 0.92 && Math.abs(v - arc) < width) return null;
  if (Math.hypot(x - 0.9 * aspect, v - 0.3) < 0.09) return null;
  if (hash2(Math.floor(u * 100), Math.floor(v * 30), 31) > 0.988) return null;
  return VIOLET_DEEP;
}

/** The screen's picture, (u, v) up its glass: dark space, the player's ship, three rocks, a shot. Shapes in glowing line. */
function screenShapes(): { line: CrossSection[]; stars: CrossSection[] } {
  const { CrossSection } = manifold();
  const outline = (points: Vec2[], width: number) => {
    const shape = new CrossSection([points]);
    return shape.subtract(shape.offset(-width, "Miter"));
  };
  const rock = (cx: number, cy: number, r: number, seed: number) => outline(Array.from({ length: 9 }, (_, k): Vec2 => {
    const a = (k / 9) * Math.PI * 2, s = r * (0.75 + 0.4 * hash2(k, seed, 7));
    return [cx + Math.cos(a) * s, cy + Math.sin(a) * s];
  }), 0.006);
  const ship = outline([[0, 0.09], [-0.035, 0.03], [-0.02, 0.04], [0.02, 0.04], [0.035, 0.03]], 0.005);
  const shot = new CrossSection([[[0, 0.13], [0.004, 0.13], [0.004, 0.155], [0, 0.155]]]);
  const stars = Array.from({ length: 26 }, (_, k) => {
    const x = (hash2(k, 1, 11) - 0.5) * 0.48, y = hash2(k, 2, 11) * 0.36 + 0.02, s = 0.003 + 0.003 * hash2(k, 3, 11);
    return new CrossSection([[[x, y], [x + s, y], [x + s, y + s], [x, y + s]]]);
  });
  return { line: [rock(-0.14, 0.27, 0.06, 1), rock(0.12, 0.31, 0.045, 2), rock(0.16, 0.12, 0.035, 3), ship.translate([-0.02, 0.02]), shot], stars };
}

/** The glass of a cabinet's screen, as its picture is laid on it: metres across and up, the origin at the glass's foot in its middle. */
export interface CabinetGlass {
  width: number; height: number;
  /** Shapes drawn on the glass, (x across from the middle, y up from its foot), stood a hair proud of it to glow. */
  glowing(shapes: CrossSection[]): Manifold;
  /** Painted cells (surface.ts `mosaic`, centred on its own middle) laid flat over the whole glass. */
  cells(name: string, cells: readonly [string, MeshData][]): Part[];
}
/** What one cabinet wears over the carcass they share: its enamels, the art down its sides, its button, its screen's picture and its marquee. */
export interface CabinetDress {
  body: string; sides: string; art: string; button: string;
  /** The art on each side panel, (z, y) as SIDE is. */
  sideArt(): CrossSection;
  screen(glass: CabinetGlass): Part[];
  /** The marquee's translite, (u, v) up it: a colour, or null where the lit panel shines through. */
  emblem(u: number, v: number, aspect: number): string | null;
}

/** The Rock Cracker cabinet: midnight violet, a cream comet down each side, three rocks and a ship in glowing line on its glass. */
export const rockCrackerCabinet = (): Part[] => arcadeCabinet({
  body: VIOLET_DEEP, sides: VIOLET, art: CREAM, button: RED,
  // The comet swoosh down each side: a round head low at the front, its tail sweeping up and back.
  sideArt() {
    const { CrossSection } = manifold(), head: Vec2 = [0.12, 0.52], tail: Vec2[] = [];
    for (let k = 0; k <= 12; k++) {
      const s = k / 12, z = head[0] - s * 0.5, y = head[1] + s * s * 0.95 + s * 0.08;
      tail.push([z, y + 0.075 * (1 - s)]);
    }
    for (let k = 12; k >= 0; k--) {
      const s = k / 12, z = head[0] - s * 0.5, y = head[1] + s * s * 0.95 + s * 0.08;
      tail.push([z + 0.02 * s, y - 0.06 * (1 - s) - 0.012]);
    }
    return new CrossSection([tail]).add(CrossSection.circle(0.085, 32).translate(head));
  },
  screen(glass) {
    const { line, stars } = screenShapes();
    return [
      meshPart("cabinet-screen-lines", toMesh(glass.glowing(line)), glow("readout"), false),
      meshPart("cabinet-screen-stars", toMesh(glass.glowing(stars)), glow("windowCool"), false),
    ];
  },
  emblem,
});

/** An arcade cabinet in `dress`: the carcass, coin door, stick and button every one shares, wearing its own colours and pictures. */
export function arcadeCabinet(dress: CabinetDress): Part[] {
  const { Manifold, CrossSection } = manifold();
  const side = new CrossSection([SIDE as Vec2[]]), { half, side: t } = CABINET;
  const inner = half - t;
  // The carcass between the sides, its faces a hair inside theirs; the sides, each banded round its edges in chrome.
  const body = slab(side.offset(-0.012, "Miter"), -inner - 0.002, inner + 0.002);
  const sides = [slab(side, -half, -inner), slab(side, inner, half)];
  const moulding = [slab(side.offset(0.009, "Round").subtract(side.offset(-0.004, "Miter")), -half - 0.004, -inner + 0.004),
    slab(side.offset(0.009, "Round").subtract(side.offset(-0.004, "Miter")), inner - 0.004, half + 0.004)];
  const art = dress.sideArt();
  const swooshes = [slab(art, -half - 0.004, -half + 0.001), slab(art, half - 0.001, half + 0.004)];
  // The kick plate, the coin door and its slots, the control deck's joystick and button.
  const kick = Manifold.cube([2 * inner, 0.08, 0.02]).translate([-inner, 0, 0.3]);
  const door = Manifold.cube([0.26, 0.3, 0.012]).translate([-0.13, 0.32, 0.3]);
  const slots = [-0.055, 0.055].map(x => Manifold.cube([0.012, 0.05, 0.008]).translate([x - 0.006, 0.52, 0.31]));
  const coinLamps = [-0.055, 0.055].map(x => Manifold.cube([0.03, 0.02, 0.006]).translate([x - 0.015, 0.47, 0.311]));
  const deck = (f: number): Vec3 => [0, 0.99 + 0.07 * f, 0.425 - 0.235 * f];
  const tilt = Math.atan2(0.07, 0.235) * 180 / Math.PI;
  const stickAt = deck(0.45), buttonAt = deck(0.45);
  const stick = [post(0.11, 0.008), Manifold.sphere(0.024, 20).translate([0, 0.115, 0])].map(m => m.rotate([tilt, 0, 0]).translate([-0.13, stickAt[1], stickAt[2]]));
  const stickBoot = post(0.012, 0.03, 0.026, 24).rotate([tilt, 0, 0]).translate([-0.13, stickAt[1] - 0.004, stickAt[2]]);
  const button = post(0.022, 0.038, 0.036, 32).rotate([tilt, 0, 0]).translate([0.13, buttonAt[1] - 0.002, buttonAt[2]]);
  const bezel = ring(0.044, 0.006, 8, 40).rotate([tilt, 0, 0]).translate([0.13, buttonAt[1] + 0.002, buttonAt[2]]);
  // The screen, set into the leaning face: a dark bezel round the dark glass, its picture on it.
  const [bz, by] = CABINET.screen.from, [tz, ty] = CABINET.screen.to, length = Math.hypot(tz - bz, ty - by);
  const lean = -Math.atan2(bz - tz, ty - by) * 180 / Math.PI;
  const onFace = (m: Manifold) => m.rotate([lean, 0, 0]).translate([0, by, bz - 0.012]);
  const bezelFrame = onFace(Manifold.cube([0.6, length - 0.06, 0.02]).translate([-0.3, 0.03, -0.006]));
  const glassFace = onFace(Manifold.cube([0.52, length - 0.12, 0.004]).translate([-0.26, 0.06, 0.014]));
  const width = 0.52, height = length - 0.12, radians = lean * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  // The glass's own frame as a matrix, for cells laid flat on it: up the lean from its foot, a hair proud.
  const local: Vec3 = [0, 0.06 + height / 2, 0.019];
  const onGlass: Mat4 = [1, 0, 0, 0, 0, cos, sin, 0, 0, -sin, cos, 0, 0, by + local[1] * cos - local[2] * sin, bz - 0.012 + local[1] * sin + local[2] * cos, 1];
  const glass: CabinetGlass = {
    width, height,
    glowing: shapes => onFace(Manifold.union(shapes.map(shape => Manifold.extrude(shape, 0.002))).translate([0, 0.06, 0.018])),
    cells: (name, cells) => flatCells(name, cells, onGlass, "enamel"),
  };
  // The marquee: a lit panel under a hood, the emblem painted on it.
  const hood = Manifold.cube([2 * inner, 0.03, 0.03]).translate([-inner, 1.565, 0.235]);
  const panel = Manifold.cube([2 * inner - 0.04, 0.24, 0.008]).translate([-inner + 0.02, 1.63, 0.252]);
  const ew = 2 * inner - 0.1, eh = 0.2;
  const emblemCells = mosaic(ew, eh, Math.round(ew / 0.006), Math.round(eh / 0.006), 0, (u, v) => dress.emblem(u, v, ew / eh));
  return [
    colourPart("cabinet-body", toMesh(body), "enamel", dress.body),
    colourPart("cabinet-sides", toMesh(Manifold.union(sides)), "enamel", dress.sides),
    swatchPart("cabinet-moulding", toMesh(Manifold.union(moulding)), "chrome"),
    colourPart("cabinet-swoosh", toMesh(Manifold.union(swooshes)), "enamel", dress.art),
    colourPart("cabinet-kick", toMesh(Manifold.union([kick, bezelFrame, hood])), "enamel", tone("graphite", 0.12)),
    swatchPart("cabinet-door", toMesh(door), "brass"),
    colourPart("cabinet-slots", toMesh(Manifold.union(slots)), "matte", tone("graphite", 0.05)),
    meshPart("cabinet-coin-lamps", toMesh(Manifold.union(coinLamps)), glow("lanternGlass"), false),
    swatchPart("cabinet-stick", toMesh(Manifold.union([...stick, bezel])), "chrome"),
    colourPart("cabinet-boot", toMesh(stickBoot), "matte", tone("graphite", 0.1)),
    colourPart("cabinet-button", toMesh(button), "enamel", dress.button),
    colourPart("cabinet-glass", toMesh(glassFace), "matte", tone("graphite", 0.02)),
    ...dress.screen(glass),
    meshPart("cabinet-marquee", toMesh(panel), glow("lanternGlass"), false),
    ...flatCells("cabinet-emblem", emblemCells, translation([0, 1.75, 0.261])),
  ];
}

// ---- the geode lamp -------------------------------------------------------------------------------------------------

/** A lumpy rock: the hull of points round a sphere of radius `r`, each pushed in or out a little. */
function lumpy(r: number, seed: number, count = 70): Manifold {
  const points: Vec3[] = [];
  for (let k = 0; k < count; k++) {
    const y = 1 - (2 * (k + 0.5)) / count, ring = Math.sqrt(1 - y * y), a = k * 2.399963;
    const s = r * (0.86 + 0.24 * hash2(k, seed, 5));
    points.push([Math.cos(a) * ring * s, y * s * 0.9, Math.sin(a) * ring * s]);
  }
  return hullOf(points);
}

export function geodeLamp(): Part[] {
  const { Manifold } = manifold();
  const centre: Vec3 = [0, 0.17, -0.01];
  // The rind: a split rock, its front half gone, hollowed to a cavity.
  const rock = lumpy(0.13, 21).translate(centre), cavity = lumpy(0.095, 22).translate([centre[0], centre[1], centre[2] + 0.01]);
  const half = Manifold.cube([0.4, 0.4, 0.2]).translate([-0.2, 0, -0.2 + 0.015 + centre[2]]);
  const rind = rock.intersect(half).subtract(cavity);
  // The crystals lining the cavity, each a point standing in from the wall: violet round the rim, amber deep inside.
  const violet: Manifold[] = [], amber: Manifold[] = [];
  for (let k = 0; k < 46; k++) {
    const a = k * 2.399963, y = 1 - (2 * (k + 0.5)) / 46, rr = Math.sqrt(1 - y * y), dir: Vec3 = [Math.cos(a) * rr, y, -Math.abs(Math.sin(a) * rr) - 0.15];
    const l = Math.hypot(...dir), n: Vec3 = [dir[0] / l, dir[1] / l, dir[2] / l];
    const base: Vec3 = [centre[0] + n[0] * 0.088, centre[1] + n[1] * 0.088, centre[2] + 0.01 + n[2] * 0.088];
    const size = 0.012 + 0.01 * hash2(k, 4, 9), tall = 0.025 + 0.03 * hash2(k, 5, 9);
    const crystal = aim(hullOf([[-size, 0, -size * 0.6], [size, 0, -size * 0.6], [0, 0, size], [0, tall, 0]]), [-n[0], -n[1], -n[2]], base);
    (Math.abs(n[2]) < 0.45 ? violet : amber).push(crystal);
  }
  const heart = Manifold.sphere(0.022, 16).translate([centre[0], centre[1], centre[2] - 0.02]);
  // The brass foot it rests in: a turned base and a cradle ring.
  const foot = lathe([[0, 0], [0.075, 0], [0.078, 0.008], [0.06, 0.016], [0.03, 0.03], [0.026, 0.05], [0, 0.05]], 40);
  const cradle = ring(0.062, 0.006, 8, 40).translate([0, 0.06, 0]);
  return [
    colourPart("geode-rind", toMesh(rind), "matte", CHARCOAL),
    colourPart("geode-violet", toMesh(Manifold.union(violet)), "enamel", mixHex(tone("crimson", 0.45), tone("slate", 0.55), 0.5)),
    meshPart("geode-amber", toMesh(Manifold.union(amber)), glow("lanternGlass"), false),
    lamp("geode-heart", toMesh(heart), "SHADED_LAMP"),
    swatchPart("geode-foot", toMesh(Manifold.union([foot, cradle])), "brass"),
  ];
}

// ---- the meteorite slice ---------------------------------------------------------------------------------------------

export function meteoriteSlice(): Part[] {
  const { Manifold, CrossSection } = manifold();
  const centre = 0.175, w = 0.2, h = 0.28, t = 0.016;
  const oval = CrossSection.circle(0.5, 64).scale([w, h]);
  const slabAt = (shape: CrossSection, z0: number, z1: number) => Manifold.extrude(shape, z1 - z0).translate([0, centre, z0]);
  const slice = slabAt(oval, -t / 2, t / 2);
  // The etch: the iron's broad crossed bands (its Widmanstätten pattern), uneven in width and spacing, a hair proud of
  // the polish on both faces, inside the rim.
  const bands: CrossSection[] = [];
  [58, -62, 3].forEach((angle, a) => {
    for (let k = -5, at = -0.13; k <= 5; k++) {
      const width = 0.003 + 0.004 * hash2(k, a, 41);
      at += 0.018 + 0.016 * hash2(k, a, 42);
      bands.push(new CrossSection([[[-0.2, at - width], [0.2, at - width], [0.2, at + width], [-0.2, at + width]]]).rotate(angle));
    }
  });
  const etch = CrossSection.union(bands).intersect(oval.offset(-0.014, "Round"));
  const etched = Manifold.union([slabAt(etch, t / 2 - 0.001, t / 2 + 0.0015), slabAt(etch, -t / 2 - 0.0015, -t / 2 + 0.001)]);
  // The walnut cradle: a plinth with a slot the slab stands in, and the brass plaque leaning on its front.
  const plinth = Manifold.cube([0.24, 0.045, 0.1]).translate([-0.12, 0, -0.05]).subtract(Manifold.cube([w * 0.6, 0.05, t + 0.004]).translate([-w * 0.3, 0.02, -t / 2 - 0.002]));
  const plaque = Manifold.cube([0.09, 0.03, 0.004]).rotate([-35, 0, 0]).translate([-0.045, 0.012, 0.05]);
  return [
    swatchPart("meteorite-face", toMesh(slice), "chrome"),
    colourPart("meteorite-etch", toMesh(etched), "polished", tone("slate", 0.38)),
    colourPart("meteorite-cradle", toMesh(plinth), "wood", mixHex(tone("wood", 0.06), tone("graphite", 0.15), 0.45)),
    swatchPart("meteorite-plaque", toMesh(plaque), "brass"),
  ];
}

// ---- the Rock Cracker poster -----------------------------------------------------------------------------------------

/** The poster's painting: a cratered rock splitting open in violet space, gold and gems spilling, a comet's cream tail. */
function posterScene(u: number, v: number, aspect: number): string {
  const space = VIOLET_DEEP, nebula = mixHex(VIOLET, tone("crimson", 0.35), 0.35), star = tone("armour", 0.95);
  const x = u * aspect;
  // The comet's tail sweeping in from the top left, its head at upper right.
  const tailY = 0.88 - 0.12 * (x / aspect) ** 1.5, tw = 0.045 * (x / aspect);
  if (Math.abs(v - tailY) < tw && u < 0.82) return u > 0.7 ? CREAM : mixHex(CREAM, nebula, 0.4 * (1 - u));
  if (Math.hypot(x - 0.82 * aspect, v - 0.78) < 0.03) return CREAM;
  // The rock: two halves parting either side of a gold crack, the light of the gold between them.
  const cx = 0.5 * aspect, cy = 0.5, gap = 0.035 * Math.max(0, 1 - Math.abs(v - cy) * 3.5);
  const crack = x - cx - 0.04 * Math.sin(v * 18);
  if (Math.abs(crack) < gap && rockAt(x, v, cx, cy, 0.27, 7) < 1) return GOLD;
  const shift = crack < 0 ? -gap : gap, d = rockAt(x - shift, v, cx, cy, 0.24, 7);
  if (d < 1) {
    const crater = [[cx - 0.08, cy + 0.08, 0.04], [cx + 0.1, cy - 0.06, 0.05], [cx - 0.05, cy - 0.11, 0.03]].some(([px, py, pr]) => Math.abs(Math.hypot(x - shift - px!, v - py!) - pr!) < 0.008);
    if (crater) return tone("graphite", 0.12);
    return (x - shift - cx) + (v - cy) > 0.05 ? tone("graphite", 0.42) : CHARCOAL;
  }
  // The treasure spilling down from the crack: gold coins and red and cyan gems.
  if (v < cy - 0.05) {
    const cell = 0.035, i = Math.floor(x / cell), j = Math.floor(v / cell), h = hash2(i, j, 13);
    const spread = (cy - 0.05 - v) * 0.9 + 0.03;
    if (Math.abs((i + 0.5) * cell - cx) < spread && h > 0.45) {
      const r = Math.hypot(x - (i + 0.5) * cell, v - (j + 0.5) * cell);
      if (r < cell * 0.4) return h > 0.88 ? tone("crimson", 0.6) : h > 0.8 ? tone("cyan", 0.7) : r < cell * 0.25 ? tone("ochre", 0.95) : GOLD;
    }
  }
  if (hash2(Math.floor(x * 160), Math.floor(v * 160), 17) > 0.99) return star;
  return noise2(x * 3, v * 3, 19) > 0.62 ? nebula : space;
}

export function rockCrackerPoster(): Part[] {
  const { Manifold } = manifold();
  const w = 0.7, h = 1, border = 0.018, depth = 0.025;
  const outer = Manifold.cube([w, h, depth], true), inner = Manifold.cube([w - 2 * border, h - 2 * border, depth * 2], true);
  const frame = outer.subtract(inner).translate([0, 0, depth / 2]);
  const backing = Manifold.cube([w - 0.01, h - 0.01, depth * 0.5], true).translate([0, 0, depth * 0.25]);
  const iw = w - 2 * border + 0.002, ih = h - 2 * border + 0.002;
  const cells = mosaic(iw, ih, Math.round(iw / 0.006), Math.round(ih / 0.006), depth * 0.5 + 0.001, (u, v) => posterScene(u, v, iw / ih));
  return [
    swatchPart("poster-frame", toMesh(frame), "brass"),
    colourPart("poster-backing", toMesh(backing), "matte", VIOLET_DEEP),
    ...flatCells("poster", cells, translation([0, 0, 0])),
  ];
}

// ---- the asteroid beanbag ------------------------------------------------------------------------------------------

export function asteroidBeanbag(): Part[] {
  const { Manifold } = manifold();
  // A slumped felt ball, lumpy as a rock, a seat pressed softly into its top toward the front.
  const centre = 0.3, radii: Vec3 = [0.46, 0.34, 0.44];
  const bag = Manifold.sphere(1, 72).scale(radii).translate([0, centre, 0]).warp((p: Vec3) => {
    const a = Math.atan2(p[2], p[0]), lump = 1 + 0.07 * (noise2(Math.cos(a) * 2 + 5, p[1] * 5, 23) - 0.5) + 0.04 * (noise2(p[0] * 9, p[2] * 9, 24) - 0.5);
    p[0] *= lump; p[2] *= lump;
    if (p[1] < 0.04) p[1] = 0.04 - (0.04 - p[1]) * 0.15;
    if (p[1] > centre) p[1] -= 0.13 * Math.exp(-(p[0] ** 2 + (p[2] - 0.1) ** 2) / 0.05) * ((p[1] - centre) / radii[1]);
  });
  // Darker felt craters, a stitched rim round each, on its top and flanks: each set on the ball where its way out meets it.
  const craters: Manifold[] = [], rims: Manifold[] = [];
  for (const [dx, dy, dz, r] of [[-0.75, 0.35, 0.45, 0.075], [0.8, 0.2, 0.3, 0.065], [0.35, 0.45, -0.7, 0.085], [-0.5, 0.05, -0.8, 0.06], [0.15, -0.15, 0.95, 0.07]] as const) {
    const s = 1 / Math.hypot(dx / radii[0], dy / radii[1], dz / radii[2]), at: Vec3 = [dx * s * 0.99, centre + dy * s * 0.99, dz * s * 0.99];
    const n = [dx / radii[0] ** 2, dy / radii[1] ** 2, dz / radii[2] ** 2], l = Math.hypot(...n), up: Vec3 = [n[0]! / l, n[1]! / l, n[2]! / l];
    craters.push(aim(Manifold.sphere(1, 24).scale([r, 0.02, r]), up, at));
    rims.push(aim(ring(r, 0.011, 6, 32), up, at));
  }
  const seam = ring(0.44, 0.008, 6, 64).scale([1.04, 1, 1]).translate([0, 0.3, 0]);
  return [
    colourPart("beanbag-felt", toMesh(bag), "cloth", tone("graphite", 0.3)),
    colourPart("beanbag-craters", toMesh(Manifold.union(craters)), "cloth", tone("graphite", 0.12)),
    colourPart("beanbag-rims", toMesh(Manifold.union([...rims, seam])), "cloth", tone("graphite", 0.42)),
  ];
}
