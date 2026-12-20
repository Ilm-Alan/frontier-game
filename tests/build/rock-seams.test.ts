import { beforeAll, expect, test } from "bun:test";
import { withManifoldScope } from "../../build/core/manifold";
import type { AssetDocument } from "../../build/core/mesh";
import { generateRocks } from "../../build/space/rocks";

let docs: Map<string, AssetDocument>;
beforeAll(() => { docs = new Map(withManifoldScope(generateRocks).map(doc => [doc.root!, doc])); });

test("coarse rocks and debris reduce triangles while keeping both representations within the collision radius", () => {
  const roots = [...docs.keys()].filter(root => root.endsWith(":far"));
  expect(roots.length).toBeGreaterThan(0);
  for (const root of roots) {
    const near = docs.get(root.slice(0, -4))!, far = docs.get(root)!;
    const triangles = (doc: AssetDocument) => doc.parts.reduce((sum, part) => sum + part.mesh.indices.length / 3, 0);
    expect(triangles(far), root).toBeLessThan(triangles(near));
    for (const doc of [near, far]) {
      let radius = 0;
      for (const { mesh } of doc.parts) for (let i = 0; i < mesh.positions.length; i += 3)
        radius = Math.max(radius, Math.hypot(mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!));
      expect(radius, doc.root).toBeLessThanOrEqual(1.000001);
    }
  }
});
