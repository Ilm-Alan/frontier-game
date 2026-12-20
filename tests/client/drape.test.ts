import { expect, test } from "bun:test";
import { drapeQuad } from "../../src/client/view/drape";
import { type Terrain } from "../../src/shared/terrain";
import { drawnFine, drawnHeight } from "../../src/shared/terrain-drawn";

// A telegraph's paint on open ground lies on the ground's triangles as drawn: every corner sits its lift over the
// ground, and every point of the quad is covered by exactly one triangle, so the paint neither sinks into a slope nor
// doubles, near a face (where the ground is drawn finer than the grid) as on the open floor.
const CELL = 2.5, SIDE = 24;
const heights = new Float32Array(SIDE * SIDE);
// A rolling floor rising gently east, and a 6 m step (a face) up onto its east side from column 13.
for (let row = 0; row < SIDE; row++) {
  for (let column = 0; column < SIDE; column++)
    heights[row * SIDE + column] = 0.1 * column * CELL + 0.6 * Math.sin(row * 0.7) + (column * row % 5) * 0.1 + (column >= 13 ? 6 : 0);
}
const terrain: Terrain = { x0: -30, z0: -30, cell: CELL, width: SIDE, depth: SIDE, heights };

test("the test ground under the quad holds squares drawn on the grid and squares drawn finer by the face", () => {
  let fine = 0;
  for (let row = 9; row < 14; row++) for (let column = 9; column < 15; column++) if (drawnFine(terrain, column, row)) fine++;
  expect(fine).toBeGreaterThan(0);
  expect(fine).toBeLessThan(30);
});

test("a draped quad lies on the ground under every point of it, once", () => {
  // A 9 m by 4 m quad turned 30° about its middle.
  const yaw = Math.PI / 6, c = Math.cos(yaw), s = Math.sin(yaw), lift = 0.03;
  const center = [1.3, 0, -2.1] as const, right = [c * 4.5, 0, -s * 4.5] as const, up = [s * 2, 0, c * 2] as const;
  const needed = drapeQuad(terrain, center, right, up, lift, new Float32Array(0));
  expect(needed % 6).toBe(0);
  const out = new Float32Array(needed * 3);
  expect(drapeQuad(terrain, center, right, up, lift, out)).toBe(needed);
  for (let v = 0; v < needed; v++) expect(out[v * 3 + 1]!).toBeCloseTo(drawnHeight(terrain, out[v * 3]!, out[v * 3 + 2]!) + lift, 4);
  // Points across the quad: each falls in one triangle, whose plane there is the ground's height plus the lift.
  for (let a = -0.95; a <= 0.95; a += 0.1) {
    for (let b = -0.95; b <= 0.95; b += 0.1) {
      const x = center[0] + right[0] * a + up[0] * b, z = center[2] + right[2] * a + up[2] * b;
      const heightsThere: number[] = [];
      for (let t = 0; t < needed; t += 3) {
        const p = (k: number) => [out[(t + k) * 3]!, out[(t + k) * 3 + 1]!, out[(t + k) * 3 + 2]!] as const;
        const [p0, p1, p2] = [p(0), p(1), p(2)];
        const area = (p1[0] - p0[0]) * (p2[2] - p0[2]) - (p2[0] - p0[0]) * (p1[2] - p0[2]);
        const w1 = ((x - p0[0]) * (p2[2] - p0[2]) - (p2[0] - p0[0]) * (z - p0[2])) / area;
        const w2 = ((p1[0] - p0[0]) * (z - p0[2]) - (x - p0[0]) * (p1[2] - p0[2])) / area;
        if (w1 > 1e-6 && w2 > 1e-6 && w1 + w2 < 1 - 1e-6) heightsThere.push(p0[1] + w1 * (p1[1] - p0[1]) + w2 * (p2[1] - p0[1]));
      }
      expect(heightsThere.length).toBe(1);
      expect(heightsThere[0]!).toBeCloseTo(drawnHeight(terrain, x, z) + lift, 4);
    }
  }
});
