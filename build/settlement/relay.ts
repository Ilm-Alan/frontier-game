// The old shipyard's relay: the mast on the central peak's crag that wakes every machine on Tycho's floor, the breaker
// that feeds it, and the repeaters on the ridges that pass its order down into the low ground.
//
// The brief. The yard ran its port from one mast on the highest rock in the crater: a square lattice tower thirty
// metres tall on a poured footing, tapering from a wide foot to a narrow crown, with a work platform two thirds of the
// way up, three relay dishes on arms looking out over the floor in three directions, a whip aerial on its top and a
// beacon under it that has burned since the power came back. It is the thing a captain sees from the Landing, the pin
// the whole floor is steered by, so it is tall, pale and lit: grey steel with the yard's cyan on its dishes' backs,
// and three amber lamps up its height. At its foot stands the breaker: a steel cabinet as tall as a person on a
// plinth, the main's conduit up into its side and on up a leg of the mast, and on its door one long red-handled lever
// in a slotted quadrant, thrown up while the mast is fed. A repeater is the mast's small cousin: a five-metre pole on
// a footing with one dish looking back at the crag, a cabinet at its foot with a switch lever on its door, and a lamp
// on the cabinet's top. In play the mast reads from anywhere as a thin lit tower on the peak, and up close each of
// the three things a captain works is a cabinet with one bright lever at hand height.
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../core/types";
import { band, box, cylinder, hose, hull, lathe, ring, rod, sphere, strut } from "../machines/kit/geometry";
import { SOLID } from "../../src/shared/terrain";
import type { Piece } from "./yard";

const TAU = Math.PI * 2;
/** A point `t` of the way from `a` to `b`. */
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A relay dish `radius` across its half, its bowl opening along +x from the origin, with its feed and its back ring. */
function relayDish(radius: number): { shell: Manifold; frame: Manifold[]; trim: Manifold } {
  const depth = radius * 0.32;
  const bowl = lathe([[0, 0], [radius * 0.5, depth * 0.25], [radius, depth], [radius, depth + 0.05], [radius * 0.5, depth * 0.25 + 0.05], [0, 0.05]], [0, 0, 0], "x", 24);
  return {
    shell: bowl,
    trim: band(radius * 0.62, 0.05, [depth * 0.3 - 0.04, 0, 0], "x", 20),
    frame: [rod([0.02, 0, 0], [depth + radius * 0.5, 0, 0], 0.03, 6), cylinder(0.09, 0.2, 0.02, [depth + radius * 0.5, 0, 0], "x", 10),
      ...[0, 1, 2].map(k => rod([depth, Math.cos(k * TAU / 3) * radius * 0.92, Math.sin(k * TAU / 3) * radius * 0.92], [depth + radius * 0.5, 0, 0], 0.016, 5))],
  };
}

/** The mast's sizes (m): its height, its legs' half spread at foot and crown, how high its platform stands, and where each dish hangs (its height and the bearing it looks along, degrees from +x toward +z). */
export const RELAY_MAST = { height: 30, foot: 1.5, crown: 0.4, deck: 20, dishes: [[17, 200], [23, 80], [26.5, 320]] as const } as const;

/** The relay mast on `p`, the breaker's side its +x. */
export function relayMast(p: Piece): void {
  const { height, foot, crown, deck, dishes } = RELAY_MAST, base = 0.5, bays = 12;
  const corner = (k: number, y: number): Vec3 => {
    const half = foot + (crown - foot) * (y - base) / (height - base), sx = k % 4 < 2 ? 1 : -1, sz = (k + 1) % 4 < 2 ? 1 : -1;
    return [sx * half, y, sz * half];
  };
  p.add("footing", () => [box([4.2, 0.7, 4.2], 0.08, [0, 0.15, 0]), ...[0, 1, 2, 3].map(k => { const [x, , z] = corner(k, base); return cylinder(0.34, 0.3, 0.04, [x, 0.6, z], "y", 12); })]);
  // From afar the lattice is thinner than a pixel and the mast was gone from the Landing's view: there it is drawn as
  // the solid it outlines, a dark pin on the crag as the plan's mark was.
  p.addFar("frame", () => hull([...[0, 1, 2, 3].map(k => corner(k, base)), ...[0, 1, 2, 3].map(k => corner(k, height))]), 1.2);
  p.add("frame", () => {
    const members: Manifold[] = [0, 1, 2, 3].map(k => strut(corner(k, base), corner(k, height), [0.14, 0.14], 0.02));
    for (let bay = 0; bay < bays; bay++) {
      const low = base + bay * (height - base) / bays, high = base + (bay + 1) * (height - base) / bays;
      for (let k = 0; k < 4; k++) {
        members.push(strut(corner(k, high), corner(k + 1, high), [0.07, 0.07], 0.012));
        members.push((bay + k) % 2 ? strut(corner(k, low), corner(k + 1, high), [0.055, 0.055], 0.01) : strut(corner(k + 1, low), corner(k, high), [0.055, 0.055], 0.01));
      }
    }
    return members;
  });
  // The platform: a deck round the tower on brackets, a rail on posts, and the ladder up a face to it.
  const deckHalf = Math.abs(corner(0, deck)[0]) + 0.9;
  p.add("steel", () => [box([deckHalf * 2, 0.06, deckHalf * 2], 0.02, [0, deck, 0]),
    ...[0, 1, 2, 3].map(k => { const [x, , z] = corner(k, deck - 1.2); return strut([x, deck - 1.2, z], [Math.sign(x) * (deckHalf - 0.1), deck - 0.04, Math.sign(z) * (deckHalf - 0.1)], [0.05, 0.05], 0.01); })]);
  p.add("frame", () => {
    const rail: Manifold[] = [];
    for (let k = 0; k < 4; k++) {
      const a: Vec3 = [(k % 4 < 2 ? 1 : -1) * (deckHalf - 0.06), deck, ((k + 1) % 4 < 2 ? 1 : -1) * (deckHalf - 0.06)], b: Vec3 = [((k + 1) % 4 < 2 ? 1 : -1) * (deckHalf - 0.06), deck, ((k + 2) % 4 < 2 ? 1 : -1) * (deckHalf - 0.06)];
      for (const y of [0.55, 1.05]) rail.push(rod([a[0], deck + y, a[2]], [b[0], deck + y, b[2]], 0.022, 5));
      for (const t of [0, 0.5]) { const at = mix(a, b, t); rail.push(rod(at, [at[0], deck + 1.05, at[2]], 0.025, 5)); }
    }
    // The ladder up the −x face, from the footing to the deck.
    const lean = (y: number) => -(foot + (crown - foot) * (y - base) / (height - base)) - 0.12;
    for (const side of [-0.22, 0.22]) rail.push(rod([lean(base), base + 0.2, side], [lean(deck), deck, side], 0.022, 5));
    for (let y = base + 0.5; y < deck; y += 0.4) rail.push(rod([lean(y), y, -0.22], [lean(y), y, 0.22], 0.014, 4));
    return rail;
  });
  // The dishes on their arms, each looking out along its bearing, the yard's cyan on its back ring.
  for (const [y, bearing] of dishes) {
    const a = bearing * Math.PI / 180, half = foot + (crown - foot) * (y - base) / (height - base), out = half + 1.1, radius = y > 25 ? 0.9 : 1.25;
    const { shell, frame, trim } = relayDish(radius), set = (shape: Manifold) => shape.rotate([0, -bearing, 0]).translate([Math.cos(a) * out, y, Math.sin(a) * out]);
    p.add("shell", () => set(shell));
    p.add("trim", () => set(trim));
    p.add("frame", () => [...frame.map(set), rod([Math.cos(a) * half * 0.6, y, Math.sin(a) * half * 0.6], [Math.cos(a) * out, y, Math.sin(a) * out], 0.05, 6),
      rod([Math.cos(a) * half * 0.6, y - 0.9, Math.sin(a) * half * 0.6], [Math.cos(a) * (out - 0.1), y - 0.1, Math.sin(a) * (out - 0.1)], 0.03, 5)]);
  }
  // The crown: a cap plate, the whip aerial, the beacon under it (as big as the plan's mark's lamp, to be found from
  // the Landing), and two more lamps down the tower.
  p.add("steel", () => [box([crown * 2 + 0.3, 0.08, crown * 2 + 0.3], 0.02, [0, height + 0.04, 0]), rod([0, height, 0], [0, height + 6.5, 0], 0.03, 6), cylinder(0.16, 0.6, 0.03, [0, height + 0.4, 0], "y", 10)]);
  p.add("amber", () => [sphere(0.8, [0, height + 1.5, 0], 14), ...[deck + 1.6, 9].map(y => { const [x, , z] = corner(0, y); return sphere(0.3, [x + 0.32, y, z + 0.32], 10); })]);
  // The main's conduit from the breaker's side up a leg to the deck.
  const beside = (y: number): Vec3 => { const [x, , z] = corner(0, y); return [x + 0.1, y, z + 0.1]; };
  p.add("rubber", () => hose([[3.2, 0.5, 0.4], [2.2, 0.56, 0.9], beside(1.2), beside(8), beside(deck - 0.3)], 0.05, 6));
  // Guys from under the deck to stakes.
  for (const turn of [45, 165, 285]) {
    const a = turn * Math.PI / 180, stake: Vec3 = [Math.cos(a) * 9, 0.1, Math.sin(a) * 9], top: Vec3 = [Math.cos(a) * 0.5, deck - 1, Math.sin(a) * 0.5];
    p.add("steel", () => [rod(stake, top, 0.02, 4), rod(mix(stake, top, 0.04), mix(stake, top, 0.07), 0.05, 6)]);
    p.add("frame", () => strut([stake[0] * 1.02, -0.3, stake[2] * 1.02], mix(stake, top, 0.015), [0.09, 0.09], 0.015));
  }
  p.solid([-foot - 0.3, -1, -foot - 0.3], [foot + 0.3, 6, foot + 0.3], SOLID.post);
}

/** Where a captain's hand works a cabinet's lever, in its own frame: before its +x face (m). */
export const LEVER = { breaker: [0.42, 1.25] as const, repeater: [0.32, 1.0] as const };

/**
 * The mast's breaker, its lever to this frame's +x: a steel cabinet on a plinth, the main up out of the ground into
 * its −z side, a slotted quadrant on its door with one long red-handled lever thrown up, a gauge over it and a lamp on
 * its top.
 */
export function breaker(p: Piece): void {
  p.add("footing", () => box([1.1, 0.3, 1.5], 0.03, [0, 0.05, 0]));
  p.add("steel", () => [box([0.64, 1.5, 1.0], 0.03, [0, 0.95, 0]), box([0.7, 0.06, 1.08], 0.015, [0, 1.73, 0])]);
  p.add("frame", () => [box([0.04, 0.5, 0.2], 0.01, [0.33, 1.25, 0]), ...[-1, 1].map(s => box([0.05, 1.3, 0.05], 0.01, [0.3, 0.95, s * 0.46])),
    rod([0, 0.2, -0.62], [0, 1.2, -0.62], 0.07, 8), box([0.18, 0.18, 0.26], 0.02, [0, 1.2, -0.55])]);
  p.add("rubber", () => hose([[0, 0.22, -0.62], [0.02, 0.1, -0.85], [0.05, 0.02, -1.3], [0.1, -0.15, -1.9]], 0.06, 6));
  // The lever: its pivot low on the quadrant, thrown up and a little out, the red grip at a hand's height.
  p.add("chrome", () => rod([0.36, 1.05, 0], [0.44, 1.4, 0], 0.022, 6));
  p.add("valve", () => [cylinder(0.035, 0.16, 0.012, [0.45, 1.46, 0], "y", 10), sphere(0.04, [0.36, 1.05, 0], 8)]);
  p.add("brass", () => ring(0.1, 0.125, 0.03, 0.006, [0.33, 1.55, 0.26], "x", 16));
  p.add("glass", () => cylinder(0.1, 0.012, 0.002, [0.338, 1.55, 0.26], "x", 16));
  p.add("amber", () => lathe([[0, 0], [0.07, 0], [0.07, 0.07], [0.04, 0.13], [0, 0.14]], [0, 1.76, 0], "y", 10));
  p.solid([-0.36, -1, -0.56], [0.36, 1.8, 0.56], SOLID.top);
}

/**
 * A repeater, its switch to this frame's +x and its dish looking along `look` (degrees from +x toward +z): a pole on a
 * footing, one dish near its top, a cabinet at its foot with a lever on its door, and a lamp on the cabinet.
 */
export function repeater(p: Piece, look: number): void {
  const tall = 5.2, a = look * Math.PI / 180;
  p.add("footing", () => box([1.0, 0.26, 1.2], 0.03, [0, 0.04, 0]));
  p.add("frame", () => [lathe([[0, 0], [0.1, 0], [0.07, tall], [0, tall]], [-0.1, 0.1, 0.36], "y", 10), rod([-0.1, tall + 0.1, 0.36], [-0.1, tall + 1.3, 0.36], 0.015, 5),
    rod([-0.1, tall - 0.5, 0.36], [-0.1 + Math.cos(a) * 0.5, tall - 0.5, 0.36 + Math.sin(a) * 0.5], 0.035, 6)]);
  const { shell, frame, trim } = relayDish(0.55), set = (shape: Manifold) => shape.rotate([0, -look, 0]).translate([-0.1 + Math.cos(a) * 0.5, tall - 0.5, 0.36 + Math.sin(a) * 0.5]);
  p.add("shell", () => set(shell));
  p.add("trim", () => set(trim));
  p.add("frame", () => frame.map(set));
  p.add("steel", () => [box([0.44, 1.1, 0.6], 0.025, [0, 0.72, -0.1]), box([0.5, 0.05, 0.66], 0.012, [0, 1.29, -0.1])]);
  p.add("frame", () => box([0.03, 0.34, 0.14], 0.008, [0.225, 1.0, -0.1]));
  p.add("chrome", () => rod([0.25, 0.88, -0.1], [0.31, 1.12, -0.1], 0.018, 6));
  p.add("valve", () => cylinder(0.03, 0.12, 0.01, [0.32, 1.17, -0.1], "y", 10));
  p.add("rubber", () => hose([[-0.1, 0.5, 0.36], [-0.1, 0.9, 0.2], [0, 1.1, 0.05]], 0.03, 5));
  p.add("amber", () => lathe([[0, 0], [0.05, 0], [0.05, 0.05], [0.03, 0.09], [0, 0.1]], [0, 1.315, -0.1], "y", 10));
  p.solid([-0.25, -1, -0.42], [0.25, 1.35, 0.5], SOLID.top);
}
