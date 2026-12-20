// Teo's line: the co-op's power line down the Landing's flanks, and what the cable scrappers have made of it.
//
// The brief. The co-op's linesman runs the Landing's power down each flank of its rise to the floor on short line
// poles: a tapered iron tube 6.3 m tall in a poured collar, a cream crossarm with a brace each side, a stack of
// brown insulators under each end carrying two cables, step pegs up its side, and a hooded lamp on a neck over the
// line. He was burying the line beside the poles when the scrappers came: a cable trench a hand's span wider than a
// shovel, its spoil banked low either side, boards shoring it where the ground runs loose, flagged stakes marking its
// way, a cable drum left where it was rolled and steel junction cabinets in the co-op's cream with ochre doors. The
// scrappers strip what they can carry. Cabinets stand pried open with their cable pulled out in loops; spans are cut
// and gone; poles are dug out and lie down the slope, or snapped to a stump; and what they take lies heaped where
// they nest, coils and stripped insulation and a lamp's hood. Lamps still lit where the line is whole, dark below,
// so from the shelf a captain sees where the trouble starts. At the top stands his work spot: a canvas tool tent, a
// reel on its stand and a work lamp on a tripod. Sizes are real: a cabinet 0.7 m wide and 1.1 m tall, a drum 1.1 m
// across, a stake 0.9 m, a trench 0.45 m across between banks a third of a metre high.
import type { Manifold } from "manifold-3d";
import { rng } from "../core/random";
import type { Vec2, Vec3 } from "../core/types";
import { box, cylinder, hose, hull, lathe, ring, rod, sphere, strut } from "../machines/kit/geometry";
import { SOLID } from "../../src/shared/terrain";
import type { Finish, Piece, Yard } from "./yard";

/**
 * A pole's sizes, metres: its height, where its crossarm sits, the arm's half span and where a cable hangs from it, and
 * a span's sag at its middle per metre of span squared (0.4 m over 10 m, a low-voltage line's).
 */
const POLE = { tall: 6.3, arm: 5.9, half: 0.75, hang: 5.72, sag: 0.004 } as const;

/** What has become of a pole: standing with its lamp lit or dark, dug out and lying down the slope, or snapped to a stump. */
export type PoleState = "lit" | "dark" | "fallen" | "snapped";

type Shapes = Partial<Record<Finish, Manifold[]>>;
const push = (shapes: Shapes, finish: Finish, ...more: Manifold[]) => (shapes[finish] ??= []).push(...more);

/** A whole pole in its own frame (+y up, the line along +x, the arm along z): `lamp` lit or dark. */
function poleShapes(lit: boolean, key: string): Shapes {
  const random = rng(`line-pole:${key}`), shapes: Shapes = {};
  push(shapes, "footing", cylinder(0.3, 0.5, 0.03, [0, 0, 0], "y", 12));
  push(shapes, "frame", lathe([[0, 0], [0.12, 0], [0.105, 3], [0.085, POLE.tall], [0, POLE.tall]], [0, 0, 0], "y", 10),
    // Step pegs up alternate sides, from a reach above the ground.
    ...Array.from({ length: 7 }, (_, k) => rod([0, 2 + k * 0.45, 0], [0, 2 + k * 0.45, (k % 2 ? 1 : -1) * 0.3], 0.018, 5)),
    ...[-1, 1].map(s => rod([0, POLE.arm - 0.75, 0], [0, POLE.arm - 0.05, s * 0.62], 0.025, 5)),
    // The lamp's neck and hood, out over the line.
    rod([0, POLE.tall - 0.1, 0], [0.5, POLE.tall + 0.25, 0], 0.03, 6),
    lathe([[0, 0.17], [0.21, 0], [0.23, 0.025], [0.05, 0.19], [0, 0.19]], [0.5, POLE.tall + 0.08, 0], "y", 12));
  push(shapes, "shell", box([0.1, 0.1, POLE.half * 2 + 0.25], 0.012, [0, POLE.arm, 0]));
  push(shapes, "primer", ...[-1, 1].flatMap(s => [0, 1, 2].map(k => cylinder(0.065 - k * 0.006, 0.035, 0.008, [0, POLE.arm - 0.1 - k * 0.055, s * POLE.half], "y", 10))));
  // Its lens, and under it a globe that shows from the side, so a lit lamp reads in full sun from the shelf: the lens
  // alone, facing straight down, never did.
  push(shapes, lit ? "amber" : "glass", cylinder(0.16, 0.02, 0.005, [0.5, POLE.tall + 0.1, 0], "y", 12), sphere(0.11, [0.5, POLE.tall + 0.03, 0], 10));
  // Its number plate, and the grime run down from its collar's bolts.
  push(shapes, "mark", box([0.02, 0.16, 0.12], 0.004, [0.11, 1.6, 0]));
  push(shapes, "grime", ...Array.from({ length: 3 }, () => box([0.01, 0.3 + random() * 0.4, 0.05], 0.003, [0.113, 1.2, (random() - 0.5) * 0.1]).rotate([0, random() * 360, 0])));
  return shapes;
}

/** Where a pole's two cables hang from it, in its own frame. */
const hangs = (): Vec3[] => [[0, POLE.hang, -POLE.half], [0, POLE.hang, POLE.half]];

/** Turns `v` about +z by `degrees` (+y toward -x for a positive turn), as Manifold.rotate([0, 0, degrees]) does. */
function aboutZ([x, y, z]: Vec3, degrees: number): Vec3 {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c, z];
}

/**
 * A pole of Teo's line set down on `p` (its +x down the line), as `state` has left it; returns where its cables hang
 * in the zone (empty for a stump, whose spans are gone). `fall`: the slope's fall along +x, rise over run, for a pole
 * lying down it.
 */
export function linePole(p: Piece, state: PoleState, fall: number, key: string): Vec3[] {
  if (state === "snapped") {
    // A stump torn off at knee height, its top splintered in three; the rest of the pole lies down the slope from it,
    // its arm still on, its lamp's hood torn away. Alone, the stump's split top read as a black obelisk on the slope.
    p.add("footing", () => cylinder(0.3, 0.5, 0.03, [0, 0, 0], "y", 12));
    p.add("frame", () => [lathe([[0, 0], [0.12, 0], [0.116, 0.62], [0, 0.62]], [0, 0, 0], "y", 10),
      ...[[0.06, 0.02], [-0.05, 0.05], [0, -0.07]].map(([x, z], k) => hull([[x! - 0.05, 0.6, z! - 0.04], [x! + 0.05, 0.6, z! - 0.04], [x! - 0.05, 0.6, z! + 0.04], [x! + 0.05, 0.6, z! + 0.04], [x! * 1.3, 0.78 + k * 0.06, z! * 1.3]]))]);
    const tilt = -(90 - Math.atan(fall) * 180 / Math.PI), from = 1.1;
    p.add("frame", () => [lathe([[0, 0], [0.11, 0], [0.085, POLE.tall - 0.7], [0, POLE.tall - 0.7]], [0, 0, 0], "y", 10)
      .rotate([0, 0, tilt]).translate([from, 0.12 - from * fall, 0.15])]);
    p.add("shell", () => box([0.1, 0.1, POLE.half * 2 + 0.25], 0.012, [0, POLE.arm - 0.7, 0]).rotate([0, 0, tilt]).translate([from, 0.12 - from * fall, 0.15]));
    p.solid([-0.15, -1, -0.15], [0.15, 0.8, 0.15], SOLID.top);
    return [];
  }
  const shapes = poleShapes(state === "lit", key);
  if (state === "fallen") {
    // Dug out at its collar and laid down the slope, parallel to it, its arm still across it: turned from upright by a
    // right angle less the slope, so it lies on the ground, never through it.
    const tilt = -(90 - Math.atan(fall) * 180 / Math.PI), lift: Vec3 = [0.05, 0.14, 0];
    for (const [finish, list] of Object.entries(shapes) as [Finish, Manifold[]][]) p.add(finish, () => list.map(shape => shape.rotate([0, 0, tilt]).translate(lift)));
    p.add("dust", () => sphere(1, [0, 0, 0], 10).scale([0.6, 0.18, 0.5]).translate([-0.3, 0, 0]));
    return hangs().map(h => { const at = aboutZ(h, tilt); return p.world([at[0] + lift[0], at[1] + lift[1], at[2] + lift[2]]); });
  }
  for (const [finish, list] of Object.entries(shapes) as [Finish, Manifold[]][]) p.add(finish, () => list);
  p.solid([-0.15, -1, -0.15], [0.15, POLE.tall, 0.15], SOLID.post);
  return hangs().map(h => p.world(h));
}

/** A cable from `a` to `b` in the zone's frame, sagging as a span of its length does. */
function span(a: Vec3, b: Vec3, slack = 1): Manifold {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]), drop = POLE.sag * length * length * slack;
  return hose(Array.from({ length: 9 }, (_, i): Vec3 => {
    const t = i / 8;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * drop * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  }), 0.014, 5);
}

/**
 * The cables between two poles' hang points: a whole span, or `cut`, where the scrappers took the span and left each
 * end hanging down its pole to the ground.
 */
export function spans(yard: Yard, root: string, from: Vec3[], to: Vec3[], cut = false): void {
  if (!from.length || !to.length) return;
  const along = yard.across(root);
  along.add("rubber", () => from.map((a, k) => {
    const b = to[k]!;
    if (!cut) return [span(a, b)];
    // Each end hangs from its pole a few metres along the line and lies on the ground there.
    return [a, b].map((end, e) => {
      const other = e ? a : b, t = 0.18, x = end[0] + (other[0] - end[0]) * t, z = end[2] + (other[2] - end[2]) * t;
      const ground = yard.ground(x, z) + 0.03;
      return hose([end, [end[0] + (x - end[0]) * 0.3, end[1] - (end[1] - ground) * 0.6, end[2] + (z - end[2]) * 0.3], [x, ground, z], [x + (other[0] - end[0]) * 0.04, ground, z + (other[2] - end[2]) * 0.04]], 0.014, 5);
    });
  }).flat());
}

/**
 * A run of the cable trench along `path` (x, z) on the ground: `open`, its spoil banked either side, its floor dark and
 * its cable lying in it; else backfilled, a low mound over the buried cable. Flagged stakes mark its way every six
 * metres, on its downhill side; `shores` are distances along it where boards hold its sides.
 */
export function trench(yard: Yard, root: string, path: readonly Vec2[], open: boolean, shores: readonly number[], key: string): void {
  const p = yard.across(root), random = rng(`line-trench:${key}`), STEP = 1;
  // Points about a metre apart along the path, evenly within each run so none falls a hair from the next (a near
  // twin made a run's hull degenerate and crashed the build), each with its unit heading.
  const points: { at: Vec2; d: Vec2; s: number }[] = [];
  let s = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, az] = path[i]!, [bx, bz] = path[i + 1]!, len = Math.hypot(bx - ax, bz - az), d: Vec2 = [(bx - ax) / len, (bz - az) / len];
    const n = Math.max(1, Math.round(len / STEP));
    for (let k = 0; k < n; k++) { const u = len * k / n; points.push({ at: [ax + d[0] * u, az + d[1] * u], d, s: s + u }); }
    s += len;
  }
  const last = path[path.length - 1]!, lastD = points[points.length - 1]!.d;
  points.push({ at: [last[0], last[1]], d: lastD, s });
  const at = (x: number, z: number, lift: number): Vec3 => [x, yard.ground(x, z) + lift, z];
  const side = (q: (typeof points)[number], off: number, lift: number) => at(q.at[0] - q.d[1] * off, q.at[1] + q.d[0] * off, lift);
  /**
   * A bank along the trench: at each point a cross-section from its inner foot `inner` up to its crest at `crest`,
   * `high` over the ground, and down to its outer foot at `outer`, each run of it the hull of its two ends, so it reads
   * as one bank. Sunk a few centimetres, so it never floats where the ground bends between points.
   */
  const bank = (sign: number, inner: number, crest: number, outer: number, high: (k: number) => number) => {
    const section = (q: (typeof points)[number], k: number): Vec3[] =>
      [side(q, sign * inner, -0.05), side(q, sign * crest, high(k)), side(q, sign * outer, -0.05), side(q, sign * crest, -0.08)];
    return points.slice(1).map((q, i) => hull([...section(points[i]!, i), ...section(q, i + 1)]));
  };
  // Each bank's height wanders along it, as dug spoil does, the same at each point for both runs that meet there.
  const heights = points.map(() => random());
  const wander = (low: number, spread: number) => (k: number) => low + spread * (heights[k]! * 0.6 + heights[Math.max(0, k - 1)]! * 0.4);
  if (open) {
    // The spoil banked either side, low and broad, in the ground's own dust: what was dug is the same regolith. Tried
    // first as a row of stretched lumps, it read from the shelf as pale stepping stones; then in a darker spoil paint,
    // steep and a third of a metre high, as a dark rail fenced along the slope. Each bank's face to the trench is the
    // fresh cut, a shade darker, and the trench between them two thirds of a metre: at a stride across with banks of
    // dust alone, it read from the shelf as a thin dark stroke down the slope.
    const west = wander(0.2, 0.14), east = wander(0.17, 0.12);
    p.add("dust", () => [...bank(-1, 0.4, 0.85, 1.55, west), ...bank(1, 0.4, 0.78, 1.35, east)]);
    const face = (sign: number, crest: number, high: (k: number) => number) => points.slice(1).map((q, i) => {
      const cut = (r: (typeof points)[number], k: number): Vec3[] => [side(r, sign * 0.39, -0.04), side(r, sign * (crest - 0.02), high(k) + 0.012), side(r, sign * 0.5, -0.06)];
      return hull([...cut(points[i]!, i), ...cut(q, i + 1)]);
    });
    p.add("spoil", () => [...face(-1, 0.85, west), ...face(1, 0.78, east)]);
    // Its floor, a dark strip a little over the ground between the banks.
    p.add("soil", () => points.slice(1).map((q, i) => {
      const a = points[i]!;
      return hull([side(a, -0.38, 0.02), side(a, 0.38, 0.02), side(q, -0.38, 0.02), side(q, 0.38, 0.02), side(a, -0.38, 0.05), side(q, 0.38, 0.05)]);
    }));
    p.add("rubber", () => hose(points.map(q => side(q, (random() - 0.5) * 0.16, 0.08)), 0.03, 6));
    // Boards against both sides and a plank across, where the ground runs loose.
    for (const where of shores) {
      const q = points[Math.min(points.length - 1, Math.round(where / STEP))]!, yaw = Math.atan2(-q.d[1], q.d[0]) * 180 / Math.PI;
      p.add("wood", () => [...[-1, 1].map(sign => box([0.9, 0.42, 0.04], 0.008, [0, 0, 0]).rotate([0, yaw, 0]).translate(side(q, sign * 0.3, 0.16))),
        box([0.18, 0.04, 1.6], 0.008, [0, 0, 0]).rotate([0, yaw, 0]).translate(side(q, 0, 0.38))]);
    }
  } else {
    // Backfilled: one low broad mound over the cable.
    p.add("dust", () => bank(1, -0.75, 0, 0.75, wander(0.06, 0.05)));
  }
  // The stakes, each a little off true, flagged in the dress's ochre.
  const stakes = points.filter(q => Math.abs(q.s / 6 - Math.round(q.s / 6)) < STEP / 12);
  p.add("wood", () => stakes.map(q => { const b = side(q, 1.1, -0.1); return rod(b, [b[0] + (random() - 0.5) * 0.08, b[1] + 1, b[2] + (random() - 0.5) * 0.08], 0.022, 5); }));
  p.add("trim", () => stakes.map(q => { const b = side(q, 1.1, 0.72); return box([0.22, 0.13, 0.006], 0.002, [0.12, 0, 0]).rotate([0, random() * 60 - 30, 0]).translate(b); }));
}

/** A cable drum on its side, its axle along this frame's z, the cable wound on it pulled off a few turns. */
export function cableDrum(p: Piece): void {
  p.add("wood", () => [...[-0.36, 0.36].map(z => cylinder(0.55, 0.06, 0.01, [0, 0.55, z], "z", 18)), cylinder(0.22, 0.66, 0.01, [0, 0.55, 0], "z", 12)]);
  p.add("frame", () => [-0.4, 0.4].map(z => ring(0.5, 0.55, 0.02, 0.004, [0, 0.55, z], "z", 18)));
  p.add("rubber", () => [cylinder(0.43, 0.6, 0.02, [0, 0.55, 0], "z", 18), hose([[0.1, 0.98, 0.2], [0.6, 0.6, 0.3], [1.0, 0.04, 0.5], [1.8, 0.04, 0.9]], 0.03, 6)]);
  p.solid([-0.55, -1, -0.42], [0.55, 1.1, 0.42], SOLID.top);
}

/**
 * A junction cabinet on its plinth, its door to this frame's +x: shut and padlocked where the line is whole, or `open`,
 * pried at the lock and hanging on its hinge, the cable inside pulled out in loops onto the ground.
 */
export function junction(p: Piece, open: boolean): void {
  p.add("footing", () => box([0.85, 0.24, 0.5], 0.02, [0, 0.05, 0]));
  p.add("shell", () => box([0.36, 1.1, 0.72], 0.02, [0, 0.72, 0]));
  p.add("frame", () => [box([0.42, 0.05, 0.8], 0.01, [0, 1.3, 0]), ...[0.4, 1.0].map(y => box([0.02, 0.06, 0.04], 0.004, [0.19, y, 0.33]))]);
  p.add("mark", () => box([0.01, 0.12, 0.2], 0.003, [0.19, 1.12, 0]));
  if (!open) {
    p.add("trim", () => box([0.03, 1.0, 0.66], 0.01, [0.19, 0.72, 0]));
    p.add("steel", () => box([0.03, 0.08, 0.05], 0.006, [0.215, 0.72, -0.28]));
  } else {
    // The door hangs open past square on its hinge at -z; the lock's tongue bent out; inside, the panel's back.
    p.add("trim", () => box([0.03, 1.0, 0.66], 0.01, [0, 0, 0.33]).rotate([0, -115, 0]).translate([0.19, 0.72, -0.34]));
    p.add("grime", () => box([0.01, 0.95, 0.62], 0.004, [0.16, 0.72, 0]));
    p.add("rubber", () => [hose([[0.12, 1.0, -0.15], [0.45, 0.7, -0.1], [0.55, 0.1, 0.1], [0.95, 0.04, 0.35], [1.3, 0.04, 0.1]], 0.025, 6),
      hose([[0.12, 0.7, 0.12], [0.4, 0.45, 0.3], [0.6, 0.06, 0.55], [0.4, 0.05, 0.85], [0.1, 0.05, 0.75]], 0.022, 6),
      hose([[0.12, 0.5, 0], [0.3, 0.25, 0.05], [0.5, 0.05, -0.2], [0.9, 0.04, -0.45]], 0.02, 6)]);
  }
  p.solid([-0.25, -1, -0.42], [0.25, 1.35, 0.42], SOLID.top);
}

/**
 * Where the scrappers nest on the line: coils of the stripped cable heaped `size` metres across, shreds of its
 * insulation in the co-op's ochre and red, a lamp's hood and a length of pole, nothing a body cannot cross.
 */
export function lineNest(p: Piece, size: number, key: string): void {
  const random = rng(`line-nest:${key}`);
  p.add("rubber", () => Array.from({ length: 5 + Math.round(size * 4) }, (_, k) => {
    const a = random() * Math.PI * 2, out = random() * size * 0.7, r = 0.22 + random() * 0.22 * size;
    return ring(r - 0.05, r, 0.07, 0.01, [0, 0, 0], "y", 12).rotate([random() * 24 - 12, 0, random() * 24 - 12]).translate([Math.cos(a) * out, 0.04 + k * 0.035, Math.sin(a) * out]);
  }));
  p.add("trim", () => Array.from({ length: 6 + Math.round(size * 5) }, () => {
    const a = random() * Math.PI * 2, out = random() * size;
    return box([0.3 + random() * 0.3, 0.015, 0.05], 0.004, [0, 0, 0]).rotate([0, random() * 360, random() * 20]).translate([Math.cos(a) * out, 0.03 + random() * 0.15, Math.sin(a) * out]);
  }));
  p.add("mark", () => Array.from({ length: 3 + Math.round(size * 3) }, () => {
    const a = random() * Math.PI * 2, out = random() * size;
    return box([0.25, 0.015, 0.04], 0.004, [0, 0, 0]).rotate([0, random() * 360, 0]).translate([Math.cos(a) * out, 0.04 + random() * 0.1, Math.sin(a) * out]);
  }));
  p.add("frame", () => [lathe([[0, 0.17], [0.21, 0], [0.23, 0.025], [0.05, 0.19], [0, 0.19]], [0, 0, 0], "y", 12).rotate([110, 0, 30]).translate([size * 0.55, 0.2, -size * 0.3]),
    lathe([[0, 0], [0.1, 0], [0.095, 1.6], [0, 1.6]], [0, 0, 0], "y", 8).rotate([0, 0, 84]).translate([-size * 0.2, 0.12, size * 0.5])]);
  p.add("dust", () => sphere(1, [0, 0, 0], 10).scale([size * 0.9, 0.12, size * 0.75]));
}

/** A shovel left standing in a bank: its blade in the spoil, its handle leaning back along this frame's -x. */
export function shovel(p: Piece): void {
  p.add("wood", () => rod([0, 0.15, 0], [-0.35, 1.25, 0.05], 0.02, 6));
  p.add("steel", () => [box([0.03, 0.3, 0.24], 0.006, [0.03, 0.05, 0]).rotate([0, 0, 18]), rod([-0.35, 1.25, -0.09], [-0.35, 1.25, 0.19], 0.018, 5)]);
}

/**
 * The linesman's work spot at the line's head, its open end to this frame's +x: a canvas tool tent on an iron ridge,
 * a reel of new cable on its stand beside it, and a work lamp on a tripod over both.
 */
export function workSpot(p: Piece, lit: boolean): void {
  const L = 2.2, H = 1.6, W = 1.9;
  // The tent: two canvas sides off its ridge, each sagging between ridge and peg line, and its back closed; pegged out
  // with guys. In the sacks' grey, flat, it read as a lean-to of sheet.
  const panel = (s: number, y0: number, z0: number, y1: number, z1: number): Manifold =>
    hull([[-L / 2, y0, z0], [L / 2, y0, z0], [-L / 2, y1, z1], [L / 2, y1, z1], [-L / 2, y0 - 0.03, z0], [L / 2, y1 - 0.03, z1]].map(([x, y, z]) => [x!, y!, s * z!] as Vec3));
  p.add("canvas", () => [...[-1, 1].flatMap(s => [panel(s, H, 0.01, H * 0.48, W * 0.24 - 0.04), panel(s, H * 0.48, W * 0.24 - 0.04, 0.02, W / 2)]),
    hull([[-L / 2 - 0.01, H, 0], [-L / 2 - 0.01, 0.02, -W / 2], [-L / 2 - 0.01, 0.02, W / 2], [-L / 2 + 0.02, H, 0], [-L / 2 + 0.02, 0.02, -W / 2], [-L / 2 + 0.02, 0.02, W / 2]])]);
  p.add("frame", () => [rod([-L / 2 - 0.1, H + 0.02, 0], [L / 2 + 0.1, H + 0.02, 0], 0.025, 6), ...[-1, 1].map(e => rod([e * (L / 2 + 0.05), 0, 0], [e * (L / 2 + 0.05), H + 0.05, 0], 0.025, 6)),
    ...[-1, 1].flatMap(e => [-1, 1].map(s => rod([e * L / 2, 0.1, s * W / 2], [e * (L / 2 + 0.6), 0, s * (W / 2 + 0.5)], 0.006, 4)))]);
  // Inside: a toolbox and a coil on the ground.
  p.add("trim", () => box([0.55, 0.28, 0.3], 0.02, [0.2, 0.14, -0.35]));
  p.add("rubber", () => ring(0.18, 0.28, 0.1, 0.01, [-0.4, 0.05, 0.3], "y", 14));
  // The reel stand: two A legs and an axle, a drum of new cable on it.
  const reel = (x: number) => x + L / 2 + 1.4;
  p.add("frame", () => [...[-0.45, 0.45].flatMap(z => [strut([reel(-0.5), 0, z], [reel(0), 0.9, z], [0.05, 0.05], 0.006), strut([reel(0.5), 0, z], [reel(0), 0.9, z], [0.05, 0.05], 0.006)]),
    rod([reel(0), 0.9, -0.55], [reel(0), 0.9, 0.55], 0.03, 8)]);
  p.add("wood", () => [-0.32, 0.32].map(z => cylinder(0.45, 0.05, 0.01, [reel(0), 0.9, z], "z", 16)));
  p.add("rubber", () => cylinder(0.36, 0.58, 0.02, [reel(0), 0.9, 0], "z", 16));
  // The work lamp on its tripod, turned down at the tent's mouth.
  const lamp: Vec3 = [L / 2 + 0.6, 2.2, -1.3];
  p.add("frame", () => [...[0, 2.1, 4.2].map(a => rod([lamp[0] + Math.cos(a) * 0.5, 0, lamp[2] + Math.sin(a) * 0.5], [lamp[0], lamp[1] - 0.1, lamp[2]], 0.018, 5)),
    lathe([[0, 0.18], [0.2, 0], [0.22, 0.025], [0.05, 0.2], [0, 0.2]], [lamp[0], lamp[1] - 0.2, lamp[2]], "y", 12)]);
  p.add(lit ? "warm" : "glass", () => cylinder(0.15, 0.02, 0.005, [lamp[0], lamp[1] - 0.18, lamp[2]], "y", 10));
  p.solid([-L / 2 - 0.1, -1, -W / 2], [L / 2 + 0.1, H, W / 2], SOLID.top);
  p.solid([reel(-0.5), -1, -0.55], [reel(0.5), 1.35, 0.55], SOLID.top);
}

/**
 * A meter on a buried main, its dial to this frame's +x: a steel cabinet on a poured plinth, the cable up out of the
 * ground into one side of it and down again from the other, a brass-rimmed dial on its door with a red needle, and
 * a lamp on its top that burns while current runs through it.
 */
export function cableMeter(p: Piece): void {
  p.add("footing", () => box([0.9, 0.24, 1.1], 0.02, [0, 0.05, 0]));
  p.add("steel", () => box([0.4, 1.0, 0.6], 0.02, [0, 0.67, 0]));
  p.add("frame", () => [box([0.46, 0.05, 0.68], 0.01, [0, 1.19, 0]), ...[-1, 1].map(s => rod([0, 0.12, s * 0.42], [0, 0.95, s * 0.42], 0.055, 8)),
    ...[-1, 1].map(s => box([0.14, 0.14, 0.2], 0.02, [0, 0.95, s * 0.36]))]);
  p.add("rubber", () => [-1, 1].map(s => hose([[0, 0.14, s * 0.42], [0.02, 0.07, s * 0.62], [0.06, 0.03, s * 1.0], [0.1, -0.12, s * 1.45]], 0.045, 6)));
  p.add("brass", () => ring(0.14, 0.175, 0.03, 0.006, [0.2, 0.86, 0], "x", 18));
  p.add("glass", () => cylinder(0.14, 0.012, 0.002, [0.208, 0.86, 0], "x", 18));
  p.add("mark", () => box([0.012, 0.13, 0.016], 0.003, [0, 0.055, 0]).rotate([32, 0, 0]).translate([0.214, 0.86, 0]));
  p.add("amber", () => lathe([[0, 0], [0.05, 0], [0.05, 0.05], [0.03, 0.09], [0, 0.1]], [0, 1.215, 0], "y", 10));
  p.solid([-0.25, -1, -0.5], [0.25, 1.3, 0.5], SOLID.top);
}
