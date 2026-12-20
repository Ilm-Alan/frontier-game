// The station's baked light: the file build/bake writes and the engine reads.
//
// Every static surface of the station lies in a chart: a plane its triangles share (to a few degrees), with two unit
// axes û, v̂ in it. A pack triangle names its chart (`triangleCharts`, one u32 per triangle of each room's pack, rooms
// in ZONE_ROOMS order; NO_CHART for glass and emitters, which take no baked light). A point P (station space) on a
// chart has chart coordinates (s, t) = (P·û, P·v̂) in metres, and lies at light texel (s × su + ou, t × sv + ov)
// (texel units: texel x covers [x, x + 1)). A chart thinner than a texel along an axis has su (or sv) 0 there: one
// texel across, read at its middle.
//
// The light atlas holds, a texel each, in the engine's shading units (a diffuse surface shows albedo × the value):
// - `indirect` (rgb9e5): every bounce of the sun and the lamps, and Earth's light through the windows;
// - `direction` (rgba8unorm): xyz the light's (lamps' and bounce's) mean direction toward where it comes from times
// its directionality, as 0.5 + 0.5 × d; w the half-Lambert of the chart's own normal against d, (N·d + 0.5) / 1.5,
// so a normal-mapped normal N' takes the texel's light × (N'·d + 0.5) / (1.5 w);
// - `lightKey` (r8unorm): the look's key where the texel stands over BAKE_KEY_SCALE (the sun's colour there is linear
// SUN_COLOR × 2.2 × key, lighting.ts `lightingOf`).
//
// The sun's visibility (the disc, SUN_TAN, over each texel; raw: the painted ramp is applied at runtime, after the
// live casters) lives only where it varies. A chart the sun reaches has a grid of cells from (s0, t0), `cell` metres a
// side, `cellsU` × `cellsV`, the first at `firstCell` in `sunCells` (row by row along u; firstCell −1: no sun on the
// chart, nor anywhere outside its grid). A cell is SUN_SHADE, SUN_LIT, or the index of its tile in `sun` (r8unorm):
// SUN_TILE texels a side across the cell, inside one texel of padding all round holding the visibility just past the
// cell, so a bilinear read inside the cell never needs the next cell's tile. Tiles lie one after another, tile t's
// SUN_SIDE² bytes (row by row) from byte t × SUN_TILE_BYTES: the sun has no atlas shape, so it grows a tile at a time
// and only the lightmap target's tile index (SUN_TILES_MAX) bounds it.
// `lampRecords`: each baked lamp in station space, LAMP_RECORD_FLOATS floats laid out as the first four vec4 of
// light-local.ts `LocalLight` (position, reach; colour, radius; axis, wrap; normal, cone); only the compatibility
// renderer reads them.
//
// The probes are ProbeVolume's (gi.ts) grid, already settled: the slot of each grid point, each probe's record
// (offset from its grid point, buried score) and its octahedral maps' interiors (gi-common.ts IRRADIANCE² texels of
// rgb float16, the cosine-weighted mean radiance about each texel's direction, every light but the sun's direct one;
// DISTANCE² texels of rg float16, the mean and mean square hit distance), in slot order.
//
// A room's map (`roomMaps`; build/bake/room-map.ts makes it, room-map.ts reads it): the room's detail about each
// direction from a point inside it, an octahedral map of ROOM_MAP.levels levels (the first ROOM_MAP.size texels a
// side, each half the last; rgb9e5, level after level, row by row), one a room or link of the probes' boxes; its
// record (`roomMapRecords`, ROOM_MAP_RECORD_FLOATS floats) is the point it was taken at and its box's least and
// greatest corners.

const BAKE_MAGIC = 0x314b4246; // "FBK1"
export const BAKE_VERSION = 4;
export const NO_CHART = 0xffffffff;
/** No probe at a grid point. */
export const NO_PROBE = 0xffffffff;
/** Floats a chart: û (3), v̂ (3), su, ou, sv, ov, firstCell, cellsU, cellsV, cell, s0, t0. */
export const CHART_FLOATS = 16;
/** Sun texels a side of a sun cell's tile (padding not counted), and the cells' two kinds without one. */
export const SUN_TILE = 64;
export const SUN_SHADE = 0xffffffff;
export const SUN_LIT = 0xfffffffe;
/** A tile's texels a side, its bytes and its words in the packed stream (`sun`, tiles one after another). */
export const SUN_SIDE = SUN_TILE + 2;
export const SUN_TILE_BYTES = SUN_SIDE * SUN_SIDE;
export const SUN_TILE_WORDS = SUN_TILE_BYTES / 4;
/**
 * The most tiles a bake holds: the lightmap target names a tile in sixteen bits, with the last three values taken
 * (baked.ts BAKED_NONE, BAKED_LIT, BAKED_LIVE), about 285 MB of tiles.
 */
export const SUN_TILES_MAX = 0xfffd;
/** Words a light texel takes in the packed stream: lampLight, indirect, direction, lightKey. */
export const LIGHT_WORDS = 4;
/**
 * Words before the packed stream's light texels: light width/height, sun tiles, the rooms' maps, light stride,
 * encoding, sun offset, the maps' offset (0 without any).
 */
export const PACKED_HEADER = 8;
/** A room's map: its first level's texels a side and its levels (the last holds no detail: all ones). */
export const ROOM_MAP = { size: 128, levels: 6 } as const;
/** Words a room's map takes in the packed stream: its levels, one after another. */
export const ROOM_MAP_WORDS = Array.from({ length: ROOM_MAP.levels }, (_, level) => (ROOM_MAP.size >> level) ** 2).reduce((sum, texels) => sum + texels, 0);
/** Floats a room map's record: where it was taken (3), its box's least corner (3) and greatest (3). */
export const ROOM_MAP_RECORD_FLOATS = 9;

/**
 * A room map's levels from the room's light about each of its texels' directions (through the level's lobe) and the
 * cosine-weighted mean about the same direction (both ROOM_MAP_WORDS rgb, level after level): the light over the mean,
 * the detail a surface's own light about its mirror direction is multiplied by. A direction darker than a twentieth of
 * the map's own mean is told against that (a black corner shows no detail, not a blaze), none stands more than sixteen
 * times over its mean (a lamp's face in a mirror, without a speck), and the last level is 1: the mean itself. A
 * station's bake holds the detail; a cabin's holds each fitting's light and mean apart, and divides their sums under
 * its mood (cabin-light.ts).
 */
export function roomMapDetail(light: Float32Array, mean: Float32Array): Float32Array {
  const last = ROOM_MAP_WORDS - (ROOM_MAP.size >> (ROOM_MAP.levels - 1)) ** 2;
  let level = 0;
  for (let i = last; i < ROOM_MAP_WORDS; i++) level += 0.2126 * mean[i * 3]! + 0.7152 * mean[i * 3 + 1]! + 0.0722 * mean[i * 3 + 2]!;
  const floor = (0.05 * level) / (ROOM_MAP_WORDS - last) + 1e-6;
  const detail = new Float32Array(ROOM_MAP_WORDS * 3);
  for (let v = 0; v < last * 3; v++) detail[v] = Math.min(light[v]! / Math.max(mean[v]!, floor), 16);
  detail.fill(1, last * 3);
  return detail;
}

/**
 * How the GPU holds a bake's light, sun and rooms' maps: one stream of words (the header, then each light texel's
 * `lightWords`, then each sun tile's SUN_TILE_WORDS, then each of `maps` rooms' ROOM_MAP_WORDS), cut into rows of
 * `width` and paged across array layers of at most `most`² texels, so memory follows the content: the stream grows a
 * page at a time and a device's own limits (`most`, its array layers) are the only ceiling. Rows and layers are
 * balanced; callers throw where `layers` exceeds the device's.
 */
export function packedLayout(light: { width: number; height: number }, tiles: number, lightWords: number, most: number, maps: number) {
  const sunAt = PACKED_HEADER + light.width * light.height * lightWords;
  const mapsAt = sunAt + tiles * SUN_TILE_WORDS;
  const words = mapsAt + maps * ROOM_MAP_WORDS;
  const width = Math.min(most, Math.max(light.width, PACKED_HEADER));
  const rows = Math.ceil(words / width), layers = Math.ceil(rows / most);
  return { words, sunAt, mapsAt, width, height: Math.ceil(rows / layers), layers };
}
export const LAMP_RECORD_FLOATS = 16;
/** `lightKey` holds the key over this. */
export const BAKE_KEY_SCALE = 2;

const BAKE_SECTIONS = [
  "triangleCharts", "charts", "lampRecords", "lampLight", "indirect", "direction", "lightKey", "sunCells", "sun",
  "probeSlots", "probeRecords", "probeIrradiance", "probeDistance", "roomMapRecords", "roomMaps",
] as const;
type BakeSection = (typeof BAKE_SECTIONS)[number];

export interface BakeJson {
  version: number;
  /**
 * Each room's pack and its triangle count, in ZONE_ROOMS order: `triangleCharts` holds each one's in turn. A
   * station room's `sun` is the direction (room axes) its light was baked by: its station's (view/sky.ts `zoneSky`).
   */
  rooms: { pack: string; triangles: number; sun?: readonly [number, number, number] }[];
  charts: number;
  lamps: number;
  light: { width: number; height: number };
  sun: { tiles: number };
  probes: { origin: [number, number, number]; spacing: number; counts: [number, number, number]; active: number };
  sections: Record<BakeSection, { offset: number; bytes: number }>;
  /** Compact GPU patches per room/group pack; the metadata keeps the original global atlas coordinates. */
  parts?: Record<string, string[]>;
  /** Exact probe map interiors for each pack, including every interpolation neighbour it can sample. */
  probeParts?: Record<string, string[]>;
  /** What the bake took (seconds by stage) and holds, for the build's report. */
  stats: Record<string, number>;
}

export interface Bake {
  readonly json: BakeJson;
  readonly triangleCharts: Uint32Array;
  readonly charts: Float32Array;
  readonly lampRecords: Float32Array;
  readonly lampLight: Uint32Array;
  readonly indirect: Uint32Array;
  readonly direction: Uint8Array;
  readonly lightKey: Uint8Array;
  readonly sunCells: Uint32Array;
  readonly sun: Uint8Array;
  readonly probeSlots: Uint32Array;
  readonly probeRecords: Float32Array;
  readonly probeIrradiance: Uint16Array;
  readonly probeDistance: Uint16Array;
  readonly roomMapRecords: Float32Array;
  readonly roomMaps: Uint32Array;
  /** Changes after a probe part is integrated; the JSON and global slots/records remain immutable. */
  probeRevision?: number;
  /** Newly fetched sparse GPU pixels, consumed by BakedLight.load. */
  patches?: BakePatch[];
}

/** Throws where `tiles` sun tiles cannot be named by the lightmap target (the bake needs a larger tile index, not fewer tiles). */
export function checkSunTiles(tiles: number, what: string): void {
  if (tiles > SUN_TILES_MAX) throw new Error(`${what}: ${tiles} sun tiles overflow the ${SUN_TILES_MAX} the lightmap target can name`);
}

/** Reads a bake into its header and zero-copy views of its sections. */
export function readBake(buffer: ArrayBuffer, url: string): Bake {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== BAKE_MAGIC) throw new Error(`${url}: not a bake`);
  const length = view.getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as BakeJson;
  if (json.version !== BAKE_VERSION) throw new Error(`${url}: bake version ${json.version}, engine reads ${BAKE_VERSION}`);
  checkSunTiles(json.sun.tiles, url);
  const head = Math.ceil((8 + length) / 16) * 16;
  const section = <T>(name: BakeSection, make: new (buffer: ArrayBuffer, offset: number, length: number) => T, bytesPer: number) =>
    new make(buffer, head + json.sections[name].offset, json.sections[name].bytes / bytesPer);
  if (json.probeParts && (json.sections.probeIrradiance.bytes || json.sections.probeDistance.bytes))
    throw new Error(`${url}: streamed probe values must not be embedded in metadata`);
  return {
    json,
    patches: [],
    probeRevision: 0,
    triangleCharts: section("triangleCharts", Uint32Array, 4),
    charts: section("charts", Float32Array, 4),
    lampRecords: section("lampRecords", Float32Array, 4),
    lampLight: section("lampLight", Uint32Array, 4),
    indirect: section("indirect", Uint32Array, 4),
    direction: section("direction", Uint8Array, 1),
    lightKey: section("lightKey", Uint8Array, 1),
    sunCells: section("sunCells", Uint32Array, 4),
    sun: section("sun", Uint8Array, 1),
    probeSlots: section("probeSlots", Uint32Array, 4),
    probeRecords: section("probeRecords", Float32Array, 4),
    probeIrradiance: json.probeParts ? new Uint16Array(json.probes.active * PROBE_IRRADIANCE_VALUES) : section("probeIrradiance", Uint16Array, 2),
    probeDistance: json.probeParts ? new Uint16Array(json.probes.active * PROBE_DISTANCE_VALUES) : section("probeDistance", Uint16Array, 2),
    roomMapRecords: section("roomMapRecords", Float32Array, 4),
    roomMaps: section("roomMaps", Uint32Array, 4),
  };
}

/** Releases GPU-only pixels while retaining independent CPU tables for streamed remapping and lamps/probes. */
export function releaseBakeUpload(bake: Bake): void {
  if (!bake.lampLight.byteLength) return;
  const uploaded = new Set<ArrayBuffer>();
  for (const name of ["lampLight", "indirect", "direction", "lightKey", "sun", "roomMaps"] as const) {
    const buffer = bake[name].buffer;
    if (buffer instanceof ArrayBuffer && buffer.byteLength) uploaded.add(buffer);
  }
  for (const name of ["triangleCharts", "charts", "sunCells", "lampRecords", "probeSlots", "probeRecords", "probeIrradiance", "probeDistance", "roomMapRecords"] as const) {
    if (uploaded.has(bake[name].buffer as ArrayBuffer)) Object.assign(bake, { [name]: bake[name].slice() });
  }
  const buffers = [...uploaded];
  structuredClone(buffers, { transfer: buffers });
}

/** Packs `json` and the sections (16-byte aligned, BAKE_SECTIONS order) into a bake file. */
export function writeBake(json: Omit<BakeJson, "sections">, sections: Record<BakeSection, ArrayBufferView>): Uint8Array<ArrayBuffer> {
  checkSunTiles(json.sun.tiles, "bake");
  const placed = {} as BakeJson["sections"];
  let offset = 0;
  for (const name of BAKE_SECTIONS) {
    offset = Math.ceil(offset / 16) * 16;
    placed[name] = { offset, bytes: sections[name].byteLength };
    offset += sections[name].byteLength;
  }
  const text = new TextEncoder().encode(JSON.stringify({ ...json, sections: placed }));
  const head = Math.ceil((8 + text.length) / 16) * 16;
  const bytes = new Uint8Array(head + offset);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, BAKE_MAGIC, true);
  view.setUint32(4, text.length, true);
  bytes.set(text, 8);
  for (const name of BAKE_SECTIONS) {
    const s = sections[name];
    bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), head + placed[name].offset);
  }
  return bytes;
}

const PATCH_MAGIC = 0x31504246; // "FBP1"
const PATCH_VERSION = 1;

/** Header [jobs, longest run, 0, 0], then jobs [target word, words, absolute source word, 0], then data. */
export type BakePatch = { words: Uint32Array };

/** Packs exact global packed-atlas word ranges without changing their coordinates or values. */
export function writeBakePatch(runs: readonly { at: number; data: Uint32Array }[]): Uint8Array<ArrayBuffer> {
  let length = 4 + runs.length * 4, longest = 0;
  for (const { at, data } of runs) {
    if (!Number.isSafeInteger(at) || at < 0 || at > 0xffffffff || at + data.length > 0x100000000)
      throw new Error("bake patch: target word range exceeds u32");
    length += data.length;
    longest = Math.max(longest, data.length);
  }
  if (length > 0xffffffff) throw new Error("bake patch: source word range exceeds u32");
  const bytes = new Uint8Array(8 + length * 4), prefix = new DataView(bytes.buffer, 0, 8);
  prefix.setUint32(0, PATCH_MAGIC, true);
  prefix.setUint32(4, PATCH_VERSION, true);
  const words = new Uint32Array(bytes.buffer, 8);
  words.set([runs.length, longest, 0, 0]);
  let source = 4 + runs.length * 4;
  for (let i = 0; i < runs.length; i++) {
    const { at, data } = runs[i]!;
    words.set([at, data.length, source, 0], 4 + i * 4);
    words.set(data, source);
    source += data.length;
  }
  return bytes;
}

/** Reads zero-copy patch words, rejecting truncated jobs/data before they reach the GPU. */
export function readBakePatch(buffer: ArrayBuffer, url: string): BakePatch {
  if (buffer.byteLength < 24 || buffer.byteLength % 4) throw new Error(`${url}: truncated bake patch`);
  const prefix = new DataView(buffer, 0, 8);
  if (prefix.getUint32(0, true) !== PATCH_MAGIC) throw new Error(`${url}: not a bake patch`);
  if (prefix.getUint32(4, true) !== PATCH_VERSION) throw new Error(`${url}: unsupported bake patch version`);
  const words = new Uint32Array(buffer, 8), jobs = words[0]!;
  let source = 4 + jobs * 4, longest = 0;
  if (source > words.length) throw new Error(`${url}: truncated bake patch jobs`);
  for (let i = 0; i < jobs; i++) {
    const job = 4 + i * 4, count = words[job + 1]!;
    if (words[job + 2] !== source || source + count > words.length || words[job]! + count > 0x100000000)
      throw new Error(`${url}: invalid bake patch word range`);
    source += count;
    longest = Math.max(longest, count);
  }
  if (source !== words.length || longest !== words[1]) throw new Error(`${url}: invalid bake patch length`);
  return { words };
}

const PROBE_PART_MAGIC = 0x31524246; // "FBR1": separate from the unchanged FBP1 GPU target-word ABI.
const PROBE_PART_VERSION = 2;
export const PROBE_IRRADIANCE_VALUES = 8 * 8 * 3;
export const PROBE_DISTANCE_VALUES = 12 * 12 * 2;
export const PROBE_PART_BYTES = 4 + (PROBE_IRRADIANCE_VALUES + PROBE_DISTANCE_VALUES) * 2;

/** Header [magic, version, count, 0], sorted slots, then low/high byte planes of irradiance followed by distance half words. */
export function writeBakeProbePart(slots: Uint32Array, irradiance: Uint16Array, distance: Uint16Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16 + slots.length * PROBE_PART_BYTES);
  new Uint32Array(bytes.buffer, 0, 4).set([PROBE_PART_MAGIC, PROBE_PART_VERSION, slots.length, 0]);
  new Uint32Array(bytes.buffer, 16, slots.length).set(slots);
  const values = slots.length * (PROBE_IRRADIANCE_VALUES + PROBE_DISTANCE_VALUES);
  const data = bytes.subarray(16 + slots.length * 4);
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if ((i && slot <= slots[i - 1]!) || (slot + 1) * PROBE_IRRADIANCE_VALUES > irradiance.length || (slot + 1) * PROBE_DISTANCE_VALUES > distance.length)
      throw new Error("bake: invalid probe part slots");
    for (let j = 0; j < PROBE_IRRADIANCE_VALUES; j++) {
      const at = i * PROBE_IRRADIANCE_VALUES + j, value = irradiance[slot * PROBE_IRRADIANCE_VALUES + j]!;
      data[at] = value; data[values + at] = value >>> 8;
    }
    for (let j = 0; j < PROBE_DISTANCE_VALUES; j++) {
      const at = slots.length * PROBE_IRRADIANCE_VALUES + i * PROBE_DISTANCE_VALUES + j, value = distance[slot * PROBE_DISTANCE_VALUES + j]!;
      data[at] = value; data[values + at] = value >>> 8;
    }
  }
  return bytes;
}

/** Validates the complete chunk before copying; no view of the fetched buffer survives integration. */
export function applyBakeProbePart(bake: Bake, buffer: ArrayBuffer, url: string): void {
  if (buffer.byteLength < 16) throw new Error(`${url}: truncated bake probe part`);
  const header = new DataView(buffer, 0, 16), count = header.getUint32(8, true);
  if (header.getUint32(0, true) !== PROBE_PART_MAGIC || header.getUint32(4, true) !== PROBE_PART_VERSION || header.getUint32(12, true) !== 0)
    throw new Error(`${url}: invalid bake probe part header`);
  if (buffer.byteLength !== 16 + count * PROBE_PART_BYTES) throw new Error(`${url}: invalid bake probe part length`);
  const slots = new Uint32Array(buffer, 16, count);
  const active = bake.json.probes.active;
  if (bake.probeIrradiance.length !== active * PROBE_IRRADIANCE_VALUES || bake.probeDistance.length !== active * PROBE_DISTANCE_VALUES)
    throw new Error(`${url}: invalid destination probe tables`);
  for (let i = 0; i < count; i++)
    if (slots[i]! >= active || (i && slots[i]! <= slots[i - 1]!)) throw new Error(`${url}: invalid bake probe part slot`);
  const values = count * (PROBE_IRRADIANCE_VALUES + PROBE_DISTANCE_VALUES);
  const data = new Uint8Array(buffer, 16 + count * 4);
  for (let i = 0; i < count; i++) {
    const slot = slots[i]!;
    for (let j = 0; j < PROBE_IRRADIANCE_VALUES; j++) {
      const at = i * PROBE_IRRADIANCE_VALUES + j;
      bake.probeIrradiance[slot * PROBE_IRRADIANCE_VALUES + j] = data[at]! | data[values + at]! << 8;
    }
    for (let j = 0; j < PROBE_DISTANCE_VALUES; j++) {
      const at = count * PROBE_IRRADIANCE_VALUES + i * PROBE_DISTANCE_VALUES + j;
      bake.probeDistance[slot * PROBE_DISTANCE_VALUES + j] = data[at]! | data[values + at]! << 8;
    }
  }
  if (count) bake.probeRevision = (bake.probeRevision ?? 0) + 1;
}
