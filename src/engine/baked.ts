// The baked light on the GPU: the station's from its file (bake-format.ts, `BakedLight`), the cabin's laid from its
// rooms' bakes as it is placed (cabin-light.ts). The chart table (each placement's pool triangles'
// charts, the charts, the sun's cells) and the atlases: the light atlas's lamps, bounce, direction and key, and the sun
// atlas's tiles. The material pass finds a baked instance's
// texels by its placement and triangle (`bakedTexels`, into the G-buffer's lightmap target); the lighting pass reads
// the atlases there.
import { CHART_FLOATS, LIGHT_WORDS, NO_CHART, PACKED_HEADER, packedLayout, releaseBakeUpload, ROOM_MAP_RECORD_FLOATS, SUN_LIT, SUN_SHADE, SUN_SIDE, SUN_TILE, SUN_TILE_BYTES, type Bake, type BakePatch } from "./bake-format";
import { wgsl } from "./shader";
import type { PackHandle } from "./world";
import type { Mat4 } from "./math";

/**
 * `table`'s layout. The header: the placements, where the charts and the sun's cells start, the light atlas's size, two
 * words unused, and where the transform lies. Then each placement (a pack placed once: the station's rooms are one, the
 * cabin's home and each decor piece one each), BAKED_PLACEMENT_WORDS: the first pool triangle it covers and the end,
 * where its triangles' charts start, its first chart. Its instances name it (`Instance.params.y`, world.ts
 * `setBaked`), so a pack placed twice reads two sets of charts.
 */
export const BAKED_HEADER_WORDS = 8;
export const BAKED_PLACEMENT_WORDS = 4;
/** A lightmap target channel pair without a texel: (light) not baked; (sun) in the shade. */
export const BAKED_NONE = 0xffff;
/** The sun channels of a point its sun wholly reaches (a SUN_LIT cell). */
export const BAKED_LIT = 0xfffe;
/** The sun channel (z) of a point whose sun is not baked: it is lit live (the cabin's, which turns with the ship). */
export const BAKED_LIVE = 0xfffd;
/** A chart's first sun cell (bake-format.ts: −1 for none) when its sun is live (BAKED_LIVE). */
export const BAKED_LIVE_CELL = -2;

/**
 * The material pass's lookup: `bakedTexels(instance, tri, P)`, where pool triangle `tri` of `instance` at P reads the
 * bake: its light texel's uv in the light atlas (x, y), as unorm16, and its sun's tile (z) and the point in it (w: a
 * byte each way, in quarter texels of the SUN_TILE across the cell, so lighting.ts adds the padding texel and takes
 * the texel's middle); BAKED_NONE where it is not baked (x) or in the sun's shade (z), BAKED_LIT (z) where the sun
 * wholly reaches it, BAKED_LIVE (z) where the sun is not baked, w then the share of its light still the live path's
 * (unorm16: the instance's params.z, world.ts setBaked). Reads the consumer's `bakedTable` (`array<u32>`).
 */
export const bakedTexelsModule = wgsl("baked texels", /* wgsl */ `
const BAKED_HEADER = ${BAKED_HEADER_WORDS}u;
const INSTANCE_BAKED = 2u;

fn bakedFloat(at: u32) -> f32 { return bitcast<f32>(bakedTable[at]); }

/** A uv as unorm16, short of the special values. */
fn bakedUnorm(uv: vec2f) -> vec2u { return min(vec2u(round(clamp(uv, vec2f(0.0), vec2f(1.0)) * 65535.0)), vec2u(${BAKED_LIVE - 1}u)); }

fn bakedTexels(instance: Instance, tri: u32, worldP: vec3f) -> vec4u {
  let none = vec4u(${BAKED_NONE}u);
  // A baked instance's params.y is its placement (world.ts setBaked; unskinned, so no posed vertices there).
  let placement = instance.params.y;
  if ((instance.params.x & INSTANCE_BAKED) == 0u || placement >= bakedTable[0]) { return none; }
  let p = BAKED_HEADER + placement * ${BAKED_PLACEMENT_WORDS}u;
  let lo = bakedTable[p];
  if (tri < lo || tri >= bakedTable[p + 1u]) { return none; }
  let chart = bakedTable[bakedTable[p + 2u] + tri - lo];
  if (chart == ${NO_CHART}u) { return none; }
  let at = bakedTable[1] + (bakedTable[p + 3u] + chart) * ${CHART_FLOATS}u;
  var P = worldP;
  let transform = bakedTable[7];
  if (transform != 0u) {
    let toLocal = mat4x4f(
      vec4f(bakedFloat(transform), bakedFloat(transform + 1u), bakedFloat(transform + 2u), bakedFloat(transform + 3u)),
      vec4f(bakedFloat(transform + 4u), bakedFloat(transform + 5u), bakedFloat(transform + 6u), bakedFloat(transform + 7u)),
      vec4f(bakedFloat(transform + 8u), bakedFloat(transform + 9u), bakedFloat(transform + 10u), bakedFloat(transform + 11u)),
      vec4f(bakedFloat(transform + 12u), bakedFloat(transform + 13u), bakedFloat(transform + 14u), bakedFloat(transform + 15u)));
    P = (toLocal * vec4f(worldP, 1.0)).xyz;
  }
  let st = vec2f(dot(P, vec3f(bakedFloat(at), bakedFloat(at + 1u), bakedFloat(at + 2u))), dot(P, vec3f(bakedFloat(at + 3u), bakedFloat(at + 4u), bakedFloat(at + 5u))));
  let light = st * vec2f(bakedFloat(at + 6u), bakedFloat(at + 8u)) + vec2f(bakedFloat(at + 7u), bakedFloat(at + 9u));
  let texels = bakedUnorm(light / vec2f(f32(bakedTable[3]), f32(bakedTable[4])));
  // The sun's cell: none outside the chart's grid (or without one) is in the shade.
  let first = bakedFloat(at + 10u);
  if (first == ${BAKED_LIVE_CELL}.0) { return vec4u(texels, ${BAKED_LIVE}u, instance.params.z); }
  let cells = vec2f(bakedFloat(at + 11u), bakedFloat(at + 12u));
  let c = (st - vec2f(bakedFloat(at + 14u), bakedFloat(at + 15u))) / bakedFloat(at + 13u);
  if (first < 0.0 || any(c < vec2f(0.0)) || any(c >= cells)) { return vec4u(texels, none.zw); }
  let cell = vec2u(c);
  let kind = bakedTable[bakedTable[2] + u32(first) + cell.y * u32(cells.x) + cell.x];
  if (kind == ${SUN_SHADE}u) { return vec4u(texels, none.zw); }
  if (kind == ${SUN_LIT}u) { return vec4u(texels, vec2u(${BAKED_LIT}u)); }
  // Its tile's index (below SUN_TILES_MAX: bake-format.ts) and where in it the point lies, in quarter texels a byte each way.
  let inTile = min(vec2u(fract(c) * ${SUN_TILE * 4}.0), vec2u(${SUN_TILE * 4 - 1}u));
  return vec4u(texels, kind, inTile.x | (inTile.y << 8u));
}
`);

/** One core-format sampled binding, including every light and sun atlas texel and the rooms' maps. */
export interface BakedAtlases { packed: GPUTexture }

// A linear word stream (bake-format.ts packedLayout), paged across array layers of at most 8192² texels. Header:
// light width/height, sun tiles, rooms' maps, light stride, encoding (0: RGB9E5), sun offset, maps' offset.
const PACKED_PAGE = 8192;
/**
 * The packed atlas's texture for a light atlas `light` texels, `tiles` sun tiles and `maps` rooms' maps; `streamed`:
 * patched in place (baked.ts applyPatch).
 */
export function packedTexture(device: GPUDevice, light: [number, number], tiles: number, streamed = false, maps = 0): GPUTexture {
  const layout = packedLayout({ width: light[0], height: light[1] }, tiles, LIGHT_WORDS,
    Math.min(PACKED_PAGE, device.limits.maxTextureDimension2D), maps);
  if (layout.layers > device.limits.maxTextureArrayLayers)
    throw new Error(`bake: the packed atlas (${layout.words} words) needs ${layout.layers} layers, the device holds ${device.limits.maxTextureArrayLayers}`);
  return device.createTexture({
    label: "packed baked light", size: [layout.width, layout.height, layout.layers], format: "r32uint",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (streamed ? GPUTextureUsage.STORAGE_BINDING : 0),
  });
}

/** The packed atlas's header (above). */
export function packedHeader(light: [number, number], tiles: number, maps = 0): Uint32Array {
  const sunAt = PACKED_HEADER + light[0] * light[1] * LIGHT_WORDS;
  return new Uint32Array([light[0], light[1], tiles, maps, LIGHT_WORDS, 0, sunAt, maps ? sunAt + tiles * (SUN_TILE_BYTES / 4) : 0]);
}

/** Reads `bakedTex`, retaining native RGB9E5 precision and bilinear clamp filtering. */
export const bakedLightingModule = wgsl("packed baked lighting", /* wgsl */ `
struct BakedAddress { width: u32, height: u32 }
fn bakedAddress() -> BakedAddress {
  let size = textureDimensions(bakedTex);
  return BakedAddress(size.x, size.y);
}
fn bakedWord(at: u32, address: BakedAddress) -> u32 {
  let row = at / address.width;
  let layer = row / address.height;
  return textureLoad(bakedTex, vec2i(i32(at - row * address.width), i32(row - layer * address.height)), i32(layer), 0).r;
}
/** A word of the stream's header (bake-format.ts PACKED_HEADER: the first row's first words, whatever the stream's size). */
fn bakedHeader(at: u32) -> u32 { return textureLoad(bakedTex, vec2i(i32(at), 0), 0, 0).r; }
fn bakedRgb9e5(word: u32) -> vec3f {
  return vec3f(f32(word & 511u), f32((word >> 9u) & 511u), f32((word >> 18u) & 511u)) * exp2(f32(word >> 27u) - 24.0);
}
struct BakedSample { lamps: vec3f, indirect: vec3f, direction: vec4f }
struct BakedLightLayout { address: BakedAddress, size: vec2u, stride: u32 }
fn bakedLightLayout() -> BakedLightLayout {
  let address = bakedAddress();
  return BakedLightLayout(address, vec2u(bakedHeader(0u), bakedHeader(1u)), bakedHeader(4u));
}
// Clamp the two axes once, then share their row/column addresses between all four taps.
struct BakedFootprint { texels: vec4u, fraction: vec2f }
fn bakedFootprint(uv: vec2f, size: vec2u) -> BakedFootprint {
  let point = uv * vec2f(size) - 0.5;
  let p = vec2i(floor(point));
  let lo = vec2u(clamp(p, vec2i(0), vec2i(size) - 1));
  let hi = vec2u(clamp(p + 1, vec2i(0), vec2i(size) - 1));
  let rows = vec2u(lo.y, hi.y) * size.x;
  return BakedFootprint(vec4u(rows.x + lo.x, rows.x + hi.x, rows.y + lo.x, rows.y + hi.x), fract(point));
}
fn bakedAt(at: u32, atlas: BakedLightLayout) -> BakedSample {
  let address = atlas.address;
  return BakedSample(bakedRgb9e5(bakedWord(at, address)), bakedRgb9e5(bakedWord(at + 1u, address)),
    unpack4x8unorm(bakedWord(at + 2u, address)));
}
fn bakedMix(a: BakedSample, b: BakedSample, t: f32) -> BakedSample {
  return BakedSample(mix(a.lamps, b.lamps, t), mix(a.indirect, b.indirect, t), mix(a.direction, b.direction, t));
}
fn sampleBakedLight(uv: vec2f) -> BakedSample {
  let atlas = bakedLightLayout();
  let footprint = bakedFootprint(uv, atlas.size);
  let at = ${PACKED_HEADER}u + footprint.texels * atlas.stride;
  let f = footprint.fraction;
  return bakedMix(bakedMix(bakedAt(at.x, atlas), bakedAt(at.y, atlas), f.x),
    bakedMix(bakedAt(at.z, atlas), bakedAt(at.w, atlas), f.x), f.y);
}
fn bakedKeyAt(at: u32, address: BakedAddress) -> f32 {
  return f32(bakedWord(at, address)) / 255.0;
}
fn sampleBakedKey(uv: vec2f) -> f32 {
  let address = bakedAddress();
  let size = vec2u(bakedHeader(0u), bakedHeader(1u));
  let stride = bakedHeader(4u);
  let footprint = bakedFootprint(uv, size);
  let at = ${PACKED_HEADER}u + footprint.texels * stride + stride - 1u;
  let f = footprint.fraction;
  return mix(mix(bakedKeyAt(at.x, address), bakedKeyAt(at.y, address), f.x),
    mix(bakedKeyAt(at.z, address), bakedKeyAt(at.w, address), f.x), f.y);
}
fn bakedSunAt(tile: u32, texel: vec2u, offset: u32, address: BakedAddress) -> f32 {
  let byte = tile * ${SUN_TILE_BYTES}u + texel.y * ${SUN_SIDE}u + texel.x;
  return f32((bakedWord(offset + byte / 4u, address) >> ((byte % 4u) * 8u)) & 255u) / 255.0;
}
// The sun's visibility in a tile at texels from its padded corner (the material pass keeps it a texel in from every edge).
fn sampleBakedSun(tile: u32, at: vec2f) -> f32 {
  let address = bakedAddress();
  let offset = bakedHeader(6u);
  let point = at - 0.5;
  let lo = vec2u(floor(point));
  let f = fract(point);
  return mix(mix(bakedSunAt(tile, lo, offset, address), bakedSunAt(tile, lo + vec2u(1u, 0u), offset, address), f.x),
    mix(bakedSunAt(tile, lo + vec2u(0u, 1u), offset, address), bakedSunAt(tile, lo + vec2u(1u), offset, address), f.x), f.y);
}
`);

const patchCode = /* wgsl */ `
@group(0) @binding(0) var<storage, read> patchWords: array<u32>;
@group(0) @binding(1) var packed: texture_storage_2d_array<r32uint, write>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.y >= patchWords[0]) { return; }
  let job = 4u + gid.y * 4u;
  if (gid.x >= patchWords[job + 1u]) { return; }
  let at = patchWords[job] + gid.x;
  let size = textureDimensions(packed);
  let page = size.x * size.y;
  let inPage = at % page;
  textureStore(packed, vec2i(i32(inPage % size.x), i32(inPage / size.x)), i32(at / page),
    vec4u(patchWords[patchWords[job + 2u] + gid.x], 0u, 0u, 0u));
}
`;

/** The station's bake (bake-format.ts) on the GPU: its rooms are one placement, every room instance's. */
export class BakedLight {
  /** The table (`BAKED_HEADER_WORDS`): the placement, each pool triangle's chart from the first room's (NO_CHART for what is not baked), the charts, the sun's cells. */
  table: GPUBuffer;
  atlases: BakedAtlases;
  private loaded: Bake | null = null;
  private loadedPacks: { handle: PackHandle; pack: PackHandle["pack"]; id: string; triangleBase: number; triangles: number; from: number }[] = [];
  private space = false;
  private transformAt = 0;
  private patchPipeline: GPUComputePipeline | null = null;

  constructor(private readonly device: GPUDevice) {
    this.table = this.buffer(new Uint32Array(BAKED_HEADER_WORDS));
    this.atlases = this.blankAtlases();
  }

  private blankAtlases(): BakedAtlases {
    const packed = packedTexture(this.device, [1, 1], 0);
    this.device.queue.writeTexture({ texture: packed }, packedHeader([1, 1], 0), {}, [PACKED_HEADER, 1]);
    return { packed };
  }

  /** Gives the bake's table and atlas back for the empty ones a new renderer starts with. True when a bake was resident. */
  unload(): boolean {
    if (!this.loaded) return false;
    this.table.destroy();
    this.atlases.packed.destroy();
    this.table = this.buffer(new Uint32Array(BAKED_HEADER_WORDS));
    this.atlases = this.blankAtlases();
    this.loaded = null;
    this.loadedPacks = [];
    this.space = false;
    return true;
  }

  /**
 * Maps any subset of the bake's rooms over their world packs, in any order. Atlases upload once per bake;
 * pending patches also upload when packs are unchanged. True only when bind resources changed.
   */
  load(bake: Bake, packs: readonly PackHandle[], space = false): boolean {
    let unchanged = this.loaded === bake && this.space === space && this.loadedPacks.length === packs.length;
    for (let i = 0; unchanged && i < packs.length; i++) {
      const handle = packs[i]!, previous = this.loadedPacks[i]!;
      unchanged = previous.handle === handle && previous.pack === handle.pack && previous.id === handle.pack.json.id
        && previous.triangleBase === handle.triangleBase && previous.triangles === handle.pack.json.counts.triangles;
    }
    if (unchanged) {
      this.applyPending(bake);
      return false;
    }
    const { rooms, charts, light, sun } = bake.json;
    const offsets = new Map<string, { from: number; triangles: number }>();
    let from = 0;
    for (const room of rooms) {
      if (offsets.has(room.pack)) throw new Error(`bake: duplicate room pack ${room.pack}`);
      offsets.set(room.pack, { from, triangles: room.triangles });
      from += room.triangles;
    }
    const seen = new Set<string>(), placements: typeof this.loadedPacks = [];
    let lo = packs.length ? Infinity : 0, hi = 0;
    for (const handle of packs) {
      const { id, counts: { triangles } } = handle.pack.json, room = offsets.get(id);
      if (!room) throw new Error(`bake: pack ${id} has no baked room`);
      if (seen.has(id)) throw new Error(`bake: duplicate pack ${id}`);
      if (triangles !== room.triangles)
        throw new Error(`bake: room ${id} has ${room.triangles} triangles, the world holds ${triangles}`);
      seen.add(id);
      placements.push({ handle, pack: handle.pack, id, triangleBase: handle.triangleBase, triangles, from: room.from });
      lo = Math.min(lo, handle.triangleBase);
      hi = Math.max(hi, handle.triangleBase + triangles);
    }
    const trianglesAt = BAKED_HEADER_WORDS + BAKED_PLACEMENT_WORDS, chartsAt = trianglesAt + hi - lo, cellsAt = chartsAt + charts * CHART_FLOATS;
    this.transformAt = space ? cellsAt + bake.sunCells.length : 0;
    const words = new Uint32Array(cellsAt + bake.sunCells.length + (space ? 16 : 0));
    words.set([1, chartsAt, cellsAt, light.width, light.height, 0, 0, this.transformAt, lo, hi, trianglesAt, 0]);
    words.fill(NO_CHART, trianglesAt, chartsAt);
    for (const placement of placements)
      words.set(bake.triangleCharts.subarray(placement.from, placement.from + placement.triangles), trianglesAt + placement.triangleBase - lo);
    words.set(new Uint32Array(bake.charts.buffer, bake.charts.byteOffset, bake.charts.length), chartsAt);
    words.set(bake.sunCells, cellsAt);
    this.table.destroy();
    this.table = this.buffer(words);
    if (this.loaded !== bake) {
      this.atlases.packed.destroy();
      const streamed = bake.json.parts !== undefined, maps = bake.roomMapRecords.length / ROOM_MAP_RECORD_FLOATS;
      const packed = packedTexture(this.device, [light.width, light.height], sun.tiles, streamed, maps);
      const header = packedHeader([light.width, light.height], sun.tiles, maps);
      if (streamed) {
        // New GPU textures are zero-initialized; never materialize an empty global atlas on the CPU.
        this.device.queue.writeTexture({ texture: packed }, header, {}, [PACKED_HEADER, 1]);
      } else {
        const data = new Uint32Array(packed.width * packed.height * packed.depthOrArrayLayers);
        data.set(header);
        const count = light.width * light.height;
        for (let i = 0; i < count; i++) {
          const at = PACKED_HEADER + i * LIGHT_WORDS, d = i * 4;
          data[at] = bake.lampLight[i]!;
          data[at + 1] = bake.indirect[i]!;
          data[at + 2] = bake.direction[d]! | (bake.direction[d + 1]! << 8) | (bake.direction[d + 2]! << 16) | (bake.direction[d + 3]! << 24);
          data[at + 3] = bake.lightKey[i]!;
        }
        const sunAt = header[6]!;
        for (let i = 0; i < bake.sun.length; i++) {
          const at = sunAt + (i >>> 2);
          data[at] = data[at]! | (bake.sun[i]! << ((i & 3) * 8));
        }
        data.set(bake.roomMaps, header[7]!);
        this.device.queue.writeTexture({ texture: packed }, data, { bytesPerRow: packed.width * 4, rowsPerImage: packed.height },
          [packed.width, packed.height, packed.depthOrArrayLayers]);
      }
      this.atlases = { packed };
    }
    this.loaded = bake;
    this.loadedPacks = placements;
    this.space = space;
    this.applyPending(bake);
    releaseBakeUpload(bake);
    return true;
  }

  /** Only sixteen floats change after a camera rebase; charts and atlases stay station-local. */
  setSpaceTransform(matrix: Mat4, enabled: boolean): void {
    if (!this.space) return;
    this.device.queue.writeBuffer(this.table, 0, new Uint32Array([enabled ? 1 : 0]));
    this.device.queue.writeBuffer(this.table, this.transformAt * 4, matrix);
  }

  private applyPending(bake: Bake): void {
    const pending = bake.patches;
    if (!pending?.length) return;
    let applied = 0;
    try {
      for (const patch of pending) {
        this.applyPatch(patch);
        applied++;
      }
    } finally {
      // Queue submission owns the uploaded GPU buffers, not these transport ArrayBuffers.
      pending.splice(0, applied);
    }
  }

  private applyPatch({ words }: BakePatch): void {
    const jobs = words[0]!;
    if (!jobs || !words[1]) return;
    const limits = this.device.limits;
    const groups = Math.min(65535, limits.maxComputeWorkgroupsPerDimension);
    const maxWords = Math.floor(Math.min(128 * 1024 * 1024, limits.maxStorageBufferBindingSize, limits.maxBufferSize) / 4);
    if (words.length <= maxWords && jobs <= groups && words[1]! <= groups * 64) {
      this.submitPatch(words);
      return;
    }
    // Only oversized files need repacking. Split long runs too, keeping each buffer and dispatch core-sized.
    let job = 0, offset = 0;
    while (job < jobs) {
      const runs: { at: number; source: number; count: number }[] = [];
      let length = 4, longest = 0;
      while (job < jobs && runs.length < groups) {
        const at = 4 + job * 4, remaining = words[at + 1]! - offset;
        if (!remaining) { job++; offset = 0; continue; }
        const capacity = maxWords - length - 4;
        if (capacity <= 0) break;
        const count = Math.min(remaining, groups * 64, capacity);
        runs.push({ at: words[at]! + offset, source: words[at + 2]! + offset, count });
        length += 4 + count;
        longest = Math.max(longest, count);
        offset += count;
        if (count === remaining) { job++; offset = 0; }
      }
      if (!runs.length) break;
      const batch = new Uint32Array(length);
      batch.set([runs.length, longest, 0, 0]);
      let source = 4 + runs.length * 4;
      for (let i = 0; i < runs.length; i++) {
        const run = runs[i]!;
        batch.set([run.at, run.count, source, 0], 4 + i * 4);
        batch.set(words.subarray(run.source, run.source + run.count), source);
        source += run.count;
      }
      this.submitPatch(batch);
    }
  }

  private submitPatch(words: Uint32Array): void {
    // load is synchronous so room placement and pixel readiness stay one operation.
    this.patchPipeline ??= this.device.createComputePipeline({
      label: "patch baked light", layout: "auto",
      compute: { module: this.device.createShaderModule({ label: "patch baked light", code: patchCode }) },
    });
    const buffer = this.device.createBuffer({
      label: "baked light patch", size: words.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, words);
    const group = this.device.createBindGroup({
      label: "patch baked light", layout: this.patchPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer } }, { binding: 1, resource: this.atlases.packed.createView({ dimension: "2d-array" }) }],
    });
    const encoder = this.device.createCommandEncoder({ label: "patch baked light" });
    const pass = encoder.beginComputePass({ label: "patch baked light" });
    pass.setPipeline(this.patchPipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(words[1]! / 64), words[0]!);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    buffer.destroy();
  }

  private buffer(words: Uint32Array): GPUBuffer {
    const buffer = this.device.createBuffer({ label: "baked charts", size: words.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buffer, 0, words);
    return buffer;
  }

}
