import { fetchAsset } from "../engine/assets";
import { readKtx2Array } from "../shared/ktx2";
import { encodeRecipes, PAINT_TILE, tileLayout } from "../shared/recipes";
import { createTexture } from "./gl";
import { lowMemoryGraphics } from "../engine/resource-tier";

/** A one-texel array on each tile unit, so the surface programs always sample an array there. */
export function placeholderTiles(gl: WebGL2RenderingContext, units: { a: number; b: number }): void {
  for (const unit of [units.a, units.b]) {
    createTexture(gl, unit, gl.TEXTURE_2D_ARRAY, "nearest");
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
  }
}

/**
 * Streams the tiles onto units `units.a` (colour, sRGB, and cavity) and `units.b` (bend, roughness, metalness):
 * repeating, trilinear and as anisotropic as the GPU allows; then rewrites the recipe table on `recipes` to name them.
 * Without BPTC, or with a file that does not match the layout (a warning), nothing changes.
 */
export async function loadTiles(gl: WebGL2RenderingContext, units: { a: number; b: number }, recipes: number): Promise<void> {
  const bptc = gl.getExtension("EXT_texture_compression_bptc");
  if (!bptc) return;
  const coarse = lowMemoryGraphics(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, true);
  const size = coarse ? PAINT_TILE.coarseSize : PAINT_TILE.size;
  const { layers } = tileLayout(), levels = Math.log2(size) + 1;
  try {
    const files = await Promise.all((["a", "b"] as const).map(async map => {
      const name = `${PAINT_TILE.assets[map]}${coarse ? "-coarse" : ""}.ktx2`;
      const file = readKtx2Array(await (await fetchAsset(name)).arrayBuffer(), name);
      if (file.size !== size || file.layers !== layers || file.levels.length !== levels)
        throw new Error(`${name}: ${file.layers} layers of ${file.size}², ${file.levels.length} levels; the layout wants ${layers} of ${size}², ${levels} (bun run build --tiles)`);
      return [map, file] as const;
    }));
    const anisotropy = gl.getExtension("EXT_texture_filter_anisotropic");
    for (const [map, file] of files) {
      const format = map === "a" ? bptc.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT : bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT;
      createTexture(gl, units[map], gl.TEXTURE_2D_ARRAY, "mipmap");
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, format, size, size, layers);
      file.levels.forEach((bytes, level) => {
        const mipSize = size >> level;
        gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, 0, mipSize, mipSize, layers, format, bytes);
      });
      if (anisotropy) gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
    }
    const table = encodeRecipes(true);
    gl.activeTexture(gl.TEXTURE0 + recipes);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, table.width, table.height, gl.RGBA, gl.FLOAT, table.data);
  } catch (error) {
    console.warn(`paint tiles: ${error instanceof Error ? error.message : String(error)}; surfaces stay in their flat colour`);
  }
}
