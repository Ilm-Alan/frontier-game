import { expect, test } from "bun:test";
import { LampShadows, type LampCandidate } from "../../src/engine/lamp-shadows";
import type { GpuWorld } from "../../src/engine/world";
import { LAMP_SHADOW } from "../../src/engine/shadow-data";

interface ShadowTile { size: number; page: number; x: number; y: number }

function stage(limit = 256) {
  Object.assign(globalThis, {
    GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 8, UNIFORM: 0x40, INDEX: 0x10, INDIRECT: 0x100 },
    GPUTextureUsage: { RENDER_ATTACHMENT: 0x10, TEXTURE_BINDING: 4, COPY_SRC: 1, COPY_DST: 2 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
  });
  const device = {
    limits: { maxTextureArrayLayers: limit },
    createBuffer: () => ({}), createTexture: ({ size }: { size: number[] }) => ({ depthOrArrayLayers: size[2], createView: () => ({}), destroy() {} }),
    createBindGroupLayout: () => ({}), createBindGroup: () => ({}), queue: { writeBuffer() {} },
  } as unknown as GPUDevice;
  const world = { refs: {}, staticVersion: 0, placed: [], movers: new Map(), refCount: 0 } as unknown as GpuWorld;
  const shadows = new LampShadows(device, world);
  const internals = shadows as unknown as {
    allocate(records: Float32Array, offset: number, candidate: LampCandidate): { tiles: ShadowTile[] };
    offer(records: Float32Array, candidates: readonly LampCandidate[]): unknown;
    frame: number;
  };
  const records = new Float32Array(32);
  records[3] = 40; records[4] = records[5] = records[6] = 1;
  records[7] = .2; records[11] = 1; records[15] = -2;
  return { shadows, internals, records };
}

function expectFullDetail(tiles: ShadowTile[], size: number) {
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i]!;
    expect(tile.size).toBe(size);
    for (let j = 0; j < i; j++) {
      const other = tiles[j]!;
      if (tile.page !== other.page) continue;
      expect(tile.x + tile.size <= other.x || other.x + other.size <= tile.x
        || tile.y + tile.size <= other.y || other.y + other.size <= tile.y).toBe(true);
    }
  }
}

test("a hardware capacity error rolls back every partial reservation and lamps no longer offered restore full capacity", () => {
  const limit = 19;
  const { internals, records } = stage(limit);
  const capacity = limit * (LAMP_SHADOW.page / LAMP_SHADOW.largest) ** 2;
  const cubes = Math.floor(capacity / 6), remainder = capacity % 6;
  const spot = records.slice();
  spot[13] = -1; spot[15] = Math.cos(Math.PI / 4);
  const populate = (checkRollback: boolean) => {
    const tiles: ShadowTile[] = [];
    for (let index = 0; index < cubes; index++) {
      const slot = internals.allocate(records, 0, { index, key: {}, light: 0, moving: false });
      expect(slot.tiles).toHaveLength(6);
      tiles.push(...slot.tiles);
    }
    if (checkRollback)
      expect(() => internals.allocate(records, 0, { index: cubes, key: {}, light: 0, moving: false })).toThrow(/Detail was not reduced/);
    for (let index = 0; index < remainder; index++) {
      const slot = internals.allocate(spot, 0, { index: cubes + index, key: {}, light: 0, moving: false });
      expect(slot.tiles).toHaveLength(1);
      tiles.push(...slot.tiles);
    }
    expect(tiles).toHaveLength(capacity);
    expectFullDetail(tiles, LAMP_SHADOW.largest);
  };
  populate(true);
  internals.frame++;
  internals.offer(records, []);
  populate(false);
});

test("a capped device grows to its layer limit and no further", () => {
  const { shadows, internals } = stage(20);
  const grow = internals as unknown as { ensureMaps(frame: unknown, pages: number): void };
  const frame = { encoder: { copyTextureToTexture() {} } };
  grow.ensureMaps(frame, 19);
  expect(shadows.maps.depthOrArrayLayers).toBe(20);
  expect(() => grow.ensureMaps(frame, 21)).toThrow("device limit 20");
});
