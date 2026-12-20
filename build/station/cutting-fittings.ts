// The Cutting Yard's fittings (build/station/rooms/cutting-yard.ts): the half-built hull on its jig with the stolen parts
// lashed to it, the cutting tables with their sheet and offcuts, the pallets of plate and the scrap skips. Every one is
// a colliding prop, so its drawn tops are what a body stands on (solids.ts); nothing here stands loose on the floor.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import type { PropSlot } from "../../src/shared/world";
import { made, meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { cableRun, Rig, rod } from "./rigging";
import { hullFrame } from "./yard-frame";
import type { RoomContext } from "./room";
import { sheet } from "./sheet";
import { heapFill, scatter, type Heap, type Piece } from "./props/salvage";

type PropBuilder = (slot: PropSlot, ctx: RoomContext) => Part[];

const at = (slot: PropSlot) => compose(slot.at, yawQuat(slot.yaw));
const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, at(slot));
const DARK = made("metal", "graphite", 0.5);
/** Where the jig's deck stands (yard-frame.ts DECK_TOP): everything lashed to it rests on this. */
const DECK = 0.74;
/**
 * The coolant drum on the jig's deck by the tail, in the jig's frame: its middle, radius and lid. The Garden's diverted
 * irrigation line fills it (build/station/rooms/cutting-yard.ts).
 */
export const COOLANT_DRUM = { x: -3.75, z: 1.55, r: 0.34, top: DECK + 0.922 } as const;

/** A stack of sheet in its footprint on a wood pallet: steel sheets, dark plate and primed hull plate, strapped, a tag on the top sheet. */
export const plateStack: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const pallet = Manifold.union([
    ...[-d / 2 + 0.13, 0, d / 2 - 0.13].map(z => block([-w / 2 + 0.05, 0, z - 0.07], [w / 2 - 0.05, 0.1, z + 0.07], 0.015)),
    ...Array.from({ length: 8 }, (_, k) => {
      const x = -w / 2 + 0.2 + k * ((w - 0.4) / 7);
      return block([x - 0.1, 0.1, -d / 2 + 0.03], [x + 0.1, 0.145, d / 2 - 0.03], 0.01);
    }),
  ]);
  const count = Math.max(2, Math.floor((h - 0.145) / 0.052));
  // The sheets by tone: bright steel, dark plate, and every fifth primed in terracotta.
  const bright: Manifold[] = [], dark: Manifold[] = [], primed: Manifold[] = [];
  for (let k = 0; k < count; k++) {
    const y = 0.147 + k * 0.052, sw = w - 0.14 - random() * 0.1, sd = d - 0.12 - random() * 0.08;
    const cx = (random() - 0.5) * 0.1, cz = (random() - 0.5) * 0.08;
    (k % 5 === 3 ? primed : k % 2 ? dark : bright).push(sheet([cx - sw / 2, y, cz - sd / 2], [cx + sw / 2, y + 0.046, cz + sd / 2]));
  }
  const top = 0.147 + count * 0.052;
  const straps = Manifold.union([-0.32, 0.32].map(s => block([s * w - 0.035, 0.12, -d / 2 + 0.012], [s * w + 0.035, top + 0.016, d / 2 - 0.012], 0.006)));
  const tag = sheet([w * 0.1, top - 0.003, d * 0.1], [w * 0.1 + 0.28, top + 0.004, d * 0.1 + 0.18]);
  return [
    meshPart(`${slot.id}-pallet`, place(slot, toMesh(pallet)), PAINTS.wood),
    meshPart(`${slot.id}-bright`, place(slot, toMesh(Manifold.union(bright))), PAINTS.steel),
    meshPart(`${slot.id}-dark`, place(slot, toMesh(Manifold.union(dark))), DARK),
    ...primed.length ? [meshPart(`${slot.id}-primed`, place(slot, toMesh(Manifold.union(primed))), PAINTS.terracotta)] : [],
    meshPart(`${slot.id}-straps`, place(slot, toMesh(straps)), PAINTS.rubber),
    meshPart(`${slot.id}-tag`, place(slot, toMesh(tag)), PAINTS.ochre),
  ];
};

/** A graphite skip with an ochre band, heaped past its rim with offcuts: bright steel, dark plate and a few primed pieces. */
export const scrapBin: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const wall = 0.07, floor = 0.16;
  const shell = block([-w / 2, 0.06, -d / 2], [w / 2, h, d / 2], 0.05).subtract(block([-w / 2 + wall, floor, -d / 2 + wall], [w / 2 - wall, h + 0.2, d / 2 - wall], 0.02));
  const feet = Manifold.union([-1, 1].map(s => block([s * (w / 2 - 0.2) - 0.1, 0, -d / 2 + 0.05], [s * (w / 2 - 0.2) + 0.1, 0.08, d / 2 - 0.05], 0.02)));
  const band = block([-w / 2 - 0.012, h - 0.3, -d / 2 - 0.012], [w / 2 + 0.012, h - 0.18, d / 2 + 0.012], 0.01)
    .subtract(block([-w / 2 + 0.03, h - 0.4, -d / 2 + 0.03], [w / 2 - 0.03, h - 0.1, d / 2 - 0.03], 0.01));
  // The heap stands under the rim at the walls and past it mid-mouth; each offcut lies stuck into it at a slant.
  const heap: Heap = { half: [w / 2 - wall, d / 2 - wall], edge: h - 0.14, crown: h + 0.04 };
  const chunks = scatter(random, heap, 16, (random, k): Piece<"bright" | "dark" | "primed"> => {
    const sx = 0.08 + random() * 0.12, sz = 0.06 + random() * 0.08, t = 0.02 + random() * 0.03;
    return [[k % 5 === 0 ? "primed" : k % 2 ? "dark" : "bright", sheet([-sx, -t, -sz], [sx, t, sz]).rotate([(random() - 0.5) * 70, 0, (random() - 0.5) * 70])]];
  }, [0.35, 0.55], null);
  const of = (key: "bright" | "dark" | "primed") => toMesh(Manifold.union(chunks.get(key) ?? []));
  return [
    meshPart(`${slot.id}-skip`, place(slot, toMesh(Manifold.union([shell, feet]))), PAINTS.graphite),
    meshPart(`${slot.id}-band`, place(slot, toMesh(band)), PAINTS.ochre),
    meshPart(`${slot.id}-heap`, place(slot, toMesh(heapFill(heap, floor - 0.02, 0.01))), PAINTS.iron),
    meshPart(`${slot.id}-bright`, place(slot, of("bright")), PAINTS.steel),
    meshPart(`${slot.id}-dark`, place(slot, of("dark")), DARK),
    meshPart(`${slot.id}-primed`, place(slot, of("primed")), PAINTS.terracotta),
  ];
};

/**
 * A cutting table worked from its front (+z): a slatted bed in an ochre frame on graphite legs, a sheet cut in two across
 * its kerf with a finished plate lying on it, offcuts at its far end, and over it a cutting bridge on rails, its blade
 * over the kerf in a graphite head, the cut scorched dark along its edges.
 */
export const cuttingTable: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const top = h - 0.02;
  const frame = Manifold.union([
    ...[-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * (w / 2 - 0.22) - 0.06, 0, sz * (d / 2 - 0.14) - 0.06], [sx * (w / 2 - 0.22) + 0.06, top - 0.18, sz * (d / 2 - 0.14) + 0.06], 0.015))),
    ...[-1, 1].map(sz => block([-w / 2 + 0.3, 0.28, sz * (d / 2 - 0.14) - 0.035], [w / 2 - 0.3, 0.34, sz * (d / 2 - 0.14) + 0.035], 0.01)),
    ...[-1, 1].map(sx => block([sx * (w / 2 - 0.22) - 0.035, 0.28, -d / 2 + 0.2], [sx * (w / 2 - 0.22) + 0.035, 0.34, d / 2 - 0.2], 0.01)),
    block([-w / 2 + 0.05, top - 0.2, -d / 2 + 0.05], [w / 2 - 0.05, top - 0.16, d / 2 - 0.05], 0.01),
  ]);
  const rim = block([-w / 2, top - 0.17, -d / 2], [w / 2, top, d / 2], 0.03).subtract(block([-w / 2 + 0.13, top - 0.3, -d / 2 + 0.13], [w / 2 - 0.13, top + 0.1, d / 2 - 0.13], 0.01));
  // The slats: thin plates on edge along z, their tops 3 cm under the rim's.
  const slats = Manifold.union(Array.from({ length: 24 }, (_, k) => {
    const x = -w / 2 + 0.2 + k * ((w - 0.4) / 23);
    return sheet([x - 0.008, top - 0.16, -d / 2 + 0.125], [x + 0.008, top - 0.045, d / 2 - 0.125]);
  }));
  // The sheet: cut across at the kerf; the far piece shoved a little off line, a scorched strip along each cut edge.
  const kerf = -0.35, sheetTop = top - 0.016;
  const left = sheet([-1.45, top - 0.045, -0.52], [kerf - 0.016, sheetTop, 0.52]);
  const right = sheet([kerf + 0.016, top - 0.045, -0.52], [0.78, sheetTop, 0.52]).rotate([0, 1.4, 0]).translate(0, 0, 0.03);
  const scorch = Manifold.union([
    block([kerf - 0.075, sheetTop - 0.002, -0.515], [kerf - 0.017, sheetTop + 0.003, 0.515], 0.001),
    block([kerf + 0.018, sheetTop - 0.002, -0.49], [kerf + 0.07, sheetTop + 0.003, 0.55], 0.001),
  ]);
  // A finished plate lying on the near piece: rounded, two holes cut through it, primed.
  const plate = block([-1.28, sheetTop + 0.001, -0.34], [-0.62, sheetTop + 0.043, 0.3], 0.01)
    .subtract(Manifold.cylinder(0.2, 0.07, 0.07, 18).rotate([90, 0, 0]).translate(-1.1, sheetTop + 0.1, -0.1))
    .subtract(Manifold.cylinder(0.2, 0.07, 0.07, 18).rotate([90, 0, 0]).translate(-0.82, sheetTop + 0.1, 0.1)).rotate([0, -12, 0]);
  // Offcuts at the far end of the bed, a stack of strips against the rim.
  const offcuts: Manifold[] = [], strips: Manifold[] = [];
  for (let k = 0; k < 6; k++) {
    const sx = 0.1 + random() * 0.16, sz = 0.07 + random() * 0.12, x = 1.0 + random() * 0.5, z = (random() - 0.5) * 0.8;
    offcuts.push(sheet([-sx, 0, -sz], [sx, 0.02 + random() * 0.012, sz]).rotate([0, random() * 180, 0]).translate(x, top - 0.045, z));
  }
  for (let k = 0; k < 4; k++) strips.push(sheet([1.24, top - 0.045 + k * 0.042, -0.46 + (random() - 0.5) * 0.04], [1.55, top - 0.045 + 0.04 + k * 0.042, -0.12 + (random() - 0.5) * 0.04]));
  // The bridge over the kerf: two carriages on ochre rails along the long edges, uprights, a box beam, the head and its blade.
  const bx = kerf;
  const rails = Manifold.union([-1, 1].map(sz => block([-w / 2 + 0.1, top, sz * (d / 2 - 0.065) - 0.045], [w / 2 - 0.1, top + 0.09, sz * (d / 2 - 0.065) + 0.045], 0.012)));
  const carriages = Manifold.union([-1, 1].flatMap(sz => [
    block([bx - 0.2, top + 0.09, sz * (d / 2 - 0.065) - 0.1], [bx + 0.2, top + 0.2, sz * (d / 2 - 0.065) + 0.1], 0.02),
    block([bx - 0.07, top + 0.2, sz * (d / 2 - 0.065) - 0.06], [bx + 0.07, top + 0.62, sz * (d / 2 - 0.065) + 0.06], 0.015),
  ]));
  const girder = block([bx - 0.12, top + 0.62, -d / 2 + 0.02], [bx + 0.12, top + 0.86, d / 2 - 0.02], 0.02);
  const hz = 0.12;
  const head = Manifold.union([
    block([bx - 0.1, top + 0.48, hz - 0.2], [bx + 0.1, top + 0.62, hz + 0.2], 0.02),
    block([bx - 0.065, top + 0.3, hz - 0.14], [bx + 0.065, top + 0.48, hz + 0.14], 0.015),
  ]);
  const blade = Manifold.cylinder(0.012, 0.2, 0.2, 40).rotate([0, 90, 0]).translate(bx - 0.006, top + 0.22, hz);
  const hub = Manifold.cylinder(0.06, 0.06, 0.06, 14).rotate([0, 90, 0]).translate(bx - 0.03, top + 0.22, hz);
  // The operator's pendant on a post at the front corner, the table's one nod to anyone standing there.
  const pendant = Manifold.union([block([w / 2 - 0.55, 0, d / 2 + 0.02], [w / 2 - 0.47, 1.05, d / 2 + 0.1], 0.01), block([w / 2 - 0.68, 1.05, d / 2 - 0.02], [w / 2 - 0.34, 1.22, d / 2 + 0.14], 0.02)]);
  return [
    meshPart(`${slot.id}-frame`, place(slot, toMesh(Manifold.union([frame, slats, carriages, head, pendant]))), PAINTS.graphite),
    meshPart(`${slot.id}-rim`, place(slot, toMesh(Manifold.union([rim, rails, girder]))), PAINTS.ochre),
    meshPart(`${slot.id}-sheet`, place(slot, toMesh(Manifold.union([left, right, ...offcuts, ...strips]))), PAINTS.steel),
    meshPart(`${slot.id}-plate`, place(slot, toMesh(plate)), PAINTS.terracotta),
    meshPart(`${slot.id}-scorch`, place(slot, toMesh(scorch)), PAINTS.rubber),
    meshPart(`${slot.id}-blade`, place(slot, toMesh(Manifold.union([blade, hub]))), PAINTS.chrome),
  ];
};

/** A power coupler lashed in the hull's frame: its drum between two ribs on a saddle, strapped down, cable stubs out of its end caps. */
function coupler(rig: Rig, x0: number, length: number, y: number, z: number, r: number, saddleTop: number): void {
  const { Manifold } = manifold();
  const along = (height: number, r0: number, r1: number, from: number) => Manifold.cylinder(height, r0, r1, 28).rotate([0, 90, 0]).translate(x0 + from, y, z);
  rig.add("shell", along(length - 0.16, r, r, 0.08));
  rig.add("terracotta", along(0.1, r * 0.82, r * 0.82, 0), along(0.1, r * 0.82, r * 0.82, length - 0.1));
  rig.add("brass", along(0.05, r + 0.025, r + 0.025, 0.1), along(0.05, r + 0.025, r + 0.025, length - 0.15));
  rig.add("ochre", along(0.07, r + 0.012, r + 0.012, length * 0.36), along(0.07, r + 0.012, r + 0.012, length * 0.64));
  // The saddle under the drum, and a strap ring over it at each end, bolted down through the saddle.
  rig.add("iron", block([x0 + 0.13, saddleTop, z - 0.3], [x0 + length - 0.13, y - r * 0.6, z + 0.3], 0.02));
  for (const f of [0.18, 0.82]) {
    const ring = Manifold.cylinder(0.07, r + 0.07, r + 0.07, 28).subtract(Manifold.cylinder(0.09, r + 0.005, r + 0.005, 28).translate(0, 0, -0.01)).rotate([0, 90, 0]).translate(x0 + length * f - 0.035, y, z);
    rig.add("ochre", ring.subtract(block([x0 + length * f - 0.05, y - r - 0.2, z - 0.4], [x0 + length * f + 0.05, y - r * 0.45, z + 0.4], 0.01)));
    rig.add("steel", block([x0 + length * f - 0.04, y + r + 0.03, z - 0.07], [x0 + length * f + 0.04, y + r + 0.1, z + 0.07], 0.01));
  }
  // Cable stubs from both end caps, the way they were cut off the station's distribution: black sheath, bare end.
  for (const [end, sign] of [[x0, -1], [x0 + length, 1]] as const) {
    rig.addMesh("cable", cableRun([[end, y + 0.08, z], [end + sign * 0.22, y + 0.02, z + 0.1], [end + sign * 0.3, y - 0.28, z + 0.2]], 0.045));
    rig.add("steel", rod([end + sign * 0.3, y - 0.28, z + 0.2], [end + sign * 0.31, y - 0.36, z + 0.21], 0.03, 8));
  }
}

/**
 * The half-built hull on its jig (yard-frame.ts's courier frame on its slip) with the stolen Faraday parts being built
 * into it: two power couplers strapped into the open frame forward of the plating, a spare on the deck, a stack of freight
 * lashed to the north deck, a coolant drum with its hose to the engine's nozzle, a power lead run between them.
 */
export const jigHull: PropBuilder = (slot, ctx) => {
  const { Manifold } = manifold();
  const rig = new Rig();
  // Couplers inside the frame between the ribs (0.1, 1.05, 2.0), on the keel's crossbars.
  coupler(rig, 0.2, 0.78, 1.8, 0.05, 0.4, 1.19);
  coupler(rig, 1.17, 0.7, 1.74, -0.08, 0.34, 1.19);
  // A spare lies on the deck at the nose end, chocked.
  coupler(rig, 2.95, 0.8, DECK + 0.4, -2.02, 0.36, DECK + 0.04);
  // The freight lashed to the north deck: two crates and a third on the first, ochre ratchet straps over the stack.
  const crates: [Vec3, Vec3, "terracotta" | "shell"][] = [
    [[-1.45, DECK + 0.003, -2.76], [-0.4, DECK + 1.02, -1.76], "terracotta"],
    [[-0.3, DECK + 0.003, -2.76], [0.75, DECK + 0.92, -1.76], "shell"],
    [[-1.4, DECK + 1.02, -2.7], [-0.45, DECK + 1.94, -1.82], "terracotta"],
  ];
  for (const [min, max, material] of crates) {
    rig.add(material, block([min[0] + 0.012, min[1], min[2] + 0.012], [max[0] - 0.012, max[1], max[2] - 0.012], 0.05));
    // The station's chalk ring on the north face between the straps, in the other colour: freight the Faraday lost.
    const ring = Manifold.cylinder(0.02, 0.15, 0.15, 32).subtract(Manifold.cylinder(0.04, 0.1, 0.1, 32).translate(0, 0, -0.01)).translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2] - 0.008);
    rig.add(material === "shell" ? "terracotta" : "shell", ring);
    for (const f of [0.28, 0.72]) {
      const x = min[0] + (max[0] - min[0]) * f;
      rig.add("graphite", block([x - 0.06, min[1] + 0.001, min[2]], [x + 0.06, max[1] + 0.012, max[2]], 0.015));
    }
  }
  rig.add("ochre", block([-1.03, DECK + 0.002, -2.79], [-0.97, DECK + 1.965, -1.73], 0.008), block([0.22, DECK + 0.002, -2.79], [0.28, DECK + 0.935, -1.73], 0.008));
  rig.add("steel", block([-1.07, DECK + 1.02, -2.82], [-0.93, DECK + 1.1, -2.75], 0.012), block([0.18, DECK + 0.5, -2.82], [0.32, DECK + 0.58, -2.75], 0.012));
  // The coolant drum on the deck by the tail, its terracotta hose up to the engine's nozzle (cooled with the garden's water).
  const { x: dx, z: dz, r: dr } = COOLANT_DRUM;
  const upright = (height: number, r: number, y: number) => Manifold.cylinder(height, r, r, 28).rotate([-90, 0, 0]).translate(dx, y, dz);
  rig.add("shell", upright(COOLANT_DRUM.top - DECK - 0.002, dr, DECK + 0.002));
  rig.add("terracotta", upright(0.12, dr + 0.015, DECK + 0.3), upright(0.12, dr + 0.015, DECK + 0.62));
  rig.add("brass", Manifold.cylinder(0.07, 0.1, 0.1, 14).rotate([-90, 0, 0]).translate(dx, DECK + 0.92, dz));
  const hose = transform(cableRun([[dx, DECK + 0.98, dz], [-3.6, 2.35, 1.5], [-4.05, 2.5, 0.7], [-4.28, 2.28, 0.2]], 0.06, 0.12), at(slot));
  // The power lead from the spare coupler along the deck to the frame, its sheath lying on the plating.
  rig.addMesh("cable", cableRun([[3.0, DECK + 0.1, -1.7], [2.2, DECK + 0.05, -1.0], [1.4, DECK + 0.05, -0.3], [1.0, 1.45, -0.1]], 0.04, 0.03));
  // Lashings from the frame to the deck's edge.
  for (const [u, z] of [[-0.85, -1.45], [1.05, -1.45], [2.0, -1.3]] as const) rig.add("ochre", rod([u, 1.3, z], [u + 0.25, DECK + 0.03, z - 1.0], 0.016, 6));
  return [...hullFrame(slot, ctx), ...rig.placed(at(slot), new Rig()).parts(`${slot.id}-stolen`), meshPart(`${slot.id}-hose`, hose, PAINTS.terracotta, false)];
};
