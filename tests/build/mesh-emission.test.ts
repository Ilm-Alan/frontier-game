import { expect, test } from "bun:test";
import { removeZeroAreaFaces, type MeshData } from "../../build/core/mesh";
import type { SkinnedMeshData } from "../../build/core/types";

const mesh = (): MeshData => ({
  positions: new Float32Array([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 1, 0]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
});
const skin = (source: MeshData): SkinnedMeshData => ({
  ...source,
  joints: new Uint16Array([2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0]),
  weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
});

test("coincident vertices with different skin transforms may open and must be retained", () => {
  const source = skin(mesh());
  source.joints[4] = 3;
  expect(removeZeroAreaFaces(source)).toBe(source);
});

test("invalid data is left for validation instead of silently repaired", () => {
  const incomplete = mesh();
  incomplete.indices = new Uint32Array([0, 1]);
  expect(removeZeroAreaFaces(incomplete)).toBe(incomplete);
  const nonfinite = mesh();
  nonfinite.positions[0] = NaN;
  expect(removeZeroAreaFaces(nonfinite)).toBe(nonfinite);
  const invalidIndex = mesh();
  invalidIndex.indices[4] = 99;
  expect(removeZeroAreaFaces(invalidIndex)).toBe(invalidIndex);
  const invalidSkin = skin(mesh());
  invalidSkin.weights[0] = NaN;
  expect(removeZeroAreaFaces(invalidSkin)).toBe(invalidSkin);
});

