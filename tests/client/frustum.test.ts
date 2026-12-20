import { expect, test } from "bun:test";
import { frustumPlanes, sphereInFrustum } from "../../src/client/view/frustum";

const projection = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 0, -1,
  0, 0, 1, 0,
]);

test("reversed infinite projection extracts all five normalized planes into retained storage", () => {
  const planes = new Float32Array(20), q = 1 / Math.sqrt(2);
  expect(frustumPlanes(projection, planes)).toBe(planes);
  const expected = [q, 0, -q, 0, -q, 0, -q, 0, 0, q, -q, 0, 0, -q, -q, 0, 0, 0, -1, -1];
  for (let i = 0; i < expected.length; i++) expect(planes[i]).toBeCloseTo(expected[i]!, 6);
  expect(sphereInFrustum(planes, 0, 0, -2, 0.1)).toBe(true);
  expect(sphereInFrustum(planes, 0, 0, -1_000_000, 0.1)).toBe(true);
  for (const [x, y, z] of [[-4, 0, -2], [4, 0, -2], [0, -4, -2], [0, 4, -2], [0, 0, -0.2]])
    expect(sphereInFrustum(planes, x!, y!, z!, 0.1)).toBe(false);
});
