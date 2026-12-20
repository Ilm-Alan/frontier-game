// An information kiosk.
import { manifold, toMesh } from "../../core/manifold";
import { made, meshPart, PAINTS, WARM_LIGHT } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, world, facingQuat, CHALK, chalkRing, type PropBuilder } from "./kit";

/**
 * An information kiosk facing its front (+z): a graphite column on a steel foot, a chalk housing leaning back with the
 * station directory's screen (anchor `-screen`, DIRECTORY), and a terracotta cap on a spine behind it, carrying the
 * chalk ring that marks information across the hall over a warm strip lighting the screen.
 */
export const kiosk: PropBuilder = (slot, ctx) => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const lean = 0.18, housing = { y: 1.55, width: w - 0.06, height: 1.05, depth: 0.18 };
  const front = d / 2 - 0.05, cap = [h - 0.2, h] as const;
  const screen = { width: housing.width - 0.14, height: housing.height - 0.16 };
  const out = housing.depth / 2 + 0.004;
  ctx.anchors.push({ name: `${slot.id}-screen`, position: world(slot, [0, housing.y + Math.sin(lean) * out, Math.cos(lean) * out]),
    rotation: facingQuat(slot.yaw, lean), extras: { anchor: "screen", screen: "DIRECTORY", width: screen.width, height: screen.height } });
  const shell = block([-housing.width / 2, -housing.height / 2, -housing.depth / 2], [housing.width / 2, housing.height / 2, housing.depth / 2], 0.04)
    .rotate((-lean * 180) / Math.PI, 0, 0).translate(0, housing.y, 0);
  // The column stops in the housing's lower half: higher, the leaning face falls behind the column's front.
  const column = Manifold.union([
    block([-0.16, 0.05, -0.12], [0.16, housing.y - 0.3, 0.12], 0.04),
    block([-0.13, housing.y - 0.4, -d / 2 + 0.08], [0.13, cap[0] + 0.02, -0.06], 0.03),
  ]);
  const strip = block([-screen.width / 2, cap[0] - 0.04, front - 0.08], [screen.width / 2, cap[0] + 0.01, front - 0.02], 0.008);
  const ring = chalkRing(0.07, 0.045, 0.015).translate(0, (cap[0] + cap[1]) / 2, front - 0.005);
  return [
    meshPart(`${slot.id}-foot`, place(slot, toMesh(block([-w * 0.4, 0, -d * 0.4], [w * 0.4, 0.08, d * 0.4], 0.03))), PAINTS.iron),
    meshPart(`${slot.id}-column`, place(slot, toMesh(column)), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-housing`, place(slot, toMesh(shell)), CHALK),
    meshPart(`${slot.id}-cap`, place(slot, toMesh(block([-w / 2, cap[0], -d / 2 + 0.05], [w / 2, cap[1], front], 0.04))), PAINTS.terracotta),
    meshPart(`${slot.id}-ring`, place(slot, toMesh(ring)), CHALK, false),
    meshPart(`${slot.id}-light`, place(slot, toMesh(strip)), WARM_LIGHT, false),
  ];
};
