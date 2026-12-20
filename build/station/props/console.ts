// A console.
import { toMesh } from "../../core/manifold";
import type { Vec3 } from "../../core/types";
import { made, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, world, facingQuat, type PropBuilder } from "./kit";

/** A panelled graphite pedestal on a steel foot under an enamelled chalk desk whose top tilts toward a user on its +z side, with a lit screen. */
export const consoleProp: PropBuilder = (slot, ctx) => {
  const [w, h, d] = slot.footprint;
  const tilt = 0.55, deskY = h - 0.28;
  const desk = block([-w / 2, -0.09, -d / 2], [w / 2, 0.09, d / 2], 0.04).rotate((tilt * 180) / Math.PI, 0, 0).translate(0, deskY, 0);
  // The column stands inside its foot plate, so their undersides never share the floor's plane.
  const column = block([-w * 0.32, 0.06, -d * 0.3], [w * 0.32, deskY - 0.05, d * 0.3], 0.05);
  const foot = block([-w * 0.42, 0, -d * 0.42], [w * 0.42, 0.12, d * 0.42], 0.04);
  const screen: Vec3 = [0, deskY + 0.1 * Math.cos(tilt), 0.1 * Math.sin(tilt)];
  ctx.anchors.push({ name: `${slot.id}-screen`, position: world(slot, screen), rotation: facingQuat(slot.yaw, Math.PI / 2 - tilt), extras: { anchor: "screen", screen: "STATUS", width: w * 0.78, height: d * 0.72 } });
  return [
    meshPart(`${slot.id}-desk`, place(slot, toMesh(desk)), PAINTS.shell),
    meshPart(`${slot.id}-pedestal`, place(slot, toMesh(column)), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-foot`, place(slot, toMesh(foot)), PAINTS.iron),
  ];
};
