// Mara's fabricator bench.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { DECO_LIGHT, made, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, world, facingQuat, cylinder, CHALK, type PropBuilder } from "./kit";
import { limb } from "./plants";

/**
 * Mara's fabricator bench: a 4 × 1.6 m chalk work surface over a graphite apron on two
 * trestles, a shelf of parts boxes under it, a terracotta input bin of bar stock on its back left corner beside the
 * steel fabricator head on an ochre arm over the work piece (an enamelled hull panel with its terracotta stripe), a toolbox, and
 * the hull registry screen in a graphite frame at the back right, over the place the registry is signed, facing whoever walks up to the front (+z).
 */
export const fabricatorBench: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const top = 0.12, surface = h - 0.1, shelf = 0.3;
  const frame: Manifold[] = [];
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.3);
    for (const sz of [-1, 1]) frame.push(block([x - 0.09, 0.1, sz * (d / 2 - 0.2) - 0.09], [x + 0.09, surface - top, sz * (d / 2 - 0.2) + 0.09], 0.03));
    frame.push(block([x - 0.13, 0, -d / 2 + 0.04], [x + 0.13, 0.14, d / 2 - 0.04], 0.04));
  }
  // The apron under the top, and the shelf's two rails.
  frame.push(block([-w / 2 + 0.06, surface - top - 0.12, -d / 2 + 0.05], [w / 2 - 0.06, surface - top + 0.01, d / 2 - 0.05], 0.03));
  for (const sz of [-1, 1]) frame.push(block([-w / 2 + 0.25, shelf - 0.08, sz * (d / 2 - 0.2) - 0.04], [w / 2 - 0.25, shelf, sz * (d / 2 - 0.2) + 0.04], 0.015));
  const slab = block([-w / 2, surface - top, -d / 2], [w / 2, surface, d / 2], 0.05);
  const boards = block([-w / 2 + 0.25, shelf, -d / 2 + 0.14], [w / 2 - 0.25, shelf + 0.06, d / 2 - 0.14], 0.02);
  // Parts boxes on the shelf, alternating terracotta and chalk.
  const boxes: [Manifold[], Manifold[]] = [[], []];
  for (let k = 0; k < 4; k++) {
    const x = -w / 2 + 0.75 + k * 0.83 + (random() - 0.5) * 0.12, bw = 0.5 + random() * 0.14, bh = 0.24 + random() * 0.14;
    boxes[k % 2 as 0 | 1].push(block([x - bw / 2, shelf + 0.06, -d / 2 + 0.3], [x + bw / 2, shelf + 0.06 + bh, d / 2 - 0.26], 0.03));
  }
  // The input bin, open to the top, at the back left corner by the fabricator it feeds, holding bright bar stock. The
  // back right corner is the registry screen's: a second bin there stood round the screen's post.
  const bx = -(w / 2 - 0.42);
  const bin = block([bx - 0.34, surface, -d / 2 + 0.06], [bx + 0.34, surface + 0.36, -d / 2 + 0.62], 0.04)
    .subtract(block([bx - 0.27, surface + 0.08, -d / 2 + 0.13], [bx + 0.27, surface + 0.5, -d / 2 + 0.55], 0.02));
  // Bars lying along the bin, three on its floor and two over the gaps between them, each turned a little about its own
  // middle and sunk 3 mm into what it lies on.
  const stock: Manifold[] = [], cz = -d / 2 + 0.34, bar = { half: 0.07, tall: 0.09, length: 0.18 } as const;
  for (const [x, y] of [[-0.165, 0], [0, 0], [0.165, 0], [-0.0825, 1], [0.0825, 1]] as const) {
    const foot = surface + 0.08 - 0.003 + y * (bar.tall - 0.003);
    stock.push(block([-bar.half, 0, -bar.length], [bar.half, bar.tall, bar.length], 0.02).rotate(0, (random() - 0.5) * 6, 0).translate(bx + x, foot, cz));
  }
  // The fabricator: an ochre arm from a graphite base on the back edge, its head over the work piece at the front.
  const [ax, piece] = [-0.55, 0.22];
  const elbow: Vec3 = [ax - 0.2, surface + 1.05, -d / 2 + 0.55], wrist: Vec3 = [ax, surface + 0.62, piece];
  const arm = [limb([ax + 0.05, surface + 0.22, -d / 2 + 0.3], elbow, 0.075, 0.065, 6), limb(elbow, wrist, 0.065, 0.055, 6)];
  const head = Manifold.union([
    block([ax - 0.16, surface + 0.38, piece - 0.14], [ax + 0.16, surface + 0.66, piece + 0.14], 0.04),
    block([ax - 0.2, surface, -d / 2 + 0.1], [ax + 0.3, surface + 0.22, -d / 2 + 0.5], 0.04),
    // Two clamp jaws holding the panel.
    ...[-1, 1].map(s => block([ax + s * 0.5 - 0.06, surface, piece - 0.2], [ax + s * 0.5 + 0.06, surface + 0.2, piece + 0.2], 0.02)),
  ]);
  const nozzle = block([ax - 0.05, surface + 0.3, piece - 0.05], [ax + 0.05, surface + 0.39, piece + 0.05], 0.015);
  // The work piece: a curved hull panel on the clamps, chalk with its terracotta stripe wrapped round it. The stripe's
  // inner face and cut edges stand `inset` inside the panel's, so the two never share a plane.
  const curve = (from: number, to: number, grow: number, inset: number) => cylinder(to - from, 0.7 + grow, 20).rotate(0, 90, 0)
    .translate((from + to) / 2, surface + 0.16 - 0.7, piece)
    .subtract(cylinder(1, 0.62 + inset, 20).rotate(0, 90, 0).translate(ax, surface + 0.16 - 0.7, piece))
    .intersect(block([from - 0.01, surface + 0.02 + inset, piece - 0.4 + inset], [to + 0.01, surface + 0.3, piece + 0.4 - inset], 0.01));
  const panel = curve(ax - 0.44, ax + 0.44, 0, 0);
  const stripe = curve(ax - 0.12, ax + 0.06, 0.012, 0.004);
  // A toolbox on the front right: terracotta with a rubber grip.
  const tx = 1.1, tz = 0.4;
  const toolbox = block([tx - 0.28, surface, tz - 0.14], [tx + 0.28, surface + 0.2, tz + 0.14], 0.03);
  const handle = block([tx - 0.15, surface + 0.2, tz - 0.02], [tx + 0.15, surface + 0.27, tz + 0.02], 0.01);
  // The registry screen stands over the signing place in a graphite frame on two posts, leaning back toward the eye.
  const [sx, sw, sh, lean] = [0.95, 1.7, 1, 0.2];
  const plateAt: Vec3 = [sx, surface + 0.5 + sh / 2, -d / 2 + 0.2];
  const plate = block([-sw / 2 - 0.08, -sh / 2 - 0.08, -0.06], [sw / 2 + 0.08, sh / 2 + 0.08, 0.05], 0.03).rotate((-lean * 180) / Math.PI, 0, 0).translate(...plateAt);
  const posts = Manifold.union([-1, 1].map(s => block([sx + s * (sw / 2 - 0.12) - 0.05, surface, -d / 2 + 0.12], [sx + s * (sw / 2 - 0.12) + 0.05, plateAt[1], -d / 2 + 0.24], 0.015)));
  ctx.anchors.push({ name: `${slot.id}-registry`, position: world(slot, [sx, plateAt[1] + Math.sin(lean) * 0.055, plateAt[2] + Math.cos(lean) * 0.055]),
    rotation: facingQuat(slot.yaw, lean), extras: { anchor: "screen", screen: "REGISTRY", width: sw, height: sh } });
  return [
    meshPart(`${slot.id}-top`, place(slot, toMesh(slab)), CHALK),
    // The work piece is an enamelled hull panel; the head, its base and jaws bare steel; the bin's stock bright bar.
    meshPart(`${slot.id}-panel`, place(slot, toMesh(panel)), PAINTS.shell),
    meshPart(`${slot.id}-frame`, place(slot, toMesh(Manifold.union(frame))), made("metal", "graphite", 0.5)),
    meshPart(`${slot.id}-registry`, place(slot, toMesh(Manifold.union([plate, posts]))), PAINTS.graphite),
    meshPart(`${slot.id}-head`, place(slot, toMesh(head)), PAINTS.steel),
    meshPart(`${slot.id}-stock`, place(slot, toMesh(Manifold.union(stock))), made("metal", "slate", 0.72)),
    meshPart(`${slot.id}-handle`, place(slot, toMesh(handle)), PAINTS.rubber),
    meshPart(`${slot.id}-wood`, place(slot, toMesh(boards)), PAINTS.wood),
    meshPart(`${slot.id}-terracotta`, place(slot, toMesh(Manifold.union([bin, ...boxes[0], toolbox, stripe]))), PAINTS.terracotta),
    meshPart(`${slot.id}-boxes`, place(slot, toMesh(Manifold.union(boxes[1]))), CHALK),
    meshPart(`${slot.id}-arm`, place(slot, concat(arm, `${slot.id}-arm`)), PAINTS.ochre),
    meshPart(`${slot.id}-lights`, place(slot, concat([toMesh(nozzle), toMesh(block([-0.6, surface - top - 0.08, d / 2 - 0.06], [0.6, surface - top - 0.03, d / 2 - 0.03], 0.008))], `${slot.id}-lights`)), DECO_LIGHT, false),
  ];
};
