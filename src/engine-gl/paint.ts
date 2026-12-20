// The GLSL that reads the paint recipe and decal tables for the compatibility renderer; WGSL paint and decals stay the WebGPU engine's.
import { DECAL_TABLE_WIDTH } from "../engine/decal-table";

export function recipeTexelGlsl(sampler: string): string {
  return /* glsl */ `
vec4 paintRecipeTexel(uint row, uint slot) { return texelFetch(${sampler}, ivec2(int(slot), int(row)), 0); }
`;
}

export function tileTexelsGlsl(a: string, b: string): string {
  return /* glsl */ `
vec4 paintTileA(float layer, vec2 st, vec2 dx, vec2 dy) { return textureGrad(${a}, vec3(st, layer), dx, dy); }
vec4 paintTileB(float layer, vec2 st, vec2 dx, vec2 dy) { return textureGrad(${b}, vec3(st, layer), dx, dy); }
`;
}

export function decalLoadersGlsl(decals: string, grid: string): string {
  const W = DECAL_TABLE_WIDTH;
  return /* glsl */ `
vec4 decalTexel(uint i) { return texelFetch(${decals}, ivec2(int(i % ${W}u), int(i / ${W}u)), 0); }
uvec4 loadDecalCell(int index) { return texelFetch(${grid}, ivec2(index % ${W}, index / ${W}), 0); }
`;
}
