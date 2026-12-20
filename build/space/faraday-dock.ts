// Faraday's docking deck: the despun hub's top, where the neighbourhood's ships come in
// nose down onto eight collars. Each collar has its landing circle, a ring of lamps on its lip and a lit line in from
// the deck's edge; hatches, freight waiting for the next ship out, rails and lamp posts at a person's size round them,
// the dockmaster's cupola by the mast, three ships docked and two freighters holding in the queue off the north arc.
import type { Manifold } from "manifold-3d";
import type { StationBox, StationEllipsoid } from "../../src/shared/station-shape";
import { manifold } from "../core/manifold";
import { DOCK_DECK_TOP, FARADAY_SHAPE } from "../../src/shared/station-shape";
import { type Assembly, authoredBox, bar, block, DEG, drum, ellipsoid, PAINT, torus } from "./faraday-kit";
import { boxMap, ringMap, ringPeriods } from "./plating";

const TOP = DOCK_DECK_TOP;
/** The deck's flat top runs to its chamfer, `FLAT` out from the axis each way. */
const FLAT = FARADAY_SHAPE.dockDeck.half[0] - FARADAY_SHAPE.dockDeck.bevel;

export function buildDock(exterior: Assembly, glazing: Assembly): void {
  const { Manifold } = manifold(), shape = FARADAY_SHAPE, deck = shape.dockDeck, flatMap = boxMap([0, 0, 0]);
  // The slab: enamel sides with a terracotta band round them, its top a walkway of deck plating inside a margin.
  const slab = authoredBox(deck);
  const walk = block([-FLAT + 1.5, TOP - 0.06, -FLAT + 1.5], [FLAT - 1.5, TOP + 0.5, FLAT - 1.5], 0);
  const band = block([-deck.half[0] - 1, TOP - 9.5, -deck.half[2] - 1], [deck.half[0] + 1, TOP - 7.5, deck.half[2] + 1], 0);
  const [walkway, rest] = slab.split(walk), [banded, plain] = rest.split(band);
  exterior.add("dock-slab", plain, PAINT.hull, flatMap);
  exterior.add("dock-band", banded, PAINT.band, flatMap);
  exterior.add("dock-walkway", walkway, PAINT.deck, flatMap);
  exterior.add("dock-necks", Manifold.union([authoredBox(shape.upperNeck), authoredBox(shape.lowerNeck)]), PAINT.band, flatMap);

  const lamps: Manifold[] = [], stripes: Manifold[][] = [[], []], fittings: Manifold[] = [], rails: Manifold[] = [], relief: Manifold[] = [];
  for (const collar of shape.collars) {
    const [cx, , cz] = collar.center, a = Math.atan2(cz, cx), out: [number, number] = [Math.cos(a), Math.sin(a)];
    // The docking ring: a slim terracotta tube, a brass lip on top, a lit inner ring, four clamp arms with a lamp each.
    exterior.add(collar.name, torus(collar, 24), PAINT.band, ringMap(collar.center, collar.radius, collar.tube), ringPeriods(collar.radius, collar.tube));
    const lipY = collar.center[1] + collar.tube * 0.8;
    exterior.add(`${collar.name}-lip`, drum(cx, cz, collar.radius + 0.55, lipY, lipY + 0.3, 48).subtract(drum(cx, cz, collar.radius - 0.55, lipY - 1, lipY + 1, 48)), PAINT.brass);
    glazing.add(`${collar.name}-inner`, drum(cx, cz, collar.radius - collar.tube + 0.05, collar.center[1] - 0.15, collar.center[1] + 0.15, 48)
      .subtract(drum(cx, cz, collar.radius - collar.tube - 0.25, collar.center[1] - 1, collar.center[1] + 1, 48)), PAINT.collarLight);
    const clamps: Manifold[] = [];
    for (let c = 0; c < 4; c++) {
      const ca = a + (c * 90 + 45) * DEG, r0 = collar.radius + collar.tube - 0.3, r1 = collar.radius + 2.6;
      clamps.push(bar([cx + r0 * Math.cos(ca), collar.center[1] + 0.4, cz + r0 * Math.sin(ca)], [cx + r1 * Math.cos(ca), TOP + 0.3, cz + r1 * Math.sin(ca)], 0.7));
      const lx = cx + (r1 - 0.2) * Math.cos(ca), lz = cz + (r1 - 0.2) * Math.sin(ca);
      lamps.push(block([lx - 0.25, TOP + 0.45, lz - 0.25], [lx + 0.25, TOP + 0.85, lz + 0.25], 0.05));
    }
    exterior.add(`${collar.name}-clamps`, Manifold.union(clamps), PAINT.rail);
    // The pedestal, and the landing circle round it in alternating ochre and graphite.
    fittings.push(drum(cx, cz, collar.radius + 3, TOP - 0.2, TOP + 0.45, 48));
    for (let s = 0; s < 16; s++) {
      const from = s * 22.5 * DEG, sector = Manifold.extrude([[[0, 0], [16 * Math.cos(from), 16 * Math.sin(from)], [16 * Math.cos(from + 22.5 * DEG), 16 * Math.sin(from + 22.5 * DEG)]]], 0.08)
        .rotate(90, 0, 0).translate(cx, TOP + 0.06, cz);
      stripes[s % 2]!.push(drum(cx, cz, collar.radius + 4.4, TOP - 0.02, TOP + 0.06, 48).subtract(drum(cx, cz, collar.radius + 3.4, TOP - 0.1, TOP + 0.1, 48)).intersect(sector)
        .intersect(block([-FLAT + 0.8, TOP - 1, -FLAT + 0.8], [FLAT - 0.8, TOP + 1, FLAT - 0.8], 0)));
    }
    // The landing line: an ochre strip in from the circle toward the mast, a bollard lamp every 3 m along it.
    const r0 = Math.hypot(cx, cz) - collar.radius - 4.6, r1 = 22;
    stripes[0]!.push(bar([r0 * out[0], TOP + 0.02, r0 * out[1]], [r1 * out[0], TOP + 0.02, r1 * out[1]], 0.5).intersect(block([-60, TOP - 0.02, -60], [60, TOP + 0.06, 60], 0)));
    for (let r = r0 - 1.5; r > r1; r -= 3) {
      const bx = r * out[0] + 0.9 * -out[1], bz = r * out[1] + 0.9 * out[0];
      rails.push(drum(bx, bz, 0.16, TOP - 0.1, TOP + 0.6, 12));
      lamps.push(drum(bx, bz, 0.2, TOP + 0.6, TOP + 0.85, 12));
    }
    // A service hatch beside each collar and a lamp post on its outer side.
    const side: [number, number] = [-out[1], out[0]], h = Math.hypot(cx, cz) - 2;
    const hx = h * out[0] + side[0] * 15, hz = h * out[1] + side[1] * 15;
    fittings.push(block([hx - 1.8, TOP - 0.1, hz - 1.8], [hx + 1.8, TOP + 0.22, hz + 1.8], 0.06));
    fittings.push(block([hx - 1.4, TOP - 0.1, hz - 1.4], [hx + 1.4, TOP + 0.34, hz + 1.4], 0.05));
    const px = (FLAT - 1.2) * out[0] / Math.max(Math.abs(out[0]), Math.abs(out[1])), pz = (FLAT - 1.2) * out[1] / Math.max(Math.abs(out[0]), Math.abs(out[1]));
    rails.push(block([px - 0.1, TOP - 0.1, pz - 0.1], [px + 0.1, TOP + 2.7, pz + 0.1], 0.02));
    lamps.push(block([px - 0.3, TOP + 2.7, pz - 0.3], [px + 0.3, TOP + 3.0, pz + 0.3], 0.05));
  }
  exterior.add("dock-stripes-ochre", Manifold.union(stripes[0]!), PAINT.stripe);
  exterior.add("dock-stripes-dark", Manifold.union(stripes[1]!), PAINT.rail);

  // The rail round the walkway: posts every 2.5 m, a top rail and a knee rail.
  const edge = FLAT - 0.6;
  for (const [ax, az] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
    const along: [number, number] = [-az, ax];
    for (let s = -edge; s <= edge + 1e-6; s += 2.5) {
      const x = ax * edge + along[0] * s, z = az * edge + along[1] * s;
      rails.push(block([x - 0.06, TOP - 0.1, z - 0.06], [x + 0.06, TOP + 1.1, z + 0.06], 0.01));
    }
    for (const y of [0.55, 1.1]) rails.push(bar([ax * edge - along[0] * edge, TOP + y, az * edge - along[1] * edge], [ax * edge + along[0] * edge, TOP + y, az * edge + along[1] * edge], 0.09));
  }
  exterior.add("dock-rails", Manifold.union(rails), PAINT.rail);

  // A hazard band inside the rail, ochre and graphite blocks, all the way round.
  const hazard: Manifold[][] = [[], []];
  for (const [ax, az] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
    const along: [number, number] = [-az, ax];
    for (let s = -edge + 3.5, k = 0; s < edge - 3.5; s += 2, k++) {
      const c: [number, number] = [ax * (edge - 1.8) + along[0] * (s + 1), az * (edge - 1.8) + along[1] * (s + 1)];
      const half: [number, number] = [Math.abs(ax) * 0.6 + Math.abs(along[0]) * 0.98, Math.abs(az) * 0.6 + Math.abs(along[1]) * 0.98];
      hazard[k % 2]!.push(block([c[0] - half[0], TOP - 0.03, c[1] - half[1]], [c[0] + half[0], TOP + 0.05, c[1] + half[1]], 0));
    }
  }
  exterior.add("dock-hazard-ochre", Manifold.union(hazard[0]!), PAINT.stripe);
  exterior.add("dock-hazard-dark", Manifold.union(hazard[1]!), PAINT.rail);
  // Service trenches between the collars: grated covers with the fuel and coolant lines running beside them.
  const grates: Manifold[] = [], pipes: Manifold[] = [];
  for (const degrees of [0, 90, 135, 315]) {
    const d: [number, number] = [Math.cos(degrees * DEG), Math.sin(degrees * DEG)], n: [number, number] = [-d[1], d[0]];
    const p0 = (r: number, off: number): [number, number, number] => [r * d[0] + off * n[0], 0, r * d[1] + off * n[1]];
    const [a0, a1] = [p0(13, 0), p0(46, 0)];
    grates.push(bar([a0[0], TOP + 0.02, a0[2]], [a1[0], TOP + 0.02, a1[2]], 2.4).intersect(block([-60, TOP - 0.04, -60], [60, TOP + 0.09, 60], 0)));
    for (let r = 14; r < 46; r += 1.1) {
      const [b0, b1] = [p0(r, -1.1), p0(r, 1.1)];
      relief.push(bar([b0[0], TOP + 0.12, b0[2]], [b1[0], TOP + 0.12, b1[2]], 0.12));
    }
    for (const off of [1.8, 2.5]) {
      const [c0, c1] = [p0(14, off), p0(45, off)];
      pipes.push(bar([c0[0], TOP + 0.45, c0[2]], [c1[0], TOP + 0.45, c1[2]], 0.42));
      for (let r = 15; r < 45; r += 5) { const b = p0(r, off); pipes.push(block([b[0] - 0.25, TOP - 0.05, b[2] - 0.25], [b[0] + 0.25, TOP + 0.4, b[2] + 0.25], 0.04)); }
    }
  }
  exterior.add("dock-trench-grates", Manifold.union(grates), PAINT.rail);
  exterior.add("dock-service-lines", Manifold.union(pipes), PAINT.cellLine);

  // Floodlight masts at the deck's corners, their heads turned in over the collars.
  const masts: Manifold[] = [];
  for (const light of shape.floodlights) {
    const [lx, ly, lz] = light.center, base = ly - light.half[1], toward = Math.atan2(-lz, -lx);
    masts.push(drum(lx, lz, 0.35, base - 0.1, base + 11.2, 12), drum(lx, lz, 0.9, base - 0.1, base + 0.5, 16));
    masts.push(block([-0.6, -0.5, -1.1], [0.4, 0.5, 1.1], 0.08).rotate(0, 0, -25).rotate(0, -toward / DEG, 0).translate(lx, base + 11.3, lz));
    lamps.push(block([0.38, -0.4, -0.9], [0.5, 0.4, 0.9], 0.03).rotate(0, 0, -25).rotate(0, -toward / DEG, 0).translate(lx, base + 11.3, lz));
  }
  exterior.add("dock-floodlights", Manifold.union(masts), PAINT.rail);

  // The gantry crane over the freight at 180°: graphite legs, ochre beams, a trolley and a pod on its hook.
  const g = shape.deckGantry, [gx, gy, gz] = g.center, top = gy + g.half[1] - 0.6, legs: Manifold[] = [], beams: Manifold[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(bar([gx + sx * 4.5, TOP - 0.1, gz + sz * 6.6], [gx + sx * 4.5, top, gz + sz * 6.6], 0.6));
  for (const sx of [-1, 1]) beams.push(bar([gx + sx * 4.5, top, gz - 7], [gx + sx * 4.5, top, gz + 7], 0.8));
  for (const sz of [-1, 1]) beams.push(bar([gx - 5, top - 0.2, gz + sz * 6.6], [gx + 5, top - 0.2, gz + sz * 6.6], 0.5));
  beams.push(block([gx - 4.9, top - 0.9, gz - 1.2], [gx + 4.9, top - 0.3, gz + 1.2], 0.08));
  legs.push(bar([gx, top - 0.9, gz], [gx, TOP + 12.2, gz], 0.08), block([gx - 0.5, TOP + 11.5, gz - 0.5], [gx + 0.5, TOP + 12.2, gz + 0.5], 0.05));
  exterior.add("dock-gantry-legs", Manifold.union(legs), PAINT.rail);
  exterior.add("dock-gantry-beams", Manifold.union(beams), PAINT.stripe);
  const loadHardware: Manifold[] = [];
  const load = container([-5.4, -1.7, -1.7], [5.4, 1.7, 1.7], loadHardware);
  exterior.add("dock-gantry-load", load.rotate(0, 90, 0).translate(gx, TOP + 9.7, gz), PAINT.podCream, flatMap);
  exterior.add("dock-gantry-load-hardware", Manifold.union(loadHardware).rotate(0, 90, 0).translate(gx, TOP + 9.7, gz), PAINT.rail);

  // At this berth (collar 0), a fuel trolley on the deck with its hose run out to the hydrant.
  const c0 = shape.collars[0]!, out0 = Math.atan2(c0.center[2], c0.center[0]), tx = c0.center[0] - 12 * Math.cos(out0) + 6 * Math.sin(out0), tz = c0.center[2] - 12 * Math.sin(out0) - 6 * Math.cos(out0);
  const trolley = Manifold.union([
    block([tx - 1.3, TOP + 0.35, tz - 0.8], [tx + 1.3, TOP + 0.9, tz + 0.8], 0.06),
    drum(tx, tz, 0.6, TOP + 0.9, TOP + 1.9, 16),
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => drum(tx + sx! * 0.9, tz + sz! * 0.75, 0.3, TOP - 0.05, TOP + 0.4, 12)),
  ]);
  exterior.add("dock-fuel-trolley", trolley, PAINT.band, flatMap);
  const hydrant: [number, number] = [tx - 3.5, tz + 2.5];
  // The hose sags from the hydrant to the trolley, and from the trolley to a coupling on the collar's pedestal rim.
  const rim: [number, number] = [c0.center[0] - (c0.radius + 2.6) * Math.cos(out0 - 0.35), c0.center[2] - (c0.radius + 2.6) * Math.sin(out0 - 0.35)];
  const sag = (a: [number, number, number], b: [number, number, number], drop: number): Manifold[] => {
    const mid: [number, number, number] = [(a[0] + b[0]) / 2, Math.max(TOP + 0.12, (a[1] + b[1]) / 2 - drop), (a[2] + b[2]) / 2];
    return [bar(a, mid, 0.18), bar(mid, b, 0.18), drum(mid[0], mid[2], 0.09, mid[1] - 0.09, mid[1] + 0.09, 8)];
  };
  exterior.add("dock-fuel-hose", Manifold.union([
    drum(hydrant[0], hydrant[1], 0.35, TOP - 0.1, TOP + 0.9, 12),
    ...sag([hydrant[0], TOP + 0.6, hydrant[1]], [tx - 1.2, TOP + 0.6, tz + 0.4], 0.35),
    ...sag([tx + 1.2, TOP + 0.6, tz], [rim[0], TOP + 0.75, rim[1]], 0.3),
    block([rim[0] - 0.3, TOP + 0.4, rim[1] - 0.3], [rim[0] + 0.3, TOP + 0.95, rim[1] + 0.3], 0.05),
  ]), PAINT.rubber);

  // The traffic-control island between two collars: a raised plinth, its booth lit, a signal mast.
  const [ix, iz] = [-21.2, -21.2];
  exterior.add("dock-island", Manifold.union([
    block([ix - 4, TOP - 0.1, iz - 2.6], [ix + 4, TOP + 0.9, iz + 2.6], 0.2),
    block([ix - 1.6, TOP + 0.9, iz - 1.3], [ix + 1.6, TOP + 2.8, iz + 1.3], 0.15),
  ]), PAINT.band, flatMap);
  glazing.add("dock-island-booth", block([ix - 1.65, TOP + 1.8, iz - 1.35], [ix + 1.65, TOP + 2.4, iz + 1.35], 0), PAINT.bay);
  exterior.add("dock-fittings", Manifold.union([...fittings, ...relief]), PAINT.hullShade, flatMap);

  // The dockmaster's cupola: a drum with a lit window band under a glass dome.
  const cup = shape.cupola, [ux, , uz] = cup.center, base = cup.center[1] - cup.half[1];
  exterior.add("dock-cupola", drum(ux, uz, 6.5, base, base + 3.6, 48).add(drum(ux, uz, 6.8, base + 5.6, base + 6.4, 48)), PAINT.hull, boxMap(cup.center));
  glazing.add("dock-cupola-band", drum(ux, uz, 6.3, base + 3.5, base + 5.7, 48), PAINT.bay);
  exterior.add("dock-cupola-dome", ellipsoid({ center: [ux, base + 6.3, uz], half: [6.2, 4.4, 6.2] }, 48).subtract(block([ux - 9, base + 1, uz - 9], [ux + 9, base + 6.3, uz + 9], 0)), PAINT.glass);

  // Freight waiting on the deck, two pods high and two across in each stack.
  const pods: Manifold[][] = [[], [], []];
  const hardware: Manifold[] = [];
  for (const [n, stack] of shape.deckCargo.entries()) cargoStack(stack, hardware).forEach((pod, i) => pods[(n + i) % 3]!.push(pod));
  exterior.add("dock-pods-ochre", Manifold.union(pods[0]!), PAINT.podOchre, flatMap);
  exterior.add("dock-pods-teal", Manifold.union(pods[1]!), PAINT.podTeal, flatMap);
  exterior.add("dock-pods-rust", Manifold.union(pods[2]!), PAINT.podRust, flatMap);
  exterior.add("dock-pod-hardware", Manifold.union(hardware), PAINT.rail);

  const running: Manifold[] = [];
  for (const ship of shape.traffic) buildTraffic(exterior, glazing, ship, running);
  glazing.add("dock-running-lights", Manifold.union(running), PAINT.signal);
  glazing.add("dock-lights", Manifold.union(lamps), PAINT.light);
}

/**
 * A freight container from `min` to `max` (its length along x): corrugated sides, corner castings and a door end with
 * its locking bars. The shell is returned; castings and bars go to `hardware`.
 */
export function container(min: [number, number, number], max: [number, number, number], hardware: Manifold[]): Manifold {
  const { Manifold } = manifold(), parts = [block(min, max, 0.08)];
  for (let x = min[0] + 0.5; x < max[0] - 0.4; x += 0.45)
    for (const z of [min[2] - 0.05, max[2] - 0.01]) parts.push(block([x - 0.06, min[1] + 0.2, z], [x + 0.06, max[1] - 0.2, z + 0.06], 0));
  for (const x of [min[0] - 0.03, max[0] - 0.25]) for (const y of [min[1] - 0.02, max[1] - 0.26]) for (const z of [min[2] - 0.02, max[2] - 0.26])
    hardware.push(block([x, y, z], [x + 0.28, y + 0.28, z + 0.28], 0.03));
  for (const z of [0.3, 0.42, 0.58, 0.7]) {
    const at = min[2] + (max[2] - min[2]) * z;
    hardware.push(block([max[0] - 0.01, min[1] + 0.3, at - 0.04], [max[0] + 0.05, max[1] - 0.3, at + 0.04], 0));
  }
  return Manifold.union(parts);
}

/** Four containers in a deck cargo stack's box, two high and two across, a strap over the top pair. */
function cargoStack(stack: StationBox, hardware: Manifold[]): Manifold[] {
  const [hx, hy, hz] = stack.half, out: Manifold[] = [], local: Manifold[] = [];
  const place = (m: Manifold) => m.rotate(0, stack.yaw / DEG, 0).translate(stack.center[0], stack.center[1], stack.center[2]);
  for (const level of [0, 1]) for (const across of [0, 1]) {
    const y0 = -hy + level * hy + 0.05, z0 = -hz + across * hz + 0.15;
    out.push(place(container([-hx + 0.25, y0, z0], [hx - 0.25, y0 + hy - 0.12, z0 + hz - 0.32], local)));
  }
  for (const x of [-hx * 0.4, hx * 0.4]) local.push(block([x - 0.15, hy - 0.08, -hz + 0.2], [x + 0.15, hy - 0.03, hz - 0.2], 0));
  hardware.push(...local.map(place));
  return out;
}

/**
 * A ship inside its traffic ellipsoid, its body a slimmer hull inside so fins, canopy and pods stand off it. A docked
 * lighter stands nose down on its collar: cream with a terracotta girdle, three fins at its tail, a lit band of cabin
 * windows and its bell glowing. A queued freighter lies along its yaw: pods on its flanks, a glazed canopy at the bow,
 * a dorsal fin and twin lit bells at the stern, running lamps on its beam.
 */
function buildTraffic(exterior: Assembly, glazing: Assembly, ship: StationEllipsoid, lamps: Manifold[]): void {
  const { Manifold } = manifold(), [hx, hy, hz] = ship.half, upright = hy > hz;
  const place = (m: Manifold) => m.rotate(0, ship.yaw / DEG, 0).translate(ship.center[0], ship.center[1], ship.center[2]);
  const map = boxMap(ship.center, ship.yaw), lit: Manifold[] = [], fins: Manifold[] = [];
  if (upright) {
    const [bx, by] = [hx * 0.64, hy * 0.96];
    const body = ellipsoid({ center: [0, 0, 0], half: [bx, by, bx] }, 40);
    const [band, hull] = body.split(block([-hx, -hy * 0.12, -hx], [hx, hy * 0.06, hx], 0));
    exterior.add(`${ship.name}-hull`, place(hull), PAINT.tank, map);
    exterior.add(`${ship.name}-girdle`, place(band), PAINT.band, map);
    for (let f = 0; f < 3; f++) {
      const a = f * 120 * DEG, reach = hx * 0.92 * Math.sqrt(1 - 0.7 ** 2);
      fins.push(manifold().CrossSection.ofPolygons([[[0, hy * 0.35], [reach, hy * 0.55], [reach, hy * 0.68], [0, hy * 0.8]]]).extrude(0.3).translate(0, 0, -0.15).rotate(0, -a / DEG, 0));
    }
    for (let k = 0; k < 12; k++) {
      const a = k * 30 * DEG, r = bx * Math.sqrt(1 - 0.4 ** 2) - 0.15;
      lit.push(block([-0.4, -0.35, -0.12], [0.4, 0.35, 0.12], 0.04).rotate(0, -a / DEG + 90, 0).translate(r * Math.cos(a), -hy * 0.4, r * Math.sin(a)));
    }
    lit.push(drum(0, 0, bx * 0.4, by * 0.9, by * 0.93, 24));
  } else {
    const [bx, by, bz] = [hx * 0.68, hy * 0.68, hz * 0.95];
    const body = ellipsoid({ center: [0, 0, 0], half: [bx, by, bz] }, 40);
    const [band, hull] = body.split(block([-hx, -hy, -hz * 0.42], [hx, hy, -hz * 0.3], 0));
    exterior.add(`${ship.name}-hull`, place(hull), PAINT.tank, map);
    exterior.add(`${ship.name}-girdle`, place(band), PAINT.band, map);
    const pods: Manifold[] = [];
    for (const x of [-1, 1]) for (const z of [-0.25, 0.2]) pods.push(block([x * 4.6 - 1.5, -1.5, z * hz - 4.5], [x * 4.6 + 1.5, 1.5, z * hz + 4.5], 0.15));
    exterior.add(`${ship.name}-pods`, place(Manifold.union(pods)), PAINT.podTeal, map);
    exterior.add(`${ship.name}-canopy`, place(ellipsoid({ center: [0, by * 0.62, bz * 0.62], half: [bx * 0.4, by * 0.4, bz * 0.2] }, 24)), PAINT.glass);
    fins.push(manifold().CrossSection.ofPolygons([[[-hz * 0.67, 0], [-hz * 0.45, 0], [-hz * 0.52, 4.8], [-hz * 0.66, 4.8]]]).extrude(0.4).translate(0, 0, -0.2).rotate(0, -90, 0));
    for (const x of [-1, 1]) lit.push(drum(0, 0, bx * 0.28, -0.15, 0.15, 24).rotate(90, 0, 0).translate(x * bx * 0.35, 0, -bz * 0.93));
    for (const x of [-1, 1]) lamps.push(place(block([x * (4.6 + 1.5) - 0.2, 1.5, -0.25], [x * (4.6 + 1.5) + 0.2, 1.8, 0.25], 0.04)));
  }
  exterior.add(`${ship.name}-fins`, place(Manifold.union(fins)), PAINT.band, map);
  glazing.add(`${ship.name}-lights`, place(Manifold.union(lit)), PAINT.bay);
}
