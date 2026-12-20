// Lunar Highport, the Tycho Ice Company's water depot on its spine. Its focal point is
// the frost-white tanks in the company's livery (blue hoops, an ochre stripe): each a ribbed insulated sphere strapped
// in its cradle, its girder off the spine, a railed walkway round its waist, its outflow piped to the water mains up
// the spine. The stack is not regular: one tank stands under frost and one cradle is empty, its saddles bare and its
// hose hanging unplugged. The mains run down to the purification skid under the tanks (filters, the steriliser drum,
// pumps, a manifold with its valves) and on to the canister racks, each filled to its own level with the Moon Ice
// haul's canisters. The harbourmaster's office on top is glazed all round (its north window is the walked room's), its
// pressurised arms run out to the berths' pads, and the receiving dishes stand on its roof, the largest aside, their
// coax dropping through ceramic feed-throughs. Frost radiators hang under all.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Vec3 } from "../core/types";
import type { DepotShape } from "../../src/shared/depot-shape";
import type { StationBox, StationEllipsoid } from "../../src/shared/station-shape";
import { type Assembly, authoredBox, bar, block, drum } from "./faraday-kit";
import { roundedRect } from "../core/shapes";
import { boxMap } from "./plating";
import { beam, gusset, handrail, ladder, Rig, rod } from "../station/rigging";
import {
  boxBand, boxTruss, collarLip, DEG, DEPOT_PAINT, ellipsoidBand, ellipsoidFrame, ellipsoidLocal, glazedWindow, hoop, inFrame, Kit, lampAt, lathed,
  rigInto, serviceHatch,
} from "./depot-kit";

/** Which tank stands under frost. */
const FROSTED = "ice-tank--6-135";
/** How full each canister rack is, by its angle round the spine. */
const RACK_FILL: Readonly<Record<string, number>> = { "canister-rack-0": 1, "canister-rack-90": 0.75, "canister-rack-180": 0.4, "canister-rack-270": 0.9 };
/** The water mains up the spine: their angle off each tank's (clear of its girder), radius and pipe radius. */
const MAIN_OFFSET = 20 * DEG, MAIN_R = 4.75, PIPE = 0.32;
/** The skid's deck top. */
const SKID_DECK = -25.4;

/** A great-circle band round a sphere tank through its vertical axis at `angle` (degrees about +y), in station axes. */
function meridian(tank: StationEllipsoid, angle: number, width: number, out: number): Manifold {
  return ellipsoidLocal(tank, out, 32).subtract(ellipsoidLocal(tank, -0.15, 32))
    .intersect(block([-width / 2, -30, -30], [width / 2, 30, 30], 0).rotate([0, angle, 0])).translate(tank.center);
}

/**
 * A receiving dish on a pedestal standing on `foot`: an azimuth turntable, a yoke, the parabolic shell `radius` across
 * tipped `tilt` degrees off vertical toward `yaw` (degrees about +y from +x), ribbed behind, an ochre rim, a feed horn
 * on three struts, and its coax down the yoke to a ceramic feed-through at the foot.
 */
function dish(kit: Kit, foot: Vec3, radius: number, tilt: number, yaw: number): void {
  const [fx, fy, fz] = foot, pivot = fy + radius * 0.75 + 1.2, depth = radius * 0.3, focus = radius * radius / (4 * depth);
  kit.put("structure", lathed([[0, fy - 0.1], [radius * 0.24, fy - 0.1], [radius * 0.24, fy + 0.2], [radius * 0.13, fy + 0.5], [radius * 0.13, pivot - radius * 0.38], [0, pivot - radius * 0.38]], 16).translate([fx, 0, fz]));
  kit.put("brass", hoop(0, radius * 0.2, pivot - radius * 0.38, pivot - radius * 0.3, 24).translate([fx, 0, fz]));
  const turn = (m: Manifold) => m.rotate([0, -yaw, 0]).translate([fx, 0, fz]);
  for (const s of [-1, 1]) kit.put("structure", turn(block([-radius * 0.12, pivot - radius * 0.3, s * radius * 0.42 - 0.12], [radius * 0.12, pivot + 0.1, s * radius * 0.42 + 0.12], 0.04)));
  kit.put("steel", turn(manifold().Manifold.cylinder(radius * 0.95, radius * 0.08, radius * 0.08, 12, true).translate([0, pivot, 0])));
  // The reflector in its own axes (opening up +y, its vertex at the pivot's height), then tipped and turned.
  const inner = Array.from({ length: 13 }, (_, k): [number, number] => [radius * k / 12, depth * (k / 12) ** 2]);
  const outer = inner.map(([r, y]): [number, number] => [r, y - Math.max(0.08, radius * 0.025)]).reverse();
  const tip = (m: Manifold) => m.rotate([0, 0, -tilt]).rotate([0, -yaw, 0]).translate([fx, pivot, fz]);
  kit.put("hullLight", tip(lathed([...inner, ...outer], 48)));
  kit.put("stripe", tip(hoop(radius - 0.02, radius + radius * 0.035, depth - radius * 0.03, depth + radius * 0.01, 48)));
  kit.put("structure", tip(lathed([[0, -radius * 0.25], [radius * 0.2, -radius * 0.25], [radius * 0.24, 0.02], [0, 0.02]], 16)));
  for (let k = 0; k < 8; k++) {
    const a = k * 45 * DEG, c = Math.cos(a), s = Math.sin(a);
    kit.put("iron", tip(bar([radius * 0.2 * c, -radius * 0.12, radius * 0.2 * s], [radius * 0.95 * c, depth * 0.9 - radius * 0.02, radius * 0.95 * s], Math.max(0.1, radius * 0.03))));
  }
  for (let k = 0; k < 3; k++) {
    const a = (k * 120 + 30) * DEG;
    kit.put("steel", tip(rod([radius * 0.97 * Math.cos(a), depth, radius * 0.97 * Math.sin(a)], [0, focus - radius * 0.1, 0], Math.max(0.05, radius * 0.012), 6)));
  }
  kit.put("hullLight", tip(lathed([[0, focus - radius * 0.14], [radius * 0.08, focus - radius * 0.14], [radius * 0.05, focus + radius * 0.02], [0, focus + radius * 0.02]], 16)));
  // Coax from the feed down a strut, the yoke and the pedestal into the roof through its stacked ceramic insulators.
  kit.put("rubber", tip(rod([0, focus - radius * 0.14, 0], [radius * 0.97 * Math.cos(30 * DEG), depth, radius * 0.97 * Math.sin(30 * DEG)], 0.07, 6)));
  kit.put("rubber", rod([fx + radius * 0.16, pivot - radius * 0.4, fz], [fx + radius * 0.16, fy + 0.25, fz], 0.08, 6), rod([fx + radius * 0.16, fy + 0.25, fz], [fx + radius * 0.4, fy + 0.25, fz], 0.08, 6));
  for (let k = 0; k < 3; k++) kit.put("hullLight", drum(fx + radius * 0.4, fz, 0.22 - k * 0.03, fy - 0.05 + k * 0.12, fy + 0.04 + k * 0.12, 12));
}

export function buildIce(assembly: Assembly, shape: DepotShape): void {
  const { Manifold } = manifold(), kit = new Kit(), rig = new Rig();
  const named = (prefix: string) => shape.boxes.filter(b => b.name.startsWith(prefix));
  const one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const add = (b: StationBox, solid: Manifold, finish: keyof typeof DEPOT_PAINT) => assembly.add(b.name, solid, DEPOT_PAINT[finish], boxMap(b.center, b.yaw, b.tilt));
  const tankAngle = (name: string) => Number(name.split("-").at(-1)) * DEG;

  // The spine: an octagonal column in livery bands, the water mains clamped up its corners, a ladder its full height.
  const spine = one("spine"), [, sy] = spine.half, office = one("harbour-office"), officeFoot = office.center[1] - office.half[1];
  add(spine, lathed([[0, -sy], [4.3, -sy], [4.3, sy], [0, sy]], 8, 22.5), "structure");
  for (let y = -48; y <= 48; y += 12) kit.put("livery", lathed([[4.2, y - 0.4], [4.45, y - 0.4], [4.45, y + 0.4], [4.2, y + 0.4]], 8, 22.5));
  const mains = [45, 135, 225, 315].map(a => a * DEG + MAIN_OFFSET);
  for (const a of mains) {
    const at = (y: number): Vec3 => [MAIN_R * Math.cos(a), y, MAIN_R * Math.sin(a)];
    kit.put("steel", rod(at(SKID_DECK + 1), at(10), PIPE, 12));
    for (let y = SKID_DECK + 4; y < 10; y += 6) kit.put("iron", bar([4.2 * Math.cos(a), y, 4.2 * Math.sin(a)], [(MAIN_R + 0.2) * Math.cos(a), y, (MAIN_R + 0.2) * Math.sin(a)], 0.24));
  }
  ladder(rig, [4.6, SKID_DECK, 0], [4.6, officeFoot, 0], [0, 0, 1], 0.5);

  for (const tank of shape.ellipsoids) {
    const a = tankAngle(tank.name), [cx, cy, cz] = tank.center, r = tank.half[0] - 0.35, toSpine = a + Math.PI;
    assembly.add(tank.name, inFrame(ellipsoidFrame(tank), ellipsoidLocal(tank, 0, 64)), DEPOT_PAINT[tank.name === FROSTED ? "frost" : "insulation"], boxMap(tank.center, tank.yaw));
    for (let k = 0; k < 6; k++) kit.put("tank", meridian(tank, k * 30 + 15, 0.4, 0.2));
    for (const y of [-9.6, -3.2, 3.2, 9.6]) kit.put("tank", ellipsoidBand(tank, 1, y, 0.4, 0.2, 40));
    kit.put("livery", ellipsoidBand(tank, 1, 6.2, 0.9, 0.24, 40), ellipsoidBand(tank, 1, -6.2, 0.9, 0.24, 40));
    kit.put("liveryStripe", ellipsoidBand(tank, 1, 1.4, 0.5, 0.22, 40));
    for (const off of [-38, 38]) kit.put("steel", meridian(tank, -(toSpine / DEG) + 90 + off, 0.36, 0.3));
    kit.put("steel", hoop(r - 0.3, r + 1.75, -0.18, 0.08, 48).translate(tank.center));
    kit.put("livery", hoop(r + 1.55, r + 1.8, 0.04, 0.24, 48).translate(tank.center));
    for (let k = 0; k < 8; k++) {
      const g = k * 45 * DEG + 22.5 * DEG, d: Vec3 = [Math.cos(g), 0, Math.sin(g)];
      kit.put("iron", gusset([cx + r * d[0], cy - 0.18, cz + r * d[2]], d, [0, -1, 0], 1.6, 1.5, 0.14));
    }
    handrail(rig, Array.from({ length: 33 }, (_, k): Vec3 => [cx + (r + 1.6) * Math.cos(k * Math.PI / 16), cy + 0.08, cz + (r + 1.6) * Math.sin(k * Math.PI / 16)]), 1.05, 1.8);
    for (let k = 0; k < 6; k++) {
      const g = (k * 60 + 30) * DEG;
      kit.put("light", block([-0.15, 0.08, -0.15], [0.15, 0.35, 0.15], 0).translate([cx + (r + 1.4) * Math.cos(g), cy, cz + (r + 1.4) * Math.sin(g)]));
    }

    const m = a + MAIN_OFFSET, foot = cy - r, upper = cy > 0, level = upper ? 10 : -21.2;
    const corner: Vec3 = [cx, upper ? foot - 1.2 : level, cz], inboard: Vec3 = [(upper ? MAIN_R : 6.4) * Math.cos(m), upper ? foot - 1.2 : level, (upper ? MAIN_R : 6.4) * Math.sin(m)];
    kit.put("steel", rod([cx, foot + 0.3, cz], corner, PIPE, 12), rod(corner, inboard, PIPE, 12));
    if (upper) kit.put("steel", rod(inboard, [inboard[0], 10, inboard[2]], PIPE, 12));
    else kit.put("steel", rod(inboard, [inboard[0], SKID_DECK + 1.1, inboard[2]], PIPE, 12));
    kit.put("brass", hoop(PIPE, PIPE + 0.18, -0.12, 0.12, 12).translate([cx, foot - 0.3, cz]));
    const mid: Vec3 = [(corner[0] + inboard[0]) / 2, corner[1], (corner[2] + inboard[2]) / 2];
    kit.put("brass", manifold().Manifold.cylinder(0.08, 0.55, 0.55, 16, true).rotate([90, 0, 0]).translate([mid[0], mid[1] + 0.75, mid[2]]), rod(mid, [mid[0], mid[1] + 0.75, mid[2]], 0.06, 6));
  }
  // The cradle girders off the spine, gusseted to it, a rubber saddle where each meets its tank.
  for (const strut of named("tank-strut-")) {
    const a = Number(strut.name.split("-").at(-1)) * DEG, d: Vec3 = [Math.cos(a), 0, Math.sin(a)], [, y] = strut.center;
    kit.put("structure", beam([4.2 * d[0], y, 4.2 * d[2]], [9.6 * d[0], y, 9.6 * d[2]], { depth: 1.7, width: 1.2, flange: 0.22, web: 0.2 }));
    for (const s of [-1, 1]) kit.put("iron", gusset([4.3 * d[0], y + s * 0.85, 4.3 * d[2]], d, [0, s, 0], 1.6, 1.4, 0.16));
    if (!shape.ellipsoids.some(t => t.name === `ice-tank-${strut.name.slice("tank-strut-".length)}`)) continue;
    kit.put("rubber", block([-0.4, -1.0, -1.0], [0.4, 1.0, 1.0], 0.08).rotate([0, -a / DEG, 0]).translate([8.5 * d[0], y, 8.5 * d[2]]));
  }
  // The empty cradle: its frame in I-beams gusseted at the corners, bare rubber saddles, its hose hanging unplugged,
  // the amber lamp waiting.
  const cage = named("empty-tank-frame");
  const centre = cage.reduce<Vec3>((s, b) => [s[0] + b.center[0] / cage.length, s[1] + b.center[1] / cage.length, s[2] + b.center[2] / cage.length], [0, 0, 0]);
  for (const b of cage) {
    const long = b.half.indexOf(Math.max(...b.half)), [cx, cy, cz] = b.center, L = b.half[long]!;
    if (long === 1) {
      kit.put("structure", block([cx - 0.65, cy - L, cz - 0.18], [cx + 0.65, cy + L, cz + 0.18], 0.04), block([cx - 0.18, cy - L, cz - 0.65], [cx + 0.18, cy + L, cz + 0.65], 0.04));
      continue;
    }
    const from: Vec3 = [cx, cy, cz], to: Vec3 = [cx, cy, cz];
    from[long as 0 | 2] -= L + 0.7; to[long as 0 | 2] += L + 0.7;
    kit.put("structure", beam(from, to, { depth: 1.3, width: 1.0, flange: 0.2, web: 0.16 }));
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const corner: Vec3 = [centre[0] + sx * 10.3, centre[1] + sy * 10.3, centre[2] + sz * 10.3];
    kit.put("iron", gusset(corner, [-sx, 0, 0], [0, -sy, 0], 1.8, 1.8, 0.14), gusset(corner, [0, 0, -sz], [0, -sy, 0], 1.8, 1.8, 0.14));
  }
  for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    const p: Vec3 = [centre[0] + sx * 8.2, centre[1] - 9.4, centre[2] + sz * 8.2];
    kit.put("rubber", block([p[0] - (sz ? 2.2 : 0.9), p[1] - 0.6, p[2] - (sx ? 2.2 : 0.9)], [p[0] + (sz ? 2.2 : 0.9), p[1] + 0.9, p[2] + (sx ? 2.2 : 0.9)], 0.2));
    kit.put("structure", bar([p[0], p[1] - 0.6, p[2]], [centre[0] + sx * 10.3, centre[1] - 10.3, centre[2] + sz * 10.3], 0.5));
  }
  const hose: Vec3[] = [[centre[0] - 10.3, centre[1] + 10.3, centre[2]], [centre[0] - 9.6, centre[1] + 7, centre[2] + 0.4], [centre[0] - 9.2, centre[1] + 3.4, centre[2] + 1.1], [centre[0] - 9.5, centre[1] + 0.6, centre[2] + 1.9]];
  for (let k = 0; k + 1 < hose.length; k++) kit.put("rubber", rod(hose[k]!, hose[k + 1]!, 0.28, 10));
  kit.put("brass", rod(hose.at(-1)!, [hose.at(-1)![0] - 0.1, hose.at(-1)![1] - 0.6, hose.at(-1)![2] + 0.3], 0.38, 12));
  const topBeam = cage.find(b => b.name.endsWith("-z-1-1"))!;
  kit.put("amber", lampAt(topBeam, [0, topBeam.half[1] + 0.2, 0], [0.5, 0.4, 0.5]));

  // The purification skid: an octagonal grating deck on radial girders off the spine, railed; three filter vessels,
  // the steriliser drum on saddles, two pump sets, the manifold ring and its valves, the control cabinet.
  kit.put("steel", lathed([[4.4, SKID_DECK - 0.35], [12.6, SKID_DECK - 0.35], [12.6, SKID_DECK], [4.4, SKID_DECK]], 8, 22.5));
  kit.put("liveryStripe", lathed([[12.45, SKID_DECK - 0.4], [12.75, SKID_DECK - 0.4], [12.75, SKID_DECK + 0.15], [12.45, SKID_DECK + 0.15]], 8, 22.5));
  for (let k = 0; k < 8; k++) {
    const a = k * 45 * DEG, d: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    kit.put("structure", beam([4.2 * d[0], SKID_DECK - 0.67, 4.2 * d[2]], [12.3 * d[0], SKID_DECK - 0.67, 12.3 * d[2]], { depth: 0.6, width: 0.5, flange: 0.1, web: 0.08 }));
    kit.put("iron", gusset([4.3 * d[0], SKID_DECK - 0.97, 4.3 * d[2]], d, [0, -1, 0], 1.4, 1.6, 0.12));
  }
  handrail(rig, Array.from({ length: 9 }, (_, k): Vec3 => [12.3 * Math.cos((22.5 + k * 45) * DEG), SKID_DECK, 12.3 * Math.sin((22.5 + k * 45) * DEG)]), 1.1, 1.6);
  for (const a of [30, 150, 270]) {
    const [x, z] = [8.4 * Math.cos(a * DEG), 8.4 * Math.sin(a * DEG)];
    kit.put("insulation", lathed([[0, SKID_DECK], [1.15, SKID_DECK], [1.4, SKID_DECK + 0.6], [1.4, SKID_DECK + 3.6], [0.9, SKID_DECK + 4.3], [0, SKID_DECK + 4.45]], 24).translate([x, 0, z]));
    kit.put("livery", hoop(1.38, 1.55, SKID_DECK + 2.3, SKID_DECK + 2.7, 24).translate([x, 0, z]));
    kit.put("brass", hoop(1.38, 1.6, SKID_DECK + 3.55, SKID_DECK + 3.75, 24).translate([x, 0, z]));
    kit.put("steel", rod([x, SKID_DECK + 4.3, z], [x * 0.68, SKID_DECK + 4.3, z * 0.68], 0.2, 10), rod([x * 0.68, SKID_DECK + 4.3, z * 0.68], [x * 0.68, SKID_DECK + 1.3, z * 0.68], 0.2, 10));
    kit.put("light", drum(x * 1.17, z * 1.17, 0.14, SKID_DECK + 2.9, SKID_DECK + 3.1, 12));
  }
  {
    const a = 90 * DEG, [x, z] = [9 * Math.cos(a), 9 * Math.sin(a)];
    kit.put("tank", Manifold.cylinder(5.6, 1.25, 1.25, 24, true).rotate([0, 90, 0]).translate([x, SKID_DECK + 1.9, z]));
    for (const s of [-1, 1]) {
      kit.put("tank", Manifold.sphere(1, 24).scale([0.6, 1.25, 1.25]).translate([x + s * 2.8, SKID_DECK + 1.9, z]));
      kit.put("structure", block([x + s * 1.9 - 0.25, SKID_DECK - 0.05, z - 1.1], [x + s * 1.9 + 0.25, SKID_DECK + 1.2, z + 1.1], 0.05));
      kit.put("livery", Manifold.cylinder(0.4, 1.4, 1.4, 24, true).rotate([0, 90, 0]).translate([x + s * 1.2, SKID_DECK + 1.9, z]));
    }
  }
  for (const a of [210, 330]) {
    const d: Vec3 = [Math.cos(a * DEG), 0, Math.sin(a * DEG)], t: Vec3 = [-d[2], 0, d[0]], p = (u: number, y: number, w: number): Vec3 => [d[0] * u + t[0] * w, y, d[2] * u + t[2] * w];
    kit.put("structure", block(p(7.2, SKID_DECK - 0.05, -1.6).map((v, k) => Math.min(v, p(9.4, SKID_DECK + 0.25, 1.6)[k]!)) as Vec3, p(7.2, SKID_DECK - 0.05, -1.6).map((v, k) => Math.max(v, p(9.4, SKID_DECK + 0.25, 1.6)[k]!)) as Vec3, 0.04));
    kit.put("livery", rod(p(8.3, SKID_DECK + 0.9, -1.4), p(8.3, SKID_DECK + 0.9, 0.2), 0.6, 16));
    kit.put("brass", rod(p(8.3, SKID_DECK + 0.9, 0.2), p(8.3, SKID_DECK + 0.9, 1.1), 0.75, 16), rod(p(8.3, SKID_DECK + 0.9, 0.65), p(6.2, SKID_DECK + 0.9, 0.65), 0.18, 10));
  }
  kit.put("steel", hoop(5.7, 6.3, SKID_DECK + 0.8, SKID_DECK + 1.4, 32));
  for (const a of mains) kit.put("brass", manifold().Manifold.cylinder(0.08, 0.45, 0.45, 16, true).rotate([90, 0, 0]).translate([6.0 * Math.cos(a + 0.12), SKID_DECK + 1.9, 6.0 * Math.sin(a + 0.12)]));
  kit.put("livery", block([9.6, SKID_DECK - 0.05, -0.7], [10.6, SKID_DECK + 2.2, 0.7], 0.06));
  kit.put("light", block([9.55, SKID_DECK + 1.4, -0.4], [9.62, SKID_DECK + 1.8, 0.4], 0));

  // The harbour office: glazed all round either side of the arms' locks (the south face between its splayed pair), its
  // north window the room's, the livery band and stripe round its foot, the service hatch, a railed roof.
  const officeCuts = [
    ...[[-9, -3.2], [3.2, 9]].map(u => glazedWindow(kit, office, { face: "z-", u: u as [number, number], y: [-2.3, 2.0], step: 2.9 }, "windowCool")),
    ...(["x+", "x-"] as const).flatMap(face => [-8.6, -4.6, 4.6, 8.6].map((u, i) => glazedWindow(kit, office, { face, u: [u - 1.5, u + 1.5], y: [-0.4, 2.0], step: 1.5 },
      face === "x-" && i === 1 ? null : face === "x-" ? "windowCool" : "window"))),
    glazedWindow(kit, office, { face: "z+", u: [-1.5, 1.5], y: [-0.4, 2.0], step: 1.5 }, "window"),
  ];
  add(office, authoredBox(office).subtract(inFrame(office, Manifold.union(officeCuts))), "insulation");
  const hatchClearance = inFrame(office, block([-0.95, -3.75, office.half[2] - 0.1], [0.95, -1.2, office.half[2] + 0.6], 0));
  kit.put("livery", boxBand(office, 1, -3.9, 1, 0.35).subtract(hatchClearance));
  kit.put("liveryStripe", boxBand(office, 1, -2.9, 0.4, 0.3).subtract(hatchClearance));
  kit.put("livery", boxBand(office, 1, 3.6, 0.6, 0.3));
  serviceHatch(kit, office, "livery");
  const roof = office.center[1] + office.half[1];
  handrail(rig, [[-11.8, roof, -11.8], [11.8, roof, -11.8], [11.8, roof, 11.8], [-11.8, roof, 11.8], [-11.8, roof, -11.8]], 1.1, 2);

  // The arms: pressurised corridors hooped in livery, lit through portholes, lamps down both flanks; the berth pads
  // octagonal on ribbed cones, landing lamps round their collars, an ochre rim, a hose reel at each.
  for (const arm of named("arm-")) {
    const long = arm.half[0] > arm.half[2] ? 0 : 2, L = arm.half[long]!, turn = long === 0 ? 90 : 0;
    const local = (m: Manifold) => inFrame(arm, m.rotate([0, turn, 0]));
    const ports: Manifold[] = [];
    for (let z = -L + 2; z < L - 1; z += 4) for (const s of [-1, 1]) {
      ports.push(manifold().Manifold.cylinder(1, 0.45, 0.45, 16, true).rotate([0, 90, 0]).translate([s * 2.5, 0.3, z]));
      kit.put("window", local(manifold().Manifold.cylinder(0.06, 0.44, 0.44, 16, true).rotate([0, 90, 0]).translate([s * 2.05, 0.3, z])));
      kit.put("brass", local(manifold().Manifold.cylinder(0.12, 0.62, 0.62, 12, true).subtract(manifold().Manifold.cylinder(1, 0.4, 0.4, 12, true)).rotate([0, 90, 0]).translate([s * 2.5, 0.3, z])));
    }
    add(arm, local(roundedRect(5.0, 3.8, 1.2, 4).extrude(2 * L).translate([0, 0, -L]).subtract(manifold().Manifold.union(ports))), "insulation");
    for (let z = -L + 4; z < L - 1; z += 4) kit.put("livery", local(roundedRect(5.4, 4.2, 1.4, 4).subtract(roundedRect(4.9, 3.7, 1.15, 4)).extrude(0.4).translate([0, 0, z - 0.2])));
    for (let z = -L + 3; z < L - 1; z += 6) for (const s of [-1, 1]) kit.put("light", local(block([s * 2.55 - 0.12, 1.3, z - 0.2], [s * 2.55 + 0.12, 1.7, z + 0.2], 0)));
  }
  for (const pad of named("berth-pad-")) {
    const [px, py, pz] = pad.center, top = py + pad.half[1] - 0.2;
    add(pad, lathed([[0, py - pad.half[1]], [4.2, py - pad.half[1]], [7.3, top - 1.2], [7.3, top], [0, top]], 8, 22.5).translate([px, 0, pz]), "livery");
    kit.put("liveryStripe", lathed([[7.2, top - 0.9], [7.45, top - 0.9], [7.45, top + 0.12], [7.2, top + 0.12]], 8, 22.5).translate([px, 0, pz]));
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + k * 45) * DEG;
      kit.put("iron", bar([px + 4.3 * Math.cos(a), py - pad.half[1] + 0.2, pz + 4.3 * Math.sin(a)], [px + 7.2 * Math.cos(a), top - 1.3, pz + 7.2 * Math.sin(a)], 0.35));
    }
    for (let k = 0; k < 8; k++) {
      const a = k * 45 * DEG, r = k % 2 ? 6.6 : 6.9;
      kit.put(k % 2 ? "amber" : "green", lampAt({ center: [px, 0, pz], yaw: 0, tilt: 0 }, [r * Math.cos(a), top + 0.12, r * Math.sin(a)], [0.6, 0.24, 0.6]));
    }
    const out = Math.abs(px) > Math.abs(pz) ? [Math.sign(px), 0] : [0, Math.sign(pz)], side = [-out[1]!, out[0]!];
    const reel: Vec3 = [px + side[0]! * 5.0 - out[0]! * 1.5, top + 0.9, pz + side[1]! * 5.0 - out[1]! * 1.5];
    kit.put("rubber", manifold().Manifold.cylinder(1.2, 0.75, 0.75, 20, true).rotate(side[0] ? [0, 90, 0] : [0, 0, 0]).translate(reel));
    for (const s of [-0.7, 0.7]) kit.put("livery", manifold().Manifold.cylinder(0.12, 0.95, 0.95, 20, true).rotate(side[0] ? [0, 90, 0] : [0, 0, 0]).translate([reel[0] + side[0]! * s, reel[1], reel[2] + side[1]! * s]));
    for (const s of [-0.75, 0.75]) kit.put("structure", block([reel[0] + side[0]! * s - 0.12, top - 0.05, reel[2] + side[1]! * s - 0.12], [reel[0] + side[0]! * s + 0.12, reel[1], reel[2] + side[1]! * s + 0.12], 0.03));
  }
  for (const ring of shape.collars) collarLip(assembly, ring);
  const mast = one("mast");
  boxTruss(kit, mast, "structure", "iron", 0.55, 3.5);
  kit.put("beacon", lampAt(mast, [0, mast.half[1] + 0.14, 0], [0.8, 0.28, 0.8]));
  kit.put("structure", block([-1.7, mast.center[1] + mast.half[1] - 0.2, -1.7], [1.7, mast.center[1] + mast.half[1], 1.7], 0.05));

  // The dishes, the largest aside.
  const main = one("dish-main");
  dish(kit, [main.center[0], roof, main.center[2]], 5.4, 32, 135);
  for (const d of named("dish-east-")) dish(kit, [d.center[0], roof, d.center[2]], 2.6, 38, d.center[2] > 0 ? 60 : -40);

  // The canister racks: open frames three bays by three tiers, each tier's canisters on cradle bars, braced across their
  // ends, filled to the rack's level.
  for (const rack of named("canister-rack-")) {
    const [hx, hy, hz] = rack.half, fill = RACK_FILL[rack.name] ?? 1, local = (m: Manifold) => inFrame(rack, m);
    const w = (2 * hx - 2) / 3, h = (2 * hy - 2) / 3, zs = [-hz + 0.4, hz - 0.4];
    let filled = 0;
    for (let c = 0; c <= 3; c++) for (const z of zs) kit.put("structure", local(block([-hx + 1 + c * w - 0.3, -hy, z - 0.3], [-hx + 1 + c * w + 0.3, hy, z + 0.3], 0.06)));
    for (let t = 0; t <= 3; t++) {
      const y = -hy + 1 + t * h;
      for (const z of zs) kit.put(t === 3 ? "livery" : "structure", local(block([-hx + 0.6, y - 0.25, z - 0.25], [hx - 0.6, y + 0.25, z + 0.25], 0.04)));
      if (t < 3) for (const z of [-5, 0, 5]) kit.put("iron", local(block([-hx + 0.8, y + 0.2, z - 0.15], [hx - 0.8, y + 0.55, z + 0.15], 0.03)));
      if (t < 3) for (const x of [-hx + 1, hx - 1]) for (const s of [-1, 1]) kit.put("iron", local(bar([x, y + 0.25, s * (hz - 0.4)], [x, y + h - 0.25, -s * (hz - 0.4)], 0.18)));
    }
    kit.put("light", local(block([hx - 1.2, hy - 0.4, hz - 0.65], [hx - 0.8, hy - 0.1, hz - 0.15], 0)));
    for (let t = 0; t < 3; t++) for (let c = 0; c < 3; c++) {
      const x0 = -hx + 1 + c * w + 0.3, y0 = -hy + 1 + t * h + 0.3;
      for (const [cx, cy] of [[1.25, 1.33], [3.55, 1.33], [1.25, 3.51], [3.55, 3.51]] as const) {
        if (filled++ >= Math.round(fill * 36)) continue;
        const can = (z0: number, z1: number, r = 1.08) => Manifold.cylinder(z1 - z0, r, r, 16).translate([x0 + cx, y0 + cy, z0]);
        kit.put("canister", local(can(-7, 7)));
        kit.put("canisterCap", local(can(-7.6, -6.98, 1.14)), local(can(6.98, 7.6, 1.14)));
        for (const z of [-3.5, 3.5]) kit.put("livery", local(can(z - 0.2, z + 0.2, 1.13)));
      }
    }
  }

  // The frost radiators, grooved, their headers along their edges.
  for (const radiator of named("frost-radiator-")) {
    const [rx, ry, rz] = radiator.half, grooves: Manifold[] = [];
    for (let x = -rx + 1.9; x < rx - 1; x += 2.6) for (const s of [-1, 1]) grooves.push(block([x - 0.1, -ry + 0.6, s > 0 ? rz - 0.2 : -rz - 1], [x + 0.1, ry - 0.6, s > 0 ? rz + 1 : -rz + 0.2], 0));
    add(radiator, authoredBox(radiator).subtract(inFrame(radiator, Manifold.union(grooves))), "frost");
    for (const y of [-ry + 0.3, ry - 0.3]) kit.put("steel", inFrame(radiator, Manifold.cylinder(2 * rx - 0.4, rz + 0.25, rz + 0.25, 12, true).rotate([0, 90, 0]).translate([0, y, 0])));
  }
  rigInto(kit, rig);
  kit.flush(assembly, "ice");
}
