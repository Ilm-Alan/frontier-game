// A planted tree.
import { concat, type MeshData } from "../../core/mesh";
import { leafMass } from "../../core/shapes";
import type { Vec2, Vec3 } from "../../core/types";
import { meshPart, PAINTS } from "../../core/paint";
import { FOLIAGE, paintedFoliage } from "../foliage";
import { place, type PropBuilder } from "./kit";
import { limb } from "./plants";

/**
 * A planted tree: a flared trunk forking into three or four limbs, each limb forking again, with a flattened leaf mass
 * on every tip and one crowning the fork, so the canopy reads as a layered umbrella of clustered leaves over its limbs
 * rather than one ball; the sun key and the foliage ramp carry the light.
 *
 * The footprint is the trunk (its width sets the trunk's girth), not the canopy. Place a tree in soil: a bed or planter
 * at the same spot, or ground the room draws. Nothing here draws soil, so a tree set on its own grows out of the floor.
 */
export const tree: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [width, height] = slot.footprint;
  const root = width * 0.4, fork = height * 0.36, scale = height / 6.5;
  const lean: Vec2 = [(random() - 0.5) * 0.3, (random() - 0.5) * 0.3];
  const at = (y: number): Vec3 => [lean[0] * (y / fork), y, lean[1] * (y / fork)];
  const wood: MeshData[] = [
    limb(at(0), at(0.32), root * 1.22, root, 6),
    limb(at(0.32), at(fork), root, root * 0.7, 6, 0.3),
  ];
  const clumps: [Vec3, number][] = [];
  const limbs = 3 + Math.floor(random() * 2), turn = random() * Math.PI * 2;
  for (let k = 0; k < limbs; k++) {
    const a = turn + (k * 2 * Math.PI) / limbs + (random() - 0.5) * 0.5;
    const out = height * (0.2 + random() * 0.06), rise = height * (0.17 + random() * 0.07);
    const base = at(fork - 0.2);
    const tip: Vec3 = [base[0] + Math.cos(a) * out, fork + rise, base[2] + Math.sin(a) * out];
    wood.push(limb(base, tip, root * 0.58, root * 0.34, 6, a));
    clumps.push([tip, (0.95 + random() * 0.3) * scale]);
    for (const side of [-1, 1]) {
      const b = a + side * (0.5 + random() * 0.3);
      const twig: Vec3 = [tip[0] + Math.cos(b) * 0.75 * scale, tip[1] + (0.35 + random() * 0.3) * scale, tip[2] + Math.sin(b) * 0.75 * scale];
      wood.push(limb(tip, twig, root * 0.3, root * 0.16, 5, b));
      clumps.push([twig, (0.72 + random() * 0.28) * scale]);
    }
  }
  clumps.push([[at(fork)[0], fork + height * 0.36, at(fork)[2]], 1.15 * scale]);
  const canopy = clumps.map(([centre, r], k) => leafMass([centre[0], centre[1] + r * 0.2, centre[2]], [r, r * 0.64, r], `${slot.id}:clump:${k}`));
  return [
    meshPart(`${slot.id}-wood`, place(slot, concat(wood, slot.id)), PAINTS.bark),
    meshPart(`${slot.id}-canopy`, place(slot, paintedFoliage(concat(canopy, slot.id))), FOLIAGE),
  ];
};
