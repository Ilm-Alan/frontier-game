// Planted troughs on the sills of blind arches (the Garden Terrace's, and the station corridors' after it): a chalk box
// under a terracotta cap rail, round mounds of greenery rising out of it and trailing strands hanging over its front.
// Built in wall-local space (wall-plan.ts: u along, v up from the floor, w into the wall from the room face).
import { concat, transform, type MeshData, type Part } from "../core/mesh";
import { meshPart, PAINTS } from "../core/paint";
import { profileRun, ruled } from "../core/primitives";
import { leafLobes, leafMass, type Lobe } from "../core/shapes";
import type { Vec2 } from "../core/types";
import { HEIGHT } from "../../src/shared/ground";
import { FOLIAGE, paintedFoliage } from "./foliage";
import { SOIL } from "./props/plants";
import type { Arch, WallPlan } from "./wall-plan";

/**
 * The box: its front `front` into the recess, the rail's `cap` height and its `overhang` of the front, its top running
 * `rail` back from the front before the lip drops to the soil; `least` its shortest height on the sill.
 */
const BOX = { front: 0.04, cap: 0.08, overhang: 0.04, chamfer: 0.025, rail: 0.05, lip: 0.04, least: 0.45 } as const;
/**
 * Nothing drawn below a player's height reaches more than `reach` out of the wall's face, inside the player's body as
 * a 1 m cell's centre beside the wall measures it (agreement.ts `worldAgreement`); above it, greenery may lean out
 * `lean` metres more for each metre higher.
 */
const CLEAR = { reach: 0.12, lean: 3 } as const;
/**
 * A trailing strand's leaf radii at its root and at its tip and their depth off the box, and how far below the last
 * each leaf hangs for its radius (under one: they overlap into one vine).
 */
const STRAND = { root: 0.085, tip: 0.045, depth: 0.045, step: 0.95 } as const;

/**
 * One room's planting: its mounds' radius (`clump` least and spread) and spacing, its strands' scale (`trail`) and
 * spacing, and the lobe radius under which its greenery takes the coarser sphere (the bake's charts, near one per
 * leaf triangle, are counted per room).
 */
export interface Planting { clump: readonly [number, number]; spacing: number; trail: number; strands: number; fine: number }

/** A room's troughs, wall-local meshes already turned into the room: their boxes, rails, soil and greenery. */
export interface Troughs { boxes: MeshData[]; rails: MeshData[]; soil: MeshData[]; leaves: MeshData[] }
export const troughMeshes = (): Troughs => ({ boxes: [], rails: [], soil: [], leaves: [] });

/**
 * Greenery pulled back toward the wall where it would stand in a player's way (CLEAR): its forward reach eased
 * smoothly under the height's limit, so a mound's foot tucks behind the rail and a strand hugs the box's front.
 */
export function keepClear(mesh: MeshData): MeshData {
  const positions = new Float32Array(mesh.positions);
  for (let i = 0; i < positions.length; i += 3) {
    const v = positions[i + 1]!, out = -positions[i + 2]!;
    const limit = CLEAR.reach + Math.max(0, v - HEIGHT - 0.02) * CLEAR.lean, ease = limit * 0.6;
    if (out > ease) positions[i + 2] = -(ease + (limit - ease) * Math.tanh((out - ease) / (limit - ease)));
  }
  return { ...mesh, positions };
}

/**
 * A strand trailing from the soil over the rail and down the front: overlapping leaves zigzagging down a hidden vine,
 * wider than tall, thinning to its tip, all in one key.
 */
function strand(u: number, top: number, length: number, scale: number, fine: number, key: string, random: () => number): MeshData {
  const { front, overhang } = BOX, depth = STRAND.depth * scale, hang = front - overhang - depth - 0.012;
  const sway = (random() - 0.5) * 0.25 * scale, lobes: Lobe[] = [];
  // Over the rail from the soil behind it, then down.
  lobes.push({ at: [u, top + 0.03, front + 0.03], r: [STRAND.root * scale, STRAND.root * scale * 0.8, STRAND.root * scale] });
  for (let drop = 0; drop < length;) {
    const t = drop / length, r = (STRAND.root + (STRAND.tip - STRAND.root) * t) * scale;
    const side = (lobes.length % 2 ? 1 : -1) * r * 0.5;
    lobes.push({ at: [u + sway * t * t + side, top - drop, hang], r: [r * 1.15, r * 0.75, Math.min(depth, r)] });
    drop += r * STRAND.step;
  }
  const mesh = leafLobes(lobes, [u, top - length / 2, hang], [0.15 * scale, length / 2 + 0.1, depth], key, 0.3, fine);
  // One plant, one key: the teal side of the foliage's keys, darker than the mounds behind it.
  const uvs = new Float32Array(mesh.uvs!), shade = 0.68 + random() * 0.14;
  for (let v = 0; v < uvs.length; v += 2) uvs[v] = shade;
  return { ...mesh, uvs };
}

/**
 * A planted trough on the sill of `arch`, inside the recess, into `out`: its top at least a player's height up, so the
 * mounds lean out over heads; mounds round in depth, their backs buried in the wall; strands trailing down the front.
 * Returns the trough's top (wall-local v).
 */
export function trough(out: Troughs, plan: WallPlan, arch: Arch, recess: number, planting: Planting, key: string, random: () => number): number {
  const { front, cap, overhang, chamfer: c, rail, lip } = BOX;
  const [u0, u1, v0] = [arch.from + 0.12, arch.to - 0.12, arch.sill], v1 = Math.max(v0 + BOX.least, HEIGHT);
  const back = recess - 0.02, inner = front + rail, m = plan.frame.matrix;
  const body: Vec2[] = [[front, v0], [front, v1 - cap]];
  out.boxes.push(transform(profileRun(body, u0, u1, { outline: [...body, [back, v1 - cap], [back, v0]], ends: [true, true] }), m));
  const edge: Vec2[] = [[front, v1 - cap], [front - overhang, v1 - cap], [front - overhang, v1 - c], [front - overhang + c, v1], [inner, v1], [inner, v1 - lip]];
  out.rails.push(transform(profileRun(edge, u0 - overhang, u1 + overhang, { outline: [...edge.slice(0, 5), [inner, v1 - cap]], ends: [true, true] }), m));
  out.soil.push(transform(ruled([[u0, v1 - lip, inner], [u1, v1 - lip, inner]], [[u0, v1 - lip, back], [u1, v1 - lip, back]], () => [0, 1, 0]), m));
  const [least, spread] = planting.clump, count = Math.max(1, Math.round((u1 - u0) / planting.spacing));
  const sink = recess * 0.4 - 0.06;
  for (let k = 0; k < count; k++) {
    const u = u0 + ((k + 0.5) / count) * (u1 - u0) + (random() - 0.5) * 0.15, r = least + random() * spread, ry = r * (0.8 + random() * 0.35);
    out.leaves.push(transform(keepClear(leafMass([u, v1 + ry * 0.5, sink], [r, ry, r * 0.65], `${key}:${k}`, planting.fine)), m));
  }
  // Strands in the gaps and under the mounds, uneven in length, none at the very ends.
  const strands = Math.max(1, Math.round((u1 - u0) / planting.strands));
  for (let k = 0; k < strands; k++) {
    const u = u0 + 0.15 + ((k + 0.5) / strands) * (u1 - u0 - 0.3) + (random() - 0.5) * 0.2;
    const length = (0.25 + random() * 0.5) * planting.trail;
    out.leaves.push(transform(keepClear(strand(u, v1 - 0.02, length, planting.trail, planting.fine, `${key}:strand:${k}`, random)), m));
  }
  return v1;
}

/** `out` as parts named for `id`: chalk boxes, terracotta rails, soil and the painted greenery. */
export function troughParts(out: Troughs, id: string): Part[] {
  return [
    meshPart(id, concat(out.boxes, id), PAINTS.chalk),
    meshPart(`${id}-rails`, concat(out.rails, `${id} rails`), PAINTS.terracotta),
    meshPart(`${id}-soil`, concat(out.soil, `${id} soil`), SOIL),
    meshPart(`${id}-greenery`, paintedFoliage(concat(out.leaves, `${id} greenery`)), FOLIAGE),
  ];
}
