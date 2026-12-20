// Tycho's beam point (src/shared/depot-shape.ts `beam`), the co-op's transporter relay over the crater: a cream drum
// banded in the co-op's terracotta with a ring of warm windows where its two keepers live, a solar wing either side on
// its boom, a mast with a red beacon on top and amber running lamps at every tip, one berth out on its arm with a
// brass collar, and under it all, toward the Moon, the spine down to the emitter: a ribbed housing round a cool lens
// that glows where it beams captains down.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Vec3 } from "../core/types";
import type { DepotShape } from "../../src/shared/depot-shape";
import { type Assembly, block } from "./faraday-kit";
import { boxMap } from "./plating";
import { collarLip, DEG, DEPOT_PAINT, ellipsoidBand, ellipsoidLocal, inFrame, Kit, lampAt, lathed, hoop, plainBox, skinPlate } from "./depot-kit";

/** How many windows ring the drum, and which of them are lit. */
const WINDOWS = 12;
const LIT = new Set([0, 1, 3, 4, 7, 8, 10]);

export function buildBeam(assembly: Assembly, shape: DepotShape): void {
  const { Manifold } = manifold(), kit = new Kit(), one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const drum = shape.ellipsoids.find(e => e.name === "drum")!, frame = { center: drum.center, yaw: 0, tilt: 0 };

  // The drum: its windows cut through the skin round its waist, glass set in, a terracotta band above and below them.
  const ports: Manifold[] = [];
  for (let k = 0; k < WINDOWS; k++) {
    const a = k * 2 * Math.PI / WINDOWS, d: Vec3 = [Math.cos(a), 0.05, Math.sin(a)];
    ports.push(skinPlate(drum, d, 1.4, 1.1, 0.6, 1));
    kit.put(LIT.has(k) ? "window" : "windowDim", skinPlate(drum, d, 1.4, 1.1, 0.6, -0.2));
  }
  assembly.add(drum.name, inFrame(frame, ellipsoidLocal(drum, 0, 48).subtract(Manifold.union(ports))), DEPOT_PAINT.hullLight, boxMap(drum.center));
  for (const y of [-1.6, 1.8]) kit.put("band", ellipsoidBand(drum, 1, y, 0.7, 0.12, 48));
  kit.put("weld", ellipsoidBand(drum, 1, 3.6, 0.3, 0.1, 48), ellipsoidBand(drum, 1, -3.4, 0.3, 0.1, 48));
  // A service hatch over the berth arm's root, where the keepers come and go.
  kit.put("structure", skinPlate(drum, [0, -0.15, 1], 2, 2.4, 0.3, 0.15));
  kit.put("brass", skinPlate(drum, [0.2, -0.15, 1], 0.25, 0.25, 0.3, 0.3));

  // The spine and the emitter: a ribbed housing round a cool lens facing the Moon, and a ring of amber lamps round it.
  const spine = one("spine"), emitter = one("emitter"), [ex, ey, ez] = emitter.center, bottom = ey - emitter.half[1];
  plainBox(assembly, spine, "structure");
  for (let y = -15; y <= -7; y += 2) kit.put("iron", hoop(1.3, 1.75, y - 0.15, y + 0.15, 16));
  assembly.add(emitter.name, lathed([[0, ey + 1.5], [3.4, ey + 1.5], [4.6, ey + 0.4], [4.6, bottom + 0.6], [4, bottom], [0, bottom]], 32).translate([ex, 0, ez]),
    DEPOT_PAINT.structure, boxMap(emitter.center));
  for (let k = 0; k < 16; k++) kit.put("iron", block([4.4, bottom + 0.6, -0.12], [4.85, ey + 0.3, 0.12], 0.03).rotate([0, k * 22.5, 0]).translate([ex, 0, ez]));
  kit.put("windowCool", lathed([[0, bottom - 0.35], [2.8, bottom - 0.12], [2.8, bottom + 0.1], [0, bottom + 0.1]], 32).translate([ex, 0, ez]));
  kit.put("brass", hoop(2.8, 3.3, bottom - 0.2, bottom + 0.15, 32).translate([ex, 0, ez]));
  for (let k = 0; k < 8; k++) {
    const a = (k + 0.5) * 45 * DEG;
    kit.put("amber", lampAt(frame, [ex + Math.cos(a) * 3.9, bottom - 0.05, ez + Math.sin(a) * 3.9], [0.35, 0.18, 0.35]));
  }

  // The booms and the solar wings: dark cells in a pale frame, its cell lines across them, a running lamp at each tip.
  for (const s of [-1, 1]) {
    plainBox(assembly, one(`boom-${s}`), "structure");
    const wing = one(`wing-${s}`), [wx, wy, wz] = wing.center, [hx, hy, hz] = wing.half;
    kit.put("radiator", block([wx - hx, wy - hy, wz - hz], [wx + hx, wy + hy, wz + hz], 0.05)
      .subtract(block([wx - hx + 0.45, wy - 1, wz - hz + 0.45], [wx + hx - 0.45, wy + 1, wz + hz - 0.45], 0)));
    kit.put("solar", block([wx - hx + 0.45, wy - hy * 0.6, wz - hz + 0.45], [wx + hx - 0.45, wy + hy * 0.6, wz + hz - 0.45], 0));
    for (let u = -hx + 2; u < hx - 1; u += 2) kit.put("cellLine", block([wx + u - 0.04, wy - hy * 0.7, wz - hz + 0.5], [wx + u + 0.04, wy + hy * 0.7, wz + hz - 0.5], 0));
    kit.put(s < 0 ? "red" : "amber", lampAt(frame, [wx + s * (hx + 0.2), wy, wz], [0.4, 0.4, 0.4]));
  }

  // The mast: a red beacon on its top, a small dish half-way up looking down at the crater.
  const mast = one("mast"), top = mast.center[1] + mast.half[1];
  plainBox(assembly, mast, "structure");
  kit.put("red", Manifold.sphere(0.6, 16).translate([0, top + 0.4, 0]));
  kit.put("hullLight", lathed([[0, 0], [1.6, 0.5], [1.65, 0.62], [0, 0.18]], 24).rotate([0, 0, 150]).translate([1.2, mast.center[1], 0]));
  kit.put("structure", block([0.3, mast.center[1] - 0.12, -0.12], [1.2, mast.center[1] + 0.12, 0.12], 0.03));

  // The berth: its arm and pad, the collar's brass lip, lamps at the pad's corners.
  const arm = one("berth-arm"), pad = one("berth-pad");
  plainBox(assembly, arm, "hull");
  plainBox(assembly, pad, "band");
  for (const ring of shape.collars) collarLip(assembly, ring);
  for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const)
    kit.put("amber", lampAt(pad, [a * (pad.half[0] - 0.4), pad.half[1] + 0.1, b * (pad.half[2] - 0.4)], [0.35, 0.2, 0.35]));
  for (let z = arm.center[2] - arm.half[2] + 1.5; z < arm.center[2] + arm.half[2]; z += 3) kit.put("weld", block([-1.5, arm.center[1] - 1.5, z - 0.12], [1.5, arm.center[1] + 1.5, z + 0.12], 0.05));
  kit.flush(assembly, "beam");
}
