// A planted bed.
import { compose, concat, transform, type MeshData } from "../../core/mesh";
import type { Manifold as Solid } from "manifold-3d";
import type { Vec2 } from "../../core/types";
import { manifold, toMesh } from "../../core/manifold";
import { meshPart, PAINTS, tone } from "../../core/paint";
import { rectRing, slab } from "../../core/primitives";
import { FOLIAGE, paintedFoliage } from "../foliage";
import { place, type PropBuilder } from "./kit";
import { SOIL, shrub, shrubs } from "./plants";

/**
 * A tree pit whose id ends `-dug` (Juno's, beside her bench) has lost the seedlings on its door side to Number Nine,
 * who digs them out roots and all (the NIGHT_GARDENER adventure): where each grew, a dark hole and the loose soil
 * thrown up on its outer side. The pit's other seedlings keep the places an undug pit gives them.
 */
const DUG = { gone: [3, 4, 5], hole: 0.13, sink: 0.012, spoil: [0.17, 0.07, 0.11], out: 0.12 } as const;
const HOLE = { family: "trim", recipe: "matte", tint: "colour", color: tone("soil", 0.04) } as const;
const SPOIL = { family: "trim", recipe: "rough", tint: "colour", color: tone("soil", 0.3) } as const;

/** A low chalk curb round a soil bed, planted with small shrubs. */
export const bed: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const curb = 0.22, c = 0.05;
  const ring = rectRing(w, d, [[0, 0], [0, h - c], [c, h], [curb - c, h], [curb, h - c], [curb, h - 0.06]],
    [[0, 0], [0, h - c], [c, h], [curb - c, h], [curb, h - c], [curb, 0]]);
  const inner: Vec2 = [w - curb * 2, d - curb * 2];
  const leaves: MeshData[] = [], stems: MeshData[] = [];
  const { Manifold } = manifold(), holes: Solid[] = [], spoil: Solid[] = [];
  if (Math.abs(inner[0] - inner[1]) < 0.3) {
    // A square bed is a tree pit: a ring of shrubs round the open centre where the trunk stands.
    const count = 6, ring = Math.min(...inner) / 2 - 0.3, dug = slot.id.endsWith("-dug");
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + random() * 0.4, r = 0.3 + random() * 0.12;
      const [x, z] = [Math.cos(a) * ring, Math.sin(a) * ring];
      if (dug && (DUG.gone as readonly number[]).includes(k)) {
        const soil = h - 0.06;
        holes.push(Manifold.cylinder(DUG.sink * 2, DUG.hole, DUG.hole * 0.8, 14, true).translate([x, soil + DUG.sink * 0.5, z]));
        // The spoil heaped just outside the hole, away from the trunk, low and lumpy.
        const [ox, oz] = [Math.cos(a) * (ring + DUG.out), Math.sin(a) * (ring + DUG.out)];
        spoil.push(Manifold.sphere(1, 12).scale([DUG.spoil[0], DUG.spoil[1], DUG.spoil[2]]).rotate([0, (-a * 180) / Math.PI, 0])
          .translate([ox, soil, oz]).trimByPlane([0, 1, 0], soil - 0.01));
        continue;
      }
      const plant = shrub([x, h - 0.06, z], r, 0.8, `${slot.id}:${k}`, random);
      leaves.push(plant.leaves), stems.push(...plant.stems);
    }
  } else {
    const rows = Math.max(1, Math.round(Math.min(...inner) / 1.1)), count = Math.max(2, Math.round(Math.max(...inner) / 0.9));
    const size = Math.min(0.42, Math.min(...inner) / (rows * 2.3));
    const along = inner[0] >= inner[1];
    for (let r = 0; r < rows; r++) {
      const offset = rows === 1 ? 0 : (r / (rows - 1) - 0.5) * (Math.min(...inner) - size * 2.4);
      const row = shrubs(`${slot.id}:${r}`, random, count, along ? inner[0] : size * 2.2, along ? size * 2.2 : inner[1], h - 0.06, size);
      const shift = compose(along ? [0, 0, offset] : [offset, 0, 0]);
      leaves.push(transform(row.leaves, shift)), stems.push(transform(row.stems, shift));
    }
  }
  return [
    // Tree pits take the terracotta accent; long beds stay chalk.
    meshPart(`${slot.id}-curb`, place(slot, ring), Math.abs(inner[0] - inner[1]) < 0.3 ? PAINTS.terracotta : PAINTS.chalk),
    meshPart(`${slot.id}-soil`, place(slot, slab(-w / 2 + curb, -d / 2 + curb, w / 2 - curb, d / 2 - curb, h - 0.06)), SOIL),
    meshPart(`${slot.id}-stems`, place(slot, concat(stems, `${slot.id} stems`)), FOLIAGE, false),
    meshPart(`${slot.id}-shrubs`, place(slot, paintedFoliage(concat(leaves, slot.id))), FOLIAGE),
    ...holes.length ? [
      meshPart(`${slot.id}-holes`, place(slot, toMesh(Manifold.union(holes))), HOLE, false),
      meshPart(`${slot.id}-spoil`, place(slot, toMesh(Manifold.union(spoil))), SPOIL),
    ] : [],
  ];
};
