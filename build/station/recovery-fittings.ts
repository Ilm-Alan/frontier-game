// The Recovery Deck's repair floor gone wrong: the drone stripped on a trestle, in the deck's own paints.
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type MeshData, type Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { cableRun } from "./rigging";

const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));
const cylinderX = (length: number, r: number, segments: number) => manifold().Manifold.cylinder(length, r, r, segments, true).rotate(0, 90, 0);

/**
 * A drone stripped on a low work trestle, its front on +z: the chassis a graphite tub open to its works (a cell and a
 * coil of drawn copper in it) on a steel tray between ochre lips, the sensor head set aside on the tray with its lens
 * dark, the chalk shell lid propped against the tray's front edge, a wheel off and stood on the floor, and a loom of
 * copper sheathing pulled out of the tub down to the floor.
 */
export const droneTrestle = (slot: PropSlot): Part[] => {
  const [w, , d] = slot.footprint;
  const { Manifold } = manifold();
  const legs = Manifold.union([-1, 1].flatMap(s => [
    block([s * (w / 2 - 0.25) - 0.06, 0.04, -d / 2 + 0.2], [s * (w / 2 - 0.25) + 0.06, 0.52, d / 2 - 0.25], 0.02),
    block([s * (w / 2 - 0.25) - 0.1, 0, -d / 2 + 0.15], [s * (w / 2 - 0.25) + 0.1, 0.06, d / 2 - 0.2], 0.02),
  ]));
  const tray = block([-w / 2 + 0.1, 0.5, -d / 2 + 0.2], [w / 2 - 0.1, 0.55, d / 2 - 0.25], 0.015);
  const lips = Manifold.union([block([-w / 2 + 0.1, 0.55, d / 2 - 0.31], [w / 2 - 0.1, 0.62, d / 2 - 0.25], 0.01), block([-w / 2 + 0.1, 0.55, -d / 2 + 0.2], [w / 2 - 0.1, 0.62, -d / 2 + 0.26], 0.01)]);
  const tub = block([-0.5, 0.53, -0.34], [0.5, 0.88, 0.34], 0.04).subtract(block([-0.42, 0.62, -0.26], [0.42, 1.0, 0.26], 0.02));
  const cell = cylinderX(0.56, 0.11, 14).translate(-0.1, 0.74, 0.02);
  const coil = Manifold.cylinder(0.16, 0.2, 0.2, 18).subtract(Manifold.cylinder(0.3, 0.1, 0.1, 14, true).translate(0, 0, 0.08)).rotate(-90, 0, 0).translate(0.28, 0.63, 0.02);
  const head = block([w / 2 - 0.5, 0.56, -0.2], [w / 2 - 0.1, 0.86, 0.2], 0.05);
  const lens = Manifold.cylinder(0.05, 0.1, 0.1, 14, true).translate(w / 2 - 0.3, 0.72, 0.22);
  const lid = block([-0.45, 0, -0.025], [0.45, 0.62, 0.025], 0.01).rotate(-18, 0, 0).translate(0.4, 0.02, d / 2 - 0.03);
  const wheel = cylinderX(0.14, 0.18, 14).translate(-w / 2 + 0.45, 0.18, d / 2 - 0.2);
  const { positions, normals, indices } = cableRun([[0.05, 0.84, 0.22], [0.06, 0.62, 0.52], [-0.2, 0.05, d / 2 - 0.08]], 0.03, 0.04);
  return [
    meshPart(`${slot.id}-legs`, place(slot, toMesh(legs)), PAINTS.iron),
    meshPart(`${slot.id}-tray`, place(slot, toMesh(tray)), PAINTS.steel),
    meshPart(`${slot.id}-lips`, place(slot, toMesh(lips)), PAINTS.ochre),
    meshPart(`${slot.id}-chassis`, place(slot, toMesh(tub)), PAINTS.graphite),
    meshPart(`${slot.id}-cell`, place(slot, toMesh(cell)), PAINTS.shell),
    meshPart(`${slot.id}-coil`, place(slot, toMesh(coil)), PAINTS.brass),
    meshPart(`${slot.id}-head`, place(slot, toMesh(head)), PAINTS.shell),
    meshPart(`${slot.id}-lens`, place(slot, toMesh(lens)), PAINTS.graphite),
    meshPart(`${slot.id}-lid`, place(slot, toMesh(lid)), PAINTS.shell),
    meshPart(`${slot.id}-wheel`, place(slot, toMesh(wheel)), PAINTS.rubber),
    meshPart(`${slot.id}-loom`, place(slot, { positions, normals, indices }), PAINTS.terracotta),
  ];
};
