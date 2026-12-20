import type { Vec3 } from "../../core/types";
import type { LandmarkDefinition } from "./types";

// The Split Booster's breakup (Ellis; content/ellis-approach.ts BOOSTER_DEBRIS places them): the
// stage's own parts, each about a metre across before its piece's size, drawn as loose pieces so each can tumble. Chalk
// skin with its dark stringers behind, torn plate, bent dark frames, the terracotta strakes, and a strapped pressure
// bottle. No lights, no colliders.

/** A curved section of the stage's skin, torn at one corner, a dark interstage band round it, its stringers and a frame rib still riveted inside. */
const panel = {
  generate({ M, toMesh, strut, chalk, dark, part }) {
    const wedge = M.cube([0.4, 1, 0.72], true).translate(0.92, 0, 0), torn = M.cube([0.5, 0.5, 0.5], true).rotate([0, 0, 38]).translate(1, 0.52, 0.34);
    // The band is carved out of the skin, not laid into it: sharing volume, the two would share the torn cut's faces.
    const band = M.cylinder(0.07, 1.012, 1.012, 64, true).subtract(M.cylinder(0.1, 0.99, 0.99, 64, true)).translate(0, 0, -0.2).intersect(wedge).subtract(torn).translate(-0.92, 0, 0);
    const skin = M.cylinder(0.72, 1, 1, 64, true).subtract(M.cylinder(0.8, 0.965, 0.965, 64, true)).intersect(wedge).subtract(torn).translate(-0.92, 0, 0).subtract(band);
    const ribs = [-0.4, -0.2, 0, 0.2, 0.38].map(y => strut([Math.sqrt(0.93 ** 2 - y * y) - 0.92, y, -0.32], [Math.sqrt(0.93 ** 2 - y * y) - 0.92, y, y > 0.15 ? 0.1 : 0.32], 0.018));
    const frame = M.cylinder(0.05, 0.955, 0.86, 64, true).intersect(M.cube([0.4, 0.9, 0.1], true).translate(0.92, -0.04, 0)).translate(-0.92, 0, -0.1);
    return [part("torn-skin-panel", [toMesh(skin)], chalk), part("stringers-frame-rib-and-band", [...ribs, toMesh(frame), toMesh(band)], dark)];
  },
} satisfies LandmarkDefinition;

/** A jagged flat plate off the interstage, a strip of its terracotta marking across it, its dark liner peeling behind. */
const shard = {
  generate({ M, toMesh, chalk, dark, red, part }) {
    const outline = (points: [number, number][], z0: number, z1: number) =>
      M.hull(points.flatMap(([x, y]): Vec3[] => [[x, y, z0], [x, y, z1]]));
    const halves: [number, number][][] = [
      [[-0.5, -0.18], [-0.12, -0.34], [0.22, -0.2], [0.08, 0.16], [-0.36, 0.2]],
      [[0.04, -0.26], [0.5, -0.1], [0.36, 0.08], [0.12, 0.3], [-0.04, 0.12]],
    ];
    const plate = M.union(halves.map(points => outline(points, -0.018, 0.018)));
    // Painted on and standing just proud, inset from the torn edge so no face is shared with the plate's.
    const marking = M.union(halves.map(points => outline(points.map(([x, y]) => [x * 0.96, y * 0.96]), 0.012, 0.026)))
      .intersect(M.cube([1.2, 0.12, 0.1], true).rotate([0, 0, 18]).translate(0.04, -0.02, 0));
    const liner = outline([[-0.4, -0.12], [-0.1, -0.26], [0.3, -0.12], [0.18, 0.12], [-0.28, 0.14]], -0.05, -0.028).rotate([6, -4, 0]);
    return [part("torn-interstage-plate", [toMesh(plate)], chalk), part("terracotta-marking-strip", [toMesh(marking)], red), part("peeling-dark-liner", [toMesh(liner)], dark)];
  },
} satisfies LandmarkDefinition;

/** A length of the stage's frame ring, bent at a kink, its riveted cleats still on it. */
const frame = {
  generate({ M, toMesh, dark, brass, box, part }) {
    const arc = (from: number) => M.cylinder(0.07, 0.62, 0.62, 64, true).subtract(M.cylinder(0.1, 0.56, 0.56, 64, true))
      .intersect(M.cube([0.7, 0.7, 0.07], true).translate(0.35, 0.35, 0)).rotate([0, 0, from]);
    const bent = M.union([arc(0).translate(-0.2, -0.3, 0), arc(-60).rotate([22, 0, 0]).translate(-0.2, -0.3, 0)]);
    const flange = M.cylinder(0.012, 0.64, 0.64, 64, true).subtract(M.cylinder(0.1, 0.54, 0.54, 64, true))
      .intersect(M.cube([0.7, 0.7, 0.07], true).translate(0.35, 0.35, 0)).translate(-0.2, -0.3, 0.035);
    const cleats = [[0.39, -0.03], [0.12, 0.29], [-0.11, 0.25]].map(([x, y]) => box([x!, y!, 0.06], [0.07, 0.07, 0.05]));
    return [part("bent-frame-ring", [toMesh(bent), toMesh(flange)], dark), part("frame-cleats", cleats, brass)];
  },
} satisfies LandmarkDefinition;

/** A terracotta tail strake snapped off its root, the dark root rail still bolted along it. */
const strake = {
  generate({ M, toMesh, chamferedBox, strut, red, dark, part }) {
    const fin = chamferedBox([0.07, 0.42, 1], 0.02)
      .subtract(M.cube([0.3, 0.6, 0.6], true).rotate([34, 0, 0]).translate(0, 0.36, 0.56))
      .subtract(M.cube([0.3, 0.2, 0.2], true).rotate([0, 0, 45]).translate(0, -0.21, -0.5));
    // The rail stands a little wider than the fin, so their sides never share a plane.
    return [part("snapped-tail-strake", [toMesh(fin)], red), part("strake-root-rail", [strut([0, -0.2, -0.44], [0, -0.2, 0.42], 0.045)], dark)];
  },
} satisfies LandmarkDefinition;

const bottle = {
  generate({ M, toMesh, strut, chalk, dark, brass, part }) {
    const body = M.union([M.cylinder(0.6, 0.17, 0.17, 32, true), M.sphere(0.17, 32).translate(0, 0, 0.3), M.sphere(0.17, 32).translate(0, 0, -0.3)]).translate(0, 0, -0.03);
    const band = M.cylinder(0.05, 0.182, 0.182, 32, true).subtract(M.cylinder(0.1, 0.165, 0.165, 32, true));
    const valve = M.union([M.cylinder(0.08, 0.04, 0.04, 16, true).translate(0, 0, 0.47), M.cube([0.1, 0.03, 0.03], true).translate(0, 0, 0.5)]);
    return [part("pressure-bottle", [toMesh(body)], chalk), part("broken-strap", [toMesh(band), strut([0.18, 0, 0], [0.32, 0.06, 0.08], 0.012)], brass),
      part("bottle-valve", [toMesh(valve)], dark)];
  },
} satisfies LandmarkDefinition;

/** Keyed by the models' ids in content/ellis-approach.ts BOOSTER_DEBRIS_MODELS. */
export const BOOSTER_DEBRIS_LANDMARKS = {
  "booster-debris-panel": panel,
  "booster-debris-shard": shard,
  "booster-debris-frame": frame,
  "booster-debris-strake": strake,
  "booster-debris-bottle": bottle,
} as const;
