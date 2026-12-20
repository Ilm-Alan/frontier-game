// One shipped BC7 payload serves optional hardware compression and core RGBA8 devices. Decoding happens only at
// load, one mip at a time; neither a third-party transcoder nor a second source asset is needed.
import { decodeBc7 } from "../shared/bc7";
import { BC7_FORMAT, type Ktx2Array } from "../shared/ktx2";

export function bc7TextureFormat(device: Pick<GPUDevice, "features">, srgb = false): GPUTextureFormat {
  if (device.features.has("texture-compression-bc")) return srgb ? "bc7-rgba-unorm-srgb" : "bc7-rgba-unorm";
  return srgb ? "rgba8unorm-srgb" : "rgba8unorm";
}

/** Uploads all layers and mips, covering full physical BC blocks even when the virtual mip is under four texels. */
export function writeBc7Texture(device: GPUDevice, texture: GPUTexture, source: Ktx2Array): void {
  const compressed = texture.format === "bc7-rgba-unorm" || texture.format === "bc7-rgba-unorm-srgb";
  source.levels.forEach((blocks, level) => {
    const width = Math.max(1, source.width >> level), height = Math.max(1, source.height >> level);
    const block = compressed ? 4 : 1, bytes = compressed ? 16 : 4;
    const columns = Math.ceil(width / block), rows = Math.ceil(height / block);
    const data = compressed ? blocks : decodeBc7(blocks, width, height, source.layers);
    device.queue.writeTexture({ texture, mipLevel: level }, data, { bytesPerRow: columns * bytes, rowsPerImage: rows },
      [columns * block, rows * block, source.layers]);
  });
}

/** Format carried by the file, never a colour-space conversion during decode. */
export function bc7SourceFormat(device: Pick<GPUDevice, "features">, source: Ktx2Array): GPUTextureFormat {
  return bc7TextureFormat(device, source.vkFormat === BC7_FORMAT.srgb);
}
