// Ellis Yard (shared/depot-shape.ts), Mara's family shipwrights built in orbit, for
// depots.ts: one truss keel that is their slip and the line every module rides, east to west the dry-dock hoop with the
// Wayfarer in work, the parts store, the crane over a half-built hull run out of the Berth's open clamshell, the tank ring,
// the workshop with its open hangar alongside, the strapped tank cluster, the stores module and the green croft, the
// radiators and the solar wing; the family's own hab hangs under the keel, greenhouse first.
// Its working machines are station motion (shared/station-motion.ts YARD_MOTION, built here by yardMovers): the slip
// crane's trolley carrying a plate on its hook with its floods, the hoop crane's trolley and hook, the hangar hoist's
// hook, the spacewalker working round the hoop, and the welders' arcs and sparks.
import type { Part } from "../core/mesh";
import type { FixtureKind } from "../../src/shared/fixtures";
import type { Mat4, Vec3 } from "../core/types";
import type { CrossSection, Manifold } from "manifold-3d";
import {
  clamshellPoint, frameRadius, frameShare, YARD_CANS, YARD_CLAMSHELL, YARD_CRANE, YARD_GREENHOUSE, YARD_HANGAR, YARD_HANGAR_HOIST, YARD_HANGAR_HULL, YARD_HOOP, YARD_HULL,
  YARD_KEEL, YARD_RADIATORS, YARD_RUNABOUT, YARD_SLIP, YARD_TANK_RING, YARD_TANKS, YARD_WALKER, YARD_WING, type DepotShape, type YardCan, type YardFrame,
} from "../../src/shared/depot-shape";
import { figurePoint, TORCH, YARD_FIGURES, YARD_MOTION, type FigureFrame } from "../../src/shared/station-motion";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { STATION_KIT } from "../../src/shared/standards";
import type { RoomLayout, Side } from "../../src/shared/world";
import { WALL } from "../station/wall";
import { manifold } from "../core/manifold";
import { extrude, roundedRect } from "../core/shapes";
import { GLASS, lampOf } from "../core/paint";
import { bolts, handrail, hazard, hookBlock, ladder, ram, Rig, rod, trolleyRail, warningPlate } from "../station/rigging";
import { hoopWayfarer } from "../station/yard-wayfarer";
import { Assembly, authoredBox, bar, block, drum } from "./faraday-kit";
import { boxTruss, DEG, DEPOT_PAINT, glazedWindow, inFrame, Kit, lampAt, lathed, plainBox, rigInto, serviceHatch, type DepotFinish } from "./depot-kit";
import { boxMap, plated, type PlateMap } from "./plating";
import {
  berthingRing, blanketSection, curvedPanel, hardwareCluster, moduleBody, moduleConduit, modulePlace as canPlace, moduleSurface, shieldModule,
} from "./pressure-module";

/**
 * The Wayfarer in work in the Yard's hoop, in the starter ship's Ellis Yard colours. Kept out of the
 * assembly: she is the flying hull's own model, not part of the depot's coplanar gate or its room cuts.
 */
export function hullInWork(): Part[] {
  const { primary, secondary, accent } = CONTENT.ships[STARTER_HULL]!;
  return hoopWayfarer([...YARD_HULL], [primary, secondary, accent]);
}

const canCache = new Map<string, Manifold>();
/** A can's solid grown `grow` (shared/depot-shape.ts YARD_CANS), kept for booleans: never handed to an assembly itself. */
function canAt(c: YardCan, grow = 0): Manifold {
  const key = `${c.axis}:${c.center.join()}:${c.radius}:${c.from}:${c.to}:${c.domes.join()}:${c.cones?.join() ?? ""}:${grow}`;
  let solid = canCache.get(key);
  if (!solid) canCache.set(key, solid = moduleBody(c, grow));
  return solid;
}
/** The skin of a can between `a` and `b` out from its hull (negative inside). */
const shell = (c: YardCan, a: number, b: number) => canAt(c, b).subtract(canAt(c, a));
/** A ring round a can's axis from `r0` to `r1` out and `t0` to `t1` along it. */
const annulus = (c: YardCan, r0: number, r1: number, t0: number, t1: number, sides = 8 * Math.max(4, Math.round(c.radius * 1.25))) =>
  canPlace(c, lathed([[r0, t0], [r1, t0], [r1, t1], [r0, t1]], sides));
/** The point `r` out from a can's axis toward `d` (a unit direction across it), `t` along it. */
const canPoint = (c: YardCan, d: Vec3, r: number, t: number): Vec3 => c.center.map((v, k) => (k === c.axis ? t : v) + d[k]! * r) as Vec3;
/**
 * The direction across a can on `axis` toward `angle` round it, as moduleSurface turns it (along x: 0 south, 90° up,
 * 180° north; along z, the Yard's rooms' cans: 0 east, 90° up).
 */
const toward = (angle: number, axis: YardCan["axis"] = 0): Vec3 =>
  axis === 0 ? [0, Math.sin(angle * DEG), Math.cos(angle * DEG)] : axis === 1 ? [Math.cos(angle * DEG), 0, Math.sin(angle * DEG)] : [Math.cos(angle * DEG), Math.sin(angle * DEG), 0];
/** The block's slice of all space from `t0` to `t1` along a can's axis. */
const along = (c: YardCan, t0: number, t1: number) => block(c.axis === 0 ? [t0, -200, -200] : [-200, t0, -200], c.axis === 0 ? [t1, 200, 200] : [200, t1, 200], 0);
/**
 * The plating of the yard's cans: round each, u its angle at a common 11 m (so the cans share one period) and v along
 * it; a bulkhead's or dome's face flat across it. Each vertex takes the can whose skin it lies nearest.
 */
function cansMap(cans: readonly YardCan[]): PlateMap {
  const crossing = (c: YardCan, p: readonly number[]) => ([0, 1, 2] as const).filter(k => k !== c.axis).map(k => p[k]! - c.center[k]!) as [number, number];
  return (p, n) => {
    let best = cans[0]!, gap = Infinity;
    for (const c of cans) {
      const [a, b] = crossing(c, p), t = p[c.axis]!, rho = Math.hypot(a, b);
      const end = t < c.from ? [c.from, c.domes[0]] as const : t > c.to ? [c.to, c.domes[1]] as const : null;
      const d = !end ? Math.min(Math.abs(rho - c.radius), rho <= c.radius + 0.02 ? Math.min(Math.abs(t - c.from), Math.abs(t - c.to)) : Infinity)
        : end[1] > 0 ? Math.abs(Math.hypot(rho / c.radius, (t - end[0]) / end[1]) - 1) * c.radius : Math.abs(t - end[0]) + Math.max(0, rho - c.radius);
      if (d < gap) { gap = d; best = c; }
    }
    const [a, b] = crossing(best, p);
    // The seam where the angle wraps runs along the can's underside.
    return Math.abs(n[best.axis]!) > 0.7 ? [a, b] : [(best.axis === 0 ? Math.atan2(b, a) : Math.atan2(a, b)) * 11, p[best.axis]!];
  };
}
const CAN_PERIODS = { u: 2 * Math.PI * 11 };

type Face = "x+" | "x-" | "z+" | "z-";
/** A solid built facing +z (u across, v up, w out) turned to face `face`, w = 0 at `plane` on its axis. */
function onFace(face: Face, plane: number, m: Manifold): Manifold {
  const turned = m.rotate([0, { "x+": 90, "x-": -90, "z-": 180, "z+": 0 }[face], 0]);
  return face[0] === "x" ? turned.translate([plane, 0, 0]) : turned.translate([0, 0, plane]);
}
/** A face's u for the station coordinate `s` along it (z on x faces, x on z faces). */
const faceU = (face: Face, s: number) => (face === "x+" || face === "z-" ? -s : s);
/**
 * An opening through a can's hull on `face`: `along` (station coordinates) and `up` at `plane` (inside the hull),
 * its foot falling `drop` and its other sides flaring `flare` 4 m out; `round` for a porthole. It reaches `reach` out
 * (4 m) and leaves a neighbouring can it would run into, `spare`, whole.
 */
interface Opening { face: Face; plane: number; along: readonly [number, number]; up: readonly [number, number]; drop?: number; flare?: number; round?: true; reach?: number; spare?: YardCan; deep?: number }
/** An opening's cutter grown `grow`: from 1 m inside its plane to past the hull. */
function openingCut(o: Opening, grow = 0): Manifold {
  const { Manifold, CrossSection } = manifold();
  const [u0, u1] = [faceU(o.face, o.along[0]), faceU(o.face, o.along[1])].sort((a, b) => a - b) as [number, number], [v0, v1] = o.up;
  const f = o.flare ?? 0.1, drop = o.drop ?? 0.3, r = Math.min(0.9, (u1 - u0) / 2 - 0.05, (v1 - v0) / 2 - 0.05);
  const slab = (a: number, b: number, c: number, d: number, rr: number, w: number) =>
    extrude(o.round ? CrossSection.circle((b - a) / 2, 48) : roundedRect(b - a, d - c, rr), 0.02).translate([(a + b) / 2, (c + d) / 2, w]);
  const cutter = onFace(o.face, o.plane, Manifold.hull([
    slab(u0 - grow, u1 + grow, v0 - grow, v1 + grow, r + grow, -1),
    slab(u0 - grow - f, u1 + grow + f, v0 - grow - drop, v1 + grow + f, r + grow + f, Math.max(4, o.reach ?? 4)),
  ]).intersect(block([-100, -100, -2], [100, 100, o.reach ?? 4], 0)));
  return o.spare ? cutter.subtract(canAt(o.spare, 0.02)) : cutter;
}
/** A slanted stroke across a face from (u0, v0) to (u1, v1), `width` wide, long through w. */
function stroke(face: Face, plane: number, [u0, v0]: readonly [number, number], [u1, v1]: readonly [number, number], width: number): Manifold {
  const { CrossSection } = manifold(), du = u1 - u0, dv = v1 - v0, l = Math.hypot(du, dv), nu = (-dv / l) * width / 2, nv = (du / l) * width / 2;
  return onFace(face, plane, extrude(new CrossSection([[u0 - nu, v0 - nv], [u1 - nu, v1 - nv], [u1 + nu, v1 + nv], [u0 + nu, v0 + nv]]), 8).translate([0, 0, 1]));
}
/** An opening's thick graphite frame and brass bezel laid on a can's hull round its mouth. Returns its cutter. */
function windowFrame(kit: Kit, c: YardCan, o: Opening): Manifold {
  // Where a spared neighbour stands in front, the frame and bezel stop short of its skin, each at its own depth.
  const spare = (solid: Manifold, gap: number) => (o.spare ? solid.subtract(canAt(o.spare, gap)) : solid);
  const front = (w: number) => onFace(o.face, o.plane, block([-100, -100, w], [100, 100, 10], 0));
  kit.put("structure", spare(openingCut(o, 0.42).intersect(shell(c, -0.06, 0.18)).intersect(front(-0.3)).subtract(openingCut(o, 0.02)), 0.06));
  kit.put("brass", spare(openingCut(o, 0.16).intersect(shell(c, 0.12, 0.25)).intersect(front(-0.25)).subtract(openingCut(o, 0.05)), 0.1));
  return openingCut(o);
}
/** How far under the skin a window's room starts: behind its frame, pane and mullions. */
const ROOM_FRONT = 0.3;
/**
 * The room behind an opening on `c`: from `front` (ROOM_FRONT) to `deep` (0.6 m) under the skin and `deep` wider than
 * the opening every way, so a window seen as slantwise as 45° still shows the room round it, never the hull's solid;
 * grown `grow` sideways and back.
 */
function roomBehind(c: YardCan, o: Opening, grow = 0, front = ROOM_FRONT): Manifold {
  const { CrossSection } = manifold();
  const [u0, u1] = [faceU(o.face, o.along[0]), faceU(o.face, o.along[1])].sort((a, b) => a - b) as [number, number], [v0, v1] = o.up;
  const deep = o.deep ?? 0.6, g = deep + grow, k = o.face[0] === "x" ? 0 : 2, axis = (o.face[1] === "+" ? 1 : -1) * (c.center[k]! - o.plane);
  const section = o.round ? CrossSection.circle((u1 - u0) / 2 + g, 48)
    : roundedRect(u1 - u0 + 2 * g, v1 - v0 + 2 * g, Math.min(0.9, (u1 - u0) / 2 - 0.05, (v1 - v0) / 2 - 0.05) + g);
  // From the can's axis out, so the room takes the near side of the skin and never the far one.
  return onFace(o.face, o.plane, extrude(section, 1 - axis).translate([(u0 + u1) / 2, (v0 + v1) / 2, (1 + axis) / 2])).intersect(shell(c, -deep - grow, -front));
}
/**
 * A window through a can's hull: its frame (`windowFrame`), the glass following the hull's curve, its `mullions`
 * (station coordinates along the face) behind it and two cool reflected strokes. The room behind it is `roomBehind`'s.
 */
function hullWindow(kit: Kit, c: YardCan, o: Opening, mullions: readonly number[]): void {
  const cut = windowFrame(kit, c, o);
  kit.put("pane", cut.intersect(shell(c, -0.22, -0.16)));
  for (const m of mullions) {
    const u = faceU(o.face, m);
    kit.put("mullion", onFace(o.face, o.plane, block([u - 0.07, -50, -2], [u + 0.07, 50, 6], 0)).intersect(cut).intersect(shell(c, -0.15, -0.03)));
  }
  const [u0, u1] = [faceU(o.face, o.along[0]), faceU(o.face, o.along[1])].sort((a, b) => a - b) as [number, number], [v0, v1] = o.up, w = u1 - u0, h = v1 - v0;
  kit.put("baySheen", stroke(o.face, o.plane, [u0 + w * 0.16, v0 + h * 0.48], [u0 + w * 0.36, v0 + h * 0.8], 0.09).intersect(cut).intersect(shell(c, -0.14, -0.1)),
    stroke(o.face, o.plane, [u0 + w * 0.32, v0 + h * 0.42], [u0 + w * 0.42, v0 + h * 0.58], 0.06).intersect(cut).intersect(shell(c, -0.14, -0.1)));
}
/**
 * A thing laid on a can's skin: `shape`, drawn across the face of the can toward `d` (+x the can's axis turned, +y up
 * the skin), cut to the skin from `a` to `b` out. Centred `t` along the can.
 */
function onSkin(c: YardCan, d: Vec3, t: number, shape: CrossSection, a: number, b: number): Manifold {
  // u along the can, w out through the skin, v = w × u up the skin.
  const u = c.axis === 0 ? (d[2] < 0 ? [-1, 0, 0] : [1, 0, 0]) as Vec3 : (d[0] > 0 ? [0, 0, -1] : [0, 0, 1]) as Vec3;
  const v: Vec3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const at = canPoint(c, [0, 0, 0], 0, t);
  const m: Mat4 = [...u, 0, ...v, 0, ...d, 0, ...at, 1] as Mat4;
  return extrude(shape, 2 * c.radius).translate([0, 0, c.radius]).transform(m).intersect(shell(c, a, b));
}

/** A plating map round the hoop's axis (+x through `center`): u along the ring at `radius`, v across its faces. */
function hoopMap(center: Readonly<Vec3>, radius: number): PlateMap {
  return (p, n) => {
    const y = p[1] - center[1], z = p[2] - center[2], r = Math.hypot(y, z), u = Math.atan2(z, y) * radius;
    return Math.abs(n[0]) > Math.abs(n[1] * y + n[2] * z) / r ? [u, r] : [u, p[0] - center[0]];
  };
}
/** A ring round the hoop's axis from `r0` to `r1` out and `x0` to `x1` along it, its corners chamfered `c`. */
function hoopRing(r0: number, r1: number, x0: number, x1: number, c = 0, sides = 128): Manifold {
  const profile: [number, number][] = c > 0
    ? [[r0 + c, x0], [r1 - c, x0], [r1, x0 + c], [r1, x1 - c], [r1 - c, x1], [r0 + c, x1], [r0, x1 - c], [r0, x0 + c]]
    : [[r0, x0], [r1, x0], [r1, x1], [r0, x1]];
  return lathed(profile, sides).rotate([0, 0, -90]).translate(YARD_HOOP.center);
}
/** A solid built at the hoop's crown (+y out from its axis, +z along the ring, +x the axis) turned `degrees` round toward +z. */
const onHoop = (solid: Manifold, degrees: number) => solid.rotate([degrees, 0, 0]).translate(YARD_HOOP.center);
/** The part of `solid` round the hoop's axis from `deg0` to `deg1` (from its crown toward +z). */
function hoopSector(solid: Manifold, deg0: number, deg1: number): Manifold {
  const { CrossSection } = manifold(), steps = Math.max(2, Math.ceil((deg1 - deg0) / 3));
  const fan: [number, number][] = [[0, 0], ...Array.from({ length: steps + 1 }, (_, k): [number, number] => {
    const t = (deg0 + (deg1 - deg0) * k / steps) * DEG;
    return [50 * Math.cos(t), 50 * Math.sin(t)];
  })];
  // The fan drawn in (y, z) round the axis, extruded along x.
  return solid.intersect(extrude(new CrossSection(fan), 30).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, ...YARD_HOOP.center, 1] as Mat4));
}

/** How far the hull in work stands out from the hoop's axis toward `degrees`, where the ring's plane crosses her. */
function hullReach(wayfarer: readonly Part[], degrees: number): number {
  const [cx, cy, cz] = YARD_HOOP.center, t = degrees * DEG, dy = Math.cos(t), dz = Math.sin(t);
  let reach = 0;
  for (const { mesh } of wayfarer) for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i]! - cx, y = mesh.positions[i + 1]! - cy, z = mesh.positions[i + 2]! - cz, r = Math.hypot(y, z);
    if (Math.abs(x) < 1.6 && r > 0.01 && (y * dy + z * dz) / r > Math.cos(12 * DEG)) reach = Math.max(reach, y * dy + z * dz);
  }
  return reach;
}

/** The frame at `at` whose +z runs along `dir`, its +x level. */
function frameAt(at: Vec3, dir: readonly number[]): Mat4 {
  const l = Math.hypot(dir[0]!, dir[1]!, dir[2]!), z: Vec3 = [dir[0]! / l, dir[1]! / l, dir[2]! / l];
  const h = Math.hypot(z[0], z[2]) || 1, x: Vec3 = [z[2] / h, 0, -z[0] / h];
  return [...x, 0, z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0], 0, ...z, 0, ...at, 1] as Mat4;
}
/** A work flood at `head` aimed along `aim`: graphite housing, its lit face, and in `lamps` the bulb that throws its light. */
function flood(kit: Kit, lamps: Kit, head: Vec3, aim: readonly number[], size = 1): void {
  const m = frameAt(head, aim), s = size;
  kit.put("structure", block([-0.45 * s, -0.3 * s, -0.5], [0.45 * s, 0.3 * s, 0], 0.05).transform(m));
  kit.put("work", block([-0.38 * s, -0.24 * s, -0.02], [0.38 * s, 0.24 * s, 0.04], 0).transform(m));
  lamps.put("work", block([-0.3 * s, -0.18 * s, -0.08], [0.3 * s, 0.18 * s, -0.06], 0).transform(m));
  lamps.put("structure", block([-0.3 * s, -0.18 * s, -0.16], [0.3 * s, 0.18 * s, -0.12], 0).transform(m));
}
/** Fairy lights through `points`: a bulb at each, warm white, amber, green and rose in turn, on a black flex. */
function fairyLights(kit: Kit, points: readonly Vec3[], bulb = 0.09): void {
  const { Manifold } = manifold(), colours = ["light", "amber", "green", "beacon"] as const;
  points.forEach((p, k) => {
    kit.put(colours[k % colours.length]!, Manifold.sphere(bulb, 10).translate(p));
    if (k) kit.put("rubber", rod(points[k - 1]!, p, 0.018, 5));
  });
}
/** A string of lights looping along a can toward `angle` from `t0` to `t1`, `r` out, sagging between its hooks. */
function stringLights(kit: Kit, c: YardCan, angle: number, t0: number, t1: number, out: number, sag: number, bulb = 0.12): void {
  const span = 2.4, count = Math.round((t1 - t0) / 0.6);
  fairyLights(kit, Array.from({ length: count + 1 }, (_, k): Vec3 => {
    const t = t0 + (t1 - t0) * k / count, drop = sag * Math.sin(Math.PI * (((t - t0) % span) / span));
    return canPoint(c, toward(angle - drop / c.radius / DEG), c.radius + out, t);
  }), bulb);
  for (let t = t0; t <= t1 + 0.01; t += span) kit.put("steel", rod(canPoint(c, toward(angle), c.radius - 0.05, t), canPoint(c, toward(angle), c.radius + out + 0.05, t), 0.035, 5));
}

/** The family's mark, a wrench in a ring (wordless), `radius` to the ring. */
function wrenchMark(radius: number): CrossSection {
  const { CrossSection } = manifold(), s = radius / 1.6;
  return CrossSection.union([
    CrossSection.square([2.0, 0.26], true),
    CrossSection.circle(0.42, 32).translate([-1.0, 0]).subtract(CrossSection.square([0.6, 0.26], true).translate([-1.3, 0])),
    CrossSection.circle(0.3, 32).translate([1.0, 0]).subtract(CrossSection.circle(0.15, 24).translate([1.0, 0])),
  ]).rotate(35).scale([s, s]);
}
/**
 * The family's emblem painted on hardware: a ring `radius` across and the wrench in it, in `paint` (their terracotta
 * on cream, cream on a terracotta tank), each laid by `on` (a shape and its skin's span, inner and outer).
 */
function emblem(kit: Kit, radius: number, on: (shape: CrossSection, a: number, b: number) => Manifold, paint: DepotFinish = "band"): void {
  const { CrossSection } = manifold(), ring = radius * 0.16;
  kit.put(paint, on(CrossSection.circle(radius, 64).subtract(CrossSection.circle(radius - ring, 64)), -0.04, 0.12), on(wrenchMark(radius - ring * 1.6), -0.04, 0.12));
}
/** The emblem on a can's flank toward `angle`, `t` along it, ringed in bulbs. */
function canEmblem(kit: Kit, c: YardCan, angle: number, t: number, radius: number): void {
  emblem(kit, radius, (shape, a, b) => onSkin(c, toward(angle), t, shape, a, b));
  const rho = radius + 0.55;
  fairyLights(kit, Array.from({ length: 29 }, (_, k): Vec3 => {
    const a = (k / 28) * 2 * Math.PI;
    return canPoint(c, toward(angle + (rho * Math.sin(a) / c.radius) / DEG), c.radius + 0.12, t + Math.sign(Math.cos(angle * DEG)) * rho * Math.cos(a));
  }), 0.18);
}

// ---- hardware where work happens: each in a can's surface frame, +x along, +y across, +z out

/** A solid in a can's surface frame at `t`, `angle` round it (degrees, toward's), `out` from its skin. */
const atSkin = (c: YardCan, t: number, angle: number, out = 0) => moduleSurface(c, t, angle * DEG, out);
/** An avionics or stores box on the skin: `size` (along, across, out), its door and hinges, a vent grille, a cable into the skin. */
function serviceBox(kit: Kit, c: YardCan, t: number, angle: number, size: Vec3, finish: DepotFinish = "podCream"): void {
  const m = atSkin(c, t, angle, -0.05), [a, b, h] = size.map(v => v / 2) as Vec3;
  const put = (f: DepotFinish, ...solids: Manifold[]) => kit.put(f, ...solids.map(s => s.transform(m)));
  put("structure", block([-a - 0.12, -b - 0.12, -0.2], [a + 0.12, b + 0.12, 0.18], 0.04));
  put(finish, block([-a, -b, 0.1], [a, b, 2 * h], Math.min(0.12, h / 3)));
  put("hullShade", block([-a + 0.18, -b + 0.18, 2 * h - 0.02], [a * 0.15, b - 0.18, 2 * h + 0.05], 0.02));
  for (let k = 0; k < 4; k++) put("structure", block([a * 0.35, -b + 0.25 + k * (2 * b - 0.5) / 4, 2 * h - 0.02], [a - 0.18, -b + 0.36 + k * (2 * b - 0.5) / 4, 2 * h + 0.06], 0));
  put("brass", block([-a - 0.04, -b * 0.5 - 0.1, h * 0.6], [-a + 0.06, -b * 0.5 + 0.1, h * 1.4], 0), block([-a - 0.04, b * 0.5 - 0.1, h * 0.6], [-a + 0.06, b * 0.5 + 0.1, h * 1.4], 0));
  put("rubber", rod([a * 0.6, b + 0.05, h], [a * 0.6, b + 0.5, 0.05], 0.06, 6));
}
/** A grapple fixture on the skin: a graphite base plate, its target cross and the pin the arm takes. */
function grapple(kit: Kit, c: YardCan, t: number, angle: number): void {
  const { Manifold } = manifold(), m = atSkin(c, t, angle, -0.05);
  kit.put("structure", Manifold.cylinder(0.32, 0.85, 0.85, 24).transform(m));
  kit.put("hullLight", block([-0.6, -0.06, 0.3], [0.6, 0.06, 0.36], 0).transform(m), block([-0.06, -0.6, 0.3], [0.06, 0.6, 0.36], 0).transform(m));
  kit.put("steel", Manifold.cylinder(0.9, 0.12, 0.12, 12).translate([0, 0, 0.3]).transform(m), Manifold.sphere(0.2, 12).translate([0, 0, 1.2]).transform(m));
  for (const a of [0, 120, 240]) kit.put("brass", block([-0.1, 0.6, 0.28], [0.1, 0.8, 0.5], 0).rotate([0, 0, a]).transform(m));
}
/** A shielded EVA lamp on a short arm off the skin, its warm face aimed back along the skin at the work. */
function evaLight(kit: Kit, c: YardCan, t: number, angle: number, aim: 1 | -1 = 1): void {
  const m = atSkin(c, t, angle, -0.05), span = (a: number, b: number) => [Math.min(aim * a, aim * b), Math.max(aim * a, aim * b)] as const;
  const [h0, h1] = span(0.2, 0.62), [f0, f1] = span(0.28, 0.33);
  kit.put("steel", rod([0, 0, 0], [0, 0, 0.9], 0.07, 6).transform(m));
  kit.put("structure", block([-0.3, -0.3, 0.8], [0.3, 0.3, 1.4], 0.05).transform(m), block([h0, -0.38, 1.36], [h1, 0.38, 1.48], 0.03).transform(m));
  kit.put("work", block([f0, -0.22, 0.88], [f1, 0.22, 1.3], 0).transform(m));
}
/** An ochre EVA handrail on the skin from `from` to `to` (each [t along, degrees round]): standing off it on steel posts at its ends and middle. */
function rail(kit: Kit, c: YardCan, from: readonly [number, number], to: readonly [number, number]): void {
  const r = c.radius + 0.5, steps = Math.max(2, Math.round(Math.hypot(to[0] - from[0], (to[1] - from[1]) * DEG * c.radius) / 1.2));
  const points = Array.from({ length: steps + 1 }, (_, k) => [from[0] + (to[0] - from[0]) * k / steps, from[1] + (to[1] - from[1]) * k / steps] as const);
  for (let k = 1; k < points.length; k++) kit.put("stripe", rod(canPoint(c, toward(points[k - 1]![1]), r, points[k - 1]![0]), canPoint(c, toward(points[k]![1]), r, points[k]![0]), 0.09, 8));
  for (const [t, a] of [points[0]!, points[Math.floor(steps / 2)]!, points[steps]!]) kit.put("steel", rod(canPoint(c, toward(a), c.radius - 0.05, t), canPoint(c, toward(a), r, t), 0.06, 6));
}
/** A round EVA hatch on the skin: its graphite frame, dark door and brass wheel, ochre grab rails either side, a lamp over it. */
function evaHatch(kit: Kit, c: YardCan, t: number, angle: number, size = 1): void {
  const { CrossSection } = manifold(), d = toward(angle);
  kit.put("hullShade", onSkin(c, d, t, CrossSection.circle(0.95 * size, 48), -0.05, 0.12));
  kit.put("structure", onSkin(c, d, t, CrossSection.circle(1.3 * size, 48).subtract(CrossSection.circle(0.95 * size, 48)), -0.04, 0.24));
  kit.put("brass", onSkin(c, d, t, CrossSection.circle(0.42 * size, 32).subtract(CrossSection.circle(0.33 * size, 32)), 0.1, 0.26));
  const across = (1.9 * size / c.radius) / DEG;
  for (const s of [-1, 1]) rail(kit, c, [t - 1.2 * size, angle + s * across], [t + 1.2 * size, angle + s * across]);
  evaLight(kit, c, t + 1.9 * size, angle + across * 0.4, -1);
}
/** A radome on a mast off a can toward `angle`, `t` along it: the antenna's cream ball, its whip beside it. */
function radome(kit: Kit, c: YardCan, angle: number, t: number, height: number, size: number): void {
  const { Manifold } = manifold(), d = toward(angle), foot = canPoint(c, d, c.radius - 0.1, t), head = canPoint(c, d, c.radius + height, t), whip = canPoint(c, d, c.radius + height * 1.6, t + 0.9);
  kit.put("structure", rod(foot, head, 0.16, 8), Manifold.sphere(0.4, 10).translate(foot));
  kit.put("hullLight", Manifold.sphere(size, 24).translate(canPoint(c, d, c.radius + height + size * 0.85, t)));
  kit.put("structure", Manifold.cylinder(0.3, size * 0.55, size * 0.55, 16).transform(frameAt(canPoint(c, d, c.radius + height - 0.1, t), d)));
  kit.put("steel", rod(canPoint(c, d, c.radius - 0.1, t + 0.9), whip, 0.05, 5));
  kit.put("beacon", Manifold.sphere(0.12, 8).translate(whip));
}
/** An antenna mast from `foot` up `dir`: a lattice of three rods with brass crossbars, a whip and its beacon. */
function mast(kit: Kit, foot: Vec3, dir: Vec3, height: number, arms = 2): void {
  const { Manifold } = manifold(), m = frameAt(foot, dir);
  for (const a of [0, 120, 240]) {
    const x = 0.32 * Math.cos(a * DEG), y = 0.32 * Math.sin(a * DEG);
    kit.put("structure", rod([x, y, 0], [x * 0.4, y * 0.4, height], 0.06, 5).transform(m));
  }
  for (let k = 1; k <= arms; k++) kit.put("brass", rod([-1.1 + k * 0.15, 0, height * (0.35 + 0.25 * k)], [1.1 - k * 0.15, 0, height * (0.35 + 0.25 * k)], 0.045, 5).transform(m));
  kit.put("steel", rod([0, 0, height], [0, 0, height * 1.45], 0.04, 5).transform(m));
  kit.put("beacon", Manifold.sphere(0.13, 8).translate([0, 0, height * 1.45]).transform(m));
  kit.put("structure", block([-0.5, -0.5, -0.1], [0.5, 0.5, 0.25], 0.04).transform(m));
}
/**
 * A pressure joint's band at `t`: a graphite collar standing proud of the skin, bolted along both edges, with
 * clamp brackets over it at `brackets` (degrees round) and the cable loom jumping it beside one.
 */
function jointBand(kit: Kit, c: YardCan, t: number, width: number, brackets: readonly number[], keep: Manifold): void {
  const { Manifold } = manifold(), r = c.radius;
  kit.put("structure", annulus(c, r - 0.2, r + 0.3, t - width / 2, t + width / 2).subtract(keep));
  const count = Math.round(2 * Math.PI * r / 1.1);
  kit.put("brass", ...[t - width / 2 + 0.18, t + width / 2 - 0.18].flatMap(x => Array.from({ length: count }, (_, k) =>
    Manifold.sphere(0.09, 6).translate(canPoint(c, toward((k + 0.5) / count * 360, c.axis), r + 0.31, x)))).filter(bolt => bolt.intersect(keep).isEmpty()));
  for (const a of brackets) {
    const m = atSkin(c, t, a, 0.25);
    kit.put("hullShade", block([-width / 2 - 0.45, -0.55, 0], [width / 2 + 0.45, 0.55, 0.45], 0.06).transform(m));
    kit.put("steel", ...[-1, 1].map(s => Manifold.cylinder(0.7, 0.13, 0.13, 8).translate([s * (width / 2 + 0.2), 0, 0.2]).transform(m)));
  }
  // The loom jumps the band beside its first bracket, two hoses arching over it.
  const a = brackets[0]! + 14;
  for (const s of [-1.2, 1.2]) {
    const from = canPoint(c, toward(a + s, c.axis), r + 0.15, t - width / 2 - 1.6), arch = canPoint(c, toward(a + s, c.axis), r + 0.85, t), to = canPoint(c, toward(a + s, c.axis), r + 0.15, t + width / 2 + 1.6);
    kit.put("rubber", rod(from, arch, 0.08, 6), rod(arch, to, 0.08, 6));
  }
}

/** Carriage wheels on the hoop, in its crown's axes: steel tyres on brass hubs rolling on the ring's faces either side, `xFace` out, at `radii` and `at` along. */
function ringWheels(rig: Rig, xFace: number, radii: readonly number[], at: readonly number[]): void {
  const { Manifold } = manifold();
  for (const s of [-1, 1]) for (const y of radii) for (const z of at) {
    rig.add("steel", Manifold.cylinder(0.35, 0.5, 0.5, 20).rotate([0, 90, 0]).translate(s > 0 ? xFace - 0.05 : -xFace - 0.3, y, z));
    rig.add("brass", Manifold.cylinder(0.12, 0.22, 0.22, 12).rotate([0, 90, 0]).translate(s > 0 ? xFace + 0.29 : -xFace - 0.42, y, z));
  }
}
/** How far the hoop crane's trolley reaches in from the ring's inner face: deep enough to take its hook's falls in however high the hook is drawn. */
const HOOP_TROLLEY = 4.4;
/**
 * The hoop crane's trolley at the crown (shared/station-motion.ts YARD_MOTION.hoop): a deep carriage under the track
 * on wheels round the ring's rims and rollers bearing on its steel rails, a cream motor, the rope drum its hook's
 * falls run up into, and its amber lamp underneath.
 */
function hoopTrolley(kit: Kit): void {
  const { Manifold } = manifold(), H = YARD_HOOP, inner = H.radius - H.depth / 2, bottom = inner - HOOP_TROLLEY, rig = new Rig(), lamp = YARD_MOTION.hoop.lamp;
  rig.add("plate", block([-3.2, bottom, -2.4], [3.2, inner - 0.9, 2.4], 0.2));
  ringWheels(rig, 3.2, [inner - 0.7], [-1.5, 1.5]);
  for (const x of [-1.42, 1.42]) for (const z of [-1.5, 1.5]) {
    rig.add("steel", Manifold.cylinder(0.36, 0.18, 0.18, 16, true).rotate([0, 90, 0]).translate(x, inner - 0.73, z));
    rig.add("graphite", block([x - 0.26, inner - 0.95, z - 0.1], [x - 0.2, inner - 0.62, z + 0.1], 0), block([x + 0.2, inner - 0.95, z - 0.1], [x + 0.26, inner - 0.62, z + 0.1], 0));
  }
  rig.add("shell", Manifold.cylinder(0.8, 0.7, 0.7, 24).translate(-1.6, inner - 1.7, 2.4));
  rig.add("brass", Manifold.cylinder(0.12, 0.76, 0.76, 24).translate(-1.6, inner - 1.7, 3.2));
  rig.add("steel", Manifold.cylinder(2.8, 0.6, 0.6, 24).rotate([0, 90, 0]).translate(-1.4, bottom - 0.25, 0));
  rig.add("graphite", ...[-1.55, 1.55].map(x => block([x - 0.18, bottom - 0.95, -0.7], [x + 0.18, bottom + 0.05, 0.7], 0.03)));
  hazard(rig, [-3.275, bottom + 0.0625, -2.4625], [3.275, bottom + 0.375, 2.4625], 1, 0.25);
  rigInto(kit, rig, m => onHoop(m, 0));
  kit.put("structure", block([lamp[0] - 0.25, lamp[1] + 0.12, lamp[2] - 0.25], [lamp[0] + 0.25, H.center[1] + bottom + 0.05, lamp[2] + 0.25], 0.04));
}
/** The hoop crane's hook block over her spine where it rests, its falls long enough to run up into the trolley's drum however high it is drawn. */
function hoopHook(kit: Kit): void {
  const H = YARD_HOOP, rig = new Rig(), bottom = H.radius - H.depth / 2 - HOOP_TROLLEY, hook = YARD_HULL[1] + 5.4 - H.center[1];
  const { sheave } = hookBlock(rig, [0, hook, 0], 2.2);
  for (const x of [-0.34, 0.34]) rig.add("fittings", rod([x, hook + sheave, -0.28], [x, bottom + 0.1, -0.28], 0.05));
  rigInto(kit, rig, m => onHoop(m, 0));
}

/**
 * The dry-dock hoop (shared/depot-shape.ts YARD_HOOP) with the Wayfarer in work in its clamps. A cream box-section ring
 * with graphite rims, collars and seams and three odd plates in the family's terracotta; the steel track round its
 * inside face that its ochre clamp carriages and the crane trolley ride on their wheels (the trolley and its hook are
 * moving parts: yardMovers); padded arms on twin rams reaching in to her flanks; floodlights hung inside the ring on
 * her hull, their bulbs in `lamps` (they light her); its cradle where the keel threads its lower arc, the yard's
 * beacon on its crown, and the grab rail across its east face the spacewalker (a moving part) works along.
 */
function buildHoop(assembly: Assembly, kit: Kit, lamps: Kit, shape: DepotShape): void {
  const { Manifold } = manifold(), H = YARD_HOOP, half = H.width / 2, inner = H.radius - H.depth / 2, outer = H.radius + H.depth / 2;
  const [hx, hy, hz] = H.center, one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const wayfarer = hullInWork();

  assembly.add("hoop-ring", hoopRing(inner, outer, -half, half, 0.3), plated("chalk", 0.8), hoopMap(H.center, H.radius), { u: 2 * Math.PI * H.radius });
  // Graphite rims at both faces' edges, the track plate round the inside and its two worn steel rails.
  for (const s of [-1, 1]) {
    const at = (a: number, b: number) => s > 0 ? [a, b] as const : [-b, -a] as const;
    kit.put("structure", hoopRing(outer - 0.5, outer + 0.3, ...at(half - 0.1, half + 0.3)), hoopRing(inner - 0.3, inner + 0.5, ...at(half - 0.1, half + 0.3)));
    kit.put("steel", hoopRing(inner - 0.55, inner - 0.33, ...at(1.2, 1.65)));
  }
  kit.put("structure", hoopRing(inner - 0.36, inner + 0.02, -2.2, 2.2));
  // Plate seams every 15°, heavy collars at the ring's waist, clear of the carriages, the crown and the cradle.
  for (let k = 0; k < 24; k++) {
    const degrees = k * 15;
    if (degrees % 180 === 0 || H.clamps.some(c => Math.abs(c - degrees) < 14)) continue;
    if (degrees % 90 === 0) {
      kit.put("structure", onHoop(block([-half - 0.4, inner - 0.4, -1], [half + 0.4, outer + 0.55, 1], 0.14), degrees));
      const rig = new Rig();
      for (const s of [-1, 1]) rig.add("fittings", ...bolts([-0.6, 0, 0.6].flatMap(z => [outer - 1.3, inner + 1].map((y): Vec3 => [s * (half + 0.4), y, z])), [s, 0, 0], 0.08, 0.06));
      rigInto(kit, rig, m => onHoop(m, degrees));
    } else kit.put("structure", onHoop(block([-half - 0.06, inner - 0.06, -0.14], [half + 0.06, outer + 0.06, 0.14], 0.02), degrees));
  }
  // The family's paint on three odd plates of unequal size: one wrapping the upper south shoulder, one under the south
  // flank, one on the east face on the north side (the spacewalker's work above it).
  for (const [d0, d1, faces] of [[14, 41, "both"], [139, 155, "outer"], [244, 266, "face"]] as const) {
    if (faces !== "outer") kit.put("band", hoopSector(hoopRing(inner + 0.6, outer - 0.6, half - 0.03, half + 0.05), d0, d1));
    if (faces !== "face") kit.put("band", hoopSector(hoopRing(outer - 0.03, outer + 0.05, -half + 0.45, half - 0.45), d0, d1));
  }
  // Floodlights hung inside the ring either side of the track, their faces on the hull; inside each housing the bulb
  // whose light it throws, backed by its reflector.
  for (const degrees of [25, 80, 100, 155, 205, 260, 280, 335]) for (const s of [-1, 1]) {
    const x0 = s > 0 ? 1.8 : -2.5, x1 = s > 0 ? 2.5 : -1.8;
    kit.put("structure", onHoop(block([x0, inner - 1.1, -0.5], [x1, inner - 0.3, 0.5], 0.05), degrees));
    kit.put("work", onHoop(block([x0 + 0.1, inner - 1.16, -0.4], [x1 - 0.1, inner - 1.08, 0.4], 0), degrees));
    lamps.put("work", onHoop(block([x0 + 0.15, inner - 1.06, -0.3], [x1 - 0.15, inner - 1.04, 0.3], 0), degrees));
    lamps.put("structure", onHoop(block([x0 + 0.15, inner - 0.98, -0.3], [x1 - 0.15, inner - 0.94, 0.3], 0), degrees));
  }
  // Warm marker lamps set in both faces between the seams, clear of the carriages, the cradle and the spacewalker:
  // the ring reads lit from the way in.
  for (let k = 0; k < 16; k++) {
    const degrees = 11.25 + k * 22.5;
    if (Math.abs(degrees - 180) < 20 || Math.abs(degrees - YARD_WALKER.degrees) < 8 || H.clamps.some(c => Math.abs(c - degrees) < 10)) continue;
    for (const s of [-1, 1]) kit.put("light", onHoop(block([s > 0 ? half - 0.05 : -half - 0.12, inner + 0.7, -0.45], [s > 0 ? half + 0.12 : -half + 0.05, inner + 1.1, 0.45], 0), degrees));
  }
  // The spacewalker's grab rail round the east face, standing off it on posts, from clear of the waist's collar to her
  // first stop; she works back along it (YARD_MOTION.walker) on her tether.
  {
    const [x, ry, rz] = figurePoint(YARD_FIGURES.walker, [0, 1.32, 0.58]), r = Math.hypot(ry - H.center[1], rz - H.center[2]);
    const from = YARD_WALKER.degrees + 2, to = YARD_WALKER.degrees - YARD_MOTION.walker.step * YARD_MOTION.walker.steps - 2;
    const at = (degrees: number, dx = 0): Vec3 => [x + dx, H.center[1] + r * Math.cos(degrees * DEG), H.center[2] + r * Math.sin(degrees * DEG)];
    for (let d = from; d > to; d -= 2) kit.put("stripe", rod(at(d), at(Math.max(to, d - 2)), 0.035, 8));
    for (let d = from; d >= to - 0.01; d -= (from - to) / 4) kit.put("stripe", rod(at(d), at(d, -0.3), 0.03, 6));
  }
  // Each clamp: a graphite carriage wrapping the ring under an ochre cover, twin ochre rams reaching in to a
  // hazard-edged knuckle and a rubber pad laid on her flank.
  for (const degrees of H.clamps) {
    const pad = hullReach(wayfarer, degrees) + 0.06, rig = new Rig();
    rig.add("plate", block([-3.6, inner - 1.3, -1.8], [3.6, outer + 0.9, 1.8], 0.25));
    kit.put("hullShade", onHoop(block([-3.68, outer + 0.05, -1.88], [3.68, outer + 1.0, 1.88], 0.1), degrees));
    ringWheels(rig, 3.6, [inner + 0.6, outer - 0.6], [-1.0, 1.0]);
    for (const s of [-1, 1]) {
      ram(rig, [s * 1.0, inner - 1.3, 0], [s * 1.0, pad + 1.2, 0], 0.42, { extended: 0.5, pin: [1, 0, 0] });
      warningPlate(rig, [s * 3.6, inner + 0.4, 0], [s, 0, 0], 0.55);
    }
    hazard(rig, [-1.6, pad + 0.4, -0.9], [1.6, pad + 1.3, 0.9], 0, 0.26);
    rig.add("rubber", block([-1.5, pad, -1.1], [1.5, pad + 0.42, 1.1], 0.08));
    rigInto(kit, rig, m => onHoop(m, degrees));
  }
  // The crown trolley and its hook are moving parts (yardMovers).
  const mastBox = one("beacon-mast"), cap = one("beacon-cap");
  kit.put("structure", authoredBox(mastBox));
  plainBox(assembly, cap, "hullLight");
  kit.put("beacon", lampAt(cap, [0, cap.half[1] + 0.12, 0], [1.3, 0.26, 1.3]));

  // The cradle where the keel threads the ring's lower arc: a saddle down from the keel's chords onto the ring's inner
  // face on a rubber pad, graphite webs either side shaped to it, and struts from the keel's top chords out to its flanks
  // with ochre shoes.
  const keelTop = YARD_KEEL.y + YARD_KEEL.half, keelBottom = YARD_KEEL.y - YARD_KEEL.half;
  const bore = Manifold.cylinder(12, inner - 0.05, inner - 0.05, 128, true).rotate([0, 90, 0]).translate(H.center);
  kit.put("structure", block([hx - 3.4, hy - inner - 1, hz - 4.2], [hx + 3.4, keelBottom + 0.3, hz + 4.2], 0.08).intersect(bore));
  kit.put("rubber", hoopSector(hoopRing(inner - 0.35, inner - 0.02, -half - 0.1, half + 0.1), 165, 195));
  const rig = new Rig();
  for (const s of [-1, 1]) rig.add("fittings", ...bolts([-3, -1, 1, 3].map((z): Vec3 => [hx + s * 3.4, keelBottom - 0.9, hz + z]), [s, 0, 0], 0.09, 0.06));
  for (const q of [-1, 1]) for (const s of [-1, 1]) {
    const t = (180 - q * 62) * DEG, end: Vec3 = [hx + s * 1.6, hy + (inner - 0.6) * Math.cos(t), hz + (inner - 0.6) * Math.sin(t)];
    kit.put("iron", bar([hx + s * 1.6, keelTop - 0.4, hz + q * 2.4], end, 0.8));
    kit.put("stripe", block([end[0] - 0.65, end[1] - 0.65, end[2] - 0.65], [end[0] + 0.65, end[1] + 0.65, end[2] + 0.65], 0.1).intersect(bore));
  }
  rigInto(kit, rig);
}

/**
 * A welder in a suit at `frame` (shared/station-motion.ts YARD_FIGURES), a person's size: a cream suit with the
 * family's terracotta band, the pack on the back, the helmet's dark visor, one glove on a grab rail across the work
 * (laid with the work: `figureRail`), tethered to it, the other holding the torch to the seam (its arc and sparks are
 * the station's motion), and a toolbag tethered at the hip. Built feet to head along `frame.y`, facing the work.
 */
function suitedFigure(kit: Kit, frame: FigureFrame): void {
  const { Manifold } = manifold(), m = figureMatrix(frame);
  const put = (finish: DepotFinish, ...solids: Manifold[]) => kit.put(finish, ...solids.map(solid => solid.transform(m)));
  put("hullLight", ...[-1, 1].map(k => rod([k * 0.12, 0.9, 0], [k * 0.17, 0.18, -0.14], 0.095, 10)),
    block([-0.25, 0.85, -0.15], [0.25, 1.45, 0.17], 0.09), Manifold.sphere(0.2, 20).translate([0, 1.66, 0.01]));
  put("rubber", ...[-1, 1].map(k => block([k * 0.17 - 0.1, 0, -0.3], [k * 0.17 + 0.1, 0.22, 0.02], 0.04)));
  put("band", block([-0.265, 1.18, -0.165], [0.265, 1.28, 0.185], 0.03));
  put("hullShade", block([-0.22, 0.9, -0.45], [0.22, 1.5, -0.14], 0.06));
  put("glass", Manifold.sphere(0.215, 20).translate([0, 1.66, 0.01]).intersect(block([-0.3, 1.56, 0.06], [0.3, 1.79, 0.3], 0)));
  // The left arm on the rail, the right reaching the torch to the seam below it.
  put("hullLight", rod([-0.3, 1.38, 0], [-0.32, 1.2, 0.3], 0.075, 10), rod([-0.32, 1.2, 0.3], [-0.24, 1.32, 0.5], 0.07, 10),
    rod([0.3, 1.38, 0], [0.34, 1.12, 0.28], 0.075, 10), rod([0.34, 1.12, 0.28], [0.22, 0.98, 0.46], 0.07, 10));
  put("rubber", Manifold.sphere(0.08, 10).translate([-0.24, 1.32, 0.53]), Manifold.sphere(0.08, 10).translate([0.21, 0.96, 0.5]));
  put("steel", rod([0.2, 0.95, 0.52], [TORCH[0] + 0.02, TORCH[1] + 0.02, TORCH[2] - 0.02], 0.03, 6));
  put("rubber", rod([0.2, 0.95, 0.5], [0.3, 0.6, 0.1], 0.015, 4));
  put("stripe", rod([-0.22, 0.95, 0.08], [-0.55, 1.32, 0.6], 0.02, 5));
  put("band", block([-0.64, 0.5, -0.06], [-0.36, 0.76, 0.16], 0.04));
  put("rubber", rod([-0.25, 0.9, 0.04], [-0.5, 0.76, 0.05], 0.015, 5));
}
/** A figure's own axes (x across, y feet to head, z toward its work) into its structure's. */
const figureMatrix = ({ at, x, y, z }: FigureFrame) => [...x, 0, ...y, 0, ...z, 0, ...at, 1] as Mat4;
/** The grab rail a figure at `frame` holds, across the work at its shoulders, on posts `reach` down to the surface. */
function figureRail(kit: Kit, frame: FigureFrame, reach: number): void {
  const m = figureMatrix(frame);
  kit.put("stripe", ...[rod([-0.62, 1.32, 0.58], [0.62, 1.32, 0.58], 0.035, 8), ...[-0.55, 0.55].map(x => rod([x, 1.32, 0.58], [x, 1.32, reach], 0.03, 6))].map(solid => solid.transform(m)));
}

/**
 * A hull in build (shared/depot-shape.ts YardFrame): steel ribs every 1.3 m round her axis, stringers along them, a
 * graphite keel and spine, her stern bulkhead with three empty engine bores, her stern `plated` in cream with one
 * terracotta plate and a bay of plates still missing, and her cradle's padded saddles down to `foot`.
 */
function hullFrame(kit: Kit, f: YardFrame, foot: number): void {
  const { Manifold } = manifold(), length = f.to - f.from, ribs = Math.round(length / 1.3), [, cy, cz] = f.center;
  const axis: YardCan = { axis: 0, center: f.center, radius: f.radius, from: f.from, to: f.to, domes: [0, 0] };
  const xAt = (s: number) => (f.nose > 0 ? f.from + s * length : f.to - s * length);
  const point = (s: number, turn: number, out = 0): Vec3 => {
    const r = frameRadius(f, s) + out;
    return [xAt(s), cy + r * Math.sin(turn), cz + r * Math.cos(turn)];
  };
  const rib = 0.18 * f.radius / 2.6;
  for (let k = 0; k < ribs; k++) {
    const s = k / ribs, r = frameRadius(f, s), t = xAt(s);
    kit.put("steel", canPlace(axis, lathed([[r - rib, t - 0.07], [r, t - 0.07], [r, t + 0.07], [r - rib, t + 0.07]], 24)));
  }
  const stations = Array.from({ length: ribs + 1 }, (_, k) => Math.min(k / ribs, 0.995));
  for (let j = 0; j < 8; j++) {
    const turn = (j * 45 + 22.5) * DEG;
    for (let k = 1; k < stations.length; k++) kit.put("steel", rod(point(stations[k - 1]!, turn, -0.08), point(stations[k]!, turn, -0.08), 0.065, 5));
  }
  for (let k = 1; k < stations.length; k++) {
    kit.put("structure", rod(point(stations[k - 1]!, -Math.PI / 2, -0.12), point(stations[k]!, -Math.PI / 2, -0.12), 0.18, 6),
      rod(point(stations[k - 1]!, Math.PI / 2, -0.1), point(stations[k]!, Math.PI / 2, -0.1), 0.12, 6));
  }
  // The plated stern: a shell following her lines, a bay of plates still off its forward edge, one terracotta plate.
  const samples = Array.from({ length: 13 }, (_, k) => f.plated * k / 12).map(s => [xAt(s), frameRadius(f, s)] as const).sort((a, b) => a[0] - b[0]);
  const skin = (a: number, b: number) => canPlace(axis, lathed([...samples.map(([t, r]): [number, number] => [r + b, t]), ...[...samples].reverse().map(([t, r]): [number, number] => [r + a, t])].reverse(), 32));
  const forward = xAt(f.plated), gap = f.nose * 2.6;
  const missing = block([Math.min(forward, forward - gap), cy - 10, cz - 10], [Math.max(forward, forward - gap), cy + 0.4 * f.radius, cz + 10], 0)
    .intersect(block([-200, -50, cz - 0.3 * f.radius], [200, 50, cz + 50], 0));
  kit.put("hullLight", skin(0.01, 0.08).subtract(missing));
  const s0 = f.plated * 0.25, s1 = f.plated * 0.6, plate = block([Math.min(xAt(s0), xAt(s1)), cy + 0.25 * f.radius, -200], [Math.max(xAt(s0), xAt(s1)), cy + 50, cz + 0.2 * f.radius], 0);
  kit.put("band", skin(0.06, 0.11).intersect(plate));
  // Her stern bulkhead and the three bores her engines will fill.
  const stern = xAt(0), back = -f.nose, r0 = frameRadius(f, 0);
  kit.put("structure", canPlace(axis, lathed([[0, stern - 0.08], [r0 - 0.05, stern - 0.08], [r0 - 0.05, stern + 0.08], [0, stern + 0.08]], 32)));
  for (const [dy, dz] of [[0.45, 0], [-0.35, -0.6], [-0.35, 0.6]] as const) {
    const at: Vec3 = [stern + back * 0.5, cy + dy * r0, cz + dz * r0];
    kit.put("structure", Manifold.cylinder(1.0, 0.42 * r0 / 1.9, 0.42 * r0 / 1.9, 20, true).subtract(Manifold.cylinder(1.2, 0.33 * r0 / 1.9, 0.33 * r0 / 1.9, 20, true)).rotate([0, 90, 0]).translate(at));
  }
  // Her cradle: two padded saddles on graphite stands.
  for (const s of [0.24, 0.68]) {
    const x = xAt(s), r = frameRadius(f, s), bore = Manifold.cylinder(1.2, r + 0.09, r + 0.09, 32, true).rotate([0, 90, 0]).translate([x, cy, cz]);
    kit.put("hullShade", block([x - 0.45, foot, cz - 0.85 * r], [x + 0.45, cy - 0.35 * r, cz + 0.85 * r], 0.05).subtract(bore));
    kit.put("rubber", Manifold.cylinder(0.8, r + 0.08, r + 0.08, 32, true).subtract(Manifold.cylinder(0.9, r - 0.02, r - 0.02, 32, true)).rotate([0, 90, 0]).translate([x, cy, cz])
      .intersect(block([x - 0.45, foot, cz - 0.85 * r], [x + 0.45, cy - 0.45 * r, cz + 0.85 * r], 0)));
  }
}

/** Hull plates stacked flat in a rack from `min` to `max`, each bowed like a Berth's skin, strapped down. */
function plateRack(kit: Kit, min: Vec3, max: Vec3, finishes: readonly DepotFinish[]): void {
  const zc = (min[2] + max[2]) / 2, w = max[2] - min[2] - 0.4, step = (max[1] - min[1] - 0.7) / finishes.length;
  for (const [x, z] of [[min[0], min[2]], [min[0], max[2]], [max[0], min[2]], [max[0], max[2]], [(min[0] + max[0]) / 2, min[2]], [(min[0] + max[0]) / 2, max[2]]] as const)
    kit.put("structure", block([x - 0.18, min[1], z - 0.18], [x + 0.18, max[1], z + 0.18], 0.03));
  for (const z of [min[2], max[2]]) kit.put("structure", block([min[0] - 0.24, max[1] - 0.24, z - 0.24], [max[0] + 0.24, max[1] + 0.05, z + 0.24], 0.04));
  kit.put("structure", block([min[0] - 0.1, min[1], min[2]], [max[0] + 0.1, min[1] + 0.3, max[2]], 0.03));
  finishes.forEach((finish, k) => {
    const y = min[1] + 0.5 + k * step, R = 9, c: YardCan = { axis: 0, center: [0, y - R, zc], radius: R, from: min[0] + 0.25, to: max[0] - 0.25, domes: [0, 0] };
    kit.put(finish, curvedPanel(c, { from: c.from + (k % 2) * 0.2, to: c.to - ((k + 1) % 2) * 0.25, angle: Math.PI / 2 - w / R / 2, arc: w / R }, 0, Math.min(0.12, step * 0.45)));
  });
  for (const x of [min[0] + 1, max[0] - 1]) kit.put("rubber", block([x - 0.12, min[1] + 0.2, min[2] + 0.05], [x + 0.12, max[1] - 0.3, max[2] - 0.05], 0));
}

/**
 * The slip (shared/depot-shape.ts YARD_SLIP) on trestles over the keel, out of the Berth's open door to the parts
 * store: a plated deck between graphite girders carrying the crane's rails, the hull's trolley rails, railed walks with
 * fairy lights along the south one; the half-built hull under the crane, a fitter laid along her plated stern on a
 * grab rail with the torch at the seam where the crane sets her next plate (its arc and sparks the station's motion);
 * floods on masts.
 */
function buildSlip(assembly: Assembly, kit: Kit, lamps: Kit): void {
  const S = YARD_SLIP, K = YARD_KEEL, F = YARD_RUNABOUT, top = S.top, rig = new Rig();
  const keelTop = K.y + K.half, under = top - 1.6;
  const { Manifold } = manifold();
  assembly.add("slip-deck", block([S.from + 0.05, top - 0.35, S.rails[0] + 0.75], [S.to - 0.05, top, S.rails[1] - 0.75], 0.05), DEPOT_PAINT.deck, boxMap([0, 0, 0]));
  for (const z of S.rails) {
    kit.put("structure", block([S.from, under, z - 0.95], [S.to, top - 0.1, z + 0.95], 0.06));
    kit.put("steel", block([S.from + 0.2, top - 0.14, z - 0.16], [S.to - 0.2, top + 0.14, z + 0.16], 0.02));
  }
  // Trestles every 6 m: a cross beam under the deck, a post and splayed legs down to the keel's chords.
  for (let x = S.from + 1.4; x < S.to - 0.5; x += 6) {
    kit.put("structure", block([x - 0.3, under - 0.45, S.rails[0] - 0.8], [x + 0.3, under + 0.05, S.rails[1] + 0.8], 0.03));
    kit.put("iron", bar([x, keelTop - 0.2, K.z], [x, under - 0.3, K.z], 0.45), bar([x, keelTop - 0.2, K.z - 2.3], [x, under - 0.3, S.rails[0] + 0.3], 0.4), bar([x, keelTop - 0.2, K.z + 2.3], [x, under - 0.3, S.rails[1] - 0.3], 0.4));
    for (const z of [K.z - 2.3, K.z + 2.3]) kit.put("structure", block([x - 0.5, keelTop - 0.35, z - 0.5], [x + 0.5, keelTop + 0.4, z + 0.5], 0.06));
  }
  for (const z of [-2.6, 2.6]) trolleyRail(rig, [S.from + 0.4, S.to - 0.4], top, z);
  // The walks stop at the parts store, its racks standing on the slip's edges.
  for (const z of [S.rails[0] - 0.95, S.rails[1] + 0.95]) handrail(rig, [[S.from + 0.4, top - 0.1, z], [43, top - 0.1, z]], 1.1, 1.5);
  fairyLights(kit, Array.from({ length: 34 }, (_, k): Vec3 => [S.from + 0.6 + k * 0.6, top + 0.95 - 0.22 * Math.sin(Math.PI * ((k * 0.6) % 1.8) / 1.8), S.rails[1] + 0.95]), 0.12);
  // Floods on masts on both walks over the hull.
  for (const [x, z, aim] of [[29.5, S.rails[0] - 0.95, [1, -0.5, 0.5]], [42.2, S.rails[1] + 0.95, [-1, -0.4, -0.5]], [29.9, S.rails[1] + 0.95, [1, -0.45, -0.4]]] as const) {
    const head: Vec3 = [x, top + 6, z];
    rig.add("plate", block([x - 0.14, top - 0.2, z - 0.14], [x + 0.14, head[1] - 0.3, z + 0.14], 0.03));
    rig.add("plate", block([x - 0.36, head[1] - 0.4, z - 0.24], [x + 0.36, head[1] - 0.26, z + 0.24], 0.02));
    flood(kit, lamps, head, aim, 1.3);
  }
  // The hull on her trolley, nose to the hoop.
  hullFrame(kit, F, top + 1.1);
  kit.put("structure", block([F.from + 1.4, top + 0.45, -3.1], [F.to - 5, top + 1.1, 3.1], 0.08));
  for (let x = F.from + 2.4; x < F.to - 5; x += 4) for (const z of [-2.6, 2.6]) kit.put("steel", Manifold.cylinder(0.4, 0.34, 0.34, 16, true).translate([x, top + 0.46, z]));
  hazard(rig, [F.from + 1.3, top + 0.47, -3.12], [F.from + 1.6, top + 1.08, 3.12], 0, 0.2);
  suitedFigure(kit, YARD_FIGURES.fitter);
  figureRail(kit, YARD_FIGURES.fitter, 1.1);
  rigInto(kit, rig);
}

/**
 * The gantry crane over the slip (shared/depot-shape.ts YARD_CRANE), the tallest thing on the line but the hoop: four
 * ochre legs on hazard-edged bogies riding the slip's edge girders, knee-braced steeply to two box girders along the
 * slip and the cross girders over each pair, the steel rails under the girders its trolley runs on (the trolley, its
 * floods and its hook slinging a cream hull plate are moving parts: yardMovers); the operator's cab under the north
 * girder over the Berth's door, an amber beacon on top.
 */
function buildCrane(kit: Kit): void {
  const { Manifold } = manifold(), S = YARD_SLIP, C = YARD_CRANE, top = S.top, beam = C.beam, [x0, x1] = C.legs, rig = new Rig();
  const girder = 2.6, leg = 0.85;
  for (const x of C.legs) for (const z of S.rails) {
    const inward = x === x0 ? 1 : -1;
    kit.put("structure", block([x - 2.2, top + 0.1, z - 0.85], [x + 2.2, top + 1.5, z + 0.85], 0.1));
    for (const dx of [-1.4, 1.4]) kit.put("steel", Manifold.cylinder(1.9, 0.52, 0.52, 20, true).translate([x + dx, top + 0.55, z]));
    for (const e of [-1, 1]) hazard(rig, [x + e * 2.2 - 0.12, top + 0.15, z - 0.87], [x + e * 2.2 + 0.12, top + 1.45, z + 0.87], 0, 0.2);
    kit.put("podOchre", block([x - leg, top + 1.4, z - leg], [x + leg, beam + 0.4, z + leg], 0.12));
    // Knee braces steeply into the girder, clear of the trolley's run, and across into the other leg's cross girder;
    // stiffeners up its faces.
    kit.put("podOchre", bar([x, beam - 6, z], [x + inward * 2.6, beam + 0.3, z], 0.62), bar([x, beam - 4.5, z], [x, beam + 0.3, z - Math.sign(z) * 4.6], 0.55));
    for (let y = top + 3.5; y < beam - 1; y += 3.2) kit.put("structure", block([x - leg - 0.05, y, z - leg - 0.05], [x + leg + 0.05, y + 0.2, z + leg + 0.05], 0.02));
    if (x === x0 && z < 0) ladder(rig, [x - leg - 0.05, top + 1.5, z], [x - leg - 0.05, beam - 0.2, z], [0, 0, 1]);
  }
  for (const z of S.rails) {
    kit.put("podOchre", block([x0 - girder, beam, z - 1.0], [x1 + girder, beam + 2.8, z + 1.0], 0.16));
    for (let x = x0 - 1.4; x <= x1 + 1.4; x += 2.4) kit.put("structure", block([x - 0.08, beam + 0.25, z + (z < 0 ? -1.08 : 0.96)], [x + 0.08, beam + 2.55, z + (z < 0 ? -0.96 : 1.08)], 0));
    kit.put("steel", block([x0 - girder + 0.3, beam - 0.12, z + (z < 0 ? 0.3 : -0.7)], [x1 + girder - 0.3, beam + 0.02, z + (z < 0 ? 0.7 : -0.3)], 0.02));
  }
  for (const x of C.legs) kit.put("podOchre", block([x - 1.0, beam + 0.2, S.rails[0] + 0.9], [x + 1.0, beam + 2.6, S.rails[1] - 0.9], 0.14));
  // The cab hung under the north girder over the Berth's door, looking down on her, lit; its hanger up the girder.
  const cab: Vec3 = [x0 + 7, beam - 1.7, S.rails[0] + 0.4];
  kit.put("hullLight", block([cab[0] - 1.3, cab[1] - 1.5, cab[2] - 1.3], [cab[0] + 1.3, cab[1] + 1.5, cab[2] + 1.3], 0.16));
  kit.put("window", block([cab[0] - 1.0, cab[1] - 0.7, cab[2] + 1.22], [cab[0] + 1.0, cab[1] + 0.9, cab[2] + 1.34], 0),
    block([cab[0] + 1.22, cab[1] - 0.7, cab[2] - 0.95], [cab[0] + 1.34, cab[1] + 0.9, cab[2] + 0.95], 0),
    block([cab[0] - 1.34, cab[1] - 0.7, cab[2] - 0.95], [cab[0] - 1.22, cab[1] + 0.9, cab[2] + 0.95], 0));
  kit.put("structure", block([cab[0] - 1.0, cab[1] + 1.4, cab[2] - 1.0], [cab[0] + 1.0, beam + 0.2, cab[2] + 1.0], 0.03));
  kit.put("amber", Manifold.sphere(0.42, 14).translate([(x0 + x1) / 2, beam + 3.3, S.rails[0]]), Manifold.sphere(0.42, 14).translate([(x0 + x1) / 2, beam + 3.3, S.rails[1]]));
  for (const z of S.rails) kit.put("structure", drum((x0 + x1) / 2, z, 0.28, beam + 2.75, beam + 2.95, 12));
  rigInto(kit, rig);
}

/**
 * The parts store between the slip and the hoop, by the slip's sides with the line clear down its middle for the
 * hulls: hull plates stacked flat in a rack and stood on edge in another, a stand of new engine bells under a tarp's
 * straps, a leaning stack of fin plates, crates, and the hoop operator's cab looking onto the hoop.
 */
function buildStore(assembly: Assembly, kit: Kit, lamps: Kit, shape: DepotShape): void {
  const { Manifold } = manifold(), one = (name: string) => shape.boxes.find(b => b.name === name)!, S = YARD_SLIP, top = S.top;
  const lo = (b: { center: Readonly<Vec3>; half: Readonly<Vec3> }): Vec3 => b.center.map((v, k) => v - b.half[k]!) as Vec3;
  const hi = (b: { center: Readonly<Vec3>; half: Readonly<Vec3> }): Vec3 => b.center.map((v, k) => v + b.half[k]!) as Vec3;
  const deck = (x0: number, x1: number, z0: number, z1: number) => assembly.add(`store-deck-${x0}-${z0}`, block([x0, top - 0.4, z0], [x1, top, z1], 0.04), DEPOT_PAINT.deck, boxMap([0, 0, 0]));
  deck(S.to + 0.05, 62, -10.6, 10.6);
  for (const x of [53, 59.5]) for (const z of [-2.4, 2.4]) kit.put("iron", bar([x, YARD_KEEL.y + YARD_KEEL.half - 0.2, z], [x, top - 0.3, z * 2.6], 0.5));
  const plates = one("store-plates");
  plateRack(kit, lo(plates), hi(plates), ["hullLight", "podCream", "steel", "insulation", "band", "podCream", "hullLight", "steel", "podCream", "hullLight"]);
  // Plates stood on edge in their frame.
  const edge = one("store-edge"), [e0, e1] = [lo(edge), hi(edge)];
  kit.put("structure", block([e0[0], top - 0.1, e0[2]], [e1[0], top + 0.35, e1[2]], 0.04), ...[e0[0] + 0.15, e1[0] - 0.15].map(x => block([x - 0.15, top, e0[2]], [x + 0.15, e1[1], e0[2] + 0.3], 0.02)),
    block([e0[0], e1[1] - 0.25, e0[2]], [e1[0], e1[1], e0[2] + 0.3], 0.02));
  (["hullLight", "steel", "podCream", "hullLight", "patchA", "podCream", "hullLight"] as const).forEach((finish, k) => {
    const z = e0[2] + 0.55 + k * 0.52;
    kit.put(finish, block([e0[0] + 0.35, top + 0.35, z - 0.05], [e1[0] - 0.35, e1[1] - 0.6 + 0.25 * (k % 3), z + 0.05], 0.01));
  });
  // The engine bells in a 2×2 stand, mouths west, strapped.
  const engines = one("store-engines"), [g0, g1] = [lo(engines), hi(engines)], bell = lathed([[0, 0], [0.5, 0], [0.65, 0.5], [0.9, 1.7], [1.3, 3.1], [1.5, 4.0], [1.36, 4.0], [1.2, 3.2], [0.78, 1.7], [0.54, 0.6], [0.38, 0.2], [0, 0.2]], 32);
  kit.put("structure", block([g0[0], top - 0.1, g0[2]], [g1[0], top + 0.5, g1[2]], 0.05));
  for (const x of [g0[0] + 0.4, g1[0] - 0.4]) for (const z of [g0[2] + 0.3, g1[2] - 0.3]) kit.put("structure", block([x - 0.2, top, z - 0.2], [x + 0.2, g1[1], z + 0.2], 0.03));
  kit.put("structure", block([g0[0] + 0.2, g1[1] - 0.35, g0[2] + 0.1], [g1[0] - 0.2, g1[1], g1[2] - 0.1], 0.03));
  for (const [y, z] of [[top + 2.2, g0[2] + 1.6], [top + 2.2, g1[2] - 1.6], [top + 5.4, g0[2] + 1.6], [top + 5.4, g1[2] - 1.6]] as const) {
    kit.put(y > top + 3 && z > (g0[2] + g1[2]) / 2 ? "copper" : "iron", bell.rotate([0, 0, 90]).translate([g1[0] - 1.6, y, z]));
    kit.put("steel", Manifold.cylinder(0.9, 0.85, 0.85, 24).rotate([0, 90, 0]).translate([g1[0] - 1.6, y, z]));
  }
  for (const x of [g0[0] + 1.4, g1[0] - 2.4]) kit.put("band", block([x - 0.1, top + 0.5, g0[2] - 0.05], [x + 0.1, g1[1] - 0.3, g0[2] + 0.1], 0));
  // The fin plates leaning in their stand, each a little off the last.
  const fins = one("store-fins"), [f0, f1] = [lo(fins), hi(fins)];
  kit.put("structure", block([f0[0], top - 0.1, f0[2]], [f1[0], top + 0.4, f1[2]], 0.04), block([f0[0], top, f1[2] - 0.4], [f1[0], f1[1], f1[2]], 0.04));
  for (let k = 0; k < 9; k++) {
    const z = f1[2] - 0.6 - k * 0.6, finish: DepotFinish = k === 4 ? "band" : k % 3 === 2 ? "steel" : "hullLight";
    kit.put(finish, block([f0[0] + 0.4 + (k % 2) * 0.3, 0, -0.06], [f1[0] - 0.4 - (k % 3) * 0.25, 0.1 + (f1[1] - top - 1.2) * (1 - k * 0.05), 0.06], 0.02)
      .rotate([-14, 0, 0]).translate([0, top + 0.4, z]));
  }
  // Crates by the plates.
  kit.put("patchA", block([50.8, top, -4], [52.8, top + 1.6, -2.2], 0.08), block([53.1, top, -3.8], [54.5, top + 1.1, -2.5], 0.06));
  kit.put("podCream", block([51, top + 1.6, -3.8], [52.4, top + 2.5, -2.5], 0.06));
  // The hoop operator's cab at the store's east end: warm windows onto the hoop and back up the slip, its hatch onto the deck.
  const cab = one("hoop-cab");
  const cabCut = [
    glazedWindow(kit, cab, { face: "x+", u: [-1.6, 1.6], y: [0.2, 1.6], step: 1.6 }, "window"),
    glazedWindow(kit, cab, { face: "z+", u: [-1.3, 0.1], y: [0.2, 1.6], step: 1.4 }, "window"),
  ];
  assembly.add(cab.name, authoredBox(cab).subtract(inFrame(cab, Manifold.union(cabCut))), plated("chalk", 0.8), boxMap(cab.center));
  serviceHatch(kit, { ...cab, yaw: Math.PI }, "hullShade");
  mast(kit, [cab.center[0] - 0.8, cab.center[1] + cab.half[1], cab.center[2] - 0.8], [0, 1, 0], 4.5, 2);
  flood(kit, lamps, [cab.center[0] + 1.4, cab.center[1] + cab.half[1] + 0.6, cab.center[2] + 1.5], [1, 0.25, 0.5], 1.3);
}

/** The slip crane's hook block where it rests (YARD_MOTION.crane.fit), its plate laid on her, and where its falls leave its sheave. */
const SLIP_HOOK = (() => {
  const F = YARD_RUNABOUT, hook = F.center[1] + frameRadius(F, frameShare(F, YARD_MOTION.crane.fit)) + 3.3;
  return { hook, falls: hook + 1.05 * 1.7 };
})();
/**
 * The slip crane's trolley at the fit (shared/station-motion.ts YARD_MOTION.crane): its deck across both girders on
 * wheels in their rails, the hoist's drum and motor, the upper falls down to where the hook's own run takes over, its
 * amber lamp's mount, and the housings of the four floods it carries over the work (their bulbs in `lamps`).
 */
function slipTrolley(kit: Kit, lamps: Kit): void {
  const { Manifold } = manifold(), S = YARD_SLIP, beam = YARD_CRANE.beam, { fit: tx, lift, lamp } = YARD_MOTION.crane, rig = new Rig();
  kit.put("structure", block([tx - 2.6, beam - 1.3, S.rails[0] - 0.3], [tx + 2.6, beam + 0.1, S.rails[1] + 0.3], 0.08));
  for (const z of S.rails) for (const dx of [-1.6, 1.6]) kit.put("steel", Manifold.cylinder(0.5, 0.4, 0.4, 16, true).translate([tx + dx, beam + 0.1, z + (z < 0 ? 0.55 : -0.55)]));
  kit.put("steel", Manifold.cylinder(2.6, 0.55, 0.55, 20, true).rotate([0, 90, 0]).translate([tx, beam - 0.9, 1.4]));
  kit.put("hullLight", Manifold.cylinder(1.1, 0.6, 0.6, 20, true).translate([tx, beam - 0.9, -1.6]));
  hazard(rig, [tx - 2.62, beam - 1.22, S.rails[0] - 0.32], [tx + 2.62, beam - 0.95, S.rails[1] + 0.32], 1, 0.26);
  for (const dx of [-0.45, 0.45]) rig.add("fittings", rod([tx + dx, SLIP_HOOK.falls + lift, -0.35], [tx + dx, beam - 1.25, -0.35], 0.06));
  kit.put("structure", block([lamp[0] - 0.25, beam + 0.05, lamp[2] - 0.25], [lamp[0] + 0.25, lamp[1] - 0.15, lamp[2] + 0.25], 0.04));
  for (const dx of [-2, 2]) for (const z of [-5.4, 5.4]) flood(kit, lamps, [tx + dx, beam - 1.55, z], [0, -1, -Math.sign(z) * 0.35], 1.5);
  rigInto(kit, rig);
}
/**
 * The slip crane's hook block where it rests at the fit, its own run of the falls (long enough to reach the trolley's
 * however high it is drawn), and the plate it slings laid in place on her: her next course of cream skin forward of
 * the plated stern's seam across her back, ochre lugs at its corners on four slings.
 */
function slipHook(kit: Kit): void {
  const { Manifold, CrossSection } = manifold(), F = YARD_RUNABOUT, { seam, course, fit: tx, lift } = YARD_MOTION.crane, rig = new Rig(), [, cy, cz] = F.center;
  const { bottom } = hookBlock(rig, [tx, SLIP_HOOK.hook, 0], 1.7);
  for (const dx of [-0.45, 0.45]) rig.add("fittings", rod([tx + dx, SLIP_HOOK.falls, -0.35], [tx + dx, SLIP_HOOK.falls + lift + 0.5, -0.35], 0.05));
  const x0 = seam + 0.04, x1 = seam + course, axis: YardCan = { axis: 0, center: F.center, radius: F.radius, from: x0, to: x1, domes: [0, 0] };
  const radius = (x: number) => frameRadius(F, frameShare(F, x)), samples = Array.from({ length: 7 }, (_, k) => x0 + (x1 - x0) * k / 6).map(x => [x, radius(x)] as const);
  const skin = canPlace(axis, lathed([...samples.map(([x, r]): [number, number] => [r + 0.1, x]), ...[...samples].reverse().map(([x, r]): [number, number] => [r + 0.03, x])].reverse(), 32));
  // Across her back, 40° either side of the top, in a wedge round her axis (u up, v south, along x).
  const spread = 40 * DEG, wedge = extrude(new CrossSection([[0, 0], [20 * Math.cos(spread), -20 * Math.sin(spread)], [20 * Math.cos(spread), 20 * Math.sin(spread)]]), x1 - x0 + 0.4)
    .transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0 - 0.2, cy, cz, 1] as Mat4);
  kit.put("hullLight", skin.intersect(wedge));
  const lug = SLIP_HOOK.hook + bottom + 0.1;
  for (const x of [x0 + 0.45, x1 - 0.45]) for (const s of [-1, 1]) {
    const a = s * 34 * DEG, r = radius(x) + 0.14, corner: Vec3 = [x, cy + r * Math.cos(a), cz + r * Math.sin(a)];
    rig.add("fittings", rod([tx, lug, 0], corner, 0.04, 5));
    kit.put("podOchre", Manifold.sphere(0.16, 8).translate(corner));
  }
  rigInto(kit, rig);
}
/** The hangar hoist's hook block over her spine where it rests, and its own run of the falls up toward the housing's. */
function hangarHook(kit: Kit): void {
  const rig = new Rig(), { x, z, hook, falls } = YARD_HANGAR_HOIST;
  hookBlock(rig, [x, hook, z], 0.9);
  for (const dx of [-0.28, 0.28]) rig.add("fittings", rod([x + dx, falls, z - 0.22], [x + dx, falls + YARD_MOTION.hangar.lift + 0.25, z - 0.22], 0.033));
  rigInto(kit, rig);
}

/**
 * The Yard's moving parts where they rest (shared/station-motion.ts YARD_MOTION), each its own motion root: the slip
 * crane's trolley, the floods it carries (lit: their bulbs cast as the Yard's other floods do) and its hook with the
 * plate; the hoop crane's trolley and hook; the hangar hoist's hook; the spacewalker, and the two welders' arcs (lit,
 * lighting the work round them while struck).
 */
export function yardMovers(): { id: string; parts: Part[]; lit?: true }[] {
  const movers: { id: string; parts: Part[]; lit?: true }[] = [];
  const build = (id: string, fill: (kit: Kit) => void, kind?: FixtureKind) => {
    const kit = new Kit(), assembly = new Assembly();
    fill(kit);
    kit.flush(assembly, id.replace(":", "-"));
    assembly.check();
    if (!kind) return void movers.push({ id, parts: assembly.parts });
    for (const part of assembly.parts) if (part.paint.family === "emissive") lampOf(part, kind);
    movers.push({ id, parts: assembly.parts, lit: true });
  };
  // The trolley's flood housings go with it; their bulbs, alone in their own lit root, ride with it.
  const bulbs = new Kit();
  build("yard:crane-trolley", kit => slipTrolley(kit, bulbs));
  build("yard:crane-floods", kit => { for (const [finish, solids] of bulbs.bins) kit.put(finish, ...solids); }, "YARD_FLOOD");
  build("yard:crane-hook", slipHook);
  build("yard:hoop-trolley", hoopTrolley);
  build("yard:hoop-hook", hoopHook);
  build("yard:hangar-hook", hangarHook);
  build("yard:walker", kit => suitedFigure(kit, YARD_FIGURES.walker));
  // Each arc round a steel bead inside it: the pack fits lights against an asset's other surfaces, and an emitter alone
  // leaves it none to fit against.
  for (const [id, frame] of [["yard:walker-arc", YARD_FIGURES.walker], ["yard:seam-arc", YARD_FIGURES.fitter]] as const) build(id, kit => {
    const { Manifold } = manifold(), tip = figurePoint(frame, TORCH);
    kit.put("arc", Manifold.sphere(0.06, 10).translate(tip));
    kit.put("steel", Manifold.sphere(0.025, 8).translate(tip));
  }, "WELD_ARC");
  return movers;
}

/**
 * The open hangar alongside the workshop (shared/depot-shape.ts YARD_HANGAR, E's): a graphite frame on its boom from
 * the keel, cream cladding on its roof, its back and the side toward the workshop, open north and east to the way in;
 * a hull frame on its saddles in the middle, floods hung over her (their bulbs in `lamps`), a hoist (its hook a moving
 * part: yardMovers), warm strip lamps along the walls and roof beams and the tool board on the back wall.
 */
function buildHangar(assembly: Assembly, kit: Kit, lamps: Kit, shape: DepotShape): void {
  const { Manifold } = manifold(), { min, max } = YARD_HANGAR, beam = 0.6, mx = (min[0] + max[0]) / 2, mz = (min[2] + max[2]) / 2;
  const edge = (a: Vec3, b: Vec3) => kit.put("structure", bar(a, b, beam));
  for (const x of [min[0], max[0]]) for (const z of [min[2], max[2]]) edge([x, min[1], z], [x, max[1], z]);
  edge([mx, min[1], min[2]], [mx, max[1], min[2]]);
  edge([max[0], min[1], mz], [max[0], max[1], mz]);
  for (const y of [min[1], max[1]]) {
    for (const z of [min[2], max[2]]) edge([min[0], y, z], [max[0], y, z]);
    for (const x of [min[0], max[0]]) edge([x, y, min[2]], [x, y, max[2]]);
  }
  edge([mx, max[1], min[2]], [mx, max[1], max[2]]);
  edge([min[0], max[1], mz], [max[0], max[1], mz]);
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]])
    kit.put("structure", block([x - 0.65, y - 0.65, z - 0.65], [x + 0.65, y + 0.65, z + 0.65], 0.1));
  // Cladding: the roof in strips and one odd plate, the back (west) wall and the side toward the workshop (south); open
  // north and east to the way in, its inside a warm lit bay against the cream.
  const roof = max[1] + 0.35, w = (max[0] - min[0] - 0.6) / 4, d = (max[2] - min[2] - 0.6) / 4;
  (["hullLight", "podCream", "insulation", "hullLight"] as const).forEach((finish, k) => {
    const x0 = min[0] + 0.3 + k * w;
    kit.put(finish, block([x0, roof - 0.08, min[2] + 0.3], [x0 + w - 0.06, roof + 0.08, max[2] - 0.3], 0.03));
  });
  kit.put("band", block([min[0] + 2 * w + 1.2, roof, min[2] + 9.5], [min[0] + 2 * w + 4.6, roof + 0.14, min[2] + 14], 0.03));
  (["podCream", "hullLight", "patchA", "hullLight"] as const).forEach((finish, k) => {
    const z0 = min[2] + 0.3 + k * d;
    kit.put(finish, block([min[0] - 0.42, min[1] + 0.3, z0], [min[0] - 0.26, max[1] - 0.3, z0 + d - 0.06], 0.03));
  });
  (["hullLight", "insulation", "podCream", "hullLight"] as const).forEach((finish, k) => {
    const x0 = min[0] + 0.3 + k * w;
    kit.put(finish, block([x0, min[1] + 0.3, max[2] + 0.26], [x0 + w - 0.06, max[1] - 0.3, max[2] + 0.42], 0.03));
  });
  // Warm strip lamps along the walls at head height and under the roof beams, and lamp panels under the roof, washing
  // the cream: the bay reads lit from the way in.
  for (const y of [min[1] + 5.6, max[1] - 1.8]) {
    kit.put("light", block([min[0] + 1, y - 0.18, max[2] + 0.1], [max[0] - 1, y + 0.18, max[2] + 0.24], 0));
    kit.put("light", block([min[0] - 0.24, y - 0.18, min[2] + 1], [min[0] - 0.1, y + 0.18, max[2] - 1], 0));
  }
  for (const fx of [0.2, 0.5, 0.8]) for (const fz of [0.3, 0.7])
    kit.put("light", block([min[0] + fx * (max[0] - min[0]) - 1.6, max[1] - 0.66, min[2] + fz * (max[2] - min[2]) - 0.7], [min[0] + fx * (max[0] - min[0]) + 1.6, max[1] - 0.56, min[2] + fz * (max[2] - min[2]) + 0.7], 0));
  kit.put("light", block([mx - 0.1, max[1] - 0.5, min[2] + 1], [mx + 0.1, max[1] - 0.36, max[2] - 1], 0),
    block([min[0] + 1, max[1] - 0.5, mz - 0.1], [max[0] - 1, max[1] - 0.36, mz + 0.1], 0));
  // The hoist on the roof's middle beam over her, its hook block down to her spine.
  {
    const rig = new Rig(), { x: hx, z: hz, top, falls } = YARD_HANGAR_HOIST;
    kit.put("structure", block([hx - 1.0, top - 1.2, hz - 0.9], [hx + 1.0, top - 0.2, hz + 0.9], 0.05));
    kit.put("steel", Manifold.cylinder(1.5, 0.36, 0.36, 16, true).rotate([0, 90, 0]).translate([hx, top - 0.7, hz + 0.45]));
    hazard(rig, [hx - 1.02, top - 1.23, hz - 0.92], [hx + 1.02, top - 0.98, hz + 0.92], 1, 0.22);
    // The upper falls, down to where the hook's own run of rope takes over however high it is drawn.
    for (const dx of [-0.28, 0.28]) rig.add("fittings", rod([hx + dx, falls + YARD_MOTION.hangar.lift, hz - 0.22], [hx + dx, top - 1.15, hz - 0.22], 0.04));
    rigInto(kit, rig);
  }
  assembly.add("hangar-floor", block([min[0] + 0.3, min[1] - 0.14, min[2] + 0.3], [max[0] - 0.3, min[1] + 0.14, max[2] - 0.3], 0.03), DEPOT_PAINT.deck, boxMap([0, 0, 0]));
  // The boom from the keel under the floor, posts up to it, and the power run along it.
  const boom = shape.boxes.find(b => b.name === "hangar-boom")!, bx = boom.center[0];
  boxTruss(kit, boom, "structure", "iron", 0.4, 3.2);
  for (const z of [min[2] + 3, mz, max[2] - 2]) kit.put("iron", bar([bx, YARD_KEEL.y + 1.4, z], [bx, min[1] - 0.1, z], 0.4));
  moduleConduit(kit, [[bx + 1.1, YARD_KEEL.y + 1.9, -3.4], [bx + 1.1, YARD_KEEL.y + 1.9, max[2] - 0.7], [bx + 1.1, min[1] - 0.45, max[2] - 0.7]], 0.09);
  // Her hull frame on its saddles, and the floods over it.
  hullFrame(kit, YARD_HANGAR_HULL, min[1] + 0.15);
  for (const x of [min[0] + 5, max[0] - 5]) for (const z of [min[2] + 5, max[2] - 5]) {
    kit.put("structure", block([x - 0.12, max[1] - 1.1, z - 0.12], [x + 0.12, max[1] - 0.2, z + 0.12], 0));
    flood(kit, lamps, [x, max[1] - 1.3, z], [(mx - x) * 0.05, -1, (mz - z) * 0.05], 1.4);
  }
  for (const z of [min[2] + 2.5, max[2] - 2.5]) kit.put("light", block([min[0] + 1, max[1] - 0.5, z - 0.1], [max[0] - 1, max[1] - 0.36, z + 0.1], 0));
  for (const z of [min[2] + 2.5, max[2] - 2.5]) kit.put("structure", block([min[0] + 0.9, max[1] - 0.36, z - 0.16], [max[0] - 0.9, max[1] - 0.25, z + 0.16], 0));
  // The tool board on the back wall, its tools hung in their outlines.
  const wall = min[0] - 0.24;
  const { CrossSection } = manifold();
  kit.put("structure", block([wall, min[1] + 1.2, mz - 3.4], [wall + 0.14, min[1] + 5, mz + 3.4], 0.02));
  for (let k = 0; k < 6; k++) {
    const z = mz - 2.6 + k * 1.05, y = min[1] + 3.1 + (k % 2) * 0.5;
    kit.put(k % 2 ? "steel" : "brass", extrude(k % 2 ? wrenchMark(0.65) : CrossSection.square([0.22, 1.3], true), 0.1).rotate([0, 90, 0]).translate([wall + 0.18, y, z]));
  }
  kit.put("light", block([wall + 0.1, min[1] + 5.15, mz - 2.4], [wall + 0.32, min[1] + 5.32, mz + 2.4], 0));
  // A gas bottle rack and crates against the south side.
  for (let k = 0; k < 5; k++) kit.put(k === 2 ? "band" : "canister", drum(min[0] + 2 + k * 0.8, max[2] - 1.2, 0.34, min[1] + 0.14, min[1] + 1.9, 16));
  kit.put("patchA", block([mx + 2, min[1] + 0.14, max[2] - 2.2], [mx + 4.4, min[1] + 1.6, max[2] - 0.6], 0.06), block([mx + 4.7, min[1] + 0.14, max[2] - 1.8], [mx + 6.1, min[1] + 1.1, max[2] - 0.6], 0.06));
}

/**
 * The strapped tank cluster round the tunnel from the stores module to the workshop (shared/depot-shape.ts
 * YARD_TANKS): eight tanks on a square grid round it in their graphite frames, brass-strapped, piped to a manifold ring
 * round the tunnel; two in the family's terracotta, the emblem in cream on the south one; on posts down to the keel.
 */
function buildTankCluster(assembly: Assembly, kit: Kit): void {
  const { Manifold } = manifold(), T = YARD_TANKS, K = YARD_KEEL, line = K.line, tanks: YardCan[] = [];
  for (const j of [-1, 0, 1]) for (const k of [-1, 0, 1]) if (j || k)
    tanks.push({ axis: 0, center: [0, line + j * T.pitch, k * T.pitch], radius: T.radius, from: T.x - T.length / 2, to: T.x + T.length / 2, domes: [T.dome, T.dome] });
  const painted = (c: YardCan) => (c.center[1] > line && c.center[2] > 0) || (c.center[1] < line && c.center[2] < 0 && c.center[1] !== line);
  assembly.add("tank-cluster", Manifold.union(tanks.filter(c => !painted(c)).map(c => canAt(c))), DEPOT_PAINT.tank, cansMap(tanks), CAN_PERIODS);
  assembly.add("tank-cluster-family", Manifold.union(tanks.filter(painted).map(c => canAt(c))), DEPOT_PAINT.band, cansMap(tanks.filter(painted)), CAN_PERIODS);
  const h = T.pitch + T.radius + 0.35, x0 = T.x - T.length / 2 + 0.4, x1 = T.x + T.length / 2 - 0.4, edge = (a: Vec3, b: Vec3, t = 0.5) => kit.put("structure", bar(a, b, t));
  for (const x of [x0, T.x, x1]) {
    for (const [a, b] of [[[-h, -h], [-h, h]], [[h, -h], [h, h]], [[-h, -h], [h, -h]], [[-h, h], [h, h]]] as const) edge([x, line + a[0], a[1]], [x, line + b[0], b[1]]);
    for (const g of [-T.pitch / 2, T.pitch / 2]) { edge([x, line + g, -h], [x, line + g, h], 0.36); edge([x, line - h, g], [x, line + h, g], 0.36); }
  }
  for (const y of [-h, h]) for (const z of [-h, h]) {
    edge([x0, line + y, z], [x1, line + y, z]);
    for (const x of [x0, T.x, x1]) kit.put("hullShade", block([x - 0.6, line + y - 0.6, z - 0.6], [x + 0.6, line + y + 0.6, z + 0.6], 0.1));
  }
  for (const c of tanks) {
    const [, y, z] = c.center;
    for (const t of [c.from + 0.5, c.to - 0.5]) kit.put("brass", annulus(c, c.radius - 0.03, c.radius + 0.14, t - 0.18, t + 0.18));
    // Its outlet off the east dome, round to the manifold ring on the tunnel.
    const tip: Vec3 = [c.to + c.domes[1] - 0.15, y, z], ring: Vec3 = [c.to + c.domes[1] + 0.9, line + (y - line) * 0.62, z * 0.62];
    kit.put("steel", rod(tip, [tip[0] + 0.5, y, z], 0.14, 8), rod([tip[0] + 0.5, y, z], ring, 0.12, 8));
  }
  kit.put("steel", annulus(YARD_CANS.tunnelB, 2.95, 3.35, T.x + T.length / 2 + T.dome + 0.6, T.x + T.length / 2 + T.dome + 1.2, 32));
  // Posts from the keel's top chords up to the frame's foot.
  for (const x of [x0, x1]) for (const z of [-2.3, 2.3]) kit.put("iron", bar([x, K.y + K.half - 0.3, z], [x, line - h, z * 2.2], 0.55));
  const south = tanks.find(c => c.center[1] > line && c.center[2] > 0)!;
  emblem(kit, 1.55, (shape, a, b) => onSkin(south, [0, 0, 1], T.x, shape, a, b), "podCream");
}

/**
 * The ring of tanks round the tunnel from the workshop to the Berth (shared/depot-shape.ts YARD_TANK_RING): six
 * tanks on two spoked ring frames clamped to the tunnel, brass-strapped, none on the keel's side; one terracotta, south.
 */
function buildTankRing(assembly: Assembly, kit: Kit): void {
  const { Manifold } = manifold(), R = YARD_TANK_RING, line = YARD_KEEL.line, A = YARD_CANS.tunnelA;
  const tanks: YardCan[] = Array.from({ length: R.count }, (_, k) => {
    const a = (R.first + k * 360 / R.count) * DEG;
    return { axis: 0, center: [0, line + R.ring * Math.cos(a), R.ring * Math.sin(a)], radius: R.radius, from: R.x - R.length / 2, to: R.x + R.length / 2, domes: [R.dome, R.dome] };
  });
  const painted = (c: YardCan) => Math.abs(c.center[1] - line) < 0.5 && c.center[2] > 0;
  assembly.add("tank-ring", Manifold.union(tanks.filter(c => !painted(c)).map(c => canAt(c))), DEPOT_PAINT.tank, cansMap(tanks), CAN_PERIODS);
  assembly.add("tank-ring-family", Manifold.union(tanks.filter(painted).map(c => canAt(c))), DEPOT_PAINT.band, cansMap(tanks.filter(painted)), CAN_PERIODS);
  for (const x of [R.x - R.length / 2 + 0.5, R.x + R.length / 2 - 0.5]) {
    kit.put("structure", annulus(A, R.ring + R.radius - 0.2, R.ring + R.radius + 0.25, x - 0.3, x + 0.3, 48), annulus(A, A.radius - 0.05, A.radius + 0.45, x - 0.45, x + 0.45, 32));
    for (let k = 0; k < R.count; k++) {
      const a = (R.first + (k + 0.5) * 360 / R.count) * DEG, d: Vec3 = [0, Math.cos(a), Math.sin(a)];
      kit.put("structure", bar(canPoint(A, d, A.radius + 0.3, x), canPoint(A, d, R.ring + R.radius, x), 0.42));
    }
  }
  for (const c of tanks) for (const t of [R.x - R.length / 4, R.x + R.length / 4]) kit.put("brass", annulus(c, c.radius - 0.03, c.radius + 0.1, t - 0.15, t + 0.15));
}

/**
 * The greenhouse on the family hab's west end (shared/depot-shape.ts YARD_GREENHOUSE, A's): a glazed dome on cream
 * geodesic struts, a frequency-2 icosphere turned so one vertex points west, on a graphite base ring; inside, tiered
 * terracotta planters thick with greens under grow lights and a warm lamp.
 */
function buildGreenhouse(assembly: Assembly, kit: Kit): void {
  const { Manifold } = manifold(), G = YARD_GREENHOUSE, R = G.radius, [gx, gy, gz] = G.center, s = R / 4.4;
  const phi = (1 + Math.sqrt(5)) / 2, turn = Math.atan(1 / phi);
  const base: Vec3[] = ([[-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0], [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi], [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]] as Vec3[])
    .map(([x, y, z]) => { const l = Math.hypot(x, y, z), rx = x * Math.cos(turn) + z * Math.sin(turn), rz = -x * Math.sin(turn) + z * Math.cos(turn); return [rx / l, y / l, rz / l] as Vec3; });
  const faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const mid = (a: Vec3, b: Vec3): Vec3 => { const m: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], l = Math.hypot(...m); return [m[0] / l, m[1] / l, m[2] / l]; };
  const edges = new Map<string, [Vec3, Vec3]>(), key = (p: Vec3) => p.map(v => v.toFixed(4)).join();
  for (const [i, j, k] of faces as [number, number, number][]) {
    const a = base[i]!, b = base[j]!, c = base[k]!, ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    for (const [p, q] of [[a, ab], [ab, b], [b, bc], [bc, c], [c, ca], [ca, a], [ab, bc], [bc, ca], [ca, ab]] as const) {
      if (p[0] > 0.02 || q[0] > 0.02) continue;
      edges.set([key(p), key(q)].sort().join("|"), [p, q]);
    }
  }
  const at = (p: Vec3, r: number): Vec3 => [gx + p[0] * r, gy + p[1] * r, gz + p[2] * r];
  for (const [p, q] of edges.values()) kit.put("podCream", rod(at(p, R), at(q, R), 0.1 * s, 6));
  for (const [p] of edges.values()) kit.put("brass", Manifold.sphere(0.14 * s, 8).translate(at(p, R)));
  // The glass: a dome of 16 sides inside the struts, standing just off the module's end; out along its outer arc to
  // the pole and back down its inner one.
  const arc = (r: number, from: number, to: number) => Array.from({ length: 9 }, (_, k): [number, number] => {
    const a = (from + (to - from) * k / 8) * Math.PI / 2;
    return [r * Math.cos(a), 0.06 + r * Math.sin(a)];
  });
  const [r0, r1] = [R - 0.11, R - 0.04];
  assembly.add("greenhouse-glass", lathed([...arc(r1, 0, 1), ...arc(r0, 1, 0)].map(([r, h]): [number, number] => [Math.max(0, r), h]), 16).rotate([0, 0, 90]).translate(G.center), GLASS);
  kit.put("structure", Manifold.cylinder(0.6, R + 0.35, R + 0.35, 48, true).subtract(Manifold.cylinder(0.7, R - 0.3, R - 0.3, 48, true)).rotate([0, 90, 0]).translate([gx - 0.05, gy, gz]));
  // Planters in tiers, greens spilling from them, grow lights across, a warm lamp at the heart.
  kit.put("podRust", Manifold.cylinder(0.6, 3.1 * s, 3.3 * s, 32, true).rotate([0, 90, 0]).translate([gx - 0.5, gy, gz]), Manifold.cylinder(0.6, 2.0 * s, 2.2 * s, 32, true).rotate([0, 90, 0]).translate([gx - 1.9 * s - 0.4, gy, gz]));
  for (let k = 0; k < 26; k++) {
    const a = k * 2.39996, ring = (k < 14 ? 2.6 : 1.5) * s, x = gx - (k < 14 ? 1.1 : 2.6) * s - 0.4 * (k % 2), size = (0.42 + 0.14 * ((k * 5) % 4)) * s;
    kit.put(k % 3 ? "leaf" : "leafDark", Manifold.sphere(size, 12).translate([x, gy + ring * Math.sin(a), gz + ring * Math.cos(a)]));
  }
  kit.put("leaf", Manifold.sphere(0.9 * s, 14).translate([gx - 3.0 * s, gy, gz]));
  for (const a of [30, 150, 270]) {
    const t = a * DEG;
    kit.put("growLight", block([gx - 2.6 * s, -0.06, -0.06], [gx - 0.3, 0.06, 0.06], 0).translate([0, gy + 3.4 * s * Math.sin(t), gz + 3.4 * s * Math.cos(t)]));
  }
  kit.put("light", Manifold.sphere(0.36 * s, 14).translate([gx - 3.9 * s, gy + 0.2, gz]));
}

/** A cluster of four reaction jets on a pod, `out` from the hull at `at`, firing both ways `along` and across it. */
function thrusterQuad(kit: Kit, at: Vec3, out: Vec3, along: Vec3): void {
  const { Manifold } = manifold(), z: Vec3 = [along[1] * out[2] - along[2] * out[1], along[2] * out[0] - along[0] * out[2], along[0] * out[1] - along[1] * out[0]];
  const m = [...along, 0, ...out, 0, ...z, 0, ...at, 1] as Mat4;
  kit.put("hullShade", block([-0.55, -0.4, -0.55], [0.55, 0.6, 0.55], 0.12).transform(m));
  for (const turn of [0, 90, 180, 270]) kit.put("iron", Manifold.cylinder(0.42, 0.09, 0.22, 12).translate([0, 0.16, 0.52]).rotate([0, turn, 0]).transform(m));
}

/**
 * The Berth's open east end (shared/depot-shape.ts YARD_CLAMSHELL): the bay cut into the hull, its back bulkhead with
 * the lit door, a gallery and its rail, warm strip lamps along the walls washing the cream, the bay floor the slip runs
 * out of; the end dome's two leaves swung open either side on their brass knuckles and ochre rams, ribbed outside,
 * rubber-sealed and hazard-edged where they met, an odd terracotta panel on the south one. Returns the bay's cutter.
 */
function berthClamshell(assembly: Assembly, kit: Kit, lamps: Kit): Manifold {
  const { Manifold } = manifold(), B = YARD_CANS.berth, C = YARD_CLAMSHELL, line = YARD_KEEL.line, floor = YARD_SLIP.top, back = C.x - 9, mouth = C.radius - 1.1;
  const bay = canPlace(B, lathed([[0, back], [mouth, back], [mouth, C.x + 1], [0, C.x + 1]], 64));
  // Inside: the deck, the back bulkhead's lit door and round hatch, the gallery over it, strip lamps along the walls.
  const chord = Math.sqrt(mouth ** 2 - (floor - line) ** 2) - 0.1;
  assembly.add("berth-bay-deck", block([back + 0.05, floor - 0.4, -chord], [YARD_SLIP.from - 0.1, floor, chord], 0.04), DEPOT_PAINT.deck, boxMap([0, 0, 0]));
  kit.put("window", block([back - 0.02, floor + 0.2, -3.2], [back + 0.06, floor + 5.2, 3.2], 0));
  kit.put("structure", block([back - 0.05, floor + 0.05, -3.6], [back + 0.35, floor + 5.6, -3.2], 0.02), block([back - 0.05, floor + 0.05, 3.2], [back + 0.35, floor + 5.6, 3.6], 0.02),
    block([back - 0.05, floor + 5.2, -3.6], [back + 0.35, floor + 5.6, 3.6], 0.02));
  const rig = new Rig(), gallery = floor + 8.2;
  kit.put("structure", block([back - 0.1, gallery - 0.3, -5.6], [back + 2.4, gallery, 5.6], 0.04));
  handrail(rig, [[back + 2.3, gallery - 0.05, -5.4], [back + 2.3, gallery - 0.05, 5.4]], 1.1, 1.4);
  ladder(rig, [back + 0.4, floor, 4.6], [back + 0.4, gallery + 1.0, 4.6], [0, 0, 1]);
  for (const a of [-55, -125, 55, 125, 90]) {
    const d: Vec3 = [0, Math.sin(a * DEG), Math.cos(a * DEG)], p0 = canPoint(B, d, mouth - 0.12, back + 0.6), p1 = canPoint(B, d, mouth - 0.12, C.x - 0.4);
    kit.put("light", rod(p0, p1, 0.22, 8));
  }
  // Lamp bars across the bay's crown, and floods from its top corners on the deck and the hull run out of it.
  for (const x of [back + 2, back + 5, back + 8]) kit.put("light", block([x - 0.25, mouth - 0.95, -3.9], [x + 0.25, mouth - 0.65, 3.9], 0));
  flood(kit, lamps, [back + 1.4, gallery + 1.6, 0], [1, -0.6, 0], 1.4);
  for (const z of [-6.6, 6.6]) flood(kit, lamps, [C.x - 1.2, line + 8.6, z], [0.7, -1, -z * 0.05], 1.3);
  // The coaming round the mouth.
  kit.put("structure", annulus(B, mouth - 0.15, C.radius + 0.35, C.x - 0.15, C.x + 0.35, 64));
  for (const z of [-chord - 0.05, chord - 0.25]) hazard(rig, [C.x - 0.2, floor - 0.38, z], [C.x + 0.45, floor + 0.1, z + 0.3], 2, 0.3);
  // The leaves, each its half of the end dome, opened round its hinge: the cream shell, ribs standing off its outside
  // (inset from its edges), an odd terracotta panel on the south one, the seal astride the edge where they met and
  // hazard edging beside it, each in its own skin's depth.
  const ellipse = (grow: number) => Manifold.sphere(1, 64).scale([C.depth + grow, C.radius + grow, C.radius + grow]).translate([C.x, line, 0]);
  const front = (x: number) => block([x, -50, -50], [C.x + 10, 50, 50], 0);
  const skin = (a: number, b: number, x = C.x) => ellipse(b).subtract(ellipse(a)).intersect(front(x));
  const cap = skin(-0.35, 0);
  for (const side of [-1, 1] as const) {
    const o: Vec3 = [C.x, line, side * C.radius], ex = clamshellPoint(side, [C.x + 1, line, side * C.radius]), ez = clamshellPoint(side, [C.x, line, side * C.radius + 1]);
    const m = [ex[0] - o[0], 0, ex[2] - o[2], 0, 0, 1, 0, 0, ez[0] - o[0], 0, ez[2] - o[2], 0, o[0], o[1], o[2], 1] as Mat4;
    const open = (solid: Manifold) => solid.translate([-o[0], -o[1], -o[2]]).transform(m);
    const half = (inset: number) => block([C.x - 1, -50, side < 0 ? -50 : inset], [C.x + 10, 50, side < 0 ? -inset : 50], 0);
    const slab = (z0: number, z1: number) => block([C.x - 1, -50, side < 0 ? -z1 : z0], [C.x + 10, 50, side < 0 ? -z0 : z1], 0);
    kit.put("hullLight", open(cap.intersect(half(0.12))));
    if (side > 0) kit.put("band", open(skin(-0.03, 0.06, C.x + 0.5).intersect(block([C.x, line + 3, 2.5], [C.x + 10, line + 8, 7], 0))));
    kit.put("structure", open(Manifold.union([-7, -3.5, 0, 3.5, 7].map(y => skin(-0.05, 0.12, C.x + 0.05).intersect(half(0.3)).intersect(block([C.x, line + y - 0.14, -50], [C.x + 10, line + y + 0.14, 50], 0))))));
    kit.put("rubber", open(skin(-0.39, 0.04, C.x + 0.04).intersect(slab(0.06, 0.2))));
    const edge = new Rig(), strip = skin(-0.02, 0.06, C.x + 0.06).intersect(slab(0.5, 1.4));
    hazard(edge, [C.x, line - C.radius, side < 0 ? -1.4 : 0.5], [C.x + C.depth + 0.2, line + C.radius, side < 0 ? -0.5 : 1.4], 1, 0.45);
    rigInto(kit, edge, solid => open(solid.intersect(strip)));
    // Its brass hinge knuckles up the bulkhead's edge, and the rams from the bulkhead out to its inside.
    for (const y of [-8.4, -4.2, 0, 4.2, 8.4]) kit.put("brass", Manifold.cylinder(1.4, 0.34, 0.34, 16, true).rotate([90, 0, 0]).translate([C.x + 0.2, line + y, side * (C.radius + 0.1)]));
    for (const y of [-5.5, 5.5]) {
      const foot: Vec3 = [C.x + 0.3, line + y, side * (C.radius - 2.6)], head = clamshellPoint(side, [C.x + 2.1, line + y, side * (C.radius - 4.6)]);
      ram(rig, foot, [...head], 0.3, { pin: [0, 1, 0] });
    }
  }
  rigInto(kit, rig);
  return bay;
}

/**
 * Ellis Yard (shared/depot-shape.ts), the family's shipwrights built in orbit: a chain of
 * unequal pressure modules on the line over the truss keel in unequal cream shielding and quilted blanket, the
 * family's terracotta only on chosen panels, tanks strapped round the tunnels between them, hardware gathered at the
 * joints, hatches and work sites with calm skin between, services along the keel; the hoop, parts store, slip and
 * crane east, the open hangar off the workshop, radiators and solar wing west, the family's hab with its greenhouse
 * under the keel; floods on the hoop, slip, crane, hangar and the Berth's bay, fairy lights on the rails.
 */
export function buildYard(assembly: Assembly, shape: DepotShape, lit: Assembly): void {
  const { Manifold, CrossSection } = manifold(), kit = new Kit(), lamps = new Kit();
  const one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const { berth: B, tunnelA, workshop: W, tunnelB, stores: S, tunnelC, croft, family: F, stair } = YARD_CANS, K = YARD_KEEL;
  const keelTop = K.y + K.half, keelBottom = K.y - K.half;

  // Windows: rounded, few and warm, never three in a row; the family's big porthole and its smaller ones; Mara's
  // workshop window with her tool board behind it. Each has its room behind it, lined in its `glow`.
  const windows: { c: YardCan; o: Opening; glow: DepotFinish }[] = [];
  const hole = (c: YardCan, o: Opening, mullions: readonly number[], glow: DepotFinish) => { windows.push({ c, o, glow }); hullWindow(kit, c, o, mullions); };
  /** A window on a can along x on its south (`side` 1) or north flank, `t` along it, `elevation` up, `w` × `h`, its room `deep` under the skin. */
  const flank = (c: YardCan, side: 1 | -1, t: number, elevation: number, w: number, h: number, { glow = "window" as DepotFinish, round = false, mullions = [] as readonly number[], deep = 0.6 } = {}) => {
    const e = elevation * DEG, y = c.center[1] + c.radius * Math.sin(e), plane = side * (c.radius * Math.cos(e) - 1.0) + c.center[2];
    hole(c, { face: side > 0 ? "z+" : "z-", plane, along: [t - w / 2, t + w / 2], up: [y - h / 2, y + h / 2], drop: 0.2, reach: 3, deep, ...(round ? { round: true as const } : {}) }, mullions, glow);
    return { t, y, side, deep, size: w };
  };
  for (const [t, e, glow] of [[-1, 18, "window"], [15, 8, "window"], [16.6, 30, "windowDim"]] as const) flank(B, 1, t, e, 2.6, 2.0, { glow });
  for (const [t, e, glow] of [[0, 26, "window"], [15, 14, "window"], [16.6, 36, "windowDim"]] as const) flank(B, -1, t, e, 2.6, 2.0, { glow });
  flank(W, 1, -29.5, 6, 6.6, 2.8, { mullions: [-31.7, -29.5, -27.3], deep: 1.0 });
  flank(W, 1, -26.2, 34, 1.4, 1.4, { round: true });
  flank(W, -1, -32.2, 24, 1.7, 1.4, { glow: "windowDim" });
  flank(S, 1, -52.5, 20, 1.3, 1.3, { glow: "windowDim", round: true });
  flank(croft, 1, 7.8, 12, 1.4, 1.4, { round: true });
  flank(croft, 1, 11.2, 28, 1.1, 1.1, { round: true });
  flank(croft, -1, 8.6, 16, 1.3, 1.3, { round: true });
  const ports = [flank(F, 1, -24, 0, 4.6, 4.6, { round: true, deep: 1.8 }), flank(F, 1, -17.6, 16, 2.0, 2.0, { round: true, deep: 0.9 }),
    flank(F, 1, -30, 8, 2.2, 2.2, { round: true, deep: 0.9 }), flank(F, -1, -26, 10, 2.0, 2.0, { round: true, deep: 0.9 }), flank(F, -1, -17, 4, 1.7, 1.7, { round: true, deep: 0.9 })];
  // Behind each of the family's ports, in front of its lit wall, a plant or three and a lamp; under the big one a shelf.
  for (const { t, y, side, deep, size } of ports) {
    const big = size > 3, z = side * (F.radius - deep + 0.36);
    for (const [dt, dy, r, finish] of [[0.12, -0.22, 0.12, "leaf"], [-0.14, -0.28, 0.09, "leafDark"], ...(big ? [[0.3, -0.3, 0.1, "leaf"], [-0.32, -0.22, 0.1, "leaf"], [0.02, -0.34, 0.08, "leafDark"]] as const : [])] as const)
      kit.put(finish, Manifold.sphere(size * r, 12).translate([t + size * dt, y + size * dy, z]));
    kit.put("light", Manifold.sphere(size * 0.05, 10).translate([t - size * 0.16, y + size * 0.24, z]));
    if (big) kit.put("podRust", block([t - size * 0.36, y - size * 0.38, z - 0.3], [t + size * 0.36, y - size * 0.31, z + 0.3], 0.03));
  }
  // Mara's tool board behind her window, tools hung in their outlines against the lamp-lit wall, a plant on the sill.
  {
    const e = 6 * DEG, y = W.radius * Math.sin(e), z = W.radius * Math.cos(e) - 0.8;
    kit.put("structure", block([-32.6, y - 1.1, z - 0.06], [-26.4, y + 1.0, z], 0.02));
    for (let k = 0; k < 9; k++) {
      const x = -32.2 + k * 0.62, h = k % 3 === 1 ? 1.0 : 0.65;
      kit.put(k % 4 === 2 ? "brass" : "steel", k % 3 === 0 ? extrude(wrenchMark(0.34), 0.05).translate([x, y, z + 0.03]) : block([x - 0.05, y - h / 2, z], [x + 0.05, y + h / 2, z + 0.06], 0));
    }
    kit.put("leaf", Manifold.sphere(0.32, 12).translate([-27.2, y - 1.1, z + 0.25]), Manifold.sphere(0.24, 10).translate([-26.8, y - 1.05, z + 0.3]));
  }
  // Where two rooms meet they are one: each lining stops at the other's room. The hull is hollowed clear of the
  // linings, which run up into it, so no face of the two shares a plane; the rooms cut from the linings start nearer
  // still, so no face of a lining is cut in its own plane.
  const lined = ROOM_FRONT - 0.04, rooms = Manifold.union(windows.map(({ c, o }) => roomBehind(c, o, 0, lined - 0.04)));
  for (const { c, o, glow } of windows) kit.put(glow, roomBehind(c, o, 0.06, lined).subtract(rooms));
  const cut = Manifold.union(windows.flatMap(({ c, o }) => [openingCut(o), roomBehind(c, o, 0.1)]));
  const skirt = Manifold.union(windows.map(({ o }) => openingCut(o, 0.03))), clear = Manifold.union(windows.map(({ o }) => openingCut(o, 0.35)));

  // The hulls: the line and the family's hab in cream plate, the croft in its own older green; the Berth's bay open.
  const bay = berthClamshell(assembly, kit, lamps);
  const cream = [B, tunnelA, W, tunnelB, S, tunnelC, F, stair], map = cansMap([...cream, croft]);
  assembly.add("yard-hull", Manifold.union(cream.map(c => canAt(c))).subtract(cut).subtract(bay), plated("chalk", 0.82), map, CAN_PERIODS);
  assembly.add("yard-croft", canAt(croft).subtract(cut).subtract(canAt(tunnelC, -0.05)), plated("olive", 0.46), map, CAN_PERIODS);

  // Shielding: unequal fields in restrained tones, the family's terracotta on a few chosen panels (at the bay's
  // shoulder, by the hatches, under the windows' warmth), quilted blanket fields where services run.
  const hatches = [[B, 0.4, -16, 1.3], [B, -2.8, 168, 1.2], [W, -27.2, 172, 1.2], [croft, 9.4, 58, 1.0], [F, -15.6, 150, 1.0]] as const;
  const hatchClear = Manifold.union(hatches.map(([c, t, a, size]) => onSkin(c, toward(a), t, CrossSection.circle(1.6 * size + 0.3, 48), -0.5, 0.8)));
  const emblems = [[14, 9.4], [160, 8.8]] as const, mark = 3.4;
  const emblemClear = Manifold.union(emblems.map(([a, t]) => onSkin(B, toward(a), t, CrossSection.circle(mark + 0.95, 48), -0.5, 0.6)));
  const mouthClear = canPlace(B, lathed([[0, B.to - 0.7], [B.radius + 1, B.to - 0.7], [B.radius + 1, B.to + 5], [0, B.to + 5]], 48));
  const panelClear = Manifold.union([clear, bay, mouthClear, emblemClear, hatchClear]);
  const neighbours = (c: YardCan) => Manifold.union([panelClear, ...[...cream, croft].filter(other => other !== c).map(other => canAt(other, 0.25)), ...(c === B ? [along(B, -7, 3.4)] : [])]);
  for (const [c, seed, livery] of [
    [B, 211, [[18, 52], [7, 140], [14, -38]]], [W, 917, [[-25.4, 64], [-33.4, 200]]], [S, 431, [[-51, 30]]], [F, 57, [[-17, 4], [-31.6, 160]]],
  ] as const) shieldModule(kit, c, seed, neighbours(c), livery.map(([t, a]) => [t, a * DEG] as const));
  shieldModule(kit, croft, 74, Manifold.union([clear, hatchClear, canAt(tunnelC, 0.25)]), [[6.4, 40 * DEG]], "podCream", ["patchB", "patchB", "leafDark"]);
  // Quilted fields: round the Berth's older west third, the stores module nearly whole, a patch on the workshop's top.
  blanketSection(kit, B, -4.6, 3.2, -Math.PI / 2 + 0.06, 2 * Math.PI - 0.12, Manifold.union([panelClear, canAt(tunnelA, 0.4)]));
  blanketSection(kit, S, -58.3, -50.4, 0.25, 2.6, clear);
  blanketSection(kit, S, -58.3, -54.9, 3.5, 2.3, clear);
  blanketSection(kit, W, -33.6, -28.8, 1.25, 0.9, panelClear);
  blanketSection(kit, F, -32.0, -29.2, 1.9, 0.85, clear);
  // Pressure joints: berthing flanges where tunnels meet, broad graphite bands at the barrels' ends with their brackets
  // and looms, the line's rhythm of dark rings.
  for (const [c, t] of [[tunnelA, -10.2], [tunnelA, -20.3], [tunnelB, -38.7], [tunnelB, -46.8], [tunnelC, -22.4], [tunnelC, -12.6]] as const) berthingRing(kit, c, t, c.radius + 0.12);
  jointBand(kit, B, -5.3, 1.2, [60, 190, 300], skirt);
  jointBand(kit, B, 3.6, 1.6, [100, 215, 320], skirt);
  jointBand(kit, B, 18.6, 1.2, [70, 160, 250], Manifold.union([skirt, bay]));
  jointBand(kit, W, -34.4, 1.3, [80, 200], skirt);
  jointBand(kit, W, -24.6, 1.3, [130, 290], skirt);
  jointBand(kit, S, -59.4, 1.2, [60, 230], skirt);
  jointBand(kit, S, -50.6, 1.0, [150, 310], skirt);
  jointBand(kit, croft, 12.5, 1.1, [90, 250], skirt);
  jointBand(kit, F, -32.9, 1.2, [100, 250], skirt);
  jointBand(kit, F, -12.6, 1.0, [80, 300], skirt);

  // Hardware gathered where work happens: the hatches, the joints, the Berth's door shoulder and the workshop's work
  // sites; calm skin between.
  for (const [c, t, a, size] of hatches) evaHatch(kit, c, t, a, size);
  for (const [c, t, angle, purpose] of [
    [B, 1.4, 38, "joint"], [B, 6.1, 205, "joint"], [B, 16.8, 62, "work"], [B, 15.6, 118, "work"], [B, 11.8, 212, "work"],
    [W, -32.0, 32, "joint"], [W, -26.4, 108, "work"], [S, -52.2, 90, "hatch"], [S, -57.2, 200, "joint"], [croft, 10.6, 100, "joint"], [F, -27, -70, "work"],
  ] as const) hardwareCluster(kit, c, t, angle * DEG, purpose);
  for (const [c, t, angle, size, finish] of [
    [B, 6.0, 66, [2.8, 2.0, 1.2], "podCream"], [B, 7.4, 78, [1.8, 1.3, 0.9], "hullShade"], [B, 16.4, 96, [2.4, 2.8, 1.3], "podCream"], [B, 1.2, 140, [2.6, 1.8, 1.1], "podCream"],
    [B, 0.8, 232, [2.0, 1.5, 1.0], "hullShade"], [W, -32.2, 96, [2.2, 1.7, 1.1], "podCream"], [W, -25.9, 140, [1.7, 1.3, 0.9], "hullShade"],
    [S, -52.6, 152, [2.3, 1.7, 1.1], "podCream"], [S, -57.5, 118, [1.4, 1.2, 0.8], "hullShade"], [croft, 10.2, 150, [1.7, 1.3, 0.9], "patchA"],
  ] as const) serviceBox(kit, c, t, angle, [...size] as Vec3, finish);
  for (const [c, t, angle] of [[B, 15, 74], [B, -3.5, 100], [W, -29, 130], [S, -55, 60], [croft, 7.2, 88]] as const) grapple(kit, c, t, angle);
  for (const [c, t, angle, aim] of [[B, 1.8, 20, 1], [B, 17.4, 140, -1], [W, -25.6, 50, -1], [S, -52.0, 40, -1]] as const) evaLight(kit, c, t, angle, aim);
  for (const [c, from, to] of [
    [B, [-4.6, 128], [19.4, 128]], [B, [4, 58], [17.8, 58]], [W, [-34.4, 120], [-24.6, 120]], [W, [-34, 60], [-25, 60]], [S, [-59.4, 120], [-50.6, 120]],
    [S, [-58.6, 60], [-51.4, 60]], [croft, [5.6, 78], [12.4, 78]], [croft, [6, 130], [12, 130]], [F, [-33, 110], [-13.5, 110]],
  ] as const) rail(kit, c, from, to);
  // Ochre walk rails along the keel's top edges from the stores module to the slip: the route the family walks out to work.
  {
    const rig = new Rig();
    for (const z of [-K.half + 0.3, K.half - 0.3]) handrail(rig, [[S.from - 2, keelTop, z], [YARD_SLIP.from - 0.6, keelTop, z]], 1.1, 1.8);
    rigInto(kit, rig);
  }
  // Radomes and masts on the line's top.
  radome(kit, B, 90, -0.5, 2.4, 1.4);
  radome(kit, B, 82, 11.6, 1.8, 1.05);
  radome(kit, W, 100, -30.6, 1.7, 1.0);
  mast(kit, canPoint(B, toward(96), B.radius - 0.2, 6.8), [0, 1, 0], 7.5, 3);
  mast(kit, canPoint(S, toward(90), S.radius - 0.2, -55.5), [0, 1, 0], 5.5, 2);
  mast(kit, canPoint(croft, toward(250), croft.radius - 0.2, 6.5), toward(250), 4.2, 1);
  // The croft's old dish on its west dome, turned to Earth.
  {
    const foot: Vec3 = [croft.from - croft.domes[0] + 0.4, croft.center[1] + 1.2, 0], m = frameAt([foot[0] - 1.6, foot[1] - 1.5, foot[2]], [-0.55, -0.83, 0]);
    kit.put("structure", rod(foot, [foot[0] - 1.6, foot[1] - 1.5, foot[2]], 0.14, 8));
    kit.put("hullLight", lathed([[0, 0], [1.9, 0.62], [1.95, 0.7], [0.1, 0.18], [0, 0.18]], 32).rotate([90, 0, 0]).transform(m));
    kit.put("steel", rod([0, 0, 0.1], [0, 0, 1.4], 0.04, 5).transform(m));
  }
  // The family's marks: the emblem on the Berth's south flank and on its north toward the way in, both ringed in
  // bulbs; a mismatched repair plate or two.
  for (const [a, t] of emblems) canEmblem(kit, B, a, t, mark);
  for (const [c, a, t, w, h, finish] of [[B, -26, -2, 2.8, 2.0, "patchA"], [W, 220, -31.4, 2.2, 1.7, "patchB"], [S, 205, -52.9, 1.9, 1.5, "patchA"], [F, 210, -20, 1.8, 1.3, "patchB"]] as const)
    kit.put(finish, onSkin(c, toward(a), t, roundedRect(w, h, 0.14), 0.1, 0.18).subtract(skirt));
  // String lights along the Berth's upper south shoulder over its windows.
  stringLights(kit, B, 44, 4.2, 17.6, 0.35, 0.55, 0.2);
  // Reaction-jet quads at the line's ends and the family hab's.
  for (const [c, a, t] of [[B, 45, 19.6], [B, 135, 19.6], [B, -45, 19.6], [B, -135, 19.6], [croft, 45, 5.8], [croft, 135, 5.8], [croft, -45, 5.8], [croft, -135, 5.8], [F, -45, -13.8], [F, -135, -13.8]] as const) {
    const d = toward(a);
    thrusterQuad(kit, canPoint(c, d, c.radius - 0.1, t), d, [1, 0, 0]);
  }

  // The family's hab and the croft under the keel: hung on V-hangers off the keel's chords on padded clamps, the hab's
  // stair up past the keel into the workshop's belly, string lights looping along its upper south flank, the laundry
  // out on a line below its ports, a radome to Earth.
  {
    for (const [c, xs] of [[F, [-31.6, -24, -16.6]], [croft, [5.4, 11.7]]] as const) for (const x of xs) {
      const topY = c.center[1] + c.radius;
      for (const z of [K.z - 2.4, K.z + 2.4]) kit.put("iron", bar([x, keelBottom + 0.3, z], [x, topY + 0.1, c.center[2] + (z - K.z) * 0.45], 0.45));
      kit.put("hullShade", block([x - 0.65, topY - 0.3, c.center[2] - 1.5], [x + 0.65, topY + 0.45, c.center[2] + 1.5], 0.06).subtract(canAt(c, 0.05)));
    }
    for (const t of [F.center[1] + F.radius + 0.3, keelBottom - 0.4, K.line - W.radius - 0.4]) berthingRing(kit, stair, t, stair.radius + 0.1);
    stringLights(kit, F, 52, -31.8, -14, 0.42, 0.6, 0.22);
    const d = toward(-26), ends = [-31, -17.5].map(t => canPoint(F, d, F.radius + 1.1, t));
    for (const t of [-31, -17.5]) kit.put("steel", rod(canPoint(F, d, F.radius - 0.05, t), canPoint(F, d, F.radius + 1.15, t), 0.05, 6));
    kit.put("rubber", rod(ends[0]!, ends[1]!, 0.016, 4));
    const cloths: DepotFinish[] = ["podCream", "band", "podTeal", "stripe", "hullLight", "podOchre", "band"];
    cloths.forEach((finish, k) => {
      const f = (k + 0.6) / (cloths.length + 0.2), p = ends[0]!.map((v, i) => v + (ends[1]![i]! - v) * f) as Vec3, drop = 1.4 + 0.4 * (k % 3), w = k === 3 ? 0.5 : 0.7;
      kit.put(finish, block([-w, -drop, -0.03], [w, 0, 0.03], 0.01).rotate([0, 0, 5 * ((k % 3) - 1)]).translate([p[0], p[1] - 0.02, p[2] + (k % 2) * 0.09]));
      kit.put("brass", Manifold.sphere(0.06, 8).translate(p));
    });
    radome(kit, F, -90, -26, 1.6, 0.9);
  }

  // The keel under it all: the truss, saddles and pylons up to the line's undersides, the services along its top
  // flanks from the stores module to the slip, junction boxes where the modules take their feeds.
  boxTruss(kit, one("yard-keel"), "structure", "iron", 0.75, 6);
  for (const b of shape.boxes.filter(box => box.name.startsWith("saddle-"))) {
    const can = YARD_CANS[b.name.split("-")[1] as keyof typeof YARD_CANS], lo = b.center.map((v, k) => v - b.half[k]!) as Vec3, hi = b.center.map((v, k) => v + b.half[k]!) as Vec3;
    kit.put("structure", block([lo[0], lo[1] - 0.1, lo[2]], [hi[0], hi[1] + 0.6, hi[2]], 0.12).subtract(canAt(can, -0.03)));
    kit.put("rubber", block([lo[0] + 0.2, hi[1] - 0.6, lo[2] + 0.2], [hi[0] - 0.2, hi[1] + 0.7, hi[2] - 0.2], 0).intersect(canAt(can, 0.12)).subtract(canAt(can, -0.02)));
  }
  for (const z of [-2.5, 2.5]) moduleConduit(kit, [[K.from + 1, keelTop + 0.55, z], [YARD_SLIP.from - 0.5, keelTop + 0.55, z]], 0.1);
  for (const [x, z] of [[-61.5, 3.8], [-48.5, -3.8], [-22, 3.8], [-8.2, -3.8], [-8.2, 3.8], [21.4, 3.8]] as const) {
    kit.put("hullShade", block([x - 1.1, keelTop, z - 0.6], [x + 1.1, keelTop + 1.6, z + 0.6], 0.06));
    kit.put("work", block([x - 0.25, keelTop + 1.25, z + Math.sign(z) * 0.6 - 0.02], [x + 0.25, keelTop + 1.45, z + Math.sign(z) * 0.6 + 0.02], 0));
  }

  buildTankCluster(assembly, kit);
  buildTankRing(assembly, kit);

  // The radiators hung under the keel by the stores module, edge-on to the sun, their headers along their edges into the mast.
  {
    const R = YARD_RADIATORS;
    boxTruss(kit, one("radiator-mast"), "structure", "iron", 0.32, 2.4);
    kit.put("brass", drum(R.x, R.z, 1.0, keelBottom - 0.9, keelBottom + 0.25, 24));
    for (const [k, at] of R.centers.entries()) {
      const b = one(`radiator-${k}`), [hx, hy] = b.half;
      assembly.add(b.name, inFrame(b, block([-hx, -hy, -0.04], [hx, hy, 0.04], 0.02)), DEPOT_PAINT.radiator, boxMap(b.center, b.yaw, b.tilt));
      kit.put("structure", inFrame(b, block([-hx - 0.14, -hy - 0.14, -0.08], [hx + 0.14, hy + 0.14, 0.08], 0.03).subtract(block([-hx + 0.1, -hy + 0.1, -1], [hx - 0.1, hy - 0.1, 1], 0))));
      for (let u = -hx + 0.5; u < hx - 0.3; u += 0.9)
        kit.put("steel", inFrame(b, block([u - 0.05, -hy + 0.15, 0.03], [u + 0.05, hy - 0.15, 0.09], 0.01)), inFrame(b, block([u - 0.05, -hy + 0.15, -0.09], [u + 0.05, hy - 0.15, -0.03], 0.01)));
      const inward = at[0] < R.x ? 1 : -1;
      for (const y of [-hy - 0.3, hy + 0.3]) kit.put("brass", inFrame(b, Manifold.cylinder(2 * hx + 0.9, 0.15, 0.15, 12).rotate([0, 90, 0]).translate([-hx - (inward > 0 ? 0 : 0.9), y, 0])));
    }
    for (const s of [-0.4, 0.4]) kit.put("brass", rod([R.x + s, keelBottom, R.z + 0.8], [R.x + s, R.centers[0]![1] - R.half[1] - 0.3, R.z + 0.8], 0.1, 8));
  }

  // The solar wing on its gimbal off the keel's west tip, its blades square to the sun.
  boxTruss(kit, one("wing-boom"), "structure", "iron", 0.35, 2.2);
  {
    const g: Vec3 = [...YARD_WING.at], hw = YARD_WING.width / 2, half = YARD_WING.length / 2;
    kit.put("brass", Manifold.cylinder(1.6, 1.1, 1.1, 24).rotate([0, 90, 0]).translate([g[0] - 0.4, g[1], g[2]]));
    for (const name of ["wing-lower", "wing-upper"]) {
      const b = one(name), toward = b.center.map((v, k) => v - g[k]!) as Vec3, l = Math.hypot(...toward), tip = b.center.map((v, k) => v + toward[k]! / l * half) as Vec3;
      kit.put("solar", inFrame(b, block([-hw + 0.15, -half, 0.005], [hw - 0.15, half, 0.035], 0)));
      kit.put("hullLight", inFrame(b, block([-hw + 0.15, -half, -0.035], [hw - 0.15, half, -0.005], 0)));
      kit.put("cellLine", ...Array.from({ length: 18 }, (_, k) => { const y = -half + (k + 0.5) * YARD_WING.length / 18; return inFrame(b, block([-hw + 0.15, y - 0.03, 0.03], [hw - 0.15, y + 0.03, 0.05], 0)); }),
        inFrame(b, block([-0.04, -half, 0.03], [0.04, half, 0.05], 0)));
      kit.put("structure", ...[-1, 1].map(s => inFrame(b, block([s > 0 ? hw - 0.35 : -hw, -half - 0.12, -0.09], [s > 0 ? hw : -hw + 0.35, half + 0.12, 0.09], 0.02))),
        ...[-1, 1].map(s => inFrame(b, block([-hw, s * half - 0.14, -0.09], [hw, s * half + 0.14, 0.09], 0.02))));
      kit.put("steel", rod(g, tip, 0.14, 10));
    }
  }

  buildSlip(assembly, kit, lamps);
  buildCrane(kit);
  buildStore(assembly, kit, lamps, shape);
  buildHangar(assembly, kit, lamps, shape);
  buildHoop(assembly, kit, lamps, shape);
  buildGreenhouse(assembly, kit);
  kit.flush(assembly, "yard");
  lamps.flush(lit, "yard-lamps");
  // The floods' bulbs are yard floodlights that light the work (the crane trolley's and the welders' arcs are lit moving
  // parts: yardMovers).
  for (const part of lit.parts) if (part.paint.family === "emissive") lampOf(part, "YARD_FLOOD");
  for (const part of assembly.parts) if (part.paint.family === "glass") part.occludes = false;
}

/**
 * The walked rooms' own modules (`layouts`, the Yard's: content/zones/ellis-yard.ts), drawn only in their windows (depots.ts `:windows`):
 * the Berth's hangar along x round its room and Mara's workshop across it, north to south, in cream
 * shielding, hollowed to the rooms' walls and opened at every window and the bay door, each window in its graphite
 * frame and brass bezel. In the rooms' own coordinates, so one room's windows see its neighbours' hulls rather than
 * their bare walls; flight never draws them (the yard's exterior is placed for flight, shared/window-dressing.ts).
 */
export function yardRoomModules(layouts: readonly RoomLayout[]): Part[] {
  const { Manifold } = manifold(), assembly = new Assembly(), kit = new Kit(), margin = WALL.thickness + 0.01;
  const layout = (id: string) => layouts.find(room => room.id === id)!;
  /** The can round a room along `axis`, its section the room's grown by its walls and skin to spare. */
  const around = (id: string, axis: 0 | 2, domes: readonly [number, number]): YardCan => {
    const { floor, ceiling } = layout(id), across = axis === 0 ? (floor.maxZ - floor.minZ) / 2 : (floor.maxX - floor.minX) / 2;
    const [a0, a1] = axis === 0 ? [floor.minX, floor.maxX] : [floor.minZ, floor.maxZ], y = floor.y + ceiling / 2;
    return {
      axis, center: axis === 0 ? [0, y, (floor.minZ + floor.maxZ) / 2] : [(floor.minX + floor.maxX) / 2, y, 0],
      radius: Math.hypot(across + margin + 0.4, ceiling / 2 + margin + 0.4), from: a0 - margin - 0.3, to: a1 + margin + 0.3, domes,
    };
  };
  const cans: Record<string, YardCan> = { YARD_BERTH: around("YARD_BERTH", 0, [0, 0]), YARD_WORKSHOP: around("YARD_WORKSHOP", 2, [0, 0]) };
  const all = Object.values(cans), berth = cans.YARD_BERTH!;
  const hollow = Manifold.union(layouts.map(({ floor, ceiling }) => block(
    [floor.minX - margin, floor.y - STATION_KIT.slabThickness - 0.01, floor.minZ - margin], [floor.maxX + margin, floor.y + ceiling + margin, floor.maxZ + margin], 0)));
  // Every window run and every door to space, through its room's can on its wall's outer face.
  const cuts: Manifold[] = [], clears: Manifold[] = [];
  for (const room of layouts) {
    const c = cans[room.id]!, { floor } = room;
    for (const [side, wall] of Object.entries(room.walls) as [Side, RoomLayout["walls"][Side]][]) {
      const face = ({ north: "z-", south: "z+", east: "x+", west: "x-" } as const)[side];
      const plane = { north: floor.minZ - WALL.thickness, south: floor.maxZ + WALL.thickness, east: floor.maxX + WALL.thickness, west: floor.minX - WALL.thickness }[side];
      const spans: Opening[] = [
        ...wall.windows.map(({ from, to, sill, head }): Opening => ({ face, plane, along: [from, to], up: [floor.y + sill, floor.y + head], ...(sill === 0 ? { drop: 1.6, flare: 0.15, reach: 2 } : {}), ...(c !== berth ? { spare: berth } : {}) })),
        ...wall.openings.filter(({ to }) => to === "SPACE").map(({ along, width, height }): Opening => ({ face, plane, along: [along - width / 2, along + width / 2], up: [floor.y, floor.y + height] })),
      ];
      for (const o of spans) { cuts.push(windowFrame(kit, c, o)); clears.push(openingCut(o, 0.35)); }
    }
  }
  const cut = Manifold.union(cuts), clear = Manifold.union(clears);
  assembly.add("yard-rooms-hull", Manifold.union(all.map(c => canAt(c))).subtract(hollow).subtract(cut), plated("chalk", 0.82), cansMap(all), CAN_PERIODS);
  for (const [k, c] of all.entries()) shieldModule(kit, c, 503 + 97 * k, Manifold.union([clear, hollow, ...all.filter(other => other !== c).map(other => canAt(other, 0.25))]));
  kit.flush(assembly, "yard-rooms");
  assembly.check();
  return assembly.parts;
}
