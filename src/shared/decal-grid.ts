// The grid a root's decals are found by (src/engine/pack-format.ts PackDecal): 1 m cells over the root's XZ, each
// listing the decals whose box reaches over it, so the material pass tests a pixel against its cell's few decals and
// no others. The pack writer builds it and ships it in the pack (build/core/pack.ts); the renderer copies it as is.

/** A cell's side, metres. */
export const DECAL_CELL = 1;
/** Decals a cell lists at most: one RGBA32 texel of 16-bit slots in the renderer's grid textures. */
export const DECAL_CELL_SLOTS = 8;
/** An empty slot; a cell's decals fill its slots in order, so the first empty one ends it. */
export const DECAL_EMPTY = 0xffff;

/** A decal's box (PackDecal's): centre, unit u and v, half extents along u, v and u × v. */
export interface DecalBox {
  readonly center: readonly [number, number, number];
  readonly u: readonly [number, number, number];
  readonly v: readonly [number, number, number];
  readonly half: readonly [number, number, number];
}

/** The grid: its first cell's corner (x, z, whole metres), its cells along x and z, and DECAL_CELL_SLOTS slots a cell, row by row along x. */
export interface DecalGrid { origin: [number, number]; size: [number, number]; cells: Uint16Array }

/** The XZ bounds of a decal's box: min x, min z, max x, max z. */
export function decalReach(box: DecalBox): [number, number, number, number] {
  const { center: c, u, v, half } = box;
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  // The box's half width along x and z: the sum of its axes' reach.
  const reach = (k: number) => Math.abs(u[k]!) * half[0] + Math.abs(v[k]!) * half[1] + Math.abs(n[k]!) * half[2];
  return [c[0] - reach(0), c[2] - reach(2), c[0] + reach(0), c[2] + reach(2)];
}

/** The grid over `decals`; throws when a cell would list more than DECAL_CELL_SLOTS. */
export function buildDecalGrid(decals: readonly DecalBox[]): DecalGrid {
  if (!decals.length) return { origin: [0, 0], size: [0, 0], cells: new Uint16Array(0) };
  if (decals.length >= DECAL_EMPTY) throw new Error(`decal grid: ${decals.length} decals, at most ${DECAL_EMPTY - 1} a root`);
  const reaches = decals.map(decalReach);
  const x0 = Math.floor(Math.min(...reaches.map(r => r[0])) / DECAL_CELL), z0 = Math.floor(Math.min(...reaches.map(r => r[1])) / DECAL_CELL);
  const x1 = Math.floor(Math.max(...reaches.map(r => r[2])) / DECAL_CELL), z1 = Math.floor(Math.max(...reaches.map(r => r[3])) / DECAL_CELL);
  const width = x1 - x0 + 1, height = z1 - z0 + 1;
  const cells = new Uint16Array(width * height * DECAL_CELL_SLOTS).fill(DECAL_EMPTY);
  const counts = new Uint8Array(width * height);
  reaches.forEach(([minX, minZ, maxX, maxZ], index) => {
    for (let z = Math.floor(minZ / DECAL_CELL) - z0; z <= Math.floor(maxZ / DECAL_CELL) - z0; z++)
      for (let x = Math.floor(minX / DECAL_CELL) - x0; x <= Math.floor(maxX / DECAL_CELL) - x0; x++) {
        const cell = z * width + x, count = counts[cell]!;
        if (count >= DECAL_CELL_SLOTS)
          throw new Error(`decal grid: the cell at x ${(x + x0) * DECAL_CELL}, z ${(z + z0) * DECAL_CELL} holds more than ${DECAL_CELL_SLOTS} decals (decal ${index} is one too many)`);
        cells[cell * DECAL_CELL_SLOTS + count] = index;
        counts[cell] = count + 1;
      }
  });
  return { origin: [x0 * DECAL_CELL, z0 * DECAL_CELL], size: [width, height], cells };
}
