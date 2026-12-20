// Mara's training bag (world.ts `heavyBag`): a padded canvas bag on a stiff chrome spring over a weighted enamel drum,
// a brass impact sensor ring round its middle, a score dial on the drum's front and a little amber lamp on its crown.
// The bag above the spring is its own anchor (`<slot>-swing`, at the spring's middle), which the client rocks when a
// blow lands (src/client/view/training.ts); the drum and the spring stay in the bake.
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type MeshData, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import type { PropSlot } from "../../src/shared/world";
import { lathe } from "../decor/surface";
import { DECO_LIGHT, made, meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import type { RoomContext } from "./room";

/** The spring's middle, which the bag rocks about: metres above the floor. */
export const BAG_PIVOT = 0.33;
/** The bag's padded body: from its bottom cap to its crown, and its radius. */
const BAG = { bottom: 0.4, top: 1.64, radius: 0.26 } as const;
/** The sensor ring's height, where a punch lands. */
const RING_Y = 1.15;

const CANVAS = made("cloth", "ochre", 0.58);
const LEATHER = made("cloth", "terracotta", 0.42);
const ENAMEL = made("enamel", "terracotta", 0.55);

/** A ring of round section `a` at radius `r` and height `y`. */
const torus = (r: number, y: number, a: number, sides = 10) =>
  lathe(Array.from({ length: sides }, (_, k): [number, number] => {
    const t = (k / sides) * Math.PI * 2;
    return [r + a * Math.cos(t), y + a * Math.sin(t)];
  }), 40);

/** The slot's frame to the world. */
const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));

export const heavyBag = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const { Manifold } = manifold();
  const [w, , d] = slot.footprint, foot = Math.min(w, d) / 2 - 0.02;
  // The weighted drum: a rubber foot ring under a terracotta enamel drum, a chrome band round it, its shoulder rising to
  // the spring's iron seat.
  const rubber = lathe([[foot - 0.05, 0], [foot, 0], [foot, 0.035], [foot - 0.05, 0.035]], 48);
  const drum = lathe([[0, 0.02], [foot - 0.02, 0.02], [foot - 0.01, 0.05], [foot - 0.01, 0.17], [foot - 0.05, 0.22],
    [0.17, 0.27], [0, 0.27]], 48);
  const band = torus(foot - 0.005, 0.11, 0.018);
  const seat = lathe([[0, 0.25], [0.12, 0.25], [0.12, 0.29], [0.075, 0.31], [0, 0.31]], 32);
  // The stiff spring: an iron post wound with chrome coils up to the bag's bottom plate.
  const post = Manifold.cylinder(0.095, 0.045, 0.045, 20, false).rotate(-90, 0, 0).translate(0, 0.29, 0);
  const coils = Manifold.union([0.315, 0.345, 0.375].map(y => torus(0.085, y, 0.014)));
  // The score dial on the drum's front: a brass-rimmed cream face in a little iron housing, its needle and lamp.
  const front = foot - 0.03;
  const housing = block([-0.09, 0.05, front - 0.04], [0.09, 0.2, front + 0.035], 0.02);
  const rim = torus(0.055, 0, 0.01, 8).rotate(90, 0, 0).translate(0, 0.125, front + 0.04);
  const face = Manifold.cylinder(0.012, 0.052, 0.052, 32, false).translate(0, 0.125, front + 0.03);
  const needle = block([-0.004, 0, -0.003], [0.004, 0.042, 0.003], 0.001).rotate(0, 0, -35).translate(0, 0.125, front + 0.046);
  const lamp = Manifold.sphere(0.018, 16).translate(0.065, 0.185, front + 0.03);

  // The swinging bag, in its anchor's frame (the spring's middle, facing as the slot).
  const y = (at: number) => at - BAG_PIVOT, r = BAG.radius;
  const plate = Manifold.cylinder(0.04, 0.13, 0.13, 32, false).rotate(-90, 0, 0).translate(0, y(0.37), 0);
  // Padded canvas, a little fuller at the middle, quilted by three stitched grooves.
  const seams = [0.78, 1.42];
  const profile: [number, number][] = [[0, y(BAG.bottom + 0.06)]];
  for (let k = 0; k <= 24; k++) {
    const at = BAG.bottom + 0.06 + (k / 24) * (BAG.top - BAG.bottom - 0.14);
    const swell = r + 0.012 * Math.sin(((at - BAG.bottom) / (BAG.top - BAG.bottom)) * Math.PI);
    const groove = seams.some(s => Math.abs(at - s) < 0.02) ? 0.012 : 0;
    profile.push([swell - groove, y(at)]);
  }
  profile.push([0, y(BAG.top - 0.08)]);
  const canvas = lathe(profile, 48);
  // Leather caps over both ends, rounded where a hand meets them.
  const lower = lathe([[0, y(BAG.bottom)], [r - 0.06, y(BAG.bottom)], [r + 0.008, y(BAG.bottom + 0.05)], [r + 0.01, y(BAG.bottom + 0.13)],
    [0, y(BAG.bottom + 0.13)]], 48);
  const upper = lathe([[0, y(BAG.top - 0.15)], [r + 0.01, y(BAG.top - 0.15)], [r + 0.008, y(BAG.top - 0.05)], [r - 0.07, y(BAG.top)],
    [0, y(BAG.top)]], 48);
  // Four lacing straps run between the caps, a hand's width proud of the canvas.
  const straps = Manifold.union([0, 1, 2, 3].map(k => block([-0.025, y(BAG.bottom + 0.1), r - 0.01], [0.025, y(BAG.top - 0.12), r + 0.014], 0.006)
    .rotate(0, 45 + k * 90, 0)));
  // The brass impact ring and its eight sensor studs.
  const ring = Manifold.union([
    lathe([[r + 0.006, y(RING_Y - 0.04)], [r + 0.03, y(RING_Y - 0.035)], [r + 0.034, y(RING_Y)], [r + 0.03, y(RING_Y + 0.035)],
      [r + 0.006, y(RING_Y + 0.04)]], 48),
    ...Array.from({ length: 8 }, (_, k) => Manifold.sphere(0.017, 12).translate(0, y(RING_Y), r + 0.036).rotate(0, k * 45, 0)),
  ]);
  // The crown: a chrome collar holding the amber score lamp.
  const collar = lathe([[0, y(BAG.top - 0.01)], [0.075, y(BAG.top - 0.01)], [0.08, y(BAG.top + 0.02)], [0.05, y(BAG.top + 0.035)],
    [0, y(BAG.top + 0.035)]], 32);
  const glow = lathe([[0, y(BAG.top + 0.03)], [0.042, y(BAG.top + 0.03)], [0.04, y(BAG.top + 0.06)], [0.022, y(BAG.top + 0.085)],
    [0, y(BAG.top + 0.09)]], 24);

  const pivot: Vec3 = [0, BAG_PIVOT, 0];
  const c = Math.cos(slot.yaw), s = Math.sin(slot.yaw);
  ctx.anchors.push({
    name: `${slot.id}-swing`, position: [slot.at[0] + c * pivot[0] + s * pivot[2], slot.at[1] + pivot[1], slot.at[2] - s * pivot[0] + c * pivot[2]],
    rotation: yawQuat(slot.yaw), extras: { anchor: "swing" },
    children: [
      meshPart("plate", toMesh(plate), PAINTS.iron),
      meshPart("canvas", toMesh(canvas), CANVAS),
      meshPart("caps", toMesh(Manifold.union([lower, upper])), LEATHER),
      meshPart("straps", toMesh(straps), LEATHER),
      meshPart("ring", toMesh(ring), PAINTS.brass),
      meshPart("collar", toMesh(collar), PAINTS.chrome),
      meshPart("lamp", toMesh(glow), DECO_LIGHT, false),
    ],
  });
  return [
    meshPart(`${slot.id}-foot`, place(slot, toMesh(rubber)), PAINTS.rubber),
    meshPart(`${slot.id}-drum`, place(slot, toMesh(drum)), ENAMEL),
    meshPart(`${slot.id}-band`, place(slot, toMesh(Manifold.union([band, rim]))), PAINTS.chrome),
    meshPart(`${slot.id}-seat`, place(slot, toMesh(Manifold.union([seat, post, housing]))), PAINTS.iron),
    meshPart(`${slot.id}-spring`, place(slot, toMesh(coils)), PAINTS.chrome),
    meshPart(`${slot.id}-dial`, place(slot, toMesh(face)), PAINTS.shell),
    meshPart(`${slot.id}-needle`, place(slot, toMesh(needle)), PAINTS.graphite),
    meshPart(`${slot.id}-dial-lamp`, place(slot, toMesh(lamp)), DECO_LIGHT, false),
  ];
};
