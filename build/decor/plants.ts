// The PLANT spots' other presets (the fern is fern.ts): a trailing pothos, a succulent trio and a herb box from the
// Garden Terrace. Each stands on a bench end or a locker top: its origin the surface under its middle, facing +z (the
// aisle side). Both spots have an edge `EDGE.front` ahead (+z) and `EDGE.side` to the +x side, where vines drape over;
// elsewhere they trail along the top. The pothos has a light build too, for a home's fixed decor.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { concat, type MeshData, type Part } from "../core/mesh";
import { fnv1a, rng } from "../core/random";
import { facetedBlob, revolve } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { flat, meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import { FOLIAGE, paintedFoliage } from "../station/foliage";
import { leafFan, leafMesh, leaves, mixHex, normalize, roundSection, tube, woodPart, type Leaves, type PathPoint } from "./surface";

/** How far the bench's and the locker's edges stand from a plant spot: ahead (+z) and to the +x side, m. */
const EDGE = { front: 0.15, side: 0.18 } as const;

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A glazed pot: a foot, a gently flared wall and a rolled lip (radius at the foot, at the lip, its height), in `segments` round. */
function pot(foot: number, lip: number, height: number, segments = 36): Manifold {
  return revolve([[0, 0], [foot, 0], [foot + 0.004, 0.006], [lip, height - 0.012], [lip + 0.006, height - 0.006], [lip + 0.004, height], [lip - 0.006, height], [lip - 0.01, height - 0.012], [0, height - 0.012]], segments);
}

// ---- trailing pothos -------------------------------------------------------------------------------------------

/** The pothos: its pot (mustard glaze, cream foot band), the vines and the leaves along them. */
const POTHOS = { foot: 0.058, lip: 0.075, height: 0.11, vines: 11, leafStep: 0.032, leaf: [0.026, 0.044] } as const;
/**
 * How finely the pothos is built: its vines' resampling step, section sides and bare points at the soil, a leaf's
 * outline points, and the pot's segments. The light build halves the vine's points and the leaves' outlines.
 */
const POTHOS_DETAIL = {
  full: { step: 0.012, sides: 5, bare: 4, outline: 16, pot: 36, soil: 32 },
  light: { step: 0.024, sides: 3, bare: 2, outline: 8, pot: 18, soil: 18 },
} as const;

/** A heart-shaped leaf of `points` round: its notch at `at`, its tip along `along`, its face toward `normal`. */
function heartLeaf(out: Leaves, points: number, at: Vec3, along: Vec3, normal: Vec3, size: number, shade: number) {
  const d = normalize(along), right = normalize(cross(d, normal)), s = size / 30;
  const outline: Vec3[] = [];
  for (let k = 0; k < points; k++) {
    const t = (2 * Math.PI * k) / points, hx = 16 * Math.sin(t) ** 3, hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    // The heart's tip (its −y) along `along`, its notch (y ≈ 5) at `at`.
    outline.push(add(add(at, right, hx * s), d, (5 - hy) * s));
  }
  leafFan(out, add(at, d, 12 * s), outline, normal, size * 0.08, shade, -0.4, 0.6);
}

export function pothos(light = false): Part[] {
  const random = rng(0xf9752393); // fixed seed: keeps the approved layout
  const detail = POTHOS_DETAIL[light ? "light" : "full"];
  const foliage = leaves(), vines: MeshData[] = [];
  const soil = POTHOS.height - 0.014;
  for (let v = 0; v < POTHOS.vines; v++) {
    // Most vines head for the two edges they can drape over; a few trail back across the top.
    const toward = v < 7 ? Math.PI * 0.25 + (random() - 0.5) * 1.6 : Math.PI * (0.9 + random() * 0.9);
    const dir: Vec3 = [Math.sin(toward), 0, Math.cos(toward)];
    const edge = Math.min(dir[2] > 0.1 ? EDGE.front / dir[2] : Infinity, dir[0] > 0.1 ? EDGE.side / dir[0] : Infinity);
    const length = 0.22 + random() * 0.38;
    // Up out of the soil, over the lip, down the pot's side, along the top to the edge (if it reaches), then down.
    const points: Vec3[] = [];
    const lip = POTHOS.lip + 0.01;
    points.push([dir[0] * 0.02, soil, dir[2] * 0.02], [dir[0] * 0.05, soil + 0.03, dir[2] * 0.05], add([0, POTHOS.height + 0.012, 0], dir, lip));
    points.push(add([0, POTHOS.height * 0.5, 0], dir, lip + 0.012), add([0, 0.008, 0], dir, lip + 0.03));
    let run = 0.18;
    const reach = Math.min(edge, lip + 0.03 + Math.max(0, length - run));
    if (reach > lip + 0.04) points.push(add([0, 0.006, 0], dir, reach));
    run += Math.max(0, reach - lip - 0.03);
    if (edge < Infinity && reach >= edge - 1e-6 && length > run) {
      const drop = length - run, sway = (random() - 0.5) * 0.04;
      for (let k = 1; k <= 6; k++) {
        const t = k / 6;
        points.push(add(add([0, -drop * t, 0], dir, edge + 0.012 + 0.01 * Math.sin(t * 3)), [dir[2], 0, -dir[0]], sway * Math.sin(t * Math.PI)));
      }
    }
    // Resample the polyline every leaf step; a leaf on alternate sides at each.
    const path: PathPoint[] = [];
    for (let k = 0; k < points.length - 1; k++) {
      const a = points[k]!, b = points[k + 1]!, span = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), steps = Math.max(1, Math.round(span / detail.step));
      const tangent = normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const side = normalize(Math.abs(tangent[1]) > 0.9 ? [dir[2], 0, -dir[0]] : cross(tangent, [0, 1, 0]));
      for (let i = 0; i < steps; i++) path.push({ at: add(a, [b[0] - a[0], b[1] - a[1], b[2] - a[2]], i / steps), tangent, side });
    }
    vines.push(tube(path, roundSection(0.0022, detail.sides), () => 1, false, 1));
    let walked = 0;
    for (let k = 1; k < path.length; k++) {
      const { at, tangent, side } = path[k]!;
      walked += detail.step;
      if (walked < POTHOS.leafStep * (0.8 + random() * 0.4) || k < detail.bare) continue;
      walked = 0;
      const sign = k % 2 ? 1 : -1, hanging = tangent[1] < -0.6;
      // Leaves on the top face up and out; on a hanging vine they face the aisle and droop.
      const along: Vec3 = hanging ? normalize(add(add(side, [0, -0.9, 0], 1), dir, 0.3 * sign)) : normalize(add(side, tangent, 0.4));
      const normal: Vec3 = hanging ? normalize(add(dir, [0, 0.4, 0])) : [0.15 * sign, 1, 0.1];
      const size = POTHOS.leaf[0] + (POTHOS.leaf[1] - POTHOS.leaf[0]) * random() * (1 - 0.3 * (k / path.length));
      heartLeaf(foliage, detail.outline, at, [along[0] * sign, along[1], along[2] * sign], normal, size, random());
    }
  }
  // A crown of upright leaves over the soil.
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4, r = 0.015 + 0.03 * random();
    const at: Vec3 = [Math.sin(a) * r, soil + 0.02 + random() * 0.04, Math.cos(a) * r];
    heartLeaf(foliage, detail.outline, at, normalize([Math.sin(a), 0.9, Math.cos(a)]), normalize([Math.sin(a), 0.5, Math.cos(a)]), POTHOS.leaf[1] * (0.9 + 0.3 * random()), random());
  }
  const { Manifold } = manifold();
  const body = pot(POTHOS.foot, POTHOS.lip, POTHOS.height, detail.pot);
  const band = revolve([[POTHOS.foot - 0.002, 0.012], [POTHOS.foot + 0.008, 0.012], [POTHOS.foot + 0.011, 0.024], [POTHOS.foot + 0.001, 0.024]], detail.pot);
  return [
    meshPart("pothos-pot", toMesh(body), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("ochre", 0.62), tone("terracotta", 0.6), 0.15) }),
    meshPart("pothos-band", toMesh(band), flat("chalk", 1)),
    meshPart("pothos-soil", toMesh(Manifold.cylinder(0.004, POTHOS.lip - 0.008, POTHOS.lip - 0.008, detail.soil).rotate([-90, 0, 0]).translate([0, soil - 0.004, 0])), flat("soil", 0.3)),
    meshPart("pothos-vines", concat(vines, "pothos-vines"), { family: "trim", recipe: "leaf", tint: "colour", color: tone("olive", 0.45) }),
    meshPart("pothos-leaves", leafMesh(foliage), FOLIAGE),
  ];
}

// ---- succulent trio ---------------------------------------------------------------------------------------------

/** The trio's tray (length, depth, height) and its three pots' spacing, radius and height. */
const TRAY = { w: 0.31, d: 0.11, h: 0.016, spacing: 0.098, pot: 0.038, potHeight: 0.058 } as const;

/** An echeveria: whorls of plump pointed leaves (squashed spheres) round a tight middle, on the soil at `y`. */
function rosette(y: number, radius: number): Manifold {
  const { Manifold } = manifold();
  const parts: Manifold[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < 22; k++) {
    const t = k / 21, a = k * golden, length = radius * (1 - 0.6 * t), tilt = 15 + 60 * t;
    parts.push(Manifold.sphere(1, 12).scale([length * 0.42, length * 0.2, length])
      .translate([0, 0, length * 0.75]).rotate([-tilt, 0, 0]).rotate([0, (a * 180) / Math.PI, 0]).translate([0, y + 0.006 + 0.012 * t, 0]));
  }
  return Manifold.union(parts);
}
/** A barrel cactus: ribs (tall squashed spheres) round its axis, on the soil at `y`. */
function barrel(y: number, radius: number, height: number): Manifold {
  const { Manifold } = manifold();
  return Manifold.union(Array.from({ length: 10 }, (_, k) => Manifold.sphere(1, 12).scale([radius * 0.42, height / 2, radius * 0.75])
    .translate([0, height / 2, radius * 0.45]).rotate([0, k * 36, 0]).translate([0, y, 0])));
}
/** A haworthia: stiff tapered leaves fanned up and out from the soil at `y`. */
function spikes(y: number, height: number): Manifold {
  const { Manifold } = manifold();
  return Manifold.union(Array.from({ length: 11 }, (_, k) => {
    const lean = k === 0 ? 0 : 18 + (k % 3) * 9, length = height * (k === 0 ? 1 : 0.8 - (k % 3) * 0.12);
    return Manifold.cylinder(length, 0.007, 0.0005, 6).rotate([-90, 0, 0]).rotate([lean, 0, 0]).rotate([0, k * 137.5, 0]).translate([0, y, 0]);
  }));
}

export function succulents(): Part[] {
  const { Manifold } = manifold();
  const { w, d, h, spacing, pot: r, potHeight } = TRAY;
  const tray = block([-w / 2, 0, -d / 2], [w / 2, h, d / 2], 0.004).subtract(block([-w / 2 + 0.008, 0.005, -d / 2 + 0.008], [w / 2 - 0.008, h + 0.01, d / 2 - 0.008], 0.002));
  const pots = [-1, 0, 1].map(k => pot(r * 0.82, r, potHeight).translate([k * spacing, 0.005, 0]));
  const soil = potHeight - 0.008;
  const at = (k: number, m: Manifold) => m.translate([k * spacing, 0.005, 0]);
  return [
    woodPart("succulents-tray", toMesh(tray), tone("wood", 0.5)),
    meshPart("succulents-pot-a", toMesh(pots[0]!), flat("terracotta", 0.62)),
    meshPart("succulents-pot-b", toMesh(pots[1]!), flat("chalk", 1)),
    meshPart("succulents-pot-c", toMesh(pots[2]!), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("slate", 0.7), tone("cyan", 0.4), 0.3) }),
    meshPart("succulents-soil", toMesh(Manifold.union([-1, 0, 1].map(k => Manifold.cylinder(0.004, r - 0.006, r - 0.006, 24).rotate([-90, 0, 0]).translate([k * spacing, 0.005 + soil - 0.004, 0])))), flat("soil", 0.35)),
    meshPart("succulents-echeveria", toMesh(at(-1, rosette(soil, 0.042))), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("sage", 0.68), tone("slate", 0.85), 0.35) }),
    meshPart("succulents-barrel", toMesh(at(0, barrel(soil - 0.004, 0.03, 0.05))), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("sage", 0.5), tone("olive", 0.5), 0.4) }),
    meshPart("succulents-bloom", toMesh(at(0, Manifold.union(Array.from({ length: 6 }, (_, k) => Manifold.sphere(1, 8).scale([0.006, 0.004, 0.011]).translate([0, 0, 0.007]).rotate([-25, k * 60, 0]))).translate([0, soil + 0.05, 0]))),
      { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("terracotta", 0.75), tone("chalk", 1), 0.3) }),
    meshPart("succulents-haworthia", toMesh(at(1, spikes(soil - 0.002, 0.075))), { family: "trim", recipe: "leaf", tint: "colour", color: mixHex(tone("olive", 0.62), tone("sage", 0.45), 0.5) }),
  ];
}

// ---- herb box -----------------------------------------------------------------------------------------------------

/** The box (length, depth, height), its soil line, and the tomato's stake. */
const HERBS = { w: 0.33, d: 0.13, h: 0.1, soil: 0.088, stake: 0.3 } as const;

export function herbBox(): Part[] {
  const { Manifold } = manifold();
  const seed = 0x0310814b; // fixed seed: keeps the approved layout
  const random = rng(seed);
  const { w, d, h, soil, stake } = HERBS;
  const box = block([-w / 2, 0.012, -d / 2], [w / 2, h, d / 2], 0.005).subtract(block([-w / 2 + 0.011, 0.024, -d / 2 + 0.011], [w / 2 - 0.011, h + 0.02, d / 2 - 0.011], 0.002));
  // The planks' seams: two proud battens across each long face, and the feet.
  const battens = Manifold.union([-1, 1].flatMap(side => [0.045, 0.075].map(y => block([-w / 2 + 0.004, y - 0.003, side * d / 2 - 0.003], [w / 2 - 0.004, y + 0.003, side * d / 2 + 0.003], 0.001))));
  const feet = Manifold.union([-1, 1].map(side => block([side * (w / 2 - 0.03) - 0.02, 0, -d / 2 + 0.01], [side * (w / 2 - 0.03) + 0.02, 0.013, d / 2 - 0.01], 0.003)));
  // Basil: two clumps of glossy lumps; the tomato: its leaves up a stake, and two trusses of cherry tomatoes.
  const basil = [-0.1, -0.025].flatMap((x, c) => Array.from({ length: 6 }, (_, k) => {
    const a = k * 1.9 + c, r = 0.012 + 0.018 * random(), size = 0.022 + 0.01 * random();
    return facetedBlob([x + Math.sin(a) * r, soil + 0.02 + 0.03 * random() + (k === 0 ? 0.03 : 0), Math.cos(a) * r * 0.7], [size, size * 0.8, size], 1, fnv1a(`:basil:${c}:${k}`, seed));
  }));
  const tomatoLeaves = Array.from({ length: 7 }, (_, k) => {
    const y = soil + 0.04 + k * 0.032, a = k * 2.3;
    return facetedBlob([0.095 + Math.sin(a) * 0.03, y, Math.cos(a) * 0.025], [0.024, 0.018, 0.024], 1, fnv1a(`:tomato:${k}`, seed));
  });
  const fruit: Vec3[] = [[0.125, soil + 0.12, 0.03], [0.137, soil + 0.1, 0.022], [0.118, soil + 0.095, 0.04], [0.07, soil + 0.18, 0.028], [0.06, soil + 0.163, 0.035]];
  const tomatoes = Manifold.union(fruit.slice(0, 4).map(p => Manifold.sphere(0.011, 14).scale([1, 0.9, 1]).translate(p)));
  const green = Manifold.sphere(0.01, 12).translate(fruit[4]!);
  const label = Manifold.union([block([-0.15, soil, 0.035], [-0.146, soil + 0.07, 0.039], 0.001), block([-0.168, soil + 0.05, 0.034], [-0.128, soil + 0.075, 0.04], 0.002)]);
  const profile: Vec2[] = [[0, 0], [0.0035, 0], [0.0035, stake], [0, stake + 0.004]];
  return [
    woodPart("herbs-box", toMesh(Manifold.union([box, feet])), tone("wood", 0.62)),
    woodPart("herbs-battens", toMesh(battens), tone("wood", 0.42)),
    meshPart("herbs-soil", toMesh(block([-w / 2 + 0.012, soil - 0.01, -d / 2 + 0.012], [w / 2 - 0.012, soil, d / 2 - 0.012], 0.002)), flat("soil", 0.3)),
    meshPart("herbs-basil", paintedFoliage(concat(basil, "herbs-basil")), FOLIAGE),
    meshPart("herbs-tomato-leaves", paintedFoliage(concat(tomatoLeaves, "herbs-tomato-leaves")), FOLIAGE),
    meshPart("herbs-stake", toMesh(revolve(profile, 8).translate([0.1, soil - 0.01, 0])), flat("wood", 0.35)),
    meshPart("herbs-tomatoes", toMesh(tomatoes), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("terracotta", 0.5), tone("ochre", 0.5), 0.12) }),
    meshPart("herbs-green-tomato", toMesh(green), { family: "trim", recipe: "enamel", tint: "colour", color: mixHex(tone("sage", 0.7), tone("ochre", 0.7), 0.3) }),
    meshPart("herbs-label", toMesh(label), flat("chalk", 1)),
  ];
}
