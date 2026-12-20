// The cabin's light, from each placed room design's build-time bake (cabin-light-format.ts; build/bake/cabin.ts): its
// bare shell lit by its own lamps, one layer a kind of fitting. Placing a cabin lays every room's light into one atlas,
// each layer under the mood's tint for its fittings (shared/interior.ts `fittingTint`), the room's turn folded into its
// charts and its light's directions, and lays the rooms' probes, turned with their rooms, over the cabin's probe grid.
// Nothing is traced here: the shells read their texels (baked.ts), and what is placed in a room (its decor), as what
// moves, is lit live: the probes' light, the live sun and its own clustered lamps. The sun's direct light is never
// baked (BAKED_LIVE): it turns with the ship. A placement that keeps its rooms and mood keeps its atlas and probes, so
// decorating relays nothing.
import { CHART_FLOATS, LIGHT_WORDS, NO_PROBE, PACKED_HEADER, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, roomMapDetail, type Bake, type BakeJson } from "./bake-format";
import { BAKED_HEADER_WORDS, BAKED_LIVE_CELL, BAKED_PLACEMENT_WORDS, packedHeader, packedTexture, type BakedAtlases } from "./baked";
import type { DesignLight } from "./cabin-light-format";
import { gridOver, type ProbeBox } from "./gi";
import { DISTANCE, IRRADIANCE } from "./gi-common";
import type { LightField } from "./light-field";
import { mat4, type Mat4 } from "./math";
import type { Pack } from "./pack";
import type { GpuWorld, Instance, PackHandle } from "./world";
import { fittingTint, type InteriorLighting } from "../shared/interior";

/** A room design placed: its baked light, its parts as the world holds them (core and closures), where it stands. */
export interface CabinRoom {
  light: DesignLight;
  parts: readonly { handle: PackHandle; instances: readonly Instance[] }[];
  world: Mat4;
}
/** A placed piece of decor: its pack and the instances drawn (lit live, never baked). */
export interface CabinPiece { pack: Pack; instances: readonly Instance[] }
/** A cabin: its rooms' boxes (the probes' grid, the lamps' fences), its light field, its lighting, rooms and decor. */
export interface CabinScene {
  boxes: readonly ProbeBox[]; spacing: number; field: LightField; lighting: InteriorLighting;
  rooms: readonly CabinRoom[]; pieces: readonly CabinPiece[];
}

const IRRADIANCE_TEXELS = IRRADIANCE * IRRADIANCE, DISTANCE_TEXELS = DISTANCE * DISTANCE;

const halfBuffer = new DataView(new ArrayBuffer(4));
function fromHalf(h: number): number {
  const e = (h >> 10) & 31, m = h & 1023, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}
function toHalf(v: number): number {
  halfBuffer.setFloat32(0, v);
  const x = halfBuffer.getUint32(0), sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 127 + 15, m = x & 0x7fffff;
  if (e >= 31) return sign | 0x7bff;
  if (e <= 0) return e < -10 ? sign : sign | ((m | 0x800000) >> (14 - e));
  return sign | (e << 10) | (m >> 13);
}

function fromRgb9e5(word: number, out: Float32Array, at: number, scale: readonly number[]): void {
  const k = 2 ** ((word >>> 27) - 24);
  out[at] = out[at]! + (word & 511) * k * scale[0]!;
  out[at + 1] = out[at + 1]! + ((word >>> 9) & 511) * k * scale[1]!;
  out[at + 2] = out[at + 2]! + ((word >>> 18) & 511) * k * scale[2]!;
}
function toRgb9e5(r: number, g: number, b: number): number {
  const most = Math.min(Math.max(r, g, b, 0), 65408);
  if (most <= 0) return 0;
  let e = Math.max(-16, Math.floor(Math.log2(most))) + 16;
  let k = 2 ** (e - 24);
  if (Math.round(most / k) === 512) { e++; k *= 2; }
  const q = (v: number) => Math.min(511, Math.max(0, Math.round(Math.max(v, 0) / k)));
  return q(r) | (q(g) << 9) | (q(b) << 18) | (e << 27);
}

/** The direction (unit) of interior texel (x, y) of an octahedral map `n` texels a side (gi-update.ts texelDirection). */
function texelDirection(x: number, y: number, n: number): [number, number, number] {
  const ex = ((x + 0.5) / n) * 2 - 1, ey = ((y + 0.5) / n) * 2 - 1;
  let dx = ex, dy = ey;
  const dz = 1 - Math.abs(ex) - Math.abs(ey), t = Math.max(-dz, 0);
  dx += dx >= 0 ? -t : t;
  dy += dy >= 0 ? -t : t;
  const l = Math.hypot(dx, dy, dz);
  return [dx / l, dy / l, dz / l];
}
/** The interior texel of an `n`-texel octahedral map holding direction `d` (gi-common.ts giOctEncode). */
function octTexel(d: readonly number[], n: number): number {
  const a = Math.abs(d[0]!) + Math.abs(d[1]!) + Math.abs(d[2]!);
  let px = d[0]! / a, py = d[1]! / a;
  if (d[2]! < 0) [px, py] = [(1 - Math.abs(py)) * (px >= 0 ? 1 : -1), (1 - Math.abs(px)) * (py >= 0 ? 1 : -1)];
  const at = (e: number) => Math.min(n - 1, Math.max(0, Math.floor(((e + 1) / 2) * n)));
  return at(py) * n + at(px);
}

/**
 * A room's light laid out for the cabin: its atlas rows (LIGHT_WORDS a texel), its charts, its probes' tinted
 * irradiance, and its maps (room-map.ts: ROOM_MAP_WORDS each): its layers' light over their mean, under its mood.
 */
interface Laid {
  height: number;
  words: Uint32Array;
  /** Every layer's sum of its probes' irradiance under its tint (float, slot order, the bake's interiors). */
  irradiance: Float32Array;
  maps: Uint32Array;
}

/** `world`'s rotation (3 × 3, column-major) and its inverse as a column-major 4 × 4. */
function frames(world: Mat4): { rotation: number[]; toLocal: Mat4 } {
  return { rotation: [world[0]!, world[1]!, world[2]!, world[4]!, world[5]!, world[6]!, world[8]!, world[9]!, world[10]!], toLocal: mat4.invert(mat4.create(), world) };
}

/** `light`'s layers summed under `lighting`'s tints, its directions turned by `rotation` (each room's own: one design is placed once). */
function lay(light: DesignLight, lighting: InteriorLighting, rotation: readonly number[]): Laid {
  const first = light.layers[0]!.bake, { width, height } = first.json.light, texels = width * height;
  const lamps = new Float32Array(texels * 3), bounce = new Float32Array(texels * 3), direction = new Float32Array(texels * 4), weight = new Float32Array(texels);
  const probes = first.json.probes.active, irradiance = new Float32Array(probes * IRRADIANCE_TEXELS * 3);
  for (const { fitting, color, bake } of light.layers) {
    if (bake.json.light.width !== width || bake.json.light.height !== height) throw new Error("cabin light: a design's layers differ in their atlas");
    const tint = fittingTint(fitting, color, lighting) ?? [1, 1, 1];
    for (let i = 0; i < texels; i++) {
      const at = i * 3, before = lamps[at]! + lamps[at + 1]! + lamps[at + 2]! + bounce[at]! + bounce[at + 1]! + bounce[at + 2]!;
      fromRgb9e5(bake.lampLight[i]!, lamps, at, tint);
      fromRgb9e5(bake.indirect[i]!, bounce, at, tint);
      // The layers' directions, each by the share of the texel's light it brings.
      const share = lamps[at]! + lamps[at + 1]! + lamps[at + 2]! + bounce[at]! + bounce[at + 1]! + bounce[at + 2]! - before;
      if (share <= 0) continue;
      for (let k = 0; k < 4; k++) direction[i * 4 + k] = direction[i * 4 + k]! + share * (bake.direction[i * 4 + k]! / 255);
      weight[i] = weight[i]! + share;
    }
    for (let v = 0; v < irradiance.length; v++) irradiance[v] = irradiance[v]! + fromHalf(bake.probeIrradiance[v]!) * tint[v % 3]!;
  }
  // Each of the design's boxes' maps: every layer's light and mean (a pair of maps a box, build/bake/unit.ts
  // `roomMapsApart`) summed under its tint, then the light over the mean.
  const boxes = first.roomMapRecords.length / ROOM_MAP_RECORD_FLOATS / 2, maps = new Uint32Array(boxes * ROOM_MAP_WORDS);
  for (let b = 0; b < boxes; b++) {
    const sums = [new Float32Array(ROOM_MAP_WORDS * 3), new Float32Array(ROOM_MAP_WORDS * 3)] as const;
    for (const { fitting, color, bake } of light.layers) {
      const tint = fittingTint(fitting, color, lighting) ?? [1, 1, 1];
      sums.forEach((sum, m) => {
        for (let i = 0; i < ROOM_MAP_WORDS; i++) fromRgb9e5(bake.roomMaps[(b * 2 + m) * ROOM_MAP_WORDS + i]!, sum, i * 3, tint);
      });
    }
    const detail = roomMapDetail(sums[0], sums[1]);
    for (let i = 0; i < ROOM_MAP_WORDS; i++) maps[b * ROOM_MAP_WORDS + i] = toRgb9e5(detail[i * 3]!, detail[i * 3 + 1]!, detail[i * 3 + 2]!);
  }
  const words = new Uint32Array(texels * LIGHT_WORDS), R = rotation;
  for (let i = 0; i < texels; i++) {
    const at = i * 3, w = weight[i]!, o = i * LIGHT_WORDS;
    words[o] = toRgb9e5(lamps[at]!, lamps[at + 1]!, lamps[at + 2]!);
    words[o + 1] = toRgb9e5(bounce[at]!, bounce[at + 1]!, bounce[at + 2]!);
    let dir = first.direction[i * 4]! | (first.direction[i * 4 + 1]! << 8) | (first.direction[i * 4 + 2]! << 16) | (first.direction[i * 4 + 3]! << 24);
    if (w > 0) {
      // The mean direction (as 0.5 + 0.5 d) and the half-Lambert term are linear in d: the layers' weighted mean, turned with the room.
      const d = [0, 1, 2].map(k => (direction[i * 4 + k]! / w) * 2 - 1);
      const turned = [0, 1, 2].map(r => R[r]! * d[0]! + R[3 + r]! * d[1]! + R[6 + r]! * d[2]!);
      const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));
      dir = (byte(0.5 + 0.5 * turned[0]!) | (byte(0.5 + 0.5 * turned[1]!) << 8) | (byte(0.5 + 0.5 * turned[2]!) << 16) | (byte(direction[i * 4 + 3]! / w) << 24)) >>> 0;
    }
    words[o + 2] = dir;
    words[o + 3] = first.lightKey[i]!;
  }
  return { height, words, irradiance, maps };
}

export class CabinLight {
  /** What the material and lighting passes bind (baked.ts): the table and the packed atlas. */
  table: GPUBuffer;
  atlases: BakedAtlases;
  /** The probes over the cabin's grid, as a bake holds them (gi.ts `load`), each room's turned into it. */
  probes: Bake | null = null;
  /** Where the rooms whose maps the atlas holds stand (room-map.ts ROOM_PLACE_FLOATS each). */
  rooms = new Float32Array(0);
  /** The rooms and mood the atlas and probes were laid for, and the instances marked baked. */
  private laidFor = "";
  private marked: Instance[] = [];
  /** Each design light's rooms laid, by mood and turn: a room placed again as it stood takes its atlas rows as they were. */
  private readonly laid = new WeakMap<DesignLight, Map<string, Laid>>();

  constructor(private readonly device: GPUDevice, private readonly world: GpuWorld) {
    this.table = this.buffer(new Uint32Array(BAKED_HEADER_WORDS));
    this.atlases = { packed: this.blank() };
  }

  /**
   * Lays out `scene`'s light: its rooms' charts, atlas and probes, unless its rooms, their places and the mood are those
   * laid last (decor placed or moved changes none of them). Marks each room's instances baked. True when the table or
   * atlas changed (whatever binds them binds again).
   */
  place(scene: CabinScene): boolean {
    const key = JSON.stringify([scene.lighting, scene.boxes, scene.spacing, scene.rooms.map(room => [
      [...room.world], room.parts.map(part => [part.handle.pack.json.id, part.handle.triangleBase]),
    ])]);
    if (key === this.laidFor && this.marked.length) return false;
    this.unmark();
    const rooms = scene.rooms.map(room => {
      const { rotation, toLocal } = frames(room.world), turn = JSON.stringify([scene.lighting, rotation.map(v => Math.round(v))]);
      let byTurn = this.laid.get(room.light);
      if (!byTurn) this.laid.set(room.light, byTurn = new Map());
      let laid = byTurn.get(turn);
      if (!laid) byTurn.set(turn, laid = lay(room.light, scene.lighting, rotation));
      return { room, bake: room.light.layers[0]!.bake, laid, rotation, toLocal };
    });
    const width = rooms[0]?.bake.json.light.width ?? 1;
    if (rooms.some(({ bake }) => bake.json.light.width !== width)) throw new Error("cabin light: the rooms' atlases differ in width");
    const height = Math.max(1, rooms.reduce((n, { laid }) => n + laid.height, 0));

    // The table: each part a placement over its pool triangles, its triangles' charts, each room's charts in world space.
    const placements = rooms.flatMap(({ room, bake }, r) => room.parts.map(part => {
      let from = 0;
      const id = part.handle.pack.json.id, entry = bake.json.rooms.find(each => (each.pack === id ? true : (from += each.triangles, false)));
      if (!entry) throw new Error(`cabin light: ${id} has no baked part`);
      if (entry.triangles !== part.handle.pack.json.counts.triangles) throw new Error(`cabin light: ${id} has ${part.handle.pack.json.counts.triangles} triangles, its bake ${entry.triangles}`);
      return { r, part, from, triangles: entry.triangles };
    }));
    const trianglesAt = BAKED_HEADER_WORDS + placements.length * BAKED_PLACEMENT_WORDS;
    const chartsAt = trianglesAt + placements.reduce((n, p) => n + p.triangles, 0);
    const chartBase: number[] = [];
    let charts = 0;
    for (const { bake } of rooms) { chartBase.push(charts); charts += bake.json.charts; }
    const cellsAt = chartsAt + charts * CHART_FLOATS;
    const words = new Uint32Array(cellsAt), floats = new Float32Array(words.buffer);
    words.set([placements.length, chartsAt, cellsAt, width, height, 0, 0, 0]);
    let triangles = trianglesAt;
    placements.forEach(({ r, part, from, triangles: n }, p) => {
      words.set([part.handle.triangleBase, part.handle.triangleBase + n, triangles, chartBase[r]!], BAKED_HEADER_WORDS + p * BAKED_PLACEMENT_WORDS);
      words.set(rooms[r]!.bake.triangleCharts.subarray(from, from + n), triangles);
      triangles += n;
    });
    let row = 0;
    rooms.forEach(({ bake, laid, toLocal: L }, r) => {
      const F = bake.charts;
      for (let c = 0; c < bake.json.charts; c++) {
        const f = c * CHART_FLOATS, o = chartsAt + (chartBase[r]! + c) * CHART_FLOATS;
        // s = P_local · û = (Lᵀû) · P + û · L_t: the room's inverse folded into the chart's axes and offsets.
        for (let j = 0; j < 3; j++) {
          floats[o + j] = F[f]! * L[j * 4]! + F[f + 1]! * L[j * 4 + 1]! + F[f + 2]! * L[j * 4 + 2]!;
          floats[o + 3 + j] = F[f + 3]! * L[j * 4]! + F[f + 4]! * L[j * 4 + 1]! + F[f + 5]! * L[j * 4 + 2]!;
        }
        const su = F[f + 6]!, sv = F[f + 8]!;
        floats[o + 6] = su;
        floats[o + 7] = F[f + 7]! + su * (F[f]! * L[12]! + F[f + 1]! * L[13]! + F[f + 2]! * L[14]!);
        floats[o + 8] = sv;
        floats[o + 9] = F[f + 9]! + sv * (F[f + 3]! * L[12]! + F[f + 4]! * L[13]! + F[f + 5]! * L[14]!) + row;
        floats[o + 10] = BAKED_LIVE_CELL;
      }
      row += laid.height;
    });
    this.table.destroy();
    this.table = this.buffer(words);

    // The atlas: each room's rows under the last's, then each room's maps.
    this.atlases.packed.destroy();
    const mapped = rooms.reduce((n, { laid }) => n + laid.maps.length / ROOM_MAP_WORDS, 0);
    const packed = packedTexture(this.device, [width, height], 0, false, mapped);
    const data = new Uint32Array(packed.width * packed.height * packed.depthOrArrayLayers);
    data.set(packedHeader([width, height], 0, mapped));
    let at = PACKED_HEADER;
    for (const { laid } of rooms) { data.set(laid.words, at); at += laid.words.length; }
    at = PACKED_HEADER + width * height * LIGHT_WORDS;
    for (const { laid } of rooms) { data.set(laid.maps, at); at += laid.maps.length; }
    this.device.queue.writeTexture({ texture: packed }, data, { bytesPerRow: packed.width * 4, rowsPerImage: packed.height }, [packed.width, packed.height, packed.depthOrArrayLayers]);
    this.atlases = { packed };
    // Where each map's room stands: the point it was taken at and its box, moved with the room, and the room's turn
    // about the vertical (its world's x axis along x and its z axis along x: the cosine and the sine).
    this.rooms = Float32Array.from(rooms.flatMap(({ room: { world: M }, bake, laid }) => Array.from({ length: laid.maps.length / ROOM_MAP_WORDS }, (_, b) => {
      const record = bake.roomMapRecords.subarray(b * 2 * ROOM_MAP_RECORD_FLOATS, (b * 2 + 1) * ROOM_MAP_RECORD_FLOATS);
      const moved = (x: number, y: number, z: number) => [0, 1, 2].map(k => M[k]! * x + M[4 + k]! * y + M[8 + k]! * z + M[12 + k]!);
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(c => moved(record[3 + (c & 1) * 3]!, record[4 + ((c >> 1) & 1) * 3]!, record[5 + ((c >> 2) & 1) * 3]!));
      const lo = [0, 1, 2].map(k => Math.min(...corners.map(corner => corner[k]!))), hi = [0, 1, 2].map(k => Math.max(...corners.map(corner => corner[k]!)));
      return [...moved(record[0]!, record[1]!, record[2]!), M[0]!, ...lo, M[8]!, ...hi, 0];
    })).flat());

    this.probes = this.layProbes(scene, rooms);
    placements.forEach(({ part }, p) => {
      for (const instance of part.instances) { this.world.setBaked(instance, true, p, 0); this.marked.push(instance); }
    });
    this.laidFor = key;
    return true;
  }

  /** The cabin's probe grid, each probe the nearest of a room's, turned with it: its record, its tinted irradiance, its distances. */
  private layProbes(scene: CabinScene, rooms: readonly { bake: Bake; laid: Laid; rotation: readonly number[]; toLocal: Mat4; room: CabinRoom }[]): Bake {
    const grid = gridOver(scene.boxes, scene.spacing), [nx, ny] = grid.counts;
    const slots = new Uint32Array(grid.slots.length).fill(NO_PROBE);
    const records: number[] = [], sources: { r: number; slot: number }[] = [];
    for (const index of grid.entries) {
      const p = [grid.origin[0] + (index % nx) * grid.spacing, grid.origin[1] + (Math.floor(index / nx) % ny) * grid.spacing, grid.origin[2] + Math.floor(index / (nx * ny)) * grid.spacing];
      let best: { r: number; slot: number; at: number[]; distance: number } | null = null;
      rooms.forEach(({ bake, toLocal: L }, r) => {
        const { origin, spacing, counts } = bake.json.probes;
        const q = [0, 1, 2].map(k => L[k]! * p[0]! + L[4 + k]! * p[1]! + L[8 + k]! * p[2]! + L[12 + k]!);
        const g = q.map((v, k) => Math.round((v - origin[k]!) / spacing));
        // The nearest of the room's probes about that grid point.
        for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const c = [g[0]! + dx, g[1]! + dy, g[2]! + dz];
          if (c.some((v, k) => v < 0 || v >= counts[k]!)) continue;
          const slot = bake.probeSlots[c[0]! + counts[0] * (c[1]! + counts[1] * c[2]!)]!;
          if (slot === NO_PROBE) continue;
          const at = c.map((v, k) => origin[k]! + v * spacing + bake.probeRecords[slot * 4 + k]!);
          const distance = Math.hypot(at[0]! - q[0]!, at[1]! - q[1]!, at[2]! - q[2]!);
          if (!best || distance < best.distance) best = { r, slot, at, distance };
        }
      });
      if (!best) continue;
      const { r, slot, at } = best as { r: number; slot: number; at: number[] }, { room, bake } = rooms[r]!, M = room.world;
      const world = [0, 1, 2].map(k => M[k]! * at[0]! + M[4 + k]! * at[1]! + M[8 + k]! * at[2]! + M[12 + k]!);
      slots[index] = sources.length;
      sources.push({ r, slot });
      records.push(world[0]! - p[0]!, world[1]! - p[1]!, world[2]! - p[2]!, bake.probeRecords[slot * 4 + 3]!);
    }
    const active = sources.length;
    const irradiance = new Uint16Array(active * IRRADIANCE_TEXELS * 3), distance = new Uint16Array(active * DISTANCE_TEXELS * 2);
    // Each map texel's source texel in a room turned by its rotation, worked out once per room.
    const maps = rooms.map(({ rotation: R }) => {
      const turn = (n: number) => Int32Array.from({ length: n * n }, (_, t) => {
        const d = texelDirection(t % n, Math.floor(t / n), n);
        return octTexel([0, 1, 2].map(k => R[k * 3]! * d[0] + R[k * 3 + 1]! * d[1] + R[k * 3 + 2]! * d[2]), n);
      });
      return { irradiance: turn(IRRADIANCE), distance: turn(DISTANCE) };
    });
    sources.forEach(({ r, slot }, s) => {
      const { laid, bake } = rooms[r]!, map = maps[r]!;
      for (let t = 0; t < IRRADIANCE_TEXELS; t++) for (let c = 0; c < 3; c++)
        irradiance[(s * IRRADIANCE_TEXELS + t) * 3 + c] = toHalf(laid.irradiance[(slot * IRRADIANCE_TEXELS + map.irradiance[t]!) * 3 + c]!);
      for (let t = 0; t < DISTANCE_TEXELS; t++) for (let c = 0; c < 2; c++)
        distance[(s * DISTANCE_TEXELS + t) * 2 + c] = bake.probeDistance[(slot * DISTANCE_TEXELS + map.distance[t]!) * 2 + c]!;
    });
    const json = { probes: { origin: grid.origin, spacing: grid.spacing, counts: grid.counts, active } } as BakeJson;
    return { json, probeSlots: slots, probeRecords: new Float32Array(records), probeIrradiance: irradiance, probeDistance: distance } as Partial<Bake> as Bake;
  }

  private unmark(): void {
    for (const instance of this.marked) this.world.setBaked(instance, false);
    this.marked = [];
  }

  /** The cabin is left: its rooms read no bake, and the next placement lays its light afresh. */
  clear(): void {
    this.unmark();
    this.laidFor = "";
    this.probes = null;
    this.rooms = new Float32Array(0);
  }

  private blank(): GPUTexture {
    const packed = packedTexture(this.device, [1, 1], 0);
    this.device.queue.writeTexture({ texture: packed }, packedHeader([1, 1], 0), {}, [PACKED_HEADER, 1]);
    return packed;
  }

  private buffer(words: Uint32Array): GPUBuffer {
    const buffer = this.device.createBuffer({ label: "cabin charts", size: Math.max(16, words.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buffer, 0, words);
    return buffer;
  }
}
