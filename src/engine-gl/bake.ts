// The compatibility renderer's real bake: sparse packed atlas pages, global chart/cell tables and probe ambient.
import { BAKE_KEY_SCALE, LIGHT_WORDS, packedLayout, releaseBakeUpload, ROOM_MAP_RECORD_FLOATS, type Bake, type BakePatch } from "../engine/bake-format";
import { ProbeReader } from "../engine/probe-read";
import type { PackHandle } from "../engine/world";
import { linearColor, SUN_COLOR } from "../shared/look";
import { AMBIENT_DIRECTIONS, AMBIENT_FLOATS, fitAmbient } from "./ambient";
import { createTexture } from "./gl";
import { CELLS_WIDTH, TABLE_WIDTH, UNIT } from "./shaders";
import type { GlWorld } from "./world";

/** The bake's sun at a key of 1, times the key's scale in the atlas (lighting.ts `BAKED_SUN`). */
export const BAKED_SUN = linearColor(SUN_COLOR).map(c => c * 2.2 * BAKE_KEY_SCALE) as [number, number, number];

/**
 * The grid (m) a middle is rounded to, so a figure's parts share their reading and a walker reads afresh only every
 * step or so (a tenth of the probes' spacing: the light it moves through barely changes across one).
 */
const READ_STEP = 0.15;
/** How many readings are kept before all are dropped and read afresh (a station's figures, their parts, what lies about). */
const READINGS = 4096;

/** A resident pack's global chart IDs, addressed by its original room prefix rather than current subset order. */
export function glBakeRoomCharts(bake: Bake, packs: readonly PackHandle[]): Uint32Array[] {
  const offsets = new Map<string, { from: number; triangles: number }>();
  let from = 0;
  for (const room of bake.json.rooms) {
    if (offsets.has(room.pack)) throw new Error(`bake: duplicate room pack ${room.pack}`);
    offsets.set(room.pack, { from, triangles: room.triangles });
    from += room.triangles;
  }
  const seen = new Set<string>();
  return packs.map(handle => {
    const { id, counts: { triangles } } = handle.pack.json, room = offsets.get(id);
    if (!room) throw new Error(`bake: pack ${id} has no baked room`);
    if (seen.has(id)) throw new Error(`bake: duplicate pack ${id}`);
    if (triangles !== room.triangles) throw new Error(`bake: room ${id} has ${room.triangles} triangles, the world holds ${triangles}`);
    seen.add(id);
    return bake.triangleCharts.subarray(room.from, room.from + triangles);
  });
}

/** A contiguous upload rectangle, split at rows and array layers without changing global word addresses. */
export function glBakePageSpan(at: number, left: number, width: number, height: number): [number, number, number, number, number] {
  const page = width * height, inside = at % page, x = inside % width, y = Math.floor(inside / width);
  const rows = x === 0 ? Math.min(Math.floor(left / width), height - y) : 0;
  return [x, y, Math.floor(at / page), rows ? width : Math.min(left, width - x), rows || 1];
}

export class GlBake {
  readonly lightSize: [number, number];
  /** The ambient lights read so far, by their rounded middle (READ_STEP) and whether faces were read. */
  private readonly readings = new Map<number, Float32Array>();
  /** Bumped whenever the probes' records change under the readings (each is then read afresh): what is lit by them is lit again. */
  revision = 0;
  /** The square root of the probes' light about each of AMBIENT_DIRECTIONS, what a reading fits. */
  private readonly roots = new Float32Array(AMBIENT_DIRECTIONS.length * 3);
  private readonly probes: ProbeReader;
  private readonly packed: WebGLTexture;
  private readonly chartTexture: WebGLTexture;
  private readonly cellTexture: WebGLTexture;
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly wordCount: number;
  private readonly sunOffset: number;
  private loadedPacks: { handle: PackHandle; pack: PackHandle["pack"]; id: string; triangles: number }[] = [];

  constructor(private readonly gl: WebGL2RenderingContext, readonly bake: Bake, world: GlWorld, rooms: readonly PackHandle[]) {
    const { light, sun } = bake.json;
    this.lightSize = [light.width, light.height];
    const most = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    // The rooms' maps (the WebGPU renderer's alone) keep their place in the stream, so every patch lands where it names.
    const maps = bake.roomMapRecords.length / ROOM_MAP_RECORD_FLOATS;
    const { width, height, layers, sunAt, mapsAt, words } = packedLayout(light, sun.tiles, LIGHT_WORDS, most, maps);
    this.sunOffset = sunAt;
    this.wordCount = words;
    this.pageWidth = width;
    this.pageHeight = height;
    const limit = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
    if (layers > limit) throw new Error(`WebGL2 bake: the packed atlas (${words} words) needs ${layers} layers, MAX_ARRAY_TEXTURE_LAYERS is ${limit}.`);
    this.packed = createTexture(gl, UNIT.baked, gl.TEXTURE_2D_ARRAY, "nearest");
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R32UI, this.pageWidth, this.pageHeight, layers);
    this.uploadWords(0, new Uint32Array([light.width, light.height, sun.tiles, maps, LIGHT_WORDS, 0, this.sunOffset, maps ? mapsAt : 0]));
    const table = (unit: number, internal: GLenum, format: GLenum, type: GLenum, width: number, data: Float32Array | Uint32Array) => {
      const height = Math.max(1, Math.ceil(data.length / 4 / width));
      if (width > most || height > most) throw new Error(`WebGL2 bake table ${width}×${height} exceeds MAX_TEXTURE_SIZE ${most}.`);
      const texture = createTexture(gl, unit, gl.TEXTURE_2D, "nearest");
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
      return texture;
    };
    const charts = new Float32Array(Math.max(1, Math.ceil(bake.charts.length / 4 / TABLE_WIDTH)) * TABLE_WIDTH * 4);
    charts.set(bake.charts);
    this.chartTexture = table(UNIT.charts, gl.RGBA32F, gl.RGBA, gl.FLOAT, TABLE_WIDTH, charts);
    // Preserve the cell table's one-texel prefix; light records now live in the packed atlas.
    const cells = new Uint32Array(Math.max(1, Math.ceil((1 + bake.sunCells.length) / CELLS_WIDTH)) * CELLS_WIDTH * 4);
    for (let i = 0; i < bake.sunCells.length; i++) cells[(i + 1) * 4] = bake.sunCells[i]!;
    this.cellTexture = table(UNIT.sunCells, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, CELLS_WIDTH, cells);
    this.bind();
    // Every bake the game loads streams its light in parts (src/engine/bake-loader.ts), which `load` uploads; the atlas has no other source.
    if (!bake.json.parts) throw new Error("WebGL2 bake: it carries no streamed lighting parts.");
    this.probes = new ProbeReader(bake);
    this.load(world, rooms);
    releaseBakeUpload(bake);
  }

  /** Restores the bake's fixed bindings after another pass or placement used the units. */
  bind(): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + UNIT.charts);
    gl.bindTexture(gl.TEXTURE_2D, this.chartTexture);
    gl.activeTexture(gl.TEXTURE0 + UNIT.sunCells);
    gl.bindTexture(gl.TEXTURE_2D, this.cellTexture);
    gl.activeTexture(gl.TEXTURE0 + UNIT.baked);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.packed);
  }

  /** Maps a reordered resident subset by original room offsets, and uploads newly fetched pixels even if unchanged. */
  load(world: GlWorld, rooms: readonly PackHandle[]): void {
    const { bake } = this;
    if (this.probes.refresh()) { this.readings.clear(); this.revision++; }
    let same = rooms.length === this.loadedPacks.length;
    for (let i = 0; same && i < rooms.length; i++) {
      const handle = rooms[i]!, old = this.loadedPacks[i]!;
      same = old.handle === handle && old.pack === handle.pack && old.id === handle.pack.json.id && old.triangles === handle.pack.json.counts.triangles;
    }
    if (!same) {
      const chartsByRoom = glBakeRoomCharts(bake, rooms);
      const next = rooms.map(handle => ({ handle, pack: handle.pack, id: handle.pack.json.id, triangles: handle.pack.json.counts.triangles }));
      // A room already charted keeps its chart ids (they follow its place in the bake, not the resident subset's order): only those that came now take theirs.
      for (let i = 0; i < rooms.length; i++) {
        const handle = rooms[i]!;
        if (!this.loadedPacks.some(old => old.handle === handle && old.pack === handle.pack && old.id === handle.pack.json.id && old.triangles === handle.pack.json.counts.triangles))
          world.setCharts(handle, chartsByRoom[i]!);
      }
      this.loadedPacks = next;
    }
    this.bind();
    const patches = bake.patches ?? [];
    let applied = 0;
    try {
      for (const patch of patches) {
        this.uploadPatch(patch);
        applied++;
      }
    } finally {
      // Backend restoration rehydrates a fresh Bake; successfully uploaded transport no longer has an owner here.
      patches.splice(0, applied);
    }
  }

  private uploadWords(at: number, words: Uint32Array, source = 0, count = words.length - source): void {
    const gl = this.gl;
    let done = 0;
    while (done < count) {
      const [x, y, layer, width, height] = glBakePageSpan(at + done, count - done, this.pageWidth, this.pageHeight);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, x, y, layer, width, height, 1, gl.RED_INTEGER, gl.UNSIGNED_INT, words, source + done);
      done += width * height;
    }
  }

  private uploadPatch({ words }: BakePatch): void {
    for (let i = 0; i < words[0]!; i++) {
      const job = 4 + i * 4, at = words[job]!, count = words[job + 1]!, source = words[job + 2]!;
      if (at + count > this.wordCount) throw new Error("bake patch exceeds packed atlas");
      this.uploadWords(at, words, source, count);
    }
  }

  /**
   * The ambient light about `p` (what moves, its middle) as WebGPU's probes light it (ambient.ts, AMBIENT_FLOATS), the
   * reading kept for its middle rounded to READ_STEP; null where it stands more than a cell past the grid (a ship
   * outside the windows), where WebGPU's probes give way to the sky's light (gi giSkyShare) and the open fill and sun
   * light it instead, or where no probe reaches it. `faces` (an A/B switch): each direction's face is read as WebGPU's
   * pixels read it (gi.ts giCorner), SURFACE out from the middle and biased off it, its cell's probes weighted by
   * trilinear distance, facing and Chebyshev visibility, so a lit board behind a figure lights the faces turned to it,
   * not its front; else every direction blends the middle's cell trilinearly. Either way the square roots blend.
   */
  ambientAt(p: Readonly<ArrayLike<number>>, faces: boolean): Float32Array | null {
    const { origin, spacing, counts } = this.bake.json.probes;
    if (spacing <= 0 || counts[0] === 0 || counts[1] === 0 || counts[2] === 0) return null;
    const gx = (p[0]! - origin[0]) / spacing, gy = (p[1]! - origin[1]) / spacing, gz = (p[2]! - origin[2]) / spacing;
    if (gx < -1 || gy < -1 || gz < -1 || gx > counts[0] || gy > counts[1] || gz > counts[2]) return null;
    const cx = Math.round(p[0]! / READ_STEP), cy = Math.round(p[1]! / READ_STEP), cz = Math.round(p[2]! / READ_STEP);
    const key = ((((cx + 32768) * 65536 + (cy + 32768)) * 65536 + (cz + 32768)) * 2) + (faces ? 1 : 0);
    const kept = this.readings.get(key);
    if (kept !== undefined) return kept.length ? kept : null;
    if (this.readings.size >= READINGS) this.readings.clear();
    const mx = cx * READ_STEP, my = cy * READ_STEP, mz = cz * READ_STEP;
    const ambient = !this.probes.read(mx, my, mz, faces, this.roots) ? new Float32Array(0) : new Float32Array(AMBIENT_FLOATS);
    if (ambient.length) fitAmbient(this.roots, ambient, 0);
    this.readings.set(key, ambient);
    return ambient.length ? ambient : null;
  }

  dispose(): void {
    this.gl.deleteTexture(this.packed);
    this.gl.deleteTexture(this.chartTexture);
    this.gl.deleteTexture(this.cellTexture);
  }
}
