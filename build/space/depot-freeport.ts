// Deimos Freeport: old hulls of different eras welded into a port. The big cream-and-red liner
// of the Wayfarer family, a gunmetal box freighter, an ochre tanker and a slate tug, each in its own livery under weld
// seams and patch plates of other hulls' enamel, habs stacked crooked on the liner's back, a crane, a scaffold. Its
// focal points: the berths' lamps on the crooked jury pier, and the floodlit salvage yard, its cage hung with work
// lamps over a liner's half-cut hull (ribs bare at the cut), a gutted section and stripped boxes. Its sign is the
// Red Shadow's wordless icon: a red disc eclipsed by a dark crescent, ringed by bulbs.
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import { manifold } from "../core/manifold";
import { FREEPORT_HULKS, type DepotShape } from "../../src/shared/depot-shape";
import type { StationEllipsoid } from "../../src/shared/station-shape";
import { type Assembly, block } from "./faraday-kit";
import { boxMap } from "./plating";
import {
  boxBand, collarLip, DEG, DEPOT_PAINT, ellipsoidBand, ellipsoidFrame, ellipsoidLocal, inFrame, Kit, lampAt, panes, plainBox, serviceHatch, skinPlate,
  windowedBox, type DepotFinish,
} from "./depot-kit";

/** Each old hull's livery. */
const LIVERY: Readonly<Record<string, DepotFinish>> = { "hull-a": "liner", "hull-c": "tanker", "hull-d": "tug", "hulk-0": "patchA", "hulk-1": "gunmetal" };
const PATCHES: readonly DepotFinish[] = ["patchA", "patchB", "patchC", "gunmetal", "linerRed"];

/** A deterministic 0..1 from two integers. */
const hash = (a: number, b: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export function buildFreeport(assembly: Assembly, shape: DepotShape): void {
  const { Manifold } = manifold(), kit = new Kit(), named = (prefix: string) => shape.boxes.filter(b => b.name.startsWith(prefix));
  const one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const ellipsoid = (name: string) => shape.ellipsoids.find(e => e.name === name)!;

  // Patch plates of other hulls' enamel laid on an ellipsoid's skin, `count` of them over its middle.
  const patch = (e: StationEllipsoid, count: number, seed: number) => {
    for (let k = 0; k < count; k++) {
      const u = (hash(seed, k) - 0.5) * 1.3, around = hash(k, seed) * 2 * Math.PI;
      const d: Vec3 = [Math.cos(around) * e.half[0], Math.sin(around) * e.half[1], u * e.half[2]];
      kit.put(PATCHES[(k + seed) % PATCHES.length]!, inFrame(ellipsoidFrame(e), skinPlate(e, d, 2 + hash(k, 7) * 0.6, 2.2 + hash(7, k) * 0.8, 0.3, 0.14)));
    }
  };

  // The liner: cream with its red stripe, weld seams where it was cut and joined, portholes mostly dark, a few lit.
  const liner = ellipsoid("hull-a"), linerPorts: Manifold[] = [];
  for (const s of [-1, 1]) for (let z = -48; z <= 48; z += 4) {
    const pick = hash(z, s);
    const d: Vec3 = [s * liner.half[0], 4.5, z];
    linerPorts.push(skinPlate(liner, d, 1.1, 1.1, 0.5, 1));
    kit.put(pick < 0.3 ? "window" : pick < 0.75 ? "windowDim" : "bayDim", inFrame(ellipsoidFrame(liner), skinPlate(liner, d, 1.1, 1.1, 0.5, -0.2)));
  }
  assembly.add(liner.name, inFrame(ellipsoidFrame(liner), ellipsoidLocal(liner).subtract(Manifold.union(linerPorts))), DEPOT_PAINT.liner, boxMap(liner.center));
  kit.put("linerRed", ellipsoidBand(liner, 1, -2.4, 2.4, 0.15));
  for (const z of [-40, -8, 30]) kit.put("weld", ellipsoidBand(liner, 2, z, 0.5, 0.25));
  patch(liner, 14, 1);

  // The tanker and the tug.
  const tanker = ellipsoid("hull-c");
  assembly.add(tanker.name, inFrame(ellipsoidFrame(tanker), ellipsoidLocal(tanker)), DEPOT_PAINT.tanker, boxMap(tanker.center, tanker.yaw));
  for (let z = -36; z <= 36; z += 9) kit.put("weld", ellipsoidBand(tanker, 2, z, 0.45, 0.22));
  patch(tanker, 8, 2);
  const tug = ellipsoid("hull-d"), cockpit = skinPlate(tug, [0, 0.3, 1], 3.2, 1.6, 0.5, 1);
  assembly.add(tug.name, inFrame(ellipsoidFrame(tug), ellipsoidLocal(tug).subtract(cockpit)), DEPOT_PAINT.tug, boxMap(tug.center, tug.yaw));
  kit.put("windowCool", inFrame(ellipsoidFrame(tug), skinPlate(tug, [0, 0.3, 1], 3.2, 1.6, 0.5, -0.2)));
  kit.put("weld", ellipsoidBand(tug, 2, -6, 0.5, 0.22));
  patch(tug, 4, 3);

  // The box freighter: gunmetal, ribbed, a few lit ports, plates bolted over its flanks.
  const freighter = one("hull-b"), [fx, fy, fz] = freighter.half;
  windowedBox(assembly, kit, freighter, "gunmetal", [
    panes(freighter, "x+", [4], 9, 1.2, 1.2, 6, i => i % 3 === 0 ? "window" : "windowDim"),
    panes(freighter, "x-", [4], 9, 1.2, 1.2, 6, i => i % 4 === 1 ? "window" : null),
  ]);
  for (let z = -fz + 6; z < fz - 2; z += 8) kit.put("weld", boxBand(freighter, 2, z, 0.6, 0.3));
  for (let k = 0; k < 10; k++) {
    const s = k % 2 ? 1 : -1, y = (hash(k, 11) - 0.5) * fy * 0.7, z = (hash(11, k) - 0.5) * fz * 1.6;
    kit.put(PATCHES[k % PATCHES.length]!, lampAt(freighter, [s * (fx + 0.04), y, z], [0.24 + (k % 5) * 0.025, 1.8 + hash(k, 5), 2.4 + hash(5, k)]));
  }

  for (const weld of named("weld-")) plainBox(assembly, weld, "weld");

  // Habs stacked crooked on the liner's back, each from a different yard, windows lit at random.
  const habPaint: Readonly<Record<string, DepotFinish>> = { "hab-0": "patchC", "hab-1": "patchA", "hab-2": "gunmetal", "hab-south": "patchB" };
  for (const hab of named("hab-")) {
    const lit = (i: number, r: number) => { const p = hash(i, r + hab.half[0]); return p < 0.35 ? "window" : p < 0.5 ? "red" : p < 0.8 ? "windowDim" : null; };
    windowedBox(assembly, kit, hab, habPaint[hab.name]!, [
      panes(hab, "z+", [0.2], 2, 1, 1.1, 1.4, (i, r) => lit(i, r)), panes(hab, "z-", [0.2], 2, 1, 1.1, 1.4, (i, r) => lit(i, r + 3)),
      panes(hab, "x+", [0.2], 2, 1, 1.1, 1.4, (i, r) => lit(i, r + 5)), panes(hab, "x-", [0.2], 2, 1, 1.1, 1.4, (i, r) => lit(i, r + 7)),
    ]);
    if (hab.name === "hab-south") serviceHatch(kit, hab, "patchA");
  }

  // The crane over the freighter, a lamp at its jib's tip; the scaffold round the tanker, lamps on it.
  plainBox(assembly, one("crane-post"), "structure");
  const jib = one("crane-jib");
  plainBox(assembly, jib, "structure");
  kit.put("amber", lampAt(jib, [0, -jib.half[1] - 0.08, jib.half[2] - 0.6], [0.4, 0.16, 0.4]));
  for (const beam of named("scaffold-")) plainBox(assembly, beam, "structure");
  for (const beam of named("scaffold-x-1")) kit.put("work", lampAt(beam, [0, -beam.half[1] - 0.06, 0], [1.4, 0.12, 0.6]));

  // The mast and the sign: the Red Shadow's icon, a red disc eclipsed by a dark crescent, ringed by bulbs.
  const mast = one("mast");
  plainBox(assembly, mast, "structure");
  kit.put("beacon", lampAt(mast, [0, mast.half[1] + 0.12, 0], [0.7, 0.24, 0.7]));
  const sign = one("sign"), [, , sz] = sign.half, cuts: Manifold[] = [];
  for (const s of [-1, 1]) {
    const disc = (r: number, z0: number, z1: number, x = 0) => Manifold.cylinder(z1 - z0, r, r, 48).translate([x, 0, z0]);
    const face = (a: number, b: number) => s > 0 ? [sz + a, sz + b] as const : [-sz - b, -sz - a] as const;
    cuts.push(disc(3.6, ...face(-0.3, 1)));
    kit.put("red", inFrame(sign, disc(3.6, ...face(-0.3, -0.22))));
    kit.put("weld", inFrame(sign, disc(3.1, ...face(-0.22, -0.12), s * 1.5).intersect(disc(3.55, ...face(-0.3, 0)))));
    for (let k = 0; k < 12; k++) {
      const a = k * 30 * DEG;
      kit.put("amber", lampAt(sign, [4.1 * Math.cos(a), 4.1 * Math.sin(a), s * (sz + 0.12)], [0.36, 0.36, 0.24]));
    }
  }
  windowedBox(assembly, kit, sign, "weld", [], cuts);

  // The jury pier: crooked segments and arms, lamps along them, the berths ringed with landing lamps.
  for (const seg of named("pier-")) {
    if (seg.name.startsWith("pier-arm-")) continue;
    plainBox(assembly, seg, "gunmetal");
    for (let z = -seg.half[2] + 2; z < seg.half[2]; z += 4.5) kit.put("amber", lampAt(seg, [0, seg.half[1] + 0.12, z], [0.4, 0.24, 0.4]));
  }
  for (const arm of named("pier-arm-")) {
    plainBox(assembly, arm, "weld");
    for (let x = -18; x <= 18; x += 6) if (Math.abs(x) > 3) kit.put("light", lampAt(arm, [x, arm.half[1] + 0.12, 0], [0.4, 0.24, 0.4]));
  }
  for (const pad of named("berth-pad-")) {
    // The landing ring lit in the pad's deck inside the collar.
    const top = pad.half[1], disc = (r: number, y0: number, y1: number) => Manifold.cylinder(y1 - y0, r, r, 40).rotate([-90, 0, 0]).translate([0, y0, 0]);
    windowedBox(assembly, kit, pad, "patchA", [], [disc(4.6, top - 0.4, top + 1).subtract(disc(3.4, top - 1, top + 2))]);
    kit.put("amber", inFrame(pad, disc(4.6, top - 0.4, top - 0.25).subtract(disc(3.4, top - 1, top + 1))));
    for (let k = 0; k < 12; k++) {
      const a = k * 30 * DEG;
      kit.put(k % 3 ? "amber" : "red", lampAt(pad, [5.6 * Math.cos(a), top + 0.12, 5.6 * Math.sin(a)], [0.9, 0.24, 0.9]));
    }
    kit.put("linerRed", boxBand(pad, 1, -top + 0.6, 0.5, 0.25));
  }
  for (const ring of shape.collars) collarLip(assembly, ring);

  // The salvage yard: the cage floodlit from its top beams, a liner's half-cut hull with its ribs bare, a gutted
  // section, stripped boxes; the tether out to it.
  plainBox(assembly, one("scrap-tether"), "weld");
  // Floodlights hung inside the cage's top corners, their heads turned down on the yard.
  for (const flood of named("scrapyard-flood-")) {
    const [lx, ly, lz] = flood.half;
    windowedBox(assembly, kit, flood, "gunmetal", [], [block([-lx + 0.25, -ly - 1, -lz + 0.25], [lx - 0.25, -ly + 0.3, lz - 0.25], 0)]);
    kit.put("work", inFrame(flood, block([-lx + 0.25, -ly + 0.05, -lz + 0.25], [lx - 0.25, -ly + 0.3, lz - 0.25], 0)));
  }
  for (const beam of named("scrapyard-")) {
    if (beam.name.startsWith("scrapyard-flood-")) continue;
    plainBox(assembly, beam, "structure");
    if (!beam.name.includes("-1-") || beam.name.includes("-y-")) continue;
    const long = beam.half[0] > beam.half[2] ? 0 : 2;
    for (const u of [-0.6, -0.2, 0.2, 0.6]) {
      const at: Vec3 = [0, -beam.half[1] - 0.06, 0];
      at[long] = u * beam.half[long]!;
      kit.put("work", lampAt(beam, at, long === 0 ? [3.2, 0.12, 1.6] : [1.6, 0.12, 3.2]));
    }
  }
  for (const [k, { hull: hulk, axis, cut }] of FREEPORT_HULKS.entries()) {
    const reach = Math.max(...hulk.half) + 2, high: Vec3 = [reach, reach, reach];
    high[axis] = cut;
    const keep = block([-reach, -reach, -reach], high, 0);
    const shell = ellipsoidLocal(hulk, 0, 48).subtract(ellipsoidLocal(hulk, -0.8, 48)).intersect(keep);
    assembly.add(hulk.name, inFrame(ellipsoidFrame(hulk), shell), DEPOT_PAINT[LIVERY[hulk.name]!], boxMap(hulk.center, hulk.yaw));
    const ribs: Manifold[] = [], along = k === 0 ? 2 : 0;
    for (let u = -hulk.half[along]! + 2; u < hulk.half[along]! - 1; u += 3) {
      const lo: Vec3 = [-reach, -reach, -reach], hi: Vec3 = [reach, reach, reach];
      lo[along] = u - 0.25; hi[along] = u + 0.25;
      ribs.push(ellipsoidLocal(hulk, -0.7, 48).subtract(ellipsoidLocal(hulk, -1.7, 48)).intersect(block(lo, hi, 0)).intersect(keep.translate(k === 0 ? [-0.1, 0, 0] : [0, -0.1, 0])));
    }
    kit.put("weld", inFrame(ellipsoidFrame(hulk), Manifold.union(ribs)));
    // The work lamps inside light the gutted hull warm through its cut.
    kit.put("windowDim", inFrame(ellipsoidFrame(hulk), ellipsoidLocal(hulk, -1.75, 48).subtract(ellipsoidLocal(hulk, -1.9, 48)).intersect(keep)));
    kit.put("amber", inFrame(ellipsoidFrame(hulk), k === 0 ? block([-0.6, hulk.half[1] - 1.6, -0.3], [-0.2, hulk.half[1] - 1.2, 0.3], 0) : block([-0.3, 0.6, hulk.half[2] - 1.4], [0.3, 0.95, hulk.half[2] - 1], 0)));
  }
  const strippedBox = one("hulk-box-0");
  windowedBox(assembly, kit, strippedBox, "linerRed", [{ cut: [block([-2.5, -2, strippedBox.half[2] - 3], [2.5, 2.6, strippedBox.half[2] + 1], 0)], glass: [] }]);
  plainBox(assembly, one("hulk-box-1"), "patchB");
  kit.flush(assembly, "freeport");
}
