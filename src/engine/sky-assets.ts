// What the sky loads and derives once, however many frames draw it: the bodies' and the measured sky's maps (coarse
// first, refined behind play), the star catalogues, the painted Earth's lattice, the air's tables and the bake of the
// sky's static light. The renderer and its exterior frame (renderer.ts `loadExterior`) each keep a Sky of their own
// (its eye, its lighting map) over one SkyAssets, so nothing here is fetched, uploaded or baked twice.
import { fetchAsset, type Priority } from "./assets";
import { compose, shaderModule } from "./shader";
import { AIRS, lutModule, MULTISCATTER_SIZE, packAirs, TRANSMITTANCE_SIZE } from "./sky-atmosphere";
import { FAINT_STARS, readFaintStars, SKY_FIELDS, STARS } from "../shared/sky-data";
import { SkyBake } from "./sky-bake";
import { EARTH_TEXTURES } from "../shared/earth-light";
import { bc7SourceFormat, writeBc7Texture } from "./bc7";
import { readKtx2Array } from "../shared/ktx2";
import { bakeLattices, LATTICE_SIZE, latticePipeline } from "./sky-lattice";
import { lowMemoryDevice } from "./resource-tier";

/**
 * Each body's maps and the sky's, with their explicit sky bindings: Mars's, Venus's, Ceres's and Luna's (the four layers
 * of one array), Earth's and the sky's measured fields (a cube's six layers, sky-data.ts), each a directly stored BC7
 * `/assets/<name>.ktx2`, uploaded to BC-capable devices or decoded to core RGBA8, their coarse mip suffixes first.
 */
export const BODY_MAPS = [
  { name: "rock-surfaces", format: "rgba8unorm-srgb", binding: 6, layers: 4 },
  ...EARTH_TEXTURES.map(({ asset, layers }, i) => ({ name: asset, format: "rgba8unorm", binding: 13 + i, layers }) as const),
  { name: "earth-night", format: "rgba8unorm", binding: 3 },
  { name: SKY_FIELDS.name, format: "rgba8unorm", binding: 11 },
] as const satisfies readonly { name: string; format: GPUTextureFormat; binding: number; layers?: number }[];
/** The cells' offsets into their lists, one more than the cells (sky-data.ts STARS). */
const CELL_OFFSETS = 6 * STARS.cells * STARS.cells + 1;

export class SkyAssets {
  readonly maps: GPUTexture[];
  /** The catalogue's stars and its cells (sky-data.ts STARS), empty until `loadStars` swaps them in. */
  stars: GPUBuffer;
  cells: GPUBuffer;
  /** The faint catalogue's stars and its cells' first stars (sky-data.ts FAINT_STARS), empty until `loadFaint` swaps them in. */
  faint: GPUBuffer;
  faintCells: GPUBuffer;
  /** The painted Earth's slow noise, baked on the GPU at start (sky-lattice.ts); one texel where no body is drawn. */
  readonly lattice: GPUTexture;
  readonly transmittance: GPUTexture;
  readonly multiscatter: GPUTexture;
  readonly airs: GPUBuffer;
  readonly lutSampler: GPUSampler;
  /** The group the bake reads the measured fields through: their cube and a nearest sampler. */
  fieldsGroup!: GPUBindGroup;
  fieldsLoaded: boolean;
  private readonly fieldsSampler: GPUSampler;
  private readonly loading: Promise<void>;
  private refineLoading: Promise<void> | null = null;
  private refiningEarth = false;
  /** Each sky drawn from these: called after a swap and before the old resource is destroyed, so it binds the new one. */
  private readonly users: (() => void)[] = [];

  private constructor(private readonly device: GPUDevice, readonly bodyMaps: boolean, readonly bake: SkyBake, lattice: GPUComputePipeline | null) {
    // Core-format placeholders until each map loads (`load` swaps the real one in); the sky's fields are a cube.
    this.maps = BODY_MAPS.map(map => device.createTexture({
      label: map.name, size: [1, 1, map.name === SKY_FIELDS.name ? 6 : "layers" in map ? map.layers : 1],
      format: map.format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }));
    // No star and no cell's list until the catalogue loads: every cell is empty.
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    this.stars = device.createBuffer({ label: "sky stars", size: 16, usage: storage });
    this.cells = device.createBuffer({ label: "sky cells", size: CELL_OFFSETS * 4, usage: storage });
    this.faint = device.createBuffer({ label: "sky faint stars", size: 8, usage: storage });
    this.faintCells = device.createBuffer({ label: "sky faint cells", size: 4, usage: storage });
    this.loading = bodyMaps ? Promise.all([this.loadMaps(true), this.loadStars()]).then(() => {}) : Promise.resolve();
    const lut = (label: string, [width, height]: readonly [number, number]) => device.createTexture({
      label, size: [width, height, AIRS.length], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING, dimension: "2d",
    });
    this.transmittance = lut("sky transmittance", TRANSMITTANCE_SIZE);
    this.multiscatter = lut("sky multiscatter", MULTISCATTER_SIZE);
    this.lattice = device.createTexture({
      label: "sky lattice", size: bodyMaps ? LATTICE_SIZE : [1, 1, 1], dimension: "3d", format: "r8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    if (lattice) bakeLattices(device, lattice, this.lattice);
    this.airs = device.createBuffer({ label: "sky airs", size: AIRS.length * 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.airs, 0, packAirs());
    this.lutSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    // The measured fields interpolate their nearest cube taps in f32 (sky-backdrop.ts), not fixed-point UNORM.
    this.fieldsSampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest", mipmapFilter: "nearest" });
    this.fieldsLoaded = !bodyMaps;
    this.bindFields();
  }

  /** Body-free studio pages (`bodyMaps` false) keep the bindings but never fetch unused planetary or sky maps. */
  static async create(device: GPUDevice, bodyMaps: boolean): Promise<SkyAssets> {
    const [bake, tables, lattice] = await Promise.all([
      SkyBake.create(device),
      shaderModule(device, "sky luts", compose("", [lutModule])).then(lutShader => Promise.all([
        device.createComputePipelineAsync({ label: "sky transmittance", layout: "auto", compute: { module: lutShader, entryPoint: "transmittance" } }),
        device.createComputePipelineAsync({ label: "sky multiscatter", layout: "auto", compute: { module: lutShader, entryPoint: "multiscatterMain" } }),
      ])),
      bodyMaps ? latticePipeline(device) : null,
    ]);
    const assets = new SkyAssets(device, bodyMaps, bake, lattice);
    assets.integrateTables(...tables);
    return assets;
  }

  /** A sky drawn from these: `changed` binds what was swapped in, before what it replaced is destroyed. */
  use(changed: () => void): void {
    this.users.push(changed);
  }

  private swapped(): void {
    for (const changed of this.users) changed();
  }

  /** Integrates every atmosphere's transmittance table, then its multiple-scattering table, once. */
  private integrateTables(transmittance: GPUComputePipeline, multiscatter: GPUComputePipeline): void {
    const device = this.device;
    const arrayView = (texture: GPUTexture) => texture.createView({ dimension: "2d-array" });
    const transmittanceGroup = device.createBindGroup({
      layout: transmittance.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.airs } }, { binding: 1, resource: arrayView(this.transmittance) }],
    });
    const multiscatterGroup = device.createBindGroup({
      layout: multiscatter.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.airs } }, { binding: 2, resource: arrayView(this.multiscatter) },
        { binding: 3, resource: arrayView(this.transmittance) }, { binding: 4, resource: this.lutSampler },
      ],
    });
    const encoder = device.createCommandEncoder({ label: "sky luts" });
    const first = encoder.beginComputePass({ label: "sky transmittance" });
    first.setPipeline(transmittance);
    first.setBindGroup(0, transmittanceGroup);
    first.dispatchWorkgroups(TRANSMITTANCE_SIZE[0] / 8, TRANSMITTANCE_SIZE[1] / 8, AIRS.length);
    first.end();
    const second = encoder.beginComputePass({ label: "sky multiscatter" });
    second.setPipeline(multiscatter);
    second.setBindGroup(0, multiscatterGroup);
    second.dispatchWorkgroups(MULTISCATTER_SIZE[0], MULTISCATTER_SIZE[1], AIRS.length);
    second.end();
    device.queue.submit([encoder.finish()]);
  }

  private bindFields(): void {
    const fields = this.maps[BODY_MAPS.findIndex(map => map.name === SKY_FIELDS.name)]!;
    this.fieldsGroup = this.device.createBindGroup({
      label: "sky bake fields", layout: this.bake.fieldsLayout,
      entries: [{ binding: 0, resource: fields.createView({ dimension: "cube" }) }, { binding: 1, resource: this.fieldsSampler }],
    });
  }

  /** Coarse maps and the sky's stars are the arrival set; the full maps are requested separately. */
  ready(scope?: "refine"): Promise<void> {
    if (scope === "refine" && this.bodyMaps && !lowMemoryDevice(this.device)) {
      if (!this.refineLoading) {
        this.refiningEarth = true;
        // Like the maps themselves: one failure is reported only after everything else has swapped in.
        this.refineLoading = this.loading.then(async () => {
          for (const result of await Promise.allSettled([this.loadMaps(false), this.loadFaint()]))
            if (result.status === "rejected") throw result.reason;
        }).finally(() => { this.refiningEarth = false; });
      }
      return this.refineLoading;
    }
    return this.loading;
  }

  /** Full Earth and the sky's full fields change the sky behind play, never the load veil's readiness. */
  get refining(): boolean { return this.refiningEarth; }

  private async loadMaps(coarse: boolean): Promise<void> {
    const loads = BODY_MAPS.map((map, i) => this.load(`${map.name}${coarse ? "-coarse" : ""}`, i, coarse ? "now" : "next"));
    // A failed map must not report refinement finished while another map can still swap in.
    for (const result of await Promise.allSettled(loads))
      if (result.status === "rejected") throw result.reason;
  }

  private async load(name: string, slot: number, priority: Priority): Promise<void> {
    const map = BODY_MAPS[slot]!;
    const texture = await this.loadBlocks(name, priority);
    // The upload is complete before it replaces its map, and every sky binds it before the old one goes.
    const old = this.maps[slot]!;
    this.maps[slot] = texture;
    if (map.name === SKY_FIELDS.name) {
      this.bindFields();
      this.fieldsLoaded = true;
      this.bake.invalidate();
    }
    this.swapped();
    old.destroy();
  }

  /** The same directly stored BC7 map or array serves hardware compression and core RGBA8, with every mip intact. */
  private async loadBlocks(name: string, priority: Priority): Promise<GPUTexture> {
    const source = readKtx2Array(await (await fetchAsset(`${name}.ktx2`, priority)).arrayBuffer(), name);
    const { width, height, layers, levels } = source, format = bc7SourceFormat(this.device, source);
    const texture = this.device.createTexture({
      label: name, size: [width, height, layers], format, mipLevelCount: levels.length, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    writeBc7Texture(this.device, texture, source);
    return texture;
  }

  /** The faint catalogue (sky-data.ts FAINT_STARS): its stars as filed and the running sum of its cell counts, swapped in whole. */
  private async loadFaint(): Promise<void> {
    const { stars, offsets } = readFaintStars(await (await fetchAsset(`${FAINT_STARS.name}.bin`, "next")).arrayBuffer());
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    const faint = this.device.createBuffer({ label: "sky faint stars", size: stars.byteLength, usage });
    const cells = this.device.createBuffer({ label: "sky faint cells", size: offsets.byteLength, usage });
    this.device.queue.writeBuffer(faint, 0, stars);
    this.device.queue.writeBuffer(cells, 0, offsets);
    const old = [this.faint, this.faintCells];
    this.faint = faint;
    this.faintCells = cells;
    this.swapped();
    for (const buffer of old) buffer.destroy();
  }

  /** The star catalogue (sky-data.ts STARS): every cell's stars, then the cells' offsets, swapped in whole. */
  private async loadStars(): Promise<void> {
    const bytes = await (await fetchAsset(`${STARS.name}.bin`)).arrayBuffer();
    const [, cells, entries] = new Uint32Array(bytes, 0, 3);
    if (cells !== STARS.cells) throw new Error(`${STARS.name}: ${cells} cells a side, not sky-data.ts's ${STARS.cells}`);
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    const starBytes = new Uint8Array(bytes, 16, entries! * 16), cellBytes = new Uint8Array(bytes, 16 + starBytes.byteLength);
    const stars = this.device.createBuffer({ label: "sky stars", size: starBytes.byteLength, usage });
    const list = this.device.createBuffer({ label: "sky cells", size: cellBytes.byteLength, usage });
    this.device.queue.writeBuffer(stars, 0, starBytes);
    this.device.queue.writeBuffer(list, 0, cellBytes);
    const old = [this.stars, this.cells];
    this.stars = stars;
    this.cells = list;
    this.swapped();
    for (const buffer of old) buffer.destroy();
  }
}
