// A moving object's baked occlusion: open where nothing of the object stands over a vertex,
// darker and bent away where it does, and none under a layer of itself.
import { expect, test } from "bun:test";
import { bakeOcclusion } from "../../build/bake/occlusion";
import { manifold, toMesh } from "../../build/core/manifold";
import type { MeshData, Part } from "../../build/core/mesh";

const part = (mesh: MeshData): Part => ({ name: "solid", mesh, paint: { family: "trim", recipe: "matte", tint: "colour", color: "#C8C0B0" }, occludes: true });
const visibility = (word: number) => (word & 255) / 255;
/** The vertex of `mesh` nearest `at` whose normal is nearest `facing`. */
function vertexAt(mesh: MeshData, at: readonly number[], facing: readonly number[]): number {
  let best = -1, score = Infinity;
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    const d = Math.hypot(...[0, 1, 2].map(k => mesh.positions[v * 3 + k]! - at[k]!));
    const turn = 1 - [0, 1, 2].reduce((sum, k) => sum + mesh.normals[v * 3 + k]! * facing[k]!, 0);
    if (d + turn * 10 < score) { score = d + turn * 10; best = v; }
  }
  return best;
}

test("a lone convex form sees the whole sky", () => {
  const { Manifold } = manifold();
  const sphere = toMesh(Manifold.sphere(2, 32));
  const [words] = bakeOcclusion([sphere], [part(sphere)]);
  expect(Math.min(...[...words!].map(visibility))).toBe(1);
});

test("a deck under a block darkens at its foot, its bent normal leaning away", () => {
  const { Manifold } = manifold();
  const deck = toMesh(Manifold.cube([20, 0.2, 20], true).translate([0, -0.1, 0]).refine(40));
  const block = toMesh(Manifold.cube([2, 2, 2], true).translate([0, 1, 0]));
  const [words] = bakeOcclusion([deck], [part(deck), part(block)]);
  const foot = words![vertexAt(deck, [1.25, 0, 0], [0, 1, 0])]!, far = words![vertexAt(deck, [8, 0, 8], [0, 1, 0])]!;
  expect(visibility(far)).toBeGreaterThan(0.95);
  expect(visibility(foot)).toBeLessThan(0.8);
  // The bent normal's x (octahedral, byte 1): leaning +x, away from the block standing at −x of it.
  expect(((foot >>> 8) & 255) / 255 * 2 - 1).toBeGreaterThan(0.05);
});

test("a vertex under a layer of the object takes none", () => {
  const { Manifold } = manifold();
  const skin = toMesh(Manifold.cube([4, 0.2, 4], true).translate([0, -0.1, 0]));
  const shell = toMesh(Manifold.cube([6, 0.05, 6], true).translate([0, 0.06, 0]));
  const [words] = bakeOcclusion([skin], [part(skin), part(shell)]);
  expect(words![vertexAt(skin, [0, 0, 0], [0, 1, 0])]).toBe(0);
});
