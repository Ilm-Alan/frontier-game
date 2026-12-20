// The Garden Terrace: a sunlit arcade on the station's sun side. A broad western tree dominates two smaller,
// separated companions beside a reflective water channel; Juno's potting bench stays visible just in from the door.
// Beds and planters line the edges, climbers frame the blind arches, and an ochre route leads to her worksite. The Yard
// Door between the west cypress beds opens on the Cutting Yard, the cutters' tap off the irrigation line climbing over it.
// Its light is the sun's: no general lamps hang here, so its shade is the sun's bounce and
// its lanterns' warm pools (the standing ones along the eastern walks, and HANGING over the door and the western
// walks, low enough to pool), and the sun lies bright on the paving.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat, transform, type MeshData, type Part } from "../../core/mesh";
import { leafMass, revolve } from "../../core/shapes";
import type { AssetDocument } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { meshPart, PAINTS } from "../../core/paint";
import { bar, block, slab } from "../../core/primitives";
import { channelDamp, waterChannel } from "../landmarks";
import { FOLIAGE, paintedFoliage } from "../foliage";
import { SOIL, spindle } from "../props/plants";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { soilTrail } from "../soil-trail";
import { DIVERTED_LINE, doorSurrounds, SURROUND } from "./common";
import { trough, troughMeshes, troughParts, type Planting } from "../troughs";
import { workLamps } from "../industry";
import { pipeLine, Rig, rod } from "../rigging";

const CHANNEL = { x: 0, from: 25, to: 41.1, width: 1.35, rim: 0.2 };
/**
 * The hanging lanterns (catalogue LANTERN, on a pendant's rod): where each hangs (x, z), clear of the trees' crowns and
 * the sprayers' rows, and how high its foot hangs: over a head and the camera behind it, low enough that its light is
 * a pool.
 */
const HANGING = { at: [[-1.5, 20.5], [-10.5, 20.5], [-8.5, 23.5], [-10, 34.5]], bottom: 4.6 } as const;
/**
 * The Garden's planting: big mounds, wide apart, long strands, sparser; coarse lobes, high on the walls of a room full
 * of leaves (its bake's charts run near their limit).
 */
const PLANTING: Planting = { clump: [0.6, 0.22], spacing: 1.2, trail: 1.3, strands: 1.6, fine: Infinity };
/** A trained climber's clump radii, from the trough up. */
const CLIMBER: readonly number[] = [0.85, 0.72, 0.58];
/** A cypress's [height above the bed, radius] rings: full low, tapering to a point near the arch spring. */
const CYPRESS: readonly [number, number][] = [[0.1, 0.32], [0.7, 0.62], [1.7, 0.7], [2.9, 0.62], [4, 0.46], [4.9, 0.26]];
/** A door planter's cypress: narrow enough to stay inside the planter below head height. */
const DOOR_CYPRESS: readonly [number, number][] = [[0.05, 0.22], [0.5, 0.38], [1.3, 0.4], [2.2, 0.36], [3, 0.24], [3.5, 0.12]];

/**
 * Every blind arch holds a planted trough on its sill (troughs.ts) with a climber trained up one side of the recess;
 * the cypresses stand in the west beds in front of their arches.
 */
function greenery(ctx: RoomContext): Part[] {
  const { recess } = GARDEN.arcade;
  const out = troughMeshes();
  for (const plan of ctx.plans)
    plan.bays.forEach(({ arch, window }, i) => {
      if (window) return;
      const key = `${plan.frame.side}-${i}`, random = ctx.rng(`trough-${key}`);
      const top = trough(out, plan, arch, recess, PLANTING, key, random);
      // The climber alternates sides by bay, thinning as it rises toward the spring; round like the mounds, its back in the wall.
      const side = i % 2 ? 1 : -1, edge = side > 0 ? arch.to - 0.75 : arch.from + 0.75;
      let v = top + 0.7;
      for (let k = 0; k < CLIMBER.length; k++) {
        const r = CLIMBER[k]! * (0.9 + random() * 0.2);
        const u = edge - side * (0.1 + (k % 2) * 0.45 + (random() - 0.5) * 0.2);
        out.leaves.push(transform(leafMass([u, v, recess * 0.4], [r * 1.1, r, r * 0.55], `${key}:climber:${k}`, PLANTING.fine), plan.frame.matrix));
        v += r * 1.2;
      }
    });
  // Cypresses in the west beds, slimmer ones in the planters flanking the door (inside their footprints below head
  // height): one part each, standing on its bed or planter.
  const cypresses = ctx.layout.props.filter(slot => slot.kind === "bed" && slot.id.startsWith("garden-bed-west") || slot.id.startsWith("garden-planter-door"))
    .map(slot => meshPart(`cypress-${slot.id}`, paintedFoliage(spindle([slot.at[0], slot.at[1] + slot.footprint[1] - 0.05, slot.at[2]],
      slot.kind === "bed" ? CYPRESS : DOOR_CYPRESS, 7, `cypress:${slot.id}`)), FOLIAGE));
  return [...troughParts(out, "troughs"), ...cypresses];
}

/**
 * Juno's worksite: on her potting bench, pots of seedlings, a seed tray and a watering can at the
 * front, and at the back a two-shelf rack of pots standing up behind her, so the bench reads as hers from the door.
 * Everything stays inside the bench's footprint.
 */
function worksite(ctx: RoomContext): Part[] {
  const benchSlot = ctx.layout.props.find(slot => slot.id === "garden-potting-bench");
  if (!benchSlot) throw new Error("Garden Terrace: Juno's potting bench is missing from the layout");
  const [bx, , bz] = benchSlot.at, [length, top, depth] = benchSlot.footprint;
  if (Math.abs(Math.abs(benchSlot.yaw) - Math.PI / 2) > 1e-6) throw new Error("Garden Terrace: the potting bench runs along z");
  const random = ctx.rng("worksite");
  const { Manifold } = manifold();
  const pot = revolve([[0, 0], [0.13, 0], [0.17, 0.2], [0.19, 0.2], [0.19, 0.25], [0, 0.25]], 8);
  const pots: Manifold[] = [], seedlings: MeshData[] = [];
  const potted = (at: Vec3, scale: number, key: string) => {
    pots.push(pot.scale(scale).translate(at));
    const r = 0.2 * scale * (0.9 + random() * 0.3);
    seedlings.push(leafMass([at[0], at[1] + 0.25 * scale + r * 0.7, at[2]], [r, r * 0.85, r], `worksite:${key}`));
  };
  // Front of the bench top (x below bx); the bench runs along z at yaw π/2.
  for (const [k, dz] of [-0.75, -0.3, 0.55].entries()) potted([bx - 0.18 + (random() - 0.5) * 0.08, top, bz + dz], 1, `front:${k}`);
  // The rack on the back edge: four posts, two shelves, pots on both.
  const back = bx + depth / 2, rack = 0.3, half = length / 2 - 0.05, shelves = [top + 0.5, top + 1.02];
  const frame: Manifold[] = [];
  for (const z of [bz - half, bz + half]) for (const x of [back - rack, back - 0.04])
    frame.push(block([x - 0.035, top, z - 0.035], [x + 0.035, shelves[1]! + 0.3, z + 0.035], 0.012));
  const boards = shelves.map(y => block([back - rack - 0.04, y - 0.05, bz - half - 0.02], [back, y, bz + half + 0.02], 0.015));
  shelves.forEach((y, row) => {
    for (let k = 0; k < 4; k++) potted([back - rack / 2 - 0.02, y, bz - half + 0.25 + (k * (2 * half - 0.5)) / 3], 0.78, `shelf:${row}:${k}`);
  });
  const tray = block([bx - 0.38, top, bz + 0.05], [bx + 0.02, top + 0.08, bz + 0.32], 0.02);
  const can = Manifold.union([
    block([bx - 0.3, top, bz - 1.02], [bx - 0.08, top + 0.26, bz - 0.87], 0.03),
    bar([0, 0], [0.3, 0.14], 0.045, 0.045, 0, 0.01).rotate(0, 90, 0).translate(bx - 0.19, top + 0.14, bz - 0.87),
  ]);
  return [
    meshPart("worksite-pots", toMesh(Manifold.union(pots)), PAINTS.terracotta),
    meshPart("worksite-rack", toMesh(Manifold.union([...frame])), PAINTS.terracotta),
    meshPart("worksite-wood", toMesh(Manifold.union([tray, ...boards])), PAINTS.wood),
    meshPart("worksite-tray-soil", slab(bx - 0.35, bz + 0.08, bx - 0.01, bz + 0.29, top + 0.081), SOIL),
    meshPart("worksite-can", toMesh(can), PAINTS.ochre),
    meshPart("worksite-seedlings", paintedFoliage(concat(seedlings, "seedlings")), FOLIAGE),
  ];
}

/**
 * The branch the cutters tapped off the irrigation line for their ship's coolant: out of the pier north of the Yard
 * Door under a brass saddle, up the pier's face clear of the door's surround, across over the door's head and into the
 * wall to the Yard (cutting-yard.ts carries it on). The line's own terracotta on graphite straps, so it reads as the
 * garden's water from either side of the wall.
 */
function diversion(ctx: RoomContext): Part[] {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "west")!, door = plan.doors[0];
  const line = ctx.layout.props.find(slot => slot.kind === "pipeRun");
  if (!door || !line) throw new Error("Garden Terrace: the diverted line needs the Yard Door and the irrigation line on the west wall");
  const { y, r, out } = DIVERTED_LINE, face = ctx.layout.floor.minX, x = face + out, tap = line.at[1];
  const riser = door.from - ctx.spec.bevel - SURROUND.width - 0.3, mid = (door.from + door.to) / 2;
  const rig = pipeLine(new Rig(), "terracotta", [[face - 0.05, tap, riser], [x, tap, riser], [x, y, riser], [x, y, mid], [face - 0.05, y, mid]], r);
  rig.add("brass", rod([face, tap, riser], [face + 0.05, tap, riser], r + 0.06, 20), rod([face, y, mid], [face + 0.04, y, mid], r + 0.04, 20));
  for (const v of [tap + (y - tap) / 3, tap + (2 * (y - tap)) / 3])
    rig.add("graphite", block([face, v - 0.03, riser - r - 0.03], [x + r + 0.02, v + 0.03, riser + r + 0.03], 0.01));
  rig.add("graphite", block([face, y - r - 0.03, (riser + mid) / 2 - 0.03], [x + r + 0.02, y + r + 0.03, (riser + mid) / 2 + 0.03], 0.01));
  return rig.parts("diversion");
}

const GARDEN: RoomRecipe = {
  layout: "GARDEN_TERRACE",
  wallField: "wall-field",
  floor: "floor-terrace",
  // Graphite kick, chalk wainscot, the sage accent band, a rivet line, and a graphite ring beam where the arcade meets
  // the roof: all nearly flush, so no band throws a lip of shadow.
  bands: [
    { strip: "graphite", from: 0, to: 0.5, proud: 0.05 },
    { strip: "wall.wainscot", from: 0.5, to: 1.5, proud: 0.02 },
    { strip: "wall.accent", from: 1.5, to: 1.75, proud: 0.03 },
    { strip: "wall.rivets", from: 1.75, to: 2, proud: 0.02 },
    { strip: "graphite", from: 10.6, to: 11.1, proud: 0.03 },
  ],
  structureTop: 10.6,
  pilasterEvery: 6,
  arcade: { pier: 1.4, spring: 8, base: 2.2, recess: 0.45, thickness: 0.7, bevel: 0.2 },
  landmark: ctx => {
    ctx.decals.push(...channelDamp(CHANNEL, ctx.layout.floor.y), ...soilTrail(ctx.layout.floor));
    return waterChannel("channel", CHANNEL, ctx.layout.floor.y);
  },
  dressing: ctx => [...greenery(ctx), ...worksite(ctx), ...doorSurrounds(ctx), ...diversion(ctx),
    ...workLamps("lanterns", HANGING.at, ctx.layout.floor.y, ctx.layout.ceiling, HANGING.bottom, "LANTERN")],
};

export function generateGardenTerrace(): AssetDocument {
  return buildRoom([GARDEN]);
}
