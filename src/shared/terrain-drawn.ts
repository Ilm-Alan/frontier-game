// Open ground as it is drawn (build/terrain/pack.ts chunkMesh): the walked grid (terrain.ts) everywhere but near a
// face, where each grid square is drawn finer, the face's dust banked against its foot and its lip rounded over. The
// build draws that shape and the view stands people, machines, prints and paint on it, so feet meet what is drawn;
// walking, pathing and the server keep the grid.
import { terrainHeight, WALK_SLOPE, type Terrain } from "./terrain";

/**
 * Steep ground drawn finer than the walked grid (scarpMesh). The brief: a scarp is the floor's own rock broken open, a
 * lava tube's fallen roof or a fault's face, its rock in narrow ribs and slabs a stride or two across, the floor's
 * dust banked against its foot in an apron that curves up into it, and a lip where the dust breaks over its top. From
 * its foot a player sees rock rising out of dust, no line where one meets the other and no fold where the grid bends.
 * `split`: each grid square drawn as so many squares each way; `slope`: the degrees between which ground steepening
 * toward a face is drawn so too. `apron`: of how far the grid's smoothed shape stands over the walked ground at a
 * face's foot, the share drawn as banked dust, and at most (m), little, as a narrow trench's whole bed is a foot;
 * `lip`: how far it may lie under at a crest. `ribs`: the face's own relief, sharp-crested, how far a rib stands out of
 * it or a cleft sinks in (m), about how wide one is (m) and how much longer it runs up the face than across. `dust`:
 * how much a metre of apron lowers a point's rockness, so the bank is dust. Drawn on the grid's own 2.5 m triangles, a
 * trench wall read as folded card, its tone breaking at every fold, and its foot as a crease along the floor. Raised a
 * metre toward its smoothed shape, a narrow trench's bed swallowed a captain's legs. Standing on the walked grid under
 * it, captains and machines floated up to 30 cm over a rounded lip and sank into the banked dust.
 */
export const SCARP = { split: 3, slope: [25, 40], apron: [0.7, 0.2], lip: 0.3, ribs: [0.6, 3, 0.35], dust: 3 } as const;
/**
 * Each grid point's rockness (src/shared/recipes.ts SCARP_SHARE), 0 … 1: whole inside a face, `edge` where the face
 * meets ground that holds a walker, and falling over the `band`'s points beyond it, one by one, to none; on ground
 * that steepens between `slope`'s ends (degrees), as much as `steep`, so rock creeps onto the steep foot of any face.
 * The face and the ground once each painted their own up to the grid's triangles: wherever they met, at a foot or a
 * lip, the floor's pocked dust stopped at a hard line along the triangles' edges.
 */
export const ROCKNESS = { edge: 0.73, band: [0.43, 0.18], slope: [35, 50], steep: 0.43 } as const;

/** The uniform cubic B-spline's four weights at `t` (0 … 1) between its middle two points, and their slopes. */
const spline = (t: number): readonly [number, number, number, number] => { const u = 1 - t; return [u * u * u / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; };
const splineSlope = (t: number): readonly [number, number, number, number] => [-(1 - t) * (1 - t) / 2, (3 * t * t - 4 * t) / 2, (-3 * t * t + 2 * t + 1) / 2, t * t / 2];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Smoothstep of `t` clamped to 0 … 1. */
export const smooth = (t: number): number => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };

/**
 * A zone's steep ground: each grid point's rockness, as the spare paint byte (128 + 127 × rockness) every part there
 * carries, and how much of SCARP's fine shape it takes (`band`): whole where a face touches it, half a point out, and
 * as much within the rockness's band of a face on ground steepening between SCARP's `slope` ends, so a trench's
 * steep lip is drawn fine with its wall (and the floor's hills, far from any face, are not).
 */
export interface Scarps { rocky: Uint8Array; band: Float32Array }
const SCARPS = new WeakMap<Terrain, Scarps>();
export function scarps(terrain: Terrain): Scarps {
  const known = SCARPS.get(terrain);
  if (known) return known;
  const { heights, width, depth, cell } = terrain;
  const at = (column: number, row: number): number => heights[Math.min(depth - 1, Math.max(0, row)) * width + Math.min(width - 1, Math.max(0, column))]!;
  const steep = (a: number, b: number): boolean => Math.hypot(a, b) / cell > WALK_SLOPE;
  // Each square that holds a face (either of its halves too steep), and how many of each point's four squares do.
  const faces = new Uint8Array(width * depth);
  for (let row = 0; row < depth - 1; row++) for (let column = 0; column < width - 1; column++) {
    const hnw = at(column, row), hne = at(column + 1, row), hsw = at(column, row + 1), hse = at(column + 1, row + 1);
    if (!(steep(hne - hnw, hse - hne) || steep(hse - hsw, hsw - hnw))) continue;
    for (const [c, r] of [[column, row], [column + 1, row], [column, row + 1], [column + 1, row + 1]] as const) faces[r * width + c]!++;
  }
  // How many points each lies from the nearest point a face touches (Chebyshev), as far as the band reaches.
  const reach = ROCKNESS.band.length, away = new Uint8Array(width * depth).fill(reach + 1);
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++) {
    if (!faces[row * width + column]) continue;
    for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) {
      const r = row + dr, c = column + dc;
      if (r < 0 || c < 0 || r >= depth || c >= width) continue;
      const i = r * width + c;
      away[i] = Math.min(away[i]!, Math.max(Math.abs(dr), Math.abs(dc)));
    }
  }
  const [from, to] = ROCKNESS.slope.map(degrees => Math.tan(degrees * Math.PI / 180)) as [number, number];
  const [lean, steepest] = SCARP.slope.map(degrees => Math.tan(degrees * Math.PI / 180)) as [number, number];
  const out = new Uint8Array(width * depth), band = new Float32Array(width * depth);
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++) {
    const i = row * width + column, near = away[i]!;
    const slope = Math.hypot(at(column + 1, row) - at(column - 1, row), at(column, row + 1) - at(column, row - 1)) / (2 * cell);
    const banded = faces[i] === 4 ? 1 : near === 0 ? ROCKNESS.edge : ROCKNESS.band[near - 1] ?? 0;
    const rocky = Math.max(banded, ROCKNESS.steep * Math.min(1, Math.max(0, (slope - from) / (to - from))));
    out[i] = 128 + Math.round(127 * rocky);
    band[i] = Math.max(1 - near / 2, 0, near <= reach ? smooth((slope - lean) / (steepest - lean)) : 0);
  }
  const found = { rocky: out, band };
  SCARPS.set(terrain, found);
  return found;
}

/** Whether grid square (`column`, `row`) (its north-west corner) is drawn in the fine shape: any corner of it in the band. */
export function drawnFine(terrain: Terrain, column: number, row: number): boolean {
  const { width, depth } = terrain, { band } = scarps(terrain);
  const c = Math.min(width - 2, Math.max(0, column)), r = Math.min(depth - 2, Math.max(0, row)), i = r * width + c;
  return Math.max(band[i]!, band[i + 1]!, band[i + width]!, band[i + width + 1]!) > 0;
}

/**
 * The fine shape at fine lattice point (`fc`, `fr`), SCARP.split to a grid square each way: the walked grid's height,
 * and how far it is drawn over it (`raised`): toward the grid's smoothed shape where that stands over it (the apron
 * banked in a face's foot), a little under where it falls under (a lip rounded), as much as the point is in the band.
 * `off`: how far the smoothed shape stands over the walked; `east`, `south`: its slopes; `band` and `rock`, the point's
 * share of the fine shape and its rockness.
 */
export interface FinePoint { walked: number; raised: number; off: number; east: number; south: number; band: number; rock: number }
export function finePoint(terrain: Terrain, fc: number, fr: number, out: FinePoint): FinePoint {
  const { heights, width, depth } = terrain, { rocky, band: bands } = scarps(terrain);
  const point = (column: number, row: number): number => Math.min(depth - 1, Math.max(0, row)) * width + Math.min(width - 1, Math.max(0, column));
  const at = (column: number, row: number): number => heights[point(column, row)]!;
  const gc = fc / SCARP.split, gr = fr / SCARP.split;
  const c = Math.min(width - 2, Math.max(0, Math.floor(gc))), r = Math.min(depth - 2, Math.max(0, Math.floor(gr))), fx = gc - c, fz = gr - r;
  const hnw = at(c, r), hne = at(c + 1, r), hsw = at(c, r + 1), hse = at(c + 1, r + 1);
  const walked = fx >= fz ? hnw + (hne - hnw) * fx + (hse - hne) * fz : hnw + (hsw - hnw) * fz + (hse - hsw) * fx;
  const bx = spline(fx), bz = spline(fz), sx = splineSlope(fx), sz = splineSlope(fz);
  let smoothed = 0, east = 0, south = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const h = at(c - 1 + i, r - 1 + j);
    smoothed += bx[i]! * bz[j]! * h; east += sx[i]! * bz[j]! * h; south += bx[i]! * sz[j]! * h;
  }
  const bilinear = (nw: number, ne: number, sw: number, se: number): number => lerp(lerp(nw, ne, fx), lerp(sw, se, fx), fz);
  const band = bilinear(bands[point(c, r)]!, bands[point(c + 1, r)]!, bands[point(c, r + 1)]!, bands[point(c + 1, r + 1)]!);
  const off = smoothed - walked;
  out.walked = walked;
  out.raised = band * (off > 0 ? Math.min(off * SCARP.apron[0], SCARP.apron[1]) : Math.max(off, -SCARP.lip));
  out.off = off; out.east = east; out.south = south; out.band = band;
  out.rock = (bilinear(rocky[point(c, r)]!, rocky[point(c + 1, r)]!, rocky[point(c, r + 1)]!, rocky[point(c + 1, r + 1)]!) - 128) / 127;
  return out;
}

const corner: FinePoint = { walked: 0, raised: 0, off: 0, east: 0, south: 0, band: 0, rock: 0 };
/** Fine lattice point (`fc`, `fr`)'s drawn height. */
export function fineHeight(terrain: Terrain, fc: number, fr: number): number {
  const p = finePoint(terrain, fc, fr, corner);
  return p.walked + p.raised;
}

/**
 * The drawn ground's height at (x, z): the walked grid's, or near a face the fine shape's triangle there, cut along the
 * same north-west to south-east diagonal. (The ribs push a face's points sideways; on ground a body stands on that
 * barely moves its height, and is left out.)
 */
export function drawnHeight(terrain: Terrain, x: number, z: number): number {
  const { x0, z0, cell, width, depth } = terrain, gc = (x - x0) / cell, gr = (z - z0) / cell;
  const column = Math.min(width - 2, Math.max(0, Math.floor(gc))), row = Math.min(depth - 2, Math.max(0, Math.floor(gr)));
  if (gc < 0 || gr < 0 || gc > width - 1 || gr > depth - 1 || !drawnFine(terrain, column, row)) return terrainHeight(terrain, x, z);
  const split = SCARP.split, fx = (gc - column) * split, fz = (gr - row) * split;
  const i = Math.min(split - 1, Math.floor(fx)), j = Math.min(split - 1, Math.floor(fz)), u = fx - i, v = fz - j;
  const fc = column * split + i, fr = row * split + j;
  const nw = fineHeight(terrain, fc, fr), se = fineHeight(terrain, fc + 1, fr + 1);
  if (u >= v) {
    const ne = fineHeight(terrain, fc + 1, fr);
    return nw + (ne - nw) * u + (se - ne) * v;
  }
  const sw = fineHeight(terrain, fc, fr + 1);
  return nw + (sw - nw) * v + (se - sw) * u;
}
