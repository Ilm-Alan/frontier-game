import { expect, test } from "bun:test";
import { writePack } from "../../build/core/pack";
import type { AssetDocument, Part } from "../../build/core/mesh";
import { glow } from "../../build/core/paint";
import { CameraSurfaces } from "../../src/engine/camera-surfaces";
import { linkDrawingLods } from "../../src/engine/drawing-lod";
import { mat4, type Mat4 } from "../../src/engine/math";
import { readPack, type Pack } from "../../src/engine/pack";
import type { PackMesh } from "../../src/engine/pack-format";
import type { Instance, MeshHandle } from "../../src/engine/world";

function rectangle(x0: number, y0: number, x1: number, y1: number): Part["mesh"] {
  return { positions: new Float32Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) };
}

function frame(): Part["mesh"] {
  const pieces = [rectangle(-2, -2, -1, 2), rectangle(1, -2, 2, 2), rectangle(-1, -2, 1, -1), rectangle(-1, 1, 1, 2)];
  const positions = new Float32Array(16 * 3), normals = new Float32Array(16 * 3), indices = new Uint32Array(8 * 3);
  pieces.forEach((piece, i) => {
    positions.set(piece.positions, i * 12); normals.set(piece.normals, i * 12);
    piece.indices.forEach((vertex, j) => { indices[i * 6 + j] = vertex + i * 4; });
  });
  return { positions, normals, indices };
}

function part(name: string, mesh: Part["mesh"], family: "trim" | "emissive" = "trim"): Part {
  const paint: Part["paint"] = family === "trim" ? { family, recipe: "matte", tint: "colour", color: "#888888" } : glow("readout");
  return { name, mesh, paint, apart: true, smooth: true, occludes: family === "trim" };
}

function packed(parts: Part[]): Pack {
  const document: AssetDocument = { id: "ship", root: "scenery", parts, anchors: [], dark: true, rays: false };
  return readPack(writePack([document]).bytes.buffer, "camera scenery fixture");
}

function handle(pack: Pack, source: PackMesh): MeshHandle {
  return { name: source.name, source, paint: pack.json.materials[source.material]!, material: source.material,
    clusterOffset: source.clusterOffset, clusterCount: source.clusterCount, triangleCount: source.triangleCount,
    vertexOffset: source.vertexOffset, vertexCount: source.vertexCount, boundsMin: source.boundsMin, boundsMax: source.boundsMax };
}

function instance(mesh: MeshHandle, world: Mat4 = mat4.create()): Instance {
  return { mesh, world, visible: true, cover: 1, castsShadow: false, dynamic: false, standing: false, baked: false,
    index: 0, tint: new Float32Array(12), paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3) };
}

function placeAll(pack: Pack, surfaces: CameraSurfaces): Instance[] {
  return pack.json.roots.flatMap(root => root.meshes.map(source => {
    const placed = instance(handle(pack, source)); surfaces.add(pack, placed); return placed;
  }));
}

test("packed scenery keeps its real hole but its thin emissive non-shadow lamp blocks from both sides", () => {
  const pack = packed([part("frame", frame()), part("lamp", rectangle(-0.02, -0.005, 0.02, 0.005), "emissive")]);
  const surfaces = new CameraSurfaces();
  placeAll(pack, surfaces);
  expect(surfaces.blocked([0, 0, -2], [0, 0, 2])).toBe(true);
  expect(surfaces.blocked([0, 0, 2], [0, 0, -2])).toBe(true);
  expect(surfaces.blocked([0.5, 0, -2], [0.5, 0, 2])).toBe(false);
  expect(surfaces.blocked([1.5, 0, -2], [1.5, 0, 2])).toBe(true);
  expect(surfaces.blocked([-1.5, 0, 2], [-1.5, 0, -2])).toBe(true);
  expect(surfaces.blocked([3, 0, -2], [3, 0, 2])).toBe(false);
});

test("visibility, cover, moving placements, removals and re-registration never leave stale hits", () => {
  const pack = packed([part("lamp", rectangle(-1, -1, 1, 1), "emissive")]), surfaces = new CameraSurfaces();
  const [placed] = placeAll(pack, surfaces) as [Instance];
  const ray = () => surfaces.blocked([0, 0, -1], [0, 0, 1]);
  expect(ray()).toBe(true);
  placed.visible = false; expect(ray()).toBe(false);
  placed.visible = true; placed.cover = 0; expect(ray()).toBe(false);
  placed.cover = 0.2; expect(ray()).toBe(true);
  placed.renderable = false; expect(ray()).toBe(false);
  placed.renderable = true; expect(ray()).toBe(true);
  placed.world[12] = 4; surfaces.touch(placed);
  expect(ray()).toBe(false);
  expect(surfaces.blocked([4, 0, -1], [4, 0, 1])).toBe(true);
  surfaces.remove(placed);
  expect(surfaces.blocked([4, 0, -1], [4, 0, 1])).toBe(false);
  placed.world[12] = 0; surfaces.touch(placed);
  expect(ray()).toBe(false);
  surfaces.add(pack, placed); surfaces.add(pack, placed);
  expect(ray()).toBe(true);
  surfaces.remove(placed); expect(ray()).toBe(false);
});

test("drawing LOD switches retain authored triangle holes and placements registered while far use authored geometry", () => {
  const document: AssetDocument = { id: "ship", root: "scenery", parts: [part("frame", frame())], anchors: [], dark: true, rays: false };
  const farDocument: AssetDocument = { ...document, root: "scenery:far", extras: { drawingLodOf: "scenery" },
    parts: [ { ...part("frame", rectangle(-2, -2, 2, 2)), extras: { drawingLodError: 1 } } ] };
  const pack = readPack(writePack([document, farDocument]).bytes.buffer, "camera LOD fixture");
  const roots = new Map(pack.json.roots.map(root => [root.name, root.meshes.map(source => handle(pack, source))]));
  linkDrawingLods(pack, roots);
  const near = roots.get("scenery")![0]!, far = roots.get("scenery:far")![0]!;
  const surfaces = new CameraSurfaces(), placed = instance(near);
  surfaces.add(pack, placed);
  expect(surfaces.blocked([0, 0, -1], [0, 0, 1])).toBe(false);
  placed.mesh = far; surfaces.touch(placed);
  expect(surfaces.blocked([0, 0, -1], [0, 0, 1])).toBe(false);
  expect(surfaces.blocked([1.5, 0, -1], [1.5, 0, 1])).toBe(true);
  surfaces.remove(placed);
  surfaces.add(pack, placed);
  expect(surfaces.blocked([0, 0, -1], [0, 0, 1])).toBe(false);
  expect(surfaces.blocked([1.5, 0, -1], [1.5, 0, 1])).toBe(true);
});

test("a pointer is on the nearest drawn surface: through a piece's open middle it meets what lies behind, or nothing", () => {
  const pack = packed([part("frame", frame())]), surfaces = new CameraSurfaces();
  const [front] = placeAll(pack, surfaces) as [Instance];
  const [back] = placeAll(pack, surfaces) as [Instance];
  back.world[14] = 2; surfaces.touch(back);
  // On the frame's bar, the front frame, a quarter of the way along; through its hole, the frame behind, past its own bounds.
  expect(surfaces.first([1.5, 0, -2], [1.5, 0, 6])).toEqual({ instance: front, along: 0.25 });
  expect(surfaces.first([0, 0, -2], [0, 0, 6])).toBeNull();
  back.world[12] = 1.5; surfaces.touch(back);
  expect(surfaces.first([0, 0, -2], [0, 0, 6])).toEqual({ instance: back, along: 0.5 });
  // Where both frames' bars cross the ray, the nearer comes first from either side.
  expect(surfaces.first([0, 1.5, -2], [0, 1.5, 6])?.instance).toBe(front);
  expect(surfaces.first([0, 1.5, 6], [0, 1.5, -2])?.instance).toBe(back);
});

