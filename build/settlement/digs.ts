// A mining company's diggings: what stands out at the face, away from its camp (build/settlement/works.ts), each built
// as the real thing is (ART: Models) and set down in the company's dress (build/settlement/yard.ts `Dress`).
//
// What Brightline left standing in the Dark. Ore comes off a bench on a cleated belt, a truss on trestles with a drum
// at each end, to where the haulers were loaded; what the borers turned up and nobody wanted lies in heaps of grey
// spoil. Past the benches the company was after ice. A core rig is a skid deck with a three-legged derrick over a
// cased hole, a rotary head on two guide rails halfway down its string where it stopped, a control box, and a rack of
// trays beside it with the cores it pulled: pale blue rods of dirty ice as long as a man is tall, the only colour in
// the bay. The old claim line is a row of steel posts with a wire between them, each carrying the claim's plate where
// a guard has not taken it. Frost lies on the ground where a hole breathed.
//
// Sizes are real: the belt 70 cm wide, a trestle every four metres, a derrick 5.4 m to its crown block, a core 12 cm
// through and 1.5 m long, a claim post chest high, its plate 34 cm by 24.
import { manifold } from "../core/manifold";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import { band, box, cylinder, hose, hull, lathe, ring, rod, strut } from "../machines/kit/geometry";
import { SOLID } from "../../src/shared/terrain";
import { lump } from "./works";
import type { Piece } from "./yard";

const TAU = Math.PI * 2, DEGREES = 180 / Math.PI;
const BELT = { wide: 0.7, foot: 0.7, trestle: 4 } as const;

/**
 * A cleated belt conveyor on a truss, its foot at this frame's origin and its head `run` metres along +x and `rise`
 * above it: trestles down to the ground wherever it stands clear of it, idlers under the belt, a drum at each end,
 * the head's motor and its chute, and ore still riding it. `key` seeds the ore.
 */
export function conveyor(p: Piece, run: number, rise: number, key: string): void {
  const random = rng(`digs:conveyor:${key}`), pitch = Math.atan2(rise, run), length = Math.hypot(run, rise), bays = Math.max(2, Math.round(length / 1.6));
  const on = (t: number, up = 0, z = 0): Vec3 => [run * t - Math.sin(pitch) * up, BELT.foot + rise * t + Math.cos(pitch) * up, z];
  const laid = (size: Vec3, bevel: number, t: number, up: number, z = 0) => box(size, bevel, [0, 0, 0]).rotate([0, 0, pitch * DEGREES]).translate(on(t, up, z));
  const stands = Math.max(2, Math.round(run / BELT.trestle) + 1);
  const legs = Array.from({ length: stands }, (_, k) => { const [x, y] = on(k / (stands - 1), -0.5); return { x, y, ground: p.ground(x, 0) }; }).filter(({ y, ground }) => y - ground > 0.25);
  const ore = Array.from({ length: Math.floor(length / 0.7) }, (_, k) => ({ t: (k + 0.3 + random() * 0.4) * 0.7 / length, z: (random() - 0.5) * 0.36, size: 0.1 + random() * 0.09 }));
  // The truss: a channel and a lower chord each side, laced, and the trestles' splayed legs with a tie where they are tall.
  p.add("frame", () => [
    ...[-1, 1].flatMap(side => [strut(on(0, -0.1, side * 0.45), on(1, -0.1, side * 0.45), [0.08, 0.18], 0.02), strut(on(0, -0.5, side * 0.45), on(1, -0.5, side * 0.45), [0.06, 0.06], 0.012),
      ...Array.from({ length: bays }, (_, k) => strut(on(k / bays, -0.5, side * 0.45), on((k + 1) / bays, -0.12, side * 0.45), [0.04, 0.04], 0.008))]),
    ...legs.flatMap(({ x, y, ground }) => {
      const splay = 0.45 + (y - ground) * 0.18;
      return [...[-1, 1].map(side => strut([x, y, side * 0.45], [x, ground, side * splay], [0.08, 0.08], 0.015)),
        ...y - ground > 1.2 ? [strut([x, (y + ground) / 2, -(0.45 + splay) / 2], [x, (y + ground) / 2, (0.45 + splay) / 2], [0.05, 0.05], 0.01)] : []];
    }),
    // The head's chute, tipping what comes off the drum down and on.
    hull([on(1, 0.1, -0.4), on(1, 0.1, 0.4), on(1, -0.5, -0.4), on(1, -0.5, 0.4), [run + 0.75, BELT.foot + rise - 0.95, -0.28], [run + 0.75, BELT.foot + rise - 0.95, 0.28], [run + 0.9, BELT.foot + rise - 0.5, -0.28], [run + 0.9, BELT.foot + rise - 0.5, 0.28]]),
  ]);
  p.add("footing", () => legs.flatMap(({ x, y, ground }) => [-1, 1].map(side => box([0.4, 0.2, 0.4], 0.03, [x, ground, side * (0.45 + (y - ground) * 0.18)]))));
  p.add("rubber", () => [laid([length + 0.2, 0.04, BELT.wide], 0.012, 0.5, 0.02),
    ...Array.from({ length: Math.floor(length / 0.9) }, (_, k) => laid([0.05, 0.06, BELT.wide - 0.1], 0.012, (k + 0.5) * 0.9 / length, 0.07))]);
  p.add("steel", () => [cylinder(0.16, BELT.wide + 0.1, 0.02, on(0, -0.12), "z", 12), cylinder(0.2, BELT.wide + 0.1, 0.02, on(1, -0.14), "z", 12),
    ...Array.from({ length: bays - 1 }, (_, k) => cylinder(0.05, BELT.wide + 0.06, 0.012, on((k + 1) / bays, -0.06), "z", 8))]);
  p.add("trim", () => [box([0.5, 0.42, 0.36], 0.04, on(1, -0.16, 0.66)), ...[-1, 1].map(side => laid([length * 0.5, 0.05, 0.02], 0.006, 0.5, -0.1, side * 0.5))]);
  p.add("rock", () => ore.map(({ t, z, size }) => lump(on(t, 0.05 + size * 0.45, z), size, random)));
  // A body climbs it or goes round: a step of solid under each stretch of belt.
  const steps = Math.ceil(run / 1.5);
  for (let k = 0; k < steps; k++) p.solid([run * k / steps, -1, -0.5], [run * (k + 1) / steps, BELT.foot + rise * (k + 1) / steps + 0.08, 0.5], SOLID.top);
}

/**
 * A heap `radius` across its foot and `tall` at its crown, lying at the slope it was tipped to: grey fines with the
 * lumps that rolled down them, its foot carried on under the ground so it sits on a slope. A captain walks up it.
 * `finish` is what it is a heap of; `key` seeds its lumps.
 */
export function spoilHeap(p: Piece, radius: number, tall: number, key: string, finish: "spoil" | "pig" = "spoil"): void {
  const random = rng(`digs:spoil:${key}`), lean = [0.85 + random() * 0.3, 0.85 + random() * 0.3] as const;
  const crown = (x: number, z: number) => { const d = Math.hypot(x / lean[0], z / lean[1]) / radius; return d >= 1 ? null : tall * (1 - d) ** 1.1; };
  const lumps = Array.from({ length: 8 + Math.round(radius * 3) }, () => {
    const a = random() * TAU, r = (0.3 + 0.7 * Math.sqrt(random())) * radius * 0.97, x = Math.cos(a) * r * lean[0], z = Math.sin(a) * r * lean[1];
    return { x, z, y: Math.max(crown(x, z) ?? 0, p.ground(x, z)), size: 0.16 + random() * 0.32 };
  });
  p.add(finish, () => lathe([[0, -1.5], [radius * 1.45, -1.5], [radius, 0], [radius * 0.62, tall * 0.42], [radius * 0.3, tall * 0.76], [radius * 0.1, tall * 0.96], [0, tall]], [0, 0, 0], "y", 20).scale([lean[0], 1, lean[1]]));
  p.add("rock", () => lumps.map(({ x, y, z, size }) => lump([x, y + size * 0.2, z], size, random)));
  p.relief(-radius * lean[0], -radius * lean[1], radius * lean[0], radius * lean[1], crown, { cell: 0.5, level: 0.3 });
}

const POST = { tall: 1.5, wire: 1.2 } as const;
/**
 * A post of the claim line, its plate facing this frame's +z: a steel tube on a footing with an eye for the wire and
 * a bracket at chest height. `plate`: the claim's plate is still bolted to it; else two empty bolt holes. Answers
 * where the wire hangs, in the zone's frame.
 */
export function claimPost(p: Piece, plate: boolean): Vec3 {
  p.add("footing", () => box([0.32, 0.18, 0.32], 0.03, [0, 0, 0]));
  p.add("frame", () => [rod([0, 0, 0], [0, POST.tall, 0], 0.035, 8), box([0.3, 0.2, 0.03], 0.008, [0, 1.12, 0.04]), ring(0.03, 0.055, 0.03, 0.008, [0, POST.wire, 0], "x", 8)]);
  p.add("mark", () => cylinder(0.045, 0.02, 0.005, [0, POST.tall - 0.08, 0.04], "z", 10));
  if (plate) {
    p.add("trim", () => box([0.34, 0.24, 0.014], 0.004, [0, 1.12, 0.062]));
    p.add("rubber", () => [0.07, 0, -0.07].map(y => box([0.26, 0.022, 0.006], 0.002, [0, 1.12 + y, 0.071])));
  }
  p.add("steel", () => [-1, 1].flatMap(sx => [-1, 1].map(sy => cylinder(0.012, 0.012, 0.003, [sx * 0.135, 1.12 + sy * 0.085, plate ? 0.072 : 0.058], "z", 6))));
  p.solid([-0.07, -1, -0.07], [0.07, POST.tall, 0.07], SOLID.post);
  return p.world([0, POST.wire, 0]);
}

/** The core rig's reach: its deck, its derrick's crown over the hole, and where its rack and its core case stand. */
export const CORE_RIG = { deck: [2.8, 1.9] as const, top: 0.34, crown: 5.4, hole: 0.75, rack: 1.75, case: [-0.55, 0.34, -0.5] as const } as const;
/**
 * A core rig stopped over its hole, the hole toward this frame's +x: a skid deck, a three-legged derrick with its
 * crown block over the casing, the rotary head halfway down its guide rails with the drill string through it, the
 * control box at the deck's back, and beside the deck (+z) the rack of trays with the cores it pulled. A beacon on the
 * crown still burns, so a rig shows across the bay. `key` seeds its frost and how many trays are full.
 */
export function coreRig(p: Piece, key: string): void {
  const random = rng(`digs:rig:${key}`), { deck: [L, W], top, crown, hole, rack } = CORE_RIG, head = 2.3 + random() * 0.7;
  const full = [0, 1, 2, 3].map(() => random() < 0.7), frost = Array.from({ length: 9 }, () => {
    const a = random() * TAU, r = 0.3 + random() * 1.5, x = hole + Math.cos(a) * r, z = Math.sin(a) * r;
    return { x, z, y: p.ground(x, z), size: 0.3 + random() * 0.55, wide: 0.6 + random() * 0.7, turn: random() * 360 };
  });
  // The skids and the deck, cut away round the hole.
  p.add("frame", () => [...[-1, 1].map(side => hull([[-L / 2 - 0.3, 0.2, side * (W / 2 - 0.12) - 0.09], [-L / 2 - 0.3, 0.2, side * (W / 2 - 0.12) + 0.09], [-L / 2, 0, side * (W / 2 - 0.12) - 0.09], [-L / 2, 0, side * (W / 2 - 0.12) + 0.09],
      [L / 2, 0, side * (W / 2 - 0.12) - 0.09], [L / 2, 0, side * (W / 2 - 0.12) + 0.09], [L / 2 + 0.3, 0.2, side * (W / 2 - 0.12) - 0.09], [L / 2 + 0.3, 0.2, side * (W / 2 - 0.12) + 0.09],
      [-L / 2, 0.22, side * (W / 2 - 0.12) - 0.09], [-L / 2, 0.22, side * (W / 2 - 0.12) + 0.09], [L / 2, 0.22, side * (W / 2 - 0.12) - 0.09], [L / 2, 0.22, side * (W / 2 - 0.12) + 0.09]])),
    ...[-1.1, -0.2, 0.3].map(x => box([0.12, 0.12, W - 0.1], 0.02, [x, 0.24, 0]))]);
  p.add("steel", () => [box([L / 2 + hole - 0.3, 0.04, W], 0.01, [(-L / 2 + hole - 0.3) / 2, top - 0.02, 0]),
    ...[-1, 1].map(side => box([L / 2 - hole + 0.3, 0.04, W / 2 - 0.3], 0.01, [(hole - 0.3 + L / 2) / 2, top - 0.02, side * (W / 4 + 0.15)]))]);
  // The derrick: two legs from the deck's front corners and a back leg, braced, to the crown block and its sheave.
  const feet: Vec3[] = [[0.45, top, -W / 2 + 0.12], [0.45, top, W / 2 - 0.12], [-L / 2 + 0.25, top, 0]], apex: Vec3 = [hole, crown, 0];
  p.add("frame", () => [...feet.map(foot => strut(foot, apex, [0.09, 0.09], 0.015)),
    ...[0.3, 0.58].flatMap(t => [0, 1, 2].map(k => { const a = feet[k]!, b = feet[(k + 1) % 3]!; return strut([a[0] + (apex[0] - a[0]) * t, a[1] + (apex[1] - a[1]) * t, a[2] + (apex[2] - a[2]) * t], [b[0] + (apex[0] - b[0]) * t, b[1] + (apex[1] - b[1]) * t, b[2] + (apex[2] - b[2]) * t], [0.045, 0.045], 0.008); })),
    box([0.5, 0.26, 0.4], 0.04, [hole, crown + 0.05, 0])]);
  p.add("steel", () => [cylinder(0.2, 0.08, 0.015, [hole, crown - 0.22, 0], "z", 14),
    // The guide rails, the drill string through the head and down the casing, and the casing's collar on the ground.
    ...[-1, 1].map(side => rod([hole, top - 0.3, side * 0.3], [hole, crown - 0.4, side * 0.3], 0.03, 6)),
    rod([hole, p.ground(hole, 0) - 0.4, 0], [hole, crown - 0.35, 0], 0.045, 8), ring(0.09, 0.2, 0.3, 0.03, [hole, p.ground(hole, 0) + 0.1, 0], "y", 12)]);
  p.add("trim", () => [box([0.56, 0.62, 0.76], 0.06, [hole, head, 0]), box([0.5, 0.9, 0.36], 0.04, [-L / 2 + 0.4, top + 0.5, -W / 2 + 0.32])]);
  p.add("frame", () => [cylinder(0.2, 0.3, 0.03, [hole, head - 0.42, 0], "y", 10), ...[-1, 1].map(side => ring(0.035, 0.07, 0.5, 0.012, [hole, head, side * 0.3], "y", 8)),
    // The control box's hood, its dead dial and its levers.
    box([0.56, 0.05, 0.42], 0.012, [-L / 2 + 0.4, top + 0.98, -W / 2 + 0.32]), ...[-0.12, 0, 0.12].map(x => rod([-L / 2 + 0.4 + x, top + 0.8, -W / 2 + 0.5], [-L / 2 + 0.4 + x, top + 0.98, -W / 2 + 0.62], 0.014, 5))]);
  p.add("rubber", () => [cylinder(0.09, 0.016, 0.004, [-L / 2 + 0.4, top + 0.72, -W / 2 + 0.505], "z", 12), ...[-0.12, 0, 0.12].map(x => cylinder(0.026, 0.05, 0.008, [-L / 2 + 0.4 + x, top + 0.99, -W / 2 + 0.63], "y", 6)),
    hose([[-L / 2 + 0.4, top + 0.2, -W / 2 + 0.5], [-0.3, top + 0.05, -0.2], [hole - 0.3, top + 0.3, -0.25], [hole - 0.05, head - 0.2, -0.36]], 0.03, 6)]);
  p.add("brass", () => band(0.092, 0.012, [-L / 2 + 0.4, top + 0.72, -W / 2 + 0.505], "z", 12));
  p.add("amber", () => cylinder(0.07, 0.12, 0.02, [hole, crown + 0.26, 0], "y", 8));
  // The core rack beside the deck: two trestles, four trays, a core lying in each that was filled.
  const tray = (k: number): Vec3 => [-0.2, 0.62 + (k % 2) * 0.34, rack + (k < 2 ? -0.2 : 0.2)];
  p.add("frame", () => [...[-0.85, 0.45].flatMap(x => [strut([x, p.ground(x, rack), rack - 0.45], [x, 1.1, rack - 0.1], [0.05, 0.05], 0.01), strut([x, p.ground(x, rack), rack + 0.45], [x, 1.1, rack + 0.1], [0.05, 0.05], 0.01),
      ...[0.56, 0.9].map(y => box([0.05, 0.05, 0.75], 0.01, [x, y, rack]))]),
    ...[0, 1, 2, 3].map(k => { const [x, y, z] = tray(k); return box([1.7, 0.03, 0.2], 0.008, [x, y - 0.075, z]); })]);
  p.add("ice", () => [...[0, 1, 2, 3].filter(k => full[k]).map(k => { const [x, y, z] = tray(k); return cylinder(0.06, 1.5, 0.012, [x, y, z], "x", 10); }),
    ...frost.map(({ x, y, z, size, wide, turn }) => manifold().Manifold.sphere(1, 8).scale([size, 0.035, size * wide]).rotate([0, turn, 0]).translate([x, y + 0.012, z]))]);
  p.add("spoil", () => [0, 1, 2, 3].filter(k => full[k]).flatMap(k => { const [x, y, z] = tray(k); return [-0.5, 0.1, 0.55].map(dx => cylinder(0.062, 0.05 + ((k + 1) * 0.03), 0.01, [x + dx + k * 0.05, y, z], "x", 10)); }));
  p.solid([-L / 2 - 0.3, -1, -W / 2], [hole - 0.3, top, W / 2], SOLID.top);
  p.solid([hole - 0.3, -1, -W / 2], [L / 2 + 0.3, top, -0.3], SOLID.top);
  p.solid([hole - 0.3, -1, 0.3], [L / 2 + 0.3, top, W / 2], SOLID.top);
  p.solid([hole - 0.12, -1, -0.12], [hole + 0.12, crown, 0.12], SOLID.post);
  p.solid([-L / 2 + 0.12, top, -W / 2 + 0.12], [-L / 2 + 0.68, top + 1, -W / 2 + 0.52], SOLID.top);
  p.solid([-1.1, -1, rack - 0.5], [0.7, 1.12, rack + 0.5], SOLID.top);
}

/** Frost on the ground `radius` about this frame: thin plates of ice, each lying where the ground is. `key` seeds them. */
export function frost(p: Piece, radius: number, key: string): void {
  const random = rng(`digs:frost:${key}`);
  const plates = Array.from({ length: Math.round(5 + radius * 2.2) }, () => {
    const a = random() * TAU, r = Math.sqrt(random()) * radius, x = Math.cos(a) * r, z = Math.sin(a) * r;
    return { x, z, y: p.ground(x, z), size: 0.5 + random() * 1.1, wide: 0.55 + random() * 0.8, turn: random() * 360 };
  });
  p.add("ice", () => plates.map(({ x, y, z, size, wide, turn }) => manifold().Manifold.sphere(1, 8).scale([size, 0.04, size * wide]).rotate([0, turn, 0]).translate([x, y + 0.012, z])));
}
