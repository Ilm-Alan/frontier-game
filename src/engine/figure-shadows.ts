// Every receiver-relevant shadow owner retains the selected detail's fixed tile resolution. The atlas grows rather
// than reducing detail; past the device's largest texture or the tile ids, the farthest owners go without a tile, as a
// crowd past the posed reserve does (world.ts seatCrowd). Bounds include machines and tools.
import { KEY_OPACITY } from "./figure-key";
import { mat4, type Vec3, vec3 } from "./math";
import type { FigureShadowSettings } from "./quality";
import { wgsl } from "./shader";
import { sunLook, sunProjection } from "./shadows";
import { View, type ViewOptions } from "./view";
import { rasterModule, sceneModule, viewModule } from "./wgsl";
import { FIGURE_BUFFER_WORDS, FIGURE_CELLS_AT, FIGURE_LIST_AT, FIGURE_SHADOW_DATA } from "./shadow-data";
import { CAPACITY, type GpuWorld } from "./world";

const FIGURE_SHADOW = {
  /** How far past its middle (m, away from the sun) a tile's depth runs: farther receivers take no shadow from it. */
  below: 30,
  /** Texels a tile's figure stays clear of its edges, so the filter's taps never reach a neighbour's. */
  guard: 3,
  /** Tiles at most, and the receivers' grid: its least cell (m) and most cells a side. */
  tiles: FIGURE_SHADOW_DATA.tiles,
  cell: 2,
  cells: FIGURE_SHADOW_DATA.cells,
} as const;

/** Words before the tiles (five vec4: the grid, the atlas, and the sun's three axes), a tile's, and where the grid's cells start. */
const HEADER_WORDS = FIGURE_SHADOW_DATA.header;
const TILE_WORDS = FIGURE_SHADOW_DATA.words;
/** Its taps' reach (texels of its tile) where its tile's texel is a pixel; and at most, past the least tile. */
const TAPS = 1.5, TAPS_MOST = 4;
const CELLS_AT = FIGURE_CELLS_AT;
const LIST_AT = FIGURE_LIST_AT;
const BUFFER_WORDS = FIGURE_BUFFER_WORDS;
const NO_TILE = 0xffffffff;

/**
 * The tiles as the receivers and the draw see them, in the consumer's `figureTiles` (array<vec4u>). Header: [0] the
 * grid's origin across the sun (xy, m), cells per metre (z), the tile count (w, a word); [1] the grid's cells a side
 * (xy, words), the atlas's size (z, texels) and the lamp dimming (w, a float: 0 none, 1 KEY_OPACITY along the whole shadow); [2–4] the sun's view: across, up, and depth away from the sun (xyz, and w
 * the offset). Each tile: [0] its centre across the sun (xy), its nearest depth (z) and 1 / its depth range (w); [1]
 * its corner in the atlas and its size (xyz, texels) and its half width (w, m); [2] visibility weight (x), filter
 * reach (y, texels). Each receiver cell stores a u32 offset/count pair, followed by its tile indices.
 */
const figureTileModule = wgsl("figure tiles", /* wgsl */ `
const FIGURE_CELLS = ${CELLS_AT}u;
const FIGURE_LIST = ${LIST_AT}u;

fn figureTileCount() -> u32 { return figureTiles[0].w; }
fn figureWord(i: u32) -> u32 { return figureTiles[i >> 2u][i & 3u]; }
fn figureTile(tile: u32, k: u32) -> vec4f { return bitcast<vec4f>(figureTiles[${HEADER_WORDS / 4}u + tile * ${TILE_WORDS / 4}u + k]); }
/** A point in the sun's view: across, up (m) and depth away from the sun (m). */
fn figureSun(p: vec3f) -> vec3f {
  return vec3f(
    dot(bitcast<vec4f>(figureTiles[2]), vec4f(p, 1.0)), dot(bitcast<vec4f>(figureTiles[3]), vec4f(p, 1.0)),
    dot(bitcast<vec4f>(figureTiles[4]), vec4f(p, 1.0)),
  );
}
`);

/**
 * The cull's side of the tiles (cull.ts), packed after the world's cluster words (the third header word locates it).
 * Sixteen bits an instance, its tile plus one: zero means none, independently of the instance index's width.
 */
export const figureCullModule = wgsl("figure cull", /* wgsl */ `
const FIGURE_NO_TILE = ${NO_TILE}u;
fn figureTileOf(instance: u32) -> u32 {
  return ((geometry[geometry[3] + (instance >> 1u)] >> ((instance & 1u) * 16u)) & 0xffffu) - 1u;
}
`);

/**
 * The lighting pass's figure shadows: \`figureVisibility(P, N, rotation)\`, the share of the sun reaching P past the
 * figures whose tiles look down on it, and \`figureLamps\`, the share of the lamps' light left in that same shadow
 * (figure-key.ts), through four comparison taps with a continuous screen-space filter. Reads the consumer's
 * \`figureTiles\`, \`figureAtlas\`, \`shadowCompare\` and \`light\`.
 */
export const figureShadowModule = wgsl("figure shadow", /* wgsl */ `
const KEY_OPACITY = ${KEY_OPACITY};
/** The sun's share past the figures' tiles. */
fn figureVisibility(P: vec3f, N: vec3f, rotation: f32) -> f32 { return figureShadow(P, N, rotation).x; }
/** The share of the lamps' and the bounce's diffuse light past them. */
fn figureLamps(P: vec3f, N: vec3f, rotation: f32) -> f32 { return figureShadow(P, N, rotation).y; }
/** Both shares: x the sun's, y the lamps'. */
fn figureShadow(P: vec3f, N: vec3f, rotation: f32) -> vec2f {
  if (figureTileCount() == 0u) { return vec2f(1.0); }
  let grid = bitcast<vec4f>(figureTiles[0]);
  let cells = figureTiles[1].xy;
  let s = figureSun(P);
  let cell = vec2i(floor((s.xy - grid.xy) * grid.z));
  if (any(cell < vec2i(0)) || any(cell >= vec2i(cells))) { return vec2f(1.0); }
  let cellAt = FIGURE_CELLS + 2u * (u32(cell.y) * cells.x + u32(cell.x));
  let count = figureWord(cellAt + 1u);
  if (count == 0u) { return vec2f(1.0); }
  let first = FIGURE_LIST + figureWord(cellAt);
  let atlas = bitcast<f32>(figureTiles[1].z);
  let toLight = -bitcast<vec4f>(figureTiles[4]).xyz;
  // The receiver moved along its normal by a texel and a half and toward the sun by one, in the tile's texels.
  let turn = vec2f(cos(rotation), sin(rotation)) / atlas;
  let dimming = bitcast<f32>(figureTiles[1].w);
  var visibility = 1.0;
  var lamps = 1.0;
  for (var i = 0u; i < count; i++) {
    let tile = figureWord(first + i);
    let a = figureTile(tile, 0u);
    let b = figureTile(tile, 1u);
    let weight = figureTile(tile, 2u);
    let r0 = turn * weight.y;
    let r1 = vec2f(-r0.y, r0.x);
    let texel = 2.0 * b.w / b.z;
    let p = figureSun(P + N * min(texel * 1.5, 0.05) + toLight * min(texel, 0.025));
    let local = (p.xy - a.xy) / b.w;
    let z = (p.z - a.z) * a.w;
    if (any(abs(local) >= vec2f(1.0)) || z >= 1.0) { continue; }
    let uv = (b.xy + vec2f(local.x * 0.5 + 0.5, 0.5 - local.y * 0.5) * b.z) / atlas;
    let lo = (b.xy + 0.5) / atlas;
    let hi = (b.xy + b.z - 0.5) / atlas;
    var lit = textureSampleCompareLevel(figureAtlas, shadowCompare, clamp(uv + r0 * 0.5, lo, hi), z);
    lit += textureSampleCompareLevel(figureAtlas, shadowCompare, clamp(uv - r0, lo, hi), z);
    lit += textureSampleCompareLevel(figureAtlas, shadowCompare, clamp(uv + r1, lo, hi), z);
    lit += textureSampleCompareLevel(figureAtlas, shadowCompare, clamp(uv - r1 * 0.5, lo, hi), z);
    let covered = 1.0 - mix(1.0, lit * 0.25, weight.x);
    visibility *= 1.0 - covered;
    lamps *= 1.0 - dimming * KEY_OPACITY * covered;
  }
  return vec2f(visibility, lamps);
}
`, [figureTileModule]);

/**
 * The tiles' draw: the figure view's draws (cull.ts subset 3) placed in their tiles, depth alone, each instance by its
 * cover. Every fragment discards outside its tile.
 */
export const figureDrawModule = wgsl("figure shadow draw", /* wgsl */ `
@group(2) @binding(0) var<storage, read> refs: array<vec4u>;
@group(2) @binding(1) var<storage, read> figureTiles: array<vec4u>;
@group(2) @binding(2) var<storage, read> triangleIds: array<u32>;

struct FigureOut {
  @builtin(position) position: vec4f,
  @location(1) @interpolate(flat) rect: vec4f,
  @location(0) @interpolate(flat) cover: f32,
}

@vertex
fn vs(@builtin(vertex_index) index: u32) -> FigureOut {
  let v = rasterVertex(index);
  let instance = instances[v.entry.x];
  let tile = figureTileOf(v.entry.x);
  let s = figureSun((instance.world * vec4f(vertexPosition(instanceVertex(instance, v.vertex, false)), 1.0)).xyz);
  let a = figureTile(tile, 0u);
  let b = figureTile(tile, 1u);
  let atlas = bitcast<f32>(figureTiles[1].z);
  let at = b.xy + vec2f((s.x - a.x) / b.w * 0.5 + 0.5, 0.5 - (s.y - a.y) / b.w * 0.5) * b.z;
  var out: FigureOut;
  out.position = vec4f(at.x / atlas * 2.0 - 1.0, 1.0 - at.y / atlas * 2.0, (s.z - a.z) * a.w, 1.0);
  out.rect = vec4f(b.xy, b.xy + vec2f(b.z));
  out.cover = coverOf(instance);
  return out;
}

@fragment
fn fs(in: FigureOut) {
  if (any(in.position.xy < in.rect.xy) || any(in.position.xy >= in.rect.zw)) { discard; }
  if (!covered(in.cover, in.position.xy)) { discard; }
}
`, [viewModule, sceneModule, rasterModule, figureTileModule, figureCullModule]);

interface Candidate { figure: number; middle: Vec3; span: number; wanted: number }

export class FigureShadows {
  atlas: GPUTexture;
  /** Sun tile metadata and receiver grid. */
  readonly data: GPUBuffer;
  /** The cull's view of the tiles (subset 3): every tile's column, as one box across the sun. */
  readonly view: View;
  /** Tiles this frame (0: no figure in reach; nothing draws). */
  count = 0;
  private readonly words = new Uint32Array(BUFFER_WORDS);
  private readonly floats = new Float32Array(this.words.buffer);
  private readonly tableData = new Uint16Array(CAPACITY.instances);
  /** The instances given a tile last frame, cleared from the table before this frame's are set. */
  private readonly tabled: number[] = [];
  private readonly candidates: Candidate[] = [];
  private readonly candidatePool: Candidate[] = [];
  private readonly cellCounts = new Uint16Array(FIGURE_SHADOW.cells * FIGURE_SHADOW.cells);
  private readonly cellOffsets = new Uint32Array(FIGURE_SHADOW.cells * FIGURE_SHADOW.cells);
  private readonly tileCells = new Int32Array(FIGURE_SHADOW.tiles * 4);
  private readonly middle: Vec3 = [0, 0, 0];
  private readonly look = mat4.create();
  private readonly matrix = mat4.create();
  private readonly projection = mat4.create();
  private readonly grid = { lo: [0, 0] as [number, number], cell: 0, cells: [0, 0] as [number, number] };
  private readonly options: ViewOptions = {
    viewProj: this.matrix, unjittered: this.matrix, view: this.look, eye: [0, 0, 0], perspective: false, forward: [0, 0, 0],
    size: [0, 0], jitter: [0, 0], output: [0, 0], projection: [0, 0, 0, 0],
    refCount: 0, refTriangles: new Uint32Array(0), cone: true, subset: 3,
  };

  private tileOf = new Int32Array(64);

  constructor(private readonly device: GPUDevice) {
    this.data = device.createBuffer({ label: "figure tiles", size: BUFFER_WORDS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    // A texel until a figure stands in this frame's world: the exterior frame (space) never holds one.
    this.atlas = this.createAtlas(1);
    this.view = new View(device, "sun figures");
  }

  private createAtlas(size: number): GPUTexture {
    return this.device.createTexture({
      label: "figure shadows", size: [size, size], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }

  private resize(size: number): void {
    if (this.atlas.width === size) return;
    this.atlas.destroy();
    this.atlas = this.createAtlas(size);
  }

  /** The detail changed: an atlas already made for figures takes its capacity now; none is made for a world without them. */
  setDetail(settings: FigureShadowSettings): void {
    if (this.atlas.width > 1) this.resize(settings.atlas);
  }

  /**
   * Every receiver-relevant owner receives the selected fixed-resolution tile. Grow capacity, never coarsen detail.
   * No `settings` (the pass is off): none.
   */
  fit(
    queue: GPUQueue, world: GpuWorld, toSun: Vec3, eye: Vec3, pixel: number, settings: FigureShadowSettings | null,
    receivers: { planes: Float32Array; fall: Vec3; floor: number } | undefined, dimming = 0,
  ): number {
    const { guard } = FIGURE_SHADOW;
    const candidates = this.candidates;
    let candidateCount = 0;
    const middle = this.middle;
    for (let i = 0; settings && i < world.figureCount; i++) {
      middle[0] = world.figures[4 * i]!; middle[1] = world.figures[4 * i + 1]!; middle[2] = world.figures[4 * i + 2]!;
      const span = Math.max(world.figures[4 * i + 3]!, 1e-3);
      if (receivers && !shadowSeen(middle, span, receivers)) continue;
      const distance = vec3.distance(middle, eye);
      const wanted = (2 * span) / Math.max(distance * pixel, 1e-4);
      const index = candidateCount++;
      const c = this.candidatePool[index] ?? (this.candidatePool[index] = { figure: 0, middle: [0, 0, 0], span: 0, wanted: 0 });
      c.figure = i; c.middle[0] = middle[0]; c.middle[1] = middle[1]; c.middle[2] = middle[2];
      c.span = span; c.wanted = wanted;
      candidates[index] = c;
    }
    candidates.length = candidateCount;
    const size = settings?.largest ?? 1;
    const limit = this.device.limits.maxTextureDimension2D;
    // The nearest owners keep their full tiles; a crowd past the atlas's room loses its farthest figures' shadows.
    const room = Math.min(FIGURE_SHADOW.tiles, Math.floor(limit / size) ** 2);
    if (candidateCount > room) {
      candidates.sort((a, b) => b.wanted - a.wanted);
      candidates.length = candidateCount = room;
    }
    // The detail's capacity once any figure stands in the world, so the first one drawn finds it made.
    const required = Math.min(limit, Math.max(settings && world.figureCount > 0 ? settings.atlas : 1, Math.ceil(Math.sqrt(candidateCount)) * size));
    if (required > this.atlas.width) this.resize(required);

    const look = sunLook(toSun, this.look);
    const w = this.words, f = this.floats;
    if (this.tileOf.length < world.figureCount) this.tileOf = new Int32Array(world.figureCount * 2);
    this.tileOf.fill(-1, 0, world.figureCount);
    const count = (this.count = candidates.length), columns = Math.floor(this.atlas.width / size);
    const lo = this.grid.lo, cells = this.grid.cells;
    lo[0] = lo[1] = Infinity;
    let hiX = -Infinity, hiY = -Infinity, near = Infinity, far = -Infinity, largestHalf = 0;
    for (let t = 0; t < count; t++) {
      const c = candidates[t]!, middle = c.middle;
      const tileGuard = Math.min(guard, size / 4);
      const half = c.span / (1 - (2 * tileGuard) / size);
      largestHalf = Math.max(largestHalf, half);
      const x = this.across(middle, 0), y = this.across(middle, 1), depth = -this.across(middle, 2);
      const column = t % columns, row = Math.floor(t / columns);
      const o = HEADER_WORDS + t * TILE_WORDS;
      const taps = Math.min(TAPS_MOST, tileGuard - .5, TAPS * size / c.wanted);
      const below = receivers && toSun[1] > 0 ? Math.max(FIGURE_SHADOW.below, (middle[1] + c.span - receivers.floor) / toSun[1]) : FIGURE_SHADOW.below;
      f[o] = x; f[o + 1] = y; f[o + 2] = depth - c.span; f[o + 3] = 1 / (c.span + below);
      f[o + 4] = column * size; f[o + 5] = row * size; f[o + 6] = size; f[o + 7] = half;
      f[o + 8] = 1; f[o + 9] = taps; f[o + 10] = 0; f[o + 11] = 0;
      this.tileOf[c.figure] = t;
      lo[0] = Math.min(lo[0], x - half); lo[1] = Math.min(lo[1], y - half);
      hiX = Math.max(hiX, x + half); hiY = Math.max(hiY, y + half);
      near = Math.min(near, depth - c.span);
      far = Math.max(far, depth + below);
    }
    // The receivers' grid over every tile, a word a cell, then each cell's tiles.
    const cell = this.grid.cell = Math.max(FIGURE_SHADOW.cell, largestHalf, (hiX - lo[0]) / FIGURE_SHADOW.cells, (hiY - lo[1]) / FIGURE_SHADOW.cells);
    cells[0] = count ? Math.min(FIGURE_SHADOW.cells, Math.ceil((hiX - lo[0]) / cell)) : 0; cells[1] = count ? Math.min(FIGURE_SHADOW.cells, Math.ceil((hiY - lo[1]) / cell)) : 0;
    const cellCount = cells[0] * cells[1], counts = this.cellCounts, offsets = this.cellOffsets, bounds = this.tileCells;
    counts.fill(0, 0, cellCount);
    for (let t = 0; t < count; t++) {
      const o = HEADER_WORDS + t * TILE_WORDS;
      const x = f[o]!, y = f[o + 1]!, half = f[o + 7]!;
      const x0 = Math.max(0, Math.floor((x - half - lo[0]) / cell)), x1 = Math.min(cells[0] - 1, Math.floor((x + half - lo[0]) / cell));
      const y0 = Math.max(0, Math.floor((y - half - lo[1]) / cell)), y1 = Math.min(cells[1] - 1, Math.floor((y + half - lo[1]) / cell));
      bounds[4 * t] = x0; bounds[4 * t + 1] = x1; bounds[4 * t + 2] = y0; bounds[4 * t + 3] = y1;
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const k = cy * cells[0] + cx;
        counts[k] = counts[k]! + 1;
      }
    }
    let entries = 0;
    for (let k = 0; k < cellCount; k++) {
      w[CELLS_AT + 2 * k] = entries; w[CELLS_AT + 2 * k + 1] = counts[k]!;
      offsets[k] = entries;
      entries += counts[k]!;
    }
    for (let t = 0; t < count; t++) {
      for (let cy = bounds[4 * t + 2]!; cy <= bounds[4 * t + 3]!; cy++) {
        for (let cx = bounds[4 * t]!; cx <= bounds[4 * t + 1]!; cx++) {
          const k = cy * cells[0] + cx, at = offsets[k]!;
          w[LIST_AT + at] = t; offsets[k] = at + 1;
        }
      }
    }
    f[0] = lo[0]; f[1] = lo[1]; f[2] = 1 / cell;
    w[3] = count;
    w[4] = cells[0]; w[5] = cells[1]; f[7] = dimming;
    f[6] = this.atlas.width;
    for (let row = 0; row < 3; row++) {
      const sign = row === 2 ? -1 : 1;
      const at = 8 + row * 4;
      f[at] = sign * look[row]!; f[at + 1] = sign * look[4 + row]!; f[at + 2] = sign * look[8 + row]!; f[at + 3] = sign * look[12 + row]!;
    }
    queue.writeBuffer(this.data, 0, w, 0, HEADER_WORDS + count * TILE_WORDS);
    if (cellCount) queue.writeBuffer(this.data, CELLS_AT * 4, w, CELLS_AT, cellCount * 2);
    if (entries) queue.writeBuffer(this.data, LIST_AT * 4, w, LIST_AT, entries);
    this.writeTable(queue, world, count > 0);
    if (count) {
      sunProjection(look, (lo[0] + hiX) / 2, (lo[1] + hiY) / 2, Math.max(hiX - lo[0], hiY - lo[1]) / 2, near, far, this.matrix, this.projection);
      const options = this.options;
      options.forward[0] = -toSun[0]; options.forward[1] = -toSun[1]; options.forward[2] = -toSun[2];
      options.size[0] = options.size[1] = options.output[0] = options.output[1] = this.atlas.width;
      options.refCount = world.refCount; options.refTriangles = world.refTriangles; options.receivers = receivers;
      this.view.write(queue, options);
    }
    return count;
  }

  private across(p: Vec3, row: number): number {
    const look = this.look;
    return look[row]! * p[0] + look[4 + row]! * p[1] + look[8 + row]! * p[2] + look[12 + row]!;
  }

  /** Only explicit owner membership selects the actor pass; nearby independent props stay independent. */
  private writeTable(queue: GPUQueue, world: GpuWorld, active: boolean): void {
    const table = this.tableData;
    let from = Infinity, to = -1;
    for (let i = 0; i < this.tabled.length; i++) {
      const index = this.tabled[i]!;
      table[index] = 0;
      from = Math.min(from, index);
      to = Math.max(to, index);
    }
    let tabledCount = 0;
    if (active) {
      for (let m = 0; m < world.memberCount; m++) {
        const tile = this.tileOf[world.members[2 * m + 1]!]!;
        if (tile >= 0) {
          const index = world.members[2 * m]!;
          table[index] = tile + 1; this.tabled[tabledCount++] = index; from = Math.min(from, index); to = Math.max(to, index);
        }
      }
    }
    this.tabled.length = tabledCount;
    // Whole words: two instances a word.
    if (to >= 0) queue.writeBuffer(world.geometry, world.figureTableOffset + (from & ~1) * 2, table, from & ~1, ((to | 1) + 1) - (from & ~1));
  }
}

/**
 * Whether a sphere's shadow can land where the camera looks: the sphere swept away from the sun down to the lowest
 * surface is not wholly behind any of the camera's planes (cull.ts `shadowSeen`).
 */
function shadowSeen(center: Vec3, radius: number, receivers: { planes: Float32Array; fall: Vec3; floor: number }): boolean {
  const { planes, fall, floor } = receivers;
  const drop = fall[1] < 0 ? Math.max(center[1] + radius - floor, 0) / -fall[1] : 0;
  const tx = center[0] + fall[0] * drop, ty = center[1] + fall[1] * drop, tz = center[2] + fall[2] * drop;
  for (let p = 0; p < 6; p++) {
    const x = planes[p * 4]!, y = planes[p * 4 + 1]!, z = planes[p * 4 + 2]!;
    if (Math.max(x * center[0] + y * center[1] + z * center[2], x * tx + y * ty + z * tz) + planes[p * 4 + 3]! < -radius) return false;
  }
  return true;
}
