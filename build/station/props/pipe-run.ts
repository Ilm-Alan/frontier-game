// A pipe run.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat } from "../../core/mesh";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";

/**
 * Pipes along the footprint's long axis: a larger feed and a smaller return, `footprint[1]` apart, centred on the
 * slot's height, with a graphite clamp every 3 m and a brass union flange midway between each two.
 */
export const pipeRun: PropBuilder = slot => {
  const [w, h, d] = slot.footprint;
  const along = w >= d, length = Math.max(w, d);
  const { Manifold } = manifold();
  const axial = (shaft: Manifold, y: number, s = 0) => along ? shaft.rotate(0, 90, 0).translate(s, y, 0) : shaft.translate(0, y, s);
  const pipes = [[h / 2, 0.075], [-h / 2, 0.05]] as const;
  const clamps: Manifold[] = [], flanges: Manifold[] = [];
  for (let s = -length / 2 + 1.5; s < length / 2; s += 3) {
    const [x, z] = along ? [s, 0] : [0, s];
    clamps.push(block([x - (along ? 0.06 : 0.12), -h / 2 - 0.1, z - (along ? 0.12 : 0.06)], [x + (along ? 0.06 : 0.12), h / 2 + 0.1, z + (along ? 0.12 : 0.06)], 0.02));
  }
  for (let s = -length / 2 + 3; s < length / 2 - 0.3; s += 3)
    for (const [y, r] of pipes) flanges.push(axial(manifold().Manifold.cylinder(0.06, r + 0.025, r + 0.025, 10, true), y, s));
  return [
    meshPart(`${slot.id}-pipes`, place(slot, concat(pipes.map(([y, r]) => toMesh(axial(manifold().Manifold.cylinder(length, r, r, 10, true), y))), slot.id)), PAINTS.terracotta),
    meshPart(`${slot.id}-clamps`, place(slot, toMesh(Manifold.union(clamps))), PAINTS.graphite),
    ...flanges.length ? [meshPart(`${slot.id}-flanges`, place(slot, toMesh(Manifold.union(flanges))), PAINTS.brass)] : [],
  ];
};
