// A parts crate turned planter.
import { concat, transform, compose, type MeshData } from "../../core/mesh";
import { manifold, toMesh } from "../../core/manifold";
import { made, meshPart } from "../../core/paint";
import { block, slab } from "../../core/primitives";
import { FOLIAGE, paintedFoliage } from "../foliage";
import { place, workPart, type PropBuilder } from "./kit";
import { SOIL, shrubs } from "./plants";

/**
 * Number Nine's garden in the Recovery Deck's west charging bay (the NIGHT_GARDENER adventure): one of the deck's old
 * parts crates, its lid gone, filled to a hand below the rim with soil carried from the Garden Terrace and planted
 * with Juno's seedlings in rows, each smaller than the shrubs in her beds. Terracotta enamel chipped at the rim, the
 * graphite straps the station's crates wear; walls 3 cm thick, so the hollow reads at gameplay distance.
 */
const CRATE = { wall: 0.03, rim: 0.07, seedling: 0.15, spacing: 0.32 } as const;

export const seedlingCrate: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const { wall, rim } = CRATE;
  const shell = block([-w / 2, 0, -d / 2], [w / 2, h, d / 2], 0.03)
    .subtract(block([-w / 2 + wall, wall, -d / 2 + wall], [w / 2 - wall, h + 0.1, d / 2 - wall], 0.01));
  // The straps lie on the outside: cut back to just inside the walls' outer faces, so no face of theirs meets the box's.
  const straps = Manifold.union([-1, 1].map(s => block([s * w * 0.28 - 0.05, -0.001, -d / 2 - 0.012], [s * w * 0.28 + 0.05, h - 0.02, d / 2 + 0.012], 0.015)))
    .subtract(block([-w / 2 + 0.006, -0.1, -d / 2 + 0.006], [w / 2 - 0.006, h + 0.1, d / 2 - 0.006], 0.01));
  const soil = h - rim, inner = [w - wall * 2, d - wall * 2] as const;
  const rows = Math.max(1, Math.round(inner[1] / CRATE.spacing)), count = Math.max(2, Math.round(inner[0] / CRATE.spacing));
  const leaves: MeshData[] = [], stems: MeshData[] = [];
  for (let r = 0; r < rows; r++) {
    const z = rows === 1 ? 0 : (r / (rows - 1) - 0.5) * (inner[1] - CRATE.seedling * 2.2);
    const row = shrubs(`${slot.id}:${r}`, random, count, inner[0], CRATE.seedling * 2, soil, CRATE.seedling);
    leaves.push(transform(row.leaves, compose([0, 0, z]))), stems.push(transform(row.stems, compose([0, 0, z])));
  }
  // Looked over, the seedlings bow and come back up, as a hand parting their rows leaves them: the work part, its
  // frame on the soil.
  const lift = compose([0, -soil, 0]);
  workPart(slot, ctx, [0, soil, 0], { turn: [0.1, 0, 0] }, [
    meshPart(`${slot.id}-stems`, transform(concat(stems, `${slot.id} stems`), lift), FOLIAGE, false),
    meshPart(`${slot.id}-seedlings`, transform(paintedFoliage(concat(leaves, slot.id)), lift), FOLIAGE),
  ]);
  return [
    meshPart(`${slot.id}-box`, place(slot, toMesh(shell)), made("enamel", "terracotta", 0.5)),
    meshPart(`${slot.id}-straps`, place(slot, toMesh(straps)), made("metal", "graphite", 0.45)),
    meshPart(`${slot.id}-soil`, place(slot, slab(-inner[0] / 2, -inner[1] / 2, inner[0] / 2, inner[1] / 2, soil)), SOIL),
  ];
};
