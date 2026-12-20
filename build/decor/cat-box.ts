// `decor:cat-box` (a decor upgrade for the cabin's BED spot): the cardboard box every cat chooses over the bed bought for
// it. A shipping box with its four flaps folded out at easy angles, a strip of tape and two "this way up" arrows, a
// rose fleece cushion inside with a bolster round its edge (its middle about 0.05 m up, where a cat curls), and a
// little toy mouse on the floor beside it. Its origin is the floor under its middle; it faces +z.
import type { Manifold } from "manifold-3d";
import { BED_HEIGHT } from "../../src/shared/decor";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { meshPart, tone } from "../core/paint";
import { block } from "../core/primitives";
import { FLAT_RANGE } from "../../src/shared/recipes";
import { lathe, mixHex, normalize, roundSection, tube, type PathPoint } from "./surface";

/** The box: width (x), depth (z), height, the board's thickness; each flap's length and how far it is folded out (°). */
const BOX = { w: 0.44, d: 0.34, h: 0.2, t: 0.006 } as const;
const FLAPS = { front: [0.15, 168], back: [0.15, 118], left: [0.19, 140], right: [0.19, 152] } as const;
/** The cushion's half axes, its bolster's radius and its middle's height over the box's floor. */
const CUSHION = { a: 0.2, b: 0.15, bolster: 0.032, middle: BED_HEIGHT.box - BOX.t } as const;

export function catBox(): Part[] {
  const { Manifold } = manifold();
  const { w, d, h, t } = BOX;
  const walls = Manifold.union([
    block([-w / 2, 0, -d / 2], [w / 2, t, d / 2], 0.002),
    block([-w / 2, 0, d / 2 - t], [w / 2, h, d / 2], 0.002), block([-w / 2, 0, -d / 2], [w / 2, h, -d / 2 + t], 0.002),
    block([-w / 2, 0, -d / 2], [-w / 2 + t, h, d / 2], 0.002), block([w / 2 - t, 0, -d / 2], [w / 2, h, d / 2], 0.002),
  ]);
  // Each flap hinged on its wall's top edge, swung out by its angle (0 standing up, 180 flat down the wall's face).
  const flap = (width: number, length: number, angle: number) => block([-width / 2, 0, -t / 2], [width / 2, length, t / 2], 0.002).rotate([angle, 0, 0]);
  const flaps = Manifold.union([
    flap(w - 0.004, FLAPS.front[0], FLAPS.front[1]).translate([0, h, d / 2 - t / 2]),
    flap(w - 0.004, FLAPS.back[0], -FLAPS.back[1]).translate([0, h, -d / 2 + t / 2]),
    flap(d - 0.004, FLAPS.left[0], FLAPS.left[1]).rotate([0, -90, 0]).translate([-w / 2 + t / 2, h, 0]),
    flap(d - 0.004, FLAPS.right[0], FLAPS.right[1]).rotate([0, 90, 0]).translate([w / 2 - t / 2, h, 0]),
  ]);
  // Tape along the back flap's middle, and two arrows printed on the right side.
  const tape = block([-0.025, 0, -t / 2 - 0.0008], [0.025, FLAPS.back[0] * 0.8, t / 2 + 0.0008], 0.0005).rotate([-FLAPS.back[1], 0, 0]).translate([0, h, -d / 2 + t / 2]);
  const arrow = (z: number) => Manifold.union([
    block([0, 0.05, -0.004], [0.0012, 0.11, 0.004], 0.0003),
    Manifold.hull([[0, 0.135, 0], [0, 0.105, -0.017], [0, 0.105, 0.017], [0.0012, 0.135, 0], [0.0012, 0.105, -0.017], [0.0012, 0.105, 0.017]] as Vec3[]),
  ]).translate([w / 2, 0, z]);
  // The cushion: a rose fleece bolster ring round a softly dipped middle.
  const cushion = lathe([[0, t], [1 - CUSHION.bolster / CUSHION.b, t], [1 - CUSHION.bolster / CUSHION.b * 0.2, t + 0.004], [1, t + CUSHION.bolster * 0.9],
    [1 - CUSHION.bolster / CUSHION.b * 0.5, t + CUSHION.bolster * 1.9], [1 - CUSHION.bolster / CUSHION.b * 1.3, t + CUSHION.bolster * 1.6],
    [0.5, t + CUSHION.middle - 0.004], [0, t + CUSHION.middle]], 48).scale([CUSHION.a, 1, CUSHION.b]);
  // The toy mouse: a grey body, pink ears and nose, a tail curling behind.
  const mouse = Manifold.sphere(1, 16).scale([0.022, 0.017, 0.032]).translate([0, 0.016, 0]);
  const ears = Manifold.union([-1, 1].map(s => Manifold.sphere(1, 10).scale([0.009, 0.009, 0.003]).translate([s * 0.011, 0.03, 0.016])));
  const nose = Manifold.sphere(0.004, 8).translate([0, 0.014, 0.032]);
  const tail: PathPoint[] = Array.from({ length: 14 }, (_, k) => {
    const a = k * 0.28, at: Vec3 = [Math.sin(a) * 0.03, 0.004, -0.03 - k * 0.006];
    return { at, tangent: normalize([Math.cos(a) * 0.03 * 0.28, 0, -0.006]), side: normalize([0.006, 0, Math.cos(a) * 0.03 * 0.28]) };
  });
  const mouseAt: Vec3 = [w / 2 + 0.06, 0, d / 2 + 0.02], mouseYaw = 35;
  const placeMouse = (m: Manifold) => m.rotate([0, mouseYaw, 0]).translate(mouseAt);
  const tailMesh = transform(tube(tail, roundSection(0.0022, 5), () => 1, false, 2), compose(mouseAt, [0, Math.sin((mouseYaw * Math.PI) / 360), 0, Math.cos((mouseYaw * Math.PI) / 360)]));
  const cardboard = mixHex(tone("wood", 0.86), tone("ochre", 0.55), 0.3);
  return [
    meshPart("box-walls", toMesh(walls), { family: "trim", recipe: "matte", tint: "colour", color: cardboard, range: FLAT_RANGE }),
    meshPart("box-flaps", toMesh(flaps), { family: "trim", recipe: "matte", tint: "colour", color: mixHex(tone("wood", 0.9), tone("ochre", 0.6), 0.25), range: FLAT_RANGE }),
    meshPart("box-tape", toMesh(tape), { family: "trim", recipe: "matte", tint: "colour", color: mixHex(tone("wood", 0.55), tone("ochre", 0.45), 0.3), range: FLAT_RANGE }),
    meshPart("box-arrows", toMesh(Manifold.union([arrow(-0.05), arrow(0.05)])), { family: "trim", recipe: "matte", tint: "colour", color: tone("graphite", 0.3), range: FLAT_RANGE }),
    meshPart("box-cushion", toMesh(cushion), { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("terracotta", 0.68), tone("armour", 0.9), 0.4) }),
    meshPart("box-mouse", toMesh(placeMouse(mouse)), { family: "trim", recipe: "cloth", tint: "colour", color: tone("chalk", 0.55) }),
    meshPart("box-mouse-pink", toMesh(placeMouse(Manifold.union([ears, nose]))), { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("terracotta", 0.75), tone("armour", 0.95), 0.45) }),
    meshPart("box-mouse-tail", tailMesh, { family: "trim", recipe: "cloth", tint: "colour", color: mixHex(tone("terracotta", 0.75), tone("armour", 0.95), 0.45) }),
  ];
}
