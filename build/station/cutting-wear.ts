// What the cutters' work leaves on the deck round their stations: scorch where the blades run hot (a heat wear mark the
// floor and the metal both take) and swarf, the chips and slivers that fly from the cut, lying flat.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Part } from "../core/mesh";
import { DECAL_ONTO, type PackDecal } from "../../src/engine/pack-format";
import { made, meshPart, PAINTS } from "../core/paint";
import { floorDecal, rounded } from "./decals";
import type { FloorRect } from "./industry";
import { sheet } from "./sheet";

/** A scatter: `count` chips within `radius` of (x, z). */
export interface Scatter { at: readonly [number, number]; radius: number; count: number }

/** Chips lying on the floor at height `y`, a centimetre thick: bright steel mostly, some dark plate and a few brass curls. */
export function swarf(name: string, spots: readonly Scatter[], random: () => number, y: number): Part[] {
  const { Manifold } = manifold();
  const bright: Manifold[] = [], dark: Manifold[] = [], brass: Manifold[] = [];
  for (const { at: [x, z], radius, count } of spots)
    for (let k = 0; k < count; k++) {
      const a = random() * Math.PI * 2, r = radius * Math.sqrt(random()), length = 0.04 + random() * 0.1, width = 0.012 + random() * 0.025;
      const chip = sheet([-length / 2, 0, -width / 2], [length / 2, 0.008 + random() * 0.004, width / 2]).rotate([0, random() * 180, 0]).translate(x + Math.cos(a) * r, y + 0.001, z + Math.sin(a) * r);
      (random() < 0.7 ? bright : random() < 0.6 ? dark : brass).push(chip);
    }
  return [
    ...(bright.length ? [meshPart(`${name}-bright`, toMesh(Manifold.union(bright)), PAINTS.steel, false)] : []),
    ...(dark.length ? [meshPart(`${name}-dark`, toMesh(Manifold.union(dark)), made("metal", "graphite", 0.5), false)] : []),
    ...(brass.length ? [meshPart(`${name}-brass`, toMesh(Manifold.union(brass)), PAINTS.brass, false)] : []),
  ];
}

/** Heat wear over each floor rectangle (soot on the deck, temper colours on the bare metal it reaches), soft at its edge. */
export function scorch(rects: readonly FloorRect[], y: number, amount = 0.6): PackDecal[] {
  return rects.map(([x0, z0, x1, z1]) => floorDecal([x0, z0, x1, z1], y + 0.1, 0.15, DECAL_ONTO.floor | DECAL_ONTO.object, 0.35,
    { kind: "wear", cause: "heat", shape: rounded(Math.max(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0) / 2), amount }));
}
