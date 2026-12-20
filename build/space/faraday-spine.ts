// Faraday's hub and spine: the despun hub with its six spokes, and below it the spine
// that carries the station's work. The freight yard's racks round the spine's head hold pods for the town and the
// trade; the shipyard's cradle on the north side holds a Pioneer being plated, under work lights; the solar wings turn to
// the sun; the radiators fan out above the shadow shield, pale, warm at their roots; the reactor hangs at the far end.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Part } from "../core/mesh";
import { FARADAY_SHAPE } from "../../src/shared/station-shape";
import { FARADAY_MOTION, FREIGHT_LAMPS, LIFT_POD_Z } from "../../src/shared/station-motion";
import { Assembly, authoredBox, bar, block, DEG, drum, ellipsoid, PAINT } from "./faraday-kit";
import { container } from "./faraday-dock";
import { aroundMap, boxMap } from "./plating";

export function buildSpine(exterior: Assembly, glazing: Assembly): void {
  const { Manifold } = manifold(), shape = FARADAY_SHAPE;
  const lamps: Manifold[] = [], work: Manifold[] = [], heat: Manifold[] = [];

  // The hub: enamel, two terracotta girdles, a row of lit ports between them.
  const hub = ellipsoid(shape.hub, 96), [hx, hy] = shape.hub.half;
  const girdles = Manifold.union([-1, 1].map(s => block([-hx - 1, s * 17 - 1.6, -hx - 1], [hx + 1, s * 17 + 1.6, hx + 1], 0)));
  const [girdle, hubBody] = hub.split(girdles);
  const ports: Manifold[] = [];
  for (const y of [-8, 8]) {
    const r = hx * Math.sqrt(1 - (y / hy) ** 2);
    for (let k = 0; k < 72; k++) {
      const a = k * 5 * DEG;
      if (k % 12 === 6) continue;
      ports.push(block([-0.9, -0.8, -0.6], [-0.35, 0.8, 0.6], 0.03).rotate(0, -a / DEG, 0).translate(r * Math.cos(a), y, r * Math.sin(a)));
    }
  }
  const portSolid = Manifold.union(ports);
  exterior.add("hub", hubBody.subtract(portSolid), PAINT.hull, aroundMap(shape.hub.center, hx));
  exterior.add("hub-girdles", girdle, PAINT.band, aroundMap(shape.hub.center, hx));
  glazing.add("hub-ports", portSolid, PAINT.window);

  // Spokes: enamel lift shafts with a terracotta collar at each end and a lit car window halfway.
  for (const spoke of shape.spokes) {
    const body = authoredBox(spoke), map = boxMap(spoke.center, spoke.yaw);
    const ends = Manifold.union([-1, 1].map(s => block([s * 60 - 2, -10, -10], [s * 60 + 2, 10, 10], 0).rotate(0, spoke.yaw / DEG, 0).translate(spoke.center[0], spoke.center[1], spoke.center[2])));
    const [collar, rest] = body.split(ends);
    exterior.add(`${spoke.name}`, rest, PAINT.hull, map);
    exterior.add(`${spoke.name}-collars`, collar, PAINT.band, map);
    for (const side of [-1, 1]) lamps.push(block([-1.5, -1.2, side * 6 - 0.08], [1.5, 1.2, side * 6 + 0.08], 0.03).rotate(0, spoke.yaw / DEG, 0).translate(spoke.center[0], spoke.center[1], spoke.center[2]));
  }

  // The communications mast: a triangulated truss of three chords, two platforms with their lamps, the arms the two
  // dishes slew on (the dishes and the red warning lamp over the whips are moving parts: faradayMovers), whip antennas.
  const mastBase = shape.mast.center[1] - shape.mast.half[1], chords = [90, 210, 330].map(d => [2.6 * Math.cos(d * DEG), 2.6 * Math.sin(d * DEG)] as const);
  const truss: Manifold[] = [], kit: Manifold[] = [];
  for (const [x, z] of chords) truss.push(bar([x, mastBase - 0.2, z], [x, mastBase + 50, z], 0.5));
  for (let y = mastBase + 2, k = 0; y < mastBase + 48; y += 5, k++)
    for (let c = 0; c < 3; c++) {
      const [x0, z0] = chords[c]!, [x1, z1] = chords[(c + 1) % 3]!;
      truss.push(bar([x0, y, z0], [x1, y + 5, z1], 0.22));
      if (k % 2 === 0) truss.push(bar([x0, y, z0], [x1, y, z1], 0.26));
    }
  for (const y of [mastBase + 20, mastBase + 38]) {
    kit.push(drum(0, 0, 4.4, y - 0.2, y + 0.2, 32).subtract(drum(0, 0, 1.2, y - 1, y + 1, 16)));
    for (let k = 0; k < 8; k++) {
      const a = k * 45 * DEG;
      truss.push(drum(4.1 * Math.cos(a), 4.1 * Math.sin(a), 0.06, y + 0.2, y + 1.3, 6));
      if (k % 2 === 0) lamps.push(block([4.1 * Math.cos(a) - 0.15, y + 1.3, 4.1 * Math.sin(a) - 0.15], [4.1 * Math.cos(a) + 0.15, y + 1.6, 4.1 * Math.sin(a) + 0.15], 0.03));
    }
  }
  for (const { at: y, toward } of FARADAY_MOTION.dishes) {
    const a = toward * DEG, end = FARADAY_MOTION.mount - 0.3;
    truss.push(bar([2.2 * Math.cos(a), y, 2.2 * Math.sin(a)], [end * Math.cos(a), y, end * Math.sin(a)], 0.3));
  }
  for (const [x, z, h] of [[0, 0, 5.2], [1.4, 0.6, 3.4], [-1.2, -0.9, 2.6]] as const) truss.push(bar([x, mastBase + 50, z], [x, mastBase + 50 + h, z], 0.14));
  truss.push(drum(0, 0, 1.4, mastBase + 49.6, mastBase + 50.4, 16));
  exterior.add("mast-truss", Manifold.union(truss), PAINT.rail);
  exterior.add("mast-platforms", Manifold.union(kit), PAINT.hullShade, boxMap(shape.mast.center));

  // The spine: graphite plating with a terracotta ring every 24 m and a lamp at each ring's corners.
  const spine = authoredBox(shape.spine), [sx, sy] = shape.spine.half, top = shape.spine.center[1] + sy;
  const rings = Manifold.union(Array.from({ length: 9 }, (_, k) => block([-sx - 1, top - 12 - k * 24 - 1, -sx - 1], [sx + 1, top - 12 - k * 24 + 1, sx + 1], 0)));
  const [spineRings, spineBody] = spine.split(rings);
  exterior.add("spine", spineBody, PAINT.structure, boxMap(shape.spine.center));
  exterior.add("spine-rings", spineRings, PAINT.band, boxMap(shape.spine.center));
  // The freight lift's rails down the spine's north face from under the neck to the shipyard's boom, and the boom
  // trolley's rails along the boom's top out to the cradle (the lift, its trolley and their pod are faradayMovers).
  const { lift } = FARADAY_MOTION, boom = shape.cradle.find(b => b.name === "cradle-boom")!, boomTop = boom.center[1] + boom.half[1];
  const liftRails: Manifold[] = [];
  for (const x of [-lift.rails, lift.rails]) {
    liftRails.push(block([x - 0.15, lift.bottom - lift.pod[1] - 0.4, lift.face], [x + 0.15, shape.lowerNeck.center[1] - shape.lowerNeck.half[1] + 0.4, -shape.spine.half[2] + 0.05], 0.03));
    liftRails.push(block([x * 0.75 - 0.15, boomTop - 0.05, boom.center[2] - boom.half[2] + 0.4], [x * 0.75 + 0.15, boomTop + 0.2, lift.face - 0.6], 0.03));
  }
  // The lift's buffer stop at the rails' foot, over the boom's root.
  liftRails.push(block([-lift.rails - 0.4, lift.bottom - lift.pod[1] - 0.8, lift.face - 0.05], [lift.rails + 0.4, lift.bottom - lift.pod[1] - 0.3, -shape.spine.half[2] + 0.05], 0.05));
  exterior.add("freight-lift-rails", Manifold.union(liftRails), PAINT.rail);

  // The freight yard: pods racked radially round the spine's head in four colours, a few slots empty.
  const pods: Manifold[][] = [[], [], [], []];
  for (const [n, rack] of shape.racks.entries()) {
    const [cx, cy, cz] = rack.center, [rx, , rz] = rack.half, east = Math.abs(cx) > Math.abs(cz);
    const sign = Math.sign(east ? cx : cz), inner = (east ? Math.abs(cx) - rx : Math.abs(cz) - rz) + 1, outer = inner + 2 * (east ? rx : rz) - 2.4;
    const half = (outer - inner - 0.4) / 4;
    exterior.add(`${rack.name}-frame`, Manifold.union([-1, 1].map(s => block(
      east ? [Math.min(sign * inner, sign * outer) - 0.6, cy - 33.4, cz + s * 11 - 0.4] : [cx + s * 11 - 0.4, cy - 33.2, Math.min(sign * inner, sign * outer) - 0.6],
      east ? [Math.max(sign * inner, sign * outer) + 0.6, cy + 33.4, cz + s * 11 + 0.4] : [cx + s * 11 + 0.4, cy + 33.2, Math.max(sign * inner, sign * outer) + 0.6], 0.1))), PAINT.structure, boxMap(rack.center));
    for (let level = -7; level <= 7; level++) for (let col = -2; col <= 2; col++) for (const end of [0, 1]) {
      if ((level * 7 + col * 3 + end * 5 + n) % 6 === 0) continue;
      const y = cy + level * 4.4, across = col * 4.2, from = inner + end * (2 * half + 0.4), to = from + 2 * half;
      const [x0, x1] = east ? [sign * from, sign * to].sort((p, q) => p - q) : [cx + across - 1.8, cx + across + 1.8];
      const [z0, z1] = east ? [cz + across - 1.8, cz + across + 1.8] : [sign * from, sign * to].sort((p, q) => p - q);
      pods[(level + 2 * col + 3 * end + 99) % 4]!.push(block([x0!, y - 1.8, z0!], [x1!, y + 1.8, z1!], 0.2));
    }
  }
  const podMap = boxMap([0, 0, 0]);
  exterior.add("freight-pods-ochre", Manifold.union(pods[0]!), PAINT.podOchre, podMap);
  exterior.add("freight-pods-rust", Manifold.union(pods[1]!), PAINT.podRust, podMap);
  exterior.add("freight-pods-cream", Manifold.union(pods[2]!), PAINT.podCream, podMap);
  exterior.add("freight-pods-teal", Manifold.union(pods[3]!), PAINT.podTeal, podMap);

  // The shipyard: the cradle's beams with work lights on them, and in it a hull half plated, its ribs bare aft.
  exterior.add("cradle", Manifold.union(shape.cradle.map(authoredBox)), PAINT.structure, boxMap([0, 0, 0]));
  for (const beam of shape.cradle.filter(b => b.name.startsWith("cradle-rail")))
    for (const z of [-20, 0, 20]) {
      const side = -Math.sign(beam.center[0]), inner = beam.center[0] + side * beam.half[0];
      work.push(block([-0.35, -0.35, -0.35], [0.35, 0.35, 0.35], 0.08).translate(inner - side * 0.1, beam.center[1], beam.center[2] + z));
    }
  const ship = shape.cradleHull, [chx, chy, chz] = ship.half;
  const skin = ellipsoid(ship, 48), [skinFore] = skin.split(block([-chx - 1, ship.center[1] - chy - 1, ship.center[2] - 2], [chx + 1, ship.center[1] + chy + 1, ship.center[2] + chz + 1], 0));
  const hollow = ellipsoid({ center: ship.center, half: [chx - 0.4, chy - 0.4, chz - 0.4] }, 48);
  exterior.add("cradle-hull-plated", skinFore.subtract(hollow), PAINT.tank, boxMap(ship.center));
  const ribs: Manifold[] = [];
  for (let k = 1; k <= 6; k++) {
    const z = ship.center[2] - 2 - k * 2.3;
    ribs.push(skin.subtract(hollow).intersect(block([-chx - 1, ship.center[1] - chy - 1, z - 0.3], [chx + 1, ship.center[1] + chy + 1, z + 0.3], 0)));
  }
  ribs.push(skin.intersect(block([-0.4, ship.center[1] - chy - 1, ship.center[2] - chz - 1], [0.4, ship.center[1] - chy + 1.2, ship.center[2] - 2.4], 0)));
  exterior.add("cradle-hull-ribs", Manifold.union(ribs), PAINT.structure, boxMap(ship.center));

  // Solar wings: deep blue cells in a pale frame, on a graphite boom.
  exterior.add("solar-boom", authoredBox(shape.solarBoom), PAINT.structure, boxMap(shape.solarBoom.center));
  for (const wing of shape.solarWings) {
    const panel = authoredBox(wing), [wx, , wz] = wing.half, lines: Manifold[] = [];
    for (let k = 1; k < 12; k++) lines.push(block([-wx + k * 2 * wx / 12 - 0.15, 0.2, -wz + 0.5], [-wx + k * 2 * wx / 12 + 0.15, 0.44, wz - 0.5], 0));
    for (const side of [-1, 1]) lines.push(block([-wx + 0.3, 0.2, side * (wz - 0.8) - 0.3], [wx - 0.3, 0.44, side * (wz - 0.8) + 0.3], 0), block([side * (wx - 0.8) - 0.3, 0.2, -wz + 0.3], [side * (wx - 0.8) + 0.3, 0.44, wz - 0.3], 0));
    lines.push(block([-wx + 0.3, 0.2, -0.2], [wx - 0.3, 0.44, 0.2], 0));
    const grid = Manifold.union(lines).rotate(wing.tilt / DEG, 0, 0).translate(wing.center[0], wing.center[1], wing.center[2]);
    exterior.add(`${wing.name}`, panel.subtract(grid), PAINT.solar);
    exterior.add(`${wing.name}-frame`, panel.intersect(grid), PAINT.mullion);
  }

  // Radiators: pale fins ribbed across, a coolant manifold at the root glowing warm.
  for (const fin of shape.radiators) {
    const [fx, fy, fz] = fin.half, place = (m: Manifold) => m.rotate(0, fin.yaw / DEG, 0).translate(fin.center[0], fin.center[1], fin.center[2]);
    const ribs: Manifold[] = [];
    for (let k = -5; k <= 5; k++) ribs.push(block([-fx + 4.7, k * fy / 6 - 0.25, -fz - 0.25], [fx - 0.6, k * fy / 6 + 0.25, fz + 0.25], 0.05));
    exterior.add(fin.name, place(block([-fx, -fy, -fz], [fx, fy, fz], fin.bevel).subtract(block([-fx - 1, -fy - 1, -fz - 1], [-fx + 3.2, fy + 1, fz + 1], 0))), PAINT.radiator, boxMap(fin.center, fin.yaw));
    exterior.add(`${fin.name}-ribs`, place(Manifold.union(ribs)), PAINT.radiator, boxMap(fin.center, fin.yaw));
    exterior.add(`${fin.name}-manifold`, place(block([-fx + 0.05, -fy + 0.4, -fz - 0.25], [-fx + 3.4, fy - 0.4, fz + 0.25], 0.08)), PAINT.structure, boxMap(fin.center, fin.yaw));
    heat.push(place(block([-fx + 3.5, -fy + 1, -fz - 0.05], [-fx + 4.5, fy - 1, fz + 0.05], 0)));
  }

  // The shadow shield and the reactor: a terracotta disc, and the cream vessel under it banded and lamped.
  exterior.add("shadow-shield", authoredBox(shape.shield), PAINT.band, boxMap(shape.shield.center));
  const reactor = ellipsoid(shape.reactor, 64), [rx, ry] = shape.reactor.half, rc = shape.reactor.center;
  const bands = Manifold.union([-0.4, 0, 0.4].map(f => block([-rx - 1, rc[1] + f * ry - 1.2, -rx - 1], [rx + 1, rc[1] + f * ry + 1.2, rx + 1], 0)));
  const reactorLamps = Manifold.union(Array.from({ length: 8 }, (_, k) => {
    const a = k * 45 * DEG, r = rx * Math.sqrt(1 - 0.2 ** 2);
    return block([-0.6, -0.4, -0.4], [-0.12, 0.4, 0.4], 0.05).rotate(0, -a / DEG, 0).translate(r * Math.cos(a), rc[1] + 0.2 * ry, r * Math.sin(a));
  }));
  const [reactorBands, reactorBody] = reactor.subtract(reactorLamps).split(bands);
  exterior.add("reactor", reactorBody, PAINT.tank, aroundMap(rc, rx));
  exterior.add("reactor-bands", reactorBands, PAINT.band, aroundMap(rc, rx));
  lamps.push(reactorLamps);

  // Tanks with terracotta straps.
  for (const tank of shape.tanks) {
    const body = ellipsoid(tank, 48), straps = Manifold.union([-0.45, 0.45].map(f => block([tank.center[0] - 9, tank.center[1] + f * tank.half[1] - 0.5, tank.center[2] - 9], [tank.center[0] + 9, tank.center[1] + f * tank.half[1] + 0.5, tank.center[2] + 9], 0)));
    const [strap, rest] = body.split(straps);
    exterior.add(tank.name, rest, PAINT.tank, aroundMap(tank.center, tank.half[0]));
    exterior.add(`${tank.name}-straps`, strap, PAINT.band, aroundMap(tank.center, tank.half[0]));
  }
  glazing.add("spine-lamps", Manifold.union(lamps), PAINT.signal);
  glazing.add("cradle-work-lights", Manifold.union(work), PAINT.work);
  glazing.add("radiator-heat", Manifold.union(heat), PAINT.heat);
}

/**
 * Faraday's moving parts where they rest (shared/station-motion.ts FARADAY_MOTION), each its own motion root: the
 * mast's dishes on their gimbals with their feeds, the red warning lamp, and the freight lift's carriage, the boom's
 * trolley and the pod they hand between them.
 */
export function faradayMovers(): { id: string; parts: Part[] }[] {
  const { Manifold } = manifold(), { lift, trolley, mount } = FARADAY_MOTION, movers: { id: string; parts: Part[] }[] = [];
  const build = (id: string, fill: (a: Assembly) => void) => { const a = new Assembly(); fill(a); a.check(); movers.push({ id, parts: a.parts }); };
  FARADAY_MOTION.dishes.forEach(({ at: y, toward }, k) => build(`faraday:mast-dish-${k}`, a => {
    const t = toward * DEG, out = (r: number, dy = 0): [number, number, number] => [r * Math.cos(t), y + dy, r * Math.sin(t)];
    // The cup's vertex sits on the gimbal at the arm's end; its feed stands out on the axis.
    const cup = ellipsoid({ center: [0, 0, 0], half: [2.6, 2.6, 1.1] }, 32).subtract(ellipsoid({ center: [0, 0, 0.35], half: [2.4, 2.4, 1] }, 32))
      .intersect(block([-3, -3, -2], [3, 3, 0.2], 0));
    a.add(`mast-dish-${k}`, cup.rotate(0, 90 - toward, 0).translate(...out(mount + 1.1)), PAINT.mullion);
    a.add(`mast-dish-${k}-feed`, Manifold.union([bar(out(mount + 1.1), out(mount + 2.3), 0.08), bar(out(mount - 0.35), out(mount + 0.1), 0.34)]), PAINT.rail);
    const [gx, , gz] = out(mount);
    a.add(`mast-dish-${k}-gimbal`, drum(gx, gz, 0.32, y - 0.55, y + 0.55, 12), PAINT.brass);
  }));
  const lampY = FARADAY_MOTION.warning[1];
  build("faraday:warning-lamp", a => a.add("mast-warning-light", drum(0, 0, 0.35, lampY - 0.3, lampY + 0.3, 12), PAINT.beacon));
  // The lift's carriage: an ochre back plate on shoes round the rails, its arms either side of the pod, a lamp on top.
  build("faraday:lift", a => {
    const { face, top, rails, pod } = lift, back = face - 0.35, high = pod[1] + 0.1;
    a.add("lift-carriage", Manifold.union([
      block([-rails - 0.4, top - high, back], [rails + 0.4, top + high, face - 0.05], 0.06),
      ...[-1, 1].map(s => {
        const [x0, x1] = s > 0 ? [pod[0] + 0.05, pod[0] + 0.3] : [-pod[0] - 0.3, -pod[0] - 0.05];
        return block([x0, top - 0.45, LIFT_POD_Z - pod[2] + 0.2], [x1, top + 0.45, back + 0.05], 0.04);
      }),
    ]), PAINT.stripe);
    a.add("lift-shoes", Manifold.union([-1, 1].flatMap(s => [-1, 1].map(e => block([s * rails - 0.3, top + e * (pod[1] - 0.2) - 0.25, face - 0.1], [s * rails + 0.3, top + e * (pod[1] - 0.2) + 0.25, face + 0.12], 0.04)))), PAINT.rail);
    const [, ly, lz] = FREIGHT_LAMPS.lift;
    a.add("lift-lamp", block([-0.25, ly - 0.4, lz - 0.15], [0.25, ly - 0.1, lz + 0.15], 0.04), PAINT.rail);
  });
  // The boom's trolley: an ochre deck on four wheels riding the boom's rails, where the lift sets the pod down, its
  // lamp on the deck's outer end.
  build("faraday:trolley", a => {
    const { deck } = trolley, { pod, rails } = lift, [, ly, lz] = FREIGHT_LAMPS.trolley, wheel = rails * 0.75;
    a.add("boom-trolley", block([-pod[0] - 0.3, deck - 0.3, LIFT_POD_Z - pod[2] - 0.9], [pod[0] + 0.3, deck, LIFT_POD_Z + pod[2]], 0.06), PAINT.stripe);
    a.add("boom-trolley-wheels", Manifold.union([-1, 1].flatMap(s => [-1, 1].map(e => block([s * wheel - 0.12, deck - 0.8, LIFT_POD_Z + e * (pod[2] - 0.4) - 0.25], [s * wheel + 0.12, deck - 0.28, LIFT_POD_Z + e * (pod[2] - 0.4) + 0.25], 0.08)))), PAINT.rail);
    a.add("boom-trolley-lamp", block([-0.25, deck - 0.05, lz - 0.15], [0.25, ly - 0.1, lz + 0.15], 0.04), PAINT.rail);
  });
  build("faraday:pod", a => {
    const { top, pod } = lift, hardware: Manifold[] = [], at = (m: Manifold) => m.translate(0, top, LIFT_POD_Z);
    a.add("freight-pod", at(container([-pod[0], -pod[1], -pod[2]], [pod[0], pod[1], pod[2]], hardware)), PAINT.podOchre, boxMap([0, top, LIFT_POD_Z]));
    a.add("freight-pod-hardware", at(Manifold.union(hardware)), PAINT.rail);
  });
  return movers;
}
