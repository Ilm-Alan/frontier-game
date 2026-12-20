import type { Manifold } from "manifold-3d";
import type { MeshData, Paint, Part } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkKit } from "./kit";
import type { LandmarkDefinition } from "./types";
import {
  splitDegrees, splitOffset, splitPoint, gateDegrees, gateCenter, gateSize, hopperUpper, hopperLower, hopperFrame, HOPPER_SPILL, HOPPER_JAM, type HopperPiece,
} from "../../../src/shared/landmarks/cracked-hopper";

// Gantry's cracked hopper (Gantry): an enamel freight hopper of furnace scrap that broke loose from the Works' dock,
// clipped the Works going out and split along one torn seam, not an explosion crater. It stands in its deck cradle
// (corner posts on two skids, the ties under the funnel snapped at the seam) by the lifting lugs its torn mooring
// clamp still grips; its halves keep their bolted rim flange and a grid of stiffener bands and ribs round the taper,
// the plate peeled outward in tongues along the tear. The load (scrap plate offcuts, burnt capacitor drums, baled
// scrap) kept going when it stopped: out of the tear's front V and over the mouth's front lip in a fan widening down
// the freight lane, with more still packed in the funnel, caught across the tear and in the jammed-open spout.
export const landmark = {
  generate(kit) {
    const { M, toMesh, chamferedBox, box, strut, chalk, dark, red, flat, part } = kit;
    const parts: Part[] = [];
    const hull = (grow: number) => M.union([hopperUpper, hopperLower].map(({ low, high, width, back, front }) =>
      M.cube([width * 2 + grow, high - low, front - back + grow], true).translate(0, (low + high) / 2, (back + front) / 2))).hull();
    const outside = hull(0), inside = M.union([M.cube([68, 20, 57], true).translate(0, 18, 0), M.cube([14, 8, 14], true).translate(0, -37, 20)]).hull();
    // The tear: the seam's plane at x 0, its edge jagged in interlocking teeth where the plate tore rather than cut.
    let seam = M.cube([90, 140, 140], true).translate(-45, 0, 0);
    for (let k = -12; k <= 12; k++) seam = (k % 2 ? seam.add(M.cube([4.2, 4.2, 150], true).rotate([0, 0, 45]).translate(0, k * 5.6, 0)) : seam.subtract(M.cube([3.4, 3.4, 150], true).rotate([0, 0, 45]).translate(0, k * 5.6 + 0.4, 0)));
    for (let k = -12; k <= 12; k++) if (k % 3 === 0) seam = seam.add(M.cube([3, 150, 3.6], true).rotate([0, 45, 0]).translate(0.4, 0, k * 5.4));
    const right = (solid: Manifold) => solid.rotate(splitDegrees).translate(...splitOffset);
    const split = (solid: Manifold) => [solid.intersect(seam), right(solid.subtract(seam))] as const;
    const meshes = (solids: Manifold[]) => solids.flatMap(solid => split(solid)).filter(half => !half.isEmpty()).map(half => toMesh(half));
    // The rim flange, the stiffener bands round the taper and the ribs up its faces, each split with its half. Each is
    // carved out of the shell (and the ribs out of the bands) rather than laid into it: two solids sharing volume share
    // the seam's cut faces too, and those z-fight.
    const skin = (grow: number, slab: Manifold) => hull(grow).intersect(slab).subtract(hull(-0.5));
    const rim = skin(3, M.cube([100, 2.2, 100], true).translate(0, 25.4, 0));
    const bands = [10, -6, -22].map(y => skin(1.6, M.cube([120, 1.6, 120], true).translate(0, y, 0)));
    const below = M.cube([120, 60, 120], true).translate(0, -6, 0);
    // The spout's collar flange where the slide gate's guides hang under it.
    const collar = skin(2.6, M.cube([60, 1.6, 60], true).translate(0, -38.6, 0));
    const flanges = M.union([rim, ...bands, collar]);
    const ribs = [...[-29, -18, -7, 7, 18, 29].map(x => M.cube([1.3, 140, 140], true).translate(x, 0, 0)), ...[-20, 0, 20].map(z => M.cube([140, 140, 1.3], true).translate(0, 0, z))]
      .map(slab => skin(1.2, slab.intersect(below)).subtract(flanges));
    parts.push(part("split-enamel-hopper-shell", meshes([outside.subtract(inside).subtract(flanges).subtract(M.union(ribs))]), chalk));
    parts.push(part("bolted-rim-flange-and-stiffener-bands", meshes([flanges]), flat("slate", 0.5)), part("tapered-stiffener-ribs", meshes(ribs), flat("slate", 0.42)));
    // Studs round the rim flange's middle (38.1 × 32.6 out), forty of them.
    const [ax, az] = [38.1, 32.6], perimeter = 4 * (ax + az), studs: Manifold[] = [];
    for (let k = 0; k < 40; k++) {
      const d = k / 40 * perimeter;
      const [x, z] = d < 2 * ax ? [-ax + d, -az] : d < 2 * ax + 2 * az ? [ax, -az + d - 2 * ax] : d < 4 * ax + 2 * az ? [ax - (d - 2 * ax - 2 * az), az] : [-ax, az - (d - 4 * ax - 2 * az)];
      studs.push(M.cube([0.7, 0.8, 0.7], true).translate(x, 26.9, z));
    }
    const metal: Paint = { ...flat("slate", 0.75), recipe: "metal" };
    parts.push(part("rim-flange-bolts", meshes(studs), metal));
    // The plate peeled outward in tongues along the tear, front and back, each hinged on its own half.
    const tongues: MeshData[] = [];
    for (const side of [-1, 1]) for (const [y, face, width, height, bend] of [[18, 1, 4.5, 7, 38], [3, 1, 3.5, 6, 52], [-15, 1, 3, 5, 30], [20, -1, 4, 6, 44], [12, -1, 3, 4, 28]] as const) {
      const z = face > 0 ? (y >= hopperUpper.low ? hopperUpper.front : hopperLower.front + 2 * (y - hopperLower.high) / 42) : hopperUpper.back;
      const tongue = M.cube([width, height, 0.7], true).translate(-side * width / 2, 0, 0).rotate([0, face * side * bend, 0]).translate(side * (width + 0.6), y, z + face * 0.2);
      tongues.push(toMesh(side < 0 ? tongue : right(tongue)));
    }
    parts.push(part("tongues-peeled-out-along-the-tear", tongues, chalk));
    // The cradle: a corner post at each upper corner down to a skid each side, braced to the bands, the ties under the
    // funnel snapped at the seam.
    const { x: fx, z: fz, post, top, skid, skidHalf, ties } = hopperFrame;
    const posts: Manifold[] = [], braces: MeshData[] = [];
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      posts.push(chamferedBox([post * 2, top - skid, post * 2], 0.3).translate(side * fx, (top + skid) / 2, end * fz));
      const corner = (y: number): Vec3 => {
        const t = (y - hopperLower.high) / (hopperUpper.low - hopperLower.high), lower = hopperLower, upper = hopperUpper;
        return [side * (lower.width + (upper.width - lower.width) * t + 0.8), y, end < 0 ? lower.back + (upper.back - lower.back) * t - 0.8 : lower.front + (upper.front - lower.front) * t + 0.8];
      };
      for (const [from, to] of [[-44, -22], [-6, -6], [-22, -6]] as const) {
        braces.push(strut(splitPoint(side, [side * fx, from, end * fz]), splitPoint(side, corner(to)), 0.6));
      }
    }
    const skids = [-1, 1].map(side => chamferedBox([3, 3, skidHalf * 2], 0.4).translate(side * fx, skid, 0));
    const tieBeams = ties.map(z => chamferedBox([fx * 2, 2.4, 2.4], 0.3).translate(0, skid, z));
    parts.push(part("deck-cradle-posts-skids-and-snapped-ties", meshes([...posts, ...skids, ...tieBeams]), dark), part("cradle-knee-braces", braces, flat("slate", 0.42)));
    // Lifting lugs on the rim's corners; the dock's mooring clamp still grips the back left one, its boom snapped off.
    const lugs: Manifold[] = [];
    for (const side of [-1, 1]) for (const end of [-1, 1])
      lugs.push(M.hull([M.cube([5, 0.4, 1], true).translate(0, 26.7, 0), M.cylinder(1, 1.6, 1.6, 16, true).translate(0, 29.4, 0)])
        .subtract(M.cylinder(3, 0.8, 0.8, 16, true).translate(0, 29.4, 0)).rotate([0, side * end * 45, 0]).translate(side * 33.5, 0, end * 28.5));
    parts.push(part("rim-lifting-lugs", meshes(lugs), metal));
    const clamp = [box([-33.5, 30.4, -28.5], [4, 3.2, 4]), strut([-33.5, 31.5, -28.5], [-40, 38, -36], 1.1), box([-40.4, 38.4, -36.4], [3, 3, 3])];
    parts.push(part("torn-mooring-clamp-and-snapped-boom", clamp, dark));
    // The slide gate: its guides under the spout's collar, the gate torn out of them and hanging open on its ram,
    // hazard-edged along its end and one side, the edge one solid standing proud of the gate's faces.
    const guides = [-1, 1].map(side => chamferedBox([1.6, 1.8, 26], 0.3).translate(side * 10.8, -40.6, 21));
    parts.push(part("open-broken-discharge-gate", [toMesh(chamferedBox(gateSize, 0.5).rotate(gateDegrees).translate(...gateCenter)), ...meshes(guides)], dark));
    const hazard = M.union([
      chamferedBox([gateSize[0] + 0.3, gateSize[1] + 0.3, 2.2], 0.3).translate(0, 0, gateSize[2] / 2 - 1),
      chamferedBox([2.15, gateSize[1] + 0.3, gateSize[2] - 2.85], 0.3).translate(-gateSize[0] / 2 + 0.925, 0, -1.575),
    ]);
    parts.push(part("gate-hazard-edge", [toMesh(hazard.rotate(gateDegrees).translate(...gateCenter))], red));
    parts.push(part("gate-ram", [strut([-10.8, -42.6, 12], [-10.8, -42.6, 28], 1.2), strut([-10.8, -42.6, 28], [-1, -46.5, 38], 0.45)], { ...flat("slate", 0.68), recipe: "polished" }));
    parts.push(part("freight-end-piping", [strut([-30, -18, -34], [-30, 8, -34], 1), strut([-30, 8, -34], [-14, 8, -34], 1), box([-12, 8, -35], [8, 10, 3])], dark));
    // The load: what still drifts free lies where it went (the tumblers are movers), and what never got out.
    const load = emptyLoad();
    HOPPER_SPILL.forEach((piece, i) => { if (!LANDMARK_MOTION.hopperTumbling.includes(i)) addPiece(kit, load, piece, i); });
    HOPPER_JAM.forEach((piece, i) => addPiece(kit, load, piece, i + 1));
    parts.push(...loadParts(kit, load));
    return parts;
  },
  // The spilled pieces lying clearest of their neighbours tumble (shared/station-motion.ts LANDMARK_MOTION).
  movers(kit) {
    return LANDMARK_MOTION.hopperTumbling.map(i => {
      const load = emptyLoad();
      addPiece(kit, load, HOPPER_SPILL[i]!, i);
      return { id: `hopper:scrap-${i}`, parts: loadParts(kit, load) };
    });
  },
} satisfies LandmarkDefinition;

type Load = Record<"enamel" | "primer" | "angles" | "drums" | "bands" | "terminals" | "bales" | "straps", MeshData[]>;
const emptyLoad = (): Load => ({ enamel: [], primer: [], angles: [], drums: [], bands: [], terminals: [], bales: [], straps: [] });

/** Piece `i` of the load as it lies: a creased plate offcut on its stiffener angle, a banded capacitor drum, or a strapped bale with plate ends showing. */
function addPiece({ M, toMesh, chamferedBox }: LandmarkKit, load: Load, { kind, at, turn, size }: HopperPiece, i: number) {
  const place = (solid: Manifold) => toMesh(solid.rotate(turn).translate(...at));
  if (kind === "PLATE") {
    const length = size * 0.62, depth = size * 0.55, crease = 25 + i * 17 % 40;
    const sheet = chamferedBox([length, 0.5, depth], 0.15).translate(-length / 2, 0, 0)
      .add(chamferedBox([size - length, 0.5, depth], 0.15).translate((size - length) / 2, 0, 0).rotate([0, 0, crease]))
      .subtract(M.cube([depth, 3, depth], true).rotate([0, 30 + i * 23 % 30, 0]).translate(-length, 0, depth / 2));
    (i % 2 ? load.primer : load.enamel).push(place(sheet.translate(length - size / 2, 0, 0)));
    load.angles.push(place(chamferedBox([length * 0.9, 0.9, 0.7], 0.2).translate(length / 2 - size / 2, -0.6, depth * 0.15)));
  } else if (kind === "CAPACITOR") {
    const radius = size * 0.24, half = size / 2;
    load.drums.push(place(M.cylinder(size, radius, radius, 16, true)));
    load.bands.push(place(M.union([-0.62, 0.62].map(t => M.cylinder(size * 0.08, radius * 1.1, radius * 1.1, 16, true).translate(0, 0, t * half)))));
    load.terminals.push(place(M.union([-1, 1].map(s => M.cylinder(size * 0.1, radius * 0.22, radius * 0.22, 8).translate(s * radius * 0.45, 0, half)))));
  } else {
    const height = size * 0.75, depth = size * 0.85;
    load.bales.push(place(chamferedBox([size, height, depth], 0.7)));
    load.straps.push(place(M.union([-0.25, 0.25].map(t => chamferedBox([size + 0.3, height + 0.3, 0.6], 0.15).translate(0, 0, t * depth)))));
    load.enamel.push(place(M.union([
      chamferedBox([size * 0.35, 0.4, size * 0.3], 0.12).rotate([0, 0, 20]).translate(size * 0.15, height / 2 + 0.6, 0),
      chamferedBox([0.4, size * 0.3, size * 0.35], 0.12).rotate([15, 0, 0]).translate(-size / 2 - 0.6, 0, size * 0.1),
    ])));
  }
}

function loadParts({ flat, part }: LandmarkKit, load: Load): Part[] {
  return ([
    ["scrap-plate-offcuts-enamel", load.enamel, flat("armour", 0.55)],
    ["scrap-plate-offcuts-primer", load.primer, { ...flat("terracotta", 0.3), recipe: "matte" }],
    ["offcut-stiffener-angles", load.angles, flat("graphite", 0.35)],
    ["burnt-capacitor-drums", load.drums, flat("graphite", 0.3)],
    ["capacitor-drum-bands", load.bands, { ...flat("slate", 0.75), recipe: "metal" }],
    ["capacitor-terminals", load.terminals, flat("ochre", 0.6)],
    ["baled-scrap", load.bales, flat("soil", 0.45)],
    ["bale-straps", load.straps, flat("slate", 0.3)],
  ] as const).filter(([, meshes]) => meshes.length).map(([name, meshes, paint]) => part(name, [...meshes], paint));
}
