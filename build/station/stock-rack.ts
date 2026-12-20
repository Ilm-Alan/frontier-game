// A stock rack in a blind arch (the Fabrication Court's and the Cutting Yard's walls): iron uprights and cantilever arms
// in the recess, loaded with what the cutters work from: bundled round bar and square tube with colour-coded ends on the
// middle arm, sheet plate standing on edge against the wall on the lower and the top ones.
import { block } from "../core/primitives";
import { sheet } from "./sheet";
import { gusset, Rig, rod, type RigMaterial } from "./rigging";
import type { Bay, WallPlan } from "./wall-plan";

/** The colours a bar's cut end is painted: its alloy, the way a stockroom reads it from across the floor. */
const ENDS: readonly RigMaterial[] = ["ochre", "terracotta", "shell", "steel"];
/** Plate stands on its edge leaning this far back against the recess (degrees), this thick, between these heights. */
const PLATE = { lean: 7, thickness: 0.028, height: [0.62, 0.86], gap: 0.014 } as const;

/**
 * A rack inside `bay`'s recess (the wall's face its front): iron uprights on the recess's back (a third in the middle of
 * a wide arch), cantilever arms out to the face at three heights on gussets, ochre stops on their tips. The lower and
 * top arms carry plate on edge in a row of leaning stacks, bright steel, dark and primed; the middle arm a bundle of
 * round bar and one of square tube, their ends coloured.
 */
export function stockRack(plan: WallPlan, { arch: { from, to, sill, spring } }: Bay, recess: number, random: () => number, into: Rig): void {
  if (recess < 0.18) throw new Error(`stockRack: a ${recess} m recess is too shallow for a rack`);
  const rack = new Rig(), back = recess - 0.005, face = back - 0.04;
  const wide = to - from > 5, us = wide ? [from + 0.4, (from + to) / 2, to - 0.4] : [from + 0.4, to - 0.4];
  for (const u of us) rack.add("iron", block([u - 0.05, sill, face], [u + 0.05, spring - 0.1, back], 0.008));
  const levels = [sill + 0.35, sill + (spring - sill) * 0.5, spring - 0.4];
  levels.forEach((v, k) => {
    for (const u of us) {
      rack.add("iron", block([u - 0.035, v - 0.05, -0.015], [u + 0.035, v, face], 0.005), gusset([u, v - 0.05, face], [0, 0, -1], [0, -1, 0], 0.11, 0.16, 0.02));
      rack.add("ochre", block([u - 0.045, v, -0.02], [u + 0.045, v + 0.08, 0.01], 0.005));
    }
    // The bays between the uprights: stock lies in these, never across a post.
    const spans = wide ? [[from + 0.5, us[1]! - 0.1], [us[1]! + 0.1, to - 0.5]] : [[from + 0.5, to - 0.5]];
    for (const [a, c] of spans as [number, number][]) {
      if (k === 1) bars(rack, a, c, v, random);
      else plates(rack, a, c, v, k === 2 ? 0.62 : 0.9, random);
    }
  });
  rack.placed(plan.frame.matrix, into);
}

/** A bundle of round bar (a pyramid of three) in the first half of a span and one of square tube in the second, on the arm at height `v`. */
function bars(rack: Rig, a: number, c: number, v: number, random: () => number): void {
  const mid = (a + c) / 2, r = 0.036;
  const round: [number, number][] = [[0.055, v + r], [0.135, v + r], [0.095, v + r + 0.062]];
  for (const [w, y] of round) {
    const u0 = a + random() * 0.14, u1 = mid - 0.05 - random() * 0.14, end = ENDS[Math.floor(random() * ENDS.length)]!;
    rack.add("steel", rod([u0 + 0.045, y, w], [u1 - 0.045, y, w], r, 10));
    rack.add(end, rod([u0, y, w], [u0 + 0.045, y, w], r + 0.005, 10), rod([u1 - 0.045, y, w], [u1, y, w], r + 0.005, 10));
  }
  const s = 0.032, tubes: [number, number][] = [[0.062, v + s], [0.138, v + s], [0.062, v + 3 * s + 0.004], [0.138, v + 3 * s + 0.004]];
  for (const [w, y] of tubes) {
    const u0 = mid + 0.05 + random() * 0.14, u1 = c - random() * 0.14, end = ENDS[Math.floor(random() * ENDS.length)]!;
    rack.add("graphite", block([u0 + 0.04, y - s, w - s], [u1 - 0.04, y + s, w + s], 0.006));
    rack.add(end, block([u0, y - s - 0.004, w - s - 0.004], [u0 + 0.04, y + s + 0.004, w + s + 0.004], 0.004), block([u1 - 0.04, y - s - 0.004, w - s - 0.004], [u1, y + s + 0.004, w + s + 0.004], 0.004));
  }
}

/** Plate standing on edge on the arm at height `v`, in leaning stacks of two or three sheets side by side from `a` to `c`, no taller than `most`. */
function plates(rack: Rig, a: number, c: number, v: number, most: number, random: () => number): void {
  const count = Math.max(2, Math.round((c - a) / 0.85));
  const wide = (c - a - (count - 1) * 0.06) / count;
  for (let k = 0; k < count; k++) {
    const u0 = a + k * (wide + 0.06);
    const tone: RigMaterial = random() < 0.5 ? "steel" : random() < 0.55 ? "iron" : "terracotta";
    const sheets = random() < 0.5 ? 2 : 3;
    for (let s = 0; s < sheets; s++) {
      const height = Math.min(most, PLATE.height[0] + random() * (PLATE.height[1] - PLATE.height[0])), w = 0.03 + s * (PLATE.thickness + PLATE.gap + 0.002);
      const shift = random() * 0.05;
      // Built upright at the origin, tilted back about its foot, then set on the arm against the recess.
      const plate = sheet([u0 + shift, 0, -PLATE.thickness / 2], [u0 + shift + wide - 0.02 - random() * 0.1, height, PLATE.thickness / 2])
        .rotate([PLATE.lean, 0, 0]).translate(0, v + 0.001, w);
      rack.add(s === 0 ? tone : s === 1 ? (tone === "steel" ? "iron" : "steel") : tone === "terracotta" ? "steel" : "terracotta", plate);
    }
  }
}
