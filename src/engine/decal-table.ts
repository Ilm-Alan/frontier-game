// The decals' table the renderer holds (decal.ts marks with it): each root's decals (src/engine/pack-format.ts
// PackDecal) as DECAL_VEC4S texels a decal (DECAL_SLOTS), and a header for each space the root's meshes lie in (its own,
// and each anchor's that carries a mesh): the root's cell grid (src/shared/decal-grid.ts, as the pack carries it), its
// first decal, and the matrix from that space to the root's. A mesh draws with its space's header; an instanced mesh's
// copies share one mesh space and take none. Rows of DECAL_TABLE_WIDTH texels: the decals' rgba32float, the grids'
// rgba32uint (a cell a texel, its eight 16-bit slots).
import { linearColor } from "../shared/look";
import { SHAPE_POINTS, type Shape2D } from "../shared/shapes";
import { WEAR_CAUSES, type PackDecal, type PackMesh, type PackRoot } from "./pack-format";
import { RangePool, type Range } from "./ranges";

/** Texels a decal (and a header) takes. */
export const DECAL_VEC4S = 10;
/** Decals and headers the table holds. */
export const DECAL_CAPACITY = 8192;
/** Texels a row of either texture. */
export const DECAL_TABLE_WIDTH = 1024;
/** Rows of the grid texture: its cells. */
export const DECAL_GRID_ROWS = 256;
/** Rows of the decal texture. */
export const DECAL_ROWS = (DECAL_CAPACITY * DECAL_VEC4S) / DECAL_TABLE_WIDTH;
/** The header for a mesh without decals (world.ts Instance marks.x). */
export const NO_DECALS = 0xffffffff;

/**
 * A decal's texels: `center` (xyz, half extent along n), `u` (xyz, half along u), `v` (xyz, half along v), `mark` (kind
 * DECAL_KINDS, onto bits, feather, shape: 0 circle, 1 rounded rectangle, n ≥ 3 a polygon of n points), `shape` (4
 * texels: the circle's radius; the rectangle's w, h, r; the polygon's points two a texel), `color` (linear rgb and
 * opacity; a wear mark's amount in w), `finish` (roughness, relief, the image's layer or the wear's cause, paint's worn).
 */
export const DECAL_SLOTS = { center: 0, u: 1, v: 2, mark: 3, shape: 4, color: 8, finish: 9 } as const;
export const DECAL_KINDS = ["paint", "image", "wear"] as const;
const KIND = Object.fromEntries(DECAL_KINDS.map((kind, i) => [kind, i])) as Record<(typeof DECAL_KINDS)[number], number>;

/** A shape's code and its four texels (DECAL_SLOTS.mark's w, DECAL_SLOTS.shape). */
function encodeShape(shape: Shape2D, out: Float32Array, at: number): number {
  switch (shape.kind) {
    case "circle":
      out[at] = shape.radius;
      return 0;
    case "roundRect":
      out.set([shape.w, shape.h, shape.r], at);
      return 1;
    case "polygon":
      if (shape.points.length < 3 || shape.points.length > SHAPE_POINTS) throw new Error(`a decal's polygon has ${shape.points.length} points, 3 to ${SHAPE_POINTS}`);
      shape.points.forEach(([x, y], i) => out.set([x, y], at + i * 2));
      return shape.points.length;
  }
}

/** A decal's DECAL_VEC4S texels at `out[at]`; an image decal's picture is its layer in the effect array. */
function encodeDecal(decal: PackDecal, imageLayer: (name: string) => number, out: Float32Array, at: number): void {
  const { center, u, v, half, mark } = decal;
  const slot = (name: keyof typeof DECAL_SLOTS) => at + DECAL_SLOTS[name] * 4;
  out.set([...center, half[2]], slot("center"));
  out.set([...u, half[0]], slot("u"));
  out.set([...v, half[1]], slot("v"));
  const shape = encodeShape(mark.kind === "image" ? { kind: "roundRect", w: 2 * half[0], h: 2 * half[1], r: 0 } : mark.shape, out, slot("shape"));
  out.set([KIND[mark.kind], decal.onto, decal.feather, shape], slot("mark"));
  if (mark.kind === "wear") {
    out.set([0, 0, 0, mark.amount], slot("color"));
    out.set([0, 0, WEAR_CAUSES.indexOf(mark.cause), 0], slot("finish"));
  } else {
    out.set([...(mark.kind === "paint" ? linearColor(mark.color) : [1, 1, 1]), mark.opacity], slot("color"));
    out.set([mark.rough, mark.kind === "paint" ? mark.relief : 0, mark.kind === "image" ? imageLayer(mark.image) : 0,
      mark.kind === "paint" ? mark.worn ?? 0 : 0], slot("finish"));
  }
}

/** Texel rows of a table changed by an `add`: [first, end). */
type Rows = [number, number];

/** A root's place in the table (`DecalTable.add`): its headers and decals, and its grid's cells; `remove` gives them back. */
export interface DecalEntry { readonly decals: Range; readonly cells: Range }

/** The renderer's decals: the CPU copy of the two textures, filled root by root as packs load and freed as they go. */
export class DecalTable {
  /** The decals' texture: DECAL_ROWS rows of DECAL_TABLE_WIDTH rgba32float texels. */
  readonly decals = new Float32Array(DECAL_ROWS * DECAL_TABLE_WIDTH * 4);
  /** The grids' texture: DECAL_GRID_ROWS rows of DECAL_TABLE_WIDTH rgba32uint texels. */
  readonly cells = new Uint32Array(DECAL_GRID_ROWS * DECAL_TABLE_WIDTH * 4);
  private readonly decalPool = new RangePool(DECAL_CAPACITY);
  private readonly cellPool = new RangePool(DECAL_GRID_ROWS * DECAL_TABLE_WIDTH);

  /**
   * A root's decals into the table, with a header for its own space and one for each anchor carrying a mesh; its grid's
   * cells are the pack's (`decalCells`, pack.ts Pack). Returns each mesh's header (null for none: the root has no
   * decals, or the mesh is instanced), the rows to upload and its entry (null without decals).
   */
  add(root: PackRoot, decalCells: Uint32Array, imageLayer: (name: string) => number): { header: (mesh: PackMesh) => number | null; decalRows: Rows; gridRows: Rows; entry: DecalEntry | null } {
    const decals = root.decals ?? [];
    if (!decals.length) return { header: () => null, decalRows: [0, 0], gridRows: [0, 0], entry: null };
    const grid = root.decalGrid;
    if (!grid) throw new Error(`${root.name}: decals without their grid`);
    const anchors = [...new Set(root.meshes.flatMap(mesh => (mesh.anchor && !mesh.instances ? [mesh.anchor] : [])))];
    const frames = [null, ...anchors.map(name => {
      const anchor = root.anchors.find(candidate => candidate.name === name);
      if (!anchor) throw new Error(`${root.name}: no anchor ${name}`);
      return anchor.matrix;
    })];
    const cells = grid.size[0] * grid.size[1], entries = frames.length + decals.length;
    const first = this.decalPool.allocate(entries);
    if (first === null) throw new Error(`${root.name}: decal capacity ${DECAL_CAPACITY} exceeded`);
    const cellBase = this.cellPool.allocate(cells);
    if (cellBase === null) {
      this.decalPool.release(first, entries);
      throw new Error(`${root.name}: decal grid capacity exceeded`);
    }
    const decalBase = first + frames.length;
    this.cells.set(decalCells.subarray(grid.cell * 4, (grid.cell + cells) * 4), cellBase * 4);
    const texel = DECAL_VEC4S * 4;
    frames.forEach((m, k) => {
      const at = (first + k) * texel;
      this.decals.set([grid.origin[0], grid.origin[1], grid.size[0], grid.size[1], cellBase, decalBase, decals.length, m ? 1 : 0], at);
      this.decals.set(m ? [m[0]!, m[4]!, m[8]!, m[12]!, m[1]!, m[5]!, m[9]!, m[13]!, m[2]!, m[6]!, m[10]!, m[14]!] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], at + 8);
    });
    decals.forEach((decal, i) => encodeDecal(decal, imageLayer, this.decals, (decalBase + i) * texel));
    const rows = (from: number, to: number): Rows => [Math.floor(from / DECAL_TABLE_WIDTH), Math.ceil(to / DECAL_TABLE_WIDTH)];
    return {
      header: mesh => (mesh.instances ? null : first + (mesh.anchor ? 1 + anchors.indexOf(mesh.anchor) : 0)),
      decalRows: rows(first * DECAL_VEC4S, (first + entries) * DECAL_VEC4S), gridRows: rows(cellBase, cellBase + cells),
      entry: { decals: { start: first, count: entries }, cells: { start: cellBase, count: cells } },
    };
  }

  /** A root's headers, decals and cells back for the next root to take (its meshes' headers are dead after). */
  remove(entry: DecalEntry): void {
    this.decalPool.release(entry.decals.start, entry.decals.count);
    this.cellPool.release(entry.cells.start, entry.cells.count);
  }
}
