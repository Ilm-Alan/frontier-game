import type { Manifold } from "manifold-3d";
import { CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import type { Vec3 } from "../core/types";
import type { MachinePart } from "./kit/geometry";
import { BURST, BURST_WIND } from "./magpie";
import { DRONE_CONTACTS, DRONE_REST, droneClips, HEAD_ANCHOR } from "./maintenance-drone";
import type { GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { BARREL, HEAD, strayParts } from "./stray-scrapper";

const RIG = "CART";

/** A hand wheel: its rim, four spokes and a hub `hub` thick, in the plane across `axis` at `at`. */
function handWheel({ band, cylinder, manifold, rod }: GeometryKit, at: Vec3, radius: number, axis: "x" | "y" | "z", hub: number): Manifold {
  const spoke = (k: number): Vec3 => {
    const a = k * Math.PI / 2 + 0.4, c = Math.cos(a) * radius, s = Math.sin(a) * radius;
    return axis === "y" ? [at[0] + c, at[1], at[2] + s] : axis === "z" ? [at[0] + c, at[1] + s, at[2]] : [at[0], at[1] + c, at[2] + s];
  };
  return manifold().Manifold.union([band(radius, radius * 0.13, at, axis, 16), cylinder(radius * 0.24, hub, hub / 5, at, axis, 8), ...[0, 1, 2, 3].map(k => rod(at, spoke(k), radius * 0.09, 6))]);
}

function parts(kit: GeometryKit): MachinePart[] {
  const { cylinder, lathe, rod, rounded, sphere, subtract } = kit;
  // What the ringleader does without: the barrel's bands (its can has hoops), the hatch they would cross, the scope its crown replaces.
  const GONE: Readonly<Record<string, true>> = { "band-low": true, "band-high": true, hatch: true, "hatch-pull": true, "scope-post": true, scope: true, "scope-hood": true };
  const dent: Vec3 = [Math.sin(0.6) * (BARREL.radius + 0.115), 0.81, BARREL.z + Math.cos(0.6) * (BARREL.radius + 0.115)];
  const out: MachinePart[] = strayParts(kit, "ringleader").filter(part => !GONE[part.name]).map(part => part.name !== "torso" ? part : {
    ...part, paint: "ochre",
    // The drum: chamfered rims as the barrel's were, two rolling hoops, and the dent high on its right front.
    solid: subtract(lathe([[0, 0], [0.17, 0], [0.235, 0.03], [0.262, 0.08], [0.262, 0.115], [0.278, 0.13], [0.262, 0.145], [0.262, 0.255], [0.278, 0.27], [0.262, 0.285],
      [0.262, 0.32], [0.235, 0.37], [0.17, 0.4], [0, 0.4]], [0, BARREL.y - 0.2, BARREL.z], "y", 16), sphere(0.155, dent, 12)),
  });
  const add = (part: MachinePart) => out.push(part);

  // The crown: a hand wheel on the cap, and the named machines' chrome crest through it, front to back.
  add({ name: "crown", bone: "BotHead", paint: "crimson", on: "cap", solid: handWheel(kit, [0, HEAD.top + 0.075, 0], 0.16, "y", 0.1) });
  add({
    name: "crest", bone: "BotHead", paint: "chrome", on: "cap",
    solid: rounded([[0, HEAD.top + 0.03, -0.14], [0, HEAD.top + 0.2, -0.03], [0, HEAD.top + 0.18, 0.07], [0, HEAD.top + 0.03, 0.14]], 0.026, 12),
  });

  // Its trophies: three hand wheels hung flat in a row on a rod across its back.
  add({ name: "trophy-rod", bone: "BotTorso", paint: "iron", on: "cell-cradle", solid: rod([-0.23, 0.86, -0.322], [0.23, 0.86, -0.322], 0.013, 8) });
  for (const [k, [x, radius]] of ([[-0.155, 0.066], [0, 0.056], [0.155, 0.066]] as const).entries())
    add({ name: `trophy-${k}`, bone: "BotTorso", paint: "crimson", on: "trophy-rod", solid: handWheel(kit, [x, 0.86 - radius, -0.326], radius, "z", 0.03) });

  const held: Vec3 = [-CLAMP_MOUTH[0], 0.6, 0.44];
  add({ name: "loot-valve", bone: "ToolFore.L", paint: "brass", on: "finger-a.L", solid: cylinder(0.04, 0.09, 0.012, held, "x", 10) });
  add({ name: "loot-wheel", bone: "ToolFore.L", paint: "crimson", on: "loot-valve", solid: handWheel(kit, [held[0] - 0.04, held[1], held[2]], 0.05, "x", 0.02) });
  return out;
}

export const rig = RIG;
export const scale = 1.4;
export const contacts = DRONE_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
export const clips: MachineClipsOf = kit => {
  const { release, windup } = kit, drone = droneClips(kit);
  return {
    ...drone,
    windups: { ...drone.windups, BURST: windup("rattlecan/burst", RIG, DRONE_REST, BURST_WIND, BURST) },
    releases: { ...drone.releases, BURST: release("rattlecan/burst-release", RIG, DRONE_REST, BURST) },
  };
};
