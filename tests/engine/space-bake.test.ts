import { expect, test } from "bun:test";
import { BakedLight, BAKED_HEADER_WORDS, BAKED_PLACEMENT_WORDS } from "../../src/engine/baked";
import { BAKE_VERSION, NO_CHART, NO_PROBE, SUN_LIT, SUN_SHADE, readBake, readBakePatch, writeBake, writeBakePatch, type Bake } from "../../src/engine/bake-format";
import type { PackHandle } from "../../src/engine/world";
import { readPack } from "../../src/engine/pack";
import { writePack } from "../../build/core/pack";

function handle(id: "dev-a" | "dev-b" | "dev-c" | "dev-missing", triangleBase: number, triangles = id === "dev-b" ? 2 : 1): PackHandle {
  const bytes = writePack({ id, anchors: [], dark: true, rays: false, parts: [{
    name: "triangle", paint: { family: "trim", recipe: "matte", tint: "colour", color: "#C8C0B0" }, occludes: true,
    mesh: { positions: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array([0, 0, 0, 1, 1, 0]), indices: new Uint32Array(triangles === 2 ? [0, 1, 2, 0, 2, 1] : [0, 1, 2]) },
  }] }).bytes;
  return { pack: readPack(bytes.buffer, id), roots: new Map(), triangleBase };
}

function bake(streamed = false, light = { width: 1, height: 1 }, sun = { tiles: 1 }): Bake {
  const bytes = writeBake({ version: BAKE_VERSION, rooms: [{ pack: "dev-a", triangles: 1 }, { pack: "dev-b", triangles: 2 }, { pack: "dev-c", triangles: 1 }], charts: 3, lamps: 1,
    light, sun, parts: streamed ? { "dev-a": ["a.patch"], "dev-b": ["b.patch"], "dev-c": ["c.patch"] } : undefined,
    probes: { origin: [0, 0, 0], spacing: 8, counts: [1, 1, 1], active: 0 }, stats: {},
  }, { triangleCharts: new Uint32Array([2, 0, 1, 1]), charts: Float32Array.from({ length: 48 }, (_, i) => i / 4), lampRecords: new Float32Array(16).fill(0.5),
    lampLight: new Uint32Array(streamed ? [] : [0x12345678]),
    indirect: new Uint32Array(streamed ? 0 : 1), direction: new Uint8Array(streamed ? 0 : 4), lightKey: new Uint8Array(streamed ? 0 : 1),
    sunCells: new Uint32Array([SUN_LIT, SUN_SHADE, 0]), sun: new Uint8Array(streamed ? [] : [192]),
    probeSlots: new Uint32Array([NO_PROBE]), probeRecords: new Float32Array(0), probeIrradiance: new Uint16Array(0), probeDistance: new Uint16Array(0),
    roomMapRecords: new Float32Array(0), roomMaps: new Uint32Array(0),
  });
  return readBake(bytes.buffer, "fixture");
}

/** Records ownership and dispatches; sparse CPU execution models addressing, not GPU appearance. */
function device(limits: Partial<GPUSupportedLimits> = {}) {
  Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 128, COPY_DST: 8 }, GPUTextureUsage: { TEXTURE_BINDING: 4, COPY_DST: 2, STORAGE_BINDING: 8 } });
  const buffers: { data: Uint8Array; destroyed: boolean }[] = [];
  const textures: { width: number; height: number; depthOrArrayLayers: number; usage: number; destroyed: boolean; words: Map<number, number> }[] = [];
  type Buffer = (typeof buffers)[number];
  type Texture = (typeof textures)[number];
  type Group = { entries: [{ resource: { buffer: Buffer } }, { resource: { texture: Texture } }] };
  const dispatches: { x: number; y: number; words: Uint32Array; buffer: Buffer }[] = [];
  let textureWrites = 0, submissions = 0;
  const gpu = {
    limits: { maxTextureDimension2D: 8192, maxTextureArrayLayers: 256, maxBufferSize: 256 * 1024 * 1024, maxStorageBufferBindingSize: 128 * 1024 * 1024, maxComputeWorkgroupsPerDimension: 65535, ...limits },
    createBuffer: ({ size }: { size: number }) => {
      const buffer = { data: new Uint8Array(size), destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(buffer);
      return buffer;
    },
    createTexture: ({ size, usage }: { size: number[]; usage: number }) => {
      const texture = { width: size[0]!, height: size[1]!, depthOrArrayLayers: size[2] ?? 1, usage, words: new Map<number, number>(), destroyed: false,
        destroy() { this.destroyed = true; }, createView() { return { texture: this }; } };
      textures.push(texture);
      return texture;
    },
    createShaderModule: (descriptor: unknown) => descriptor,
    createComputePipeline() { return { getBindGroupLayout() { return {}; } }; },
    createBindGroup: (group: Group) => group,
    createCommandEncoder() {
      const commands: { group: Group; x: number; y: number }[] = [];
      return {
        beginComputePass() {
          let group: Group;
          return { setPipeline() {}, setBindGroup(_index: number, value: Group) { group = value; },
            dispatchWorkgroups(x: number, y: number) { commands.push({ group, x, y }); }, end() {} };
        },
        finish() { return commands; },
      };
    },
    queue: {
      writeBuffer: (buffer: Buffer, offset: number, source: ArrayBufferView) => {
        buffer.data.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength), offset);
      },
      writeTexture({ texture }: { texture: Texture }, source: Uint32Array) {
        textureWrites++;
        source.forEach((word, at) => texture.words.set(at, word));
      },
      submit(commands: { group: Group; x: number; y: number }[][]) {
        submissions++;
        for (const batch of commands) for (const { group, x, y } of batch) {
          const buffer = group.entries[0].resource.buffer, texture = group.entries[1].resource.texture;
          expect(buffer.destroyed).toBe(false);
          const words = new Uint32Array(buffer.data.buffer);
          dispatches.push({ x, y, words: words.slice(), buffer });
          for (let j = 0; j < Math.min(y, words[0]!); j++) {
            const job = 4 + j * 4;
            for (let i = 0; i < Math.min(x * 64, words[job + 1]!); i++)
              texture.words.set(words[job]! + i, words[words[job + 2]! + i]!);
          }
        }
      },
    },
  };
  return { gpu: gpu as unknown as GPUDevice, buffers, textureRecords: textures, dispatches,
    get textureWrites() { return textureWrites; }, get submissions() { return submissions; } };
}

test("a reordered subset uses original room prefix offsets and global chart and sun tables", () => {
  const recorded = device(), light = new BakedLight(recorded.gpu), source = bake();
  const charts = new Uint32Array(source.charts.slice().buffer), cells = source.sunCells.slice();
  light.load(source, [handle("dev-c", 30), handle("dev-b", 12)], true);
  const words = new Uint32Array(recorded.buffers.at(-1)!.data.buffer);
  const trianglesAt = BAKED_HEADER_WORDS + BAKED_PLACEMENT_WORDS;
  expect([...words.subarray(BAKED_HEADER_WORDS, trianglesAt)]).toEqual([12, 31, trianglesAt, 0]);
  expect([...words.subarray(trianglesAt, trianglesAt + 2)]).toEqual([0, 1]);
  expect(words[trianglesAt + 18]).toBe(1);
  expect([...words.subarray(trianglesAt + 2, trianglesAt + 18)]).toEqual(new Array(16).fill(NO_CHART));
  expect(words.subarray(words[1]!, words[2]!)).toEqual(charts);
  expect(words.subarray(words[2]!, words[7]!)).toEqual(cells);
});

test("unknown, duplicate and mismatched packs fail before replacing resident resources", () => {
  const recorded = device(), light = new BakedLight(recorded.gpu), source = bake(), a = handle("dev-a", 0);
  light.load(source, [a]);
  const atlas = light.atlases, table = light.table, buffers = recorded.buffers.length, uploads = recorded.textureWrites;
  expect(() => light.load(source, [a, handle("dev-missing", 1)])).toThrow("no baked room");
  expect(() => light.load(source, [a, handle("dev-a", 1)])).toThrow("duplicate pack dev-a");
  expect(() => light.load(source, [handle("dev-b", 1, 1)])).toThrow("world holds 1");
  const ambiguous = bake();
  ambiguous.json.rooms[2]!.pack = "dev-a";
  expect(() => light.load(ambiguous, [a])).toThrow("duplicate room pack dev-a");
  expect(light.atlases).toBe(atlas);
  expect(light.table).toBe(table);
  expect(recorded.buffers).toHaveLength(buffers);
  expect(recorded.textureWrites).toBe(uploads);
});

test("oversized patches split both job counts and word ranges within native buffer and dispatch limits", () => {
  const recorded = device({ maxBufferSize: 160, maxStorageBufferBindingSize: 128, maxComputeWorkgroupsPerDimension: 2 });
  const light = new BakedLight(recorded.gpu), source = bake(true, { width: 64, height: 1 });
  const runs = [
    { at: 8, data: Uint32Array.from({ length: 150 }, (_, i) => 0x80000000 + i) },
    { at: 180, data: new Uint32Array([0x01020304]) },
    { at: 200, data: new Uint32Array([0xfedcba98, 0xffffffff]) },
  ];
  source.patches!.push(readBakePatch(writeBakePatch(runs).buffer, "large"));
  light.load(source, [handle("dev-a", 0)]);
  expect(recorded.submissions).toBeGreaterThan(1);
  for (const { x, y, words, buffer } of recorded.dispatches) {
    expect(x).toBeLessThanOrEqual(2);
    expect(y).toBeLessThanOrEqual(2);
    expect(words.byteLength).toBeLessThanOrEqual(128);
    expect(buffer.destroyed).toBe(true);
  }
  const pixels = recorded.textureRecords.at(-1)!.words;
  for (const { at, data } of runs) data.forEach((word, i) => expect(pixels.get(at + i)).toBe(word));
  expect(source.patches).toHaveLength(0);
});

test("patch decoding rejects invalid prefixes and source or target ranges before GPU use", () => {
  const bytes = writeBakePatch([{ at: 8, data: new Uint32Array([0x87654321, 0xffffffff]) }]);
  expect(() => readBakePatch(bytes.buffer.slice(0, 20), "short")).toThrow("truncated");
  expect(() => readBakePatch(bytes.buffer.slice(0, -1), "unaligned")).toThrow("truncated");
  for (const [word, value, message] of [
    [0, 0, "not a bake patch"],
    [1, 999, "version"],
    [2, 999, "jobs"],
    [3, 1, "length"],
    [6, 0xffffffff, "word range"],
    [8, 7, "word range"],
    [7, 999, "word range"],
  ] as const) {
    const corrupted = bytes.slice();
    new DataView(corrupted.buffer).setUint32(word * 4, value, true);
    expect(() => readBakePatch(corrupted.buffer, "corrupt")).toThrow(message);
  }
});
