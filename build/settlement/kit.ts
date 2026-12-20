import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { MeshData } from "../core/mesh";
import { rng } from "../core/random";
import { icosphere, leafLobes, leafMass, subtract, type Lobe } from "../core/shapes";
import type { Vec2, Vec3 } from "../core/types";
import { band, box, cylinder, hose, hull, lathe, ring, ringSites, rod, roundedBox, sphere, strut, studs } from "../machines/kit/geometry";
import { limb } from "../station/props/plants";
import type { PlateMap } from "../space/plating";
import { SOLID } from "../../src/shared/terrain";
import type { Finish, Piece, Yard } from "./yard";

const TAU = Math.PI * 2, DEGREES = 180 / Math.PI;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A plate `thick` along x, `tall` by `wide` (z), its four corners rounded over by `corner`, centred at `at`: a door, a frame. */
function plate(thick: number, tall: number, wide: number, corner: number, at: Vec3): Manifold {
  const hy = tall / 2 - corner, hz = wide / 2 - corner;
  return manifold().Manifold.hull([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sy, sz]) =>
    cylinder(corner, thick, Math.min(0.012, thick / 4), [at[0], at[1] + sy! * hy, at[2] + sz! * hz], "x", 12)));
}

/** A hand wheel `radius` across its rim, on a stem from `at` along +`axis`: three spokes and a hub. */
function wheel(at: Vec3, radius: number, axis: "x" | "y"): Manifold[] {
  const out = axis === "x" ? [0.1, 0, 0] as Vec3 : [0, 0.1, 0] as Vec3, hub: Vec3 = [at[0] + out[0], at[1] + out[1], at[2] + out[2]];
  return [band(radius, radius * 0.11, hub, axis, 14), rod(at, hub, radius * 0.16, 6),
    ...[0, 1, 2].map(k => {
      const a = k * TAU / 3, c = Math.cos(a) * radius, s = Math.sin(a) * radius;
      return rod(hub, axis === "x" ? [hub[0], hub[1] + c, hub[2] + s] : [hub[0] + c, hub[1], hub[2] + s], radius * 0.09, 5);
    })];
}

/** A plating map round the vertical through a frame's origin: whole two-metre plates round it at `radius`, `up` placing each vertex up the plating. */
function around(radius: number, up: (at: Readonly<Vec3>) => number): [PlateMap, { u: number }] {
  const plates = Math.max(3, Math.round(TAU * radius / 2));
  return [at => [Math.atan2(at[2], at[0]) / TAU * 2 * plates, up(at)], { u: 2 * plates }];
}

// ---- the airlock -------------------------------------------------------------------------------------

/** The airlock: its tunnel's radius, its sill over the ground, and its landing's reach out from the door. */
const LOCK = { radius: 1.25, sill: 0.25, landing: 1.35 } as const;
/** The stair down off a landing that stands more than `step` over the ground: its tallest rise and a tread's going (m). */
const STAIR = { step: 0.3, rise: 0.21, going: 0.28 } as const;

/**
 * An airlock's outer end, its door facing +x at this frame's x = 0 and its tunnel running `back` behind it: the bolted
 * flange, the door in its frame with pane, wheel, hinges and kick plate, the hooded lamp over it, the status light
 * beside it and the grated landing with its rails. The landing stands on legs down to the ground, the tunnel on a
 * poured saddle, and where the ground falls away under the door a stair runs down off the landing's end. Set on a
 * slope at a sill's height alone, the pump station's landing stood a metre over the ground, its rails in the air.
 */
export function airlock(p: Piece, back: number): void {
  const { radius, sill, landing } = LOCK, axis = sill + 1.05, mid = sill + 0.97;
  // The stair: as many treads as bring each rise under STAIR.rise down to the ground at its foot, found again as the
  // foot moves out down the slope.
  const under = (x: number) => (p.ground(x, -0.75) + p.ground(x, 0) + p.ground(x, 0.75)) / 3;
  let treads = 0, foot = under(landing + 0.1);
  for (let pass = 0; pass < 4; pass++) {
    treads = sill - foot > STAIR.step ? Math.ceil((sill - foot) / STAIR.rise) - 1 : 0;
    foot = under(landing + treads * STAIR.going + 0.1);
  }
  const rise = (sill - foot) / (treads + 1), end = landing + treads * STAIR.going;
  const sunk = Math.min(-1, ...[-0.75, 0.75].flatMap(z => [p.ground(-back, z), p.ground(0.12, z), p.ground(end, z)])) - 0.5;
  p.add("shell", () => cylinder(radius, back, 0.04, [-back / 2, axis, 0], "x", 28));
  p.add("frame", () => [
    ring(radius - 0.08, radius + 0.1, 0.16, 0.03, [-0.08, axis, 0], "x", 28),
    plate(0.08, 2.08, 1.16, 0.26, [0.02, mid, 0]),
    // Hinges on the door's left, and the lamp's hood on its bracket over the flange.
    box([0.07, 0.24, 0.14], 0.02, [0.1, sill + 0.5, -0.53]), box([0.07, 0.24, 0.14], 0.02, [0.1, sill + 1.45, -0.53]),
    box([0.56, 0.07, 0.64], 0.02, [0.22, axis + radius + 0.16, 0]), box([0.1, 0.2, 0.1], 0.02, [0.02, axis + radius + 0.06, 0]),
  ]);
  p.add("trim", () => plate(0.08, 1.9, 0.98, 0.2, [0.07, mid, 0]));
  p.add("brass", () => [band(0.17, 0.035, [0.12, sill + 1.42, 0], "x", 16), cylinder(0.035, 0.05, 0.008, [0.03, sill + 1.5, 0.82], "x", 8)]);
  p.add("warm", () => [cylinder(0.15, 0.03, 0.006, [0.115, sill + 1.42, 0], "x", 16), box([0.34, 0.05, 0.44], 0.012, [0.24, axis + radius + 0.11, 0])]);
  p.add("amber", () => sphere(0.045, [0.07, sill + 1.5, 0.82], 8));
  p.add("steel", () => [
    ...wheel([0.1, sill + 0.92, 0.08], 0.19, "x"),
    studs(ringSites(radius + 0.01, 18, [0, axis, 0], "x", 1), 0.08, 0.03),
    box([0.025, 0.3, 0.82], 0.008, [0.115, sill + 0.2, 0]), box([0.06, 0.34, 0.07], 0.015, [0.14, mid, 0.4]),
    // The landing's grate: slats across, a boot's width apart.
    ...Array.from({ length: 9 }, (_, k) => box([0.09, 0.04, 1.5], 0.01, [0.2 + k * (landing - 0.2) / 8, sill - 0.04, 0])),
    // Rails: a post at each corner, a top rail and a knee rail each side.
    ...[-1, 1].flatMap(side => {
      const z = side * 0.75, near: Vec3 = [0.2, sill, z], far: Vec3 = [landing, sill, z];
      return [rod(near, [near[0], sill + 1, z], 0.025, 6), rod(far, [far[0], sill + 1, z], 0.025, 6),
        rod([near[0], sill + 1, z], [far[0], sill + 1, z], 0.025, 6), rod([near[0], sill + 0.55, z], [far[0], sill + 0.55, z], 0.018, 6)];
    }),
    // The house's sign on its post beside the landing, and the hoop of the extinguisher's bracket on the far rail post.
    rod([0.55, 0, -1.3], [0.55, 1.76, -1.3], 0.028, 6), band(0.09, 0.012, [landing, sill + 0.62, 0.85], "y", 10),
  ]);
  // A sill barred as the pad's ring is, the sign's three colours, and the extinguisher.
  p.add("trim", () => [box([0.16, 0.03, 1.5], 0.008, [landing - 0.04, sill + 0.005, 0]), box([0.03, 0.26, 0.14], 0.006, [0.6, 1.52, -1.47])]);
  p.add("rubber", () => Array.from({ length: 6 }, (_, k) => box([0.24, 0.034, 0.07], 0.006, [0, 0, 0]).rotate([0, 35, 0]).translate([landing - 0.04, sill + 0.006, -0.62 + k * 0.248])));
  p.add("mark", () => [box([0.03, 0.26, 0.14], 0.006, [0.6, 1.52, -1.3]), cylinder(0.075, 0.42, 0.02, [landing, sill + 0.52, 0.85], "y", 10)]);
  p.add("shell", () => box([0.03, 0.26, 0.14], 0.006, [0.6, 1.52, -1.13]));
  p.add("brass", () => cylinder(0.03, 0.1, 0.008, [landing, sill + 0.78, 0.85], "y", 8));
  p.add("frame", () => box([0.05, 0.42, 0.62], 0.02, [0.57, 1.52, -1.3]));
  // The landing's beams, and its legs from the far corners down into the ground on poured pads.
  p.add("frame", () => [-1, 1].flatMap(side => {
    const z = side * 0.75, ground = p.ground(landing, z), top = sill - 0.05, bottom = ground - 0.3;
    return [box([landing - 0.05, 0.09, 0.07], 0.015, [0.12 + landing / 2, sill - 0.07, z]), box([0.07, top - bottom, 0.07], 0.015, [landing, (top + bottom) / 2, z])];
  }));
  p.add("footing", () => [-1, 1].map(side => box([0.3, 0.12, 0.3], 0.02, [landing, p.ground(landing, side * 0.75) + 0.02, side * 0.75])));
  // The saddle the tunnel rests on: a poured block under it, hollowed to its round.
  p.add("footing", () => {
    const low = Math.min(...[-0.9, 0.9].flatMap(z => [p.ground(-0.75, z), p.ground(-0.15, z)])) - 0.2, top = axis - radius + 0.3;
    return box([0.6, top - low, 1.8], 0.03, [-0.45, (top + low) / 2, 0]).subtract(cylinder(radius + 0.01, 0.8, 0.02, [-0.45, axis, 0], "x", 28));
  });
  if (treads > 0) {
    // Treads grated as the landing is, each with a barred nosing, on stringers from the landing's beams to pads at the
    // foot; its rails run on down from the landing's.
    const step = (k: number) => ({ from: landing + (k - 1) * STAIR.going, top: sill - k * rise });
    p.add("steel", () => Array.from({ length: treads }, (_, i) => step(i + 1)).flatMap(({ from, top }) =>
      [0.07, 0.19].map(dx => box([0.1, 0.04, 1.5], 0.01, [from + dx, top - 0.04, 0]))));
    p.add("trim", () => Array.from({ length: treads }, (_, i) => step(i + 1)).map(({ from, top }) => box([0.05, 0.03, 1.5], 0.008, [from + STAIR.going - 0.03, top + 0.005, 0])));
    p.add("frame", () => [-1, 1].map(side => strut([landing, sill - 0.1, side * 0.75], [end + 0.1, p.ground(end + 0.1, side * 0.75) + 0.02, side * 0.75], [0.07, 0.16], 0.015)));
    p.add("footing", () => [-1, 1].map(side => box([0.3, 0.12, 0.3], 0.02, [end + 0.1, p.ground(end + 0.1, side * 0.75) + 0.02, side * 0.75])));
    p.add("steel", () => [-1, 1].flatMap(side => {
      const z = side * 0.75, low = foot + rise;
      return [rod([end, p.ground(end, z), z], [end, low + 1, z], 0.025, 6), rod([landing, sill + 1, z], [end, low + 1, z], 0.025, 6),
        rod([landing, sill + 0.55, z], [end, low + 0.55, z], 0.018, 6)];
    }));
    for (let k = 1; k <= treads; k++) p.solid([step(k).from, sunk, -0.8], [step(k).from + STAIR.going, step(k).top, 0.8], SOLID.top);
  }
  p.relief(-back, -radius, 0.12, radius, (_, z) => Math.abs(z) < radius ? axis + Math.sqrt(radius * radius - z * z) : null);
  p.solid([0.12, sunk, -0.8], [landing + 0.08, sill, 0.8], SOLID.top);
}

// ---- sacks -------------------------------------------------------------------------------------------

/** A course of dust-filled sacks laid end to end through `points` (this frame, on the ground), `courses` high in running bond, each course set `back` toward `inward`. */
function sacks(p: Piece, points: readonly Vec2[], courses: number, inward: (at: Vec2) => Vec2, key: string): void {
  p.add("sack", () => {
    const random = rng(`settlement:sacks:${key}`), out: Manifold[] = [], LONG = 0.7, TALL = 0.21;
    // The run's length, walked a sack at a time.
    const lengths = points.slice(1).map((point, i) => Math.hypot(point[0] - points[i]![0], point[1] - points[i]![1]));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const at = (d: number): { at: Vec2; yaw: number } => {
      let left = Math.min(Math.max(d, 0), total - 1e-6);
      for (let i = 0; i < lengths.length; i++) {
        if (left <= lengths[i]! || i === lengths.length - 1) {
          const a = points[i]!, b = points[i + 1]!, t = left / lengths[i]!;
          return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]) };
        }
        left -= lengths[i]!;
      }
      throw new Error("sacks: no run");
    };
    for (let course = 0; course < courses; course++) {
      for (let d = LONG / 2 + (course % 2) * LONG / 2; d < total - LONG / 3; d += LONG * 1.02) {
        const spot = at(d), [ix, iz] = inward(spot.at), set = course * 0.16, x = spot.at[0] + ix * set, z = spot.at[1] + iz * set;
        out.push(roundedBox([LONG * (0.94 + random() * 0.1), TALL * (0.92 + random() * 0.16), 0.38], 0.085, [0, 0, 0], 4)
          .rotate([(random() - 0.5) * 6, spot.yaw * DEGREES + (random() - 0.5) * 9, 0])
          .translate([x, p.ground(x, z) + TALL * (course + 0.45), z]));
      }
    }
    return out;
  });
}

// ---- the habitat --------------------------------------------------------------------------------------

/** A habitat can: how long it is head to head and its radius (m). */
export interface Habitat { length: number; radius: number }
/** How much of a can's radius is sunk, its head's depth as a share of its radius, and its plates' width. */
const CAN = { sunk: 0.3, head: 0.45, plate: 2.4, port: 38 } as const;

/**
 * A habitat can along this frame's x, its airlock at its +x head and its equipment hatch at the other: the shell, the
 * hoops over its plate joints, ports high on both flanks, the crest's tray, radiators, stack and aerial, and the dust
 * banked up both flanks behind sacks.
 */
export function habitat(p: Piece, { length, radius: R }: Habitat, key: string): void {
  const { Manifold } = manifold(), h = length / 2, A = R * (1 - CAN.sunk), D = R * CAN.head, body = length - 2 * D;
  const head = (end: number): Vec2[] => Array.from({ length: 6 }, (_, i) => {
    const a = (i + 1) / 6 * Math.PI / 2;
    return [R * Math.sin(a), end * (h - D * (1 - Math.cos(a)))] as Vec2;
  });
  // The shell, in plate two metres a side on the plating's map: a plate to a bay along the can, their ends under the
  // hoops, and `rows` round it, the wrap under the ground.
  const bay = body / Math.max(2, Math.round(body / CAN.plate)), rows = Math.round(TAU * R / 2);
  p.plated(() => lathe([[0, -h], ...head(-1), ...head(1).reverse(), [0, h]], [0, A, 0], "x", 40),
    at => [(at[0] + body / 2) * 2 / bay + 1, Math.atan2(at[2], at[1] - A) / TAU * 2 * rows], { v: 2 * rows });

  // A hoop over every plate joint, bolted through where it shows above the bank.
  const bays = Math.max(2, Math.round(body / CAN.plate)), stations = Array.from({ length: bays + 1 }, (_, k) => -body / 2 + k * body / bays);
  p.add("frame", () => stations.map(x => ring(R - 0.04, R + 0.1, 0.26, 0.03, [x, A, 0], "x", 40)));
  p.add("steel", () => stations.map(x => studs(ringSites(R + 0.1, 30, [x, A, 0], "x", "out").filter(site => site.at[1] > A + R * 0.1), 0.14, 0.045)));
  // Each ring is plates lapped along the can and riveted through the lap, the laps stepped round from ring to ring; a
  // band of the dress's trim is painted round the ring by the door.
  const round = (turn: number, r: number): Vec3 => [0, A + Math.cos(turn) * r, Math.sin(turn) * r];
  const laps = stations.slice(1, -1).flatMap((x, k) => [-1, 1].flatMap(side => [0.3, 1.25].map(turn => ({ from: stations[k]! + 0.13, to: x - 0.13, turn: side * (turn + (k % 2) * 0.2) }))));
  p.add("shell", () => laps.map(({ from, to, turn }) => {
    const a = round(turn - 0.014, R + 0.012), b = round(turn + 0.014, R + 0.012), c = round(turn, R - 0.03);
    return hull([[from, a[1], a[2]], [from, b[1], b[2]], [from, c[1], c[2]], [to, a[1], a[2]], [to, b[1], b[2]], [to, c[1], c[2]]]);
  }));
  p.add("steel", () => laps.map(({ from, to, turn }) => {
    const at = round(turn + 0.045 * Math.sign(turn), R - 0.005), count = Math.round((to - from) / 0.4);
    return studs(Array.from({ length: count }, (_, i) => ({ at: [from + (i + 0.5) * (to - from) / count, at[1], at[2]] as Vec3, normal: [0, Math.cos(turn), Math.sin(turn)] as Vec3 })), 0.1, 0.03, "rivet");
  }));
  p.add("trim", () => ring(R - 0.02, R + 0.014, stations[bays]! - stations[bays - 1]! - 0.9, 0.012, [(stations[bays]! + stations[bays - 1]!) / 2, A, 0], "x", 40));

  // Ports: one a bay each side, round in a bolted rim, set where the flank turns up out of the bank.
  const mount = (shape: Manifold, along: number, side: number): Manifold => {
    const turned = shape.translate([0, 0, R - 0.05]).rotate([-CAN.port, 0, 0]);
    return (side < 0 ? turned.rotate([0, 180, 0]) : turned).translate([along, A, 0]);
  };
  const ports = stations.slice(1).flatMap((x, k) => [-1, 1].map(side => [(x + stations[k]!) / 2, side] as const));
  p.add("frame", () => ports.flatMap(([along, side]) => [
    mount(ring(0.36, 0.52, 0.16, 0.03, [0, 0, 0.03], "z", 20), along, side),
    mount(studs(ringSites(0.44, 10, [0, 0, 0.11], "z", 1), 0.07, 0.025), along, side),
  ]));
  p.add("brass", () => ports.map(([along, side]) => mount(band(0.36, 0.022, [0, 0, 0.08], "z", 20), along, side)));
  p.add("window", () => ports.map(([along, side]) => mount(cylinder(0.36, 0.06, 0.01, [0, 0, 0.03], "z", 20), along, side)));

  // The crest: a tray of conduit on stand-offs, one conduit carried on down the head to the airlock's lamp.
  const top = A + R;
  p.add("frame", () => [box([body - 0.6, 0.06, 0.36], 0.02, [0, top + 0.14, 0]), ...stations.map(x => box([0.1, 0.2, 0.3], 0.02, [x, top + 0.05, 0]))]);
  p.add("steel", () => [-0.09, 0.09].map(z => rod([-body / 2 + 0.3, top + 0.21, z], [body / 2 - 0.3, top + 0.21, z], 0.04, 6)));
  p.add("rubber", () => hose([[body / 2 - 0.35, top + 0.21, 0.09], [h - D, top + 0.07, 0.09], [h - D * 0.5, A + R * 0.87 + 0.07, 0.09],
    [h - D * 0.13 + 0.06, A + R * 0.5, 0.09], [h + 0.2, LOCK.sill + 2.52, 0.09]], 0.035, 6));

  // Radiators: finned plates stood off the shell either side of the crest, a pair to every six metres of body.
  const pairs = Math.max(1, Math.round(body / 6)), lean = 34 / DEGREES;
  for (let k = 0; k < pairs; k++) for (const side of [-1, 1]) {
    const x = -body / 2 + (k + 0.5) * body / pairs + side * 0.5, out: Vec3 = [0, Math.cos(lean), side * Math.sin(lean)];
    const on = (d: number, dx: number): Vec3 => [x + dx, A + out[1] * (R + d), out[2] * (R + d)];
    const set = (shape: Manifold) => shape.rotate([side * lean * DEGREES, 0, 0]).translate(on(0.5, 0));
    p.add("chrome", () => set(box([2, 0.04, 1], 0.012, [0, 0, 0])));
    p.add("steel", () => Array.from({ length: 9 }, (_, f) => set(box([0.025, 0.12, 0.94], 0.008, [-0.88 + f * 0.22, 0.07, 0]))));
    p.add("frame", () => [-0.7, 0.7].map(dx => strut(on(-0.05, dx), on(0.5, dx), [0.07, 0.07], 0.012)));
  }

  // The vent stack with its cowl, and the whip aerial on its insulator.
  const stack: Vec3 = [-body / 2 + 1.2, top - 0.12, 0.62], whip: Vec3 = [body / 2 - 1.2, top - 0.1, -0.6];
  p.add("frame", () => [cylinder(0.13, 1.4, 0.01, [stack[0], stack[1] + 0.7, stack[2]], "y", 12),
    lathe([[0, 0], [0.25, 0], [0.12, 0.17], [0, 0.17]], [stack[0], stack[1] + 1.38, stack[2]], "y", 12)]);
  p.add("steel", () => [ring(0.13, 0.25, 0.06, 0.015, [stack[0], stack[1] + 0.16, stack[2]], "y", 12), rod(whip, [whip[0], whip[1] + 3.4, whip[2]], 0.018, 5)]);
  p.add("brass", () => [cylinder(0.06, 0.3, 0.012, [whip[0], whip[1] + 0.2, whip[2]], "y", 8), sphere(0.045, [whip[0], whip[1] + 3.4, whip[2]], 6)]);

  // The equipment hatch on the far head: a bolted cover with a lifting bar.
  p.add("shell", () => cylinder(0.7, 0.14, 0.03, [-h - 0.03, A, 0], "x", 20));
  p.add("frame", () => [ring(0.6, 0.8, 0.1, 0.02, [-h - 0.07, A, 0], "x", 20), studs(ringSites(0.7, 12, [-h - 0.12, A, 0], "x", -1), 0.08, 0.03)]);
  p.add("brass", () => [rod([-h - 0.22, A, -0.25], [-h - 0.22, A, 0.25], 0.025, 6), rod([-h - 0.1, A, -0.25], [-h - 0.22, A, -0.25], 0.02, 6), rod([-h - 0.1, A, 0.25], [-h - 0.22, A, 0.25], 0.02, 6)]);

  airlock(p.sub([h + 0.9, 0, 0]), 0.9 + D * 0.4);

  // The bank up both flanks, and two courses of sacks round its toe. Its toe follows the ground and its crest stays
  // on the shell: one bank level with the can's middle stood out over a slope at the downhill end, its underside bare.
  const reach = { x: h - 0.2, z: R * 0.8, off: R * 0.75 }, crest = R * 0.95;
  p.add("dust", () => [-1, 1].map(side => Manifold.sphere(1, 28).scale([reach.x, crest, reach.z]).translate([0, 0, side * reach.off])
    .warp(v => { v[1] += p.ground(v[0], v[2]) * (1 - Math.min(1, Math.max(0, v[1] / crest))); })));
  for (const side of [-1, 1]) {
    const toe: Vec2[] = Array.from({ length: 25 }, (_, i) => {
      const a = (-80 + i * 160 / 24) / DEGREES;
      return [Math.sin(a) * (reach.x + 0.1), side * (reach.off + Math.cos(a) * (reach.z + 0.1))];
    });
    sacks(p, toe, 2, ([x, z]) => { const dx = -x / reach.x ** 2, dz = -(z - side * reach.off) / reach.z ** 2, l = Math.hypot(dx, dz); return [dx / l, dz / l]; }, `${key}:${side}`);
  }

  // What three months unkept have left on it, and what the families hang on a can they live in: streaks run down
  // from the ports, dust climbs the flanks out of the bank, one plate replaced and never painted, a second stripe by
  // the door, a conduit along one flank and a hand rail along the other, and guys from the hoops to stakes. In clean
  // enamel alone a can read as a model of one.
  const random = rng(`settlement:habitat:${key}`), out = (turn: number): Vec3 => [0, Math.cos(turn), Math.sin(turn)];
  /** A strip lying on the shell from `from` to `to` (each its x, its turn from the crest and its half width), `lift` proud. */
  const strip = (from: readonly [number, number, number], to: readonly [number, number, number], lift = 0.014): Manifold[] => {
    const steps = Math.max(1, Math.ceil(Math.abs(to[1] - from[1]) / 0.12));
    return Array.from({ length: steps }, (_, i) => hull([i / steps, (i + 1) / steps].flatMap(t => {
      const x = from[0] + (to[0] - from[0]) * t, turn = from[1] + (to[1] - from[1]) * t, half = from[2] + (to[2] - from[2]) * t;
      return [R - 0.02, R + lift].flatMap(r => { const [, y, z] = round(turn, r); return [-half, half].map(dx => [x + dx, y, z] as Vec3); });
    })));
  };
  const under = Math.PI / 2 - CAN.port / DEGREES + 0.5 / R;
  p.add("grime", () => ports.flatMap(([along, side]) => [-0.24, 0.04, 0.28].flatMap(dx =>
    strip([along + dx, side * under, 0.05 + random() * 0.04], [along + dx + (random() - 0.5) * 0.06, side * (under + 0.12 + random() * 0.3), 0.015]))));
  // One low skirt of dust along each flank, its top uneven by a hand's width. Tongues up the shell were tried twice:
  // pointed they read as icicles hung upside down, blunt as battlements across the door's band.
  const lengths = Math.round(body / 0.6), each = body / lengths;
  p.add("dust", () => [-1, 1].flatMap(side => Array.from({ length: lengths }, (_, i) =>
    strip([-body / 2 + (i + 0.5) * each, side * 1.62, each / 2], [-body / 2 + (i + 0.5) * each, side * (1.45 - random() * 0.07), each / 2], 0.02)).flat()));
  const patch = { x: (stations[0]! + stations[1]!) / 2 - 0.02, half: (stations[1]! - stations[0]!) / 2 - 0.24, top: 0.16, low: 0.56 };
  p.add("primer", () => strip([patch.x, patch.top, patch.half], [patch.x, patch.low, patch.half], 0.02));
  p.add("mark", () => ring(R - 0.02, R + 0.016, 0.1, 0.006, [stations[bays - 1]! + 0.3, A, 0], "x", 40));
  const hold = 1.2, guyed = bays > 2 ? [1, bays - 1] : [1];
  p.add("steel", () => [
    studs([patch.top + 0.035, patch.low - 0.035].flatMap(turn => Array.from({ length: Math.round(2 * patch.half / 0.3) }, (_, i) => {
      const [, y, z] = round(turn, R + 0.02);
      return { at: [patch.x - patch.half + 0.15 + i * 0.3, y, z] as Vec3, normal: out(turn) };
    })), 0.07, 0.025, "rivet"),
    // The conduit down the -z flank under the ports, and the stand-offs of the rail on the other.
    (() => { const [, y, z] = round(-hold, R + 0.08); return rod([stations[0]!, y, z], [stations[bays]!, y, z], 0.035, 6); })(),
    ...stations.map(x => { const a = round(hold, R - 0.02), b = round(hold, R + 0.13); return rod([x, a[1], a[2]], [x, b[1], b[2]], 0.02, 5); }),
    ...guyed.flatMap(k => [-1, 1].map(side => { const [, y, z] = round(side * 1.02, R + 0.1), stake = side * (reach.off + reach.z + 1.1); return rod([stations[k]!, y, z], [stations[k]!, p.ground(stations[k]!, stake) + 0.05, stake], 0.018, 5); })),
  ]);
  p.add("brass", () => { const [, y, z] = round(hold, R + 0.13); return rod([stations[0]! - 0.15, y, z], [stations[bays]! + 0.15, y, z], 0.026, 6); });
  p.add("frame", () => [
    ...stations.map(x => { const [, y, z] = round(-hold, R + 0.1); return box([0.3, 0.22, 0.16], 0.02, [x, y, z]); }),
    ...guyed.flatMap(k => [-1, 1].map(side => { const stake = side * (reach.off + reach.z + 1.1); return box([0.14, 0.2, 0.14], 0.02, [stations[k]!, p.ground(stations[k]!, stake) + 0.06, stake]); })),
  ]);

  // Its solids: the shell, its banks and their sacks as drawn, stepped in squares a body stands on, with the crest's
  // tray, radiators and stack on top, so a captain jumps up the bank and walks the crest. Slices as high as the crest
  // and as wide as the banks stood a wall in the air beside the flanks, never stood on.
  const shoulder = h - D, toe = { x: reach.x + 0.3, z: reach.z + 0.3 }, rack = (body - 0.6) / 2;
  const shell = (x: number, z: number): number | null => {
    const r = Math.abs(x) <= shoulder ? R : R * Math.sqrt(Math.max(0, 1 - ((Math.abs(x) - shoulder) / D) ** 2));
    return Math.abs(z) < r ? A + Math.sqrt(r * r - z * z) : null;
  };
  const banked = (x: number, z: number): number | null => {
    let y: number | null = null;
    for (const side of [-1, 1]) {
      const across = z - side * reach.off, inside = 1 - (x / reach.x) ** 2 - (across / reach.z) ** 2, g = p.ground(x, z);
      if (inside > 0) { const e = crest * Math.sqrt(inside); y = Math.max(y ?? -Infinity, e + g * (1 - e / crest)); }
      if ((x / toe.x) ** 2 + (across / toe.z) ** 2 < 1) y = Math.max(y ?? -Infinity, g + 0.42);
    }
    return y;
  };
  const gear = (x: number, z: number): number | null => {
    let y: number | null = Math.abs(x) <= rack && Math.abs(z) <= 0.18 ? top + 0.25 : null;
    if (Math.hypot(x - stack[0], z - stack[2]) <= 0.25) y = Math.max(y ?? -Infinity, stack[1] + 1.55);
    for (let k = 0; k < pairs; k++) for (const side of [-1, 1]) {
      // A radiator's plate leans out from the crest: highest along its inner edge, its fins standing proud of it.
      const cx = -body / 2 + (k + 0.5) * body / pairs + side * 0.5, cy = A + Math.cos(lean) * (R + 0.5), cz = side * Math.sin(lean) * (R + 0.5);
      if (Math.abs(x - cx) <= 1 && Math.abs(z - cz) <= 0.5 * Math.cos(lean)) y = Math.max(y ?? -Infinity, cy - side * (z - cz) * Math.tan(lean) + 0.15);
    }
    return y;
  };
  const wide = toe.z + reach.off;
  p.relief(-h - 0.1, -wide, h + 0.1, wide, (x, z) => {
    const heights = [shell(x, z), banked(x, z), gear(x, z)].filter(y => y !== null);
    return heights.length ? Math.max(...heights) : null;
  });
}

// ---- the farm dome ------------------------------------------------------------------------------------

/** A glazed dome: its radius and how many trees grow under it. `ruined`: its farm failed (below). */
export interface Dome { radius: number; trees: number; ruined?: true }
const DOME = { wall: 1.1, floor: 0.58 } as const;
/**
 * Whether a point of a ruined dome's bowl, `at` on the unit sphere over its spring, lies in the bite something took out
 * of it toward the road: everything above its lowest courses across a quarter of the way round.
 */
function biteOf([x, y, z]: Readonly<Vec3>): boolean {
  const bite = Math.atan2(-0.85, 0.5), off = Math.atan2(z, x) - bite;
  return y > 0.22 && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < 0.75;
}

/**
 * A glazed bowl `R` across on its kerbed ring wall: the wall, its buttresses and bolted kerb, the geodesic lattice of
 * struts and hubs over it and its glass. `door`: a walk-in lock's tube, `radius` round a level axis `axis` up, runs out
 * through the bowl along +x, and wall, kerb, glass and struts are cut back to it.
 */
function glazing(p: Piece, R: number, key: string, ruined?: true, door?: { axis: number; radius: number }): void {
  const { wall } = DOME, spring = wall + 0.1, piers = Math.max(12, Math.round(TAU * R / 5)), lines = Math.max(48, Math.round(R * 5));
  const cut = (shape: Manifold) => door ? subtract(shape, cylinder(door.radius, 5, 0.02, [R - 0.5, door.axis, 0], "x", 32)) : shape;
  const through = (at: Vec3) => !!door && at[0] > R - 3 && Math.hypot(at[1] - door.axis, at[2]) < door.radius + 0.15;
  p.plated(() => cut(ring(R - 0.35, R + 0.2, wall, 0.06, [0, wall / 2 - 0.02, 0], "y", lines)), ...around(R, at => at[1] + 1));
  p.add("shell", () => Array.from({ length: piers }, (_, k) => box([0.5, wall * 0.9, 0.5], 0.05, [0, wall * 0.42, R + 0.32]).rotate([0, (k + 0.5) * 360 / piers, 0])));
  p.add("frame", () => cut(ring(R - 0.14, R + 0.14, 0.14, 0.03, [0, wall + 0.05, 0], "y", lines).add(studs(ringSites(R + 0.14, Math.max(36, Math.round(R * 4)), [0, wall + 0.05, 0], "y", "out"), 0.09, 0.03))));

  // The lattice: a geodesic's upper half, its lowest points brought down onto the kerb. A finer one on a big bowl
  // (panes two metres across) was 35,000 triangles of struts and hubs.
  const { points, faces } = icosphere(2);
  const kept = faces.filter(face => (points[face[0]]![1] + points[face[1]]![1] + points[face[2]]![1]) / 3 > 0.03);
  const on = (i: number, r = R): Vec3 => {
    const [x, y, z] = points[i]!;
    if (y > 0.07) return [x * r, spring + y * r, z * r];
    const l = Math.hypot(x, z);
    return [x / l * r, spring, z / l * r];
  };
  const used = [...new Set(kept.flat())], edges = new Map<string, readonly [number, number]>();
  for (const face of kept) for (let k = 0; k < 3; k++) {
    const a = face[k]!, b = face[(k + 1) % 3]!;
    edges.set(a < b ? `${a},${b}` : `${b},${a}`, [a, b]);
  }
  const long = ([a, b]: readonly [number, number]) => Math.hypot(...on(a).map((value, c) => value - on(b)[c]!)) > 0.2;
  // Ruined, something came through one side: a bite out of the lattice toward the road, and a pane or a strut gone
  // here and there round the rest. Lost only here and there, a holed dome read as a whole one.
  const stands = rng(`settlement:dome:${key}:ruin`), strut = Math.max(0.04, R * 0.0045);
  const bitten = (i: number) => !!ruined && biteOf(points[i]!);
  p.add("frame", () => [...edges.values()].filter(long).filter(([a, b]) => !bitten(a) && !bitten(b) && (!ruined || stands() > 0.1))
    .filter(([a, b]) => !through(on(a)) && !through(on(b)) && !through(lerp3(on(a), on(b), 0.5))).map(([a, b]) => rod(on(a), on(b), strut, 4)));
  p.add("steel", () => used.filter(i => !bitten(i) && !through(on(i))).map(i => sphere(strut * 2.1, on(i), 4)));
  // Whole, the glass is one faceted shell; ruined, each pane that held is its own.
  p.add("glass", () => ruined
    ? kept.filter(face => !face.some(bitten) && stands() > 0.36).map(face => hull([...face.map(i => on(i, R - 0.04)), ...face.map(i => on(i, R - 0.07))]))
    : cut(hull(used.map(i => on(i, R - 0.04)))));
}

/**
 * A farm dome: a kerbed ring wall with buttresses, a lattice of struts and hubs glazed in flat panes, an airlock out of
 * its +x side, and under the glass a soil floor, a raised bed, a hoop of grow lamps and fruit trees. A ruined one has
 * lost a third of its panes and some of its struts, its lamps are out and its trees stand bare.
 */
export function dome(p: Piece, { radius: R, trees, ruined }: Dome, key: string): void {
  const { wall, floor } = DOME, spring = wall + 0.1, random = rng(`settlement:dome:${key}`);
  glazing(p, R, key, ruined);

  // Under the glass: soil, a raised bed, a standpipe, a hoop of grow lamps hung from the lattice, and the trees.
  p.add("soil", () => [cylinder(R - 0.4, 0.5, 0.03, [0, floor - 0.25, 0], "y", 32), ring(R * 0.5, R * 0.5 + 0.9, 0.3, 0.04, [0, floor + 0.14, 0], "y", 24)]);
  p.add("wood", () => [ring(R * 0.5 - 0.08, R * 0.5, 0.36, 0.02, [0, floor + 0.14, 0], "y", 24), ring(R * 0.5 + 0.9, R * 0.5 + 0.98, 0.36, 0.02, [0, floor + 0.14, 0], "y", 24)]);
  const hoop = { r: R * 0.4, y: spring + R * 0.78 };
  p.add("steel", () => [band(hoop.r, 0.03, [0, hoop.y, 0], "y", 24), rod([R * 0.72, floor, 0.6], [R * 0.72, floor + 1.1, 0.6], 0.035, 6),
    ...Array.from({ length: 4 }, (_, k) => { const a = k * TAU / 4 + 0.4, c = Math.cos(a), s = Math.sin(a); return rod([c * hoop.r, hoop.y, s * hoop.r], [c * R * 0.5, spring + R * 0.86, s * R * 0.5], 0.015, 4); })]);
  p.add("valve", () => wheel([R * 0.72, floor + 1.1, 0.6], 0.12, "y"));
  p.add(ruined ? "frame" : "warm", () => Array.from({ length: 6 }, (_, k) => box([0.6, 0.06, 0.2], 0.02, [0, hoop.y - 0.08, hoop.r]).rotate([0, k * 60, 0])));
  for (let t = 0; t < trees; t++) {
    const a = random() * TAU, d = trees === 1 ? 0 : R * 0.5 + 0.45, tall = R * (0.62 + random() * 0.2);
    const foot: Vec3 = [Math.cos(a + t * TAU / trees) * d, floor + 0.25, Math.sin(a + t * TAU / trees) * d];
    tree(p, foot, tall, `${key}:${t}`, random, ruined);
    p.solid([foot[0] - 0.16, -1, foot[2] - 0.16], [foot[0] + 0.16, floor + 1.4, foot[2] + 0.16], SOLID.top);
  }

  airlock(p.sub([R + 1.05, 0, 0]), 1.7);
  // Its solid: the bowl as drawn, stepped in half-metre squares a body stands on. Through a ruined one's bite a body
  // drops in onto its soil and its raised bed.
  p.relief(-R, -R, R, R, (x, z) => {
    const d = Math.hypot(x, z);
    if (d > R) return null;
    const up = Math.sqrt(R * R - d * d);
    if (!ruined || !biteOf([x / R, up / R, z / R])) return spring + up;
    return d >= R * 0.5 && d <= R * 0.5 + 0.98 ? floor + 0.32 : floor;
  }, { cell: 0.5, level: 0.1 });
}

/**
 * A plum or a tomato `radius` across at `at`: an icosahedron, twenty faces, shaded round by the `plum` finish. An
 * eight-face ball kept a diamond's outline however smooth its shading, and read as a cut gem in play.
 */
const ICOSAHEDRON = icosphere(0).points;
const berry = (radius: number, at: Vec3) => hull(ICOSAHEDRON.map(([x, y, z]) => [at[0] + x * radius, at[1] + y * radius, at[2] + z * radius] as Vec3));

/**
 * A fruit tree `tall` metres high at `foot`: a trunk forking into limbs, a leaf mass on each tip and one crowning the
 * fork, plums among the leaves. `bare`: dead, its limbs alone.
 */
function tree(p: Piece, foot: Vec3, tall: number, key: string, random: () => number, bare = false): void {
  const fork = tall * 0.4, root = tall * 0.045, at = (y: number): Vec3 => [foot[0], foot[1] + y, foot[2]];
  const wood: MeshData[] = [limb(at(0), at(fork), root * 1.3, root, 6)], leaves: MeshData[] = [], fruit: Vec3[] = [];
  const limbs = 3 + Math.floor(random() * 2), turn = random() * TAU;
  for (let k = 0; k < limbs; k++) {
    const a = turn + k * TAU / limbs + (random() - 0.5) * 0.5, out = tall * (0.18 + random() * 0.06);
    const tip: Vec3 = [foot[0] + Math.cos(a) * out, foot[1] + fork + tall * (0.2 + random() * 0.08), foot[2] + Math.sin(a) * out];
    wood.push(limb(at(fork - 0.2), tip, root * 0.6, root * 0.32, 6, a));
    const r = tall * (0.16 + random() * 0.05);
    leaves.push(leafMass([tip[0], tip[1] + r * 0.2, tip[2]], [r, r * 0.64, r], `settlement:${key}:${k}`));
    for (let f = 0; f < 3; f++) {
      const fa = random() * TAU;
      fruit.push([tip[0] + Math.cos(fa) * r * 0.85, tip[1] - r * (0.15 + random() * 0.3), tip[2] + Math.sin(fa) * r * 0.85]);
    }
  }
  const crown = tall * 0.19;
  leaves.push(leafMass([foot[0], foot[1] + fork + tall * 0.42, foot[2]], [crown, crown * 0.64, crown], `settlement:${key}:crown`));
  p.add(bare ? "deadwood" : "bark", () => wood);
  if (bare) return;
  p.add("canopy", () => leaves);
  p.add("plum", () => fruit.map(spot => sphere(0.07, spot, 6)));
}

/**
 * An orchard plum `tall` metres high at `foot`, grown and pruned as one is: a short gnarled trunk, flared and rooted at
 * the foot, a burl where an old limb was cut, opened at a third of its height into four or five scaffold limbs. Each
 * limb bends out and up and forks into branches, each branch into twigs. The leaves grow in clusters at the branch
 * and twig ends, many small crowns making one open canopy, and the plums hang in bunches under the twig clusters.
 * From afar the canopy is a coarse lobe to a scaffold limb (`Piece.addFarCanopy`).
 */
function plumTree(p: Piece, foot: Vec3, tall: number, key: string): void {
  const random = rng(`settlement:plum:${key}`), r = tall * 0.03, fork = tall * 0.32, turn = random() * TAU;
  const wood: MeshData[] = [], bare: MeshData[] = [], leaves: MeshData[] = [], far: Lobe[] = [], plums: Vec3[] = [];
  const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const toward = (a: number, out: number, rise: number): Vec3 => [Math.cos(a) * out, rise, Math.sin(a) * out];
  /**
   * A bough from `a` to `b`, `r0` to `r1` across, kinked off its line at its middle as an old limb grows. `scaffold`:
   * drawn from afar too, four-sided.
   */
  const bough = (a: Vec3, b: Vec3, r0: number, r1: number, sides: number, scaffold = false) => {
    const kink = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 0.18, twist = random() * TAU;
    const mid = add(lerp3(a, b, 0.5), [(random() - 0.5) * kink, (random() - 0.5) * kink * 0.5, (random() - 0.5) * kink]);
    wood.push(limb(a, mid, r0, (r0 + r1) / 2, sides, twist), limb(mid, b, (r0 + r1) / 2, r1, sides, twist));
    if (scaffold) bare.push(limb(a, mid, r0, (r0 + r1) / 2, 4, twist), limb(mid, b, (r0 + r1) / 2, r1, 4, twist));
  };
  /** A leaf cluster `size` across at a branch or twig end: two coarse lobes, one over the end and one leant off it. */
  const cluster = (at: Vec3, size: number, lean: number) => leaves.push(leafLobes([
    { at: add(at, [0, size * 0.3, 0]), r: [size * 1.1, size * 0.72, size * 1.1] },
    { at: add(at, [Math.cos(lean) * size * 0.75, size * 0.55, Math.sin(lean) * size * 0.75]), r: [size * 0.85, size * 0.6, size * 0.85] },
  ], add(at, [0, size * 0.4, 0]), [size * 1.6, size, size * 1.6], `settlement:plum:${key}:${leaves.length}`, undefined, Infinity));

  // The foot: a flare and four roots running into the soil; the trunk in two crooked lengths.
  wood.push(limb(add(foot, [0, -0.05, 0]), add(foot, [0, 0.3, 0]), r * 1.9, r * 1.1, 8));
  for (let k = 0; k < 4; k++) {
    const a = turn + k * TAU / 4 + (random() - 0.5) * 0.6;
    const root = add(foot, toward(a, r * 3.4, -0.03));
    wood.push(limb(add(foot, [0, 0.14, 0]), root, r * 0.62, r * 0.18, 5, a));
    bare.push(limb(add(foot, [0, 0.14, 0]), root, r * 0.62, r * 0.18, 4, a));
  }
  const knee = add(foot, [(random() - 0.5) * 0.16, fork * 0.5, (random() - 0.5) * 0.16]), crotch = add(foot, [(random() - 0.5) * 0.22, fork, (random() - 0.5) * 0.22]);
  wood.push(limb(add(foot, [0, 0.25, 0]), knee, r * 1.12, r, 8, turn), limb(knee, crotch, r, r * 0.86, 8, turn + 0.4));
  bare.push(limb(add(foot, [0, -0.05, 0]), knee, r * 1.5, r, 5, turn), limb(knee, crotch, r, r * 0.86, 5, turn + 0.4));
  const burl = add(lerp3(knee, crotch, 0.4), toward(turn + 2, r * 0.75, 0));

  // The scaffold limbs, each to an elbow and on to its end; two branches off the end and one off the elbow, two
  // twigs off each branch, a leaf cluster on every branch and twig, and plums under most twigs.
  const limbs = 4 + (random() < 0.5 ? 1 : 0);
  for (let k = 0; k < limbs; k++) {
    const a = turn + k * TAU / limbs + (random() - 0.5) * 0.4, bend = a + (random() - 0.5) * 0.5;
    const elbow = add(crotch, toward(a, tall * 0.14, tall * 0.13)), end = add(elbow, toward(bend, tall * 0.12, tall * 0.15));
    bough(add(crotch, [0, -0.08, 0]), elbow, r * 0.62, r * 0.46, 6, true);
    bough(elbow, end, r * 0.46, r * 0.3, 6, true);
    far.push({ at: add(end, [0, tall * 0.03, 0]), r: [tall * 0.2, tall * 0.13, tall * 0.2] });
    // A mass of leaf over each limb's end, under its branches' clusters. With clusters at the branch and twig ends
    // alone, up close the crown came apart into lollipops on bare sticks, the sky through every gap.
    cluster(end, tall * 0.1, bend);
    for (const [from, heading, reach] of [[end, bend - 0.55, 1], [end, bend + 0.55, 1], [elbow, a + (random() < 0.5 ? -1 : 1), 0.8]] as const) {
      const c = heading + (random() - 0.5) * 0.3, branch = add(from, toward(c, tall * 0.11 * reach, tall * (0.05 + random() * 0.05)));
      bough(from, branch, r * 0.26, r * 0.14, 5);
      cluster(branch, tall * 0.085, c);
      for (const side of [-1, 1]) {
        const d = c + side * (0.45 + random() * 0.3), twig = add(branch, toward(d, tall * 0.065, tall * (0.02 + random() * 0.05)));
        wood.push(limb(branch, twig, r * 0.12, r * 0.05, 4, d));
        cluster(twig, tall * 0.075, d);
        if (random() < 0.45) for (let f = 2 + Math.floor(random() * 2); f > 0; f--)
          plums.push(add(twig, [(random() - 0.5) * 0.16, -0.1 - random() * 0.12, (random() - 0.5) * 0.16]));
      }
    }
  }
  // From afar: the trunk and scaffold limbs alone (its branches are a few centimetres across, under the leaves), a
  // coarse lobe of crown to a limb, and each plum an eight-face ball.
  p.add("bark", () => [...wood, berry(r * 0.55, burl)]);
  p.addFar("bark", () => bare, STRAY.wood);
  p.add("canopy", () => leaves);
  p.addFar("canopy", () => leafLobes([...far, { at: add(crotch, [0, tall * 0.5, 0]), r: [tall * 0.22, tall * 0.15, tall * 0.22] }], add(crotch, [0, tall * 0.35, 0]),
    [tall * 0.4, tall * 0.25, tall * 0.4], `settlement:plum:${key}:far`, undefined, Infinity), STRAY.crown);
  p.add("plum", () => plums.map(spot => berry(0.055, spot)));
  p.addFar("plum", () => plums.map(spot => sphere(0.055, spot, 4)), STRAY.fruit);
}

/**
 * How far the orchard's and garden's far stand-ins (`Piece.addFar`) stray from the near shapes, metres: a crown's
 * lobes from its clusters, bare limbs from limbs in twig, an eight-face plum inside a twenty-face one, an eight-face
 * leaf inside a thirty-two-face one. The engine draws each only where its stray is under a quarter pixel.
 */
const STRAY = { crown: 0.3, wood: 0.08, fruit: 0.015, leaf: 0.15 } as const;

// ---- the greenhouse ---------------------------------------------------------------------------------------

/**
 * A walk-in greenhouse: a big glazed bowl (the farm dome's, `R` across) over an orchard and a kitchen garden, entered
 * along +x through a lock (`lock`) whose two doors stand open. A path runs in from the lock across the middle, and a
 * ring path round the orchard. The orchard is two plots of plum trees in rows either side of the path, a drip main
 * along each row, a sprinkler riser in each plot and a long grow lamp hung from the lattice over each row. Round the
 * ring path stand timber raised beds (`bed`), fed off a header round the inside of the wall; the cistern stands across
 * from the door, its fill pipe out through the kerb, and the header's standpipe by the lock. Picked plums wait in
 * crates on the ring path, a picker's ladder under a tree. Its solids: the wall and glass as a ring open at the lock,
 * the glass over the floor a shell a captain climbs onto and a head meets, the lock's tube, and the beds, trunks,
 * risers, cistern, crates and ladder.
 */
export function greenhouse(p: Piece, R: number, key: string): void {
  const { wall } = DOME, random = rng(`settlement:greenhouse:${key}`);
  /** The lattice's underside over (x, z), less a hanger's clearance. */
  const roof = (x: number, z: number) => wall + 0.1 + Math.sqrt(Math.max(0, R * R - x * x - z * z)) - 0.3;
  const tube: Lock = { radius: 2.2, axis: 2, sill: 0.05, from: R - 1.3, to: R + 1.7 };
  glazing(p, R, key, undefined, tube);
  lock(p, tube);
  // The floor is hard-set regolith, flush with the ground walked on: the paths are what the plots and beds leave of it.
  p.add("footing", () => cylinder(R - 0.36, 0.08, 0.02, [0, -0.02, 0], "y", 48));

  // The orchard's two half-round plots, kerbed in a low board round the arc and along the path.
  const PATH = 0.8, orchard = R * 0.64, ARC = 12, SOIL = 0.06, LAMP = 5;
  const edge = (s: number, r: number, y: number): Vec3[] => Array.from({ length: ARC + 1 }, (_, i) => {
    const from = Math.asin(PATH / r), a = from + (Math.PI - 2 * from) * i / ARC;
    return [Math.cos(a) * r, y, s * Math.sin(a) * r];
  });
  for (const s of [-1, 1]) {
    const rim = edge(s, orchard + 0.04, 0.06), riser: Vec3 = [0, SOIL, s * R * 0.36];
    p.add("soil", () => hull([...edge(s, orchard, -0.02), ...edge(s, orchard, SOIL)]));
    p.add("wood", () => [...rim.slice(1).map((b, i) => strut(rim[i]!, b, [0.06, 0.12], 0.012)), strut(rim[0]!, rim[ARC]!, [0.06, 0.12], 0.012)]);
    // The sprinkler riser between the rows, its head clear of the boughs' undersides.
    p.add("steel", () => rod(riser, [0, 1.7, riser[2]], 0.03, 4));
    p.add("brass", () => cylinder(0.07, 0.1, 0.02, [0, 1.75, riser[2]], "y", 6));
    p.solid([-0.06, -1, riser[2] - 0.06], [0.06, 1.8, riser[2] + 0.06], SOLID.top);
  }
  // The plum rows: four trees by the path, two behind them toward the ring.
  let n = 0;
  for (const s of [-1, 1]) for (const { z, xs } of [{ z: 0.23, xs: [-0.46, -0.15, 0.15, 0.46] }, { z: 0.48, xs: [-0.15, 0.15] }]) {
    const row = s * z * R, reach = xs[xs.length - 1]! * R + 0.9, main = row - s * 0.45;
    const windfalls: Vec3[] = [];
    for (const share of xs) {
      const foot: Vec3 = [share * R, SOIL, row], a = random() * TAU, d = 0.5 + random() * 0.9;
      plumTree(p, foot, 3.4 + random() * 0.6, `${key}:${n++}`);
      windfalls.push([foot[0] + Math.cos(a) * d, SOIL + 0.05, foot[2] + Math.sin(a) * d]);
      p.solid([foot[0] - 0.16, -1, row - 0.16], [foot[0] + 0.16, 1.4, row + 0.16], SOLID.top);
    }
    p.add("plum", () => windfalls.map(spot => berry(0.07, spot)));
    p.addFar("plum", () => windfalls.map(spot => sphere(0.07, spot, 4)), STRAY.fruit);
    p.add("rubber", () => rod([-reach, SOIL + 0.02, main], [reach, SOIL + 0.02, main], 0.02, 4));
    const hangs = [-reach + 0.5, 0, reach - 0.5];
    p.add("frame", () => [box([2 * reach, 0.1, 0.32], 0.02, [0, LAMP, row]), ...hangs.map(x => rod([x, LAMP + 0.05, row], [x, roof(x, row), row], 0.015, 4))]);
    p.add("warm", () => box([2 * reach - 0.2, 0.03, 0.22], 0.01, [0, LAMP - 0.06, row]));
  }
  // The picker's stepladder under the outer tree by the door, and two crates of picked plums on the ring path.
  const [lx, lz] = [R * 0.46 - 0.9, R * 0.23 - 0.2];
  p.add("wood", () => [
    ...[-1, 1].flatMap(side => [rod([lx - 0.5, SOIL, lz + side * 0.25], [lx, 1.9, lz + side * 0.18], 0.025, 4), rod([lx + 0.5, SOIL, lz + side * 0.25], [lx, 1.9, lz + side * 0.18], 0.025, 4)]),
    ...Array.from({ length: 5 }, (_, k) => { const t = (k + 1) / 6; return box([0.08, 0.03, 0.5 - t * 0.12], 0.01, [lx - 0.5 + t * 0.5, SOIL + t * (1.9 - SOIL), lz]); }),
  ]);
  p.solid([lx - 0.55, -1, lz - 0.3], [lx + 0.55, 1.9, lz + 0.3], SOLID.top);
  for (const [a, yaw] of [[2.6, 0.3], [2.75, -0.2]] as const) {
    const at: Vec3 = [Math.cos(a) * (orchard + 0.85), 0, Math.sin(a) * (orchard + 0.85)], heap = rng(`settlement:greenhouse:${key}:crate:${a}`);
    p.add("wood", () => box([0.62, 0.3, 0.44], 0.02, [0, 0.15, 0]).rotate([0, yaw * DEGREES, 0]).translate(at));
    const picked = Array.from({ length: 8 }, (): Vec3 => [at[0] + (heap() - 0.5) * 0.4, at[1] + 0.3 + heap() * 0.05, at[2] + (heap() - 0.5) * 0.26]);
    p.add("plum", () => picked.map(spot => berry(0.07, spot)));
    p.addFar("plum", () => picked.map(spot => sphere(0.07, spot, 4)), STRAY.fruit);
    p.solid([at[0] - 0.3, -1, at[2] - 0.3], [at[0] + 0.3, 0.32, at[2] + 0.3], SOLID.top);
  }

  // The beds round the ring path, the cistern where the door's path would meet the far wall.
  const round = R * 0.83, long = round * 0.42, header = R - 0.75, BED = { wide: 1.5, tall: 0.45 };
  for (let k = 1; k < 12; k++) {
    if (k === 6) continue;
    const a = k * TAU / 12, c = Math.cos(a), s = Math.sin(a), out = round + BED.wide / 2;
    bed(p.sub([c * round, 0, s * round], -a - Math.PI / 2), long, k % 4, roof(round, long / 2 - 0.5), `${key}:${k}`);
    // Its feed: up off the header over the outer board, then across to both drip lines.
    p.add("rubber", () => [rod([c * header, 0.22, s * header], [c * (out - 0.1), BED.tall + 0.02, s * (out - 0.1)], 0.02, 4),
      rod([c * (out - 0.1), BED.tall + 0.01, s * (out - 0.1)], [c * (round - 0.45), BED.tall + 0.01, s * (round - 0.45)], 0.018, 4)]);
  }
  // The header round the wall from the standpipe beside the lock to a blind flange its other side, on saddles.
  const HEADER = 24, from = 14 / DEGREES, arc: Vec3[] = Array.from({ length: HEADER + 1 }, (_, i) => {
    const a = from + (TAU - 2 * from) * i / HEADER;
    return [Math.cos(a) * header, 0.22, Math.sin(a) * header];
  });
  const stand = arc[0]!;
  p.add("steel", () => [...arc.slice(1).map((b, i) => rod(arc[i]!, b, 0.045, 4)), rod(stand, [stand[0], 1.15, stand[2]], 0.045, 6)]);
  p.add("frame", () => [...arc.filter((_, i) => i % 3 === 1).map(at => box([0.12, 0.2, 0.12], 0.02, [at[0], 0.1, at[2]])), cylinder(0.09, 0.04, 0.01, arc[HEADER]!, "z", 8)]);
  p.add("valve", () => wheel([stand[0], 1.15, stand[2]], 0.12, "y"));
  p.add("rubber", () => band(0.22, 0.03, [stand[0] - 0.1, 0.6, stand[2]], "x", 10));
  p.solid([stand[0] - 0.15, -1, stand[2] - 0.15], [stand[0] + 0.15, 1.25, stand[2] + 0.15], SOLID.top);

  const cistern = -round;
  p.add("footing", () => cylinder(1.05, 0.16, 0.03, [cistern, 0.08, 0], "y", 16));
  p.add("shell", () => cylinder(0.9, 2.1, 0.06, [cistern, 1.2, 0], "y", 16));
  p.add("frame", () => [...[0.55, 1.85].map(y => band(0.92, 0.03, [cistern, y, 0], "y", 16)), cylinder(0.3, 0.12, 0.02, [cistern, 2.3, 0], "y", 10)]);
  p.add("steel", () => [rod([cistern - 0.85, 0.3, 0], [-header, 0.22, 0], 0.05, 6),
    rod([cistern - 0.4, 2.2, 0], [cistern - 0.4, 2.45, 0], 0.05, 6), rod([cistern - 0.4, 2.45, 0], [-(R - 0.6), 2.45, 0], 0.05, 6),
    rod([-(R - 0.6), 2.45, 0], [-(R - 0.6), 0.6, 0], 0.05, 6), rod([-(R - 0.6), 0.6, 0], [-(R + 0.7), 0.6, 0], 0.05, 6), rod([-(R + 0.7), 0.6, 0], [-(R + 0.7), -0.2, 0], 0.05, 6)]);
  p.add("frame", () => [cylinder(0.13, 0.05, 0.01, [-(R + 0.25), 0.6, 0], "x", 8), cylinder(0.13, 0.05, 0.01, [-(R - 0.4), 0.6, 0], "x", 8)]);
  p.add("valve", () => wheel([-(round + 1.25), 0.32, 0], 0.12, "y"));
  p.solid([cistern - 1.05, -1, -1.05], [cistern + 1.05, 2.5, 1.05], SOLID.top);

  // The wall and glass: a ring as tall as the glass over it, open where the lock's tube stands through it; and over the
  // floor, the glass as a shell stood on and walked under, half-metre squares since nothing stands on it but a climber.
  const glass = (d: number) => wall + 0.1 + Math.sqrt(Math.max(0, R * R - d * d));
  p.relief(-R - 0.5, -R - 0.5, R + 0.5, R + 0.5, (x, z) => {
    const d = Math.hypot(x, z);
    return d > R + 0.25 || d < R - 0.6 || (x > R - 3 && Math.abs(z) <= 2) ? null : glass(Math.min(d, R));
  });
  p.relief(-R, -R, R, R, (x, z) => Math.hypot(x, z) < R - 0.35 ? glass(Math.hypot(x, z)) : null, { kind: SOLID.glass, cell: 0.5, level: 0.1, thick: 0.3 });
  // The floor: a deck level with the ground under it. Feet leave no prints on it (they mark open ground alone, and
  // prints on open ground fought the drawn floor for depth), and navigation still walks it as the ground. A deck
  // proud of the ground has an edge a body overhangs, unsupported: a 20 cm one barred the lock.
  const inner = R - 0.35;
  for (let r = -inner; r < inner; r += 0.5) {
    const half = Math.sqrt(inner * inner - Math.min(Math.abs(r), Math.abs(r + 0.5)) ** 2);
    p.solid([-half, -1, r], [half, 0, Math.min(r + 0.5, inner)], SOLID.top);
  }
  p.solid([tube.from - 0.1, -1, -0.75], [tube.to + 1.3, 0, 0.75], SOLID.top);
}

/** A walk-in lock's tube: `radius` round a level axis `axis` up, along x from `from` to `to`, its deck at `sill`. */
interface Lock { radius: number; axis: number; sill: number; from: number; to: number }

/**
 * A walk-in lock: a plated tube on bolted hoops, a bulkhead across each end with a round-cornered doorway in a frame,
 * both doors standing open (the outer swung out along the landing, the inner back into the house), a grated deck laid
 * on the ground through it and out onto a landing, a lamp strip along its crown, a hooded lamp and a status light at
 * the outer door. Its solids, each stood on: the tube's sides rounded to its crown, the bulkheads over the doorways,
 * the open doors. The deck is the ground's to stand on: raised a step as a solid top, a body at its edge hung over the
 * ground, unsupported, and no way in was found (src/shared/navigation.ts `supported`).
 */
function lock(p: Piece, { radius, axis, sill, from, to }: Lock): void {
  const WIDE = 1.3, TALL = 2.3, LAND = 1.3, CLEAR = WIDE / 2, long = to - from, mid = (from + to) / 2, head = sill + TALL;
  // A doorway's foot is cut 3 cm under the deck, so the deck's top runs through it: cut at the deck's height, the
  // doorway's floor and the deck's top shared a plane across the bulkhead and its frame, and fought at the threshold.
  const doorway = (x: number, grow = 0, thick = 0.4) => plate(thick, TALL + grow + 0.03, WIDE + grow, 0.25 + grow / 2, [x, sill + TALL / 2 - 0.015, 0]);
  // Each bulkhead's doorway is cut 2 cm wider all round than its frame's, and the frame is deeper than the bulkhead, so
  // the bulkhead's jambs lie inside the frame: cut alike, the white jambs and the black ones shared planes and fought.
  p.add("shell", () => [ring(radius - 0.08, radius, long, 0.03, [mid, axis, 0], "x", 24),
    ...[from + 0.04, to - 0.04].map(x => subtract(cylinder(radius - 0.06, 0.08, 0.02, [x, axis, 0], "x", 24), doorway(x, 0.04)))]);
  p.add("frame", () => [...[from + 0.08, mid, to - 0.08].map(x => ring(radius - 0.02, radius + 0.1, 0.16, 0.03, [x, axis, 0], "x", 24)),
    ...[from, to].map(x => subtract(doorway(x, 0.2, 0.18), doorway(x))),
    // Hinges: the outer door's on its -z jamb, the inner's on its +z, and the hood over the outer door.
    ...[0.6, 1.9].flatMap(y => [box([0.12, 0.22, 0.1], 0.02, [to + 0.05, sill + y, -CLEAR - 0.06]), box([0.12, 0.22, 0.1], 0.02, [from - 0.05, sill + y, CLEAR + 0.06])]),
    box([0.56, 0.07, 0.9], 0.02, [to + 0.3, head + 0.35, 0]), box([0.12, 0.3, 0.12], 0.02, [to + 0.06, head + 0.2, 0]),
    ...[-0.7, 0.7].map(z => box([0.1, sill + 0.4, 0.1], 0.02, [to + LAND - 0.1, (sill - 0.4) / 2, z]))]);
  p.add("steel", () => [box([to + LAND - from + 0.1, 0.12, 1.5], 0.02, [(from - 0.1 + to + LAND) / 2, sill - 0.06, 0]),
    ...Array.from({ length: Math.round((to + LAND - from) / 0.5) }, (_, k) => box([0.05, 0.03, 1.46], 0.01, [from + 0.2 + k * 0.5, sill + 0.01, 0])),
    studs(ringSites(radius + 0.06, 24, [to, axis, 0], "x", 1), 0.08, 0.03)]);
  // The doors, swung open on their hinges, each with a pane at eye height and a handle.
  const doors: { at: Vec3; out: number }[] = [{ at: [to + WIDE / 2 + 0.05, sill + TALL / 2, -CLEAR - 0.12], out: -1 }, { at: [from - WIDE / 2 - 0.05, sill + TALL / 2, CLEAR + 0.12], out: 1 }];
  p.add("trim", () => doors.map(({ at }) => plate(0.07, TALL - 0.06, WIDE - 0.06, 0.22, [0, 0, 0]).rotate([0, 90, 0]).translate(at)));
  p.add("glass", () => doors.map(({ at }) => cylinder(0.16, 0.09, 0.01, [at[0], sill + 1.6, at[2]], "z", 12)));
  p.add("brass", () => doors.map(({ at, out }) => box([0.05, 0.16, 0.06], 0.01, [at[0] - out * 0.45, sill + 1.05, at[2] + out * 0.06])));
  p.add("warm", () => [box([long - 0.6, 0.04, 0.2], 0.01, [mid, axis + radius - 0.12, 0]), box([0.34, 0.05, 0.7], 0.012, [to + 0.3, head + 0.3, 0])]);
  p.add("amber", () => sphere(0.05, [to + 0.07, sill + 1.5, CLEAR + 0.3], 6));

  for (const s of [-1, 1]) p.relief(from, s > 0 ? CLEAR : -radius - 0.05, to, s > 0 ? radius + 0.05 : -CLEAR, (_, z) => axis + Math.sqrt(Math.max(0, (radius + 0.05) ** 2 - z * z)));
  p.solid([from, axis + 1.9, -CLEAR], [to, axis + radius, CLEAR], SOLID.top);
  for (const x of [from, to]) p.solid([x - 0.08, head, -CLEAR], [x + 0.08, axis + 1.9, CLEAR], SOLID.top);
  p.solid([to, -1, -CLEAR - 0.17], [to + WIDE + 0.08, head, -CLEAR - 0.07], SOLID.top);
  p.solid([from - WIDE - 0.08, -1, CLEAR + 0.07], [from, head, CLEAR + 0.17], SOLID.top);
}

/**
 * A raised bed `long` metres along this frame's x: timber boards round its soil, two drip lines along it, and its
 * `crop` (0 cabbages, 1 runner beans up cane tents, 2 staked tomatoes, 3 squash) in two rows over them; its grow lamp
 * hung over it from `roof` metres up. Its solid stands up to the lamp, under the glass: nobody walks the crops.
 */
function bed(p: Piece, long: number, crop: number, roof: number, key: string): void {
  const WIDE = 1.5, TALL = 0.45, ROWS = [-0.38, 0.38], half = long / 2, top = TALL - 0.04, random = rng(`settlement:bed:${key}`);
  p.add("wood", () => [...[-1, 1].map(s => box([long, TALL, 0.06], 0.012, [0, TALL / 2, s * (WIDE / 2 - 0.03)])),
    ...[-1, 1].map(s => box([0.06, TALL, WIDE - 0.12], 0.012, [s * (half - 0.03), TALL / 2, 0]))]);
  p.add("soil", () => box([long - 0.12, top, WIDE - 0.12], 0.02, [0, top / 2, 0]));
  p.add("rubber", () => ROWS.map(z => rod([-half + 0.12, top + 0.02, z], [half - 0.12, top + 0.02, z], 0.018, 4)));
  const along = (pitch: number) => { const count = Math.floor((long - 0.5) / pitch); return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * pitch); };
  // Leaves are low balls in the garden's own green: as coarse lobes of the trees' foliage, the beds were 21,000 triangles.
  // From afar each is an eight-face ball, and each tomato too.
  const leaves: { r: number; at: Vec3; flat: number }[] = [], fruit: Vec3[] = [];
  const leaf = (r: number, at: Vec3, flat = 0.75) => leaves.push({ r, at, flat });
  if (crop === 0) for (const x of along(0.75)) for (const z of ROWS) leaf(0.26 + random() * 0.04, [x, top + 0.14, z]);
  if (crop === 1) {
    // Each tent a pair of canes leant together over the rows, a ridge cane along their tops.
    const tents = along(0.75), PEAK = 2;
    p.add("wood", () => [...tents.flatMap(x => ROWS.map(z => rod([x, top, z * 1.15], [x, PEAK, 0], 0.012, 4))), rod([tents[0]!, PEAK - 0.04, 0], [tents[tents.length - 1]!, PEAK - 0.04, 0], 0.012, 4)]);
    for (const x of tents) for (const z of ROWS) for (const t of [0.35, 0.7]) leaf(0.24, [x, top + t * (PEAK - top), z * 1.15 * (1 - t)], 1.6);
  }
  if (crop === 2) {
    const plants = along(0.7);
    p.add("wood", () => plants.flatMap(x => ROWS.map(z => rod([x, top, z], [x, 1.45, z], 0.014, 4))));
    for (const x of plants) for (const z of ROWS) {
      leaf(0.28, [x, 0.95, z], 1.4);
      for (let k = 0; k < 2; k++) fruit.push([x + (random() - 0.5) * 0.5, 0.75 + random() * 0.4, z + (random() - 0.5) * 0.5]);
    }
  }
  if (crop === 3) {
    const plants = along(1.2);
    for (const x of plants) for (const z of ROWS) leaf(0.42, [x, top + 0.14, z], 0.4);
    p.add("squash", () => plants.flatMap(x => ROWS.map(z => sphere(0.16, [0, 0, 0], 6).scale([1.2, 0.85, 1.2]).translate([x + 0.35, top + 0.12, z + (random() - 0.5) * 0.2]))));
  }
  p.add("greens", () => leaves.map(({ r, at, flat }) => sphere(r, [0, 0, 0], 6).scale([1, flat, 1]).translate(at)));
  p.addFar("greens", () => leaves.map(({ r, at, flat }) => sphere(r, [0, 0, 0], 4).scale([1, flat, 1]).translate(at)), STRAY.leaf);
  if (fruit.length) {
    p.add("plum", () => fruit.map(spot => berry(0.05, spot)));
    p.addFar("plum", () => fruit.map(spot => sphere(0.05, spot, 4)), STRAY.fruit);
  }
  // The grow lamp: a hooded bar on two hangers, a body's height clear of the tallest crop.
  const LAMP = 2.7, hangs = [-(half - 0.5), half - 0.5];
  p.add("frame", () => [box([long - 0.5, 0.1, 0.32], 0.02, [0, LAMP, 0]), ...hangs.map(x => rod([x, LAMP + 0.05, 0], [x, roof, 0], 0.015, 4))]);
  p.add("warm", () => box([long - 0.6, 0.03, 0.22], 0.01, [0, LAMP - 0.06, 0]));
  p.solid([-half, -1, -WIDE / 2], [half, LAMP, WIDE / 2], SOLID.top);
}

// ---- the farm's own: silo, skylight, fields -------------------------------------------------------------------

/**
 * A grain silo `tall` metres high on a poured ring: plate courses under bolted hoops, a coned roof with a fill hatch,
 * a caged ladder up its +x side and an unloading chute with its hand wheel at its foot toward +z.
 */
export function silo(p: Piece, radius = 2.2, tall = 9): void {
  const eave = tall - 1.8, courses = 4;
  p.add("footing", () => cylinder(radius + 0.35, 0.6, 0.06, [0, 0, 0], "y", 24));
  // A plate to a course up the wall, its seams under the hoops.
  p.plated(() => lathe([[0, 0.2], [radius, 0.2], [radius, eave], [radius * 0.5, tall - 0.4], [0.5, tall], [0, tall]], [0, 0, 0], "y", 24),
    ...around(radius, at => (at[1] - 0.4) / ((eave - 0.4) / courses) * 2 + 1));
  p.add("frame", () => [...Array.from({ length: courses + 1 }, (_, k) => ring(radius - 0.03, radius + 0.08, 0.2, 0.025, [0, 0.4 + k * (eave - 0.4) / courses, 0], "y", 24)),
    cylinder(0.5, 0.14, 0.02, [0, tall + 0.04, 0], "y", 12),
    // The ladder's cage: a hoop every rung and a half, three straps down them.
    ...Array.from({ length: 6 }, (_, k) => band(0.4, 0.02, [radius + 0.5, 2.4 + k * (eave - 2.6) / 5, 0], "y", 12)),
    ...[-1, 0, 1].map(s => rod([radius + 0.5 + Math.cos(s) * 0.4, 2.4, Math.sin(s) * 0.4], [radius + 0.5 + Math.cos(s) * 0.4, eave - 0.2, Math.sin(s) * 0.4], 0.012, 4))]);
  p.add("steel", () => [...Array.from({ length: courses + 1 }, (_, k) => studs(ringSites(radius + 0.08, 28, [0, 0.4 + k * (eave - 0.4) / courses, 0], "y", "out", 0.1), 0.08, 0.03)),
    ...[-0.22, 0.22].map(z => rod([radius + 0.14, 0.3, z], [radius + 0.14, eave + 0.3, z], 0.025, 6)),
    ...Array.from({ length: Math.floor(eave / 0.35) }, (_, k) => rod([radius + 0.14, 0.55 + k * 0.35, -0.22], [radius + 0.14, 0.55 + k * 0.35, 0.22], 0.016, 5))]);
  p.add("trim", () => [box([0.7, 0.5, 1.1], 0.05, [0, 1.15, radius + 0.35], [28, 0, 0]), ring(radius - 0.01, radius + 0.016, 0.7, 0.01, [0, eave - 1.2, 0], "y", 24)]);
  p.add("brass", () => cylinder(0.06, 0.3, 0.012, [0.5, 1.45, radius + 0.1], "x", 8));
  p.add("valve", () => wheel([0.6, 1.45, radius + 0.1], 0.17, "x"));
  // Streaks run down the wall from under every hoop, each its own length.
  const random = rng("settlement:silo");
  p.add("grime", () => Array.from({ length: courses + 1 }, (_, k) => 0.3 + k * (eave - 0.4) / courses).slice(1).flatMap(y => Array.from({ length: 9 }, () => {
    const long = 0.25 + random() * 0.8, wide = 0.05 + random() * 0.06;
    return hull([[y, wide], [y, -wide], [y - long, 0.012], [y - long, -0.012]].flatMap(([up, z]) => [[radius - 0.02, up!, z!], [radius + 0.014, up!, z!]] as Vec3[]))
      .rotate([0, random() * 360, 0]);
  })));
  // Its solids: the bin and its coned roof as drawn, stepped in squares; the ladder's cage up its side, and the chute.
  const roofline: Vec2[] = [[0.5, tall], [radius * 0.5, tall - 0.4], [radius, eave]];
  p.relief(-radius, -radius, radius, radius, (x, z) => {
    const d = Math.hypot(x, z);
    if (d > radius) return null;
    if (d <= roofline[0]![0]) return tall;
    const k = d <= roofline[1]![0] ? 0 : 1, [d0, y0] = roofline[k]!, [d1, y1] = roofline[k + 1]!;
    return y0 + (y1 - y0) * (d - d0) / (d1 - d0);
  });
  p.solid([radius, -1, -0.45], [radius + 0.9, eave, 0.45], SOLID.top);
  p.solid([-0.35, -1, radius], [0.35, 1.6, radius + 0.9], SOLID.top);
}

export function skylight(p: Piece, throat: number, R: number, hang: number): void {
  const LID = 1.45, post = R + 1.2, hatch = p.sub([0, 0, 0], 0.85), face = R + 0.42, random = rng("settlement:skylight");
  const lid = (shape: Manifold) => shape.translate([LID, 0, 0]).rotate([0, 0, 100]).translate([-R - 0.05, 0.64, 0]);
  const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const, JOINTS = 12;
  /** A shape made at the kerb's outer face looking out along +x, turned to `degrees` round the pit. */
  const atFace = (shape: Manifold, degrees: number) => shape.rotate([0, degrees, 0]);

  // The kerb: a ring of riveted plate in the co-op's dress, run half a metre into the roof so its foot never floats
  // where the roof falls away, its plates bolted at a flange every thirtieth of a turn and capped with an iron coping
  // that laps its outer face. A plain cream band read as a placeholder.
  p.plated(() => ring(R, face, 1.06, 0.02, [0, 0.07, 0], "y", 48), ...around(face, at => (at[1] + 0.45) * 1.1));
  p.add("frame", () => [ring(R - 0.05, face + 0.07, 0.09, 0.02, [0, 0.645, 0], "y", 48), ring(face - 0.01, face + 0.06, 0.06, 0.012, [0, 0.58, 0], "y", 48),
    ...Array.from({ length: JOINTS }, (_, k) => atFace(box([0.07, 0.62, 0.12], 0.012, [face + 0.03, 0.27, 0]), k * 360 / JOINTS + 15)),
    // The posts, each in its socket: a poured block and an iron collar.
    ...corners.flatMap(([sx, sz]) => [strut([sx * post, -0.3, sz * post], [sx * post, 1.15, sz * post], [0.08, 0.08], 0.015),
      cylinder(0.09, 0.1, 0.015, [sx * post, 0.16, sz * post], "y", 10)])]);
  p.add("steel", () => [studs(ringSites(R + 0.2, 36, [0, 0.69, 0], "y", 1), 0.07, 0.025),
    ...Array.from({ length: JOINTS }, (_, k) => atFace(studs([0.1, 0.42].map(y => ({ at: [face + 0.065, y, 0] as Vec3, normal: [1, 0, 0] as Vec3 })), 0.06, 0.025), k * 360 / JOINTS + 15))]);
  p.add("footing", () => corners.map(([sx, sz]) => box([0.36, 0.16, 0.36], 0.03, [sx * post, 0.05, sz * post])));
  // The hazard band round its face under the coping, barred black over the dress's ochre, broken at each flange.
  p.add("trim", () => ring(face - 0.005, face + 0.008, 0.2, 0.004, [0, 0.44, 0], "y", 48));
  p.add("rubber", () => Array.from({ length: 72 }, (_, k) => k).filter(k => k % 6 !== 0).map(k =>
    atFace(box([0.012, 0.25, 0.075], 0.003, [0, 0, 0]).rotate([38, 0, 0]).translate([face + 0.009, 0.44, 0]), k * 5)));
  // A warning on the open side, where a captain comes at the pit: a red plate with the trim's triangle, a black bar
  // and dot in it (a picture, never words).
  p.add("mark", () => atFace(box([0.02, 0.26, 0.46], 0.005, [face + 0.02, 0.19, 0]), 0));
  p.add("trim", () => atFace(hull([[0, 0.3, 0], [0, 0.08, -0.15], [0, 0.08, 0.15], [0.012, 0.3, 0], [0.012, 0.08, -0.15], [0.012, 0.08, 0.15]] as Vec3[]).translate([face + 0.03, 0, 0]), 0));
  p.add("rubber", () => [atFace(box([0.01, 0.1, 0.035], 0.003, [face + 0.045, 0.2, 0]), 0), atFace(box([0.01, 0.03, 0.035], 0.003, [face + 0.045, 0.115, 0]), 0)]);
  // Wear: dust banked against its foot in long low drifts of every size; grime run down the face from under the
  // coping; rust where the coping's paint is gone. A ring of even mounds round the foot read as a string of pillows,
  // and drifts on the dark coping as holes in it.
  p.add("dust", () => Array.from({ length: 14 }, (_, k) => {
    const a = k * 360 / 14 + random() * 14, long = 0.7 + random() * 0.6, high = 0.06 + random() * 0.14;
    return sphere(1, [0, 0, 0], 12).scale([0.22 + random() * 0.2, high, long]).translate([face + 0.06 + random() * 0.12, -0.03, 0]).rotate([0, a, 0]);
  }));
  p.add("grime", () => Array.from({ length: 16 }, () => {
    const top = 0.56, long = 0.18 + random() * 0.4, wide = 0.03 + random() * 0.05;
    return hull([[top, wide], [top, -wide], [top - long, 0.01], [top - long, -0.01]].flatMap(([up, z]) => [[face - 0.01, up!, z!], [face + 0.012, up!, z!]] as Vec3[])).rotate([0, random() * 360, 0]);
  }));
  p.add("primer", () => Array.from({ length: 7 }, () => box([0.05 + random() * 0.07, 0.01, 0.03 + random() * 0.05], 0.003, [R + (0.08 + random() * 0.3), 0.691, 0]).rotate([0, random() * 360, 0])));
  // Its inner face, which a captain looks down past into the pit: the same plates' backs stiffened at every flange,
  // bolted through, grimed where dust blew up out of the pit and settled, and streaked down from under the coping.
  // Left plain, it read as a smooth cream liner round the hole.
  p.add("frame", () => Array.from({ length: JOINTS }, (_, k) => atFace(box([0.06, 0.6, 0.1], 0.012, [R - 0.02, 0.27, 0]), k * 360 / JOINTS + 15)));
  p.add("steel", () => Array.from({ length: JOINTS }, (_, k) => atFace(studs([0.1, 0.42].map(y => ({ at: [R - 0.055, y, 0] as Vec3, normal: [-1, 0, 0] as Vec3 })), 0.05, 0.02), k * 360 / JOINTS + 15)));
  p.add("grime", () => [ring(R - 0.006, R + 0.02, 0.5, 0.003, [0, -0.1, 0], "y", 48),
    ...Array.from({ length: 20 }, () => {
      const top = 0.6, long = 0.2 + random() * 0.45, wide = 0.03 + random() * 0.06;
      return hull([[top, wide], [top, -wide], [top - long, 0.01], [top - long, -0.01]].flatMap(([up, z]) => [[R - 0.012, up!, z!], [R + 0.01, up!, z!]] as Vec3[])).rotate([0, random() * 360, 0]);
    })]);

  // The farm's old hatch on the kerb's west side: a pressed domed lid, ribbed across its crown, its rim and the ribs' ends
  // rubbed down to bare steel, a gasket under the rim, the hand wheel on its crown; the hinge pin through two blocks on
  // the coping, and the stay that props it.
  hatch.add("trim", () => lid(lathe([[0, 0], [LID, 0], [LID, 0.1], [LID * 0.8, 0.3], [LID * 0.4, 0.42], [0, 0.45]], [0, 0, 0], "y", 24)));
  hatch.add("steel", () => [lid(ring(LID - 0.04, LID + 0.03, 0.12, 0.01, [0, 0.06, 0], "y", 24)),
    ...Array.from({ length: 8 }, (_, k) => { const a = k * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
      return [rod([0.18 * c, 0.47, 0.18 * s], [LID * 0.42 * c, 0.44, LID * 0.42 * s], 0.025, 5), rod([LID * 0.42 * c, 0.44, LID * 0.42 * s], [LID * 0.88 * c, 0.2, LID * 0.88 * s], 0.025, 5)].map(lid); }).flat(),
    rod([-R - 0.05, 0.69, -0.62], [-R - 0.05, 0.69, 0.62], 0.035, 8)]);
  // Under it, the gasket, and the cross of flat bars that stiffens the plate where it was pressed, with the dogs at
  // their ends that lock it shut.
  hatch.add("rubber", () => lid(band(LID - 0.04, 0.025, [0, -0.01, 0], "y", 24)));
  hatch.add("frame", () => [0, Math.PI / 2].flatMap(a => [lid(box([LID * 1.7, 0.05, 0.1], 0.01, [0, -0.03, 0]).rotate([0, a * 180 / Math.PI, 0])),
    ...[-1, 1].map(s => lid(box([0.14, 0.08, 0.14], 0.02, [Math.cos(a) * s * LID * 0.86, -0.06, Math.sin(a) * s * LID * 0.86])))]));
  hatch.add("frame", () => [...[-0.5, 0.5].map(z => box([0.3, 0.2, 0.22], 0.03, [-R - 0.05, 0.71, z])), rod([-R + 0.2, 0.7, 0.9], [-R - 0.75, 1.75, 0.9], 0.025, 6)]);
  hatch.add("valve", () => wheel([0, 0.5, 0], 0.3, "y").map(lid));
  hatch.add("primer", () => [0.3, 1.4, 2.6, 4.1, 5.2].map(a => lid(box([0.14, 0.02, 0.08], 0.005, [Math.cos(a) * LID * 0.93, 0.12, Math.sin(a) * LID * 0.93]))));

  // The collar: poured in lifts half a metre deep, a step in from the kerb's plate, its lift lines and the grime of
  // dust blown up the shaft darkening it toward the bottom, where it stands proud of the roof's broken underside. Its
  // wall runs out past the roof's hole (build/terrain/tube.ts `pitRadius`), so no edge of the rock shows in the shaft.
  const collar = throat - 0.4;
  p.add("footing", () => ring(R - 0.08, R + 0.38, collar, 0.01, [0, -0.4 - collar / 2, 0], "y", 48));
  p.add("grime", () => [...Array.from({ length: Math.floor(collar / 0.5) }, (_, k) => ring(R - 0.088, R - 0.07, 0.025, 0.004, [0, -0.9 - k * 0.5, 0], "y", 48)),
    ring(R - 0.086, R - 0.07, collar * 0.45, 0.004, [0, -throat + collar * 0.225, 0], "y", 48)]);
  // The chain on three sides; the side toward +x is left open to come at the pit.
  p.add("steel", () => [[[-1, -1], [-1, 1]], [[-1, -1], [1, -1]], [[-1, 1], [1, 1]]].map(([a, b]) => rod([a![0]! * post, 0.95, a![1]! * post], [b![0]! * post, 0.95, b![1]! * post], 0.014, 4)));
  p.add("amber", () => corners.map(([sx, sz]) => sphere(0.09, [sx * post, 1.24, sz * post], 8)));
  // A work lamp on an arm off the open side's south post, hooded and turned down at the pit's lip.
  const arm: Vec3 = [post - 0.55, 1.4, post - 0.55];
  p.add("frame", () => [rod([post, 1.1, post], arm, 0.025, 6), lathe([[0, 0.18], [0.22, 0], [0.24, 0.025], [0.05, 0.2], [0, 0.2]], [arm[0], arm[1] - 0.2, arm[2]], "y", 12)]);
  p.add("warm", () => cylinder(0.15, 0.02, 0.005, [arm[0], arm[1] - 0.18, arm[2]], "y", 10));
  // A rope the farmhands climbed by, knotted for the hands, tied off round a chain post, over the coping and down the
  // collar, then hanging free in the shaft to where it snapped, `hang` metres under the roof's top and out of reach of
  // the bed: a captain drops in, and comes out some other way. A ladder down the pit read as a way back up.
  const tie: Vec3 = [-post, 0.45, -post], d = Math.SQRT1_2, at = (r: number, y: number): Vec3 => [-d * r, y, -d * r];
  const free = [at(R - 0.12, -throat - 0.1), at(R - 0.3, -throat - 1.2), at(R - 0.38, -hang)];
  // Drawn at a finger's thickness it read from the kerb as a pale stick: a climbing rope's is near three.
  const thick = 0.036;
  p.add("sack", () => [band(0.12, 0.06, [tie[0], tie[1], tie[2]], "y", 8), rod(tie, at(face + 0.12, 0.74), thick, 6), rod(at(face + 0.12, 0.74), at(R - 0.08, 0.74), thick, 6),
    rod(at(R - 0.08, 0.74), at(R - 0.12, 0.3), thick, 6), rod(at(R - 0.12, 0.3), free[0]!, thick, 6), rod(free[0]!, free[1]!, thick, 6), rod(free[1]!, free[2]!, thick, 6),
    // A knot every two hands down the free length, and the snapped end's strands splayed.
    ...Array.from({ length: Math.floor((hang - throat - 0.4) / 0.55) }, (_, k) => { const y = -throat - 0.5 - k * 0.55, t = Math.min(1, (-y - throat - 1.2) / (hang - throat - 1.2));
      const r = y > -throat - 1.2 ? R - 0.12 - 0.18 * (-y - throat - 0.1) / 1.1 : R - 0.3 - 0.08 * t; return sphere(0.07, at(r, y), 8); }),
    ...[[0.06, 0], [-0.05, 0.04], [0.02, -0.06], [-0.03, -0.03]].map(([sx, sz]) => rod(free[2]!, [free[2]![0] + sx!, -hang - 0.16, free[2]![2] + sz!], 0.008, 4))]);
  // The kerb is a ring of solids round the pit, as round as it is drawn: stood on, never a floor across the pit. As
  // four straight walls its corners stood 0.75 m past the drawn kerb toward the lamp posts, and a body walking round it
  // caught on nothing it could see, as if on the chain. Eighth-metre square cells stepped round the ring, and a body
  // pressed into it as it ran round stuttered on their corners. Rows a thirty-second of a metre deep, each cut to the
  // ring at its middle, step only that much: measured on a run round it, the frame to frame bumps fell from 0.55 m/s
  // to 0.04.
  const ROW = 1 / 32, inner = R + 0.03, outer = R + 0.4;
  for (let z = -outer; z < outer; z += ROW) {
    const mid = z + ROW / 2, o = Math.sqrt(Math.max(0, outer * outer - mid * mid)), i = Math.sqrt(Math.max(0, inner * inner - mid * mid));
    if (o <= 0) continue;
    if (i > 0) for (const s of [-1, 1]) p.solid([Math.min(s * i, s * o), -1, z], [Math.max(s * i, s * o), 0.69, z + ROW], SOLID.top);
    else p.solid([-o, -1, z], [o, 0.69, z + ROW], SOLID.top);
  }
  // The lid standing open: as high as a body reaches it stands within its dome's depth of its hinge, as wide as it is
  // there; above a body's head it leans out further over the roof, where nothing meets it.
  hatch.solid([-R - 0.7, 0.6, -0.85 * LID], [-R + 0.05, 2 * LID + 0.6, 0.85 * LID], SOLID.wall);
  for (const [sx, sz] of corners) p.solid([sx * post - 0.1, -1, sz * post - 0.1], [sx * post + 0.1, 1.2, sz * post + 0.1], SOLID.top);
}

/**
 * A hauler wrecked beside a road, its nose toward +x: a dented cab can on a bent ladder chassis, four wheels standing
 * and two gone, its bed tipped and its load spilled beside it, a panel torn half off. Stripped by whatever finds it.
 */
export function wreck(p: Piece, key: string): void {
  const random = rng(`settlement:wreck:${key}`), wheels: Vec3[] = [[1.6, 0.5, 1.05], [1.6, 0.5, -1.05], [-0.2, 0.5, 1.05], [-2, 0.5, -1.05]];
  p.add("shell", () => [lathe([[0, -1.1], [0.55, -1.05], [0.9, -0.7], [0.9, 0.7], [0.55, 1.05], [0, 1.1]], [1.5, 1.45, 0], "x", 16).rotate([8, 0, -6]),
    box([2.6, 0.08, 1.9], 0.02, [-1.6, 1.05, 0.25], [24, 0, 4])]);
  p.add("frame", () => [...[-0.6, 0.6].map(z => strut([-2.9, 0.75, z], [2.5, 0.8 + z * 0.15, z], [0.1, 0.14], 0.02)),
    ...[-2.6, -1.2, 0.3, 1.9].map(x => strut([x, 0.78, -0.65], [x, 0.78, 0.65], [0.08, 0.08], 0.015)),
    ...wheels.map(at => rod([at[0], at[1], Math.sign(at[2]) * 0.6], at, 0.05, 6)),
    ring(0.3, 0.5, 0.12, 0.02, [1.5, 1.45, 0.92], "z", 14), box([1.5, 0.05, 1], 0.015, [0.2, 1.75, -0.9], [0, 0, -38])]);
  p.add("rubber", () => wheels.map(at => band(0.42, 0.11, at, "z", 14)));
  p.add("steel", () => [...wheels.map(at => cylinder(0.2, 0.26, 0.03, at, "z", 10)), band(0.42, 0.11, [-3.4, 0.14, 1.9], "y", 14), cylinder(0.2, 0.26, 0.03, [-3.4, 0.14, 1.9], "y", 10)]);
  p.add("cells", () => box([1.4, 0.02, 0.9], 0.006, [0.2, 1.78, -0.9], [0, 0, -38]));
  p.add("glass", () => cylinder(0.3, 0.1, 0.02, [1.5, 1.45, 0.9], "z", 14));
  // The load, where it slid off the tipped bed.
  for (let k = 0; k < 3; k++) crate(p.onGround(-1.2 - k * 1.5 + random() * 0.4, 2.4 + random() * 1.2, random() * 3), 1.1, 0.9 + (k % 2) * 0.3, k % 2 ? "trim" : "wood");
  p.add("trim", () => [0, 1].map(k => lathe([[0, 0], [0.275, 0], [0.29, 0.02], [0.29, 0.86], [0.275, 0.88], [0, 0.88]], [0, 0, 0], "x", 12).translate([-0.6 + k * 1.3, 0.29, 3.4 + k * 0.5])));
  p.solid([-3, -1, -1.1], [0.3, 1.25, 1.1], SOLID.top);
  p.solid([0.3, -1, -1.1], [2.6, 2.3, 1.1], SOLID.top);
}

/** A work lamp hung `hang` metres under this frame's origin (a roof's underside): a hooded downlight on a rod. */
export function hungLamp(p: Piece, hang = 0.9): void {
  p.add("frame", () => [rod([0, 0, 0], [0, -hang + 0.2, 0], 0.02, 5), lathe([[0, 0.22], [0.34, 0], [0.36, 0.03], [0.07, 0.26], [0, 0.26]], [0, -hang, 0], "y", 12)]);
  p.add("lamp", () => cylinder(0.2, 0.03, 0.008, [0, -hang + 0.03, 0], "y", 10));
}

/**
 * A field across the ground from (x0, z) to (x1, z) and `rows` beds on south of it, `pitch` apart: each a bed of dark
 * soil lying on the slope, a drip line along it and the stubble of a crop cut months ago. Nothing a body cannot cross.
 */
export function field(yard: Yard, root: string, x0: number, x1: number, z: number, rows: number, pitch: number, key: string): void {
  const p = yard.across(root), random = rng(`settlement:field:${key}`), STEP = 4, HALF = 0.8;
  yard.keepWhole(root);
  const steps = Math.round((x1 - x0) / STEP), at = (x: number, row: number, dz: number, lift: number): Vec3 => [x, yard.ground(x, z + row * pitch + dz) + lift, z + row * pitch + dz];
  for (let row = 0; row < rows; row++) {
    p.add("soil", () => Array.from({ length: steps }, (_, k) => {
      const a = x0 + k * (x1 - x0) / steps, b = x0 + (k + 1) * (x1 - x0) / steps;
      return hull([a, b].flatMap(x => [-1, 1].flatMap(side => [at(x, row, side * HALF, 0.08), at(x, row, side * (HALF + 0.15), -0.4)])));
    }));
    p.add("rubber", () => Array.from({ length: steps }, (_, k) => rod(at(x0 + k * (x1 - x0) / steps, row, 0.3, 0.11), at(x0 + (k + 1) * (x1 - x0) / steps, row, 0.3, 0.11), 0.02, 4)));
    p.add("deadwood", () => Array.from({ length: steps * 5 }, () => {
      const x = x0 + random() * (x1 - x0), dz = (random() - 0.5) * HALF * 1.6, foot = at(x, row, dz, 0.05), tall = 0.14 + random() * 0.22;
      return rod(foot, [foot[0] + (random() - 0.5) * 0.12, foot[1] + tall, foot[2] + (random() - 0.5) * 0.12], 0.012, 3);
    }));
  }
}

// ---- masts, tanks, pipes, panels, the dish ------------------------------------------------------------------

/**
 * A lattice light mast `height` tall on a poured footing: four legs braced bay by bay, two hooded flood lamps on a
 * crossarm looking along this frame's +x and down, their cable down a leg to a switch box, and three guys to stakes.
 */
export function mast(p: Piece, height = 12): void {
  const base = 0.34, foot = 0.32, crown = 0.15, bays = Math.round(height - base);
  const corner = (k: number, y: number): Vec3 => {
    const half = foot + (crown - foot) * (y - base) / (height - base), sx = k % 4 < 2 ? 1 : -1, sz = (k + 1) % 4 < 2 ? 1 : -1;
    return [sx * half, y, sz * half];
  };
  p.add("footing", () => box([1.3, 0.6, 1.3], 0.06, [0, 0, 0]));
  p.add("steel", () => [box([0.9, 0.05, 0.9], 0.015, [0, 0.31, 0]), studs([0, 1, 2, 3].map(k => ({ at: lerp3([0, 0.335, 0], corner(k, 0.335), 1.25), normal: [0, 1, 0] as Vec3 })), 0.07, 0.03)]);
  p.add("frame", () => {
    const members: Manifold[] = [0, 1, 2, 3].map(k => strut(corner(k, base), corner(k, height), [0.06, 0.06], 0.012));
    for (let bay = 0; bay < bays; bay++) {
      const low = base + bay * (height - base) / bays, high = base + (bay + 1) * (height - base) / bays;
      for (let k = 0; k < 4; k++) {
        members.push(strut(corner(k, high), corner(k + 1, high), [0.035, 0.035], 0.008));
        members.push((bay + k) % 2 ? strut(corner(k, low), corner(k + 1, high), [0.03, 0.03], 0.007) : strut(corner(k + 1, low), corner(k, high), [0.03, 0.03], 0.007));
      }
    }
    return [...members, box([0.5, 0.05, 0.5], 0.015, [0, height + 0.02, 0]), box([0.12, 0.12, 2.6], 0.02, [0, height + 0.1, 0]),
      // Each lamp's housing on its yoke, and the switch box's back plate on a leg.
      ...[-1, 1].flatMap(side => [
        lathe([[0, 0], [0.14, 0], [0.27, 0.4], [0, 0.4]], [0, 0, 0], "x", 14).rotate([0, 0, -28]).translate([0.14, height + 0.02, side * 1.05]),
        box([0.08, 0.3, 0.4], 0.02, [0.08, height + 0.04, side * 1.05]),
      ])];
  });
  p.add("warm", () => [-1, 1].map(side => cylinder(0.245, 0.03, 0.006, [0.405, 0, 0], "x", 14).rotate([0, 0, -28]).translate([0.14, height + 0.02, side * 1.05])));
  p.add("steel", () => [-1, 1].map(side => band(0.262, 0.022, [0.4, 0, 0], "x", 14).rotate([0, 0, -28]).translate([0.14, height + 0.02, side * 1.05])));
  p.add("rubber", () => rod(lerp3(corner(0, 1.5), [0, 1.5, 0], -0.12), lerp3(corner(0, height), [0, height, 0], -0.3), 0.022, 5));
  const switchAt = lerp3(corner(0, 1.35), [0, 1.35, 0], -0.5);
  p.add("shell", () => box([0.2, 0.44, 0.3], 0.03, switchAt));
  p.add("brass", () => rod([switchAt[0] + 0.1, switchAt[1] + 0.05, switchAt[2]], [switchAt[0] + 0.24, switchAt[1] + 0.16, switchAt[2]], 0.02, 5));
  p.add("amber", () => sphere(0.035, [switchAt[0] + 0.1, switchAt[1] - 0.1, switchAt[2]], 6));

  // Guys from high on the mast to stakes, clear of the lamps' side.
  const hold = height * 0.78, out = height * 0.34;
  for (const turn of [100, 220, 340]) {
    const a = turn / DEGREES, stake: Vec3 = [Math.cos(a) * out, 0.1, Math.sin(a) * out], top: Vec3 = [Math.cos(a) * 0.2, hold, Math.sin(a) * 0.2];
    p.add("steel", () => [rod(stake, top, 0.014, 4), rod(lerp3(stake, top, 0.06), lerp3(stake, top, 0.1), 0.035, 6)]);
    p.add("frame", () => strut([stake[0] * 1.03, -0.3, stake[2] * 1.03], lerp3(stake, top, 0.02), [0.07, 0.07], 0.012));
  }
  p.solid([-0.45, -1, -0.45], [0.45, height, 0.45], SOLID.post);
}

export function tank(p: Piece, R = 1.6): void {
  const legs = 0.9, C: Vec3 = [0, legs + R, 0];
  // Plates in bands up the ball, a seam under its belt.
  p.plated(() => sphere(R, C, 28), ...around(R, at => Math.asin(Math.max(-1, Math.min(1, (at[1] - C[1]) / R))) * R + 1));
  p.add("shell", () => cylinder(0.36, 0.16, 0.02, [0, C[1] + R, 0], "y", 16));
  p.add("frame", () => {
    const feet = Array.from({ length: 6 }, (_, k) => { const a = k * TAU / 6 + 0.3; return [Math.cos(a), Math.sin(a)] as Vec2; });
    return [ring(R - 0.03, R + 0.1, 0.16, 0.03, C, "y", 28), studs(ringSites(R + 0.1, 24, C, "y", "out"), 0.08, 0.03),
      ring(0.28, 0.42, 0.06, 0.012, [0, C[1] + R + 0.08, 0], "y", 16), studs(ringSites(0.35, 10, [0, C[1] + R + 0.11, 0], "y", 1), 0.06, 0.02),
      ...feet.flatMap(([c, s], k) => {
        const next = feet[(k + 1) % 6]!, head: Vec3 = [c * (R + 0.04), C[1] - 0.06, s * (R + 0.04)], foot: Vec3 = [c * R * 0.95, 0.04, s * R * 0.95];
        return [strut(head, foot, [0.09, 0.09], 0.015), rod(lerp3(head, foot, 0.35), [next[0] * R * 0.95, 0.12, next[1] * R * 0.95], 0.02, 5)];
      })];
  });
  p.add("steel", () => [
    ...Array.from({ length: 6 }, (_, k) => { const a = k * TAU / 6 + 0.3; return box([0.34, 0.04, 0.34], 0.012, [Math.cos(a) * R * 0.95, 0.02, Math.sin(a) * R * 0.95]); }),
    hose([[0, C[1] - R + 0.06, 0], [0, 0.62, 0], [0.3, 0.36, 0], [R + 0.7, 0.36, 0]], 0.07, 8),
    rod([-R - 0.12, C[1] - R * 0.45, 0], [-R - 0.12, C[1] + R * 0.45, 0], 0.03, 6), rod([-R - 0.12, C[1], 0], [-R + 0.02, C[1], 0], 0.025, 5),
  ]);
  p.add("brass", () => [box([0.24, 0.24, 0.24], 0.04, [R * 0.62, 0.36, 0]), cylinder(0.06, 0.3, 0.012, [0.16, C[1] + R + 0.22, 0.1], "y", 8),
    sphere(0.05, [-R - 0.12, C[1] + R * 0.45, 0], 6), sphere(0.05, [-R - 0.12, C[1] - R * 0.45, 0], 6)]);
  p.add("valve", () => wheel([R * 0.62, 0.46, 0], 0.16, "y"));
  // Streaks down the ball from under its belt.
  const random = rng("settlement:tank");
  p.add("grime", () => Array.from({ length: 8 }, () => {
    const long = 0.15 + random() * 0.25, wide = 0.04 + random() * 0.04;
    return hull([0.06, long].flatMap((down, end) => [-1, 1].flatMap(side => [R - 0.02, R + 0.014].map(r =>
      [Math.cos(down) * r, C[1] - Math.sin(down) * r, side * (end ? 0.012 : wide)] as Vec3)))).rotate([0, random() * 360, 0]);
  }));
  p.relief(-R, -R, R, R, (x, z) => { const d = Math.hypot(x, z); return d <= R ? C[1] + Math.sqrt(R * R - d * d) + (d < 0.42 ? 0.14 : 0) : null; });
}

export function pipe(yard: Yard, root: string, path: readonly Vec2[], valves: readonly number[] = [], radius = 0.09, lift = 0.34): void {
  const p = yard.across(root), EVERY = 3.2, stops: { at: Vec3; yaw: number }[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!, b = path[i + 1]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.round(length / EVERY));
    for (let k = i ? 1 : 0; k <= steps; k++) {
      const x = a[0] + (b[0] - a[0]) * k / steps, z = a[1] + (b[1] - a[1]) * k / steps;
      stops.push({ at: [x, yard.ground(x, z) + lift, z], yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]) });
    }
  }
  p.add("steel", () => stops.slice(1).flatMap((stop, i) => {
    const from = stops[i]!.at, d = lerp3([0, 0, 0], [stop.at[0] - from[0], stop.at[1] - from[1], stop.at[2] - from[2]], 0.04 / Math.hypot(stop.at[0] - from[0], stop.at[1] - from[1], stop.at[2] - from[2]));
    return [rod(from, stop.at, radius, 8), sphere(radius * 1.04, stop.at, 8), rod([from[0] + d[0], from[1] + d[1], from[2] + d[2]], [from[0] + d[0] * 3, from[1] + d[1] * 3, from[2] + d[2] * 3], radius + 0.05, 10)];
  }));
  p.add("footing", () => stops.map(({ at, yaw }) => box([0.3, lift + 0.5, 0.62], 0.04, [0, 0, 0]).rotate([0, yaw * DEGREES, 0]).translate([at[0], at[1] - lift / 2 - 0.3, at[2]])));
  p.add("frame", () => stops.map(({ at, yaw }) => box([0.07, radius * 2 + 0.07, radius * 2 + 0.16], 0.015, [0, 0, 0]).rotate([0, yaw * DEGREES, 0]).translate(at)));
  for (const index of valves) {
    const at = stops[index]!.at, up: Vec3 = [at[0], at[1] + radius + 0.22, at[2]];
    p.add("brass", () => [sphere(radius * 1.9, at, 10), rod(at, up, 0.035, 6)]);
    p.add("valve", () => wheel(up, 0.17, "y"));
  }
}

/**
 * A row of `panels` solar panels along this frame's x on a torque tube, each framed and ruled into cells, leaning back
 * to face up and toward -z; two braced posts, a junction box and its cable to the ground.
 */
export function solar(p: Piece, panels = 3): void {
  const wide = 1.5, tall = 2.3, tilt = 52, high = 1.75, pitch = wide + 0.12, span = panels * pitch;
  const set = (shape: Manifold, k: number) => shape.rotate([-tilt, 0, 0]).translate([(k - (panels - 1) / 2) * pitch, high, 0]);
  for (let k = 0; k < panels; k++) {
    p.add("frame", () => [set(box([wide, 0.05, tall], 0.015, [0, 0, 0]), k),
      ...[-1, 1].map(s => set(box([0.016, 0.014, tall - 0.1], 0.004, [s * wide / 6, 0.04, 0]), k)),
      ...Array.from({ length: 5 }, (_, r) => set(box([wide - 0.1, 0.014, 0.016], 0.004, [0, 0.04, (r - 2) * tall / 6]), k))]);
    p.add("cells", () => set(box([wide - 0.1, 0.02, tall - 0.1], 0.006, [0, 0.03, 0]), k));
  }
  p.add("steel", () => rod([-span / 2 + 0.1, high - 0.05, 0.05], [span / 2 - 0.1, high - 0.05, 0.05], 0.05, 8));
  const posts = [-span / 2 + 0.6, span / 2 - 0.6];
  p.add("frame", () => posts.flatMap(x => [strut([x, -0.3, 0.2], [x, high - 0.1, 0.07], [0.1, 0.1], 0.02), strut([x, 0, 1.1], [x, high * 0.7, 0.13], [0.06, 0.06], 0.012)]));
  p.add("footing", () => posts.flatMap(x => [box([0.5, 0.3, 0.5], 0.04, [x, 0, 0.2]), box([0.36, 0.24, 0.36], 0.03, [x, 0, 1.1])]));
  p.add("shell", () => box([0.3, 0.36, 0.18], 0.03, [posts[0]!, 1.1, 0.3]));
  p.add("rubber", () => hose([[posts[0]!, 0.95, 0.36], [posts[0]! - 0.15, 0.3, 0.5], [posts[0]! - 0.6, 0.05, 0.7]], 0.03, 6));
  const reach = tall / 2 * Math.cos(tilt / DEGREES) + 0.1, crown = high + tall / 2 * Math.sin(tilt / DEGREES);
  p.solid([-span / 2, -1, -reach], [span / 2, 1.35, -0.25], SOLID.top);
  p.solid([-span / 2, -1, -0.25], [span / 2, 2.0, 0.3], SOLID.top);
  p.solid([-span / 2, -1, 0.3], [span / 2, crown, 1.3], SOLID.top);
}

/**
 * A comms dish on its pedestal, looking along this frame's +z raised 35°: a pressed reflector bowl, a skin with a rolled
 * rim, ribbed behind by twelve tapering ribs and a hoop; the feed horn at its focus on four struts, a warning lamp on
 * the feed. The bowl's back hub sits on a trunnion block turning on an elevation axle in a yoke, a screw jack from the
 * yoke to a lever under the block setting its elevation; the yoke on a bolted slew ring atop a tapered pedestal with a
 * louvred access door at its back, on a poured footing. The feed's cable runs down a strut, over the rim and along the
 * back to the hub, and from the block down the yoke and pedestal into the ground.
 * Its reflector was one lathe profile wound the wrong way round, which builds nothing: from behind it was a bare
 * ring and spokes.
 */
export function dish(p: Piece, radius = 3.2): void {
  const tilt = 90 - 35, PIVOT = 3.9, BACK = 1, SKIN = 0.05, depth = radius * 0.3, focus = radius * radius / (4 * depth);
  // The bowl's frame: its axis +y, its vertex BACK over the elevation axle; turned up about the axle toward +z.
  const set = (shape: Manifold) => shape.rotate([tilt, 0, 0]).translate([0, PIVOT, 0]);
  const turn = ([x, y, z]: Vec3): Vec3 => {
    const c = Math.cos(tilt / DEGREES), s = Math.sin(tilt / DEGREES);
    return [x, PIVOT + y * c - z * s, y * s + z * c];
  };
  const bowl = (r: number) => BACK + depth * (r / radius) ** 2, rib = (r: number) => 0.06 + 0.2 * (1 - r / radius);
  const STEPS = 12, radii = Array.from({ length: STEPS + 1 }, (_, i) => radius * i / STEPS);
  // The skin, wound counter-clockwise: out along its back, up the rim, in along its face.
  p.add("shell", () => set(lathe([...radii.map(r => [r, bowl(r) - SKIN] as Vec2), ...[...radii].reverse().map(r => [r, bowl(r)] as Vec2)], [0, 0, 0], "y", 48)));
  p.add("frame", () => [set(band(radius, 0.045, [0, bowl(radius) - SKIN / 2, 0], "y", 48)),
    ...Array.from({ length: 12 }, (_, k) => {
      const a = k * TAU / 12, c = Math.cos(a), s = Math.sin(a), out = [0.7, 1.35, 2, 2.6, radius - 0.04];
      return out.slice(1).map((r1, i) => set(hull([out[i]!, r1].flatMap(r => [-0.03, 0.03].flatMap(side => [bowl(r) - SKIN + 0.005, bowl(r) - SKIN - rib(r)].map(y => [c * r - s * side, y, s * r + c * side] as Vec3))))));
    }).flat(),
    set(band(radius * 0.6, 0.035, [0, bowl(radius * 0.6) - SKIN - rib(radius * 0.6) + 0.03, 0], "y", 36)),
    // The hub, the trunnion block round the axle and the jack's lever under it.
    set(cylinder(0.7, 0.5, 0.04, [0, BACK - SKIN - 0.25, 0], "y", 20)), set(box([1.6, 0.6, 0.7], 0.05, [0, 0.15, 0])),
    set(box([0.16, 0.2, 0.8], 0.03, [0, 0.1, 0.6])), set(box([0.24, 0.16, 0.16], 0.03, [0, 0.1, 0.95])),
    // The feed: struts from the rim to its housing, the horn's mouth to the bowl.
    ...[1, 3, 5, 7].map(k => { const c = Math.cos(k * TAU / 8), s = Math.sin(k * TAU / 8); return set(rod([c * radius * 0.92, bowl(radius * 0.92) + 0.02, s * radius * 0.92], [c * 0.14, BACK + focus + 0.3, s * 0.14], 0.035, 6)); }),
    set(cylinder(0.16, 0.5, 0.03, [0, BACK + focus + 0.35, 0], "y", 12)),
    set(lathe([[0, 0], [0.3, 0], [0.11, 0.35], [0, 0.35]], [0, BACK + focus - 0.25, 0], "y", 14)),
    // The yoke: its base on the slew ring, its arms up to the axle's bearings.
    box([2.6, 0.22, 0.9], 0.04, [0, 3, 0]), ...[-1, 1].flatMap(side => [box([0.2, PIVOT - 2.9, 0.5], 0.04, [side * 1.1, (2.9 + PIVOT) / 2, 0]), cylinder(0.24, 0.26, 0.03, [side * 1.1, PIVOT, 0], "x", 14)]),
    box([0.3, 0.16, 0.16], 0.03, [0, 3.19, -0.42]),
  ]);
  p.add("steel", () => [...[1, 3, 5, 7].map(k => { const c = Math.cos(k * TAU / 8), s = Math.sin(k * TAU / 8); return set(box([0.16, 0.06, 0.16], 0.015, [c * radius * 0.92, bowl(radius * 0.92) + 0.02, s * radius * 0.92])); }),
    rod([-1.3, PIVOT, 0], [1.3, PIVOT, 0], 0.09, 10), cylinder(0.72, 0.2, 0.03, [0, 2.79, 0], "y", 24),
    studs(ringSites(0.62, 16, [0, 2.89, 0], "y", 1), 0.07, 0.03), studs(ringSites(0.7, 12, [0, 0.34, 0], "y", 1), 0.07, 0.03)]);
  p.add("amber", () => set(sphere(0.09, [0, BACK + focus + 0.66, 0], 8)));
  // The jack: a motor at the yoke, a screw in a barrel to the lever's clevis.
  const anchor: Vec3 = [0, 3.3, -0.42], clevis = turn([0, 0.1, 0.95]), reach = lerp3(anchor, clevis, 0.6);
  p.add("steel", () => rod(anchor, reach, 0.08, 10));
  p.add("chrome", () => rod(reach, clevis, 0.035, 8));
  p.add("shell", () => box([0.26, 0.26, 0.3], 0.04, [0, 3.38, -0.64]));

  // The pedestal: a tapered column on a bolted flange, its door at the back.
  p.add("footing", () => cylinder(1.3, 0.5, 0.06, [0, 0, 0], "y", 24));
  p.add("shell", () => lathe([[0, 0.2], [0.78, 0.2], [0.78, 0.34], [0.6, 0.42], [0.52, 2.69], [0, 2.69]], [0, 0, 0], "y", 24));
  p.add("frame", () => [plate(0.04, 1.52, 0.74, 0.1, [0, 0, 0]).rotate([0, 90, 0]).translate([0, 1.25, -0.585]),
    ...[0.8, 1.7].map(y => box([0.06, 0.18, 0.06], 0.015, [-0.34, y, -0.62]))]);
  p.add("trim", () => plate(0.05, 1.4, 0.62, 0.08, [0, 0, 0]).rotate([0, 90, 0]).translate([0, 1.25, -0.61]));
  p.add("steel", () => Array.from({ length: 4 }, (_, i) => box([0.4, 0.025, 0.03], 0.008, [0, 0.72 + i * 0.07, -0.645])));
  p.add("brass", () => box([0.04, 0.14, 0.05], 0.012, [0.22, 1.3, -0.65]));

  // The feed's cable, then the hub's down the yoke and the pedestal and into the ground.
  const d = Math.SQRT1_2;
  p.add("rubber", () => [
    hose(([[0.2 * d, BACK + focus + 0.25, 0.2 * d], [radius * 0.9 * d, bowl(radius * 0.9) + 0.07, radius * 0.9 * d], [(radius + 0.07) * d, bowl(radius) - 0.03, (radius + 0.07) * d],
      [(radius - 0.15) * d, bowl(radius - 0.15) - SKIN - 0.06, (radius - 0.15) * d], [1.4 * d, bowl(1.4) - SKIN - 0.05, 1.4 * d], [0.75 * d, BACK - SKIN - 0.3, 0.75 * d]] as Vec3[]).map(turn), 0.03, 6),
    hose([turn([0.8, 0.1, -0.2]), [1.25, 3.4, -0.3], [1.38, 2.95, -0.3], [0.85, 2.55, -0.25], [0.64, 2.2, -0.15], [0.7, 0.6, -0.12], [0.95, 0.28, 0], [1.45, 0.05, 0.1], [1.9, -0.15, 0.2]], 0.035, 6),
  ]);
  // Its solids: the pedestal and the yoke up to the axle, and the bowl as drawn, each square of it as deep as the bowl
  // stands over it, so a body walks under its low rim and stands in its dish.
  p.solid([-0.8, -1, -0.8], [0.8, 2.7, 0.8], SOLID.top);
  p.solid([-1.3, -1, -0.45], [1.3, PIVOT + 0.25, 0.45], SOLID.top);
  // Bowl and feed are binned apart: a square holding the bowl's low lip and the horn over it stands as two boxes with
  // the air between them, never one pillar.
  const SQUARE = 0.25, spans = new Map<string, { x: number; z: number; low: number; high: number }>();
  const bin = (part: "bowl" | "feed", at: Vec3) => {
    const [x, y, z] = turn(at), key = `${part}:${Math.floor(x / SQUARE)},${Math.floor(z / SQUARE)}`, span = spans.get(key);
    if (span) { span.low = Math.min(span.low, y); span.high = Math.max(span.high, y); }
    else spans.set(key, { x: Math.floor(x / SQUARE) * SQUARE, z: Math.floor(z / SQUARE) * SQUARE, low: y, high: y });
  };
  for (let r = 0; r <= radius + 1e-6; r += 0.05) for (let k = 0; k < 160; k++) {
    const c = Math.cos(k * TAU / 160), s = Math.sin(k * TAU / 160);
    bin("bowl", [r * c, bowl(r), r * s]); bin("bowl", [r * c, bowl(r) - SKIN - rib(r), r * s]);
  }
  // The feed's housing and horn at the focus.
  for (let y = BACK + focus - 0.25; y <= BACK + focus + 0.7; y += 0.05) for (let k = 0; k < 12; k++) bin("feed", [Math.cos(k * TAU / 12) * 0.3, y, Math.sin(k * TAU / 12) * 0.3]);
  for (const { x, z, low, high } of spans.values()) p.solid([x, low - 0.1, z], [x + SQUARE, high, z + SQUARE], SOLID.top);
}

// ---- the pad ------------------------------------------------------------------------------------------

/**
 * A transporter pad flush with the ground: a deck of riveted plate laid in rings round its emitter, twelve plates to
 * a ring; the emitter, a pale face let into the deck with the stations' pad glass glowing in two rings on it, one at
 * its rim and one round a captain's feet, as every pad aboard has (station/props/respawn-pad.ts); guide lights let
 * into the deck; the dress's ring near the rim barred as a hazard band; a bolted rim with a lamp on a caged post every
 * thirty degrees and three junction boxes outside it; and its console at `console` (this frame), a conduit from it to
 * the rim. The deck was one flat disc under twelve thin strips, and read as a drawing of a pad from where a captain
 * stands. The deck once stood 6 cm proud and the emitter 12 cm, and a captain beamed in stood with their feet sunk
 * in both (nothing under them is a solid: they stand on the ground), so the deck's top and the emitter's face are a
 * centimetre over the ground. Laid exactly at the ground's height, the deck fought the ground for every pixel and the
 * regolith's pocks showed through it in patches. The emitter was once a lens under a black grille inside three brass
 * coils, its face under the ground: the ground and its boot prints showed through, the coils read as rust, and nothing
 * glowed where the pads aboard glow.
 */
export function pad(p: Piece, radius: number, console: Vec2): void {
  const HUB = 1.3, round = (shape: Manifold, degrees: number) => shape.rotate([0, degrees, 0]);
  /** The deck, its top just over the ground. */
  const deck = p.sub([0, -0.048, 0]);
  /** Where the junction boxes stand round the rim (degrees from +z toward +x), clear of the console's quarter. */
  const BOXES = [110, 200, 320];
  // Laid in rings of many short faces, so the plating's map (round the pad, then out along its radius) bends with
  // them: thirty plates to a ring, each ring's edges on the plates' own seams at the odd metres.
  const polar: PlateMap = at => [Math.atan2(at[2], at[0]) / TAU * 60, Math.hypot(at[0], at[2])];
  const edges = [HUB, ...Array.from({ length: Math.ceil(radius / 2) }, (_, k) => 2 * k + 1).filter(r => r > HUB + 0.2 && r < radius - 0.2), radius];
  for (let k = 0; k + 1 < edges.length; k++) deck.plated(() => ring(edges[k]!, edges[k + 1]!, 0.36, 0.004, [0, -0.12, 0], "y", 96), polar, { u: 60 }, "deck");
  deck.add("trim", () => ring(radius - 1.05, radius - 0.6, 0.37, 0.01, [0, -0.118, 0], "y", 48));
  deck.add("rubber", () => Array.from({ length: 60 }, (_, k) => round(round(box([0.13, 0.014, 0.58], 0.003, [0, 0.068, 0]), 35).translate([0, 0, radius - 0.825]), k * 6)));
  deck.add("frame", () => [ring(radius - 0.16, radius + 0.1, 0.42, 0.03, [0, -0.12, 0], "y", 48), studs(ringSites(radius - 0.03, 24, [0, 0.09, 0], "y", 1), 0.09, 0.03)]);
  // The emitter's face, level with the deck, its steel rim a few millimetres proud, and its two rings of glass on it.
  p.add("shell", () => cylinder(HUB - 0.08, 0.2, 0.01, [0, -0.088, 0], "y", 48));
  p.add("steel", () => ring(HUB - 0.1, HUB + 0.02, 0.2, 0.01, [0, -0.084, 0], "y", 48));
  p.add("padGlass", () => [ring(HUB - 0.22, HUB - 0.12, 0.2, 0.003, [0, -0.085, 0], "y", 64), ring(0.39, 0.6, 0.2, 0.003, [0, -0.085, 0], "y", 48)]);
  // The lamps' posts and the junction boxes outside the rim, standing on the ground.
  p.add("frame", () => [...Array.from({ length: 12 }, (_, k) => round(cylinder(0.06, 0.5, 0.012, [0, 0.3, radius - 0.3], "y", 8), k * 30)),
    ...BOXES.map(turn => round(box([0.7, 0.42, 0.4], 0.04, [0, 0.19, radius + 0.5]), turn))]);
  p.add("brass", () => [...Array.from({ length: 12 }, (_, k) => round(cylinder(0.11, 0.1, 0.02, [0, 0.11, radius - 0.3], "y", 10), k * 30)),
    ...BOXES.flatMap(turn => [-0.2, 0.2].map(dx => round(cylinder(0.05, 0.08, 0.01, [dx, 0.44, radius + 0.5], "y", 8), turn)))]);
  // A cage round each lamp, and a collar round each guide light.
  p.add("steel", () => Array.from({ length: 12 }, (_, k) => round(band(0.13, 0.014, [0, 0.62, radius - 0.3], "y", 10), k * 30)));
  deck.add("steel", () => Array.from({ length: 12 }, (_, k) => round(ring(0.07, 0.13, 0.03, 0.006, [0, 0.062, radius - 1.75], "y", 10), k * 30 + 15)));
  p.add("amber", () => Array.from({ length: 12 }, (_, k) => round(sphere(0.12, [0, 0.62, radius - 0.3], 8), k * 30)));
  deck.add("amber", () => Array.from({ length: 12 }, (_, k) => round(sphere(0.07, [0, 0.055, radius - 1.75], 8), k * 30 + 15)));
  p.add("rubber", () => BOXES.map(turn => round(hose([[0, 0.3, radius + 0.3], [0, 0.12, radius + 0.18], [0, 0.04, radius + 0.02]], 0.04, 6), turn)));
  for (let k = 0; k < 12; k++) {
    const a = k * 30 / DEGREES, x = Math.sin(a) * (radius - 0.3), z = Math.cos(a) * (radius - 0.3);
    p.solid([x - 0.08, -1, z - 0.08], [x + 0.08, 0.7, z + 0.08], SOLID.top);
  }

  // The console: a pedestal with a sloped desk, a readout and three levers, turned to the pad.
  const [cx, cz] = console, c = p.sub([cx, 0, cz], Math.atan2(cx, cz) + Math.PI);
  c.add("footing", () => box([1, 0.3, 0.8], 0.04, [0, 0, 0]));
  c.add("shell", () => [box([0.8, 1, 0.5], 0.05, [0, 0.62, 0]), box([0.86, 0.1, 0.62], 0.03, [0, 1.16, 0.04], [-22, 0, 0])]);
  c.add("readout", () => box([0.4, 0.02, 0.3], 0.006, [-0.16, 1.215, 0.06], [-22, 0, 0]));
  c.add("brass", () => [0.14, 0.24, 0.34].map(x => rod([x, 1.2, 0.1], [x, 1.36, 0.16], 0.016, 5)));
  c.add("frame", () => [box([0.84, 0.06, 0.54], 0.015, [0, 0.16, 0]), studs([[-0.3, 0.5], [0.3, 0.5], [-0.3, 0.9], [0.3, 0.9]].map(([x, y]) => ({ at: [x!, y!, 0.25] as Vec3, normal: [0, 0, 1] as Vec3 })), 0.05, 0.02)]);
  const gap = Math.hypot(cx, cz) - radius;
  c.add("rubber", () => hose([[0.3, 0.2, 0.2], [0.34, 0.05, 0.5], [0.2, 0.04, gap * 0.6], [0, 0.03, gap + 0.1]], 0.04, 6));
  c.solid([-0.45, -1, -0.3], [0.45, 1.3, 0.3], SOLID.top);
}

/**
 * A pump set on its skid, along this frame's x: a finned motor, a coupling under its guard, the pump's casing with a
 * bolted cover, its intake out to a flanged well head at +x and its discharge up and over to +z past two valves, a
 * gauge on the riser and a switch box on a post.
 */
export function pump(p: Piece): void {
  const shaft = 0.62;
  p.add("footing", () => box([3, 0.3, 1.5], 0.05, [0.1, 0, 0]));
  p.add("frame", () => [...[-0.45, 0.45].map(z => strut([-1.25, 0.2, z], [1.25, 0.2, z], [0.1, 0.12], 0.02)), ...[-1.1, 0, 1.1].map(x => strut([x, 0.2, -0.5], [x, 0.2, 0.5], [0.08, 0.08], 0.015)),
    cylinder(0.46, 0.36, 0.04, [0.62, shaft, 0], "x", 18), studs(ringSites(0.38, 10, [0.8, shaft, 0], "x", 1), 0.07, 0.03),
    ...Array.from({ length: 7 }, (_, k) => ring(0.37, 0.45, 0.03, 0.008, [-0.82 + k * 0.12, shaft, 0], "x", 16)),
    box([0.5, 0.36, 0.5], 0.04, [0.62, 0.36, 0]), box([0.7, 0.3, 0.5], 0.04, [-0.45, 0.36, 0]),
    strut([-1.05, 0, -0.72], [-1.05, 1.3, -0.72], [0.07, 0.07], 0.012)]);
  p.add("shell", () => [cylinder(0.38, 0.96, 0.04, [-0.45, shaft, 0], "x", 16), box([0.4, 0.56, 0.22], 0.03, [-1.05, 1.25, -0.6])]);
  p.add("steel", () => [box([0.36, 0.34, 0.5], 0.03, [0.2, shaft + 0.03, 0]), rod([0.8, shaft, 0], [1.7, shaft, 0], 0.09, 8),
    cylinder(0.2, 1, 0.03, [1.7, 0.4, 0], "y", 12), ring(0.2, 0.3, 0.06, 0.012, [1.7, 0.9, 0], "y", 12), studs(ringSites(0.25, 8, [1.7, 0.93, 0], "y", 1), 0.06, 0.02),
    hose([[0.62, shaft + 0.4, 0], [0.62, 1.5, 0], [0.62, 1.66, 0.3], [0.62, 1.66, 1.2], [0.62, 0.5, 1.5]], 0.09, 8)]);
  p.add("brass", () => [cylinder(0.3, 0.06, 0.012, [-0.95, shaft, 0], "x", 14), sphere(0.17, [0.62, 1.66, 0.62], 10), sphere(0.17, [0.62, 1.66, 1.02], 10),
    cylinder(0.12, 0.06, 0.012, [0.62, 1.25, -0.16], "z", 12), rod([-0.86, 1.3, -0.48], [-0.74, 1.42, -0.48], 0.02, 5)]);
  p.add("readout", () => cylinder(0.095, 0.02, 0.005, [0.62, 1.25, -0.2], "z", 12));
  p.add("valve", () => [...wheel([0.62, 1.8, 0.62], 0.15, "y"), ...wheel([0.62, 1.8, 1.02], 0.15, "y")]);
  p.add("amber", () => sphere(0.04, [-0.84, 1.4, -0.6], 6));
  p.solid([-1.3, -1, -0.8], [1.95, 1.8, 1.6], SOLID.top);
}

// ---- stores -------------------------------------------------------------------------------------------

/** A banded crate `side` square and `tall` high in `finish`: corner irons, two bands, a hasp and a stencil plate; a top a captain stands on. */
export function crate(p: Piece, side: number, tall: number, finish: Finish): void {
  const half = side / 2;
  p.add(finish, () => box([side, tall, side], 0.03, [0, tall / 2, 0]));
  p.add("frame", () => [
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => box([0.1, tall + 0.02, 0.1], 0.015, [sx! * (half - 0.03), tall / 2, sz! * (half - 0.03)])),
    ...[0.22, 0.78].map(share => box([side + 0.03, 0.07, side + 0.03], 0.012, [0, tall * share, 0])),
    box([side + 0.04, 0.05, side + 0.04], 0.012, [0, tall - 0.02, 0]),
  ]);
  p.add("brass", () => [box([0.12, 0.16, 0.04], 0.012, [0, tall * 0.9, half + 0.02]), box([0.34, 0.2, 0.02], 0.006, [0, tall * 0.5, half + 0.012])]);
  p.solid([-half * 0.85, -1, -half * 0.85], [half * 0.85, tall, half * 0.85], SOLID.top);
}

/** A drum on end in `finish`: two rolling hoops, a rim top and bottom, a bung. */
export function drum(p: Piece, finish: Finish): void {
  p.add(finish, () => lathe([[0, 0], [0.275, 0], [0.29, 0.02], [0.29, 0.86], [0.275, 0.88], [0.26, 0.88], [0.26, 0.85], [0, 0.85]], [0, 0, 0], "y", 14));
  p.add("frame", () => [0.29, 0.59].map(y => band(0.295, 0.018, [0, y, 0], "y", 14)));
  p.add("brass", () => cylinder(0.04, 0.04, 0.008, [0.14, 0.87, 0], "y", 6));
}

/** `count` drums stood together on the ground, the first `tipped` of them lying on their sides, in `finishes` by turn. */
export function drums(p: Piece, count: number, finishes: readonly Finish[], key: string): void {
  const random = rng(`settlement:drums:${key}`), across = Math.ceil(Math.sqrt(count));
  for (let k = 0; k < count; k++) {
    const x = (k % across) * 0.62 + (random() - 0.5) * 0.06, z = Math.floor(k / across) * 0.62 + (random() - 0.5) * 0.06;
    drum(p.sub([x, 0, z], random() * TAU), finishes[k % finishes.length]!);
  }
  const rows = Math.ceil(count / across);
  p.solid([-0.31, -1, -0.31], [(across - 1) * 0.62 + 0.31, 0.88, (rows - 1) * 0.62 + 0.31], SOLID.top);
}

/** Gas bottles chained upright in a rack along this frame's x: `count` of them, valves capped in brass. */
export function bottles(p: Piece, count = 4): void {
  const pitch = 0.3, span = count * pitch;
  p.add("frame", () => [box([span + 0.16, 0.06, 0.4], 0.015, [0, 0.03, 0]),
    ...[-1, 1].flatMap(s => [strut([s * (span / 2 + 0.05), 0, -0.17], [s * (span / 2 + 0.05), 1.15, -0.17], [0.05, 0.05], 0.01), strut([s * (span / 2 + 0.05), 0, 0.17], [s * (span / 2 + 0.05), 0.5, 0.17], [0.05, 0.05], 0.01)]),
    box([span + 0.14, 0.05, 0.05], 0.01, [0, 1.12, -0.17]), box([span + 0.14, 0.05, 0.05], 0.01, [0, 0.5, 0.17])]);
  p.add("steel", () => rod([-span / 2 - 0.05, 0.95, 0.15], [span / 2 + 0.05, 0.95, 0.15], 0.012, 4));
  for (let k = 0; k < count; k++) {
    const x = (k - (count - 1) / 2) * pitch;
    p.add(k % 2 ? "trim" : "shell", () => lathe([[0, 0], [0.11, 0], [0.12, 0.02], [0.12, 1.15], [0.1, 1.27], [0.05, 1.33], [0, 1.33]], [x, 0.06, 0], "y", 10));
    p.add("brass", () => [cylinder(0.04, 0.1, 0.01, [x, 1.43, 0], "y", 6), cylinder(0.06, 0.03, 0.008, [x, 1.49, 0], "y", 8)]);
  }
  p.solid([-span / 2 - 0.1, -1, -0.22], [span / 2 + 0.1, 1.5, 0.22], SOLID.top);
}

export { buggy } from "./buggy";

/** A pennant on a pole: stiffened along its top by a rod, as nothing flies a flag here; the dress's trim with a band of its shell. */
export function pennant(p: Piece, height = 5): void {
  p.add("steel", () => [rod([0, -0.3, 0], [0, height, 0], 0.035, 6), rod([0, height - 0.08, 0], [1.3, height - 0.08, 0], 0.016, 5), box([0.3, 0.04, 0.3], 0.012, [0, 0.02, 0])]);
  p.add("trim", () => hull([[0.04, height - 0.1, 0.008], [1.26, height - 0.1, 0.008], [0.04, height - 0.85, 0.008], [0.04, height - 0.1, -0.008], [1.26, height - 0.1, -0.008], [0.04, height - 0.85, -0.008], [1.26, height - 0.5, 0.008], [1.26, height - 0.5, -0.008]]));
  p.add("shell", () => box([0.14, 0.62, 0.03], 0.006, [0.36, height - 0.44, 0]));
  p.add("brass", () => sphere(0.06, [0, height + 0.04, 0], 6));
  p.solid([-0.12, -1, -0.12], [0.12, height, 0.12], SOLID.post);
}
