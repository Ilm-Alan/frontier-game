// The working rooms' pieces (the Recovery Deck, the Fabrication Court): the drone charging bay, and the fittings both
// rooms dress their walls, floors and ceilings with: hazard hatching, fitted-out arch recesses (panelled, tool boards,
// parts walls), service pipes along the walls, cable trays and hanging work lamps under the ceiling.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, concat, transform, type MeshData, type Paint, type Part } from "../core/mesh";
import { revolve, sweep } from "../core/shapes";
import type { Mat4, Vec2, Vec3 } from "../core/types";
import type { PropSlot } from "../../src/shared/world";
import { AMBER_LIGHT, DECO_LIGHT, lamp, made, meshPart, PAINTS, readout, tone } from "../core/paint";
import type { FixtureKind } from "../../src/shared/fixtures";
import { bar, block, polygon, ruled, slab, yawQuat } from "../core/primitives";
import { crownOf, type Bay, type WallPlan } from "./wall-plan";
import { beam, boltedPlate, bolts, cableRun, gusset, hazard, hookBlock, ladder, post, Rig, rod, warningPlate } from "./rigging";
import type { RoomContext } from "./room";
import { workPart } from "./props/kit";

const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));
const cylinderX = (length: number, r: number, segments: number) => manifold().Manifold.cylinder(length, r, r, segments, true).rotate(0, 90, 0);
const cylinderY = (length: number, r: number, segments: number) => manifold().Manifold.cylinder(length, r, r, segments, true).rotate(90, 0, 0);

// ---- hazard hatching ----------------------------------------------------------------------------

type Point = [number, number];
/** The part of convex polygon `poly` where a·p + c ≥ 0. */
function keep(poly: readonly Point[], a: Point, c: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    const sp = a[0] * p[0] + a[1] * p[1] + c, sq = a[0] * q[0] + a[1] * q[1] + c;
    if (sp >= 0) out.push(p);
    if (sp * sq < 0) out.push([p[0] + (q[0] - p[0]) * (sp / (sp - sq)), p[1] + (q[1] - p[1]) * (sp / (sp - sq))]);
  }
  return out;
}

/** Floor rectangles [x0, z0, x1, z1]. */
export type FloorRect = readonly [number, number, number, number];
/** Hazard stripes are this wide, at 45°, alternating ochre and graphite. */
const HATCH = { stripe: 0.3, lift: 0.004 } as const;

/**
 * Hazard hatching, so a bay's purpose reads from across the room: 45° ochre and graphite stripes over rectangles in the
 * plane at height y, lifted like the route strips, so every floor cell under them stays walkable.
 */
export function hatchStripes(rects: readonly FloorRect[], y: number): { ochre: MeshData; graphite: MeshData } {
  const ochre: MeshData[] = [], graphite: MeshData[] = [];
  // Local (u, v) → world (u, y, −v), facing up.
  const flat = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y + HATCH.lift, 0, 1] as const;
  for (const [x0, z0, x1, z1] of rects) {
    const rect: Point[] = [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]];
    const p = HATCH.stripe * Math.SQRT2;
    for (let k = Math.floor((x0 - z1) / p); k * p < x1 - z0; k++) {
      // Stripe k: k·p ≤ x − z < (k + 1)·p, i.e. u + v in local coordinates.
      const piece = keep(keep(rect, [1, 1], -k * p), [-1, -1], (k + 1) * p);
      if (piece.length < 3) continue;
      (k % 2 ? ochre : graphite).push(polygon([piece], [...flat]));
    }
  }
  return { ochre: concat(ochre, "hatch"), graphite: concat(graphite, "hatch") };
}

/** Hazard hatching laid on the floor at y. */
export function hatch(name: string, rects: readonly FloorRect[], y: number): Part[] {
  const { ochre, graphite } = hatchStripes(rects, y);
  return [meshPart(`${name}-ochre`, ochre, PAINTS.ochre), meshPart(`${name}-graphite`, graphite, PAINTS.graphite)];
}

/** A hatched frame `width` wide round the inside of a floor rectangle, as four non-overlapping rectangles. */
export function frameRects([x0, z0, x1, z1]: FloorRect, width: number): FloorRect[] {
  return [[x0, z0, x1, z0 + width], [x0, z1 - width, x1, z1], [x0, z0 + width, x0 + width, z1 - width], [x1 - width, z0 + width, x1, z1 - width]];
}

// ---- the charging bay ---------------------------------------------------------------------------

/**
 * A drone charging bay standing against a wall on its −z side: a panelled chalk back between graphite uprights
 * under a header with a cyan status strip and an ochre hazard band, a steel dock with ochre jaws holding an enamelled
 * power cell ringed in cyan, cyan charge meters up both uprights and a rubber cable from the header to the cell. The
 * drones that charged here are loose on the deck; the cells wait. The cell and its ring are the bay's work part: locked
 * out, the cell lifts from its jaws and settles back.
 */
export const charger = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const random = ctx.rng(slot.id);
  const back = -d / 2, post = 0.22, header = 0.55;
  const frame = Manifold.union([
    ...[-1, 1].map(s => block([s * (w / 2 - post / 2) - post / 2, 0, back], [s * (w / 2 - post / 2) + post / 2, h - header + 0.02, back + 0.5], 0.04)),
    block([-w / 2, h - header, back], [w / 2, h, back + 0.62], 0.06),
  ]);
  // The dock: a low steel plinth the cell's jaws stand on.
  const dock = block([-w / 2 + 0.3, 0, back + 0.1], [w / 2 - 0.3, 0.26, d / 2], 0.05);
  const panel = block([-w / 2 + post - 0.02, 0.3, back + 0.02], [w / 2 - post + 0.02, h - header + 0.02, back + 0.14], 0.03);
  // Ochre jaws either side of the cell, and a hazard band across the header's face.
  const cellY = 0.72, cellR = 0.3, cellL = 0.95, cellZ = 0.02;
  const jaws = Manifold.union([-1, 1].map(s => block([s * (cellL / 2 + 0.12) - 0.1, 0.24, cellZ - 0.3], [s * (cellL / 2 + 0.12) + 0.1, cellY + 0.1, cellZ + 0.3], 0.03)));
  const stripes: Manifold[] = [];
  const faceZ = back + 0.62, band: [number, number] = [h - header + 0.1, h - 0.1];
  for (let x = -w / 2 + 0.2; x < w / 2 - 0.2; x += 0.3) {
    const quad = new (manifold().CrossSection)([[[x, band[0]], [x + 0.14, band[0]], [x + 0.14 + (band[1] - band[0]), band[1]], [x + (band[1] - band[0]), band[1]]]]);
    stripes.push(quad.extrude(0.03).translate(0, 0, faceZ - 0.005));
  }
  const hazard = Manifold.union(stripes).intersect(block([-w / 2 + 0.15, band[0], faceZ - 0.01], [w / 2 - 0.15, band[1], faceZ + 0.03], 0.005));
  const cell = Manifold.union([cylinderX(cellL, cellR, 16), ...[-1, 1].map(s => cylinderX(0.08, cellR + 0.03, 16).translate(s * (cellL / 2 - 0.04), 0, 0))]);
  workPart(slot, ctx, [0, cellY, cellZ], { move: [0, 0.1, 0] }, [
    meshPart(`${slot.id}-cell`, toMesh(cell), PAINTS.shell),
    readout(`${slot.id}-cell-ring`, toMesh(cylinderX(0.14, cellR + 0.012, 16))),
  ]);
  const lights: MeshData[] = [
    toMesh(block([-w / 2 + 0.35, h - header - 0.1, back + 0.5], [w / 2 - 0.35, h - header - 0.02, back + 0.6], 0.01)),
  ];
  // Charge meters: five segments up each upright's face, the top ones dark on a random bay.
  const lit = 3 + Math.floor(random() * 3);
  for (const s of [-1, 1])
    for (let k = 0; k < lit; k++) {
      const y0 = 0.9 + k * 0.3, x = s * (w / 2 - post / 2);
      lights.push(toMesh(block([x - 0.06, y0, back + 0.5], [x + 0.06, y0 + 0.18, back + 0.53], 0.01)));
    }
  // The feed: from under the header's middle, bowing out and down to the cell's end cap. Flat paint, so no UVs: the
  // cable shares the other graphite pieces' draw.
  const { positions, normals, indices } = sweep(Array.from({ length: 8 }, (_, k): Vec2 => [0.055 * Math.cos((k * Math.PI) / 4), 0.055 * Math.sin((k * Math.PI) / 4)]),
    Array.from({ length: 9 }, (_, k): Vec3 => {
      const t = k / 8, x = 0.35 + 0.25 * t, y = (h - header) * (1 - t) + (cellY + 0.05) * t, z = back + 0.35 + Math.sin(t * Math.PI) * 0.35 * (1 - t * 0.4) + t * (cellZ - back - 0.35);
      return [x + Math.sin(t * Math.PI) * 0.1, y, z];
    }));
  const cable: MeshData = { positions, normals, indices };
  return [
    meshPart(`${slot.id}-frame`, place(slot, toMesh(frame)), PAINTS.graphite),
    meshPart(`${slot.id}-dock`, place(slot, toMesh(dock)), PAINTS.iron),
    meshPart(`${slot.id}-panel`, place(slot, toMesh(panel)), made("enamel", "chalk", 0.72)),
    meshPart(`${slot.id}-ochre`, place(slot, toMesh(Manifold.union([jaws, hazard]))), PAINTS.ochre),
    meshPart(`${slot.id}-cable`, place(slot, cable), PAINTS.rubber),
    readout(`${slot.id}-lights`, place(slot, concat(lights, `${slot.id}-lights`))),
  ];
};

// ---- the Recovery Deck's repair work ------------------------------------------------------------

/**
 * A maintenance drone out of service, in the machines' value pattern (dark chassis, chalk panels): a graphite
 * chassis under an enamelled chalk shell, a sensor head with its dark lens unlit (a lit eye would read as a live
 * machine), and rubber-tyred wheels on the `wheels` sides only (the rest are off for repair). Base centre (x, y, z),
 * `s` about its width in metres, facing +z.
 */
function drone([x, y, z]: Vec3, s: number, wheels: readonly (-1 | 1)[]): { chalk: Manifold; graphite: Manifold; tyres: Manifold[] } {
  const { Manifold } = manifold();
  const chalk = Manifold.union([
    block([x - 0.5 * s, y + 0.36 * s, z - 0.36 * s], [x + 0.5 * s, y + 0.8 * s, z + 0.36 * s], 0.08 * s),
    block([x - 0.22 * s, y + 0.78 * s, z - 0.2 * s], [x + 0.22 * s, y + 1.1 * s, z + 0.22 * s], 0.05 * s),
  ]);
  const graphite = Manifold.union([
    block([x - 0.56 * s, y + 0.12 * s, z - 0.4 * s], [x + 0.56 * s, y + 0.44 * s, z + 0.4 * s], 0.05 * s),
    manifold().Manifold.cylinder(0.06 * s, 0.13 * s, 0.13 * s, 16, true).translate(x, y + 0.94 * s, z + 0.23 * s),
  ]);
  const tyres = wheels.flatMap(side => [-0.24, 0.24].map(dz => cylinderX(0.14 * s, 0.2 * s, 14).translate(x + side * 0.62 * s, y + 0.2 * s, z + dz * s)));
  return { chalk, graphite, tyres };
}

/**
 * A drone repair cradle: a riveted graphite base, ochre saddle arms, a drone in for repair with its wheels off one
 * side (one lies on the base), and a lit status strip facing the room.
 */
export const cradle = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const random = ctx.rng(slot.id);
  const base = Manifold.union([block([-w / 2, 0, -d / 2], [w / 2, 0.3, d / 2], 0.06), block([-w * 0.35, 0.3, -d * 0.35], [w * 0.35, 0.5, d * 0.35], 0.05)]);
  const arms = Manifold.union([-1, 1].map(s => block([s * w * 0.36 - 0.12, 0.3, -d * 0.3], [s * w * 0.36 + 0.12, h - 0.1, d * 0.3], 0.04)));
  const side = random() < 0.5 ? -1 : 1;
  const body = drone([0, 0.42, 0], Math.min(w, d) * 0.4, [side]);
  const spare = cylinderX(0.12, 0.17, 14).rotate(0, 0, 90).translate(-side * w * 0.3, 0.36, d * 0.36);
  return [
    meshPart(`${slot.id}-base`, place(slot, toMesh(base)), made("metal", "graphite", 0.5)),
    meshPart(`${slot.id}-chassis`, place(slot, toMesh(body.graphite)), PAINTS.graphite),
    meshPart(`${slot.id}-tyres`, place(slot, toMesh(Manifold.union([...body.tyres, spare]))), PAINTS.rubber),
    meshPart(`${slot.id}-arms`, place(slot, toMesh(arms)), PAINTS.ochre),
    meshPart(`${slot.id}-drone`, place(slot, toMesh(body.chalk)), PAINTS.shell),
    meshPart(`${slot.id}-strip`, place(slot, toMesh(block([-w * 0.3, 0.12, d / 2 - 0.02], [w * 0.3, 0.2, d / 2 + 0.005], 0.01))), DECO_LIGHT, false),
  ];
};

/**
 * The Recovery Deck's hoist (its landmark), in the station's rigging (rigging.ts): four ochre I-section posts on bolted
 * base plates with gussets, knee-braced and gusseted up to two ochre I-beam side beams, a runway beam across between
 * them on bolted cleats, its trolley riding the runway's bottom flange on four steel wheels between hazard-edged side
 * plates, the hoist slung under it (an enamelled drum with its wound rope, a finned motor banded in brass, a gearbox),
 * the festoon cable looping along the runway to it, warning plates on the side beams and a ladder up the front post.
 * The rope comes down to a hook block, a shackle and a hazard-edged spreader bar; a drone hangs from the spreader on
 * ochre slings, its wheels off, one lying on the bay. Brass slots lit on the posts. The bay itself is a riveted
 * graphite deck ringed in hazard hatching, which is what keeps people out.
 */
export const hoist = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const random = ctx.rng(slot.id);
  const deck = 0.16, lx = w / 2 - 0.45, lz = d / 2 - 0.45;
  const rig = new Rig();
  rig.add("plate", block([-w / 2 + 0.04, 0, -d / 2 + 0.04], [w / 2 - 0.04, deck, d / 2 - 0.04], 0.04));
  /** The side beams' centreline and depth: the posts stop under them, the runway beam frames in between them. */
  const beamY = h - 0.525, beamDepth = 0.45, postTop = beamY - beamDepth / 2;
  const lights: MeshData[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const [x, z] = [sx * lx, sz * lz], inward = -sz;
    rig.add("iron", block([x - 0.35, deck, z - 0.35], [x + 0.35, deck + 0.05, z + 0.35], 0.01));
    rig.add("fittings", ...bolts([-1, 1].flatMap(bx => [-1, 1].map(bz => [x + bx * 0.27, deck + 0.05, z + bz * 0.27] as Vec3)), [0, 1, 0], 0.03, 0.025));
    rig.add("ochre", post([x, deck + 0.05, z], postTop - deck - 0.05, { depth: 0.4, width: 0.34, flange: 0.04, web: 0.03 }));
    for (const s of [-1, 1]) {
      rig.add("iron", gusset([x + s * 0.015, deck + 0.05, z], [s, 0, 0], [0, 1, 0], 0.15, 0.4, 0.025));
      rig.add("iron", gusset([x, deck + 0.05, z + s * 0.2], [0, 0, s], [0, 1, 0], 0.15, 0.4, 0.025));
    }
    // The knee brace up to the side beam toward the bay's middle, and a gusset in the corner it braces.
    rig.add("ochre", Manifold.hull([block([x - 0.1, h - 2.7, z - 0.1], [x + 0.1, h - 2.45, z + 0.1], 0.02), block([x - 0.1, postTop - 0.2, z + inward * 1.4 - 0.1], [x + 0.1, postTop, z + inward * 1.4 + 0.1], 0.02)]));
    rig.add("iron", gusset([x, postTop, z + inward * 0.2], [0, 0, inward], [0, -1, 0], 0.45, 0.45, 0.025));
    // A lit slot up the post's outer flange.
    lights.push(toMesh(block([x - 0.08, 2.95, z + sz * 0.2 - 0.004], [x + 0.08, 3.35, z + sz * 0.2 + 0.012], 0.004)));
  }
  for (const sx of [-1, 1]) {
    rig.add("ochre", beam([sx * lx, beamY, -d / 2 + 0.05], [sx * lx, beamY, d / 2 - 0.05], { depth: beamDepth, width: 0.32, flange: 0.04, web: 0.03 }));
    warningPlate(rig, [sx * (lx + 0.016), beamY, 1.1], [sx, 0, 0], 0.26);
    for (const s of [-1, 1]) boltedPlate(rig, "iron", [sx * (lx - 0.016) - (sx > 0 ? 0.24 : 0), beamY - 0.15, s > 0 ? 0.0125 : -0.0325], [sx * (lx - 0.016) + (sx > 0 ? 0 : 0.24), beamY + 0.15, s > 0 ? 0.0325 : -0.0125], [0, 0, s], 0.05);
  }
  rig.add("ochre", beam([-lx + 0.016, beamY, 0], [lx - 0.016, beamY, 0], { depth: 0.4, width: 0.26, flange: 0.035, web: 0.025 }));
  ladder(rig, [lx + 0.28, deck + 0.05, -lz], [lx + 0.28, postTop, -lz], [0, 0, 1], 0.42);

  // The trolley on the runway's bottom flange, the hoist under it, and its festoon along the runway.
  const flangeTop = beamY - 0.2 + 0.035, wheelY = flangeTop + 0.07;
  for (const x of [-0.2, 0.2]) for (const s of [-1, 1]) rig.add("steel", Manifold.cylinder(0.05, 0.07, 0.07, 18, true).translate(x, wheelY, s * 0.065));
  for (const s of [-1, 1]) {
    rig.add("plate", block([-0.34, h - 1.15, s > 0 ? 0.15 : -0.17], [0.34, wheelY + 0.1, s > 0 ? 0.17 : -0.15], 0.01));
    rig.add("fittings", ...[-0.2, 0.2].map(x => rod([x, wheelY, s * 0.02], [x, wheelY, s * 0.19], 0.02, 8)));
    hazard(rig, [-0.344, h - 1.15, s > 0 ? 0.168 : -0.19], [0.344, h - 0.97, s > 0 ? 0.19 : -0.168], 2, 0.09);
  }
  const drumY = h - 1.4, alongX = (length: number, r: number, from: number) => Manifold.cylinder(length, r, r, 24).rotate([0, 90, 0]).translate(from, drumY, 0);
  rig.add("graphite", block([-0.45, h - 1.22, -0.2], [0.62, h - 1.15, 0.2], 0.01), block([-0.45, drumY - 0.12, -0.12], [-0.33, h - 1.22, 0.12], 0.01));
  rig.add("shell", alongX(0.5, 0.17, -0.3), alongX(0.3, 0.13, 0.3));
  rig.add("steel", ...Array.from({ length: 5 }, (_, k) => alongX(0.08, 0.178, -0.27 + k * 0.09)));
  rig.add("graphite", alongX(0.03, 0.22, -0.31), alongX(0.03, 0.22, 0.2), ...[0.42, 0.48, 0.54].map(x => alongX(0.025, 0.145, x)));
  rig.add("brass", alongX(0.03, 0.14, 0.32));
  rig.addMesh("cable", cableRun([[lx - 0.25, beamY - 0.1, 0.16], [0.5, beamY - 0.1, 0.16]], 0.022, 0.18), cableRun([[0.5, beamY - 0.1, 0.16], [0.45, h - 1.18, 0.18]], 0.022));
  // The rope down to the hook block, its shackle and the spreader bar, and the slings down to the drone.
  const H = 4.55, scale = 0.55, spreaderY = 4.05, s = 1.15, hang = spreaderY - 0.35 - 1.1 * s;
  const { sheave } = hookBlock(rig, [0, H, 0], scale);
  for (const x of [-0.1, 0.05]) rig.add("fittings", rod([x, drumY - 0.16, 0.08], [x * 0.3, H + sheave + 0.1, 0.03], 0.02));
  rig.add("iron", Manifold.cylinder(0.04, 0.09, 0.09, 16, true).subtract(Manifold.cylinder(0.1, 0.06, 0.06, 16, true)).translate(0, spreaderY + 0.09, 0.03));
  rig.add("graphite", block([-0.6, spreaderY - 0.14, -0.09], [0.6, spreaderY, 0.09], 0.02));
  for (const sx of [-1, 1]) hazard(rig, [sx > 0 ? 0.6 : -0.76, spreaderY - 0.14, -0.09], [sx > 0 ? 0.76 : -0.6, spreaderY, 0.09], 2, 0.06);
  for (const x of [-0.6, 0.6]) rig.add("ochre", Manifold.hull([block([x - 0.04, spreaderY - 0.18, -0.04], [x + 0.04, spreaderY - 0.1, 0.04], 0.01),
    block([x * 0.75 - 0.05, hang + 1.0 * s, -0.05], [x * 0.75 + 0.05, hang + 1.06 * s, 0.05], 0.01)]));
  const body = drone([0, hang, 0], s, [1]);
  rig.add("graphite", body.graphite);
  rig.add("shell", body.chalk);
  rig.add("rubber", ...body.tyres, cylinderX(0.16, 0.23, 14).rotate(0, 0, 90).translate(-0.9, deck + 0.08, 1.4 + (random() - 0.5) * 0.4));
  const bay: FloorRect = [-w / 2 + 0.08, -d / 2 + 0.08, w / 2 - 0.08, d / 2 - 0.08], ring = 0.4;
  const stripes = hatchStripes(frameRects(bay, ring), deck);
  return [
    ...rig.placed(compose(slot.at, yawQuat(slot.yaw)), new Rig()).parts(slot.id),
    // A chalk deck plate inside the hatched ring, so the bay reads as a raised floor rather than a pit.
    meshPart(`${slot.id}-chalk`, place(slot, slab(bay[0] + ring, bay[1] + ring, bay[2] - ring, bay[3] - ring, deck + HATCH.lift)), PAINTS.chalk),
    meshPart(`${slot.id}-hatch-ochre`, place(slot, stripes.ochre), PAINTS.ochre),
    meshPart(`${slot.id}-hatch-graphite`, place(slot, stripes.graphite), PAINTS.graphite),
    meshPart(`${slot.id}-lights`, place(slot, concat(lights, slot.id)), DECO_LIGHT, false),
  ];
};

/** A cable drum on a low steel stand: two graphite flanges on a chrome axle, the coiled ochre rubber cable between them. */
export const reel = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const r = h / 2 - 0.02;
  const flanges = Manifold.union([-1, 1].map(s => cylinderX(0.08, r, 16).translate(s * (w / 2 - 0.06), r + 0.02, 0)));
  const stand = Manifold.union([-1, 1].map(s => block([s * (w / 2 - 0.06) - 0.07, 0, -d * 0.35], [s * (w / 2 - 0.06) + 0.07, 0.14, d * 0.35], 0.03)));
  // The axle's ends stand proud of each flange, short of the footprint's sides.
  const hubs = Manifold.union([-1, 1].map(s => cylinderX(0.1, r * 0.22, 16).translate(s * (w / 2 - 0.06), r + 0.02, 0)));
  return [
    meshPart(`${slot.id}-flanges`, place(slot, toMesh(flanges)), PAINTS.graphite),
    meshPart(`${slot.id}-stand`, place(slot, toMesh(stand)), PAINTS.iron),
    meshPart(`${slot.id}-hubs`, place(slot, toMesh(hubs)), PAINTS.chrome),
    meshPart(`${slot.id}-cable`, place(slot, toMesh(cylinderX(w - 0.2, r * 0.78, 16).translate(0, r + 0.02, 0))), made("rough", "ochre", 0.62)),
  ];
};

// ---- the Fabrication Court's press and the Shears' stage ----------------------------------------

/** The press hatch's orange: the room's most saturated surface, on the thing the room is for. */
const HATCH_ORANGE: Paint = { family: "trim", recipe: "enamel", tint: "colour", color: tone("terracotta", 0.72) };

/** The press hatch's leaf (y from `bottom` to `top`), which drops toward the plinth's top while the press is worked. */
const PRESS_HATCH = { bottom: 0.72, top: 2.62, plinth: 0.5 } as const;

/**
 * The Court's fabricator press (its landmark), a working hydraulic press. On a stepped, riveted graphite plinth: a
 * panelled chalk housing under the bolster, two riveted I-section columns at its back carrying the graphite crown
 * (a terracotta band round it, steel vent ribs on top, tie-rod nuts over the columns). Between bolster and crown the
 * work: an iron platen hazard-edged along its front, a graphite die with a pressed plate on it, and over them the ochre
 * ram head, hazard-edged where it closes, on its chrome ram out of a graphite gland in the crown, riding two chrome
 * guide pillars in brass bushes. On the crown the enamelled motor and its pump, terracotta hydraulic lines down into
 * the crown and the back; terracotta feeds up both sides into the bolster, a warning plate, and a cyan status strip
 * with two indicator lights. On its +z face the orange hatch, barred and handled in steel, proud of a graphite frame:
 * the press's work part, cracked open while it is worked, a gap over it showing the sealed engine parts (enamelled
 * canisters) in the recess behind it.
 */
export const fabricatorPress = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const front = d / 2;
  /** The bolster's top (the housing's), the platen's, the ram head's underside and top, and the crown's underside. */
  const Y = { bolster: 2.8, platen: 2.9, head: [3.06, 3.22], crown: 3.48 } as const;
  // The recess behind the hatch, cut through its frame into the housing. The frame's cut stands 3 mm wider than the
  // housing's, so the two never share the recess's walls.
  const recess = (grow: number) => block([-1.0 - grow, PRESS_HATCH.bottom + 0.03 - grow, front - 0.9], [1.0 + grow, PRESS_HATCH.top - 0.04 + grow, front + 0.1], 0.02);
  const plinth = Manifold.union([block([-w / 2, 0, -d / 2], [w / 2, 0.28, d / 2], 0.06),
    block([-w / 2 + 0.12, 0.26, -d / 2 + 0.1], [w / 2 - 0.12, PRESS_HATCH.plinth, d / 2 - 0.08], 0.05)]);
  // The sealed engine parts in the recess: two canisters standing on its floor.
  const canisters = Manifold.union([-0.45, 0.42].map(x => cylinderY(1.25, 0.26, 16).translate(x, PRESS_HATCH.bottom + 0.66, front - 0.62)));
  // The hatch's frame round the recess; its two hinge bars and handle ride the hatch.
  const frame = block([-1.28, 0.6, front - 0.46], [1.28, Y.bolster - 0.02, front - 0.2], 0.06).subtract(recess(0.003));
  const hardware: Manifold[] = [
    ...[1.2, 2.1].map(y => block([-1.12, y, front - 0.16], [1.12, y + 0.12, front - 0.06], 0.02)),
    block([0.66, 1.45, front - 0.14], [0.8, 1.95, front - 0.02], 0.02),
  ];
  const housing = block([-1.58, 0.5, -d / 2 + 0.2], [1.58, Y.bolster, front - 0.3], 0.1).subtract(recess(0));
  const door = block([-1.06, PRESS_HATCH.bottom, front - 0.32], [1.06, PRESS_HATCH.top, front - 0.14], 0.05);
  const rig = new Rig();
  // The frame: columns at the back, the crown, its ribs and the tie rods' nuts.
  for (const s of [-1, 1]) {
    rig.add("plate", post([s * 1.8, PRESS_HATCH.plinth, -0.65], Y.crown - PRESS_HATCH.plinth, { depth: 0.5, width: 0.36, flange: 0.05, web: 0.04 }));
    rig.add("fittings", ...bolts([[s * 1.8, h - 0.3, -0.8], [s * 1.8, h - 0.3, -0.5]], [0, 1, 0], 0.05, 0.05));
  }
  rig.add("graphite", block([-w / 2 + 0.05, Y.crown, -d / 2 + 0.1], [w / 2 - 0.05, h - 0.3, d / 2 - 0.1], 0.05));
  rig.add("terracotta", block([-w / 2 + 0.03, Y.crown + 0.08, -d / 2 + 0.08], [w / 2 - 0.03, Y.crown + 0.15, d / 2 - 0.08], 0.01));
  rig.add("iron", ...[-1.2, -0.4, 0.4, 1.2].map(x => block([x - 0.12, h - 0.34, -d / 2 + 0.3], [x + 0.12, h, d / 2 - 0.3], 0.03)));
  // The work: platen, die and pressed plate; the ram head on its ram and guide pillars.
  rig.add("iron", block([-1.7, Y.bolster, -d / 2 + 0.25], [1.7, Y.platen, front - 0.18], 0.015));
  hazard(rig, [-1.702, Y.bolster - 0.002, front - 0.25], [1.702, Y.platen + 0.002, front - 0.178], 2, 0.1);
  rig.add("graphite", block([-1.0, Y.platen, -0.55], [1.0, Y.platen + 0.07, 0.85], 0.012));
  rig.add("steel", block([-0.6, Y.platen + 0.07, -0.2], [0.5, Y.platen + 0.085, 0.6], 0.004));
  rig.add("ochre", block([-1.4, Y.head[0], -0.6], [1.4, Y.head[1], 0.9], 0.02));
  hazard(rig, [-1.402, Y.head[0] - 0.002, 0.88], [1.402, Y.head[1] + 0.002, 0.902], 2, 0.1);
  rig.add("chrome", rod([0, Y.head[1], 0.15], [0, Y.crown, 0.15], 0.22, 28), ...[-1.3, 1.3].map(x => rod([x, Y.platen, 0.15], [x, Y.crown, 0.15], 0.05, 14)));
  rig.add("graphite", rod([0, Y.crown - 0.08, 0.15], [0, Y.crown, 0.15], 0.3, 28));
  rig.add("brass", ...[-1.3, 1.3].map(x => rod([x, Y.head[0] - 0.02, 0.15], [x, Y.head[1] + 0.02, 0.15], 0.09, 16)));
  // The power pack on the crown: motor, finned and banded, its pump, and the lines down into the crown and the back.
  const motor = (length: number, r: number, from: number) => Manifold.cylinder(length, r, r, 24).rotate([0, 90, 0]).translate(from, h + 0.2, -0.95);
  rig.add("shell", motor(0.75, 0.2, -1.45));
  rig.add("graphite", ...[-1.3, -1.2, -1.1, -1.0].map(x => motor(0.03, 0.225, x)), block([-0.7, h, -1.12], [-0.4, h + 0.32, -0.78], 0.015));
  rig.add("brass", motor(0.04, 0.21, -0.82));
  rig.add("terracotta", rod([-0.4, h + 0.18, -0.95], [0.05, h + 0.18, -0.95], 0.035, 10), rod([0.05, h + 0.18, -0.95], [0.05, h - 0.32, -0.95], 0.035, 10),
    Manifold.sphere(0.035, 10).translate(0.05, h + 0.18, -0.95), rod([-0.55, h + 0.02, -1.12], [-0.55, h + 0.02, -d / 2 - 0.02], 0.03, 10),
    rod([-0.55, h + 0.02, -d / 2 - 0.02], [-0.55, 2.55, -d / 2 - 0.02], 0.03, 10), Manifold.sphere(0.03, 10).translate(-0.55, h + 0.02, -d / 2 - 0.02));
  rig.add("graphite", block([-0.72, 2.3, -d / 2 - 0.06], [-0.38, 2.6, -d / 2 + 0.2], 0.015));
  // Feeds up both sides into the bolster, and a warning plate on the housing by the work.
  for (const s of [-1, 1]) rig.add("terracotta", rod([s * 1.66, PRESS_HATCH.plinth, 0.45], [s * 1.66, Y.bolster, 0.45], 0.07, 12));
  warningPlate(rig, [1.42, 1.62, front - 0.3], [0, 0, 1], 0.24);
  const lights = [
    toMesh(block([-1.0, Y.crown + 0.2, d / 2 - 0.11], [1.0, Y.crown + 0.26, d / 2 - 0.09], 0.01)),
    ...[-1, 1].map(s => toMesh(block([s * 1.42 - 0.07, 2.3, front - 0.31], [s * 1.42 + 0.07, 2.52, front - 0.28], 0.01))),
  ];
  // Everything fitted to the housing's faces never occludes: its occlusion printed dark blotches across the chalk.
  const fitted = (part: Part): Part => ({ ...part, occludes: false });
  // The hatch, its bars and handle are drawn in the slot's frame, at the work part's origin.
  workPart(slot, ctx, [0, 0, 0], { move: [0, -0.35, 0] }, [
    fitted(meshPart(`${slot.id}-hatch`, toMesh(door), HATCH_ORANGE)),
    fitted(meshPart(`${slot.id}-hatch-hardware`, toMesh(Manifold.union(hardware)), PAINTS.steel)),
  ]);
  return [
    meshPart(`${slot.id}-plinth`, place(slot, toMesh(plinth)), made("metal", "graphite", 0.5)),
    meshPart(`${slot.id}-canisters`, place(slot, toMesh(canisters)), PAINTS.shell),
    fitted(meshPart(`${slot.id}-fittings`, place(slot, toMesh(frame)), PAINTS.graphite)),
    meshPart(`${slot.id}-housing`, place(slot, toMesh(housing)), made("enamel", "chalk", 0.72)),
    ...rig.placed(compose(slot.at, yawQuat(slot.yaw)), new Rig()).parts(`${slot.id}-press`),
    readout(`${slot.id}-status`, place(slot, concat(lights, slot.id))),
  ];
};

/** The named machine's stage: a steel plinth under a panelled chalk top, its edge hatched ochre and graphite. */
export const dais = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const stripes = hatchStripes(frameRects([-w / 2 + 0.12, -d / 2 + 0.12, w / 2 - 0.12, d / 2 - 0.12], 0.3), h);
  return [
    meshPart(`${slot.id}-plinth`, place(slot, toMesh(block([-w / 2, 0, -d / 2], [w / 2, 0.14, d / 2], 0.05))), PAINTS.iron),
    meshPart(`${slot.id}-top`, place(slot, toMesh(block([-w / 2 + 0.06, 0.1, -d / 2 + 0.06], [w / 2 - 0.06, h, d / 2 - 0.06], 0.06))), made("enamel", "chalk", 0.72)),
    meshPart(`${slot.id}-hatch-ochre`, place(slot, stripes.ochre), PAINTS.ochre),
    meshPart(`${slot.id}-hatch-graphite`, place(slot, stripes.graphite), PAINTS.graphite),
  ];
};

/**
 * A welding bench (sparks-ready) standing against a wall on its −z side: a bare steel table top and vise on graphite
 * legs over a shelf, the vise's ochre handle, an enamelled work piece with a glowing seam, a terracotta welding screen
 * in a panelled graphite frame along the back edge under an extractor hood, and two ochre gas bottles at the free end
 * under their brass regulators.
 */
export const weldingBench = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const table = [-w / 2, w / 2 - 0.62] as const, back = -d / 2, mid = (table[0] + table[1]) / 2, hood = 2.2;
  // The top and the vise on it.
  const steel = Manifold.union([block([table[0], h - 0.1, back + 0.04], [table[1], h, d / 2], 0.03),
    block([table[0] + 0.12, h, d / 2 - 0.34], [table[0] + 0.46, h + 0.2, d / 2 - 0.06], 0.03)]);
  const legs = Manifold.union([
    block([table[0] + 0.08, 0.24, back + 0.12], [table[1] - 0.08, 0.3, d / 2 - 0.08], 0.015),
    ...table.flatMap(x => [back + 0.14, d / 2 - 0.1].map(z => block([x + (x < 0 ? 0.06 : -0.14), 0, z - 0.04], [x + (x < 0 ? 0.14 : -0.06), h - 0.1, z + 0.04], 0.015))),
  ]);
  // The screen's frame and the hood and duct over it.
  const hoodFrame = Manifold.union([
    block([mid - 0.78, h, back + 0.04], [mid + 0.78, h + 1.34, back + 0.14], 0.03).subtract(block([mid - 0.7, h + 0.08, back], [mid + 0.7, h + 1.26, back + 0.2], 0.01)),
    block([mid - 0.7, hood, back + 0.04], [mid + 0.7, hood + 0.25, back + 0.72], 0.04),
    block([mid - 0.2, hood + 0.25, back + 0.04], [mid + 0.2, 3.3, back + 0.3], 0.03),
  ]);
  // Each regulator sits on its bottle's domed top.
  const regulators = Manifold.union([0, 1].map(k => cylinderY(0.12, 0.075, 10).translate(w / 2 - 0.46 + k * 0.3, 1.25, back + 0.3)));
  // The screen stands in its frame up to the hood, never into it (their corners' chamfers would share a plane).
  const screen = block([mid - 0.7, h + 0.08, back + 0.07], [mid + 0.7, Math.min(h + 1.26, hood), back + 0.11], 0.01);
  const piece = block([mid - 0.32, h, -0.12], [mid + 0.32, h + 0.06, 0.22], 0.015);
  const bottles = Manifold.union([0, 1].map(k => Manifold.union([cylinderY(1.1, 0.14, 14).translate(w / 2 - 0.46 + k * 0.3, 0.55 + 0.02, back + 0.3),
    manifold().Manifold.sphere(0.14, 14).scale([1, 0.6, 1]).translate(w / 2 - 0.46 + k * 0.3, 1.12, back + 0.3)])));
  const handle = block([table[0] + 0.02, h + 0.06, d / 2 - 0.22], [table[0] + 0.56, h + 0.1, d / 2 - 0.18], 0.01);
  return [
    meshPart(`${slot.id}-top`, place(slot, toMesh(steel)), PAINTS.steel),
    meshPart(`${slot.id}-legs`, place(slot, toMesh(legs)), PAINTS.graphite),
    meshPart(`${slot.id}-hood`, place(slot, toMesh(hoodFrame)), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-regulators`, place(slot, toMesh(regulators)), PAINTS.brass),
    meshPart(`${slot.id}-screen`, place(slot, toMesh(screen)), PAINTS.terracotta),
    meshPart(`${slot.id}-piece`, place(slot, toMesh(piece)), PAINTS.shell),
    meshPart(`${slot.id}-ochre`, place(slot, toMesh(Manifold.union([bottles, handle]))), PAINTS.ochre),
    meshPart(`${slot.id}-seam`, place(slot, toMesh(block([mid - 0.26, h + 0.06, 0.03], [mid + 0.26, h + 0.085, 0.07], 0.008))), AMBER_LIGHT, false),
  ];
};

// ---- arch recess fittings -----------------------------------------------------------------------

/**
 * Industrial panelling in a blind arch recess (the working deck's walls): graphite ribs a hair proud of the
 * recess back, dividing it into panels, a rail across at mid-height and on the spring, and an ochre stencil plate.
 */
export function panelRecess(plan: WallPlan, bay: Bay, recess: number): RecessPanel {
  const { from, to, sill, spring } = bay.arch;
  const r = (to - from) / 2, centre = from + r, w = recess - 0.05;
  const ribs: Manifold[] = [];
  for (const k of [-1, 1]) {
    const u = centre + (k * r) / 2.4, top = spring + Math.sqrt(r * r - (u - centre) ** 2) - 0.04;
    ribs.push(bar([u, sill + 0.02], [u, top], 0.14, 0.1, w, 0));
  }
  for (const v of [sill + (spring - sill) * 0.45, spring]) ribs.push(bar([from + 0.02, v], [to - 0.02, v], 0.12, 0.1, w, 0));
  // The plate stands between the ribs: a narrow bay's ribs close in on it.
  const half = Math.min(0.36, r / 2.4 - 0.1);
  const plate = block([centre - half, spring + r * 0.38, recess - 0.1], [centre + half, spring + r * 0.38 + 0.3, recess - 0.02], 0.02);
  return { ribs: transform(toMesh(manifold().Manifold.union(ribs)), plan.frame.matrix), plates: transform(toMesh(plate), plan.frame.matrix) };
}

/** A panelled recess's meshes: graphite ribs and an ochre stencil plate. */
export interface RecessPanel { ribs: MeshData; plates: MeshData }

/** Panelled recesses drawn as parts. Like the pilasters, the ribs never occlude: they would blotch the recess. */
export function panelParts(name: string, panels: readonly RecessPanel[]): Part[] {
  return panels.length ? [
    meshPart(`${name}-ribs`, concat(panels.map(panel => panel.ribs), name), PAINTS.graphite, false),
    meshPart(`${name}-plates`, concat(panels.map(panel => panel.plates), name), PAINTS.ochre),
  ] : [];
}

/** What a board holds: a workshop's hand tools, or the Recovery Deck's spare drone parts. */
type BoardSet = "tools" | "parts";

/**
 * The space a blind arch recess gives a board: inside its jambs, from just over the sill to where the head still
 * clears the board's top corners. A tool board hangs at its foot and uses only the height it needs.
 */
export function boardRect({ arch }: Bay): [number, number, number, number] {
  const r = (arch.to - arch.from) / 2;
  return [arch.from + 0.22, arch.sill + 0.25, arch.to - 0.22, Math.min(arch.spring + r * 0.35, crownOf(arch) - 0.3)];
}

/**
 * A tool board's meshes: the board, the shadow outlines painted on it, and its rim, shelf, tools and pegs by material;
 * `top` is the highest anything on it stands (wall-plane v).
 */
export interface ToolBoard { board: MeshData; outlines: MeshData | null; tools: Rig; top: number }

/**
 * A modelled tool hung on a board, built in its own frame at life size: x along the board, y up, z out of the board's
 * face toward the viewer, the origin where its (first) peg leaves the face. `rise`, `drop` and `width` bound it.
 */
interface HungTool { width: number; rise: number; drop: number; build(rig: Rig): void }

/** A steel peg out of the board's face at (x, y), `out` long on a round foot, its tip turned up so what hangs stays on. */
function peg(rig: Rig, x: number, y: number, out = 0.075, r = 0.007): void {
  const { Manifold } = manifold();
  rig.add("fittings", Manifold.cylinder(0.006, r * 2.2, r * 2.2, 12).translate(x, y, 0),
    rod([x, y, 0], [x, y, out], r, 8), rod([x, y, out - r * 0.5], [x, y + 0.025, out + 0.006], r, 8));
}
/** A ring about the z axis: centreline radius `R`, a round section of radius `r` in `sides`. */
function loop(R: number, r: number, segments = 32, sides = 10): Manifold {
  return revolve(Array.from({ length: sides }, (_, k): Vec2 => [R + r * Math.cos((k / sides) * Math.PI * 2), r * Math.sin((k / sides) * Math.PI * 2)]), segments).rotate(90, 0, 0);
}
/** A cylinder about the z axis from z0 to z1 at (x, y). */
const drum = (x: number, y: number, z0: number, z1: number, r: number, segments = 20) => manifold().Manifold.cylinder(z1 - z0, r, r, segments).translate(x, y, z0);
/** A cylinder down the y axis from y0 to y1 (y1 < y0) at (x, z), radius r0 at y0 and r1 at y1. */
const stem = (x: number, z: number, y0: number, y1: number, r0: number, r1 = r0, segments = 10) =>
  manifold().Manifold.cylinder(y0 - y1, r1, r0, segments).rotate(-90, 0, 0).translate(x, y1, z);

/**
 * The workshop's hand tools, grouped as a fitter lays out a shadow board: spanners, an adjustable wrench and a socket
 * rail; a claw hammer and a mallet; screwdrivers in their rack; calipers and a try square; a hank of cable and an oil
 * can; pliers, a hacksaw and G-clamps; ear defenders.
 */
const HAND_TOOLS: readonly HungTool[] = [
  // Three combination spanners of rising size, each hung by its ring end, its open jaw at the foot.
  { width: 0.21, rise: 0.035, drop: 0.25, build(rig) {
    const { CrossSection } = manifold();
    for (let k = 0; k < 3; k++) {
      const s = 0.8 + 0.15 * k, x = (k - 1) * 0.07, hole = 0.013 * s, length = 0.19 * s, y = 0.006 - hole;
      peg(rig, x, 0);
      const jaw = CrossSection.circle(0.027 * s, 24).translate(x, y - length)
        .subtract(CrossSection.square([0.021 * s, 0.06 * s], true).rotate(15).translate(x + 0.006 * s, y - length - 0.03 * s));
      const shank = CrossSection.hull([CrossSection.circle(0.008 * s, 12).translate(x, y - 0.03 * s), CrossSection.circle(0.0105 * s, 12).translate(x, y - length + 0.03 * s)]);
      const spanner = CrossSection.union([CrossSection.circle(0.024 * s, 24).translate(x, y), shank, jaw]).subtract(CrossSection.circle(hole, 16).translate(x, y));
      rig.add("steel", spanner.extrude(0.009).translate(0, 0, 0.03));
    }
  } },
  // An adjustable wrench hung by the hole in its handle, its head at the foot: the jaw open to the right over a brass worm.
  { width: 0.1, rise: 0.035, drop: 0.25, build(rig) {
    const { CrossSection, Manifold } = manifold();
    peg(rig, 0, 0);
    const hole = 0.011, y = 0.006 - hole, z = 0.03, head = y - 0.205;
    const handle = CrossSection.hull([CrossSection.circle(0.02, 20).translate(0, y), CrossSection.circle(0.013, 12).translate(0, y - 0.17)]);
    const jaw = CrossSection.circle(0.036, 28).translate(0, head).subtract(CrossSection.square([0.05, 0.02], true).translate(0.03, head - 0.008));
    rig.add("steel", CrossSection.union([handle, jaw]).subtract(CrossSection.circle(hole, 16).translate(0, y)).extrude(0.012).translate(0, 0, z));
    rig.add("brass", Manifold.cylinder(0.026, 0.008, 0.008, 12).rotate(0, 90, 0).translate(-0.013, head - 0.025, z + 0.006));
  } },
  // A socket rail resting on two pegs: six sockets of rising size clipped under it, smallest first.
  { width: 0.27, rise: 0.03, drop: 0.06, build(rig) {
    for (const x of [-0.118, 0.118]) peg(rig, x, 0);
    rig.add("iron", block([-0.132, 0.007, 0.024], [0.132, 0.022, 0.046], 0.003));
    let x = -0.1;
    for (let k = 0; k < 6; k++) {
      const r = 0.009 + 0.0022 * k;
      x += r;
      // Each socket starts inside the rail, so its top never lies in the rail's underside.
      rig.add("steel", stem(x, 0.026 + r, 0.012, -0.022 - 0.004 * k, r, r, 14));
      x += r + 0.006;
    }
  } },
  // A claw hammer, its head resting on two pegs either side of its ochre shaft, a black rubber grip at its foot.
  { width: 0.16, rise: 0.045, drop: 0.3, build(rig) {
    const { Manifold } = manifold();
    for (const x of [-0.026, 0.026]) peg(rig, x, 0);
    const y = 0.022, z = 0.04;
    rig.add("steel",
      block([-0.018, y - 0.015, z - 0.014], [0.018, y + 0.017, z + 0.014], 0.004),
      Manifold.cylinder(0.05, 0.0145, 0.0165, 18).rotate(0, 90, 0).translate(0.015, y, z),
      Manifold.hull([[-0.017, y - 0.013, z - 0.012], [-0.017, y + 0.016, z - 0.012], [-0.017, y - 0.013, z + 0.012], [-0.017, y + 0.016, z + 0.012],
        [-0.05, y + 0.012, z - 0.011], [-0.05, y + 0.012, z + 0.011], [-0.083, y - 0.028, z - 0.008], [-0.083, y - 0.022, z + 0.008], [-0.083, y - 0.022, z - 0.008], [-0.083, y - 0.028, z + 0.008]]));
    // The grip starts where the shaft ends: the two never overlap, so no face of one lies in a face of the other.
    rig.add("ochre", stem(0, z, y, y - 0.19, 0.011, 0.013));
    rig.add("rubber", stem(0, z, y - 0.19, y - 0.3, 0.0145, 0.0155));
  } },
  // A mallet, its chalk nylon head capped in black rubber, resting on two pegs either side of its ochre handle.
  { width: 0.15, rise: 0.06, drop: 0.27, build(rig) {
    const { Manifold } = manifold();
    for (const x of [-0.03, 0.03]) peg(rig, x, 0);
    const y = 0.031, z = 0.045;
    const across = (x0: number, x1: number, r: number) => Manifold.cylinder(x1 - x0, r, r, 20).rotate(0, 90, 0).translate(x0, y, z);
    // The caps stand a little proud of the head, so no face of one lies in a face of the other.
    rig.add("shell", across(-0.05, 0.05, 0.024));
    rig.add("rubber", across(-0.066, -0.045, 0.027), across(0.045, 0.066, 0.027));
    rig.add("ochre", stem(0, z, y, y - 0.29, 0.01, 0.012));
  } },
  // Four screwdrivers in a steel rack on two gussets, ochre and black handles over steel shafts of rising length.
  { width: 0.21, rise: 0.135, drop: 0.2, build(rig) {
    rig.add("iron", block([-0.1, -0.006, 0], [0.1, 0.006, 0.065], 0.002),
      ...[-0.085, 0.085].map(x => gusset([x, -0.006, 0], [0, 0, 1], [0, -1, 0], 0.05, 0.05, 0.006)));
    for (let k = 0; k < 4; k++) {
      const x = -0.066 + 0.044 * k, z = 0.035, top = 0.018 + 0.085 + 0.008 * k, shaft = 0.09 + 0.03 * k;
      rig.add("steel", stem(x, z, 0.018, -shaft, 0.0045), stem(x, z, 0.019, 0.004, 0.008),
        block([x - 0.006, -shaft - 0.012, z - 0.0016], [x + 0.006, -shaft + 0.004, z + 0.0016], 0.0006));
      rig.add(k % 2 ? "rubber" : "ochre", stem(x, z, top, 0.018, 0.0125, 0.014, 8),
        manifold().Manifold.sphere(0.0125, 12).scale([1, 0.5, 1]).translate(x, top, z));
    }
  } },
  // Vernier calipers hung by the hole in their beam: the fixed jaw at the foot, the slider's jaw closed on it, a brass thumb wheel.
  { width: 0.1, rise: 0.035, drop: 0.27, build(rig) {
    const { CrossSection } = manifold();
    peg(rig, 0, 0);
    const hole = 0.0085, y = 0.006 - hole, foot = y - 0.255;
    const beam = CrossSection.square([0.026, 0.27], true).translate(0, y - 0.12).subtract(CrossSection.circle(hole, 16).translate(0, y));
    const fixed = new CrossSection([[[0.012, foot], [0.072, foot + 0.004], [0.072, foot + 0.012], [0.012, foot + 0.035]]]);
    rig.add("steel", CrossSection.union([beam, fixed]).extrude(0.005).translate(0, 0, 0.033),
      block([-0.017, foot + 0.055, 0.027], [0.02, foot + 0.1, 0.043], 0.003),
      new CrossSection([[[0.012, foot + 0.055], [0.07, foot + 0.013], [0.07, foot + 0.017], [0.012, foot + 0.085]]]).extrude(0.005).translate(0, 0, 0.031));
    rig.add("brass", drum(-0.024, foot + 0.05, 0.028, 0.04, 0.009, 14));
  } },
  // A try square resting by its stock on two pegs, brass-riveted iron, its steel blade hanging from the stock's end.
  { width: 0.1, rise: 0.04, drop: 0.22, build(rig) {
    for (const x of [-0.03, 0]) peg(rig, x, 0);
    const y = 0.007, z = 0.034;
    rig.add("iron", block([-0.045, y, z - 0.011], [0.042, y + 0.026, z + 0.011], 0.003));
    rig.add("brass", ...[-0.03, -0.005].map(x => drum(x, y + 0.013, z + 0.009, z + 0.014, 0.004, 8)));
    rig.add("steel", block([0.012, y - 0.215, z - 0.002], [0.04, y + 0.02, z + 0.002], 0.001));
  } },
  // A hank of cable over a J-hook on a bolted plate: five turns, an ochre strap round their foot, the plug end hanging.
  { width: 0.24, rise: 0.06, drop: 0.3, build(rig) {
    rig.add("iron", block([-0.025, -0.035, 0], [0.025, 0.035, 0.008], 0.002), rod([0, 0, 0.004], [0, 0, 0.1], 0.01, 10), rod([0, -0.003, 0.095], [0, 0.045, 0.11], 0.01, 10));
    rig.add("fittings", ...bolts([[0, 0.024, 0.008], [0, -0.024, 0.008]], [0, 0, 1], 0.006, 0.005));
    const r = 0.009;
    for (let k = 0; k < 5; k++) {
      const R = 0.09 * (0.94 + 0.03 * k);
      rig.add("rubber", loop(R, r, 24, 7).translate(0, 0.01 + r - R, 0).rotate(0, (k - 2) * 7, (k - 2) * 4).translate(0, 0, 0.032 + 0.011 * k));
    }
    const bottom = 0.01 + 2 * r - 2 * 0.09;
    rig.add("shroud", block([-0.014, bottom - 0.02, 0.012], [0.014, bottom + 0.024, 0.098], 0.004));
    rig.add("rubber", rod([0.02, bottom + 0.01, 0.07], [0.04, bottom - 0.1, 0.075], r, 10));
    rig.add("brass", stem(0.04, 0.075, bottom - 0.095, bottom - 0.135, 0.016, 0.014, 14));
    rig.add("fittings", ...[-0.006, 0.006].map(dx => stem(0.04 + dx, 0.075, bottom - 0.13, bottom - 0.15, 0.0025)));
  } },
  // A brass oil can in a steel ring bracket, its long spout up and out: where the board's owner greases the hoists.
  { width: 0.13, rise: 0.14, drop: 0.05, build(rig) {
    const z = 0.06;
    rig.add("brass", revolve([[0, -0.05], [0.045, -0.05], [0.047, -0.045], [0.047, 0.02], [0.04, 0.03], [0.014, 0.07], [0.01, 0.076], [0, 0.076]], 28).translate(0, 0, z));
    rig.add("iron", revolve(Array.from({ length: 8 }, (_, k): Vec2 => [0.052 + 0.005 * Math.cos((k / 8) * Math.PI * 2), 0.005 * Math.sin((k / 8) * Math.PI * 2)]), 28).translate(0, -0.02, z),
      block([-0.04, -0.035, 0], [0.04, -0.005, 0.006], 0.002), ...[-1, 1].map(s => rod([s * 0.03, -0.02, 0.003], [s * 0.03, -0.02, z - 0.04], 0.005, 8)));
    rig.add("steel", rod([0, 0.072, z], [0.07, 0.14, z], 0.005, 8), block([0.036, 0.0, z - 0.008], [0.062, 0.012, z + 0.008], 0.003));
  } },
  // Slip-joint pliers hung by the crotch of their handles: steel jaws up over a brass pivot, ochre cushion grips.
  { width: 0.11, rise: 0.11, drop: 0.22, build(rig) {
    const { CrossSection, Manifold } = manifold();
    peg(rig, 0, 0);
    const z = 0.038;
    rig.add("steel", CrossSection.hull([CrossSection.circle(0.017, 20).translate(0, 0.042), CrossSection.circle(0.006, 12).translate(0, 0.11)]).extrude(0.014).translate(0, 0, z - 0.007));
    rig.add("brass", drum(0, 0.042, z + 0.006, z + 0.011, 0.008, 12));
    for (const s of [-1, 1]) {
      rig.add("steel", rod([s * 0.006, 0.032, z], [s * 0.03, -0.06, z], 0.007, 8));
      rig.add("ochre", rod([s * 0.029, -0.055, z], [s * 0.046, -0.2, z], 0.011, 10), Manifold.sphere(0.011, 10).translate(s * 0.046, -0.2, z));
    }
  } },
  // A hacksaw resting by its bow on two pegs: the steel frame, the blade across its foot, an ochre pistol grip at its end.
  { width: 0.42, rise: 0.035, drop: 0.17, build(rig) {
    const { CrossSection } = manifold();
    for (const x of [-0.12, 0.04]) peg(rig, x, 0);
    const y = 0.007, z = 0.035;
    const frame = CrossSection.union([
      CrossSection.square([0.3, 0.014], true).translate(-0.05, y + 0.007),
      CrossSection.square([0.014, 0.12], true).translate(-0.193, y - 0.04),
      CrossSection.square([0.014, 0.12], true).translate(0.093, y - 0.04),
    ]);
    rig.add("steel", frame.extrude(0.01).translate(0, 0, z - 0.005),
      CrossSection.square([0.286, 0.012], true).translate(-0.05, y - 0.087).extrude(0.003).translate(0, 0, z - 0.0015));
    rig.add("brass", drum(-0.193, y - 0.087, z - 0.012, z + 0.012, 0.009, 12));
    rig.add("ochre", new CrossSection([[[0.095, -0.08], [0.18, -0.165], [0.21, -0.14], [0.13, -0.01], [0.095, -0.01]]]).extrude(0.022).translate(0, 0, z - 0.011));
  } },
  // Two G-clamps of different sizes, each hung by the throat over its own peg: iron frames, steel screws, brass pads.
  { width: 0.2, rise: 0.03, drop: 0.15, build(rig) {
    const { CrossSection } = manifold();
    const z = 0.03;
    for (const [x, s] of [[-0.05, 0.85], [0.05, 1]] as const) {
      peg(rig, x, 0);
      const back = x - 0.01, t = 0.016 * s, throat = 0.075 * s, reach = 0.05 * s, top = 0.007, foot = top - throat;
      const frame = CrossSection.square([reach + t, throat + 2 * t]).translate(back - t, foot - t)
        .subtract(CrossSection.square([reach + 0.05, throat]).translate(back, foot));
      rig.add("iron", frame.extrude(0.014).translate(0, 0, z));
      const screw = back + reach - 0.012 * s, low = foot - t - 0.045 * s;
      rig.add("steel", stem(screw, z + 0.007, foot + 0.03 * s, low, 0.004),
        rod([screw - 0.022 * s, low, z + 0.007], [screw + 0.022 * s, low, z + 0.007], 0.003, 8));
      rig.add("brass", stem(screw, z + 0.007, foot + 0.036 * s, foot + 0.026 * s, 0.009, 0.009, 12));
    }
  } },
  // Ear defenders hung by their ochre headband over a peg, the black cups at its ends.
  { width: 0.2, rise: 0.03, drop: 0.21, build(rig) {
    const { CrossSection, Manifold } = manifold();
    peg(rig, 0, 0);
    const z = 0.04, R = 0.078, t = 0.012, cy = 0.007 - (R - t);
    const arc = CrossSection.circle(R, 40).subtract(CrossSection.circle(R - t, 40)).translate(0, cy)
      .intersect(CrossSection.square([2 * R + 0.01, R + 0.01]).translate(-R - 0.005, cy));
    const arms = [-1, 1].map(s => CrossSection.square([t, 0.05]).translate(s < 0 ? -R : R - t, cy - 0.05));
    rig.add("ochre", CrossSection.union([arc, ...arms]).extrude(0.024).translate(0, 0, z - 0.012));
    rig.add("rubber", ...[-1, 1].map(s => Manifold.sphere(0.05, 16).scale([0.45, 1, 0.8]).translate(s * (R - t / 2), cy - 0.095, z)));
  } },
];

/** The Recovery Deck's spare drone parts: a wheel, a gripper claw, an arm segment between its joints, a sensor head on its bracket. */
const DRONE_PARTS: readonly HungTool[] = [
  // A wheel hung through its hub: a black tyre on an ochre hub, a steel bush and five wheel bolts.
  { width: 0.4, rise: 0.04, drop: 0.21, build(rig) {
    peg(rig, 0, 0, 0.13, 0.009);
    const y = 0.009 - 0.02, z = 0.06;
    rig.add("rubber", loop(0.15, 0.044, 40).scale([1, 1, 1.05]).translate(0, y, z));
    rig.add("ochre", drum(0, y, 0.022, 0.098, 0.112, 32).subtract(drum(0, y, 0, 0.12, 0.03)));
    rig.add("steel", drum(0, y, 0.018, 0.104, 0.03, 20).subtract(drum(0, y, 0, 0.12, 0.02)));
    rig.add("fittings", ...bolts(Array.from({ length: 5 }, (_, k): Vec3 => [0.065 * Math.cos((k / 5) * Math.PI * 2 + 0.3), y + 0.065 * Math.sin((k / 5) * Math.PI * 2 + 0.3), 0.098]), [0, 0, 1], 0.009, 0.008));
  } },
  // A gripper claw hung by the eye on its wrist: an ochre wrist drum, a steel palm, two fingers with rubber pads, a ram between.
  { width: 0.18, rise: 0.04, drop: 0.33, build(rig) {
    peg(rig, 0, 0, 0.09);
    const hole = 0.011, y = 0.006 - hole, z = 0.045;
    rig.add("steel", drum(0, y, 0.035, 0.056, 0.024).subtract(drum(0, y, 0, 0.1, hole)),
      block([-0.06, -0.155, 0.018], [0.06, -0.11, 0.072], 0.006));
    rig.add("ochre", stem(0, z, y - 0.012, -0.112, 0.036, 0.036, 18));
    for (const s of [-1, 1]) {
      rig.add("steel", block([-0.013, -0.16, -0.017], [0.013, 0, 0.017], 0.004).rotate(0, 0, s * 8).translate(s * 0.045, -0.15, z));
      rig.add("rubber", block([-0.007, -0.075, -0.015], [0.007, 0, 0.015], 0.003).rotate(0, 0, s * 8).translate(s * 0.045 - s * 0.018 + s * 0.011, -0.23, z));
    }
    rig.add("fittings", rod([-0.03, -0.13, 0.075], [0.03, -0.13, 0.075], 0.006, 8));
  } },
  // An arm segment hung by its upper joint: an ochre box arm between steel joint drums with brass caps, its cable along it.
  { width: 0.24, rise: 0.04, drop: 0.4, build(rig) {
    peg(rig, 0, 0, 0.1);
    const hole = 0.014, a: Vec2 = [0, 0.006 - hole], b: Vec2 = [0.11, 0.006 - hole - 0.33];
    const angle = (Math.atan2(b[0] - a[0], a[1] - b[1]) * 180) / Math.PI, length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [x, y] of [a, b]) {
      rig.add("steel", drum(x, y, 0.024, 0.086, 0.042, 24).subtract(drum(x, y, 0, 0.12, hole)));
      rig.add("brass", drum(x, y, 0.086, 0.092, 0.03, 24).subtract(drum(x, y, 0, 0.12, hole)));
    }
    rig.add("ochre", block([-0.027, -length + 0.03, 0.032], [0.027, -0.03, 0.078], 0.008).rotate(0, 0, angle).translate(a[0], a[1], 0));
    rig.add("cable", rod([a[0] + 0.03, a[1] - 0.045, 0.082], [b[0] - 0.005, b[1] + 0.06, 0.082], 0.006, 8));
  } },
  // A sensor head on a bracket shelf: an enamel housing, a brass bezel round its dark lens, a cable out of its side.
  { width: 0.34, rise: 0.22, drop: 0.07, build(rig) {
    rig.add("iron", block([-0.16, -0.012, 0], [0.16, 0, 0.13], 0.003),
      ...[-0.13, 0.13].map(x => gusset([x, -0.012, 0], [0, 0, 1], [0, -1, 0], 0.1, 0.06, 0.008)));
    rig.add("shell", block([-0.14, 0, 0.008], [0.14, 0.2, 0.124], 0.03));
    rig.add("brass", drum(0, 0.1, 0.12, 0.136, 0.068, 28).subtract(drum(0, 0.1, 0.1, 0.15, 0.05, 28)));
    rig.add("graphite", drum(0, 0.1, 0.118, 0.13, 0.052, 28));
    rig.add("cable", rod([0.13, 0.05, 0.06], [0.175, 0.03, 0.065], 0.008, 8), rod([0.175, 0.03, 0.065], [0.18, -0.05, 0.07], 0.008, 8));
  } },
];

/**
 * The largest a board's tools grow (real hardware a little over life size, so it reads across the room: ART scale),
 * and the smallest a further row of spares may shrink them to; a board too short for two rows at that still hangs two.
 */
const TOOL_SCALE = 1.6, MIN_TOOL_SCALE = 1.35;

/**
 * The parts-bin shelf over a tool board with room above it: an iron plank `gap` over the board on two gussets, as wide
 * as the board, carrying open-topped hopper bins about `pitch` apart, `bin` tall at the back, each with a label plate.
 */
const SHELF = { gap: 0.12, plank: 0.035, bin: 0.16, pitch: 0.3 } as const;

/**
 * A shadow board with its tools hung on steel pegs: the board in an iron rim, a dark shadow outline painted behind
 * each tool, and the tools themselves modelled at up to TOOL_SCALE, in rows. Hand tools hang in two rows within reach,
 * each once; spare parts fill as many rows as the rect holds, repeating like a stores rack. The board grows only as
 * tall as its rows, from the foot of `rect`; where the rest of `rect` holds it, a shelf of parts bins stands over it.
 * `matrix` maps a wall-like plane: u along, v up, w away from the viewer; the board's back sits at w = `back`, its
 * face 4 cm before it, and nothing stands more than `reach` proud of the face (a deeper tool is flattened toward the
 * board to fit). By default that keeps everything behind w = 0.01: in an arch recess (back = the recess depth)
 * everything stays inside the wall, so no cell in front of it loses a walkable centimetre.
 */
export function toolBoard(matrix: Mat4, [u0, v0, u1, v1]: readonly [number, number, number, number], back: number, set: BoardSet, random: () => number,
  reach = back - 0.05): ToolBoard {
  const { Manifold, CrossSection } = manifold();
  const front = back - 0.04;
  const tools = set === "tools" ? HAND_TOOLS : DRONE_PARTS, spares = set === "parts";
  // Rows of tools, each in its band of the board, the tools as large as the tallest lets them be.
  const margin = 0.06, gap = 0.06;
  const rise = Math.max(...tools.map(tool => tool.rise)), drop = Math.max(...tools.map(tool => tool.drop));
  const scaleFor = (n: number) => Math.min(TOOL_SCALE, ((v1 - v0 - margin * 2) / n - 0.04) / (rise + drop));
  let rows = 2;
  while (spares && rows < 4 && scaleFor(rows + 1) >= MIN_TOOL_SCALE) rows++;
  const S = scaleFor(rows), band = (rise + drop) * S + 0.04, top = v0 + margin * 2 + rows * band;
  // The board: its face on the lattice and its four edges back to `back`; nothing behind it is ever seen.
  const face = ruled([[u0, v0, front], [u1, v0, front]], [[u0, top, front], [u1, top, front]], () => [0, 0, -1]);
  const edges = ([[[u0, v0], [u1, v0], [0, -1, 0]], [[u1, top], [u0, top], [0, 1, 0]], [[u0, top], [u0, v0], [-1, 0, 0]], [[u1, v0], [u1, top], [1, 0, 0]]] as const)
    .map(([[ua, va], [ub, vb], normal]) => ruled([[ua, va, front], [ub, vb, front]], [[ua, va, back], [ub, vb, back]], () => [...normal]));
  const local = new Rig(), shadows: InstanceType<typeof CrossSection>[] = [];
  // Its iron rim, wrapping the board's edges a little proud of the face.
  const rim = 0.03, lip = 0.012;
  local.add("iron", ...([[u0 - lip, v0 - lip, u1 + lip, v0 + rim], [u0 - lip, top - rim, u1 + lip, top + lip], [u0 - lip, v0 - lip, u0 + rim, top + lip], [u1 - rim, v0 - lip, u1 + lip, top + lip]] as const)
    .map(([a, b, c, d]) => block([a, b, front - 0.015], [c, d, back], 0.004)));
  let next = Math.floor(random() * tools.length), left = tools.length;
  for (let row = 0; row < rows; row++) {
    // The row's pegs share one height: its tallest and longest centred in the band.
    const y = v0 + margin + band * (row + 0.5) + ((drop - rise) * S) / 2;
    // Hand tools are shared out evenly between the rows; a row of spares takes as many as fit.
    const quota = spares ? tools.length : Math.ceil(left / (rows - row));
    const hung: HungTool[] = [];
    let used = 0;
    while (hung.length < quota) {
      const tool = tools[next % tools.length]!;
      if (hung.length && used + (tool.width + gap) * S > u1 - u0 - 0.1) break;
      hung.push(tool), used += (tool.width + gap) * S, next++;
    }
    left -= hung.length;
    if (!hung.length) continue;
    // The row spread evenly across the board.
    const spare = (u1 - u0 - used) / hung.length;
    let x = u0 + spare / 2;
    for (const tool of hung) {
      const at = x + ((tool.width + gap) * S) / 2;
      x += (tool.width + gap) * S + spare;
      const built = new Rig();
      tool.build(built);
      const solids = Object.values(built.solids).flat();
      const deep = Math.max(...solids.map(solid => solid.boundingBox().max[2]));
      // Tool frame → board: scaled, its z out of the face toward the viewer (−w), flattened where it would pass `reach`.
      const place: Mat4 = [S, 0, 0, 0, 0, S, 0, 0, 0, 0, -Math.min(S, reach / deep), 0, at, y, front, 1];
      built.placed(place, local);
      // Its shadow on the board: the outline of all of it but the pegs, a little larger.
      const body = (Object.keys(built.solids) as (keyof typeof built.solids)[]).filter(m => m !== "fittings").flatMap(m => built.solids[m]!);
      shadows.push(Manifold.union(body).transform(place).project().offset(0.014, "Round"));
    }
  }
  // The bin shelf, where the rect has room over the board.
  const shelf = top + SHELF.gap, deck = shelf + SHELF.plank, binTop = deck + SHELF.bin, near = front - reach + 0.01;
  const shelved = binTop <= v1;
  if (shelved) {
    // The gussets reach 5 mm up into the plank and the bins stand 2 mm down in it, so no face lies in another.
    local.add("iron", block([u0, shelf, near], [u1, deck, back], 0.006),
      ...[u0 + 0.08, u1 - 0.08].map(u => gusset([u, shelf + 0.005, back], [0, 0, -1], [0, -1, 0], back - near - 0.03, 0.09, 0.012)));
    const count = Math.max(1, Math.round((u1 - u0) / SHELF.pitch)), pitch = (u1 - u0 - 0.04) / count;
    const foot = deck - 0.002, wb = back - 0.015, wf = near + 0.02, t = 0.012;
    for (let k = 0; k < count; k++) {
      const a = u0 + 0.0325 + k * pitch, b = a + pitch - 0.025, mid = (a + b) / 2;
      // A hopper bin: tall at the back, low at the front, open at the top.
      const outside = [a, b].flatMap((u): Vec3[] => [[u, foot, wb], [u, foot + SHELF.bin, wb], [u, foot, wf], [u, foot + SHELF.bin * 0.6, wf]]);
      const inside = [a + t, b - t].flatMap((u): Vec3[] => [[u, foot + t, wb - t], [u, binTop + 0.1, wb - t], [u, foot + t, wf + t], [u, binTop + 0.1, wf + t]]);
      local.add("terracotta", Manifold.hull(outside).subtract(Manifold.hull(inside)));
      local.add("shell", block([mid - 0.045, foot + 0.03, wf - 0.004], [mid + 0.045, foot + 0.07, wf + 0.004], 0.002));
    }
  }
  // The outlines are painted on: one flat shape just proud of the face, facing the viewer, behind every tool.
  const painted: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, front - 0.003, 1];
  return {
    board: transform(concat([face, ...edges], "board"), matrix),
    outlines: shadows.length ? transform(polygon(CrossSection.union(shadows).toPolygons(), painted), matrix) : null,
    tools: local.placed(matrix, new Rig()),
    top: shelved ? binTop : top + lip,
  };
}

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Tool boards drawn as parts: the boards in `paint`, graphite shadow outlines, and the tools by material. */
export function boardParts(name: string, boards: readonly ToolBoard[], paint: Paint): Part[] {
  if (!boards.length) return [];
  const parts: Part[] = [meshPart(`${name}-boards`, concat(boards.map(board => board.board), name), paint)];
  const outlines = boards.flatMap(board => board.outlines ? [board.outlines] : []);
  if (outlines.length) parts.push(meshPart(`${name}-outlines`, concat(outlines, name), PAINTS.graphite));
  const tools = new Rig();
  for (const board of boards) board.tools.placed(IDENTITY, tools);
  return [...parts, ...tools.parts(`${name}-tools`)];
}

// ---- along the walls and overhead ---------------------------------------------------------------

/**
 * Service pipes along the walls: a feed and a return `gap` apart, clear of the pilasters, clamped to the wall. Walls
 * along z carry theirs `cross` higher, so where two walls' pipes and clamps cross in a corner no faces of theirs
 * share a plane.
 */
const PIPE = { feed: 0.1, back: 0.065, gap: 0.26, off: 0.24, clampEvery: 3, cross: 0.005 } as const;
/**
 * Where the pipes climb over a fitting on the wall: the feed's run `clear` over its top, every bend `bend` round its
 * inside (the outer pipe's bend nested `gap` beyond it), each quarter bend drawn in `steps`.
 */
const CLIMB = { clear: 0.15, bend: 0.15, steps: 6 } as const;

/** A blind arch whose fitting the wall pipes climb over: the fitting's top (wall-local v). */
export interface PipeClimb { bay: Bay; top: number }

/**
 * A feed and a return pipe along every wall at height `v`, stopping at each door and glazed arch (wall runs where
 * nothing is cut through at that height) and passing in front of blind arches and pilasters, clamped every 3 m. Over
 * each of a wall's `climbs` (a fitting in a blind arch that the pipes would cross, such as a tool board) they rise up
 * the pilaster either side, the pair side by side within its width and strapped to it, and cross the arch over the
 * fitting, clamped only on the piers.
 */
export function wallPipes(ctx: RoomContext, v: number, climbs: (plan: WallPlan) => readonly PipeClimb[] = () => []): Part[] {
  const pipes: MeshData[] = [], clamps: MeshData[] = [];
  const b = ctx.spec.bevel, half = PIPE.gap / 2;
  for (const plan of ctx.plans) {
    const y = v + (plan.frame.side === "west" || plan.frame.side === "east" ? PIPE.cross : 0), top = y + PIPE.gap + PIPE.back;
    const clamp = (u: number, level: number) =>
      clamps.push(transform(toMesh(block([u - 0.07, level - PIPE.feed - 0.06, -PIPE.off - PIPE.feed - 0.03], [u + 0.07, level + PIPE.gap + PIPE.back + 0.06, 0.02], 0.02)), plan.frame.matrix));
    const clampAlong = (u0: number, u1: number, level: number) => {
      const length = u1 - u0, count = Math.max(1, Math.round(length / PIPE.clampEvery));
      for (let k = 0; k <= count; k++) clamp(Math.min(u1 - 0.12, Math.max(u0 + 0.12, u0 + (length * k) / count)), level);
    };
    const blocked = [
      ...plan.bays.filter(({ window, arch }) => window && arch.sill - b < top && crownOf(arch) + b > y - PIPE.feed).map(({ arch }) => [arch.from - b - 0.15, arch.to + b + 0.15]),
      ...plan.doors.filter(door => door.height + b > y - PIPE.feed).map(door => [door.from - b - 0.15, door.to + b + 0.15]),
    ].sort((p, q) => p[0]! - q[0]!);
    let cursor = plan.frame.from + 0.05;
    const runs: [number, number][] = [];
    for (const [from, to] of blocked) {
      if (from! - cursor > 1) runs.push([cursor, from!]);
      cursor = Math.max(cursor, to!);
    }
    if (plan.frame.to - 0.05 - cursor > 1) runs.push([cursor, plan.frame.to - 0.05]);
    // Each climb between the pilasters either side of its arch: their centres, and the height of the feed's run over it.
    const over = climbs(plan).map(({ bay, top: fitting }) => {
      const i = plan.bays.indexOf(bay), left = plan.bays[i - 1], right = plan.bays[i + 1];
      if (!left || !right || bay.window) throw new Error(`${plan.frame.side} wall pipes climb over a blind arch between two others`);
      const piers: [number, number] = [(left.arch.to + bay.arch.from) / 2, (bay.arch.to + right.arch.from) / 2];
      if (plan.doors.some(door => door.to > left.arch.to && door.from < right.arch.from)) throw new Error(`${plan.frame.side} wall pipes climb beside a door`);
      return { piers, level: Math.max(fitting + CLIMB.clear + PIPE.feed, y) };
    }).sort((p, q) => p.piers[0] - q.piers[0]);
    for (const [u0, u1] of runs) {
      const here = over.filter(({ piers }) => piers[0] > u0 && piers[1] < u1);
      if (!here.length) {
        const length = u1 - u0, mid = (u0 + u1) / 2;
        const feed = cylinderX(length, PIPE.feed, 10).translate(mid, y, -PIPE.off);
        const back = cylinderX(length, PIPE.back, 8).translate(mid, y + PIPE.gap, -PIPE.off);
        pipes.push(transform(toMesh(feed), plan.frame.matrix), transform(toMesh(back), plan.frame.matrix));
        clampAlong(u0, u1, y);
        continue;
      }
      // The feed rises on the pilaster's side toward the fitting, the return beside it; the feed's bend is the outer at
      // the foot and the inner at the head, so the pair's bends nest.
      const inner = CLIMB.bend, outer = CLIMB.bend + PIPE.gap;
      for (const [h, r, sides, sign] of [[y, PIPE.feed, 10, 1], [y + PIPE.gap, PIPE.back, 8, -1]] as const) {
        const corners: Vec2[] = [[u0, h]], radii: number[] = [];
        for (const { piers: [a, c], level } of here) {
          const lift = level - y;
          corners.push([a + sign * half, h], [a + sign * half, h + lift], [c - sign * half, h + lift], [c - sign * half, h]);
          radii.push(...(sign > 0 ? [outer, inner, inner, outer] : [inner, outer, outer, inner]));
        }
        corners.push([u1, h]);
        pipes.push(transform(bentPipe(corners, radii, r, sides), plan.frame.matrix));
      }
      let from = u0;
      for (const { piers: [a, c], level } of here) {
        clampAlong(from, a - half - inner, y);
        clamp(a + half + inner + 0.12, level);
        clamp(c - half - inner - 0.12, level);
        // A strap across the pair halfway up each pilaster.
        for (const p of [a, c]) {
          const mid = (y + PIPE.gap + level) / 2;
          clamps.push(transform(toMesh(block([p - half - PIPE.back - 0.06, mid - 0.07, -PIPE.off - PIPE.feed - 0.03], [p + half + PIPE.feed + 0.06, mid + 0.07, 0.02], 0.02)), plan.frame.matrix));
        }
        from = c + half + inner;
      }
      clampAlong(from, u1, y);
    }
  }
  if (!pipes.length) return [];
  return [
    // Blackened steel like the rest of the structure (terracotta pipes read as neon lines round the room), clamped in ochre.
    meshPart("wall-pipes", concat(pipes, "wall pipes"), PAINTS.iron, false),
    meshPart("wall-pipe-clamps", concat(clamps, "wall pipe clamps"), PAINTS.ochre),
  ];
}

/**
 * A wall pipe `r` round (`sides` facets, faceted as `cylinderX`'s) `PIPE.off` out from the wall through `corners`
 * (wall-local u, v), each inner corner a right-angle bend of its `radii` about the inside of the turn.
 */
function bentPipe(corners: readonly Vec2[], radii: readonly number[], r: number, sides: number): MeshData {
  const path: Vec3[] = [[corners[0]![0], corners[0]![1], -PIPE.off]];
  for (let k = 1; k + 1 < corners.length; k++) {
    const [pu, pv] = corners[k]!, R = radii[k - 1]!;
    const unit = (p: Vec2, q: Vec2): Vec2 => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
    const a = unit(corners[k - 1]!, corners[k]!), c = unit(corners[k]!, corners[k + 1]!);
    // From the tangent point R before the corner round the centre R inside the turn to the one R after it.
    const centre: Vec2 = [pu - a[0] * R + c[0] * R, pv - a[1] * R + c[1] * R];
    for (let s = 0; s <= CLIMB.steps; s++) {
      const t = (s / CLIMB.steps) * (Math.PI / 2), cos = Math.cos(t), sin = Math.sin(t);
      path.push([centre[0] - c[0] * R * cos + a[0] * R * sin, centre[1] - c[1] * R * cos + a[1] * R * sin, -PIPE.off]);
    }
  }
  const last = corners[corners.length - 1]!;
  path.push([last[0], last[1], -PIPE.off]);
  // cylinderX's facets: its first vertex toward the wall's normal out of the room (−z), turning toward +v.
  const profile = Array.from({ length: sides }, (_, k): Vec2 => [-r * Math.cos((2 * Math.PI * k) / sides), r * Math.sin((2 * Math.PI * k) / sides)]);
  const mesh = sweep(profile, path);
  delete mesh.uvs;
  return mesh;
}

/**
 * Hanging work lamps, the lamp a player can point at over each pool: a graphite shade on a rod from the ceiling, its
 * lit face underneath, `bottom` above the floor, each a catalogue `kind` (src/shared/fixtures.ts): a bench pendant low
 * over a work top (`size` under 1: a smaller shade), a high-bay spot above what a room is for.
 */
export function workLamps(
  name: string, at: readonly (readonly [number, number])[], floorY: number, ceiling: number, bottom: number, kind: FixtureKind, size = 1,
): Part[] {
  const { Manifold } = manifold();
  const shades: Manifold[] = [], rods: Manifold[] = [], glows: MeshData[] = [];
  for (const [x, z] of at) {
    const y = floorY + bottom, top = y + 0.36 * size;
    shades.push(manifold().Manifold.cylinder(0.32 * size, 0.46 * size, 0.2 * size, 12).rotate(-90, 0, 0).translate(x, y + 0.02, z));
    rods.push(cylinderY(floorY + ceiling - top, 0.03 * Math.sqrt(size), 6).translate(x, (top + floorY + ceiling) / 2, z));
    glows.push(toMesh(manifold().Manifold.cylinder(0.04, 0.4 * size, 0.4 * size, 12).rotate(-90, 0, 0).translate(x, y, z)));
  }
  // The glowing face is the lamp: its light pools under the shade's cone. The shades are enamelled, hung on steel rods.
  return [
    meshPart(`${name}-shades`, toMesh(Manifold.union(shades)), made("enamel", "graphite", 0.5), false),
    meshPart(`${name}-rods`, toMesh(Manifold.union(rods)), PAINTS.iron, false),
    lamp(`${name}-glow`, concat(glows, name), kind),
  ];
}

/**
 * Recessed ceiling downlights (catalogue DOWNLIGHT): a graphite bezel ring with its lit face just under the ceiling at
 * `ceilingY`, one at each (x, z); for links and low rooms, about 4 m apart.
 */
export function downlights(name: string, at: readonly (readonly [number, number])[], ceilingY: number): Part[] {
  const { Manifold } = manifold();
  const bezels: Manifold[] = [], faces: MeshData[] = [];
  for (const [x, z] of at) {
    bezels.push(Manifold.cylinder(0.04, 0.24, 0.24, 20).subtract(Manifold.cylinder(0.06, 0.17, 0.17, 20).translate(0, -0.01, 0)).rotate(-90, 0, 0).translate(x, ceilingY - 0.05, z));
    faces.push(toMesh(Manifold.cylinder(0.01, 0.17, 0.17, 20).rotate(-90, 0, 0).translate(x, ceilingY - 0.035, z)));
  }
  return [
    meshPart(`${name}-bezels`, toMesh(Manifold.union(bezels)), PAINTS.graphite, false),
    lamp(`${name}-glow`, concat(faces, name), "DOWNLIGHT"),
  ];
}

/** A laylight's panel by kind (long side, short side), its graphite frame's width and depth, and a raft's drop rods' inset. */
const LAYLIGHT = { LAYLIGHT: [2.4, 1.2], LAYLIGHT_BANK: [4.8, 2.4], frame: 0.09, depth: 0.1, rod: 0.2 } as const;

/**
 * Laylights (a room's ambient layer): luminous sky panels in graphite frames, one at each
 * (x, z), their long sides along x (`alongX`) or z: catalogue LAYLIGHT panels, or a hall's LAYLIGHT_BANK. Let into the
 * ceiling at `ceilingY`, or with `drop` hung that far under it as rafts on four rods (where a ceiling's own would not
 * reach the deck, or would shine on a crane's back).
 */
export function laylights(name: string, at: readonly (readonly [number, number])[], ceilingY: number, alongX: boolean, drop = 0, kind: "LAYLIGHT" | "LAYLIGHT_BANK" = "LAYLIGHT"): Part[] {
  const { Manifold } = manifold();
  const [long, wide] = LAYLIGHT[kind], { frame, depth, rod } = LAYLIGHT;
  const [hx, hz] = alongX ? [long / 2, wide / 2] : [wide / 2, long / 2];
  const frames: Manifold[] = [], faces: MeshData[] = [];
  // A frame's top sinks into the ceiling it is let into; a raft's is its back.
  const top = ceilingY - drop + (drop ? 0 : 0.05), foot = ceilingY - drop - depth;
  for (const [x, z] of at) {
    frames.push(block([x - hx - frame, foot, z - hz - frame], [x + hx + frame, top, z + hz + frame], 0.02)
      .subtract(Manifold.cube([hx * 2, depth - 0.03, hz * 2]).translate(x - hx, foot - 0.01, z - hz)));
    if (drop) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
      frames.push(cylinderY(drop, 0.02, 6).translate(x + sx * (hx - rod), ceilingY - drop / 2, z + sz * (hz - rod)));
    faces.push(toMesh(block([x - hx, foot + 0.02, z - hz], [x + hx, foot + 0.04, z + hz], 0.004)));
  }
  return [
    meshPart(`${name}-frames`, toMesh(Manifold.union(frames)), PAINTS.graphite, false),
    lamp(`${name}-glow`, concat(faces, name), kind),
  ];
}

/** A picture light's hood: how far it stands out from the wall on its arms, its width and its front lip. */
const PICTURE_LIGHT = { out: 0.55, width: 0.16, lip: 0.07 } as const;
/**
 * Where a picture light hangs: on `plan`'s wall over wall-local `from`–`to`, `v` up, its arms back to the wall's face or
 * an arch recess's back `back` behind it; `out` from the face where what it lights stands proud of the wall.
 */
export interface PictureLight { plan: WallPlan; from: number; to: number; v: number; back?: number; out?: number }

/**
 * Picture lights (catalogue PICTURE_LIGHT: an arch is lit only where it holds something): over
 * each of `at`, a graphite hood on two arms from the wall, its lamp under the hood behind the hood's front lip, so its
 * light falls down and back onto the wall and what hangs there, none into the room's eyes.
 */
export function pictureLights(name: string, at: readonly PictureLight[]): Part[] {
  if (!at.length) return [];
  const { Manifold } = manifold();
  const { width, lip } = PICTURE_LIGHT;
  const hoods: MeshData[] = [], strips: MeshData[] = [];
  for (const { plan, from, to, v, back = 0, out = PICTURE_LIGHT.out } of at) {
    hoods.push(transform(toMesh(Manifold.union([
      block([from, v, -out - width / 2], [to, v + 0.03, -out + width / 2], 0.01),
      block([from, v - lip, -out - width / 2], [to, v + 0.03, -out - width / 2 + 0.02], 0.008),
      ...[from + 0.25, to - 0.25].map(u => block([u - 0.015, v, -out], [u + 0.015, v + 0.03, back + 0.02], 0.008)),
    ])), plan.frame.matrix));
    strips.push(transform(toMesh(block([from + 0.06, v - 0.035, -out - 0.03], [to - 0.06, v - 0.006, -out + 0.03], 0.006)), plan.frame.matrix));
  }
  return [
    meshPart(`${name}-hoods`, concat(hoods, name), PAINTS.iron, false),
    lamp(`${name}-glow`, concat(strips, name), "PICTURE_LIGHT"),
  ];
}

/** A picture light over a tool board in `bay`'s recess `recess` deep, `over` above the highest thing on the board. */
export function boardLight(plan: WallPlan, bay: Bay, board: ToolBoard, recess: number, over = 0.4): PictureLight {
  return { plan, from: bay.arch.from + 0.5, to: bay.arch.to - 0.5, v: board.top + over, back: recess };
}

/**
 * Cable trays hung under the ceiling along x or z (blackened steel channels on drop rods), carrying a bundle of ochre and
 * terracotta rubber-sheathed cables that shows over the rims.
 */
export function cableTrays(name: string, runs: readonly { from: Vec3; to: Vec3 }[], ceilingY: number): Part[] {
  const { Manifold } = manifold();
  const trays: Manifold[] = [], cables: [Manifold[], Manifold[]] = [[], []];
  for (const { from, to } of runs) {
    const alongX = Math.abs(to[0] - from[0]) > Math.abs(to[2] - from[2]);
    const length = Math.hypot(to[0] - from[0], to[2] - from[2]), [cx, y, cz] = [(from[0] + to[0]) / 2, from[1], (from[2] + to[2]) / 2];
    const orient = (m: Manifold) => (alongX ? m : m.rotate(0, 90, 0)).translate(cx, y, cz);
    const W = 0.6;
    trays.push(orient(Manifold.union([
      block([-length / 2, -0.04, -W / 2], [length / 2, 0.02, W / 2], 0.015),
      ...[-1, 1].map(s => block([-length / 2, -0.04, s * W / 2 - 0.04], [length / 2, 0.16, s * W / 2 + 0.04], 0.015)),
    ])));
    for (let k = 0; k * 2.5 < length; k++) {
      const s = -length / 2 + 0.3 + k * 2.5;
      trays.push(orient(cylinderY(ceilingY - y, 0.025, 6).translate(s, (ceilingY - y) / 2, -W / 2 - 0.02)),
        orient(cylinderY(ceilingY - y, 0.025, 6).translate(s, (ceilingY - y) / 2, W / 2 + 0.02)));
    }
    [-0.16, 0, 0.16].forEach((z, k) => cables[k % 2 as 0 | 1].push(orient(cylinderX(length - 0.1, 0.07, 8).translate(0, 0.09, z))));
  }
  return [
    meshPart(`${name}-trays`, toMesh(Manifold.union(trays)), PAINTS.iron, false),
    meshPart(`${name}-cables-ochre`, toMesh(Manifold.union(cables[0])), made("rough", "ochre", 0.62), false),
    meshPart(`${name}-cables-terracotta`, toMesh(Manifold.union(cables[1])), made("rough", "terracotta", 0.6), false),
  ];
}

/** A sharp-edged box between two corners: 12 triangles, for plates and fittings too slight to bevel. */
function plate(min: Vec3, max: Vec3): MeshData {
  return toMesh(manifold().Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]], true)
    .translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2));
}

/**
 * A fabrication terminal (economy.ts FABRICATION_TERMINALS), worked from its +z side: a panelled graphite cabinet with
 * a steel pull and an ochre output tray at its front, under an enamelled chalk print chamber with a lit cyan screen
 * facing the user and a cyan ready lamp on its crown, in the rooms' existing materials.
 */
export const fabricationTerminal = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const front = d / 2, chamberFront = front - 0.23, waist = h * 0.6;
  const lights = [
    plate([-w * 0.26, waist + 0.16, chamberFront - 0.01], [w * 0.26, h - 0.14, chamberFront + 0.012]),
    plate([w / 2 - 0.2, h - 0.01, -d / 2 + 0.12], [w / 2 - 0.1, h + 0.05, -d / 2 + 0.22]),
  ];
  return [
    meshPart(`${slot.id}-cabinet`, place(slot, toMesh(block([-w / 2, 0, -d / 2], [w / 2, waist, front - 0.06], 0.04))), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-chamber`, place(slot, toMesh(block([-w / 2 + 0.04, waist - 0.02, -d / 2], [w / 2 - 0.04, h, chamberFront], 0.04))), PAINTS.shell),
    meshPart(`${slot.id}-tray`, place(slot, plate([-w * 0.3, waist * 0.62, front - 0.1], [w * 0.3, waist * 0.62 + 0.07, front])), PAINTS.ochre),
    meshPart(`${slot.id}-pull`, place(slot, plate([-w * 0.2, waist * 0.3, front - 0.065], [w * 0.2, waist * 0.3 + 0.04, front - 0.02])), PAINTS.steel),
    readout(`${slot.id}-lights`, place(slot, concat(lights, `${slot.id}-lights`))),
  ];
};

/**
 * A supply locker (economy.ts VENDORS) standing against a wall on its −z side: a graphite carcass, two panelled chalk
 * doors on steel hinges with brass handles either side of the gap between them, and a lit cyan status strip across the header.
 */
export const supplyLocker = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const face = d / 2 - 0.04;
  const doors = [-1, 1].map(s => plate([Math.min(s * 0.025, s * (w / 2 - 0.05)), 0.1, face - 0.01], [Math.max(s * 0.025, s * (w / 2 - 0.05)), h - 0.17, face + 0.03]));
  const handles = [-1, 1].map(s => plate([s * 0.1 - 0.03, h * 0.42, face + 0.02], [s * 0.1 + 0.03, h * 0.62, face + 0.06]));
  // Two hinge leaves on each door's outer edge, standing out of the door's face.
  const hinges = [-1, 1].flatMap(s => [0.3, h - 0.62].map(y => plate([s > 0 ? w / 2 - 0.1 : -w / 2 + 0.04, y, face + 0.025], [s > 0 ? w / 2 - 0.04 : -w / 2 + 0.1, y + 0.12, face + 0.045])));
  return [
    meshPart(`${slot.id}-carcass`, place(slot, toMesh(block([-w / 2, 0, -d / 2], [w / 2, h, face], 0.03))), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-doors`, place(slot, concat(doors, `${slot.id}-doors`)), made("enamel", "chalk", 0.72)),
    meshPart(`${slot.id}-handles`, place(slot, concat(handles, `${slot.id}-handles`)), PAINTS.brass),
    meshPart(`${slot.id}-hinges`, place(slot, concat(hinges, `${slot.id}-hinges`)), PAINTS.steel),
    readout(`${slot.id}-status`, place(slot, plate([-w * 0.3, h - 0.12, face - 0.01], [w * 0.3, h - 0.06, face + 0.015]))),
  ];
};

/**
 * The Recovery locker's carcass (world.ts `recoveryLocker`): the drone tech's sidearm locker for the deck crews, a
 * supply locker's graphite case with its front open, so a captain sees its steel shelves and olive pistol cases once
 * its doors are open, under the lit cyan status strip across the header. The doors, their hinges, handles and the
 * engineering-red stripe that tells it from the stores' lockers are the chest model `recovery-locker` (chest.ts), a
 * quest container drawn on this spot at this turn that swings them open; the carcass stays here as the measured, colliding prop.
 */
export const recoveryLocker = (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const face = d / 2 - 0.04, wall = 0.06, floor = 0.12, back = 0.03, inner = w / 2 - wall;
  const carcass = block([-w / 2, 0, -d / 2], [w / 2, h, face], 0.03).subtract(block([-inner, floor, -d / 2 + back], [inner, h - 0.19, face + 0.05], 0.005));
  // Three shelves across the case, and the pistol cases on them and the floor: [the surface's height, [x, cases stacked]…], a bay left empty.
  const shelves = [0.52, 0.92, 1.32].map(y => block([-inner - 0.005, y, -d / 2 + back - 0.005], [inner + 0.005, y + 0.025, face - 0.02], 0.004));
  const stands: readonly [y: number, cases: readonly [x: number, stacked: number][]][] = [
    [floor, [[-0.17, 2], [0.19, 1]]], [0.545, [[0.17, 2]]], [0.945, [[-0.19, 1], [0.17, 2]]], [1.345, [[-0.18, 2], [0.18, 3]]],
  ];
  const CASE = { w: 0.32, d: 0.2, h: 0.09, front: face - 0.04 };
  const boxes = stands.flatMap(([y, cases]) => cases.flatMap(([x, n]) => Array.from({ length: n }, (_, k) => [x, y + k * CASE.h] as const)));
  const cases = boxes.map(([x, y]) => block([x - CASE.w / 2, y, CASE.front - CASE.d], [x + CASE.w / 2, y + CASE.h - 0.004, CASE.front], 0.008));
  const latches = boxes.flatMap(([x, y]) => [-0.09, 0.09].map(dx => block([x + dx - 0.02, y + CASE.h * 0.4, CASE.front - 0.002], [x + dx + 0.02, y + CASE.h * 0.8, CASE.front + 0.01], 0.002)));
  const { Manifold } = manifold();
  return [
    meshPart(`${slot.id}-carcass`, place(slot, toMesh(carcass)), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-shelves`, place(slot, toMesh(Manifold.union(shelves))), PAINTS.steel),
    meshPart(`${slot.id}-cases`, place(slot, toMesh(Manifold.union(cases))), made("rough", "olive", 0.4)),
    meshPart(`${slot.id}-latches`, place(slot, toMesh(Manifold.union(latches))), PAINTS.brass),
    readout(`${slot.id}-status`, place(slot, plate([-w * 0.3, h - 0.12, face - 0.01], [w * 0.3, h - 0.06, face + 0.015]))),
  ];
};
