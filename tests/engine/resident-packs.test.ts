// The resident set: packs taken out of the world give their pools' runs, decal
// entries and buffers back for the next to take.
import { expect, test } from "bun:test";
import { writePack } from "../../build/core/pack";
import type { AssetDocument } from "../../build/core/mesh";
import type { AssetId } from "../../build/core/types";
import { DECAL_CAPACITY } from "../../src/engine/decal-table";
import { readPack, type Pack } from "../../src/engine/pack";
import type { PackDecal } from "../../src/engine/pack-format";
import { GpuWorld, type PackHandle } from "../../src/engine/world";

/** A floor decal at (x, z). */
const mark = (x: number, z: number): PackDecal => ({
  center: [x, 0, z], u: [1, 0, 0], v: [0, 0, -1], half: [0.2, 0.2, 0.0625], onto: 1, feather: 0,
  mark: { kind: "paint", shape: { kind: "circle", radius: 0.2 }, color: "#D9A441", opacity: 1, rough: 0.5, relief: 0 },
});

/** A one-triangle room pack `id` with two decals: what a zone's room brings, in miniature. */
function roomPack(id: AssetId): Pack {
  const doc: AssetDocument = {
    id, anchors: [], dark: true, rays: false, decals: [mark(0.5, 0.5), mark(3.5, 0.5)],
    parts: [{
      name: "floor", paint: { family: "trim", recipe: "matte", tint: "colour", color: "#C8C0B0" }, occludes: true,
      mesh: { positions: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) },
    }],
  };
  return readPack(writePack(doc).bytes.buffer, id);
}

function gpuWorld(): GpuWorld {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 8, UNIFORM: 0x40 }, GPUTextureUsage: { TEXTURE_BINDING: 4, COPY_DST: 2, COPY_SRC: 1 } });
  const device = {
    createBuffer: () => ({}), createTexture: () => ({ destroy() {} }),
    queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
  } as unknown as GPUDevice;
  return new GpuWorld(device, () => 0);
}

const firstVertex = (handle: PackHandle) => [...handle.roots.values()][0]![0]!.vertexOffset;

test("a pack taken out gives its runs and decal entries back: zones come and go without filling the world", () => {
  const world = gpuWorld();
  const kept = world.addPack(roomPack("chest"));
  const used = world.pools();
  let first: number | null = null;
  const pack = roomPack("room-arrivals");
  // Each visit's two decals and two headers take four entries: past DECAL_CAPACITY many times over if none came back.
  for (let visit = 0; visit < DECAL_CAPACITY; visit++) {
    const room = world.addPack(pack, { zone: true });
    first ??= firstVertex(room);
    expect(firstVertex(room)).toBe(first);
    world.removePack(room);
  }
  expect(world.pools()).toEqual(used);
  expect(world.packCount).toBe(1);
  expect(firstVertex(kept)).toBe(0);
});

test("a pack is taken out only once nothing of it is placed", () => {
  const world = gpuWorld();
  const room = world.addPack(roomPack("room-arrivals"), { zone: true });
  const instance = world.addInstance([...room.roots.values()][0]![0]!);
  expect(() => world.removePack(room)).toThrow(/still placed/);
  world.removeInstance(instance);
  world.removePack(room);
  expect(() => world.removePack(room)).toThrow(/not a pack of this world/);
});

