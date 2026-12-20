import { expect, test } from "bun:test";
import { drawingLodDocuments } from "../../build/core/drawing-lod";
import type { AssetDocument } from "../../build/core/mesh";

function panel(): AssetDocument {
  const side = 129, step = 8 / (side - 1), positions = new Float32Array(side * side * 3), normals = new Float32Array(positions.length), indices: number[] = [];
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
    const v = z * side + x;
    positions.set([x * step, 0, z * step], v * 3); normals[v * 3 + 1] = 1;
    if (x < side - 1 && z < side - 1) indices.push(v, v + side, v + 1, v + 1, v + side, v + side + 1);
  }
  return { id: "ship", root: "panel", anchors: [], dark: true, rays: false,
    parts: [{ name: "panel", apart: true, smooth: true, occludes: true, uvs: "value",
      paint: { family: "trim", recipe: "matte", tint: "colour", color: "#888888" },
      mesh: { positions, normals, indices: new Uint32Array(indices), uvs: new Float32Array(side * side * 2).fill(.5) } }] };
}

test("rigged documents and emissive faces cannot gain rigid drawing variants", () => {
  const authored = panel();
  const rigged = { ...authored, skeleton: { bones: [] } } as AssetDocument;
  expect(drawingLodDocuments(rigged)).toEqual([rigged]);
  const emissive: AssetDocument = { ...authored, parts: authored.parts.map(part => ({ ...part, paint: { family: "emissive", color: "#ffffff", level: 1 } })) };
  expect(drawingLodDocuments(emissive)).toEqual([emissive]);
});
