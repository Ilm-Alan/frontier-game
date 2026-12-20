// The Reactor Heart (Chapter Two): the heavy-lift ring's reactor chamber and Old Hoist's arena, the crane walking the
// ring walkway. The Heart of the Ship glows warm in its clamped cradle at the middle under the chamber's polar crane (the
// finale lifts it out); a light ring walkway circles it on the deck, crossed by heat-lit coolant channels running out to a
// pump in each corner. Squinches over the pumps turn the square to an octagon overhead; graphite cooling ribs hold
// narrow heat slots rather than glowing walls. Lamps key the chamber: the Heart and the crane's lamps warm,
// cool work lamps round it, and the east clerestory shuttered against the sun but for one bay, one high shaft.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat, transform, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import type { Vec2, Vec3 } from "../../core/types";
import { WALL_THICKNESS, type Side } from "../../../src/shared/world";
import { DECK_PLATE, floorPlane, floorRing, HEAT_LIGHT } from "../heavy";
import { panelParts, panelRecess, wallPipes, workLamps, type RecessPanel } from "../industry";
import { revolve } from "../../core/shapes";
import { AMBER_LIGHT, glow, lamp, meshPart, PAINTS } from "../../core/paint";
import { block, polygon } from "../../core/primitives";
import { toWorld } from "../wall-plan";
import { ceilingBeams } from "../kit";
import { beam, beamRing, boltedPlate, boxGirder, cableRun, gusset, handrail, hanger, hazard, hookBlock, ladder, Rig, rod, trolleyRail, warningPlate, yawFrame } from "../rigging";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, stationBands } from "./common";
import { WALL } from "../wall";

/** The ring beam: bands and pilasters stop under it. */
const RING_BEAM = 13.3;
/** Service pipes run round the walls over the pumps' elbows. */
const PIPES_AT = 5.6;
/** The deck's rings about the cradle, radii in metres: a hatched guard ring, then the walkway between ochre edges. */
const RINGS = { guard: [3.2, 3.7], walkway: [5.6, 6.8], edge: 0.1, lift: 0.004 } as const;
/** A coolant channel's cover plate, its heat slot, and how far short of a pump's middle it stops. */
const CHANNEL = { width: 0.8, slot: 0.14, pump: 1.9 } as const;
/** Squinches start over the pumps and rise to the ring beam; each leg runs this far along its walls. */
const SQUINCH = { from: 5.1, leg: 3.8 } as const;
/**
 * The polar crane over the Heart: its circular runway's radius and centreline height (an underhung I-beam rail, hung
 * from the roof steel), the bridge's turn from +x toward +z where it is parked (between hanger pairs, slanting across
 * the door's view), the bridge girders' bottom and top, and the hook block's bottom: low enough that its hook hangs
 * a hand's breadth over the Heart's lifting eye, in the walkway's gameplay view.
 */
const HOIST = { radius: 4.2, rail: 7.76, yaw: (18 * Math.PI) / 180, girder: [6.55, 7.0], hook: 4.5 } as const;
const RAIL = { depth: 0.46, width: 0.34, flange: 0.1, web: 0.05 } as const;
/** Tall graphite fins hold one low, narrow heat slot per bank. The core, not the walls, supplies the warm focal area. */
const FIN = { pitch: 0.32, depth: 0.16, width: 0.07, heatHeight: 0.36 } as const;
const PERIPHERAL_HEAT = glow("heatDim");
/** The clerestory bay left open (its centre's z): its sun crosses the chamber as one shaft onto the walkway by the Heart. */
const SHAFT_BAY_Z = -103.2;

const cradleOf = (ctx: RoomContext) => ctx.layout.props.find(slot => slot.kind === "coreCradle")!;

/**
 * The deck round the cradle: a guard ring of alternating ochre and graphite segments, the walkway ring (light deck
 * plate between ochre edges), and a coolant channel out along each diagonal to its corner's pump, a graphite cover
 * plate with a heat slot, broken where it crosses the walkway.
 */
function deck(ctx: RoomContext): Part[] {
  const [cx, , cz] = cradleOf(ctx).at, y = ctx.layout.floor.y + RINGS.lift;
  const guard: [MeshData[], MeshData[]] = [[], []];
  const segments = 28;
  for (let k = 0; k < segments; k++) {
    const [a0, a1] = [(k / segments) * Math.PI * 2, ((k + 1) / segments) * Math.PI * 2];
    const arc = (r: number, a: number): Vec2 => [cx + Math.cos(a) * r, -cz + Math.sin(a) * r];
    const [r0, r1] = RINGS.guard;
    guard[k % 2 as 0 | 1].push(polygon([[arc(r0, a0), arc(r1, a0), arc(r1, (a0 + a1) / 2), arc(r1, a1), arc(r0, a1), arc(r0, (a0 + a1) / 2)]], floorPlane(y)));
  }
  const [w0, w1] = RINGS.walkway;
  const plates: MeshData[] = [], slots: MeshData[] = [];
  for (const pump of ctx.layout.props.filter(slot => slot.kind === "coolantPump")) {
    const dx = pump.at[0] - cx, dz = pump.at[2] - cz, length = Math.hypot(dx, dz), [ux, uz] = [dx / length, dz / length];
    const strip = (from: number, to: number, half: number, lift: number) => {
      const [px, pz] = [-uz * half, ux * half];
      const corner = (t: number, s: number): Vec2 => [cx + ux * t + s * px, -(cz + uz * t + s * pz)];
      return polygon([[corner(from, -1), corner(to, -1), corner(to, 1), corner(from, 1)]], floorPlane(lift));
    };
    for (const [from, to] of [[RINGS.guard[1] + 0.1, w0 - RINGS.edge - 0.1], [w1 + RINGS.edge + 0.1, length - CHANNEL.pump]] as const) {
      plates.push(strip(from, to, CHANNEL.width / 2, y));
      slots.push(strip(from + 0.15, to - 0.15, CHANNEL.slot / 2, y + 0.002));
    }
  }
  return [
    meshPart("guard-ochre", concat(guard[0], "guard ochre"), PAINTS.ochre),
    meshPart("guard-graphite", concat(guard[1], "guard graphite"), PAINTS.graphite),
    meshPart("walkway", floorRing(cx, cz, w0, w1, y), DECK_PLATE),
    meshPart("walkway-edges", concat([floorRing(cx, cz, w0 - RINGS.edge, w0, y), floorRing(cx, cz, w1, w1 + RINGS.edge, y)], "walkway edges"), PAINTS.ochre),
    meshPart("channels", concat(plates, "channels"), PAINTS.graphite),
    meshPart("channel-heat", concat(slots, "channel heat"), HEAT_LIGHT, false),
  ];
}

/**
 * Cooling ribs in every blind arch: graphite fins across the bay from over the sill to the spring, with a narrow
 * heat slot at their foot. The east wall's clerestory bays are glazed and keep their plain face below.
 */
function coolingRibs(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const { recess } = ctx.spec;
  const fins: MeshData[] = [], backs: MeshData[] = [], panels: RecessPanel[] = [];
  for (const plan of ctx.plans)
    for (const bay of plan.bays) {
      if (bay.window) continue;
      const { from, to, sill, spring } = bay.arch;
      if (to - from < 1.2) { panels.push(panelRecess(plan, bay, recess)); continue; }
      const count = Math.floor((to - from - 0.3) / FIN.pitch), start = (from + to) / 2 - ((count - 1) * FIN.pitch) / 2;
      const blades: Manifold[] = [block([from + 0.08, spring - 0.12, recess - FIN.depth - 0.04], [to - 0.08, spring + 0.06, recess], 0.02),
        block([from + 0.08, sill + 0.1, recess - FIN.depth - 0.04], [to - 0.08, sill + 0.28, recess], 0.02)];
      for (let k = 0; k < count; k++) {
        const u = start + k * FIN.pitch;
        blades.push(Manifold.cube([FIN.width, spring - 0.4 - sill, FIN.depth - 0.01]).translate(u - FIN.width / 2, sill + 0.28, recess - FIN.depth));
      }
      fins.push(transform(toMesh(Manifold.union(blades)), plan.frame.matrix));
      backs.push(transform(toMesh(block([from + 0.1, sill + 0.28, recess - 0.012], [to - 0.1, sill + 0.28 + FIN.heatHeight, recess - 0.004], 0.002)), plan.frame.matrix));
    }
  return [
    meshPart("rib-fins", concat(fins, "rib fins"), PAINTS.graphite),
    meshPart("rib-heat", concat(backs, "rib heat"), PERIPHERAL_HEAT, false),
    ...panelParts("panels", panels),
  ];
}

/**
 * Overhead: a squinch over each corner's pump, a graphite panel on the diagonal from over the pump to the ring beam,
 * ribbed across with heat between the ribs, so the chamber reads octagonal from the floor.
 */
function overhead(ctx: RoomContext): Part[] {
  const { Manifold, CrossSection } = manifold();
  const { layout } = ctx, { floor } = layout;
  const top = floor.y + RING_BEAM, bottom = floor.y + SQUINCH.from, L = SQUINCH.leg;
  // Each squinch's panel, its lips and ribs are one solid: graphite on graphite, they would share their tops and legs.
  const squinches: Manifold[] = [], heat: MeshData[] = [];
  // Each corner where the walls' room faces meet: a shared wall's face stands a wall's thickness inside the floor.
  const face = (side: Side, edge: number, inward: number) => edge + (layout.walls[side].kind === "shared" ? inward * WALL_THICKNESS : 0);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    const x = sx > 0 ? face("west", floor.minX, 1) : face("east", floor.maxX, -1);
    const z = sz > 0 ? face("north", floor.minZ, 1) : face("south", floor.maxZ, -1);
    // In the section's (x, y) the second coordinate is −z (it turns up into the extrusion's frame below).
    const triangle = (grow: number): Vec2[] => {
      const points: Vec2[] = [[x, -z], [x + sx * (L + grow), -z], [x, -(z + sz * (L + grow))]];
      // Counter-clockwise, so the section is filled: (B − A) × (C − A) = −sx·sz·L².
      return sx * sz > 0 ? points.reverse() : points;
    };
    const prism = (shape: Vec2[], y0: number, y1: number) => new CrossSection([shape]).extrude(y1 - y0).rotate(-90, 0, 0).translate(0, y0, 0);
    squinches.push(prism(triangle(0), bottom, top), prism(triangle(0.18), bottom - 0.3, bottom), prism(triangle(0.12), top - 0.25, top));
    // Ribs across the diagonal face, the reactor's heat showing between them like the walls' cooling banks, and only
    // under the top lip (a strip in it would share the lip's underside).
    for (let y = bottom + 0.9; y < top - 0.6; y += 1.1) {
      squinches.push(prism(triangle(0.1), y, y + 0.16));
      if (y + 0.53 < top - 0.25) heat.push(toMesh(prism(triangle(0.03), y + 0.45, y + 0.53)));
    }
  }
  return [
    // Graphite like the structure: the overhead corners frame the chamber dark, and the Heart stays its brightest thing.
    meshPart("squinches", toMesh(Manifold.union(squinches)), PAINTS.graphite),
    // Visible heat between the overhead ribs, without another room light competing with the Heart.
    meshPart("squinch-heat", concat(heat, "squinch heat"), PERIPHERAL_HEAT, false),
  ];
}

/**
 * The polar crane that lifts the Heart (nothing floats, it does a readable job).
 * A circular I-beam runway hangs from the roof steel on eight drop rods (bolted cleats, turnbuckles, saddle clamps),
 * from the ceiling beams over the Heart and two headers bolted across them. Two end trucks run on its bottom flange,
 * the wheels' treads worn bright, each driven by an enamelled motor through a gearbox and fed by a collector shoe on an
 * ochre-shrouded conductor bar held inside the runway. The trucks carry the bridge, two ochre box girders with a railed
 * walkway on one side and a festoon cable on the other; on the girders' rails the trolley carries an enamelled
 * cable drum and its motor, and the ropes come down between the girders to the hook block poised over the Heart's
 * lifting eye. Hazard edging marks what moves (saddles, trolley frame, rail stops, hook block); four small lamps under
 * the girders light the Heart's ring, an amber beacon on the trolley and a travel lamp on each truck show it is live.
 * All of it stays within 4.9 m of the Heart's axis, clear over the ring walkway where Old Hoist walks.
 */
function polarCrane(ctx: RoomContext): Part[] {
  const { layout, spec } = ctx, { floor } = layout;
  const [cx, , cz] = cradleOf(ctx).at;
  const R = HOIST.radius, [G0, G1] = HOIST.girder;
  // The crane is built about the cradle's middle on the floor, the bridge in its own frame turned `HOIST.yaw`.
  const crane = new Rig(), bridge = new Rig(), truck = new Rig();
  const toCrane = yawFrame([0, 0, 0], HOIST.yaw), toRoom = yawFrame([cx, floor.y, cz], 0);
  const railTop = HOIST.rail + RAIL.depth / 2, tread = HOIST.rail - RAIL.depth / 2 + RAIL.flange;
  /** The conductor bar inside the runway: its inner and outer radius off the rail's centreline, bottom and top. */
  const BAR = { r: [-0.46, -0.42], y: [7.31, 7.36] } as const;

  // ---- the runway, the roof steel it hangs from, and the conductor bar ----
  crane.add("iron", beamRing([0, HOIST.rail, 0], R, RAIL));
  const ringBand = (r0: number, r1: number, y0: number, y1: number) => revolve([[R + r0, y0], [R + r1, y0], [R + r1, y1], [R + r0, y1]], 72);
  crane.add("steel", ...[-1, 1].map(s => ringBand(Math.min(s * 0.04, s * 0.16), Math.max(s * 0.04, s * 0.16), tread, tread + 0.004)));
  crane.add("shroud", ringBand(BAR.r[0], BAR.r[1], BAR.y[0], BAR.y[1]));
  // The runway is eight curved lengths, bolted at each joint: fish plates either side of the web and a plate under
  // the bottom flange, clear of the trucks' wheels and side plates.
  const railFoot = HOIST.rail - RAIL.depth / 2, webTop = railTop - RAIL.flange;
  for (let k = 0; k < 8; k++) {
    const joint = new Rig();
    for (const s of [-1, 1]) boltedPlate(joint, "iron", [R + Math.min(s * 0.022, s * 0.043), tread + 0.03, -0.2], [R + Math.max(s * 0.022, s * 0.043), webTop - 0.03, 0.2], [s, 0, 0], 0.06);
    boltedPlate(joint, "iron", [R - 0.16, railFoot - 0.018, -0.2], [R + 0.16, railFoot + 0.003, 0.2], [0, -1, 0], 0.05);
    joint.placed(yawFrame([0, 0, 0], (k * Math.PI) / 4), crane);
  }
  const beams = ceilingBeams(layout, spec).map(({ min, max }) => ({ min: [min[0] - cx, min[1] - floor.y, min[2] - cz] as Vec3, max: [max[0] - cx, max[1] - floor.y, max[2] - cz] as Vec3 }));
  const alongZ = beams.filter(({ min, max }) => max[2] - min[2] > max[0] - min[0]).map(({ min, max }) => ({ x: (min[0] + max[0]) / 2, bottom: min[1] }));
  const inner = alongZ.filter(({ x }) => Math.abs(x) < R - 0.5);
  if (!inner.length) throw new Error("The Reactor Heart's crane hangs from ceiling beams running north–south over the Heart");
  // Two headers across the beams, as far off the Heart's middle as the inner beams, so the hangers pair up symmetrically.
  const offset = Math.min(...inner.map(({ x }) => Math.abs(x))), headerBottom = inner[0]!.bottom - 0.4;
  const [west, east] = [Math.min(...alongZ.map(({ x }) => x)) - 0.2, Math.max(...alongZ.map(({ x }) => x)) + 0.2];
  const points: { at: Vec3; top: number }[] = [];
  for (const sz of [-1, 1]) {
    crane.add("iron", beam([west, inner[0]!.bottom - 0.2, sz * offset], [east, inner[0]!.bottom - 0.2, sz * offset], { depth: 0.4, width: 0.3, flange: 0.06, web: 0.04 }));
    // A bolted cleat either side of the header under each beam it crosses.
    for (const { x, bottom } of alongZ) for (const side of [-1, 1])
      boltedPlate(crane, "iron", [x - 0.18, bottom - 0.12, sz * offset + (side > 0 ? 0.15 : -0.21)], [x + 0.18, bottom, sz * offset + (side > 0 ? 0.21 : -0.15)], [0, 0, side], 0.035);
    const reach = Math.sqrt(R * R - offset * offset);
    for (const sx of [-1, 1]) points.push({ at: [sx * reach, railTop, sz * offset], top: headerBottom });
  }
  for (const { x, bottom } of inner) for (const sz of [-1, 1]) points.push({ at: [x, railTop, sz * Math.sqrt(R * R - x * x)], top: bottom });
  points.forEach(({ at, top }, k) => {
    const a = Math.atan2(at[2], at[0]), radial: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    hanger(crane, at, top, { width: RAIL.width, across: radial });
    // The conductor bar's bracket at each hanger: a strap over the top flange, a leg down well inside the end trucks'
    // wheels and collector shoes, and a chalk insulator under it holding the bar.
    const bracket = new Rig();
    boltedPlate(bracket, "iron", [R + BAR.r[0] - 0.02, railTop, -0.05], [R - 0.05, railTop + 0.03, 0.05], [0, 1, 0], 0.03);
    bracket.add("iron", block([R + BAR.r[0], BAR.y[1] + 0.07, -0.025], [R + BAR.r[1], railTop + 0.03, 0.025], 0.006));
    bracket.add("shell", manifold().Manifold.cylinder(0.07, 0.028, 0.028, 10).rotate([-90, 0, 0]).translate(R + (BAR.r[0] + BAR.r[1]) / 2, BAR.y[1], 0));
    // One hanger carries the bar's feed down from a junction box under the roof steel, clipped to its rod.
    if (k === 0) {
      bracket.add("graphite", block([R - 0.1, top - 0.68, 0.05], [R + 0.1, top - 0.32, 0.23], 0.015));
      for (const y of [railTop + 0.7, railTop + 1.9, railTop + 3.1]) bracket.add("iron", block([R - 0.06, y - 0.03, -0.06], [R + 0.06, y + 0.03, 0.17], 0.008));
      bracket.addMesh("cable", cableRun([[R, top - 0.68, 0.12], [R, railTop + 0.18, 0.12], [R + BAR.r[0] + 0.02, railTop + 0.12, 0.08], [R + BAR.r[0] + 0.02, BAR.y[1] + 0.03, 0.06]], 0.025));
    }
    bracket.placed(yawFrame([0, 0, 0], a), crane);
  });

  // ---- an end truck (built at the bridge's +u end; the other is it turned half round) ----
  // The saddle the girders bolt into, hazard-edged; the truck's side plates either side of the rail over it.
  hazard(truck, [R - 0.3, G0 - 0.05, -0.8], [R + 0.3, G1, 0.8], 0);
  for (const p of [-1, 1]) {
    // The inner plate stands farther off the web than the outer: straight, its ends would otherwise cut the curved
    // flange's inner edge.
    const [near, far] = p > 0 ? [0.2, 0.26] : [0.24, 0.3];
    const span = (r0: number, r1: number) => [R + Math.min(p * r0, p * r1), R + Math.max(p * r0, p * r1)] as const;
    const [u0, u1] = span(near, far), [b0, b1] = span(near - 0.01, far + 0.01);
    truck.add("plate", block([u0, G1, -0.6], [u1, tread + 0.03, 0.6], 0.015));
    for (const t of [-0.45, 0.45]) {
      // A wheel on the bottom flange each side of the web (sunk a few millimetres into the worn tread: resting on it,
      // its lowest facet's edge would lie in the tread's underside), on a stub axle in a bearing block over the plate.
      const wy = tread + 0.106;
      truck.add("steel", manifold().Manifold.cylinder(0.07, 0.11, 0.11, 20, true).rotate([0, 90, 0]).translate(R + p * 0.1, wy, t));
      truck.add("fittings", rod([R + p * 0.13, wy, t], [R + p * (near - 0.01), wy, t], 0.025));
      truck.add("graphite", block([b0, tread - 0.03, t - 0.07], [b1, wy + 0.08, t + 0.07], 0.01));
      truck.add("grease", manifold().Manifold.cylinder(0.015, 0.055, 0.055, 14).rotate([0, p * 90, 0]).translate(R + p * (far + 0.01), wy, t));
      truck.add("brass", manifold().Manifold.cylinder(0.015, 0.04, 0.04, 14).rotate([0, p * 90, 0]).translate(R + p * (far + 0.025), wy, t));
    }
    // Rubber buffers on the saddle's ends, faced in steel.
    truck.add("rubber", block([R - 0.13, G0 + 0.07, p > 0 ? 0.8 : -0.95], [R + 0.13, G1 - 0.1, p > 0 ? 0.95 : -0.8], 0.02));
    truck.add("steel", block([R - 0.15, G0 + 0.05, p > 0 ? 0.95 : -0.975], [R + 0.15, G1 - 0.08, p > 0 ? 0.975 : -0.95], 0.006));
    // The girders' splice plates into the saddle, bolted.
    boltedPlate(truck, "iron", [R - 0.75, G0 + 0.05, p > 0 ? 0.59 : -0.61], [R - 0.32, G1 - 0.05, p > 0 ? 0.61 : -0.59], [0, 0, p], 0.05);
  }
  // The drive: a gearbox on the outer plate and its enamelled motor, finned, banded in brass, a terminal box on top
  // and a warning plate on the gearbox.
  truck.add("graphite", block([R + 0.26, G1 + 0.05, -0.35], [R + 0.46, G1 + 0.55, 0.15], 0.02));
  warningPlate(truck, [R + 0.46, G1 + 0.3, -0.1], [1, 0, 0], 0.2);
  truck.add("shell", manifold().Manifold.cylinder(0.5, 0.17, 0.17, 20).translate(R + 0.45, G1 + 0.3, -0.85),
    manifold().Manifold.sphere(0.17, 20).scale([1, 1, 0.35]).translate(R + 0.45, G1 + 0.3, -0.85));
  truck.add("brass", manifold().Manifold.cylinder(0.04, 0.18, 0.18, 20).translate(R + 0.45, G1 + 0.3, -0.42));
  truck.add("graphite", ...[-0.5, -0.58, -0.66, -0.74].map(v => manifold().Manifold.cylinder(0.025, 0.19, 0.19, 20).translate(R + 0.45, G1 + 0.3, v)),
    block([R + 0.37, G1 + 0.44, -0.7], [R + 0.53, G1 + 0.54, -0.5], 0.01));
  // The collector shoe on its arm under the conductor bar, and the motor's cable round under the saddle to it.
  truck.add("iron", block([R + BAR.r[0] + 0.01, BAR.y[0] - 0.12, -0.03], [R - 0.3, BAR.y[0] - 0.05, 0.03], 0.006));
  truck.add("steel", block([R + BAR.r[0] - 0.01, BAR.y[0] - 0.05, -0.1], [R + BAR.r[1] + 0.01, BAR.y[0] - 0.01, 0.1], 0.006));
  truck.addMesh("cable", cableRun([[R + 0.53, G1 + 0.48, -0.6], [R + 0.64, G1 + 0.2, -0.68], [R + 0.4, G0 - 0.1, -0.68], [R - 0.4, G0 - 0.1, -0.68],
    [R - 0.4, BAR.y[0] - 0.2, -0.68], [R - 0.36, BAR.y[0] - 0.03, -0.03]], 0.022));
  const travelLamp = toMesh(block([R + 0.3, G0 + 0.08, -0.1], [R + 0.315, G0 + 0.18, 0.1], 0.004));
  for (const turn of [0, Math.PI]) truck.placed(yawFrame([0, 0, 0], -turn), bridge);

  // ---- the bridge ----
  // Two box girders, stiffened up their outer faces, each carrying the trolley's rail with a hazard-edged stop at each end.
  const stiffeners = Array.from({ length: 10 }, (_, k) => -3.6 + k * 0.8);
  for (const p of [-1, 1] as const) {
    const v = p * 0.45;
    boxGirder(bridge, [-(R - 0.3), R - 0.3], v, [G0, G1], { web: 0.28, flange: 0.36, plate: 0.04 }, stiffeners, [p]);
    trolleyRail(bridge, [-3.62, 3.62], G1 + 0.04, v);
  }
  for (const u of [-2.6, -1.0, 1.0, 2.6]) bridge.add("iron", block([u - 0.06, G0 + 0.02, -0.31], [u + 0.06, G0 + 0.14, 0.31], 0.01));
  // The walkway on the −v side: grating on gussets off the girder, an ochre toe board and a handrail.
  for (const u of [-3.2, -1.6, 0, 1.6, 3.2]) bridge.add("iron", gusset([u, G1, -0.59], [0, 0, -1], [0, -1, 0], 0.62, 0.38));
  bridge.add("plate", block([-3.3, G1, -1.24], [3.3, G1 + 0.04, -0.64], 0.01));
  bridge.add("ochre", block([-3.3, G1 + 0.04, -1.24], [3.3, G1 + 0.16, -1.21], 0.008));
  handrail(bridge, [[-3.25, G1 + 0.04, -1.17], [3.25, G1 + 0.04, -1.17]]);
  for (const s of [-1, 1]) warningPlate(bridge, [s * 2.6, (G0 + G1) / 2, 0.59], [0, 0, 1], 0.24);

  // ---- the trolley, its drum and motor, the ropes and the hook block ----
  const DY = 7.84;
  for (const u of [-0.55, 0.55]) for (const p of [-1, 1]) {
    // Seated 5 mm into the rail head: resting on it exactly, wheel and rail would meet in a seam of shared edges.
    bridge.add("steel", manifold().Manifold.cylinder(0.07, 0.1, 0.1, 18, true).translate(u, G1 + 0.185, p * 0.45));
    bridge.add("graphite", block([u - 0.08, G1 + 0.12, p > 0 ? 0.485 : -0.56], [u + 0.08, 7.3, p > 0 ? 0.56 : -0.485], 0.01));
    bridge.add("grease", manifold().Manifold.cylinder(0.015, 0.045, 0.045, 14).translate(u, G1 + 0.185, p > 0 ? 0.56 : -0.575));
  }
  for (const p of [-1, 1]) hazard(bridge, [-1.0, 7.3, p > 0 ? 0.48 : -0.7], [1.0, 7.46, p > 0 ? 0.7 : -0.48], 2);
  for (const s of [-1, 1]) hazard(bridge, [s > 0 ? 0.88 : -1.0, 7.3, -0.48], [s > 0 ? 1.0 : -0.88, 7.46, 0.48], 0);
  bridge.add("plate", block([-1.0, 7.46, -0.7], [1.0, 7.5, 0.7], 0.01).subtract(block([-0.55, 7.4, 0.12], [0.25, 7.6, 0.42], 0.01)));
  const alongU = (length: number, r: number, from: number, segments = 24) => manifold().Manifold.cylinder(length, r, r, segments).rotate([0, 90, 0]).translate(from, DY, 0);
  bridge.add("shell", alongU(0.86, 0.24, -0.58), alongU(0.32, 0.22, 0.66), manifold().Manifold.sphere(0.22, 24).scale([0.35, 1, 1]).translate(0.98, DY, 0));
  bridge.add("graphite", alongU(0.04, 0.32, -0.62), alongU(0.04, 0.32, 0.28),
    block([-0.74, 7.5, -0.16], [-0.64, DY + 0.12, 0.16], 0.015), block([0.34, 7.5, -0.16], [0.44, DY + 0.12, 0.16], 0.015),
    block([0.48, 7.5, -0.24], [0.66, 8.06, 0.24], 0.02), block([0.72, 7.5, -0.14], [0.92, DY - 0.18, 0.14], 0.01),
    block([0.74, DY + 0.2, -0.1], [0.9, DY + 0.33, 0.1], 0.01), ...[0.76, 0.82, 0.88, 0.94].map(u => alongU(0.025, 0.245, u)));
  // The rope wound on the drum, worn bright.
  bridge.add("steel", ...Array.from({ length: 8 }, (_, k) => alongU(0.075, 0.256, -0.52 + k * 0.095, 20)));
  bridge.add("fittings", rod([-0.78, DY, 0], [0.5, DY, 0], 0.05, 12));
  bridge.add("brass", alongU(0.03, 0.09, -0.77, 16), alongU(0.035, 0.232, 0.68));
  for (const p of [-1, 1]) warningPlate(bridge, [0.57, 7.8, p * 0.24], [0, 0, p], 0.18);
  // Up from the walkway to the trolley's deck.
  ladder(bridge, [-0.3, G1 + 0.04, -0.76], [-0.3, 7.95, -0.76], [1, 0, 0], 0.4);
  // The beacon on its mast at the trolley's corner.
  bridge.add("fittings", rod([0.9, 7.5, -0.6], [0.9, 8.3, -0.6], 0.025));
  bridge.add("graphite", manifold().Manifold.cylinder(0.03, 0.085, 0.085, 14).rotate([-90, 0, 0]).translate(0.9, 8.42, -0.6));
  const beacon = toMesh(manifold().Manifold.cylinder(0.12, 0.07, 0.07, 14).rotate([-90, 0, 0]).translate(0.9, 8.3, -0.6));
  // Two falls of rope from the drum down between the girders to the hook block's sheave.
  const H = HOIST.hook, sheave = H + 1.05;
  for (const u of [-0.32, 0.08]) bridge.add("fittings", rod([u, DY, 0.25], [u * 0.3, sheave + 0.2, 0.05], 0.028));
  // The hook block, its crosshead dark with the Heart's heat under it and its hook open over the Heart's eye. The
  // Heart's links stay inside it.
  hookBlock(bridge, [0, H, 0]);
  // Four small lamps under the girders, round the Heart.
  const glows: MeshData[] = [];
  for (const u of [-1.5, 1.5]) for (const p of [-1, 1]) {
    bridge.add("iron", block([u - 0.04, G0 - 0.13, p * 0.45 - 0.04], [u + 0.04, G0 - 0.04, p * 0.45 + 0.04], 0.008));
    bridge.add("graphite", manifold().Manifold.cylinder(0.14, 0.16, 0.09, 16).rotate([-90, 0, 0]).translate(u, G0 - 0.27, p * 0.45));
    glows.push(toMesh(manifold().Manifold.cylinder(0.01, 0.13, 0.13, 16).rotate([-90, 0, 0]).translate(u, G0 - 0.285, p * 0.45)));
  }
  // The festoon on the +v side: a messenger wire on two posts, carriers along it and the trolley's tow arm, the
  // trolley's cable looping between them from a junction box on the girder's end.
  for (const u of [-3.3, 3.3]) {
    bridge.add("iron", block([u - 0.03, G1 - 0.08, 0.62], [u + 0.03, G1, 0.81], 0.006));
    bridge.add("rods", rod([u, G1, 0.78], [u, 7.64, 0.78], 0.03));
  }
  bridge.add("fittings", rod([-3.3, 7.6, 0.78], [3.3, 7.6, 0.78], 0.012, 6));
  const carriers = [3.2, 2.7, 2.2, 1.6, 1.0];
  bridge.add("graphite", ...carriers.map(u => block([u - 0.04, 7.53, 0.74], [u + 0.04, 7.62, 0.82], 0.008)),
    block([0.95, 7.36, 0.7], [1.05, 7.42, 0.82], 0.008), block([3.12, G0 + 0.07, 0.59], [3.4, G1 - 0.05, 0.75], 0.015));
  bridge.add("rods", rod([1.0, 7.42, 0.78], [1.0, 7.53, 0.78], 0.02));
  bridge.addMesh("cable", cableRun(carriers.map(u => [u, 7.52, 0.78] as Vec3), 0.026, 0.2),
    cableRun([[3.2, 7.52, 0.78], [3.24, 7.2, 0.7], [3.26, G1 - 0.05, 0.68]], 0.026),
    cableRun([[1.0, 7.52, 0.78], [0.95, 7.7, 0.5], [0.82, DY + 0.33, 0.06]], 0.026));
  bridge.placed(toCrane, crane);

  // The Heart's two link spans hang from the hook block (inside its crosshead and cheeks at rest), each 15 cm off the
  // hook's axis, its foot 5 mm up inside the block: one in the other, or a foot on the block's underside, would draw
  // one plane twice. Their unit +Y axes run endpoint-to-endpoint.
  for (let k = 0; k < 2; k++) ctx.anchors.push({
    name: `heart-link-${k}`, position: [cx + (k ? 0.15 : -0.15), floor.y + HOIST.hook + 0.005, cz], extras: { anchor: "core" },
    children: [meshPart(`heart-link-cable-${k}`, toMesh(manifold().Manifold.cylinder(1, 0.065, 0.065, 6).rotate(-90, 0, 0)), PAINTS.graphite, false)],
  });
  const amber = [beacon, ...[0, Math.PI].map(turn => transform(travelLamp, yawFrame([0, 0, 0], -turn)))].map(mesh => transform(transform(mesh, toCrane), toRoom));
  return [
    ...crane.placed(toRoom, new Rig()).parts("crane"),
    // Small and warm: their light pools on the Heart's ring as the yoke's did.
    lamp("crane-lamps", transform(transform(concat(glows, "crane lamps"), toCrane), toRoom), "CRANE_FLOOD"),
    meshPart("crane-signals", concat(amber, "crane signals"), AMBER_LIGHT, false),
  ];
}

const REACTOR: RoomRecipe = {
  layout: "REACTOR_HEART",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 4.5,
  shuttered: (plan, bay) => plan.frame.side === "east" && Math.abs(toWorld(plan.frame, [(bay.arch.from + bay.arch.to) / 2, 0, 0])[2] - SHAFT_BAY_Z) > 1,
  arcade: { pier: WALL.pier, spring: 10.3, base: 1.4, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: ctx => [...overhead(ctx), ...polarCrane(ctx)],
  dressing: ctx => [
    ...deck(ctx), ...coolingRibs(ctx), ...wallPipes(ctx, PIPES_AT),
    // Tight cones: cool pools round the Heart with darker deck between them.
    ...workLamps("lamps", [[-8, -108], [8, -108], [0, -116.5], [-7, -100], [7, -100]], ctx.layout.floor.y, ctx.layout.ceiling, 8.6, "HIGH_BAY_SPOT_COOL"),
  ],
};

export function generateReactorHeart(): AssetDocument {
  return buildRoom([REACTOR]);
}
