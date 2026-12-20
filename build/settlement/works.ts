// A mining company's works: what a claims camp stands beside its cans (build/settlement/kit.ts), each built as the
// real thing is (ART: Models) and set down in the company's dress (build/settlement/yard.ts `Dress`).
//
// What a salvage company's camp on the Moon runs on. Ore comes in by the sack and is weighed where it is bought: a
// steel platform on load cells with a dial on a post, a reader for the smelter's tags on a neck beside it and the
// tagged sacks stacked on pallets. From the scale a sack goes to the tipping grate, is slit over its bars and its ore
// carried up a cleated belt to the furnace: a tilting arc furnace, a scorched steel pot on trunnions between two
// pedestals, three graphite electrodes through its roof on a mast arm, bus cables from a finned transformer. There is
// no air to carry the heat off, so the pot's jacket is piped to a bank of tall radiator panels behind it, each with
// its hot channel showing. The pot pours forward over its lip into a row of moulds on a casting bed; pigs of grey
// nickel-iron are stacked crosswise beside it. Slag leaves by a launder off the pot's far side to a heap of black
// glass. A furnaceman's stand under a yellow canopy holds the tilt and the arc.
//
// Sizes are real: the pot 3.4 m across and 2.5 m deep, an electrode 24 cm through, a mould 95 cm long, a pig 90 cm
// and 30 kg, the belt 70 cm wide rising at 33°, a radiator panel 1.2 m by 3.6 m, a sack 66 cm long.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import { band, box, cylinder, hose, hull, lathe, ram, ring, ringSites, rod, roundedBox, sphere, strut, studs } from "../machines/kit/geometry";
import { SOLID } from "../../src/shared/terrain";
import type { Piece } from "./yard";

const TAU = Math.PI * 2, DEGREES = 180 / Math.PI;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A lump `size` across at `at`, squashed and turned its own way: ore, slag, a clod. */
export function lump(at: Vec3, size: number, random: () => number, squash = 0.7): Manifold {
  return manifold().Manifold.sphere(1, 6).scale([size * (0.8 + random() * 0.5), size * squash * (0.7 + random() * 0.5), size * (0.8 + random() * 0.5)])
    .rotate([random() * 40 - 20, random() * 360, random() * 40 - 20]).translate(at);
}

/** A hooded work lamp on a post `tall` metres high, looking down this frame's +x side: a real light on what it stands over. */
export function workLamp(p: Piece, tall = 3.4): void {
  p.add("footing", () => box([0.5, 0.3, 0.5], 0.04, [0, 0, 0]));
  p.add("frame", () => [rod([0, 0.1, 0], [0, tall, 0], 0.045, 8), hose([[0, tall, 0], [0.25, tall + 0.3, 0], [0.75, tall + 0.3, 0]], 0.035, 6),
    lathe([[0, 0.24], [0.36, 0], [0.38, 0.03], [0.08, 0.28], [0, 0.28]], [0.75, tall + 0.04, 0], "y", 12), box([0.16, 0.26, 0.12], 0.02, [0.06, 1.3, 0])]);
  p.add("lamp", () => cylinder(0.22, 0.03, 0.008, [0.75, tall + 0.07, 0], "y", 10));
  p.add("amber", () => sphere(0.03, [0.15, 1.32, 0], 6));
  p.solid([-0.12, -1, -0.12], [0.12, tall, 0.12], SOLID.post);
}

/**
 * A pallet of ore sacks, each with the smelter's tag: six sacks in two courses on a board pallet, the tags' trim
 * colour big enough to read from where a captain stands.
 */
export function sackPallet(p: Piece, key: string): void {
  const random = rng(`works:pallet:${key}`);
  const sacks: Vec3[] = [[-0.36, 0.33, -0.26], [0.36, 0.33, -0.26], [-0.36, 0.33, 0.26], [0.36, 0.33, 0.26], [0, 0.66, 0], [-0.3, 0.64, 0.3]];
  p.add("wood", () => [box([1.4, 0.04, 1.1], 0.008, [0, 0.12, 0]), ...[-0.55, 0, 0.55].map(x => box([0.1, 0.1, 1.1], 0.01, [x, 0.05, 0]))]);
  p.add("sack", () => sacks.map(([x, y, z]) => roundedBox([0.66, 0.38, 0.48], 0.1, [x, y, z], 5).rotate([0, random() * 40 - 20, 0])));
  p.add("trim", () => sacks.map(([x, y, z]) => box([0.18, 0.012, 0.22], 0.003, [x + 0.08, y + 0.195, z])));
  p.solid([-0.75, -1, -0.6], [0.75, 1.1, 0.6], SOLID.top);
}

/**
 * The scale ore is bought on, its ramp toward this frame's -x and its dial post at +x: a chequered steel platform on a
 * low frame over four load cells, a ramp plate onto it, the dial on its post with a brass bezel, and the tag reader on
 * a neck beside it, a hooded lens over a slot with an amber light.
 */
export function scale(p: Piece): void {
  const W = 2.2, H = 0.2;
  p.add("footing", () => box([W + 0.5, 0.2, W + 0.5], 0.03, [0, -0.02, 0]));
  p.add("frame", () => [box([W, 0.12, W], 0.02, [0, H - 0.08, 0]), ...[-1, 1].flatMap(sx => [-1, 1].map(sz => cylinder(0.12, 0.14, 0.02, [sx * (W / 2 - 0.25), 0.1, sz * (W / 2 - 0.25)], "y", 10))),
    // The dial's post, braced, and the reader's neck.
    strut([W / 2 + 0.35, 0, 0], [W / 2 + 0.35, 1.75, 0], [0.12, 0.12], 0.02), strut([W / 2 + 0.35, 0.9, 0], [W / 2 + 0.05, 0.2, 0], [0.05, 0.05], 0.01),
    cylinder(0.36, 0.14, 0.03, [W / 2 + 0.3, 1.75, 0], "x", 20),
    hose([[W / 2 + 0.35, 0.1, 0.7], [W / 2 + 0.35, 1.0, 0.7], [W / 2 + 0.2, 1.3, 0.7], [W / 2 - 0.05, 1.32, 0.7]], 0.035, 6),
    lathe([[0, 0], [0.13, 0], [0.16, 0.2], [0, 0.2]], [W / 2 - 0.05, 1.32, 0.7], "-x", 12)]);
  // The deck: plate ruled in a chequer of raised bars, and the ramp down to the ground.
  p.add("steel", () => [box([W - 0.06, 0.03, W - 0.06], 0.008, [0, H, 0]),
    ...Array.from({ length: 9 }, (_, k) => box([W - 0.2, 0.012, 0.03], 0.004, [0, H + 0.02, -W / 2 + 0.22 + k * 0.22])),
    hull([[-W / 2, H + 0.01, -W / 2 + 0.1], [-W / 2, H + 0.01, W / 2 - 0.1], [-W / 2 - 0.7, p.ground(-W / 2 - 0.7, 0) + 0.02, -W / 2 + 0.1], [-W / 2 - 0.7, p.ground(-W / 2 - 0.7, 0) + 0.02, W / 2 - 0.1],
      [-W / 2, H - 0.03, -W / 2 + 0.1], [-W / 2, H - 0.03, W / 2 - 0.1]])]);
  p.add("trim", () => [-1, 1].map(sz => box([W, 0.035, 0.1], 0.006, [0, H + 0.005, sz * (W / 2 - 0.05)])));
  p.add("brass", () => [band(0.33, 0.03, [W / 2 + 0.22, 1.75, 0], "x", 20), rod([W / 2 + 0.2, 1.75, 0], [W / 2 + 0.2, 1.98, 0.1], 0.012, 4)]);
  p.add("readout", () => [cylinder(0.3, 0.02, 0.005, [W / 2 + 0.225, 1.75, 0], "x", 20), cylinder(0.07, 0.02, 0.005, [W / 2 - 0.06, 1.42, 0.7], "x", 10)]);
  p.add("amber", () => sphere(0.035, [W / 2 + 0.2, 1.52, 0.7], 6));
  p.solid([-W / 2, -1, -W / 2], [W / 2, H + 0.02, W / 2], SOLID.top);
  p.solid([W / 2 + 0.2, -1, -0.2], [W / 2 + 0.5, 2.1, 0.2], SOLID.top);
  p.solid([W / 2 + 0.2, -1, 0.6], [W / 2 + 0.5, 1.5, 0.8], SOLID.top);
}

/** The smelter's sizes, metres: the pot, its trunnion axle's height, the belt's foot and head, the bank and the bed. */
const SMELTER = {
  pot: { radius: 1.7, foot: 0.85, rim: 3.25, axle: 2.15, pedestal: 2.25 },
  belt: { foot: [-8.2, 0.75] as const, head: [-1.9, 4.85] as const, wide: 0.7 },
  bank: { z: 4.7, from: -2.8, panels: 5, pitch: 1.5, wide: 1.2, tall: 3.6, foot: 0.8 },
  bed: { z: -3.3, from: -2.4, moulds: 7, pitch: 0.82, top: 0.5 },
} as const;

/**
 * The smelter, its line along this frame's x: the tipping grate and the belt's foot at -x, the furnace at the origin,
 * the slag's launder and heap at +x; the casting bed and the furnaceman's stand on its -z side, where a captain walks
 * up to it, the radiator bank and the transformer behind it at +z. `key` seeds its ore, pigs and slag.
 */
export function smelter(p: Piece, key: string): void {
  const { Manifold } = manifold(), random = rng(`works:smelter:${key}`), { pot, belt, bank, bed } = SMELTER, R = pot.radius;

  // ---- the furnace: a pot on trunnions between two pedestals ----
  // The pot: a dished foot, a straight wall, a shoulder in to its rim; hooped, its plates' laps riveted.
  p.add("scorched", () => lathe([[0, pot.foot], [0.9, pot.foot], [1.45, pot.foot + 0.3], [R, pot.foot + 0.85], [R, pot.rim - 0.3], [R - 0.14, pot.rim], [0, pot.rim]], [0, 0, 0], "y", 36));
  p.add("frame", () => [...[pot.foot + 0.95, pot.axle, pot.rim - 0.38].map(y => ring(R - 0.03, R + 0.09, 0.22, 0.03, [0, y, 0], "y", 36)),
    // The trunnions' bosses on the pot, and each pedestal: two legs to a bearing block, tied at the foot.
    ...[-1, 1].flatMap(side => [
      cylinder(0.5, 0.36, 0.05, [side * (R + 0.14), pot.axle, 0], "x", 18),
      strut([side * pot.pedestal, 0, -1.05], [side * pot.pedestal, pot.axle - 0.1, -0.2], [0.24, 0.3], 0.04), strut([side * pot.pedestal, 0, 1.05], [side * pot.pedestal, pot.axle - 0.1, 0.2], [0.24, 0.3], 0.04),
      box([0.4, 0.62, 0.9], 0.06, [side * pot.pedestal, pot.axle, 0]), strut([side * pot.pedestal, 0.3, -0.95], [side * pot.pedestal, 0.3, 0.95], [0.16, 0.16], 0.03),
    ])]);
  p.add("steel", () => [...[pot.foot + 0.95, pot.axle, pot.rim - 0.38].map(y => studs(ringSites(R + 0.09, 28, [0, y, 0], "y", "out"), 0.1, 0.035)),
    ...[-1, 1].flatMap(side => [cylinder(0.2, 0.9, 0.03, [side * (R + 0.35), pot.axle, 0], "x", 14), studs(ringSites(0.38, 8, [side * (pot.pedestal + 0.2), pot.axle, 0], "x", side as 1 | -1), 0.08, 0.03)]),
    studs(Array.from({ length: 14 }, (_, k) => ({ at: [Math.sin(0.7) * (R + 0.005), pot.foot + 1.2 + k * 0.1, Math.cos(0.7) * (R + 0.005)] as Vec3, normal: [Math.sin(0.7), 0, Math.cos(0.7)] as Vec3 })), 0.07, 0.02, "rivet")]);
  p.add("footing", () => [-1, 1].map(side => box([0.9, 0.3, 2.8], 0.05, [side * pot.pedestal, 0, 0])));
  // The tilt ram behind, from a pad on the ground to a lug under the pot's back.
  const tilt = ram([0.95, 0.2, 2.05], [0.95, pot.foot + 0.75, 1.52], 0.11);
  p.add("frame", () => [tilt.barrel, box([0.5, 0.2, 0.5], 0.03, [0.95, 0.1, 2.05]), box([0.26, 0.26, 0.3], 0.03, [0.95, pot.foot + 0.78, 1.6])]);
  p.add("chrome", () => tilt.rod);
  // Its roof: a ringed lid, three ports with collars, the charge door by the belt's chute; the arc's light in the gap
  // under the lid and round each electrode.
  p.add("frame", () => [lathe([[0, pot.rim + 0.04], [R - 0.2, pot.rim + 0.04], [R - 0.3, pot.rim + 0.3], [0.5, pot.rim + 0.46], [0, pot.rim + 0.46]], [0, 0, 0], "y", 36),
    ...[0, 1, 2].map(k => { const a = k * TAU / 3 + 0.5; return ring(0.15, 0.27, 0.2, 0.03, [Math.cos(a) * 0.5, pot.rim + 0.5, Math.sin(a) * 0.5], "y", 12); }),
    box([0.75, 0.3, 0.75], 0.04, [-0.95, pot.rim + 0.42, 0])]);
  p.add("furnace", () => [ring(R - 0.28, R - 0.16, 0.05, 0.01, [0, pot.rim + 0.02, 0], "y", 36),
    ...[0, 1, 2].map(k => { const a = k * TAU / 3 + 0.5; return cylinder(0.15, 0.06, 0.01, [Math.cos(a) * 0.5, pot.rim + 0.58, Math.sin(a) * 0.5], "y", 12); })]);
  // The electrodes, their clamps and the arm that holds them, on its mast behind the pot.
  const mast: Vec3 = [0, 0, 2.9], arm = pot.rim + 2.5;
  p.add("rubber", () => [0, 1, 2].map(k => { const a = k * TAU / 3 + 0.5; return cylinder(0.12, 2.3, 0.02, [Math.cos(a) * 0.5, pot.rim + 1.5, Math.sin(a) * 0.5], "y", 10); }));
  p.add("brass", () => [0, 1, 2].map(k => { const a = k * TAU / 3 + 0.5; return box([0.36, 0.22, 0.36], 0.04, [Math.cos(a) * 0.5, arm - 0.1, Math.sin(a) * 0.5]); }));
  p.add("frame", () => [strut([mast[0], 0, mast[2]], [mast[0], arm + 0.5, mast[2]], [0.36, 0.36], 0.05), strut([mast[0], arm, mast[2]], [0, arm, -0.3], [0.26, 0.3], 0.04),
    strut([mast[0], arm - 1.5, mast[2] - 0.1], [0, arm - 0.1, 1.2], [0.1, 0.1], 0.02), box([1.3, 0.14, 1.3], 0.03, [0, arm + 0.1, 0.05])]);
  p.add("footing", () => box([1.1, 0.36, 1.1], 0.05, [mast[0], 0, mast[2]]));
  // The pouring lip toward -z, a trough standing off the rim, hot along its floor.
  p.add("scorched", () => hull([[-0.34, pot.rim - 0.5, -R + 0.1], [0.34, pot.rim - 0.5, -R + 0.1], [-0.34, pot.rim - 0.14, -R + 0.1], [0.34, pot.rim - 0.14, -R + 0.1],
    [-0.2, pot.rim - 0.72, -R - 0.85], [0.2, pot.rim - 0.72, -R - 0.85], [-0.24, pot.rim - 0.5, -R - 0.85], [0.24, pot.rim - 0.5, -R - 0.85]]));
  p.add("moltenDim", () => hull([[-0.2, pot.rim - 0.3, -R + 0.05], [0.2, pot.rim - 0.3, -R + 0.05], [-0.13, pot.rim - 0.49, -R - 0.86], [0.13, pot.rim - 0.49, -R - 0.86],
    [-0.2, pot.rim - 0.34, -R + 0.05], [0.2, pot.rim - 0.34, -R + 0.05], [-0.13, pot.rim - 0.53, -R - 0.86], [0.13, pot.rim - 0.53, -R - 0.86]]));
  // What it weighs is marked on it: the dress's band round its waist, and a hazard plate barred black on each
  // pedestal's front leg, lying on the leg's lean.
  const lean = Math.atan2(0.85, pot.axle - 0.1), up: Vec3 = [0, Math.cos(lean), Math.sin(lean)], out: Vec3 = [0, Math.sin(lean), -Math.cos(lean)];
  const onLeg = (side: number, along: number, proud: number): Vec3 => [side * pot.pedestal, 1.0 + up[1] * along + out[1] * proud, -0.635 + up[2] * along + out[2] * proud];
  p.add("trim", () => [ring(R - 0.02, R + 0.016, 0.34, 0.012, [0, pot.axle + 0.5, 0], "y", 36),
    ...[-1, 1].map(side => box([0.2, 1.0, 0.02], 0.006, [0, 0, 0]).rotate([lean * DEGREES, 0, 0]).translate(onLeg(side, 0, 0.13)))]);
  p.add("rubber", () => [-1, 1].flatMap(side => [-0.36, -0.12, 0.12, 0.36].map(along =>
    box([0.25, 0.075, 0.024], 0.006, [0, 0, 0]).rotate([0, 0, 32]).rotate([lean * DEGREES, 0, 0]).translate(onLeg(side, along, 0.136)))));

  // ---- the belt: tipping grate, cleated belt on a truss, head chute into the charge door ----
  const [fx, fy] = belt.foot, [hx, hy] = belt.head, run = Math.hypot(hx - fx, hy - fy), pitch = Math.atan2(hy - fy, hx - fx);
  const on = (t: number, up = 0, z = 0): Vec3 => [fx + (hx - fx) * t - Math.sin(pitch) * up, fy + (hy - fy) * t + Math.cos(pitch) * up, z];
  p.add("frame", () => [...[-1, 1].flatMap(side => [strut(on(0, -0.12, side * 0.45), on(1, -0.12, side * 0.45), [0.08, 0.2], 0.02), strut(on(0, -0.5, side * 0.45), on(1, -0.5, side * 0.45), [0.06, 0.06], 0.012),
      ...Array.from({ length: 8 }, (_, k) => strut(on(k / 8, -0.5, side * 0.45), on((k + 1) / 8, -0.14, side * 0.45), [0.04, 0.04], 0.008))]),
    // Two bents carry it, each a pair of legs splayed across.
    ...[0.42, 0.78].flatMap(t => { const at = on(t, -0.5); return [-1, 1].map(side => strut([at[0], p.ground(at[0], side * 1.0), side * 1.0], [at[0], at[1], side * 0.45], [0.12, 0.12], 0.02)); }),
    ...[0.42, 0.78].map(t => { const at = on(t, -0.5); return strut([at[0], at[1] * 0.45, -0.75], [at[0], at[1] * 0.45, 0.75], [0.06, 0.06], 0.012); }),
    // The head: its drive's housing and the chute down into the charge door.
    box([0.5, 0.5, 0.36], 0.05, on(1, -0.05, 0.72)),
    hull([on(1, 0.25, -0.4), on(1, 0.25, 0.4), on(1, -0.35, -0.4), on(1, -0.35, 0.4), [hx + 0.75, hy + 0.1, -0.36], [hx + 0.75, hy + 0.1, 0.36], [-0.95 - 0.3, pot.rim + 0.6, -0.3], [-0.95 - 0.3, pot.rim + 0.6, 0.3], [-0.95 + 0.3, pot.rim + 0.6, -0.3], [-0.95 + 0.3, pot.rim + 0.6, 0.3]])]);
  p.add("steel", () => [cylinder(0.2, belt.wide + 0.1, 0.02, on(1), "z", 14), cylinder(0.18, belt.wide + 0.1, 0.02, on(0), "z", 14),
    ...Array.from({ length: 11 }, (_, k) => cylinder(0.05, belt.wide + 0.16, 0.01, on((k + 0.5) / 11, 0.1), "z", 6))]);
  p.add("rubber", () => [box([run, 0.03, belt.wide], 0.008, [0, 0, 0]).rotate([0, 0, pitch * DEGREES]).translate(on(0.5, 0.2)),
    box([run, 0.03, belt.wide], 0.008, [0, 0, 0]).rotate([0, 0, pitch * DEGREES]).translate(on(0.5, -0.2)),
    ...Array.from({ length: 12 }, (_, k) => box([0.05, 0.07, belt.wide - 0.08], 0.01, [0, 0, 0]).rotate([0, 0, pitch * DEGREES]).translate(on((k + 0.5) / 12, 0.25)))]);
  p.add("rock", () => Array.from({ length: 16 }, () => { const t = 0.08 + random() * 0.86; return lump(on(t, 0.3, (random() - 0.5) * 0.4), 0.09 + random() * 0.06, random); }));
  // The tipping grate over the belt's foot: a kerbed hopper, bars across its mouth, a step up to it on the camp's side.
  const G = { x: fx - 0.1, top: 1.35, half: 0.95 };
  p.add("frame", () => [hull([[G.x - G.half, G.top, -G.half], [G.x + G.half, G.top, -G.half], [G.x - G.half, G.top, G.half], [G.x + G.half, G.top, G.half],
      [G.x - 0.4, fy + 0.2, -0.38], [G.x + 0.4, fy + 0.2, -0.38], [G.x - 0.4, fy + 0.2, 0.38], [G.x + 0.4, fy + 0.2, 0.38]])
      .subtract(hull([[G.x - G.half + 0.08, G.top + 0.02, -G.half + 0.08], [G.x + G.half - 0.08, G.top + 0.02, -G.half + 0.08], [G.x - G.half + 0.08, G.top + 0.02, G.half - 0.08], [G.x + G.half - 0.08, G.top + 0.02, G.half - 0.08],
        [G.x - 0.34, fy + 0.18, -0.32], [G.x + 0.34, fy + 0.18, -0.32], [G.x - 0.34, fy + 0.18, 0.32], [G.x + 0.34, fy + 0.18, 0.32]])),
    ...[-1, 1].flatMap(sx => [-1, 1].map(sz => strut([G.x + sx * (G.half - 0.06), 0, sz * (G.half - 0.06)], [G.x + sx * (G.half - 0.06), G.top - 0.05, sz * (G.half - 0.06)], [0.1, 0.1], 0.02)))]);
  p.add("steel", () => Array.from({ length: 8 }, (_, k) => rod([G.x - G.half + 0.1, G.top - 0.03, -G.half + 0.18 + k * 0.22], [G.x + G.half - 0.1, G.top - 0.03, -G.half + 0.18 + k * 0.22], 0.025, 5)));
  p.add("trim", () => [-1, 1].map(side => box([2 * G.half + 0.06, 0.1, 0.06], 0.012, [G.x, G.top + 0.02, side * G.half])));
  p.add("steel", () => [box([1.5, 0.05, 0.6], 0.012, [G.x, 0.45, -G.half - 0.34]), box([1.5, 0.05, 0.6], 0.012, [G.x, 0.9, -G.half - 0.05]),
    ...[-0.7, 0.7].flatMap(dx => [strut([G.x + dx, 0, -G.half - 0.6], [G.x + dx, 0.45, -G.half - 0.6], [0.05, 0.05], 0.01), strut([G.x + dx, 0, -G.half - 0.08], [G.x + dx, 0.9, -G.half - 0.08], [0.05, 0.05], 0.01)])]);
  // A slit sack lying on the bars, and ore fallen through and beside them.
  p.add("sack", () => roundedBox([0.66, 0.2, 0.48], 0.08, [0, 0, 0], 5).rotate([0, 24, 0]).translate([G.x - 0.15, G.top + 0.08, 0.2]));
  p.add("rock", () => Array.from({ length: 12 }, () => lump([G.x + (random() - 0.5) * 1.3, G.top + 0.02, (random() - 0.5) * 1.3], 0.08 + random() * 0.06, random)));

  // ---- the heat's way out: the radiator bank behind, piped to the pot's jacket ----
  const bx = (k: number) => bank.from + k * bank.pitch, top = bank.foot + bank.tall;
  p.add("frame", () => [rod([bank.from - 0.5, bank.foot, bank.z], [bx(bank.panels - 1) + 0.5, bank.foot, bank.z], 0.11, 10), rod([bank.from - 0.5, top + 0.1, bank.z], [bx(bank.panels - 1) + 0.5, top + 0.1, bank.z], 0.09, 10),
    ...[bank.from - 0.75, bx(bank.panels - 1) + 0.75].flatMap(x => [strut([x, 0, bank.z], [x, top + 0.3, bank.z], [0.14, 0.14], 0.025), strut([x, 0, bank.z + 1.3], [x, top * 0.62, bank.z + 0.05], [0.08, 0.08], 0.015)]),
    ...Array.from({ length: bank.panels }, (_, k) => box([bank.wide, bank.tall, 0.07], 0.02, [bx(k), bank.foot + bank.tall / 2 + 0.05, bank.z]))]);
  p.add("steel", () => Array.from({ length: bank.panels }, (_, k) => [-1, 1].flatMap(face => Array.from({ length: 7 }, (_, f) =>
    box([0.025, bank.tall - 0.16, 0.1], 0.006, [bx(k) - bank.wide / 2 + 0.12 + f * (bank.wide - 0.24) / 6, bank.foot + bank.tall / 2 + 0.05, bank.z + face * 0.08])))).flat(2));
  p.add("heat", () => Array.from({ length: bank.panels }, (_, k) => [-1, 1].map(face => box([0.05, bank.tall - 0.4, 0.012], 0.004, [bx(k), bank.foot + bank.tall / 2 + 0.05, bank.z + face * 0.042]))).flat());
  p.add("footing", () => [bank.from - 0.75, bx(bank.panels - 1) + 0.75].flatMap(x => [box([0.6, 0.3, 0.6], 0.04, [x, 0, bank.z]), box([0.4, 0.24, 0.4], 0.03, [x, 0, bank.z + 1.3])]));
  p.add("steel", () => [hose([[1.9, bank.foot, bank.z], [1.9, bank.foot, 3.6], [1.9, 1.3, 2.6], [pot.pedestal - 0.1, 1.5, 1.1], [1.25, pot.foot + 0.9, 0.95]], 0.09, 8),
    hose([[2.6, top + 0.1, bank.z], [2.6, top + 0.1, 3.7], [2.6, 2.9, 2.5], [pot.pedestal + 0.05, pot.axle + 0.75, 0.9], [1.3, pot.rim - 0.5, 1.0]], 0.07, 8)]);
  p.add("brass", () => [sphere(0.17, [1.9, bank.foot, 3.9], 10), sphere(0.14, [2.6, top + 0.1, 3.95], 10)]);
  p.add("valve", () => [band(0.17, 0.02, [1.9, bank.foot + 0.34, 3.9], "y", 12), rod([1.9, bank.foot, 3.9], [1.9, bank.foot + 0.34, 3.9], 0.03, 5),
    rod([1.9 - 0.17, bank.foot + 0.34, 3.9], [1.9 + 0.17, bank.foot + 0.34, 3.9], 0.015, 4), rod([1.9, bank.foot + 0.34, 3.9 - 0.17], [1.9, bank.foot + 0.34, 3.9 + 0.17], 0.015, 4)]);

  // ---- the arc's power: a finned transformer, three insulators, bus cables up to the arm ----
  const T: Vec3 = [-3.6, 0, 3.3];
  p.add("footing", () => box([2.2, 0.3, 1.7], 0.05, [T[0], 0, T[2]]));
  p.add("shell", () => [box([1.7, 1.7, 1.2], 0.06, [T[0], 1.1, T[2]]), box([1.1, 0.3, 0.8], 0.04, [T[0], 2.05, T[2]])]);
  p.add("frame", () => [...[-1, 1].flatMap(side => Array.from({ length: 9 }, (_, k) => box([0.04, 1.3, 0.3], 0.01, [T[0] - 0.72 + k * 0.18, 1.1, T[2] + side * 0.72]))),
    box([1.8, 0.1, 1.3], 0.02, [T[0], 0.22, T[2]]), cylinder(0.16, 0.5, 0.03, [T[0] + 0.98, 1.7, T[2]], "x", 12)]);
  p.add("brass", () => [-0.38, 0, 0.38].map(dx => lathe([[0, 0], [0.11, 0], [0.11, 0.06], [0.07, 0.1], [0.11, 0.14], [0.07, 0.2], [0.11, 0.26], [0.07, 0.32], [0.09, 0.4], [0, 0.4]], [T[0] + dx, 2.2, T[2]], "y", 10)));
  p.add("trim", () => box([0.9, 0.5, 0.02], 0.006, [T[0], 1.3, T[2] - 0.61]));
  p.add("rubber", () => [-0.38, 0, 0.38].map((dx, k) => { const a = k * TAU / 3 + 0.5; return hose([[T[0] + dx, 2.6, T[2]], [T[0] + dx * 0.8, arm + 0.6 - k * 0.12, T[2] + 0.1], [mast[0] - 0.3 + k * 0.3, arm + 0.75, mast[2]],
    [Math.cos(a) * 0.5, arm + 0.55, Math.sin(a) * 0.5 + 0.5], [Math.cos(a) * 0.5, arm + 0.02, Math.sin(a) * 0.5]], 0.06, 6); }));

  // ---- the casting bed: moulds in a row under the lip, two just poured, pigs in the rest; the stack beside it ----
  const mx = (k: number) => bed.from + k * bed.pitch, pigAt = (at: Vec3, yaw: number) => hull([[-0.45, 0, -0.13], [0.45, 0, -0.13], [-0.45, 0, 0.13], [0.45, 0, 0.13], [-0.4, 0.15, -0.09], [0.4, 0.15, -0.09], [-0.4, 0.15, 0.09], [0.4, 0.15, 0.09]]).rotate([0, yaw, 0]).translate(at);
  p.add("frame", () => [...[-0.32, 0.32].map(dz => strut([bed.from - 0.6, bed.top - 0.14, bed.z + dz], [mx(bed.moulds - 1) + 0.6, bed.top - 0.14, bed.z + dz], [0.1, 0.14], 0.02)),
    ...Array.from({ length: 4 }, (_, k) => { const x = bed.from - 0.4 + k * (bed.moulds - 1) * bed.pitch / 3 + 0.27 * k; return [-0.32, 0.32].map(dz => strut([x, 0, bed.z + dz], [x, bed.top - 0.2, bed.z + dz], [0.1, 0.1], 0.02)); }).flat(),
    ...Array.from({ length: bed.moulds }, (_, k) => box([0.36, 0.24, 1.02], 0.03, [mx(k), bed.top + 0.04, bed.z]).subtract(box([0.26, 0.2, 0.92], 0.02, [mx(k), bed.top + 0.1, bed.z])))]);
  p.add("molten", () => box([0.25, 0.04, 0.9], 0.008, [mx(3), bed.top + 0.1, bed.z]));
  p.add("moltenDim", () => box([0.25, 0.04, 0.9], 0.008, [mx(2), bed.top + 0.1, bed.z]));
  p.add("pig", () => [...[0, 1, 4, 5].map(k => pigAt([mx(k), bed.top + 0.0, bed.z], 90)),
    // The stack: five layers crosswise, the top one short.
    ...Array.from({ length: 5 }, (_, layer) => Array.from({ length: layer === 4 ? 2 : 3 }, (_, k) =>
      pigAt(layer % 2 ? [4.9, 0.1 + layer * 0.16, bed.z - 0.3 + k * 0.3] : [4.6 + k * 0.3, 0.1 + layer * 0.16, bed.z], layer % 2 ? 0 : 90))).flat()]);
  p.add("wood", () => [-0.3, 0.3].map(dz => box([1.1, 0.1, 0.1], 0.01, [4.9, 0.05, bed.z + dz])));
  workLamp(p.sub([3.0, 0, bed.z - 1.3], Math.PI * 0.75), 3.4);

  // ---- the furnaceman's stand: a railed deck under a canopy, the tilt's levers and the arc's dial ----
  const S: Vec3 = [-3.4, 0.3, -3.1];
  p.add("steel", () => [box([1.9, 0.05, 1.5], 0.012, S), ...Array.from({ length: 6 }, (_, k) => box([1.8, 0.012, 0.03], 0.004, [S[0], S[1] + 0.03, S[2] - 0.6 + k * 0.24])),
    ...[[-0.9, -0.7], [0.9, -0.7], [-0.9, 0.7]].map(([dx, dz]) => rod([S[0] + dx!, S[1], S[2] + dz!], [S[0] + dx!, S[1] + 1.05, S[2] + dz!], 0.025, 6)),
    rod([S[0] - 0.9, S[1] + 1.05, S[2] - 0.7], [S[0] + 0.9, S[1] + 1.05, S[2] - 0.7], 0.025, 6), rod([S[0] - 0.9, S[1] + 1.05, S[2] - 0.7], [S[0] - 0.9, S[1] + 1.05, S[2] + 0.7], 0.025, 6),
    rod([S[0] - 0.9, S[1] + 0.55, S[2] - 0.7], [S[0] + 0.9, S[1] + 0.55, S[2] - 0.7], 0.018, 6), rod([S[0] - 0.9, S[1] + 0.55, S[2] - 0.7], [S[0] - 0.9, S[1] + 0.55, S[2] + 0.7], 0.018, 6)]);
  p.add("frame", () => [...[[-0.85, -0.65], [0.85, -0.65], [-0.85, 0.65], [0.85, 0.65]].flatMap(([dx, dz]) => [strut([S[0] + dx!, 0, S[2] + dz!], [S[0] + dx!, S[1], S[2] + dz!], [0.08, 0.08], 0.015),
      rod([S[0] + dx!, S[1], S[2] + dz!], [S[0] + dx!, 2.75 + (dz! > 0 ? 0.2 : 0), S[2] + dz!], 0.03, 6)])]);
  p.add("trim", () => box([2.3, 0.05, 1.9], 0.012, [0, 0, 0]).rotate([8, 0, 0]).translate([S[0], 2.88, S[2]]));
  p.add("shell", () => [box([0.9, 0.85, 0.4], 0.04, [S[0] + 0.2, S[1] + 0.45, S[2] + 0.45]), box([0.96, 0.08, 0.5], 0.02, [S[0] + 0.2, S[1] + 0.92, S[2] + 0.42], [20, 0, 0])]);
  p.add("readout", () => cylinder(0.13, 0.02, 0.005, [0, 0, 0], "y", 12).rotate([20, 0, 0]).translate([S[0] - 0.02, S[1] + 0.98, S[2] + 0.42]));
  p.add("brass", () => [0.3, 0.42, 0.54].map(dx => rod([S[0] + dx, S[1] + 0.94, S[2] + 0.4], [S[0] + dx, S[1] + 1.14, S[2] + 0.34], 0.016, 5)));

  // ---- the slag's way out: a launder off the pot's far side to the heap ----
  // The heap is what has run off the launder's end and set: tongue over tongue of black glass, each lying on the ground
  // as it falls away from the rise's edge, smaller the farther it ran, with clinker broken off round them. One smooth
  // mound under a scatter of lumps read as a black boulder.
  const L0: Vec3 = [R + 0.05, pot.axle + 0.1, -0.2], L1: Vec3 = [6.2, 1.0, -0.6], spill = rng(`works:smelter:${key}:slag`);
  const tongues = Array.from({ length: 11 }, (_, k) => {
    const t = k / 10;
    return { x: 6.9 + t * 6.4 + (spill() - 0.5) * 0.9, z: -0.6 + (spill() - 0.5) * (3.2 - t * 1.6), rx: 1.7 - t * 0.8 + spill() * 0.5, rz: 1.2 - t * 0.45 + spill() * 0.5, ry: 0.7 - t * 0.42 + spill() * 0.2, phase: spill() * TAU };
  });
  p.add("frame", () => [box([0.3, 0.5, 0.6], 0.05, [R + 0.08, pot.axle + 0.35, -0.2]),
    hull([[L0[0], L0[1], L0[2] - 0.22], [L0[0], L0[1], L0[2] + 0.22], [L0[0], L0[1] - 0.2, L0[2] - 0.14], [L0[0], L0[1] - 0.2, L0[2] + 0.14],
      [L1[0], L1[1], L1[2] - 0.22], [L1[0], L1[1], L1[2] + 0.22], [L1[0], L1[1] - 0.2, L1[2] - 0.14], [L1[0], L1[1] - 0.2, L1[2] + 0.14]]),
    // Its lips, standing proud of its floor either side.
    ...[-1, 1].map(side => strut([L0[0], L0[1] + 0.06, L0[2] + side * 0.21], [L1[0], L1[1] + 0.06, L1[2] + side * 0.21], [0.05, 0.14], 0.012)),
    ...[0.45, 0.92].flatMap(t => { const at = lerp3(L0, L1, t); return [-1, 1].map(side => strut([at[0], p.ground(at[0], at[2] + side * 0.45), at[2] + side * 0.45], [at[0], at[1] - 0.2, at[2] + side * 0.1], [0.08, 0.08], 0.015)); })]);
  p.add("furnace", () => box([0.03, 0.22, 0.3], 0.006, [R + 0.24, pot.axle + 0.32, -0.2]));
  p.add("slag", () => [hull([[L0[0], L0[1] + 0.01, L0[2] - 0.12], [L0[0], L0[1] + 0.01, L0[2] + 0.12], [L1[0], L1[1] + 0.01, L1[2] - 0.12], [L1[0], L1[1] + 0.01, L1[2] + 0.12],
      [L0[0], L0[1] - 0.05, L0[2] - 0.1], [L0[0], L0[1] - 0.05, L0[2] + 0.1], [L1[0], L1[1] - 0.05, L1[2] - 0.1], [L1[0], L1[1] - 0.05, L1[2] + 0.1]]),
    ...tongues.map(({ x, z, rx, ry, rz, phase }) => Manifold.sphere(1, 12).scale([rx, ry, rz]).translate([x, 0, z]).warp(v => {
      // Flat under it, rippled over it as a flow sets, on the ground where it lies.
      v[1] = (v[1] < 0 ? v[1] * 0.3 : v[1] * (1 + 0.16 * Math.sin(v[0] * 4.1 + phase) * Math.cos(v[2] * 3.3 + phase))) + p.ground(v[0], v[2]);
    })),
    ...Array.from({ length: 30 }, () => {
      const tongue = tongues[Math.floor(random() * tongues.length)]!, a = random() * TAU, x = tongue.x + Math.cos(a) * tongue.rx * 1.05, z = tongue.z + Math.sin(a) * tongue.rz * 1.05;
      return Manifold.sphere(1, 4).scale([0.12 + random() * 0.2, 0.08 + random() * 0.12, 0.12 + random() * 0.2]).rotate([random() * 50, random() * 360, random() * 50]).translate([x, p.ground(x, z) + 0.06, z]);
    })]);

  // ---- its solids: stood on, walked round, the belt and the launder walked under ----
  p.solid([-pot.pedestal - 0.45, -1, -1.4], [pot.pedestal + 0.45, pot.rim + 0.46, 1.4], SOLID.top);
  p.relief(-R, -R, R, R, (x, z) => Math.hypot(x, z) <= R ? pot.rim + 0.46 : null, { cell: 0.25 });
  p.solid([mast[0] - 0.3, -1, mast[2] - 0.3], [mast[0] + 0.3, arm + 0.5, mast[2] + 0.3], SOLID.post);
  p.relief(fx, -0.5, hx + 0.3, 0.5, x => fy + (x - fx) * Math.tan(pitch) + 0.3, { cell: 0.5, level: 0.4, thick: 0.9 });
  p.solid([G.x - G.half, -1, -G.half], [G.x + G.half, G.top + 0.05, G.half], SOLID.top);
  p.solid([G.x - 0.75, -1, -G.half - 0.64], [G.x + 0.75, 0.47, -G.half - 0.04], SOLID.top);
  p.solid([bank.from - 0.9, -1, bank.z - 0.2], [bx(bank.panels - 1) + 0.9, top + 0.3, bank.z + 0.2], SOLID.top);
  p.solid([T[0] - 0.9, -1, T[2] - 0.75], [T[0] + 0.9, 2.6, T[2] + 0.75], SOLID.top);
  p.solid([bed.from - 0.65, -1, bed.z - 0.52], [mx(bed.moulds - 1) + 0.65, bed.top + 0.2, bed.z + 0.52], SOLID.top);
  p.solid([4.35, -1, bed.z - 0.5], [5.4, 0.9, bed.z + 0.5], SOLID.top);
  p.solid([S[0] - 0.95, -1, S[2] - 0.75], [S[0] + 0.95, S[1] + 0.03, S[2] + 0.75], SOLID.top);
  p.solid([S[0] - 0.3, -1, S[2] + 0.2], [S[0] + 0.7, S[1] + 1.0, S[2] + 0.7], SOLID.top);
  p.relief(R + 0.2, -0.9, L1[0], 0.3, x => L0[1] + (L1[1] - L0[1]) * (x - L0[0]) / (L1[0] - L0[0]), { cell: 0.5, level: 0.3, thick: 0.3 });
  p.relief(4.8, -3.6, 15.2, 2.4, (x, z) => {
    let top: number | null = null;
    for (const { x: tx, z: tz, rx, ry, rz } of tongues) {
      const d = ((x - tx) / rx) ** 2 + ((z - tz) / rz) ** 2;
      if (d < 1) top = Math.max(top ?? -Infinity, p.ground(x, z) + ry * Math.sqrt(1 - d));
    }
    return top;
  }, { cell: 0.5, level: 0.25 });
}

// ---- the reactor -------------------------------------------------------------------------------------------

/** The reactor's sizes, metres: its shield cap, the mast and its radiator crown, and the berm between it and the camp. */
const REACTOR = {
  cap: { radius: 2.2, kerb: 0.4, crown: 1.25 },
  crown: { foot: 3.5, tall: 2.5, inner: 0.55, outer: 3.2, fins: 8, mast: 7.4 },
  berm: { radius: 5.6, half: 105, tall: 2.1, wide: 1.7 },
} as const;

/**
 * A camp's reactor, its berm toward this frame's +x (the camp's side) and open to -x. The core is in the ground: what
 * shows is its shield cap, a plated dome bolted down to a poured kerb with lifting lugs and a capped fuelling plug, a
 * hazard band round the kerb. There is no air to carry its heat off, so heat pipes run up a mast from the cap to a
 * manifold drum and out into a crown of eight radiator fins standing edge-on round it, each with its hot channel
 * showing; a warning lamp tops the mast. A horseshoe of banked dust held by sacks stands between it and the camp, and
 * its cables cross the bank on a trestle to the switchgear on the camp's side: two cabinets, a meter, and the camp's
 * bus leaving on short posts. `key` seeds the bank's heaps.
 */
export function reactor(p: Piece, key: string): void {
  const { cap, crown, berm } = REACTOR, wave = rng(`works:reactor:${key}`)() * TAU;
  // The cap on its kerb.
  p.add("footing", () => ring(cap.radius - 0.2, cap.radius + 0.55, cap.kerb + 0.6, 0.06, [0, cap.kerb / 2 - 0.3, 0], "y", 40));
  p.add("shell", () => lathe([[0, cap.kerb - 0.05], [cap.radius, cap.kerb - 0.05], [cap.radius, cap.kerb + 0.25], [cap.radius * 0.86, cap.kerb + 0.72], [cap.radius * 0.5, cap.crown + 0.02], [0, cap.crown + 0.12]], [0, 0, 0], "y", 40));
  p.add("frame", () => [ring(cap.radius - 0.06, cap.radius + 0.14, 0.2, 0.03, [0, cap.kerb + 0.08, 0], "y", 40),
    cylinder(0.62, 0.5, 0.05, [0, cap.crown + 0.2, 0], "y", 20),
    // Lifting lugs round the shoulder, and the pipes' collar up the mast.
    ...Array.from({ length: 6 }, (_, k) => box([0.12, 0.3, 0.34], 0.03, [0, cap.kerb + 0.62, cap.radius * 0.9]).rotate([0, k * 60 + 30, 0])),
    cylinder(0.2, crown.mast - cap.crown, 0.03, [0, (crown.mast + cap.crown) / 2, 0], "y", 12),
    cylinder(0.5, 0.5, 0.05, [0, crown.foot - 0.35, 0], "y", 16), cylinder(0.4, 0.3, 0.04, [0, crown.foot + crown.tall + 0.25, 0], "y", 16),
    // Each fin's frame: a rail under it and over it out from the mast, and the hoops that tie their tips.
    ...Array.from({ length: crown.fins }, (_, k) => [crown.foot, crown.foot + crown.tall].map(y => strut([crown.inner - 0.2, y, 0], [crown.outer, y, 0], [0.07, 0.07], 0.012).rotate([0, k * 360 / crown.fins, 0]))).flat(),
    band(crown.outer, 0.03, [0, crown.foot, 0], "y", 32), band(crown.outer, 0.03, [0, crown.foot + crown.tall, 0], "y", 32)]);
  p.add("steel", () => [studs(ringSites(cap.radius + 0.04, 30, [0, cap.kerb + 0.19, 0], "y", 1), 0.11, 0.04), studs(ringSites(0.5, 10, [0, cap.crown + 0.46, 0], "y", 1), 0.08, 0.03),
    ...[0, 1, 2, 3].map(k => { const a = k * TAU / 4 + 0.4, c = Math.cos(a), s = Math.sin(a); return hose([[c * 1.3, cap.kerb + 0.7, s * 1.3], [c * 0.75, cap.crown + 0.5, s * 0.75], [c * 0.34, cap.crown + 1.2, s * 0.34], [c * 0.34, crown.foot - 0.6, s * 0.34]], 0.07, 6); })]);
  p.add("brass", () => [cylinder(0.3, 0.14, 0.03, [0, cap.crown + 0.52, 0.0], "y", 14), ...[0, 1, 2, 3].map(k => { const a = k * TAU / 4 + 0.4; return sphere(0.13, [Math.cos(a) * 1.3, cap.kerb + 0.7, Math.sin(a) * 1.3], 8); })]);
  p.add("trim", () => ring(cap.radius + 0.16, cap.radius + 0.5, 0.05, 0.01, [0, cap.kerb + 0.3, 0], "y", 40));
  p.add("rubber", () => Array.from({ length: 24 }, (_, k) => box([0.1, 0.02, 0.4], 0.004, [0, 0, 0]).rotate([0, 35, 0]).translate([0, cap.kerb + 0.33, cap.radius + 0.33]).rotate([0, k * 15, 0])));
  // The crown: eight fins edge-on round the mast, ribbed, a hot channel down each face.
  p.add("scorched", () => Array.from({ length: crown.fins }, (_, k) => box([crown.outer - crown.inner, crown.tall - 0.1, 0.06], 0.015, [(crown.outer + crown.inner) / 2, crown.foot + crown.tall / 2, 0]).rotate([0, k * 360 / crown.fins, 0])));
  p.add("steel", () => Array.from({ length: crown.fins }, (_, k) => [-1, 1].flatMap(face => Array.from({ length: 6 }, (_, f) =>
    box([0.025, crown.tall - 0.3, 0.09], 0.006, [crown.inner + 0.3 + f * (crown.outer - crown.inner - 0.5) / 5, crown.foot + crown.tall / 2, face * 0.07]).rotate([0, k * 360 / crown.fins, 0])))).flat());
  p.add("heat", () => Array.from({ length: crown.fins }, (_, k) => [-1, 1].map(face => box([crown.outer - crown.inner - 0.4, 0.06, 0.012], 0.004, [(crown.outer + crown.inner) / 2, crown.foot + crown.tall * 0.5, face * 0.038]).rotate([0, k * 360 / crown.fins, 0]))).flat());
  p.add("amber", () => sphere(0.14, [0, crown.mast + 0.12, 0], 8));
  p.add("steel", () => [band(0.17, 0.02, [0, crown.mast + 0.12, 0], "y", 10), rod([0, crown.mast + 0.2, 0], [0, crown.mast + 1.3, 0], 0.014, 4)]);

  // The berm: dust heaped in a horseshoe on the camp's side, its crest rising and falling a little and running down to
  // nothing at its two ends, sacks in two courses round its outer toe. A chain of heaps read as a caterpillar.
  /** How much of its height the bank has at bearing `a` (radians from +x): whole along it, easing to none at its ends. */
  const banked = (a: number) => { const s = Math.min(1, Math.max(0, (berm.half - Math.abs(a * DEGREES)) / 30)); return s * s * (3 - 2 * s) * (1 + 0.1 * Math.sin(a * 4 + wave)); };
  const { radius: BR, wide: BW, tall: BT } = berm;
  p.add("dust", () => lathe([[BR - BW, -0.4], [BR + BW, -0.4], [BR + 0.86 * BW, 0.28 * BT], [BR + 0.6 * BW, 0.66 * BT], [BR + 0.3 * BW, 0.92 * BT], [BR, BT], [BR - 0.3 * BW, 0.92 * BT], [BR - 0.6 * BW, 0.66 * BT], [BR - 0.86 * BW, 0.28 * BT]], [0, 0, 0], "y", 72)
    .warp(v => { const share = banked(Math.atan2(v[2], v[0])); v[1] = (v[1] > 0 ? v[1] * share : v[1]) + p.ground(v[0], v[2]) - (share > 0 ? 0 : 0.6); }));
  p.add("sack", () => [0, 1].flatMap(course => {
    const r = BR + BW * 0.94 - course * 0.14, count = Math.floor(2 * (berm.half - 12) / DEGREES * r / 0.73);
    return Array.from({ length: count }, (_, k) => {
      const a = (-berm.half + 12) / DEGREES + (k + 0.5 + course * 0.5) * 0.73 / r, x = Math.cos(a) * r, z = Math.sin(a) * r;
      return roundedBox([0.7, 0.21, 0.38], 0.085, [0, 0, 0], 4).rotate([0, 90 - a * DEGREES, 0]).translate([x, p.ground(x, z) + 0.1 + course * 0.2, z]);
    });
  }));

  // The cables: out of the cap's junction, over the bank on a trestle, down to the switchgear.
  const J: Vec3 = [1.5, cap.kerb + 0.5, 0.9], over: Vec3 = [berm.radius, berm.tall + 0.75, 1.3], G: Vec3 = [berm.radius + 3.4, 0, 1.6];
  p.add("frame", () => [box([0.5, 0.5, 0.4], 0.05, J), ...[-1, 1].flatMap(side => [strut([over[0] + side * 1.5, p.ground(over[0] + side * 1.5, over[2]) + 0.2, over[2] - 0.5], [over[0], over[1] - 0.1, over[2]], [0.08, 0.08], 0.015),
      strut([over[0] + side * 1.5, p.ground(over[0] + side * 1.5, over[2]) + 0.2, over[2] + 0.5], [over[0], over[1] - 0.1, over[2]], [0.08, 0.08], 0.015)]),
    box([0.5, 0.08, 0.7], 0.02, [over[0], over[1] - 0.06, over[2]])]);
  p.add("rubber", () => [-0.2, 0, 0.2].map(dz => hose([[J[0] + 0.2, J[1], J[2] + dz * 0.6], [J[0] + 1.6, J[1] + 0.9, J[2] + dz], [over[0] - 1.1, over[1] - 0.15, over[2] + dz], [over[0], over[1] + 0.03, over[2] + dz],
    [over[0] + 1.3, over[1] - 0.5, over[2] + dz], [G[0] - 0.2, 2.25, G[2] + dz * 1.4], [G[0] - 0.2, 1.95, G[2] + dz * 1.4]], 0.055, 6)));
  // The switchgear: two cabinets on a plinth, doors to the camp, louvred, a meter between them, the bus leaving on posts.
  p.add("footing", () => box([1.5, 0.3, 3.4], 0.05, [G[0], 0, G[2]]));
  p.add("shell", () => [-0.8, 0.8].map(dz => box([0.9, 1.8, 1.3], 0.05, [G[0], 1.05, G[2] + dz])));
  p.add("trim", () => [-0.8, 0.8].map(dz => box([0.04, 1.5, 1.05], 0.012, [G[0] + 0.46, 1.05, G[2] + dz])));
  p.add("frame", () => [...[-0.8, 0.8].flatMap(dz => [box([1.0, 0.08, 1.4], 0.02, [G[0], 1.99, G[2] + dz]), ...Array.from({ length: 5 }, (_, k) => box([0.03, 0.03, 0.8], 0.008, [G[0] + 0.485, 0.55 + k * 0.08, G[2] + dz]))]),
    box([0.3, 0.5, 0.26], 0.03, [G[0] + 0.3, 1.45, G[2]]), ...[0, 1, 2].map(k => strut([G[0] + 2 + k * 3, 0, G[2]], [G[0] + 2 + k * 3, 1.3, G[2]], [0.1, 0.1], 0.02)),
    ...[0, 1, 2].map(k => box([0.12, 0.08, 0.9], 0.02, [G[0] + 2 + k * 3, 1.32, G[2]]))]);
  p.add("brass", () => [...[-0.8, 0.8].map(dz => box([0.05, 0.16, 0.06], 0.012, [G[0] + 0.5, 1.1, G[2] + dz + 0.4])), band(0.13, 0.02, [G[0] + 0.46, 1.5, G[2]], "x", 12)]);
  p.add("readout", () => cylinder(0.11, 0.02, 0.005, [G[0] + 0.46, 1.5, G[2]], "x", 12));
  p.add("mark", () => [-0.8, 0.8].map(dz => box([0.02, 0.22, 0.22], 0.006, [G[0] + 0.48, 1.55, G[2] + dz])));
  p.add("rubber", () => [-0.3, 0, 0.3].map(dz => hose([[G[0] + 0.3, 1.7, G[2] + dz * 2], [G[0] + 1.2, 1.5, G[2] + dz], [G[0] + 2, 1.4, G[2] + dz], [G[0] + 5, 1.38, G[2] + dz], [G[0] + 8, 1.4, G[2] + dz], [G[0] + 8.6, 0.6, G[2] + dz], [G[0] + 8.9, -0.2, G[2] + dz]], 0.05, 6)));

  p.relief(-cap.radius - 0.55, -cap.radius - 0.55, cap.radius + 0.55, cap.radius + 0.55, (x, z) => { const d = Math.hypot(x, z); return d > cap.radius + 0.55 ? null : d > cap.radius ? cap.kerb : cap.kerb + (cap.crown - cap.kerb + 0.5) * Math.sqrt(Math.max(0, 1 - (d / cap.radius) ** 2)); }, { cell: 0.25, level: 0.1 });
  p.solid([-0.3, -1, -0.3], [0.3, crown.mast, 0.3], SOLID.post);
  p.relief(-crown.outer, -crown.outer, crown.outer, crown.outer, (x, z) => Math.hypot(x, z) <= crown.outer && Math.hypot(x, z) > 0.4 ? crown.foot + crown.tall : null, { cell: 0.5, level: 0.1, thick: crown.tall });
  p.relief(-BR - BW, -BR - BW, BR + BW, BR + BW, (x, z) => {
    const across = (Math.hypot(x, z) - BR) / BW, share = banked(Math.atan2(z, x));
    return Math.abs(across) < 1 && share > 0.08 ? p.ground(x, z) + BT * share * Math.sqrt(1 - across * across) : null;
  }, { cell: 0.5, level: 0.25 });
  p.solid([G[0] - 0.5, -1, G[2] - 1.5], [G[0] + 0.5, 2.05, G[2] + 1.5], SOLID.top);
  for (const k of [0, 1, 2]) p.solid([G[0] + 2 + k * 3 - 0.1, -1, G[2] - 0.45], [G[0] + 2 + k * 3 + 0.1, 1.4, G[2] + 0.45], SOLID.top);
}

// ---- the machine shed ----------------------------------------------------------------------------------------

/** The shed's sizes, metres: its bays along x, its depth, its eave and the rise of its barrel roof. */
const SHED = { bays: 3, bay: 3.4, deep: 6, eave: 3.5, rise: 1.1 } as const;

/**
 * The machine shed, open along this frame's -z side: portal frames carrying a barrel roof of plate, a back wall and
 * two end walls to half their height. Along the back stand the charging bays, each a floor plate, a post with its
 * dial and a cable on its hook, every one empty since the machines walked off. Under the middle hangs the hoist on
 * its rail. At one end is the bench, a vice and a tool board over it; at the other the rack for drill heads, two worn
 * ones left on it; and on a post at the open side's corner the roster board, rows of hooks with a few tags left
 * hanging. A spare track lies against the wall.
 */
export function shed(p: Piece): void {
  const { bays, bay, deep, eave, rise } = SHED, half = bays * bay / 2;
  const frames = Array.from({ length: bays + 1 }, (_, k) => -half + k * bay), back = deep / 2, front = -deep / 2;
  /** The roof's height over z, a flat arc from eave to eave. */
  const roof = (z: number) => eave + rise * (1 - (z / back) ** 2);
  const arc = Array.from({ length: 9 }, (_, k) => front + k * deep / 8);
  p.add("frame", () => [...frames.flatMap(x => [strut([x, 0, front], [x, eave, front], [0.16, 0.16], 0.03), strut([x, 0, back], [x, eave, back], [0.16, 0.16], 0.03),
      ...arc.slice(1).map((z, k) => strut([x, roof(arc[k]!) - 0.08, arc[k]!], [x, roof(z) - 0.08, z], [0.12, 0.14], 0.02)),
      strut([x, eave - 0.9, front], [x, roof(front + 1) - 0.12, front + 1], [0.07, 0.07], 0.012), strut([x, eave - 0.9, back], [x, roof(back - 1) - 0.12, back - 1], [0.07, 0.07], 0.012)]),
    // Purlins along it, the hoist's rail under the ridge, and the wall's rails.
    ...arc.filter((_, k) => k % 2 === 0).map(z => strut([-half, roof(z) - 0.02, z], [half, roof(z) - 0.02, z], [0.07, 0.07], 0.012)),
    strut([-half, eave + 0.2, 0], [half, eave + 0.2, 0], [0.14, 0.2], 0.03), ...[0.35, 1.9].map(y => strut([-half, y, back], [half, y, back], [0.08, 0.08], 0.015))]);
  p.add("footing", () => frames.flatMap(x => [front, back].map(z => box([0.5, 0.3, 0.5], 0.04, [x, 0, z]))));
  // The roof's plate, a strip to each stretch of the arc, lapped, and the back wall, both in the cans' riveted plate;
  // the end walls in the dress's enamel.
  for (const [k, z] of arc.slice(1).entries()) p.plated(() => hull([[-half - 0.3, roof(arc[k]!), arc[k]! - 0.04], [half + 0.3, roof(arc[k]!), arc[k]! - 0.04], [-half - 0.3, roof(z), z + 0.04], [half + 0.3, roof(z), z + 0.04],
    [-half - 0.3, roof(arc[k]!) + 0.035, arc[k]! - 0.04], [half + 0.3, roof(arc[k]!) + 0.035, arc[k]! - 0.04], [-half - 0.3, roof(z) + 0.035, z + 0.04], [half + 0.3, roof(z) + 0.035, z + 0.04]]), at => [at[0] + half + 0.3, at[2] - front]);
  p.plated(() => box([2 * half, eave - 0.25, 0.05], 0.015, [0, (eave + 0.25) / 2, back + 0.06]), at => [at[0] + half, at[1]]);
  p.add("shell", () => [-1, 1].map(side => box([0.05, eave * 0.55, deep - 0.3], 0.015, [side * (half + 0.06), eave * 0.275 + 0.2, 0])));
  p.add("trim", () => [box([2 * half + 0.6, 0.3, 0.04], 0.01, [0, roof(front) - 0.12, front - 0.06]), box([2 * half, 0.16, 0.02], 0.006, [0, 2.6, back + 0.02])]);
  p.add("steel", () => arc.slice(1, -1).map(z => studs(Array.from({ length: Math.round(2 * half / 0.5) }, (_, i) => ({ at: [-half + 0.25 + i * 0.5, roof(z) + 0.035, z] as Vec3, normal: [0, 1, 0] as Vec3 })), 0.06, 0.02, "rivet")));
  // Work lamps under the roof, one a bay: real lights on the bays' floors.
  for (let k = 0; k < bays; k++) {
    const x = -half + (k + 0.5) * bay;
    p.add("frame", () => [rod([x, roof(0.6) - 0.1, 0.6], [x, eave + 0.05, 0.6], 0.02, 5), lathe([[0, 0.22], [0.34, 0], [0.36, 0.03], [0.07, 0.26], [0, 0.26]], [x, eave - 0.2, 0.6], "y", 12)]);
    p.add("lamp", () => cylinder(0.2, 0.03, 0.008, [x, eave - 0.17, 0.6], "y", 10));
  }
  // The hoist: a trolley on the rail, its chain and hook.
  p.add("steel", () => [box([0.4, 0.2, 0.3], 0.03, [0.6, eave + 0.02, 0]), rod([0.6, eave - 0.1, 0], [0.6, 2.2, 0], 0.016, 4), band(0.09, 0.022, [0.6, 2.1, 0], "x", 8)]);

  // The charging bays along the back wall.
  for (let k = 0; k < bays; k++) {
    const x = -half + (k + 0.5) * bay;
    p.add("steel", () => [box([2.2, 0.03, 1.9], 0.008, [x, 0.015, back - 1.4]), ...[-1, 1].map(side => box([0.12, 0.1, 1.9], 0.02, [x + side * 0.95, 0.06, back - 1.4]))]);
    p.add("trim", () => box([2.0, 0.008, 0.12], 0.003, [x, 0.036, back - 2.3]));
    p.add("shell", () => box([0.34, 1.5, 0.3], 0.03, [x + 1.2, 0.85, back - 0.35]));
    p.add("frame", () => [box([0.5, 0.14, 0.44], 0.03, [x + 1.2, 0.07, back - 0.35]), rod([x + 1.2, 1.35, back - 0.5], [x + 1.2, 1.35, back - 0.8], 0.018, 5)]);
    p.add("readout", () => cylinder(0.09, 0.02, 0.005, [x + 1.2, 1.3, back - 0.51], "z", 10));
    p.add("amber", () => sphere(0.03, [x + 1.2, 1.5, back - 0.51], 6));
    p.add("rubber", () => [ring(0.16, 0.2, 0.05, 0.01, [x + 1.2, 1.12, back - 0.78], "z", 10), ring(0.14, 0.18, 0.05, 0.01, [x + 1.2, 1.1, back - 0.84], "z", 10)]);
    p.add("brass", () => box([0.06, 0.16, 0.05], 0.012, [x + 1.2, 0.9, back - 0.82]));
    p.solid([x + 1.0, -1, back - 0.55], [x + 1.4, 1.6, back - 0.15], SOLID.top);
  }
  // The bench at the -x end: a top on trestle legs, a vice, a drill head on its side, the tool board on the end wall.
  const B: Vec3 = [-half + 0.75, 0.9, -0.6];
  p.add("wood", () => box([1.0, 0.07, 2.4], 0.012, B));
  p.add("frame", () => [...[-1, 1].flatMap(side => [strut([B[0] - 0.4, 0, B[2] + side * 1.05], [B[0] - 0.4, 0.86, B[2] + side * 1.05], [0.07, 0.07], 0.012), strut([B[0] + 0.4, 0, B[2] + side * 1.05], [B[0] + 0.4, 0.86, B[2] + side * 1.05], [0.07, 0.07], 0.012)]),
    box([0.8, 0.05, 2.1], 0.01, [B[0], 0.3, B[2]]), box([0.04, 1.2, 2.2], 0.01, [-half + 0.14, 1.9, B[2]])]);
  p.add("steel", () => [box([0.22, 0.2, 0.3], 0.03, [B[0] + 0.2, 1.04, B[2] - 0.8]), box([0.1, 0.16, 0.34], 0.02, [B[0] + 0.2, 1.1, B[2] - 0.55]), rod([B[0] + 0.2, 1.06, B[2] - 0.5], [B[0] + 0.2, 1.06, B[2] - 0.3], 0.014, 5),
    // Tools hung on the board: spanners and a bar.
    ...[0, 1, 2, 3].map(k => box([0.02, 0.5 - k * 0.07, 0.07], 0.006, [-half + 0.18, 2.05 - k * 0.02, B[2] - 0.7 + k * 0.25])), box([0.02, 0.06, 0.9], 0.006, [-half + 0.18, 1.5, B[2] + 0.4])]);
  /**
   * A drill head lying at `at`, turned by `turn`: a stepped steel cone 48 cm across its gauge, a row of carbide buttons
   * round each step, and its threaded shank under a collar in the dress's colour.
   */
  const heads = [{ at: [B[0] - 0.05, 1.07, B[2] + 0.5] as Vec3, turn: [0, 0, 82] as Vec3 }, { at: [half - 1.22, 1.26, -1.2] as Vec3, turn: [0, 0, 80] as Vec3 }, { at: [half - 1.22, 0.66, -0.13] as Vec3, turn: [0, 0, 80] as Vec3 }];
  const headed = (make: () => Manifold[]) => heads.flatMap(({ at, turn }) => make().map(shape => shape.rotate(turn).translate(at)));
  p.add("steel", () => headed(() => [lathe([[0, 0], [0.24, 0], [0.24, 0.12], [0.19, 0.2], [0.19, 0.3], [0.13, 0.38], [0.13, 0.46], [0.05, 0.56], [0, 0.56]], [0, 0, 0], "y", 12)]));
  p.add("brass", () => headed(() => [studs(ringSites(0.215, 9, [0, 0.16, 0], "y", "out"), 0.07, 0.03, "rivet"), studs(ringSites(0.16, 7, [0, 0.34, 0], "y", "out", 0.4), 0.06, 0.03, "rivet"), studs(ringSites(0.09, 4, [0, 0.51, 0], "y", "out"), 0.05, 0.03, "rivet")]));
  p.add("trim", () => headed(() => [cylinder(0.15, 0.06, 0.012, [0, -0.03, 0], "y", 12)]));
  p.add("frame", () => headed(() => [cylinder(0.1, 0.24, 0.02, [0, -0.17, 0], "y", 10)]));
  p.solid([B[0] - 0.5, -1, B[2] - 1.2], [B[0] + 0.5, 0.95, B[2] + 1.2], SOLID.top);
  // The rack for drill heads at the +x end: an A-frame with pegs, two heads on it.
  const K: Vec3 = [half - 0.8, 0, -0.4];
  p.add("frame", () => [...[-1, 1].flatMap(side => [strut([K[0] - 0.45, 0, K[2] + side * 1.2], [K[0], 1.8, K[2] + side * 1.2], [0.07, 0.07], 0.012), strut([K[0] + 0.45, 0, K[2] + side * 1.2], [K[0], 1.8, K[2] + side * 1.2], [0.07, 0.07], 0.012)]),
    ...[0.6, 1.2, 1.75].map(y => strut([K[0], y, K[2] - 1.2], [K[0], y, K[2] + 1.2], [0.06, 0.06], 0.01)),
    ...[0.6, 1.2].flatMap(y => [-0.8, -0.27, 0.27, 0.8].map(dz => rod([K[0], y, K[2] + dz], [K[0] - 0.42, y + 0.06, K[2] + dz], 0.022, 5)))]);
  p.solid([K[0] - 0.5, -1, K[2] - 1.25], [K[0] + 0.5, 1.8, K[2] + 1.25], SOLID.top);
  // The roster board on its post by the open side's -x corner: a hook to a machine, a tag on the few still answering.
  const Q: Vec3 = [-half - 1.3, 0, front - 0.6];
  p.add("frame", () => [strut([Q[0] - 0.55, 0, Q[2]], [Q[0] - 0.55, 2.2, Q[2]], [0.08, 0.08], 0.015), strut([Q[0] + 0.55, 0, Q[2]], [Q[0] + 0.55, 2.2, Q[2]], [0.08, 0.08], 0.015),
    box([1.3, 1.0, 0.05], 0.015, [Q[0], 1.65, Q[2]]), box([1.4, 0.07, 0.3], 0.015, [Q[0], 2.24, Q[2] - 0.08])]);
  p.add("steel", () => Array.from({ length: 4 }, (_, row) => Array.from({ length: 6 }, (_, col) => rod([Q[0] - 0.5 + col * 0.2, 2.0 - row * 0.23, Q[2] - 0.03], [Q[0] - 0.5 + col * 0.2, 2.0 - row * 0.23, Q[2] - 0.08], 0.008, 4))).flat());
  p.add("trim", () => [[0, 1], [0, 4], [1, 2], [2, 0], [3, 3], [3, 5]].map(([row, col]) => box([0.09, 0.14, 0.008], 0.003, [Q[0] - 0.5 + col! * 0.2, 1.92 - row! * 0.23, Q[2] - 0.075])));
  p.solid([Q[0] - 0.65, -1, Q[2] - 0.1], [Q[0] + 0.65, 2.3, Q[2] + 0.1], SOLID.top);
  // A spare track against the end wall, and drums of oil.
  p.add("rubber", () => hull([[half - 0.25, 0.02, 1.2], [half - 0.25, 0.02, 2.5], [half - 0.6, 0.55, 1.2], [half - 0.6, 0.55, 2.5], [half - 0.12, 0.3, 1.1], [half - 0.12, 0.3, 2.6]]).subtract(hull([[half - 0.3, 0.12, 1.3], [half - 0.3, 0.12, 2.4], [half - 0.55, 0.45, 1.3], [half - 0.55, 0.45, 2.4], [half, 0.3, 1.25], [half - 1, 0.3, 2.45]])));
  for (const frame of frames) for (const z of [front, back]) p.solid([frame - 0.1, -1, z - 0.1], [frame + 0.1, eave, z + 0.1], SOLID.post);
  p.solid([-half, -1, back], [half, eave, back + 0.12], SOLID.wall);
  for (const side of [-1, 1]) p.solid([side * (half + 0.06) - 0.06, -1, -back + 0.15], [side * (half + 0.06) + 0.06, eave * 0.55 + 0.2, back], SOLID.wall);
  p.relief(-half - 0.3, front, half + 0.3, back, (_, z) => roof(z) + 0.04, { cell: 0.5, level: 0.15, thick: 0.25 });
}

// ---- the lamp line's stores ------------------------------------------------------------------------------------

/** A lamp post's sizes, metres: its base cabinet, its tube and where its lantern hangs. */
export const LAMP_POST = { base: 0.95, tall: 4.6, reach: 0.7 } as const;

/**
 * A company lamp post, its charge port and its lantern toward this frame's +x: a banded base cabinet holding its
 * cell, a hinged port door at a hand's height with a dial beside it, a tapered tube with step pegs, a swan neck, and a
 * caged lantern under a hood. `lit`: its lantern is a lamp, lighting the ground under it; else it is dead, its glass
 * dark and its dial out, waiting for a charge.
 */
export function lampPost(p: Piece, lit: boolean): void {
  const { base, tall, reach } = LAMP_POST;
  p.add("footing", () => box([0.7, 0.3, 0.7], 0.05, [0, 0, 0]));
  p.add("shell", () => box([0.42, base, 0.42], 0.04, [0, base / 2 + 0.1, 0]));
  p.add("trim", () => [box([0.44, 0.14, 0.44], 0.02, [0, base - 0.02, 0]), box([0.03, 0.3, 0.24], 0.01, [0.21, 0.55, 0])]);
  p.add("frame", () => [box([0.5, 0.06, 0.5], 0.015, [0, base + 0.12, 0]), lathe([[0, 0], [0.085, 0], [0.06, tall - base], [0, tall - base]], [0, base + 0.1, 0], "y", 10),
    ...Array.from({ length: 5 }, (_, k) => rod([0, 2.0 + k * 0.45, 0], [0, 2.0 + k * 0.45, (k % 2 ? 1 : -1) * 0.26], 0.016, 5)),
    hose([[0, tall, 0], [0.1, tall + 0.35, 0], [0.45, tall + 0.45, 0], [reach, tall + 0.3, 0]], 0.035, 6),
    lathe([[0, 0.2], [0.3, 0], [0.32, 0.03], [0.07, 0.25], [0, 0.25]], [reach, tall + 0.02, 0], "y", 12)]);
  p.add("steel", () => [...[0, 1, 2, 3].map(k => { const a = k * TAU / 4 + 0.6; return rod([reach + Math.cos(a) * 0.15, tall + 0.04, Math.sin(a) * 0.15], [reach + Math.cos(a) * 0.12, tall - 0.3, Math.sin(a) * 0.12], 0.008, 4); }),
    band(0.125, 0.012, [reach, tall - 0.3, 0], "y", 10), box([0.02, 0.05, 0.05], 0.006, [0.23, 0.68, 0.08])]);
  p.add("brass", () => band(0.07, 0.014, [0.215, 0.82, -0.1], "x", 10));
  if (lit) {
    p.add("lamp", () => cylinder(0.11, 0.24, 0.02, [reach, tall - 0.14, 0], "y", 10));
    p.add("readout", () => cylinder(0.055, 0.014, 0.004, [0.218, 0.82, -0.1], "x", 10));
  } else {
    p.add("glass", () => cylinder(0.11, 0.24, 0.02, [reach, tall - 0.14, 0], "y", 10));
    p.add("rubber", () => cylinder(0.055, 0.014, 0.004, [0.218, 0.82, -0.1], "x", 10));
  }
  p.solid([-0.24, -1, -0.24], [0.24, base + 0.15, 0.24], SOLID.top);
  p.solid([-0.09, base, -0.09], [0.09, tall, 0.09], SOLID.post);
}

/**
 * The electrician's stores: spare lamp posts laid across two trestles, their lanterns off and crated, a cable drum's
 * worth of line (build/settlement/line.ts `cableDrum`, set beside it by the camp), and her charger: a hand cart with a
 * cell box, a dial, a coil of cable and two clamps.
 */
export function lampStore(p: Piece): void {
  const { tall } = LAMP_POST;
  p.add("frame", () => [-1.3, 1.3].flatMap(x => [strut([x, 0, -0.75], [x, 0.85, -0.2], [0.07, 0.07], 0.012), strut([x, 0, 0.75], [x, 0.85, 0.2], [0.07, 0.07], 0.012), strut([x, 0.88, -0.85], [x, 0.88, 0.85], [0.09, 0.09], 0.015), strut([x, 0.35, -0.5], [x, 0.35, 0.5], [0.05, 0.05], 0.01)]));
  // Five posts, tube and base, lying side by side, their feet to -x.
  p.add("frame", () => [-0.6, -0.3, 0, 0.3, 0.6].map((z, k) => lathe([[0, 0], [0.085, 0], [0.06, tall - 0.95], [0, tall - 0.95]], [0, 0, 0], "y", 8).rotate([0, 0, -90]).translate([-1.9 + (k % 2) * 0.12, 1.02, z])));
  p.add("shell", () => [-0.6, -0.3, 0, 0.3, 0.6].map((z, k) => box([0.9, 0.26, 0.26], 0.03, [-2.3 + (k % 2) * 0.12, 1.02, z])));
  p.add("trim", () => [-0.6, -0.3, 0, 0.3, 0.6].map((z, k) => box([0.14, 0.275, 0.275], 0.015, [-1.92 + (k % 2) * 0.12, 1.02, z])));
  p.solid([-2.8, -1, -0.85], [1.9, 1.2, 0.85], SOLID.top);
  // The charger cart at its +z side, its handle toward +x.
  const c = p.sub([0.2, 0, 1.9], 0.25);
  c.add("rubber", () => [-1, 1].map(side => band(0.24, 0.07, [-0.25, 0.3, side * 0.42], "z", 14)));
  c.add("steel", () => [...[-1, 1].map(side => cylinder(0.11, 0.1, 0.02, [-0.25, 0.3, side * 0.42], "z", 10)), rod([-0.25, 0.3, -0.42], [-0.25, 0.3, 0.42], 0.03, 6),
    ...[-1, 1].map(side => hose([[0.3, 0.55, side * 0.28], [0.75, 0.75, side * 0.28], [1.0, 1.05, side * 0.28]], 0.022, 5)), rod([1.0, 1.05, -0.28], [1.0, 1.05, 0.28], 0.022, 5),
    rod([0.45, 0.02, 0], [0.45, 0.36, 0], 0.025, 5)]);
  c.add("frame", () => box([1.0, 0.08, 0.7], 0.02, [0, 0.36, 0]));
  c.add("shell", () => box([0.72, 0.5, 0.56], 0.04, [-0.05, 0.65, 0]));
  c.add("trim", () => [box([0.76, 0.07, 0.6], 0.02, [-0.05, 0.93, 0]), box([0.02, 0.2, 0.3], 0.006, [0.32, 0.68, 0])]);
  c.add("readout", () => cylinder(0.08, 0.02, 0.005, [0.32, 0.72, -0.16], "x", 10));
  c.add("amber", () => sphere(0.03, [0.32, 0.78, 0.18], 6));
  c.add("rubber", () => [ring(0.17, 0.22, 0.06, 0.01, [-0.05, 1.0, 0], "y", 12), ring(0.15, 0.2, 0.06, 0.01, [-0.05, 1.06, 0.02], "y", 12), hose([[0.1, 1.0, 0.15], [0.4, 0.9, 0.3], [0.5, 0.55, 0.36]], 0.02, 5)]);
  c.add("brass", () => [box([0.05, 0.14, 0.05], 0.012, [0.5, 0.5, 0.36]), box([0.05, 0.14, 0.05], 0.012, [0.12, 1.05, -0.12], [0, 0, 70])]);
  c.solid([-0.5, -1, -0.5], [0.6, 1.1, 0.5], SOLID.top);
}

// ---- the surveyor's corner ------------------------------------------------------------------------------------

/**
 * A survey marker: a stake a metre long with a yellow diamond plate on its head. `at` its foot in this frame, `lean`
 * degrees off upright about z.
 */
function marker(at: Vec3, lean: number, yaw: number): { stake: Manifold; plate: Manifold } {
  const place = (shape: Manifold) => shape.rotate([0, 0, lean]).rotate([0, yaw, 0]).translate(at);
  return { stake: place(rod([0, 0, 0], [0, 1.05, 0], 0.016, 5)), plate: place(box([0.2, 0.2, 0.012], 0.004, [0, 0.98, 0.02], [0, 0, 45])) };
}

/**
 * The surveyor's table and his markers, the table's long side along this frame's x and its lamp at -x: a board on
 * trestles with the crater's chart pinned to it, ruled and flagged, a brass level and a rolled chart on it, a lamp on
 * an arm over it; beside it a rack of survey markers, and claim pegs bundled against it.
 */
export function chartTable(p: Piece): void {
  p.add("wood", () => [box([1.9, 0.05, 1.1], 0.012, [0, 0.92, 0]), ...[-0.75, 0.75].flatMap(x => [strut([x, 0, -0.5], [x, 0.9, -0.25], [0.06, 0.06], 0.01), strut([x, 0, 0.5], [x, 0.9, 0.25], [0.06, 0.06], 0.01), strut([x, 0.4, -0.4], [x, 0.4, 0.4], [0.04, 0.04], 0.008)])]);
  // The chart: pale sheet, its contour rules and the road's line, a few flags pinned where claims stand.
  p.add("canvas", () => box([1.5, 0.008, 0.9], 0.003, [0.1, 0.95, 0]));
  p.add("frame", () => [...[0.14, 0.24, 0.33].map(r => ring(r, r + 0.008, 0.004, 0.001, [0.2, 0.957, 0.05], "y", 20)), box([1.1, 0.004, 0.012], 0.001, [0.1, 0.957, -0.2], [0, 18, 0]), box([0.6, 0.004, 0.012], 0.001, [-0.2, 0.957, 0.25], [0, -30, 0])]);
  p.add("trim", () => [[-0.3, -0.25], [0.5, 0.2], [0.15, -0.05], [-0.1, 0.3]].map(([x, z]) => box([0.05, 0.04, 0.004], 0.001, [x! + 0.025, 1.02, z!])));
  p.add("steel", () => [[-0.3, -0.25], [0.5, 0.2], [0.15, -0.05], [-0.1, 0.3]].map(([x, z]) => rod([x!, 0.955, z!], [x!, 1.04, z!], 0.004, 4)));
  p.add("brass", () => [box([0.34, 0.04, 0.05], 0.01, [0.55, 0.975, -0.38]), cylinder(0.04, 0.05, 0.008, [0.55, 1.005, -0.38], "y", 8), box([0.06, 0.05, 0.06], 0.01, [-0.55, 0.98, 0.42]), box([0.06, 0.05, 0.06], 0.01, [0.8, 0.98, 0.4])]);
  p.add("canvas", () => cylinder(0.045, 0.9, 0.008, [-0.2, 1.0, -0.47], "x", 8));
  // The lamp: a post clamped to the table's end, an arm, a hooded head.
  p.add("frame", () => [rod([-0.92, 0.9, 0.3], [-0.92, 1.75, 0.3], 0.02, 5), hose([[-0.92, 1.75, 0.3], [-0.8, 1.9, 0.25], [-0.45, 1.85, 0.12]], 0.018, 5), lathe([[0, 0.16], [0.2, 0], [0.22, 0.02], [0.05, 0.19], [0, 0.19]], [-0.45, 1.66, 0.12], "y", 10)]);
  p.add("warm", () => cylinder(0.12, 0.02, 0.005, [-0.45, 1.69, 0.12], "y", 10));
  p.solid([-0.95, -1, -0.55], [0.95, 0.98, 0.55], SOLID.top);
  // The rack: two rails on posts, markers leaning in it; pegs bundled on the ground at its foot.
  const rack: Vec3 = [1.9, 0, 0.1], held = [-0.5, -0.3, -0.12, 0.08, 0.3, 0.5].map((z, k) => marker([rack[0] + (k % 2) * 0.05, 0.02, rack[2] + z], -8 - (k % 3) * 3, 90));
  p.add("frame", () => [...[-0.65, 0.65].map(z => strut([rack[0] + 0.12, 0, rack[2] + z], [rack[0] + 0.12, 0.85, rack[2] + z], [0.06, 0.06], 0.01)), ...[0.45, 0.82].map(y => strut([rack[0] + 0.12, y, rack[2] - 0.65], [rack[0] + 0.12, y, rack[2] + 0.65], [0.04, 0.04], 0.008))]);
  p.add("steel", () => [...held.map(({ stake }) => stake), ...Array.from({ length: 7 }, (_, k) => rod([rack[0] + 0.6, 0.05 + (k > 3 ? 0.07 : 0), rack[2] - 0.35 + (k % 4) * 0.07 + (k > 3 ? 0.035 : 0)], [rack[0] + 1.4, 0.05 + (k > 3 ? 0.07 : 0), rack[2] - 0.3 + (k % 4) * 0.07 + (k > 3 ? 0.035 : 0)], 0.03, 5))]);
  p.add("trim", () => [...held.map(({ plate }) => plate), box([0.1, 0.16, 0.34], 0.01, [rack[0] + 1.42, 0.08, rack[2] - 0.2])]);
  p.solid([rack[0] - 0.3, -1, rack[2] - 0.7], [rack[0] + 0.3, 1.1, rack[2] + 0.7], SOLID.top);
}

/**
 * A gate post beside a road: a banded tube on a poured foot, the dress's colour barred black at a hand's height, a
 * caged amber lamp on its head.
 */
export function gatePost(p: Piece): void {
  p.add("footing", () => box([0.6, 0.3, 0.6], 0.05, [0, 0, 0]));
  p.add("frame", () => [cylinder(0.1, 2.6, 0.02, [0, 1.3, 0], "y", 10), cylinder(0.14, 0.1, 0.02, [0, 2.62, 0], "y", 10)]);
  p.add("trim", () => cylinder(0.108, 0.8, 0.01, [0, 1.2, 0], "y", 10));
  p.add("rubber", () => [0.95, 1.2, 1.45].map(y => cylinder(0.112, 0.1, 0.01, [0, y, 0], "y", 10)));
  p.add("steel", () => band(0.13, 0.012, [0, 2.8, 0], "y", 10));
  p.add("amber", () => sphere(0.12, [0, 2.8, 0], 8));
  p.solid([-0.14, -1, -0.14], [0.14, 2.9, 0.14], SOLID.post);
}
