// The compatibility renderer's layered textures: the effect layers (flipbooks and image decals by name, canvases
// drawn in), a 2D array on its own texture unit.
import { assetUrl } from "../engine/assets";
import { createTexture, loadBitmap } from "./gl";

/**
 * Layered RGBA8 textures with mips, `size`² a layer: the effect layers (512² flipbooks and canvases, as on WebGPU; 64
 * layers occupy 85⅓ MiB) and the screens sheet (a painted picture's page each). Named on first request; each loads
 * behind it.
 */
export class EffectLayers {
  /** The effect layers' size. */
  static readonly SIZE = 512;
  private readonly layers = new Map<string, number>();
  private readonly pending: Promise<void>[] = [];
  private readonly texture: WebGLTexture;
  private readonly scratch: OffscreenCanvas;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly unit: number, readonly size = EffectLayers.SIZE, private readonly capacity = 64) {
    this.scratch = new OffscreenCanvas(size, size);
    this.texture = createTexture(gl, unit, gl.TEXTURE_2D_ARRAY, "mipmap");
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(size) + 1, gl.SRGB8_ALPHA8, size, size, capacity);
  }

  layer(name: string): number {
    const known = this.layers.get(name);
    if (known !== undefined) return known;
    const layer = this.take(name);
    this.pending.push(this.load(name, layer));
    return layer;
  }

  async ready(): Promise<void> {
    while (this.pending.length) await Promise.all(this.pending.splice(0));
  }

  /** Draws `source` into the layer called `name`, taking a layer the first time. */
  upload(name: string, source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): number {
    const layer = this.layers.get(name) ?? this.take(name);
    const context = this.scratch.getContext("2d")!;
    context.clearRect(0, 0, this.size, this.size);
    context.drawImage(source, 0, 0, this.size, this.size);
    this.write(layer, this.scratch);
    return layer;
  }

  private take(name: string): number {
    const layer = this.layers.size;
    if (layer >= this.capacity) throw new Error(`texture array full: ${name}`);
    this.layers.set(name, layer);
    return layer;
  }

  private async load(name: string, layer: number): Promise<void> {
    const image = await loadBitmap(assetUrl(`${name}.webp`), this.size);
    this.write(layer, image);
    image.close();
  }

  private write(layer: number, source: OffscreenCanvas | ImageBitmap): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, this.size, this.size, 1, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }
}
