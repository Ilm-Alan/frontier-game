// Sundown's keepsakes (content/items/decor.ts), sold from the cage upstairs: things off the Long Bar's own floor.
//
// Brief. Each is the house's own piece at its true size, so one in a cabin reads as carried off the deck: the neon
// half sun from behind the bar (a molten arc of tube standing on a cool line, on a dark board with brass corners), a
// card table with a hand left lying on its baize, and a slatted deck lounger in the terrace's ochre canvas. The same
// shapes stand in the lounge and observatory themselves (build/station/sundown-fittings.ts).
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Part } from "../core/mesh";
import { glow, meshPart, tone } from "../core/paint";
import type { Vec3 } from "../core/types";
import { colourPart, post, ring } from "./craft";
import { metalPart, mixHex, woodPart } from "./surface";

const WOOD = tone("wood", 0.5), IRON = tone("graphite", 0.2);
/** The neon's board is near black, so the tube is the brightest thing on the wall; the baize a deep table green. */
const BOARD = mixHex(tone("wood", 0.1), tone("graphite", 0.05), 0.75), BAIZE = mixHex(tone("sage", 0.1), tone("graphite", 0.1), 0.45);

/** A rod of round section from `a` to `b`. */
function rod(a: Vec3, b: Vec3, r: number, sides = 8): Manifold {
  const { Manifold } = manifold();
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const pitch = Math.acos(d[1] / length) * 180 / Math.PI, turn = Math.atan2(d[0], d[2]) * 180 / Math.PI;
  return Manifold.cylinder(length, r, r, sides).rotate([-90, 0, 0]).rotate([pitch, 0, 0]).rotate([0, turn, 0]).translate(a);
}

/** The half sun in neon, on its board: hung on a wall, its middle at the origin. */
export function halfSunNeon(): Part[] {
  const { Manifold } = manifold();
  const w = 0.9, h = 0.56, depth = 0.03, horizon = -0.14;
  const board = Manifold.cube([w, h, depth], true).translate([0, 0, depth / 2]);
  const corners = Manifold.union([-1, 1].flatMap(sx => [-1, 1].map(sy =>
    Manifold.cube([0.07, 0.07, 0.008], true).translate([sx * (w / 2 - 0.035), sy * (h / 2 - 0.035), depth + 0.004]))));
  // The tube stands off the board on short pegs: an arc for the sun, three rays over it, a line for the edge of the world.
  const off = depth + 0.035, tube = 0.014;
  const arc = Manifold.union(Array.from({ length: 16 }, (_, k) => {
    const a0 = Math.PI * k / 16, a1 = Math.PI * (k + 1) / 16;
    return rod([Math.cos(a0) * 0.2, horizon + Math.sin(a0) * 0.2, off], [Math.cos(a1) * 0.2, horizon + Math.sin(a1) * 0.2, off], tube);
  }));
  const rays = Manifold.union([-55, -28, 0, 28, 55].map(deg => {
    const a = (90 + deg) * Math.PI / 180;
    return rod([Math.cos(a) * 0.25, horizon + Math.sin(a) * 0.25, off], [Math.cos(a) * 0.33, horizon + Math.sin(a) * 0.33, off], tube * 0.85);
  }));
  const line = Manifold.union([rod([-0.38, horizon - 0.035, off], [0.38, horizon - 0.035, off], tube), rod([-0.24, horizon - 0.085, off], [0.24, horizon - 0.085, off], tube * 0.85)]);
  const pegs = Manifold.union([[-0.2, horizon], [0.2, horizon], [0, horizon + 0.2], [-0.36, horizon - 0.035], [0.36, horizon - 0.035]]
    .map(([x, y]) => Manifold.cylinder(off - depth, 0.008, 0.008, 6).translate([x!, y!, depth])));
  return [
    colourPart("neon-board", toMesh(board), "matte", BOARD),
    metalPart("neon-corners", toMesh(corners)),
    colourPart("neon-pegs", toMesh(pegs), "matte", IRON),
    meshPart("neon-sun", toMesh(Manifold.union([arc, rays])), glow("molten")),
    meshPart("neon-line", toMesh(line), glow("readout")),
  ];
}

/** A round card table on an iron pedestal, a hand of five and two stacks of chips left on the baize. */
export function cardTable(): Part[] {
  const { Manifold } = manifold();
  const r = 0.5, top = 0.74;
  const pedestal = Manifold.union([post(0.04, 0.28, 0.26, 24), post(0.66, 0.05, 0.045, 12).translate([0, 0.04, 0]), post(0.04, 0.12, 0.16, 16).translate([0, 0.66, 0])]);
  const rim = post(0.055, r, r, 40).translate([0, 0.7, 0]).subtract(post(0.03, r - 0.07, r - 0.07, 40).translate([0, top, 0]));
  const baize = post(0.012, r - 0.07, r - 0.07, 40).translate([0, top - 0.004, 0]);
  const cards = Manifold.union(Array.from({ length: 5 }, (_, k) =>
    Manifold.cube([0.058, 0.0016, 0.086], true).rotate([0, (k - 2) * 13, 0]).translate([-0.06 + (k - 2) * 0.03, top + 0.009 + k * 0.0017, 0.2 - Math.abs(k - 2) * 0.012])));
  const deck = Manifold.cube([0.058, 0.02, 0.086], true).rotate([0, 20, 0]).translate([0.02, top + 0.018, -0.04]);
  const stack = (x: number, z: number, count: number) => post(0.006 * count, 0.02, 0.02, 14).translate([x, top + 0.008, z]);
  const band = ring(r - 0.004, 0.008, 6, 40).translate([0, 0.728, 0]);
  return [
    colourPart("table-pedestal", toMesh(pedestal), "matte", IRON),
    woodPart("table-rim", toMesh(rim), WOOD),
    metalPart("table-band", toMesh(band)),
    colourPart("table-baize", toMesh(baize), "cloth", BAIZE),
    colourPart("table-cards", toMesh(Manifold.union([cards, deck])), "matte", tone("chalk", 0.86)),
    colourPart("table-chips-red", toMesh(Manifold.union([stack(0.24, 0.1, 6), stack(0.29, 0.06, 3)])), "enamel", tone("crimson", 0.4)),
    colourPart("table-chips-gold", toMesh(stack(0.25, 0.02, 4)), "enamel", tone("ochre", 0.6)),
  ];
}

/** A slatted deck lounger facing +z, its back laid well down, a folded towel on its foot. */
export function deckLounger(): Part[] {
  const { Manifold } = manifold();
  const seat = Manifold.cube([0.56, 0.025, 1.1], true).rotate([-12, 0, 0]).translate([0, 0.32, 0.25]);
  const back = Manifold.cube([0.56, 0.025, 0.8], true).rotate([50, 0, 0]).translate([0, 0.62, -0.5]);
  const frame = Manifold.union([-1, 1].flatMap(s => [
    rod([s * 0.3, 0, 0.8], [s * 0.3, 0.9, -0.76], 0.02), rod([s * 0.3, 0, -0.5], [s * 0.3, 0.42, 0.3], 0.02),
  ]).concat([rod([-0.3, 0.02, 0.78], [0.3, 0.02, 0.78], 0.016), rod([-0.3, 0.02, -0.48], [0.3, 0.02, -0.48], 0.016), rod([-0.3, 0.88, -0.74], [0.3, 0.88, -0.74], 0.016)]));
  // Three stripes sewn down the canvas, proud of it by a thread.
  const stripes = Manifold.union([-0.17, 0, 0.17].flatMap(x => [
    Manifold.cube([0.05, 0.027, 1.1], true).translate([x, 0, 0]).rotate([-12, 0, 0]).translate([0, 0.32, 0.25]),
    Manifold.cube([0.05, 0.027, 0.8], true).translate([x, 0, 0]).rotate([50, 0, 0]).translate([0, 0.62, -0.5]),
  ]));
  const towel = Manifold.cube([0.4, 0.05, 0.22], true).rotate([-12, 0, 0]).translate([0, 0.26, 0.66]);
  return [
    woodPart("lounger-frame", toMesh(frame), WOOD),
    colourPart("lounger-canvas", toMesh(Manifold.union([seat, back])), "cloth", tone("ochre", 0.62)),
    colourPart("lounger-stripes", toMesh(stripes), "cloth", tone("terracotta", 0.42)),
    colourPart("lounger-towel", toMesh(towel), "cloth", tone("armour", 0.9)),
  ];
}
