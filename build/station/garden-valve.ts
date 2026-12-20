import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type MeshData, type Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { lathe } from "../decor/surface";
import { flat, made, meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { workPart } from "./props/kit";
import type { RoomContext } from "./room";

const ENAMEL = made("enamel", "sage", 0.42);
const WHEEL = flat("crimson", 0.45);

/** A ring of round section `a` at radius `r` and height `y`. */
const torus = (r: number, y: number, a: number, sides = 12) =>
  lathe(Array.from({ length: sides }, (_, k): [number, number] => {
    const t = (k / sides) * Math.PI * 2;
    return [r + a * Math.cos(t), y + a * Math.sin(t)];
  }), 48);

/** The slot's frame to the world. */
const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));

export const irrigationValve = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const { Manifold } = manifold();
  const [w, h, d] = slot.footprint;
  // The handwheel's rim radius and centre height: the wheel fills the footprint's width under its top.
  const rim = w / 2 - 0.045, wheel = h - 0.17;
  // The standpipe stands forward of the middle so the wheel stays inside the footprint; the return drops behind it.
  const up = d / 2 - rim - 0.045, down = -d / 2 + 0.12, arm = 0.69;

  // The iron deck plate, bolted down at its corners; the brass flanges sit into it.
  const plate = block([-w / 2 + 0.07, 0, -d / 2 + 0.02], [w / 2 - 0.07, 0.07, d / 2 - 0.06], 0.03);
  const bolts = Manifold.union([-1, 1].flatMap(sx => [-d / 2 + 0.07, d / 2 - 0.11].map(z =>
    lathe([[0, 0.06], [0.022, 0.06], [0.022, 0.082], [0.012, 0.094], [0, 0.094]], 12).translate(sx * (w / 2 - 0.12), 0, z))));
  const flanges = Manifold.union([
    lathe([[0, 0.06], [0.14, 0.06], [0.145, 0.09], [0.12, 0.115], [0, 0.115]], 32).translate(0, 0, up),
    lathe([[0, 0.06], [0.095, 0.06], [0.1, 0.085], [0.08, 0.105], [0, 0.105]], 32).translate(0, 0, down),
  ]);

  const pipe = Manifold.union([
    lathe([[0, 0.1], [0.085, 0.1], [0.085, 0.5], [0.13, 0.545], [0.155, 0.6], [0.155, 0.77], [0.13, 0.815], [0.085, 0.845], [0, 0.845]], 32)
      .translate(0, 0, up),
    Manifold.cylinder(up - down, 0.06, 0.06, 20, false).translate(0, arm, down),
    Manifold.cylinder(arm - 0.08, 0.06, 0.06, 20, false).rotate(-90, 0, 0).translate(0, 0.08, down),
  ]);
  // Brass: two bands round the body, the bonnet, and the outlet's elbow.
  const brass = Manifold.union([
    Manifold.union([
      torus(0.155, 0.62, 0.024), torus(0.155, 0.75, 0.024),
      lathe([[0, 0.82], [0.1, 0.82], [0.105, 0.86], [0.07, 0.97], [0.045, 0.995], [0, 0.995]], 32),
    ]).translate(0, 0, up),
    Manifold.sphere(0.085, 24).translate(0, arm, down),
  ]);
  const stem = Manifold.cylinder(wheel - 0.91, 0.022, 0.022, 12, false).rotate(-90, 0, 0).translate(0, 0.97, up);
  // The handwheel, in its hub's frame: a round rim on four spokes dished up to a domed hub, so it reads as a wheel to
  // turn from the side too, and the brass hex nut holding it.
  const nut = lathe([[0, 0.085], [0.036, 0.085], [0.036, 0.12], [0.022, 0.135], [0, 0.135]], 6);
  const spoke = (turn: number) => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return Manifold.hull([Manifold.sphere(0.022, 10).translate(c * 0.04, 0.06, s * 0.04), Manifold.sphere(0.022, 10).translate(c * rim, 0, s * rim)]);
  };
  const handwheel = Manifold.union([
    torus(rim, 0, 0.04),
    lathe([[0, 0], [0.06, 0], [0.065, 0.06], [0.05, 0.095], [0, 0.095]], 24),
    ...[1, 3, 5, 7].map(k => spoke((k * Math.PI) / 4)),
  ]);
  // Shut clockwise from above, a turn and a half: the spokes' and the nut's shared half-turn symmetry, so it stops as it started.
  workPart(slot, ctx, [0, wheel, up], { spin: [0, -3 * Math.PI, 0] },
    [meshPart(`${slot.id}-wheel`, toMesh(handwheel), WHEEL), meshPart(`${slot.id}-nut`, toMesh(nut), PAINTS.brass)]);
  return [
    meshPart(`${slot.id}-plate`, place(slot, toMesh(plate)), PAINTS.iron),
    meshPart(`${slot.id}-bolts`, place(slot, toMesh(bolts)), PAINTS.steel),
    meshPart(`${slot.id}-flanges`, place(slot, toMesh(flanges)), PAINTS.brass),
    meshPart(`${slot.id}-pipe`, place(slot, toMesh(pipe)), ENAMEL),
    meshPart(`${slot.id}-brass`, place(slot, toMesh(brass)), PAINTS.brass),
    meshPart(`${slot.id}-stem`, place(slot, toMesh(stem)), PAINTS.chrome),
  ];
};
