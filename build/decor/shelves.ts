// The SHELF spot's presets: a display standing on a shelf. Each origin is the shelf's surface under its middle, its front
// +z, no wider than 0.45 m and no taller than 0.33 m. `decor:model-racer`: a chrome and red finned racing rocket on a
// little stand, the Fleet's. `decor:logbooks`: leather logbooks between brass bookends, one leaning. `decor:trophy-cup`:
// a gold two-handled cup on a plinth, the Fleet's. `decor:brass-orrery`: a brass orrery with a crank, its arms carrying
// little planets round a sun bead.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import { flat, meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import type { Vec3 } from "../core/types";
import { painted, shipPaint } from "../ship/parts";
import { along, colourPart, limb, post, ring, smooth, swatchPart } from "./craft";
import { lathe, mixHex, woodPart } from "./surface";

const DEG = Math.PI / 180;
const union = (parts: Manifold[]) => manifold().Manifold.union(parts);

// ---- model racer --------------------------------------------------------------------------------------------------

/** The rocket's tilt on its stand (its nose up and toward +x), and the height of its middle over the shelf. */
const RACER = { lift: 20, height: 0.15 } as const;

/** A swept fin in the plane of its radius (x) and the rocket's axis (y), `thick` through, standing out from the body. */
function fin(): Manifold {
  const { Manifold } = manifold();
  const outline: [number, number][] = [[0.028, -0.045], [0.104, -0.162], [0.104, -0.196], [0.028, -0.172]];
  return Manifold.hull(outline.flatMap(([x, y]): Vec3[] => {
    const t = x > 0.05 ? 0.0012 : 0.0028;
    return [[x, y, -t], [x, y, t]];
  }));
}

export function modelRacer(): Part[] {
  const { Manifold } = manifold();
  // The body: a chrome barrel with bands, an ogive nose in red over a rolled seam, a flared nozzle.
  const barrel = lathe(smooth([[0, -0.13], [0.022, -0.13], [0.032, -0.108], [0.036, -0.06], [0.0365, 0.02], [0.0345, 0.066], [0, 0.066]], 3), 40);
  const bands = union([-0.075, -0.012, 0.045].map(y => ring(0.0368, 0.0026, 6, 40).translate([0, y, 0])));
  const nose = lathe(smooth([[0, 0.063], [0.0355, 0.063], [0.0345, 0.074], [0.03, 0.1], [0.023, 0.13], [0.014, 0.16], [0.006, 0.18], [0, 0.19]], 4), 40);
  const seam = ring(0.0352, 0.0032, 6, 40).translate([0, 0.067, 0]);
  const tip = Manifold.sphere(0.0065, 14).translate([0, 0.188, 0]);
  const nozzle = lathe(smooth([[0.016, -0.126], [0.027, -0.15], [0.037, -0.19], [0.0315, -0.19], [0.024, -0.158], [0.0105, -0.13]], 3), 40);
  const canopy = Manifold.sphere(1, 20).scale([0.017, 0.048, 0.017]).translate([-0.029, -0.005, 0]);
  const fins = [180, 60, 300].map(yaw => fin().rotate([0, yaw, 0]));
  const stripe = ring(0.0355, 0.0025, 6, 40).translate([0, -0.105, 0]);
  const tilt = (m: Manifold) => m.rotate([0, 0, -(90 - RACER.lift)]).translate([0, RACER.height, 0]);
  // The stand: a lacquered foot with a teal groove, a chrome post and a cradle ring round the rocket's waist.
  const foot = lathe(smooth([[0, 0], [0.096, 0], [0.102, 0.004], [0.102, 0.012], [0.092, 0.019], [0.06, 0.022], [0, 0.022]], 3), 56);
  const groove = ring(0.082, 0.0025, 5, 56).translate([0, 0.0215, 0]);
  const cradle = tilt(ring(0.0425, 0.0034, 6, 40));
  const column = post(RACER.height - 0.043, 0.0075, 0.0075, 16).translate([0, 0.02, 0]);
  const collar = ring(0.012, 0.004, 6, 20).translate([0, 0.026, 0]);
  const canopyMesh: MeshData = painted(toMesh(tilt(canopy)), { swatch: "canopy" });
  return [
    swatchPart("racer-chrome", toMesh(union([tilt(union([barrel, bands, tip])), cradle, column, collar])), "chrome"),
    swatchPart("racer-red", toMesh(tilt(union([nose, seam, stripe, ...fins]))), "crimson"),
    swatchPart("racer-nozzle", toMesh(tilt(nozzle)), "graphite"),
    { ...meshPart("racer-canopy", canopyMesh, shipPaint({ swatch: "canopy" })), uvs: "value" },
    swatchPart("racer-foot", toMesh(foot), "arctic"),
    meshPart("racer-groove", toMesh(groove), flat("cyan", 0.55), false),
  ];
}

// ---- leather logbooks ---------------------------------------------------------------------------------------------

/** A book's depth (front to back), the bookends' height and depth and the lean of the book against the right one. */
const BOOK = { depth: 0.155, plate: 0.004, endHeight: 0.135, endDepth: 0.1, lean: 13 } as const;
/** The standing books left to right (spine width and height, leather), then the leaning one. */
const SHELVED = [
  { w: 0.04, h: 0.225, leather: mixHex(tone("crimson", 0.28), tone("terracotta", 0.3), 0.3) },
  { w: 0.052, h: 0.21, leather: mixHex(tone("olive", 0.3), tone("sage", 0.3), 0.3) },
  { w: 0.036, h: 0.235, leather: mixHex(tone("wood", 0.55), tone("armour", 0.5), 0.35) },
  { w: 0.046, h: 0.215, leather: mixHex(tone("slate", 0.28), tone("cyan", 0.2), 0.35) },
] as const;
const LEANING = { w: 0.044, h: 0.22, leather: mixHex(tone("wood", 0.22), tone("graphite", 0.3), 0.3) } as const;

interface Book { leather: Manifold; pages: Manifold; gilt: Manifold; label: Manifold }

/** One book standing on y = 0, its spine's middle on x = 0 and its round spine facing +z. */
function book(w: number, h: number): Book {
  const { Manifold } = manifold();
  const d = BOOK.depth, spine = d / 2 - w / 2;
  const boards = Manifold.union([block([-w / 2, 0, -d / 2], [w / 2, h, spine], 0.003), post(h, w / 2, w / 2, 24).translate([0, 0, spine])]).hull();
  const slot = Manifold.cube([w - 0.008, h - 0.008, spine + d / 2 + 0.002], false).translate([-(w - 0.008) / 2, 0.004, -d / 2 - 0.002]);
  const bands = Manifold.union([0.17, 0.36, 0.64, 0.83].map(f => post(0.0055, w / 2 + 0.0016, w / 2 + 0.0016, 24).translate([0, h * f - 0.00275, spine])));
  const pages = block([-(w - 0.009) / 2, 0.0045, -d / 2 + 0.004], [(w - 0.009) / 2, h - 0.0045, spine], 0.0012);
  const wrap = (m: Manifold) => Manifold.intersection([m, Manifold.cube([w, h, d], false).translate([-w / 2, 0, spine])]);
  const gilt = wrap(Manifold.union([0.045, 0.1, 0.9, 0.955].map(f => post(0.0022, w / 2 + 0.0022, w / 2 + 0.0022, 24).translate([0, h * f - 0.0011, spine]))));
  const plate = Manifold.intersection([post(0.05, w / 2 + 0.0032, w / 2 + 0.0032, 24).translate([0, h * 0.5 - 0.025, spine]), Manifold.cube([w * 0.62, 0.06, d], false).translate([-w * 0.31, h * 0.5 - 0.03, spine])]);
  return { leather: Manifold.union([boards.subtract(slot), wrap(bands)]), pages, gilt, label: plate };
}

/** A bookend: a plate under the books and a tombstone upright with a ringed round hole, its inner face at `x`, `side` the way the books lie from it. */
function bookend(x: number, side: 1 | -1, reach: number): { enamel: Manifold; ring: Manifold } {
  const { Manifold } = manifold();
  const t = 0.006, r = BOOK.endDepth / 2, d = BOOK.endDepth, centre = BOOK.endHeight - r;
  const upright = Manifold.union([block([0, 0, -d / 2], [t, centre, d / 2], 0.0015), Manifold.cylinder(t, r, r, 40).rotate([0, 90, 0]).translate([0, centre, 0])]).hull();
  const hole = Manifold.cylinder(t + 0.004, 0.022, 0.022, 32).rotate([0, 90, 0]).translate([-0.002, centre - 0.004, 0]);
  const rim = ring(0.0245, 0.0042, 5, 36).rotate([0, 0, 90]).translate([t * 0.5, centre - 0.004, 0]);
  const slab = block([0, 0, -d / 2], [reach + t, BOOK.plate, d / 2], 0.0016);
  const place = (m: Manifold) => (side === 1 ? m.translate([x - t, 0, 0]) : m.mirror([1, 0, 0]).translate([x + t, 0, 0]));
  return { enamel: place(Manifold.union([upright.subtract(hole), slab])), ring: place(rim) };
}

export function logbooks(): Part[] {
  const { Manifold } = manifold();
  const rest = BOOK.plate, lean = BOOK.lean * DEG;
  const leathers = new Map<string, Manifold[]>();
  const pages: Manifold[] = [], gilt: Manifold[] = [], labels: Manifold[] = [];
  const shelve = (b: Book, leather: string, place: (m: Manifold) => Manifold) => {
    leathers.set(leather, [...(leathers.get(leather) ?? []), place(b.leather)]);
    pages.push(place(b.pages)); gilt.push(place(b.gilt)); labels.push(place(b.label));
  };
  // The left bookend's inner face at the row's start; the books side by side from there.
  const left = -0.15;
  let x = left + 0.002;
  for (const { w, h, leather } of SHELVED) {
    const at = x + w / 2;
    shelve(book(w, h), leather, m => m.translate([at, rest, 0]));
    x += w + 0.001;
  }
  // The last book leans on the right bookend, resting on its bottom corner on the plate.
  const pivot = x + LEANING.w * Math.cos(lean) + 0.004;
  const contact = pivot + 0.0285;
  shelve(book(LEANING.w, LEANING.h), LEANING.leather, m => m.translate([-LEANING.w / 2, 0, 0]).rotate([0, 0, -BOOK.lean]).translate([pivot, rest, 0]));
  const l = bookend(left, 1, 0.1), r = bookend(contact, -1, 0.09);
  return [
    ...[...leathers].map(([colour, meshes], k) => colourPart(`logbook-leather-${k}`, toMesh(Manifold.union(meshes)), "matte", colour)),
    colourPart("logbook-pages", toMesh(union(pages)), "matte", mixHex(tone("armour", 0.88), tone("ochre", 0.7), 0.2)),
    colourPart("logbook-labels", toMesh(union(labels)), "matte", mixHex(tone("armour", 0.9), tone("wood", 0.7), 0.25)),
    swatchPart("logbook-gilt", toMesh(union(gilt)), "brass"),
    swatchPart("logbook-bookends", toMesh(union([l.enamel, l.ring, r.enamel, r.ring])), "brass"),
  ];
}

// ---- racing cup ---------------------------------------------------------------------------------------------------

/** The plinth: its half width and height; the cup stands on it, a hand's width of lacquer under chrome. */
const PLINTH = { half: 0.08, height: 0.05, slab: 0.008 } as const;

export function trophyCup(): Part[] {
  const y0 = PLINTH.height + PLINTH.slab;
  const outer: [number, number][] = [[0, 0], [0.052, 0], [0.056, 0.004], [0.052, 0.01], [0.04, 0.015], [0.02, 0.022], [0.0155, 0.03], [0.021, 0.037], [0.0155, 0.045], [0.0125, 0.058],
    [0.0175, 0.068], [0.0125, 0.077], [0.022, 0.088], [0.046, 0.103], [0.064, 0.125], [0.0725, 0.15], [0.0765, 0.17], [0.077, 0.188]];
  const inner: [number, number][] = [[0.0725, 0.19], [0.0715, 0.17], [0.0685, 0.15], [0.058, 0.126], [0.04, 0.106], [0.018, 0.094], [0, 0.092]];
  const lip: [number, number][] = [[0.0795, 0.19], [0.0795, 0.1945], [0.0745, 0.1965], [0.0725, 0.1935]];
  const cup = lathe([...smooth(outer, 3), ...lip, ...smooth(inner, 3)], 56);
  const belt = union([ring(0.0752, 0.0036, 6, 56).translate([0, 0.1615, 0]), ring(0.0585, 0.0026, 6, 56).translate([0, 0.12, 0]), ring(0.0185, 0.002, 5, 32).translate([0, 0.0625, 0])]);
  // Two handles: each a loop of gold tube leaving the rim's shoulder, swelling over an ear and returning to the belly.
  const loop: [number, number][] = smooth([[0.071, 0.172], [0.091, 0.19], [0.108, 0.178], [0.113, 0.152], [0.102, 0.127], [0.08, 0.1135], [0.05, 0.1115]], 5);
  const handles = [1, -1].map(side => limb(loop.map(([r, y]): Vec3 => [side * r, y0 + y, 0]), t => 0.0052 + 0.002 * Math.sin(Math.PI * t), 8, 1, [0, 0, 1]));
  const plinth = block([-PLINTH.half, 0, -PLINTH.half], [PLINTH.half, PLINTH.height, PLINTH.half], 0.005);
  const slab = block([-PLINTH.half + 0.012, PLINTH.height, -PLINTH.half + 0.012], [PLINTH.half - 0.012, y0, PLINTH.half - 0.012], 0.0025);
  const plaque = block([-0.045, 0.014, PLINTH.half - 0.0012], [0.045, 0.034, PLINTH.half + 0.0016], 0.0007);
  const plaqueFrame = block([-0.05, 0.0105, PLINTH.half - 0.0018], [0.05, 0.0375, PLINTH.half + 0.0008], 0.0007);
  const gold = tone("ochre", 0.84);
  return [
    swatchPart("cup-plinth", toMesh(plinth), "arctic"),
    swatchPart("cup-chrome", toMesh(union([slab, plaqueFrame])), "chrome"),
    meshPart("cup-plaque", toMesh(plaque), flat("cyan", 0.5), false),
    colourPart("cup-gold", concat([toMesh(union([cup.translate([0, y0, 0]), belt.translate([0, y0, 0])])), ...handles], "cup-gold"), "polished", gold),
  ];
}

// ---- brass orrery -------------------------------------------------------------------------------------------------

/** The orrery: the column's top (where its sun sits), the sun's radius, and each arm's collar, reach, bearing and its planet's height and radius. */
const ORRERY = { sunY: 0.29, sun: 0.026, column: 0.266 } as const;
const ARMS = [
  { collar: 0.1, reach: 0.06, bearing: 20, y: 0.2, r: 0.014, colour: mixHex(tone("ochre", 0.78), tone("armour", 0.8), 0.45) },
  { collar: 0.135, reach: 0.095, bearing: 110, y: 0.23, r: 0.016, colour: mixHex(tone("cyan", 0.5), tone("sage", 0.55), 0.35) },
  { collar: 0.17, reach: 0.13, bearing: 200, y: 0.25, r: 0.012, colour: tone("terracotta", 0.55) },
  { collar: 0.205, reach: 0.17, bearing: 290, y: 0.262, r: 0.02, colour: mixHex(tone("ochre", 0.62), tone("wood", 0.6), 0.25) },
] as const;

export function brassOrrery(): Part[] {
  const { Manifold } = manifold();
  const base = lathe(smooth([[0, 0], [0.122, 0], [0.13, 0.005], [0.13, 0.016], [0.124, 0.024], [0.106, 0.029], [0.07, 0.033], [0.05, 0.04], [0.044, 0.05], [0, 0.05]], 3), 56);
  const inlay = ring(0.112, 0.0036, 6, 56).translate([0, 0.0285, 0]);
  const drum = lathe([[0, 0.046], [0.052, 0.046], [0.056, 0.05], [0.056, 0.07], [0.052, 0.076], [0.04, 0.078], [0, 0.078]], 40);
  const drumBand = union([ring(0.056, 0.0028, 6, 40).translate([0, 0.058, 0]), ring(0.056, 0.0028, 6, 40).translate([0, 0.068, 0])]);
  const column = post(ORRERY.column - 0.078, 0.0068, 0.0058, 14).translate([0, 0.078, 0]);
  const cup = lathe(smooth([[0, ORRERY.sunY - 0.036], [0.01, ORRERY.sunY - 0.034], [0.017, ORRERY.sunY - 0.024], [0.014, ORRERY.sunY - 0.018], [0, ORRERY.sunY - 0.016]], 3), 24);
  const halo = ring(ORRERY.sun + 0.014, 0.0016, 5, 48).rotate([72, 0, 18]).translate([0, ORRERY.sunY, 0]);
  // The crank: a shaft out of the drum's front, an arm down and a wooden knob.
  const shaft = Manifold.cylinder(0.04, 0.0035, 0.0035, 12).translate([0, 0.062, 0.05]);
  const crankArm = block([-0.003, 0.036, 0.086], [0.003, 0.066, 0.092], 0.001);
  const knob = lathe(smooth([[0.0, 0.0], [0.006, 0.002], [0.009, 0.012], [0.007, 0.024], [0.0045, 0.03], [0, 0.031]], 3), 16).rotate([90, 0, 0]).translate([0, 0.036, 0.09]);
  // Arms: a collar on the column and a swan's neck of brass out to each planet.
  const collars: Manifold[] = [], necks: MeshData[] = [], beads: Manifold[][] = [[], [], [], []], moon: Manifold[] = [], hoops: Manifold[] = [];
  ARMS.forEach(({ collar, reach, bearing, y, r }, k) => {
    const a = bearing * DEG, dir: [number, number] = [Math.sin(a), Math.cos(a)];
    const pointAt = (t: number): Vec3 => {
      const s = t * t * (3 - 2 * t);
      return [dir[0] * (0.008 + (reach - 0.008) * t), collar + (y - collar) * s * s, dir[1] * (0.008 + (reach - 0.008) * t)];
    };
    collars.push(ring(0.0098, 0.0038, 6, 20).translate([0, collar, 0]));
    necks.push(limb(along(16, pointAt), 0.0032, 6, 1));
    const end = pointAt(1);
    const bead = Manifold.sphere(r, 20).translate([end[0], end[1] + r * 0.9, end[2]]);
    beads[k]!.push(bead);
    collars.push(Manifold.sphere(0.0055, 10).translate(end));
    if (k === 1) moon.push(Manifold.sphere(0.0052, 12).translate([end[0] + 0.03, end[1] + r * 0.9 + 0.016, end[2] - 0.008]));
    if (k === 3) hoops.push(lathe([[0.028, -0.0014], [0.045, -0.0014], [0.045, 0.0014], [0.028, 0.0014]], 40).rotate([22, 0, 14]).translate([end[0], end[1] + r * 0.9, end[2]]));
    // Each orbit's guide: a hair-thin hoop round the column through the planet.
    hoops.push(ring(Math.hypot(end[0], end[2]), 0.0017, 4, 64).translate([0, end[1] + r * 0.9, 0]));
  });
  // The earth's moon on a hair-fine stay from its bead.
  const earth = ARMS[1], tip = [Math.sin(earth.bearing * DEG) * earth.reach, earth.y + earth.r * 0.9, Math.cos(earth.bearing * DEG) * earth.reach] as const;
  necks.push(limb([[tip[0], tip[1], tip[2]], [tip[0] + 0.015, tip[1] + 0.009, tip[2] - 0.004], [tip[0] + 0.03, tip[1] + 0.016, tip[2] - 0.008]], 0.0013, 4, 1));
  return [
    woodPart("orrery-base", toMesh(base), mixHex(tone("wood", 0.26), tone("graphite", 0.3), 0.3)),
    swatchPart("orrery-brass", concat([toMesh(union([inlay, drum, drumBand, column, cup, halo, shaft, crankArm, ...collars, ...hoops])), ...necks], "orrery-brass"), "brass"),
    woodPart("orrery-knob", toMesh(knob), mixHex(tone("wood", 0.22), tone("graphite", 0.3), 0.3)),
    ...ARMS.map((arm, k) => colourPart(`orrery-planet-${k}`, toMesh(union(beads[k]!)), "enamel", arm.colour)),
    colourPart("orrery-moon", toMesh(union(moon)), "matte", tone("armour", 0.75)),
    colourPart("orrery-sun", toMesh(Manifold.sphere(ORRERY.sun, 28).translate([0, ORRERY.sunY, 0])), "enamel", tone("ochre", 0.9)),
  ];
}
