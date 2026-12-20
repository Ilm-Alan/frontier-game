// The arrivals and departures board.
import { manifold, toMesh } from "../../core/manifold";
import { made, meshPart, PAINTS, WARM_LIGHT } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, world, facingQuat, CHALK, chalkRing, type PropBuilder } from "./kit";

/**
 * The arrivals and departures board, facing whoever looks at its front (+z): a graphite cabinet on two riveted posts
 * over chalk plinths, its screen across the face in a steel frame (anchor `-screen`, TRAFFIC), a terracotta header
 * carrying the station's chalk ring under a graphite cornice, and a warm strip along the header's foot over the screen.
 */
export const departureBoard: PropBuilder = (slot, ctx) => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const back = -d / 2 + 0.12, face = d / 2 - 0.12, legs = w / 2 - 0.4;
  // The header and the cornice each sink 3 cm into what they sit on, so no two parts share a face's plane.
  const cabinet = [2, h - 0.9] as const, header = [h - 0.93, h - 0.22] as const;
  const screen = { y: (cabinet[0] + cabinet[1]) / 2, width: w - 0.5, height: cabinet[1] - cabinet[0] - 0.3 };
  ctx.anchors.push({ name: `${slot.id}-screen`, position: world(slot, [0, screen.y, face + 0.004]), rotation: facingQuat(slot.yaw),
    extras: { anchor: "screen", screen: "TRAFFIC", width: screen.width, height: screen.height } });
  const [sw, sh] = [screen.width / 2, screen.height / 2];
  const frame = block([-sw - 0.07, screen.y - sh - 0.07, face - 0.02], [sw + 0.07, screen.y + sh + 0.07, face + 0.03], 0.015)
    .subtract(block([-sw, screen.y - sh, face - 0.1], [sw, screen.y + sh, face + 0.1], 0.005));
  const posts = Manifold.union([-1, 1].map(s => block([s * legs - 0.16, 0.3, -0.16], [s * legs + 0.16, cabinet[0] + 0.1, 0.16], 0.03)));
  const plinths = Manifold.union([-1, 1].map(s => block([s * legs - 0.28, 0, -0.28], [s * legs + 0.28, 0.32, 0.28], 0.05)));
  const bands = Manifold.union([-1, 1].flatMap(s => [0.9, 1.6].map(y => block([s * legs - 0.18, y, -0.18], [s * legs + 0.18, y + 0.08, 0.18], 0.02))));
  const cornice = block([-w / 2, header[1] - 0.03, -d / 2 + 0.06], [w / 2, h, d / 2], 0.05);
  const strip = block([-sw, cabinet[1] - 0.07, face - 0.01], [sw, cabinet[1] - 0.03, face + 0.07], 0.01);
  const ring = chalkRing(0.2, 0.14, 0.02).translate(0, (header[0] + header[1]) / 2, face + 0.015);
  return [
    meshPart(`${slot.id}-plinths`, place(slot, toMesh(plinths)), CHALK),
    meshPart(`${slot.id}-posts`, place(slot, toMesh(Manifold.union([posts, cornice]))), made("metal", "graphite", 0.5)),
    meshPart(`${slot.id}-bands`, place(slot, toMesh(bands)), PAINTS.iron),
    meshPart(`${slot.id}-cabinet`, place(slot, toMesh(block([-w / 2 + 0.05, cabinet[0], back], [w / 2 - 0.05, cabinet[1], face], 0.05))), made("enamel", "graphite", 0.5)),
    meshPart(`${slot.id}-frame`, place(slot, toMesh(frame)), PAINTS.steel),
    meshPart(`${slot.id}-header`, place(slot, toMesh(block([-w / 2 + 0.05, header[0], back], [w / 2 - 0.05, header[1], face + 0.02], 0.04))), PAINTS.terracotta),
    meshPart(`${slot.id}-ring`, place(slot, toMesh(ring)), CHALK, false),
    meshPart(`${slot.id}-light`, place(slot, toMesh(strip)), WARM_LIGHT, false),
  ];
};
