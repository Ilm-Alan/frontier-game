// WebGL2 reads the same measured sky fields and Hipparcos catalogue as engine/sky.ts, painting the fields per pixel
// (sky-backdrop.ts `measuredSkyModule`) where WebGPU reads its bake of them (sky-bake.ts). The catalogue's storage
// buffers become integer 2D textures; their units may share the paint tiles' units because those bind 2D arrays.
import { fetchAsset } from "../engine/assets";
import { decodeBc7 } from "../shared/bc7";
import { BC7_FORMAT, readKtx2Array } from "../shared/ktx2";
import { FAINT_STARS, readFaintStars, SKY_FIELDS, STARS } from "../shared/sky-data";
import { createTexture } from "./gl";

export const SKY_SAMPLERS = ["u_skyFields", "u_skyStars", "u_skyCells", "u_skyFaint", "u_skyFaintCells"] as const;
/** Must match the GL-owned reads in tools/paint-glsl/main.ts. Fits core WebGL2's minimum texture size. */
const CATALOGUE_WIDTH = 1024;
const CELL_OFFSETS = 6 * STARS.cells * STARS.cells + 1;

/** The fields' cube unit and two sky-inactive 2D units (the tiles' array units can be reused). */
export interface SkyUnits { fields: number; stars: number; cells: number; faint: number; faintCells: number }

export class MeasuredSky {
  private readonly fields: WebGLTexture;
  private readonly stars: WebGLTexture;
  private readonly cells: WebGLTexture;
  private readonly faint: WebGLTexture;
  private readonly faintCells: WebGLTexture;
  private readonly loading: Promise<void>;
  private disposed = false;
  /** A changed asset invalidates the renderer's cached environment. */
  revision = 0;
  fieldLevels = 1;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly units: SkyUnits) {
    // The shared backdrop shader interpolates nearest measured texels in f32, avoiding UNORM filter plateaus.
    this.fields = createTexture(gl, units.fields, gl.TEXTURE_CUBE_MAP, "nearest");
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, 0);
    const empty = new Uint8Array(4);
    for (let face = 0; face < 6; face++)
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, empty);
    this.stars = createTexture(gl, units.stars, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, 1, 1, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(4));
    this.cells = createTexture(gl, units.cells, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, CATALOGUE_WIDTH, Math.ceil(CELL_OFFSETS / CATALOGUE_WIDTH), 0, gl.RED_INTEGER, gl.UNSIGNED_INT, null);
    this.faint = createTexture(gl, units.faint, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32UI, 1, 1, 0, gl.RG_INTEGER, gl.UNSIGNED_INT, new Uint32Array(2));
    this.faintCells = createTexture(gl, units.faintCells, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, new Uint32Array(1));
    this.loading = Promise.all([this.loadFields(), this.loadStars(), this.loadFaint()]).then(() => {});
  }

  ready(): Promise<void> { return this.loading; }

  /** These 2D bindings do not disturb the surface program's array textures on the same units. */
  bind(): void {
    const { gl, units } = this;
    gl.activeTexture(gl.TEXTURE0 + units.fields);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.fields);
    gl.activeTexture(gl.TEXTURE0 + units.stars);
    gl.bindTexture(gl.TEXTURE_2D, this.stars);
    gl.activeTexture(gl.TEXTURE0 + units.cells);
    gl.bindTexture(gl.TEXTURE_2D, this.cells);
    gl.activeTexture(gl.TEXTURE0 + units.faint);
    gl.bindTexture(gl.TEXTURE_2D, this.faint);
    gl.activeTexture(gl.TEXTURE0 + units.faintCells);
    gl.bindTexture(gl.TEXTURE_2D, this.faintCells);
  }

  private async loadFields(): Promise<void> {
    const { gl } = this;
    const source = readKtx2Array(await (await fetchAsset(`${SKY_FIELDS.name}.ktx2`)).arrayBuffer(), SKY_FIELDS.name);
    if (source.vkFormat !== BC7_FORMAT.unorm || source.layers !== 6 || source.width !== SKY_FIELDS.size || source.height !== SKY_FIELDS.size)
      throw new Error(`${SKY_FIELDS.name}: expected the linear measured fields' six faces`);
    if (this.disposed) return;
    const bptc = gl.getExtension("EXT_texture_compression_bptc");
    gl.activeTexture(gl.TEXTURE0 + this.units.fields);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.fields);
    source.levels.forEach((blocks, level) => {
      const width = Math.max(1, source.width >> level), height = Math.max(1, source.height >> level);
      const faceBytes = blocks.byteLength / 6;
      for (let face = 0; face < 6; face++) {
        const data = blocks.subarray(face * faceBytes, (face + 1) * faceBytes);
        const target = gl.TEXTURE_CUBE_MAP_POSITIVE_X + face;
        if (bptc) gl.compressedTexImage2D(target, level, bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT, width, height, 0, data);
        else gl.texImage2D(target, level, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, decodeBc7(data, width, height));
      }
    });
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, source.levels.length - 1);
    this.fieldLevels = source.levels.length;
    this.revision++;
  }

  private async loadStars(): Promise<void> {
    const bytes = await (await fetchAsset(`${STARS.name}.bin`)).arrayBuffer();
    const [, cells, entries] = new Uint32Array(bytes, 0, 3);
    if (cells !== STARS.cells) throw new Error(`${STARS.name}: ${cells} cells a side, not sky-data.ts's ${STARS.cells}`);
    if (this.disposed) return;
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + this.units.stars);
    gl.bindTexture(gl.TEXTURE_2D, this.stars);
    this.uploadTable(new Uint32Array(bytes, 16, entries! * 4), 4);
    gl.activeTexture(gl.TEXTURE0 + this.units.cells);
    gl.bindTexture(gl.TEXTURE_2D, this.cells);
    this.uploadTable(new Uint32Array(bytes, 16 + entries! * 16, CELL_OFFSETS), 1);
    this.revision++;
  }

  private async loadFaint(): Promise<void> {
    const { stars, offsets } = readFaintStars(await (await fetchAsset(`${FAINT_STARS.name}.bin`, "next")).arrayBuffer());
    if (this.disposed) return;
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + this.units.faint);
    gl.bindTexture(gl.TEXTURE_2D, this.faint);
    this.uploadTable(stars, 2);
    gl.activeTexture(gl.TEXTURE0 + this.units.faintCells);
    gl.bindTexture(gl.TEXTURE_2D, this.faintCells);
    this.uploadTable(offsets, 1);
    this.revision++;
  }

  /** A row-major table, preserving the catalogue's f32 and packed-f16 bits without a numerical conversion. */
  private uploadTable(data: Uint32Array, channels: 1 | 2 | 4): void {
    const { gl } = this;
    const height = Math.ceil(data.length / (CATALOGUE_WIDTH * channels));
    const length = CATALOGUE_WIDTH * height * channels;
    const padded = data.length === length ? data : new Uint32Array(length);
    if (padded !== data) padded.set(data);
    const [internal, format] = channels === 4 ? [gl.RGBA32UI, gl.RGBA_INTEGER] : channels === 2 ? [gl.RG32UI, gl.RG_INTEGER] : [gl.R32UI, gl.RED_INTEGER];
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, CATALOGUE_WIDTH, height, 0, format, gl.UNSIGNED_INT, padded);
  }

  dispose(): void {
    this.disposed = true;
    this.gl.deleteTexture(this.fields);
    this.gl.deleteTexture(this.stars);
    this.gl.deleteTexture(this.cells);
    this.gl.deleteTexture(this.faint);
    this.gl.deleteTexture(this.faintCells);
  }
}
