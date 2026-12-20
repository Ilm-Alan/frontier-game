// Open ground: a zone's height grid, the one shape walking, pathing, the camera and the drawn mesh all read. A grid of
// heights `cell` metres apart, each square cut in two triangles along the diagonal from its north-west corner to its
// south-east one (x east, z south), so a point's height is its triangle's plane and the drawn mesh is the walked one.
// A zone's grid is a built file (build/terrain), the same bytes on the server and in the browser, provided before the
// zone's geometry is first asked for (world.ts zoneGeometry).
import type { Box } from "./ground";

/**
 * A height grid: `heights[row * width + column]` metres at (x0 + column × cell, z0 + row × cell). `solids` is what
 * stands or lies on it that a body cannot pass: SOLID_NUMBERS numbers each, its west, north, east and south sides,
 * its bottom and its top (metres), and its kind (SOLID): `top`, a prop, vehicle, flat rock or a building's stepped
 * shape a body stands on and jumps over; `wall`, a full-height wall, pointed spire or keep-out (solid from its bottom
 * all the way up, never stood on or jumped over); `glass`, a sheet stood on that takes no mark from a foot and hides
 * nothing behind it (a pond, a glasshouse's roof); or `post`, a tall slim made thing (a pylon, a mast, a standing pole)
 * that blocks all the way up and is too slight for a map. Low jumpable props and vehicles on open ground always use
 * `top`, never `wall` or `post`; so does a building, its solids following its drawn roof, never one box about it.
 */
export interface Terrain {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  readonly width: number;
  readonly depth: number;
  readonly heights: Float32Array;
  readonly solids?: Float32Array;
}
export const SOLID_NUMBERS = 7;
export const SOLID = { top: 0, wall: 1, glass: 2, post: 3 } as const;
/**
 * The solids on open ground (`Terrain.solids`) as boxes: rock and posts, a wall or a top to stand on, named `ground-…`,
 * and glass, a sheet to stand on, named `glass-…`.
 */
export function groundSolids(terrain: Terrain | undefined): Box[] {
  const solids = terrain?.solids, boxes: Box[] = [];
  if (!solids) return boxes;
  for (let i = 0; i < solids.length; i += SOLID_NUMBERS) {
    const west = solids[i]!, north = solids[i + 1]!, east = solids[i + 2]!, south = solids[i + 3]!, bottom = solids[i + 4]!, top = solids[i + 5]!, kind = solids[i + 6]!;
    boxes.push({
      id: `${kind === SOLID.glass ? "glass" : "ground"}-${i / SOLID_NUMBERS}`, center: [(west + east) / 2, (bottom + top) / 2, (north + south) / 2],
      size: [east - west, top - bottom, south - north], kind: kind === SOLID.wall || kind === SOLID.post ? "WALL" : "FIXTURE",
    });
  }
  return boxes;
}

/**
 * The steepest ground a body stands or walks on, as rise over run (50°): steeper ground stops a walker like a wall,
 * and a body that lands on it slides down it (DESIGN).
 */
export const WALK_SLOPE = Math.tan(50 * Math.PI / 180);

/** The square holding (x, z), clamped to the grid, and the point's place in it (0 to 1 east and south). */
function squareAt(terrain: Terrain, x: number, z: number, out: { column: number; row: number; u: number; v: number }): void {
  const gx = Math.min(terrain.width - 1, Math.max(0, (x - terrain.x0) / terrain.cell));
  const gz = Math.min(terrain.depth - 1, Math.max(0, (z - terrain.z0) / terrain.cell));
  out.column = Math.min(terrain.width - 2, Math.floor(gx));
  out.row = Math.min(terrain.depth - 2, Math.floor(gz));
  out.u = gx - out.column;
  out.v = gz - out.row;
}
const square = { column: 0, row: 0, u: 0, v: 0 };

/** The ground's height at (x, z); past the grid's edge, the edge's own. */
export function terrainHeight(terrain: Terrain, x: number, z: number): number {
  squareAt(terrain, x, z, square);
  const { column, row, u, v } = square, { heights, width } = terrain, i = row * width + column;
  const nw = heights[i]!, ne = heights[i + 1]!, sw = heights[i + width]!, se = heights[i + width + 1]!;
  return u >= v ? nw + u * (ne - nw) + v * (se - ne) : nw + u * (se - sw) + v * (sw - nw);
}

/** How the ground at (x, z) rises to the east and to the south, metres a metre, into `out`; its steepness returned. */
export function terrainSlope(terrain: Terrain, x: number, z: number, out: [number, number] = [0, 0]): number {
  squareAt(terrain, x, z, square);
  const { column, row, u, v } = square, { heights, width, cell } = terrain, i = row * width + column;
  const nw = heights[i]!, ne = heights[i + 1]!, sw = heights[i + width]!, se = heights[i + width + 1]!;
  out[0] = (u >= v ? ne - nw : se - sw) / cell;
  out[1] = (u >= v ? se - ne : sw - nw) / cell;
  return Math.hypot(out[0], out[1]);
}

/** Whether (x, z) lies on the grid: past its edge there is no ground to stand on. */
export const onTerrain = (terrain: Terrain, x: number, z: number): boolean =>
  x >= terrain.x0 && z >= terrain.z0 && x <= terrain.x0 + (terrain.width - 1) * terrain.cell && z <= terrain.z0 + (terrain.depth - 1) * terrain.cell;

/** Whether a body may stand at (x, z): on the grid, on ground no steeper than WALK_SLOPE. */
export const standsOn = (terrain: Terrain, x: number, z: number): boolean =>
  onTerrain(terrain, x, z) && terrainSlope(terrain, x, z) <= WALK_SLOPE;

// ---- the built file ---------------------------------------------------------------------------------------------

const MAGIC = 0x52455446; // "FTER"
const VERSION = 2;
/** Bytes ahead of the heights: magic, version, width, depth (u32), x0, z0, cell, metres a count (f32). */
const HEADER = 32;
/** Metres one stored count stands for: heights are whole centimetres, the same on every machine that reads them. */
export const TERRAIN_UNIT = 0.01;

/**
 * A grid as its file: little-endian header, then width × depth signed 16-bit heights in TERRAIN_UNIT, then how many
 * solids stand on it (u32) and each one's SOLID_NUMBERS numbers (f32).
 */
export function writeTerrain(terrain: Terrain): Uint8Array {
  const { width, depth, heights } = terrain, solids = terrain.solids ?? new Float32Array(0), after = HEADER + width * depth * 2;
  if (solids.length % SOLID_NUMBERS) throw new Error("terrain solids are cut short");
  const bytes = new Uint8Array(after + 4 + solids.length * 4), view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true); view.setUint32(4, VERSION, true); view.setUint32(8, width, true); view.setUint32(12, depth, true);
  view.setFloat32(16, terrain.x0, true); view.setFloat32(20, terrain.z0, true); view.setFloat32(24, terrain.cell, true); view.setFloat32(28, TERRAIN_UNIT, true);
  for (let i = 0; i < width * depth; i++) {
    const count = Math.round(heights[i]! / TERRAIN_UNIT);
    if (count < -32768 || count > 32767) throw new Error(`terrain height ${heights[i]} m is beyond its file's range`);
    view.setInt16(HEADER + i * 2, count, true);
  }
  view.setUint32(after, solids.length / SOLID_NUMBERS, true);
  for (let i = 0; i < solids.length; i++) view.setFloat32(after + 4 + i * 4, solids[i]!, true);
  return bytes;
}

/** The grid a terrain file holds, and what stands on it. */
export function readTerrain(bytes: ArrayBuffer | Uint8Array): Terrain {
  const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
  if (view.byteLength < HEADER || view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== VERSION) throw new Error("not a terrain file of this build");
  const width = view.getUint32(8, true), depth = view.getUint32(12, true), unit = view.getFloat32(28, true), after = HEADER + width * depth * 2;
  if (width < 2 || depth < 2 || view.byteLength < after + 4) throw new Error("terrain file is cut short");
  const count = view.getUint32(after, true);
  if (view.byteLength !== after + 4 + count * SOLID_NUMBERS * 4) throw new Error("terrain file is cut short");
  const heights = new Float32Array(width * depth), solids = new Float32Array(count * SOLID_NUMBERS);
  for (let i = 0; i < heights.length; i++) heights[i] = view.getInt16(HEADER + i * 2, true) * unit;
  for (let i = 0; i < solids.length; i++) solids[i] = view.getFloat32(after + 4 + i * 4, true);
  return { x0: view.getFloat32(16, true), z0: view.getFloat32(20, true), cell: view.getFloat32(24, true), width, depth, heights, ...(count ? { solids } : {}) };
}

// ---- each zone's grid ------------------------------------------------------------------------------------------

const provided = new Map<string, Terrain>();
/** Hands zone `zoneId` its grid (the server at start, the client before the zone's first frame). */
export function provideTerrain(zoneId: string, terrain: Terrain): void {
  provided.set(zoneId, terrain);
}
/** Zone `zoneId`'s grid, or undefined before it is provided or for a zone without open ground. */
export const terrainOf = (zoneId: string): Terrain | undefined => provided.get(zoneId);
