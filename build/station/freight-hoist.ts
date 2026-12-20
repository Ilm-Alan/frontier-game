// The Freight Lock's monorail hoist (world.ts `freightHoist`): a runway beam hung from the roof over the staging floor, a
// trolley and chain hoist on it with a cargo module slung from a spreader bar just over a working crew's heads. All of
// it hangs above head height, so nothing under it is a collision; the module on the floor beneath is the room's own prop.
import { manifold } from "../core/manifold";
import { compose, type Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { block, yawQuat } from "../core/primitives";
import { beam, cableRun, hanger, hazard, hookBlock, Rig, rod, warningPlate } from "./rigging";
import type { RoomContext } from "./room";

/** The runway beam's centre over the floor, and the slung load's underside and top. */
const BEAM_Y = 8.2, LOAD = { bottom: 2.4, top: 3.5 } as const;
/** The runway's section (the Recovery Deck hoist's). */
const RUNWAY = { depth: 0.4, width: 0.26, flange: 0.035, web: 0.025 } as const;

/**
 * The footprint's length (x) is the runway, its middle where the trolley stands over the load (its depth and height are
 * unused). Hangers every 4.5 m or so to the roof (`ctx.layout.ceiling`), a hazard-edged stop at each end of the runway,
 * a festoon cable from its east end to the trolley, and the load a panelled chalk cargo module banded in ochre on four
 * slings from the spreader.
 */
export const freightHoist = (slot: PropSlot, ctx: RoomContext): Part[] => {
  const [length] = slot.footprint;
  const { Manifold } = manifold();
  const ceiling = ctx.layout.floor.y + ctx.layout.ceiling, half = length / 2 - 0.4;
  const rig = new Rig();
  rig.add("ochre", beam([-half, BEAM_Y, 0], [half, BEAM_Y, 0], RUNWAY));
  const top = BEAM_Y + 0.525;
  const count = Math.max(2, Math.round((2 * half) / 4.5) + 1);
  for (let k = 0; k < count; k++) {
    const x = -half + (k * 2 * half) / (count - 1);
    if (Math.abs(x) < 0.9) continue;
    hanger(rig, [x, BEAM_Y + RUNWAY.depth / 2, 0], ceiling, { width: RUNWAY.width, across: [0, 0, 1] });
  }
  for (const s of [-1, 1]) hazard(rig, [s > 0 ? half : -half - 0.14, BEAM_Y - 0.28, -0.14], [s > 0 ? half + 0.14 : -half, BEAM_Y + 0.28, 0.14], 2, 0.07);
  warningPlate(rig, [half - 0.7, BEAM_Y, -0.13 - 0.005], [0, 0, -1], 0.24);

  // The trolley on the runway's bottom flange, the chain hoist under it, and the festoon along the runway.
  const flangeTop = BEAM_Y - RUNWAY.depth / 2 + RUNWAY.flange, wheelY = flangeTop + 0.07;
  for (const x of [-0.2, 0.2]) for (const s of [-1, 1]) rig.add("steel", Manifold.cylinder(0.05, 0.07, 0.07, 18, true).translate(x, wheelY, s * 0.065));
  for (const s of [-1, 1]) {
    rig.add("plate", block([-0.34, top - 1.15, s > 0 ? 0.15 : -0.17], [0.34, wheelY + 0.1, s > 0 ? 0.17 : -0.15], 0.01));
    rig.add("fittings", ...[-0.2, 0.2].map(x => rod([x, wheelY, s * 0.02], [x, wheelY, s * 0.19], 0.02, 8)));
    hazard(rig, [-0.344, top - 1.15, s > 0 ? 0.168 : -0.19], [0.344, top - 0.97, s > 0 ? 0.19 : -0.168], 2, 0.09);
  }
  const drumY = top - 1.4, alongX = (len: number, r: number, from: number) => Manifold.cylinder(len, r, r, 24).rotate([0, 90, 0]).translate(from, drumY, 0);
  rig.add("graphite", block([-0.45, top - 1.22, -0.2], [0.62, top - 1.15, 0.2], 0.01), block([-0.45, drumY - 0.12, -0.12], [-0.33, top - 1.22, 0.12], 0.01));
  rig.add("shell", alongX(0.5, 0.17, -0.3), alongX(0.3, 0.13, 0.3));
  rig.add("steel", ...Array.from({ length: 5 }, (_, k) => alongX(0.08, 0.178, -0.27 + k * 0.09)));
  rig.add("graphite", alongX(0.03, 0.22, -0.31), alongX(0.03, 0.22, 0.2), ...[0.42, 0.48, 0.54].map(x => alongX(0.025, 0.145, x)));
  rig.add("brass", alongX(0.03, 0.14, 0.32));
  rig.addMesh("cable", cableRun([[half - 0.25, BEAM_Y - 0.1, 0.16], [1.5, BEAM_Y - 0.1, 0.16]], 0.022, 0.2), cableRun([[1.5, BEAM_Y - 0.1, 0.16], [0.45, top - 1.18, 0.18]], 0.022));

  // The rope down to the hook block, its shackle and the spreader bar, and four slings down to the module.
  const H = 5.05, spreaderY = H - 0.55, scale = 0.55;
  const { sheave } = hookBlock(rig, [0, H, 0], scale);
  for (const x of [-0.1, 0.05]) rig.add("fittings", rod([x, drumY - 0.16, 0.08], [x * 0.3, H + sheave + 0.1, 0.03], 0.02));
  rig.add("iron", Manifold.cylinder(0.04, 0.09, 0.09, 16, true).subtract(Manifold.cylinder(0.1, 0.06, 0.06, 16, true)).translate(0, spreaderY + 0.09, 0.03));
  rig.add("graphite", block([-0.6, spreaderY - 0.14, -0.09], [0.6, spreaderY, 0.09], 0.02));
  for (const sx of [-1, 1]) hazard(rig, [sx > 0 ? 0.6 : -0.76, spreaderY - 0.14, -0.09], [sx > 0 ? 0.76 : -0.6, spreaderY, 0.09], 2, 0.06);
  const { bottom, top: loadTop } = LOAD, w = 1.3, d = 0.65;
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    rig.add("rods", rod([sx * 0.6, spreaderY - 0.1, 0.06 * sz], [sx * (w - 0.1), loadTop - 0.02, sz * (d - 0.1)], 0.03, 6));
  // The module: chalk panels in a graphite frame, ochre bands round it.
  rig.add("shell", block([-w + 0.02, bottom + 0.06, -d + 0.02], [w - 0.02, loadTop - 0.06, d - 0.02], 0.05));
  rig.add("graphite", ...[-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * w - (sx > 0 ? 0.12 : 0), bottom, sz * d - (sz > 0 ? 0.12 : 0)], [sx * w + (sx < 0 ? 0.12 : 0), loadTop, sz * d + (sz < 0 ? 0.12 : 0)], 0.02))),
    block([-w, bottom, -d], [w, bottom + 0.06, d], 0.02), block([-w, loadTop - 0.06, -d], [w, loadTop, d], 0.02));
  rig.add("ochre", ...[-0.55, 0.55].map(x => block([x - 0.1, bottom + 0.1, -d - 0.012], [x + 0.1, loadTop - 0.1, d + 0.012], 0.01)));
  return rig.placed(compose(slot.at, yawQuat(slot.yaw)), new Rig()).parts(slot.id);
};
