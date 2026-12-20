// Planted greenery the station's props and rooms share: limbs and cypress masses, shrubs on soil.
import { concat, type MeshData, type Paint } from "../../core/mesh";
import { rng } from "../../core/random";
import { leafLobes, leafMass, loft, type Lobe } from "../../core/shapes";
import type { Mat4, Vec2, Vec3 } from "../../core/types";
import { STEP } from "../../core/primitives";

export const SOIL: Paint = { family: "tile", recipe: "garden-bed" };

/**
 * A tapered limb from `from` to `to`, `sides`-faceted: radius r0 at the root, r1 at the tip, with a section every
 * lattice step.
 */
export function limb(from: Vec3, to: Vec3, r0: number, r1: number, sides: number, twist = 0): MeshData {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(...d);
  const dir: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
  const ref: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const s: Vec3 = [ref[1] * dir[2] - ref[2] * dir[1], ref[2] * dir[0] - ref[0] * dir[2], ref[0] * dir[1] - ref[1] * dir[0]];
  const sl = Math.hypot(...s);
  const side: Vec3 = [s[0] / sl, s[1] / sl, s[2] / sl];
  const up: Vec3 = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]];
  const station = (p: Vec3): Mat4 => [...side, 0, ...up, 0, ...dir, 0, ...p, 1] as Mat4;
  const ring = (r: number): Vec2[] => Array.from({ length: sides }, (_, k) => {
    const a = twist + (2 * Math.PI * k) / sides;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const stations = Math.max(1, Math.ceil(length / STEP));
  const fractions = Array.from({ length: stations + 1 }, (_, k) => k / stations);
  return loft(fractions.map(f => ring(r0 + (r1 - r0) * f)), fractions.map(f => station([from[0] + d[0] * f, from[1] + d[1] * f, from[2] + d[2] * f])));
}

/**
 * A columnar leaf mass (a cypress) standing at `base`: [height, radius] rings, tapering to a tip over the last; lobes
 * every SPINDLE.step up the column, `sides` round a heart lobe climbing in a spiral (no tiers), none reaching past its
 * ring's radius, their light bent SPINDLE.blend toward the column's so it reads as one tall form.
 */
export function spindle(base: Vec3, rings: readonly [number, number][], sides: number, key: string): MeshData {
  const random = rng(key);
  const top = rings[rings.length - 1]![0] + rings[rings.length - 1]![1] * 1.4, height = top;
  const radiusAt = (y: number) => {
    for (let k = 0; k + 1 < rings.length; k++) {
      const [y0, r0] = rings[k]!, [y1, r1] = rings[k + 1]!;
      if (y <= y1) return r0 + (r1 - r0) * Math.max(0, (y - y0) / (y1 - y0));
    }
    const [y0, r0] = rings[rings.length - 1]!;
    return r0 * Math.max(0.2, 1 - (y - y0) / (top - y0));
  };
  const lobes: Lobe[] = [];
  const stations = Math.max(3, Math.round((top - rings[0]![0]) / SPINDLE.step));
  for (let k = 0; k <= stations; k++) {
    const y = rings[0]![0] + ((top - rings[0]![0] - SPINDLE.step * 0.3) * k) / stations, r = radiusAt(y);
    const tall = SPINDLE.step * 0.75;
    lobes.push({ at: [base[0], base[1] + y, base[2]], r: [r * 0.62, tall, r * 0.62] });
    const turn = random() * Math.PI * 2;
    for (let j = 0; j < sides; j++) {
      const a = turn + (j / sides) * Math.PI * 2, size = r * (0.44 + random() * 0.06), rise = (j / sides - 0.5) * SPINDLE.step * 0.9;
      lobes.push({ at: [base[0] + Math.cos(a) * r * 0.46, base[1] + y + rise, base[2] + Math.sin(a) * r * 0.46], r: [size, tall * (0.9 + random() * 0.2), size] });
    }
  }
  const widest = Math.max(...rings.map(([, r]) => r));
  return leafLobes(lobes, [base[0], base[1] + height / 2, base[2]], [widest, height / 2, widest], key, SPINDLE.blend);
}
/** A cypress's lobes stand `step` metres apart up its column; `blend`: how far their light bends toward the column's. */
const SPINDLE = { step: 0.62, blend: 0.7 } as const;

/** Planted shrubs' leaves and the stems that carry them. */
interface Shrubs { leaves: MeshData; stems: MeshData }

/**
 * A shrub's stems in the foliage paint (so they bend round a body, as the leaves do: solids.ts, room.ts SOFT): its
 * foliage key that leans olive and the foot of its height ramp, a dark olive-brown under the leaves.
 */
const STEM_UV = [2.5 / 8, 0] as const;

/**
 * One planted shrub on the soil at `ground`: a leaf mass of radius `r` (`tall` its height's share) held a hand clear
 * of the soil on three or four woody stems, so it reads as a plant growing from its bed, not a ball resting on it.
 */
export function shrub(ground: Vec3, r: number, tall: number, key: string, random: () => number): { leaves: MeshData; stems: MeshData[] } {
  const lift = r * 0.22, ry = r * tall;
  const centre: Vec3 = [ground[0], ground[1] + lift + ry * 0.92, ground[2]];
  const stems: MeshData[] = [];
  const count = 3 + Math.floor(random() * 2), turn = random() * Math.PI * 2;
  for (let k = 0; k < count; k++) {
    const a = turn + (k / count) * Math.PI * 2, foot = r * 0.12, head = r * (0.32 + random() * 0.12);
    const stem = limb([ground[0] + Math.cos(a) * foot, ground[1] - 0.02, ground[2] + Math.sin(a) * foot],
      [ground[0] + Math.cos(a) * head, centre[1] - ry * 0.35, ground[2] + Math.sin(a) * head], Math.max(0.012, r * 0.065), Math.max(0.007, r * 0.035), 5, a);
    const uvs = new Float32Array((stem.positions.length / 3) * 2);
    for (let v = 0; v < uvs.length; v += 2) uvs.set(STEM_UV, v);
    stems.push({ ...stem, uvs });
  }
  return { leaves: leafMass(centre, [r, ry, r], key), stems };
}

/** Planted shrubs along a bed or planter top: `count` of them spread over the (w × d) area on the soil at height y. */
export function shrubs(key: string, random: () => number, count: number, w: number, d: number, y: number, size: number): Shrubs {
  const leaves: MeshData[] = [], stems: MeshData[] = [];
  const along = w >= d;
  const length = along ? w : d, across = along ? d : w;
  for (let k = 0; k < count; k++) {
    const t = count === 1 ? 0 : (k / (count - 1) - 0.5) * (length - size * 2.1);
    const r = size * (0.8 + random() * 0.35);
    const jitter = (random() - 0.5) * Math.max(0, across - r * 2.3);
    const plant = shrub(along ? [t, y, jitter] : [jitter, y, t], r, 0.75 + random() * 0.3, `${key}:${k}`, random);
    leaves.push(plant.leaves), stems.push(...plant.stems);
  }
  return { leaves: concat(leaves, key), stems: concat(stems, `${key} stems`) };
}
