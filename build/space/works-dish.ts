// Gantry Works' sun furnace (shared/depot-shape.ts WORKS_DISH), the landmark over the line: a shallow dish of chunky
// hexagonal mirror facets, each tipped to the bowl where it sits, on a channel subframe over twelve radial back trusses
// and their ring girders, a copper box-section rim round them. A quadpod off the bowl holds the convex secondary short
// of the focus; it throws the gathered sun back down the axis into the throat at the vertex, where it glows, and the
// beam house behind carries it down through the yoke's rotary joint into the light pipe. The dish swings on stub
// trunnions in a yoke on the azimuth turret, which slews on its tower, a lattice standing on the keel between the
// furnaces; the light pipe runs down inside the lattice to the splitter, and two light ducts carry it into the hoods.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Mat4, Vec3 } from "../core/types";
import { DISH_SECONDARY, dishSag, dishTruss, QUADPOD, WORKS_DISH, WORKS_FURNACES } from "../../src/shared/depot-shape";
import type { StationBox } from "../../src/shared/station-shape";
import { bar, block, drum } from "./faraday-kit";
import { DEG, hoop, inFrame, type Kit, lathed } from "./depot-kit";
import { gusset, ladder, type Rig, rod, warningPlate } from "../station/rigging";

const { radius: R, focal, hub } = WORKS_DISH;
/** The dish's own axes (its vertex the origin, +y its axis, +x along the trunnions) moved into the Works'. */
const DISH_FRAME = { center: WORKS_DISH.pivot, yaw: WORKS_DISH.yaw, tilt: WORKS_DISH.tilt };
const inDish = (m: Manifold) => inFrame(DISH_FRAME, m.translate([0, WORKS_DISH.throw, 0]));
/** Where a point in the dish's axes lies on its bowl at (x, z), `out` along the surface's normal. */
function onBowl(x: number, z: number, out = 0): Vec3 {
  const n = bowlNormal(x, z);
  return [x + n[0] * out, dishSag(Math.hypot(x, z)) + n[1] * out, z + n[2] * out];
}
function bowlNormal(x: number, z: number): Vec3 {
  const n: Vec3 = [-x / (2 * focal), 1, -z / (2 * focal)], l = Math.hypot(...n);
  return [n[0] / l, n[1] / l, n[2] / l];
}
/** The frame standing at `at` with its +y along `up` (its x as near the dish's x as it can be). */
function standing(at: Vec3, up: Vec3): Mat4 {
  const d = up[0], x0: Vec3 = [1 - d * up[0], -d * up[1], -d * up[2]], l = Math.hypot(...x0), x: Vec3 = [x0[0] / l, x0[1] / l, x0[2] / l];
  const z: Vec3 = [x[1] * up[2] - x[2] * up[1], x[2] * up[0] - x[0] * up[2], x[0] * up[1] - x[1] * up[0]];
  return [...x, 0, ...up, 0, ...z, 0, ...at, 1] as Mat4;
}
/** A polyline of bars through `points`. */
const chain = (points: readonly Vec3[], thickness: number) => points.slice(1).map((p, k) => bar(points[k]!, p, thickness));

/**
 * The dish itself where it rests: the bowl, its back truss and rim, the throat and beam house, its trunnions and the
 * quadpod with the secondary, in the Works' axes. It trims after the sun on its trunnions (shared/station-motion.ts
 * WORKS_MOTION), so it is the motion pack's (depot-works.ts worksMovers), not the Works' root.
 */
export function buildDishBowl(kit: Kit): void {
  const { Manifold } = manifold();

  // The facets: hexagons 8 m across their flats on a triangular lattice, each a chamfered plate tipped to the bowl
  // under its middle, those at the rim cut to it; none at the throat. The quadpod's legs come up through theirs.
  const W = 8, plate = (W - 0.36) / Math.sqrt(3), feet = [[QUADPOD.foot, 0], [-QUADPOD.foot, 0], [0, QUADPOD.foot], [0, -QUADPOD.foot]];
  const rim = Manifold.cylinder(40, R - 0.75, R - 0.75, 128, true).rotate([90, 0, 0]);
  const facets: Manifold[] = [];
  for (let j = -9; j <= 9; j++) for (let i = -10; i <= 10; i++) {
    const x = i * W + j * W / 2, z = j * W * Math.sqrt(3) / 2, r = Math.hypot(x, z);
    if (r < 3 || r - plate * 0.8 > R - 0.75) continue;
    let hex = Manifold.cylinder(0.42, plate, plate - 0.16, 6).rotate([-90, 0, 0]).rotate([0, 30, 0]).translate([0, -0.06, 0]);
    if (r + plate > R - 0.75) hex = hex.translate([x, 0, z]).intersect(rim).translate([-x, 0, -z]);
    facets.push(hex.transform(standing(onBowl(x, z), bowlNormal(x, z))));
  }
  kit.put("mirror", inDish(Manifold.union(facets)));

  // The subframe the facets sit on (channel rings and spokes 0.5 behind the bowl), the twelve radial trusses under it
  // (top and bottom chords, posts and diagonals), ring girders at a third and two thirds out, the rim.
  const spokes = 12, ringAt = [R / 3, 2 * R / 3], back: Manifold[] = [], braces: Manifold[] = [], frame: Manifold[] = [];
  const along = (a: number, r: number, depth: number): Vec3 => {
    const [x, z] = [r * Math.cos(a), r * Math.sin(a)];
    return [x, dishSag(r) - depth, z];
  };
  for (let s = 0; s < spokes; s++) {
    const a = (s + 0.5) * 2 * Math.PI / spokes, steps = 9, r0 = hub + 0.4;
    const top = Array.from({ length: steps + 1 }, (_, k) => along(a, r0 + (R - r0) * k / steps, 0.55));
    const bottom = Array.from({ length: steps + 1 }, (_, k) => { const r = r0 + (R - r0) * k / steps; return along(a, r, dishTruss(r)); });
    back.push(...chain(top, 0.5), ...chain(bottom, 0.62));
    for (let k = 0; k <= steps; k++) {
      braces.push(bar(top[k]!, bottom[k]!, 0.34));
      if (k < steps) braces.push(bar(k % 2 ? top[k]! : bottom[k]!, k % 2 ? bottom[k + 1]! : top[k + 1]!, 0.3));
    }
  }
  for (const r of ringAt) {
    const n = 48, top = Array.from({ length: n + 1 }, (_, k) => along(k * 2 * Math.PI / n, r, 0.55)), low = Array.from({ length: n + 1 }, (_, k) => along(k * 2 * Math.PI / n, r, dishTruss(r)));
    frame.push(...chain(top, 0.46));
    back.push(...chain(low, 0.56));
    for (let k = 0; k < n; k += 2) braces.push(bar(top[k]!, low[k + 1]!, 0.26));
  }
  for (let s = 0; s < spokes * 2; s++) {
    const a = s * Math.PI / spokes;
    frame.push(...chain(Array.from({ length: 7 }, (_, k) => along(a + Math.PI / spokes / 2, hub + 1 + (R - hub - 2) * k / 6, 0.55)), 0.3));
  }
  kit.put("scorched", inDish(Manifold.union(back)));
  kit.put("iron", inDish(Manifold.union([...braces, ...frame])));
  // The rim: a copper box-section ring standing proud of the facets, a lip over their edge, bolted lugs at each spoke.
  const rimRing = lathed([[R - 0.95, dishSag(R) - 2.3], [R + 0.7, dishSag(R) - 2.3], [R + 0.7, dishSag(R) + 0.75], [R - 0.95, dishSag(R) + 0.75]], 96);
  kit.put("copperDark", inDish(rimRing));
  kit.put("iron", inDish(lathed([[R + 0.68, dishSag(R) - 1.1], [R + 1.0, dishSag(R) - 1.1], [R + 1.0, dishSag(R) - 0.2], [R + 0.68, dishSag(R) - 0.2]], 96)));
  kit.put("scorched", inDish(Manifold.union(Array.from({ length: spokes }, (_, s) => {
    const a = (s + 0.5) * 2 * Math.PI / spokes;
    return block([R + 0.6, dishSag(R) - 2.6, -0.7], [R + 1.4, dishSag(R) + 0.5, 0.7], 0.1).rotate([0, -a / DEG, 0]);
  }))));

  // The throat at the vertex, where the secondary's light comes back through the bowl: a brass-ringed glowing iris.
  kit.put("brass", inDish(hoop(2.8, 3.7, -0.3, 0.35, 32)));
  kit.put("sun", inDish(drum(0, 0, 2.82, -0.6, 0.1, 32)));
  // The beam house behind it: a flanged drum along the axis, banded, hatches round it, stub trunnions either side.
  kit.put("copperDark", inDish(lathed([[0, -6.0], [hub - 0.6, -6.0], [hub, -5.4], [hub, -1.4], [hub - 0.4, -0.7], [3.7, -0.7], [3.7, -0.4], [0, -0.4]], 32)));
  kit.put("iron", inDish(hoop(hub - 0.05, hub + 0.3, -4.9, -4.3, 32)), inDish(hoop(hub - 0.05, hub + 0.3, -2.4, -1.8, 32)));
  for (const s of [-1, 1]) {
    kit.put("steel", inDish(Manifold.cylinder(2.6, 0.7, 0.7, 20).rotate([0, 90, 0]).translate([s > 0 ? hub - 0.5 : -hub - 2.1, -WORKS_DISH.throw, 0])));
    kit.put("iron", inDish(block([s * hub - 0.6, -WORKS_DISH.throw - 1.2, -1.4], [s * hub + 0.6, -4.6, 1.4], 0.1).translate([s * 0.2, 0, 0])));
  }

  // The quadpod: four tubes from footings on the back truss through the bowl to the secondary's ring, banded, the
  // secondary a convex mirror facing the bowl in a copper housing finned on its back.
  for (const [fx, fz] of feet) {
    const footing = onBowl(fx!, fz!, -dishTruss(QUADPOD.foot)), head: Vec3 = [Math.sign(fx!) * QUADPOD.head, DISH_SECONDARY - 1.5, Math.sign(fz!) * QUADPOD.head];
    kit.put("scorched", inDish(rod(footing, head, 0.55, 12)));
    kit.put("iron", inDish(block([footing[0] - 1.1, footing[1] - 0.5, footing[2] - 1.1], [footing[0] + 1.1, footing[1] + 0.4, footing[2] + 1.1], 0.1)));
    for (const t of [0.12, 0.5, 0.88]) {
      const p: Vec3 = [footing[0] + (head[0] - footing[0]) * t, footing[1] + (head[1] - footing[1]) * t, footing[2] + (head[2] - footing[2]) * t];
      kit.put("brass", inDish(rod([p[0], p[1] - 0.25, p[2]], [p[0], p[1] + 0.25, p[2]], 0.7, 12)));
    }
  }
  const ring = DISH_SECONDARY - 1.5;
  kit.put("copper", inDish(lathed([[0, ring - 0.4], [QUADPOD.head + 1.0, ring - 0.4], [QUADPOD.head + 1.0, ring + 2.6], [2.6, ring + 3.6], [0, ring + 3.6]], 24)));
  kit.put("mirror", inDish(lathed([[0, ring - 1.2], [2.4, ring - 1.15], [4.0, ring - 0.9], [4.8, ring - 0.6], [4.8, ring - 0.35], [0, ring - 0.35]], 32)));
  for (let k = 0; k < 8; k++) kit.put("copperDark", inDish(block([2.6, ring + 2.6, -0.14], [4.8, ring + 3.9, 0.14], 0).rotate([0, k * 22.5, 0])));
  kit.put("beacon", inDish(drum(0, 0, 0.5, ring + 3.6, ring + 4.2, 12)));
}

/** The dish's tower, turret and yoke, the light's way down to the hoods. Everything into `kit` and `rig` in the Works' axes. */
export function buildDish(kit: Kit, rig: Rig, one: (name: string) => StationBox): void {
  const { Manifold } = manifold();

  // The tower: a lattice tapering from a broad foot on the keel to the turret, four chords with girts and crossed
  // braces in every bay, a gusseted base plate, a ladder up inside it.
  const low = one("dish-tower"), high = one("dish-tower-head"), [tx, , tz] = low.center;
  const foot = low.center[1] - low.half[1], head = high.center[1] + high.half[1], cz = low.half[2] - 0.4, bays = 12;
  const levels = Array.from({ length: bays + 1 }, (_, k): Vec3[] => {
    const y = foot + (head - foot) * k / bays, hx = 6.6 - 3.0 * k / bays;
    return [[tx - hx, y, tz - cz], [tx + hx, y, tz - cz], [tx + hx, y, tz + cz], [tx - hx, y, tz + cz]];
  });
  for (let c = 0; c < 4; c++) kit.put("scorched", ...chain(levels.map(level => level[c]!), 0.8));
  for (let k = 0; k <= bays; k++) for (let c = 0; c < 4; c++) {
    const [a, b] = [levels[k]![c]!, levels[k]![(c + 1) % 4]!];
    kit.put("iron", bar(a, b, 0.42));
    if (k < bays) kit.put("iron", bar(a, levels[k + 1]![(c + 1) % 4]!, 0.3), bar(b, levels[k + 1]![c]!, 0.3));
  }
  kit.put("iron", block([tx - 7.1, foot - 0.3, tz - cz - 0.8], [tx + 7.1, foot + 0.1, tz + cz + 0.8], 0.06));
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)
    kit.put("iron", gusset([tx + dx * 6.6, foot, tz + dz * (cz + 0.42)], [-dx, 0, 0], [0, 1, 0], 1.6, 2.4, 0.16));
  ladder(rig, [tx - 2.4, foot, tz], [tx - 2.4, head, tz], [0, 0, 1], 0.5);
  // The light pipe down its middle from the beam house to the splitter: a glowing core in iron collars, a brass rotary
  // joint where it leaves the turret.
  const splitter = one("beam-splitter"), turret = one("dish-turret"), sTop = splitter.center[1] + splitter.half[1];
  kit.put("sun", drum(tx, tz, 0.55, sTop - 0.2, WORKS_DISH.pivot[1] + 0.6, 16));
  for (let y = sTop + 1.5; y < head - 1; y += 3) kit.put("iron", hoop(0.5, 0.95, y, y + 0.35, 16).translate([tx, 0, tz]));
  // The turret: the slewing ring on the tower's head, the turntable, its drive motors, the yoke's two arms up to the
  // trunnion bearings, and the rotary joint where the light pipe meets the beam house.
  const [, ty] = turret.center, t0 = ty - turret.half[1], t1 = ty + turret.half[1];
  kit.put("iron", block([tx - 4.2, head - 0.3, tz - cz - 0.5], [tx + 4.2, head + 0.1, tz + cz + 0.5], 0.05));
  kit.put("scorched", lathed([[0, t0], [3.6, t0], [3.9, t0 + 0.4], [3.9, t0 + 2.0], [4.0, t0 + 2.1], [4.0, t1 - 0.6], [3.4, t1], [0, t1]], 32).translate([tx, 0, tz]));
  kit.put("brass", hoop(3.85, 4.15, t0 + 2.05, t0 + 2.55, 48).translate([tx, 0, tz]));
  for (const a of [45, 135, 225, 315]) {
    const c = Math.cos(a * DEG), s = Math.sin(a * DEG);
    kit.put("hullLight", drum(tx + 4.3 * c, tz + 4.3 * s, 0.75, t0 + 0.6, t0 + 1.9, 16));
    kit.put("iron", drum(tx + 4.3 * c, tz + 4.3 * s, 0.85, t0 + 1.9, t0 + 2.2, 16), bar([tx + 3.75 * c, t0 + 1.2, tz + 3.75 * s], [tx + 4.0 * c, t0 + 1.2, tz + 4.0 * s], 0.5));
  }
  // The yoke: two arms off the turntable to the trunnion bearings on the pin's line (the pivot's height), a cross plate.
  const yoke = one("dish-yoke"), [, yy] = yoke.center, [yhx] = yoke.half, h: Vec3 = [Math.cos(WORKS_DISH.yaw), 0, -Math.sin(WORKS_DISH.yaw)];
  const pin = WORKS_DISH.pivot[1] - yy, arm = hub + 1.2;
  for (const s of [-1, 1]) {
    const base: Vec3 = [tx + h[0] * s * arm, t1 + 1.0, tz + h[2] * s * arm];
    kit.put("scorched", inFrame(yoke, block([s * arm - 0.75, t1 - yy, -1.6], [s * arm + 0.75, pin + 0.9, 1.6], 0.15)));
    kit.put("brass", inFrame(yoke, block([s * arm - 0.85, pin - 0.95, -1.75], [s * arm + 0.85, pin + 0.95, 1.75], 0.25)));
    kit.put("iron", gusset(base, [-h[0] * s, 0, -h[2] * s], [0, 1, 0], 2.0, 2.8, 0.2));
    warningPlate(rig, [tx + h[0] * s * (arm + 0.76), yy - 0.6, tz + h[2] * s * (arm + 0.76)], [h[0] * s, 0, h[2] * s], 0.6);
  }
  kit.put("scorched", inFrame(yoke, block([-yhx + 0.15, t1 - yy, -1.9], [yhx - 0.15, t1 - yy + 1.0, 1.9], 0.15)));
  kit.put("brass", drum(tx, tz, 0.9, t1 + 1.0, t1 + 2.4, 16));

  // The splitter: a copper beam house wrapping the tower, banded, a sight port lit with the sun inside; its two light
  // ducts down into the hoods' crowns, each a tube with a glowing slot along its top, flanged at both ends.
  kit.put("copperDark", inFrame(splitter, block([-splitter.half[0], -splitter.half[1], -splitter.half[2]], [splitter.half[0], splitter.half[1], splitter.half[2]], splitter.bevel)));
  kit.put("iron", inFrame(splitter, block([-splitter.half[0] - 0.15, -1.2, -splitter.half[2] - 0.15], [splitter.half[0] + 0.15, -0.6, splitter.half[2] + 0.15], 0.1)));
  for (const s of [-1, 1]) kit.put("sun", inFrame(splitter, block([s * splitter.half[0] - 0.08, 0.2, -0.9], [s * splitter.half[0] + 0.08, 1.6, 0.9], 0)));
  for (const z of WORKS_FURNACES) {
    const duct = one(`light-duct-${z}`), L = duct.half[1], r = duct.half[0] - 0.15;
    kit.put("scorched", inFrame(duct, Manifold.cylinder(2 * L, r, r, 20, true).rotate([90, 0, 0])));
    kit.put("sun", inFrame(duct, block([-0.18, -L + 0.8, -r - 0.06], [0.18, L - 0.8, -r + 0.2], 0)));
    for (const y of [-L + 0.3, L - 0.3]) kit.put("iron", inFrame(duct, Manifold.cylinder(0.5, r + 0.3, r + 0.3, 20, true).rotate([90, 0, 0]).translate([0, y, 0])));
  }
}
