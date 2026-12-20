// Ground with a roof over it: the way open ground holds a place a captain walks into under the floor. The farm's lava
// tube (build/terrain/tube.ts) and the old port's mine (build/terrain/mine.ts) are each a plan given to this.
//
// It is built of what open ground already has: the height grid, carved here (`carve`) into a plan's beds and walls, and
// a roof drawn over them. The roof is one sheet of the ground's own: its top is the floor the carving took away,
// painted as the floor is and meeting it at the same points, and its underside is the walls' own rock, run into them,
// so the walls and the roof are sealed wherever they meet. Bodies stand on its top and walk under it by its solids. A
// room set into the ground would have been a second kind of place with its own baked light, which open ground cannot
// yet hold.
//
// The roof was once a plank of hulls from lip to lip every two metres, on a trench's own walls: its slabs met the
// walls only along the lips, so wherever a wall leant back from its lip a crack of void showed between them.
import type { MeshData, Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { fbm3 } from "../textures/noise";
import { SOLID, terrainHeight, type Terrain } from "../../src/shared/terrain";
import { FACE_ROCK, GROUND, type GroundTone } from "./pack";

/** A point on a bore's middle line: where, its bed's height, its bed's half width, and how much thicker the roof is over it (a squeeze). */
export type Knot = readonly [x: number, z: number, bed: number, half: number, low?: number];

/**
 * A collapse pit, a ragged round hole through the roof; one kerbed, chained and lined with a poured collar has `kerb`,
 * the kerb's inner radius.
 */
export interface Pit { at: readonly [number, number]; radius: number; ragged: number; kerb?: number; key: string }

/** A place under the floor. */
export interface Underground {
  /** Names its noise and its roof's parts. */
  readonly key: string;
  /** Its plan, each bore a line of knots (one knot alone is a round chamber, its half width its radius). */
  readonly bores: readonly (readonly Knot[])[];
  /** The plan's reach on the grid: the window the carving and the roof work in. */
  readonly window: { readonly x: readonly [number, number]; readonly z: readonly [number, number] };
  /** Whether the roof may cover (x, z): false past its mouth and past any other open end. */
  roofed(x: number, z: number): boolean;
  readonly pits: readonly Pit[];
  /**
   * The most the roof's underside stands over a bed's middle (m), for a plan under ground that climbs: there the rock
   * between is as thick as the hill is high. A plan under a level floor has none, and its roof is `ROOF.thick` through.
   */
  readonly ceiling?: number;
  /**
   * Its walls are rock to look through as well as to walk into: every grid square that is wall from corner to corner
   * (`WALL_HEAD` over its bed at its lowest) is solid from under the beds up to the wall's own face, so a machine in
   * a side room does not see one in the gallery through the rock between them (sight minds solids, never the ground).
   * Without it only the uncarved rock is.
   */
  readonly walls?: true;
}

/**
 * The roof: its thickness over a bed's middle and how far that strays; how much lower it hangs at a bed's walls, so
 * a bore's roof is a vault and a chamber's a dome; how steeply the carved walls rise (rise over run, steeper than any
 * body walks); and how far past a bed's edge the roof runs on over the floor, three grid squares past the walls' tops
 * so its edge lies where the drawn ground is the walked grid again.
 */
export const ROOF = { thick: 1.4, stray: 0.3, vault: 1.3, wall: 3.6, beyond: 9.5 } as const;

/**
 * A pit's hole at bearing `a`: ragged, or round under a kerb, cut 30 cm past the kerb's inner face so the roof's edge
 * lies within the collar's wall, never in the shaft. Its chords join half-grid points moved out to the circle, which
 * can lie far apart round it: cut 4 cm past the face, they sagged up to 23 cm inside it and stood through the collar
 * as grey blocks round the shaft.
 */
export function pitRadius(pit: Pit, a: number): number {
  if (pit.kerb) return pit.kerb + 0.3;
  const wobble = Math.sin(a * 3 + pit.radius * 7) * 0.55 + Math.sin(a * 5 + 1.3) * 0.3 + Math.sin(a * 8 + pit.radius) * 0.15;
  return pit.radius + pit.ragged * wobble;
}

const smooth = (t: number): number => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };

type Noise = (at: Vec3) => number;
const NOISES = new Map<string, { bulge: Noise; bed: Noise; roof: Noise }>();
function noiseOf({ key }: Underground): { bulge: Noise; bed: Noise; roof: Noise } {
  let found = NOISES.get(key);
  if (!found) NOISES.set(key, found = { bulge: fbm3(`${key}-bulge`, 1 / 9, 2), bed: fbm3(`${key}-bed`, 1 / 3, 2), roof: fbm3(`${key}-roof`, 1 / 3.5, 3) });
  return found;
}

/** Where (x, z) lies against the plan: how far past the nearest bed's edge, that bed's height, and how much lower the roof hangs there. */
function nearest({ bores }: Underground, x: number, z: number): { past: number; bed: number; low: number; half: number } {
  let past = Infinity, bed = 0, low = 0, half = 0;
  for (const bore of bores) {
    for (let i = 0; i < Math.max(1, bore.length - 1); i++) {
      const a = bore[i]!, b = bore[Math.min(i + 1, bore.length - 1)]!, dx = b[0] - a[0], dz = b[1] - a[1], length2 = dx * dx + dz * dz;
      const t = length2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2)) : 0;
      const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t), h = a[3] + (b[3] - a[3]) * t;
      if (d - h < past) { past = d - h; half = h; bed = a[2] + (b[2] - a[2]) * t; low = (a[4] ?? 0) + ((b[4] ?? 0) - (a[4] ?? 0)) * t; }
    }
  }
  return { past, bed, low, half };
}

export interface Grid { readonly cell: number; readonly x0: number; readonly z0: number; readonly width: number; readonly depth: number }

/**
 * Carves `plan` into the height grid `heights` (before it is rounded to the grid's unit): each bore's bed, level
 * across with a little rise and fall, and its walls up from it to the floor.
 */
export function carve(plan: Underground, heights: Float32Array, { cell, x0, z0, width }: Grid): void {
  const { window } = plan, { bulge, bed: bedNoise } = noiseOf(plan);
  const c0 = Math.ceil((window.x[0] - x0) / cell), c1 = Math.floor((window.x[1] - x0) / cell), r0 = Math.ceil((window.z[0] - z0) / cell), r1 = Math.floor((window.z[1] - z0) / cell);
  for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) {
    const x = x0 + column * cell, z = z0 + row * cell, i = row * width + column;
    const { past, bed } = nearest(plan, x, z), wobble = past - 0.45 * bulge([x, 0, z]);
    if (wobble < 8) heights[i] = Math.min(heights[i]!, bed + 0.12 * bedNoise([x, 0, z]) + Math.max(0, wobble) * ROOF.wall);
  }
}

/**
 * The roof over the carving, on the grid's points in the plan's window: which squares it covers (`cells`), its top at
 * each point of them (`top`: the floor the carving took, a smooth sheet across from the uncarved floor round it, a
 * little over the ground where that is not carved; at its outer edge the ground itself), and what the drawing and the
 * solids read off it.
 */
export interface Roof {
  readonly c0: number; readonly r0: number; readonly cols: number; readonly rows: number;
  readonly cells: Uint8Array; readonly top: Float32Array; readonly carved: Uint8Array;
  topAt(x: number, z: number): number;
  underAt(x: number, z: number): number;
  deepest: number;
}
const ROOFS = new WeakMap<Terrain, Map<string, Roof>>();
export function roofOf(plan: Underground, terrain: Terrain): Roof {
  let known = ROOFS.get(terrain);
  if (!known) ROOFS.set(terrain, known = new Map());
  const had = known.get(plan.key);
  if (had) return had;
  const { cell, x0, z0 } = terrain, { window } = plan, roofNoise = noiseOf(plan).roof;
  const c0 = Math.ceil((window.x[0] - x0) / cell), r0 = Math.ceil((window.z[0] - z0) / cell);
  const cols = Math.floor((window.x[1] - x0) / cell) - c0 + 1, rows = Math.floor((window.z[1] - z0) / cell) - r0 + 1;
  const ground = (c: number, r: number): number => terrain.heights[(r0 + r) * terrain.width + c0 + c]!;
  const xOf = (c: number) => x0 + (c0 + c) * cell, zOf = (r: number) => z0 + (r0 + r) * cell;
  // The squares it covers: within reach of a bed, where the plan lets a roof lie.
  const cells = new Uint8Array((cols - 1) * (rows - 1));
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const x = xOf(c) + cell / 2, z = zOf(r) + cell / 2;
    if (!plan.roofed(x, z)) continue;
    if (nearest(plan, x, z).past < ROOF.beyond) cells[r * (cols - 1) + c] = 1;
  }
  const covered = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < cols - 1 && r < rows - 1 && cells[r * (cols - 1) + c] === 1;
  // Its points: inside (every square round it covered), or on its edge; the edge's outer points, out on the floor
  // past the plan's reach, hold the ground's own height.
  const inside = new Uint8Array(cols * rows), edge = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const n = +covered(c - 1, r - 1) + +covered(c, r - 1) + +covered(c - 1, r) + +covered(c, r);
    if (n === 4) inside[r * cols + c] = 1; else if (n > 0) edge[r * cols + c] = 1;
  }
  const top = new Float32Array(cols * rows), fixed = new Uint8Array(cols * rows);
  let sum = 0, count = 0;
  for (let i = 0; i < cols * rows; i++) {
    top[i] = ground(i % cols, Math.floor(i / cols));
    if (edge[i] && nearest(plan, xOf(i % cols), zOf(Math.floor(i / cols))).past > ROOF.beyond - cell * 1.5) { fixed[i] = 1; sum += top[i]!; count++; }
  }
  // The rest relaxed to the smooth sheet the fixed points hold up, as a membrane is: each the mean of its neighbours.
  const free = [...Array(cols * rows).keys()].filter(i => (inside[i] || edge[i]) && !fixed[i]);
  for (const i of free) top[i] = sum / count;
  for (let pass = 0; pass < 600; pass++) for (const i of free) {
    const c = i % cols, r = Math.floor(i / cols);
    let s = 0, n = 0;
    for (const [nc, nr] of [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]] as const) {
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const j = nr * cols + nc;
      if (inside[j] || edge[j]) { s += top[j]!; n++; }
    }
    if (n) top[i] = s / n;
  }
  // Where the ground was never carved the sheet lies a little over it, so the two never fight; a point on an open
  // edge where the ground stands at the floor's height keeps the ground's.
  const carved = new Uint8Array(cols * rows);
  let deepest = Infinity;
  for (const i of free) {
    const g = ground(i % cols, Math.floor(i / cols));
    if (edge[i] && g > top[i]! - 0.1) { top[i] = g; continue; }
    if (g < top[i]! - 1) carved[i] = 1;
    deepest = Math.min(deepest, g);
    top[i] = Math.max(top[i]!, g + 0.04);
  }
  const topAt = (x: number, z: number): number => {
    const gc = Math.max(0, Math.min(cols - 1.0001, (x - xOf(0)) / cell)), gr = Math.max(0, Math.min(rows - 1.0001, (z - zOf(0)) / cell));
    const c = Math.floor(gc), r = Math.floor(gr), fx = gc - c, fz = gr - r;
    const nw = top[r * cols + c]!, ne = top[r * cols + c + 1]!, sw = top[(r + 1) * cols + c]!, se = top[(r + 1) * cols + c + 1]!;
    return fx >= fz ? nw + (ne - nw) * fx + (se - ne) * fz : nw + (sw - nw) * fz + (se - sw) * fx;
  };
  const { ceiling } = plan;
  const underAt = (x: number, z: number): number => {
    const { past, half, low, bed } = nearest(plan, x, z), stray = ROOF.stray * roofNoise([x, 0, z]), vault = ROOF.vault * smooth((past + half) / (half + 2));
    const under = topAt(x, z) - ROOF.thick - stray - low - vault;
    return ceiling === undefined ? under : Math.min(under, bed + ceiling - stray - low - vault);
  };
  const found: Roof = { c0, r0, cols, rows, cells, top, carved, topAt, underAt, deepest };
  known.set(plan.key, found);
  return found;
}

/** The pit a point lies in, if any, and the point moved out to that pit's rim. */
function inPit({ pits }: Underground, x: number, z: number): { pit: Pit; rim: [number, number] } | null {
  for (const pit of pits) {
    const ox = x - pit.at[0], oz = z - pit.at[1], d = Math.hypot(ox, oz), a = Math.atan2(oz, ox), r = pitRadius(pit, a);
    if (d < r) return { pit, rim: [pit.at[0] + Math.cos(a) * r, pit.at[1] + Math.sin(a) * r] };
  }
  return null;
}

/**
 * The roof's drawing: its top (`GROUND`, painted and shaded as the floor round it, whose points it shares at its
 * edge), its underside and the faces round its open edges, the mouth and the pits (`FACE_ROCK`, the walls' own).
 * Drawn on points half a grid square apart, each lying on the grid's own triangles.
 */
export function roofParts(plan: Underground, terrain: Terrain, roof: Roof, tone: GroundTone): Part[] {
  const { cell, x0, z0 } = terrain, { c0, r0, cols, rows, cells, top } = roof, half = cell / 2;
  const fineCols = (cols - 1) * 2 + 1, fineRows = (rows - 1) * 2 + 1;
  const covered = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < cols - 1 && r < rows - 1 && cells[r * (cols - 1) + c] === 1;
  // Each grid point's normal across the top (the ground's own past the roof's edge) and its tone, mixed to the points
  // between as the ground's mesh mixes them.
  const coarseNormal = (c: number, r: number): Vec3 => {
    const h = (cc: number, rr: number) => top[Math.max(0, Math.min(rows - 1, rr)) * cols + Math.max(0, Math.min(cols - 1, cc))]!;
    const nx = h(c - 1, r) - h(c + 1, r), nz = h(c, r - 1) - h(c, r + 1), ny = 2 * cell, l = Math.hypot(nx, ny, nz);
    return [nx / l, ny / l, nz / l];
  };
  const mixed = <T extends readonly number[]>(fc: number, fr: number, read: (c: number, r: number) => T): number[] => {
    const c = Math.min(cols - 2, fc >> 1), r = Math.min(rows - 2, fr >> 1), fx = fc / 2 - c, fz = fr / 2 - r;
    const nw = read(c, r), ne = read(c + 1, r), sw = read(c, r + 1), se = read(c + 1, r + 1);
    return nw.map((v, k) => (v * (1 - fx) + ne[k]! * fx) * (1 - fz) + (sw[k]! * (1 - fx) + se[k]! * fx) * fz);
  };
  const toneAt = (c: number, r: number) => tone(x0 + (c0 + c) * cell, z0 + (r0 + r) * cell);
  const paint = (rgb: readonly number[], spare: number): number => {
    const byte = (gain: number) => Math.max(0, Math.min(255, Math.round(gain * 128)));
    return (byte(rgb[0]!) | byte(rgb[1]!) << 8 | byte(rgb[2]!) << 16 | spare << 24) >>> 0;
  };
  // The points: where each stands (moved out to its pit's rim if it falls in one), its top and its underside.
  interface Point { x: number; z: number; top: number; under: number; pit: Pit | null; fc: number; fr: number }
  const points = new Map<number, Point>();
  const point = (fc: number, fr: number): Point => {
    const key = fr * fineCols + fc, known = points.get(key);
    if (known) return known;
    let x = x0 + (c0 * 2 + fc) * half, z = z0 + (r0 * 2 + fr) * half;
    const hit = inPit(plan, x, z);
    if (hit) [x, z] = hit.rim;
    const made = { x, z, top: roof.topAt(x, z), under: roof.underAt(x, z), pit: hit?.pit ?? null, fc, fr };
    points.set(key, made);
    return made;
  };
  const triangles: [Point, Point, Point][] = [];
  for (let fr = 0; fr < fineRows - 1; fr++) for (let fc = 0; fc < fineCols - 1; fc++) {
    if (!covered(fc >> 1, fr >> 1)) continue;
    const nw = point(fc, fr), ne = point(fc + 1, fr), sw = point(fc, fr + 1), se = point(fc + 1, fr + 1);
    // Both halves wound counter-clockwise seen from above (x east, z south), as the ground is cut; one whose every
    // corner fell in a pit is the pit.
    for (const t of [[nw, se, ne], [nw, sw, se]] as [Point, Point, Point][]) if (!(t[0].pit && t[0].pit === t[1].pit && t[1].pit === t[2].pit)) triangles.push(t);
  }
  const index = new Map<Point, number>(), ordered: Point[] = [];
  for (const t of triangles) for (const p of t) if (!index.has(p)) { index.set(p, ordered.length); ordered.push(p); }
  const n = ordered.length;
  const topMesh = { positions: new Float32Array(n * 3), normals: new Float32Array(n * 3), paints: new Uint32Array(n), indices: new Uint32Array(triangles.length * 3) };
  const underMesh = { positions: new Float32Array(n * 3), normals: new Float32Array(n * 3), paints: new Uint32Array(n), indices: new Uint32Array(triangles.length * 3) };
  ordered.forEach((p, v) => {
    topMesh.positions.set([p.x, p.top, p.z], v * 3);
    topMesh.normals.set(mixed(p.fc, p.fr, coarseNormal), v * 3);
    const rgb = mixed(p.fc, p.fr, toneAt);
    topMesh.paints[v] = paint(rgb, 128);
    underMesh.positions.set([p.x, p.under, p.z], v * 3);
    underMesh.paints[v] = paint(rgb, 255);
  });
  triangles.forEach(([a, b, c], k) => {
    const ia = index.get(a)!, ib = index.get(b)!, ic = index.get(c)!;
    topMesh.indices.set([ia, ib, ic], k * 3);
    underMesh.indices.set([ia, ic, ib], k * 3);
    // The underside's normals, each point's faces' summed by their area: rock shaded as one surface.
    const pa = [a.x, a.under, a.z], pb = [b.x, b.under, b.z], pc = [c.x, c.under, c.z];
    const ux = pc[0]! - pa[0]!, uy = pc[1]! - pa[1]!, uz = pc[2]! - pa[2]!, wx = pb[0]! - pa[0]!, wy = pb[1]! - pa[1]!, wz = pb[2]! - pa[2]!;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const v of [ia, ib, ic]) { underMesh.normals[v * 3]! += nx; underMesh.normals[v * 3 + 1]! += ny; underMesh.normals[v * 3 + 2]! += nz; }
  });
  for (let v = 0; v < n; v++) {
    const l = Math.hypot(underMesh.normals[v * 3]!, underMesh.normals[v * 3 + 1]!, underMesh.normals[v * 3 + 2]!) || 1;
    for (let k = 0; k < 3; k++) underMesh.normals[v * 3 + k]! /= l;
  }
  // The open edges: every side of the top that only one of its triangles has, faced outward from top to underside.
  // Where the roof's edge lies out on the floor these stand inside the ground, unseen; at the mouth and the pits they
  // are the roof's broken rock.
  const sides = new Map<string, { a: Point; b: Point; other: Point; count: number }>();
  for (const [a, b, c] of triangles) for (const [p, q, o] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
    const key = index.get(p)! < index.get(q)! ? `${index.get(p)}:${index.get(q)}` : `${index.get(q)}:${index.get(p)}`, known = sides.get(key);
    if (known) known.count++; else sides.set(key, { a: p, b: q, other: o, count: 1 });
  }
  const edges = { positions: [] as number[], normals: [] as number[], paints: [] as number[], indices: [] as number[] };
  for (const { a, b, other, count } of sides.values()) {
    if (count !== 1) continue;
    let ex = b.z - a.z, ez = a.x - b.x;
    const l = Math.hypot(ex, ez) || 1;
    ex /= l; ez /= l;
    if (ex * (other.x - a.x) + ez * (other.z - a.z) > 0) { ex = -ex; ez = -ez; }
    const base = edges.positions.length / 3, rgb = mixed(a.fc, a.fr, toneAt);
    for (const [p, y] of [[a, a.top], [b, b.top], [b, b.under], [a, a.under]] as const) {
      edges.positions.push(p.x, y, p.z); edges.normals.push(ex, 0, ez); edges.paints.push(paint(rgb, 255));
    }
    // Wound to face out (ex, ez).
    const [p0, p1] = [[a.x, a.z], [b.x, b.z]] as const, cross = (p1[0] - p0[0]) * ez - (p1[1] - p0[1]) * ex;
    if (cross > 0) edges.indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
    else edges.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const edgeMesh: MeshData = { positions: new Float32Array(edges.positions), normals: new Float32Array(edges.normals), paints: new Uint32Array(edges.paints), indices: new Uint32Array(edges.indices) };
  return [
    { name: `${plan.key}-roof-top`, mesh: topMesh as MeshData, paint: GROUND, occludes: true, smooth: true },
    { name: `${plan.key}-roof-under`, mesh: underMesh as MeshData, paint: FACE_ROCK, occludes: true, smooth: true },
    { name: `${plan.key}-roof-edge`, mesh: edgeMesh, paint: FACE_ROCK, occludes: true },
  ];
}

/** How far each of the roof's solids laps its neighbours across. */
const LAP = 0.02;
/** A solid from `a` to `b` stood on as the roof's are, lapping its neighbours, onto `out`. */
export function pushSlab(out: number[], a: Vec3, b: Vec3): void {
  out.push(a[0] - LAP, a[2] - LAP, b[0] + LAP, b[2] + LAP, a[1], b[1], SOLID.top);
}

/** How far over its bed a grid square's lowest corner stands for the square to be wall all through: over any head. */
const WALL_HEAD = 2.4;

/**
 * The roof's solids: thin slabs at its top, a body's feet within a few centimetres of the drawn top, joined along x
 * where they lie level; under them rock to the drawn underside where the ground is carved, and down past the beds where
 * it is not, so nothing under the roof sees out through the walls (ground hides nobody from a machine's notice, only
 * solids do). The grid squares round a pit take half-metre blocks the roof's whole depth instead, kept off the hole
 * and the kerb (which stands its own). Each laps its neighbours by `LAP` across: a sight line lying in the seam
 * between two that only met passed between them, and a machine under the roof saw captains standing on it straight
 * over it.
 */
export function roofSolids(plan: Underground, terrain: Terrain, roof: Roof): number[] {
  const { cell, x0, z0 } = terrain, { c0, r0, cols, rows, cells, top } = roof, { pits } = plan, out: number[] = [];
  const push = (a: Vec3, b: Vec3) => pushSlab(out, a, b);
  const ground = (x: number, z: number) => terrainHeight(terrain, x, z);
  const xOf = (c: number) => x0 + (c0 + c) * cell, zOf = (r: number) => z0 + (r0 + r) * cell;
  const byPit = (c: number, r: number) => pits.some(pit => Math.hypot(xOf(c) + cell / 2 - pit.at[0], zOf(r) + cell / 2 - pit.at[1]) < (pit.kerb ?? pit.radius + pit.ragged) + 1.6 + cell * 0.71);
  const roofed = (c: number, r: number) => cells[r * (cols - 1) + c] === 1;
  for (let r = 0; r < rows - 1; r++) {
    // Slabs a quarter of a square along z, half a square across, run together east while their tops agree.
    for (const sub of [0, 1]) {
      const z = zOf(r) + sub * cell / 2;
      let run: { x: number; to: number; top: number; low: number } | null = null;
      const flush = () => { if (run) push([run.x, run.low - 0.5, z], [run.to, run.top, z + cell / 2]); run = null; };
      for (let c = 0; c < cols - 1; c++) for (const side of [0, 1]) {
        const x = xOf(c) + side * cell / 2;
        if (!roofed(c, r) || byPit(c, r)) { flush(); continue; }
        const height = roof.topAt(x + cell / 4, z + cell / 4);
        if (run && Math.abs(height - run.top) < 0.03 && run.to - run.x < 10) { run.to = x + cell / 2; run.low = Math.min(run.low, height); continue; }
        flush();
        run = { x, to: x + cell / 2, top: height, low: height };
      }
      flush();
    }
    for (let c = 0; c < cols - 1; c++) {
      if (!roofed(c, r)) continue;
      const x = xOf(c), z = zOf(r), corners = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
      const lowTop = Math.min(...corners.map(([i, j]) => top[(r + j) * cols + c + i]!)), lowGround = Math.min(...corners.map(([i, j]) => ground(x + i * cell, z + j * cell)));
      if (lowGround > lowTop - 1) push([x, roof.deepest - 0.6, z], [x + cell, lowGround - 0.05, z + cell]);
      else if (!byPit(c, r)) push([x, Math.max(...corners.map(([i, j]) => roof.underAt(x + i * cell, z + j * cell))), z], [x + cell, lowTop - 0.3, z + cell]);
      if (plan.walls && lowGround <= lowTop - 1 && lowGround > Math.max(...corners.map(([i, j]) => nearest(plan, x + i * cell, z + j * cell).bed)) + WALL_HEAD)
        push([x, roof.deepest - 0.6, z], [x + cell, lowGround - 0.05, z + cell]);
      if (!byPit(c, r)) continue;
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
        const bx = x + i * cell / 5, bz = z + j * cell / 5, mx = bx + cell / 10, mz = bz + cell / 10;
        if (pits.some(pit => Math.hypot(mx - pit.at[0], mz - pit.at[1]) < (pit.kerb ?? pitRadius(pit, Math.atan2(mz - pit.at[1], mx - pit.at[0])) + 0.2))) continue;
        push([bx, roof.underAt(mx, mz) - 0.1, bz], [bx + cell / 5, roof.topAt(mx, mz), bz + cell / 5]);
      }
    }
  }
  return out;
}

/** `mesh` painted as the walls are, each point `tone`'s at its place. */
export function paintedRock(mesh: MeshData, tone: GroundTone): MeshData {
  const paints = new Uint32Array(mesh.positions.length / 3), byte = (gain: number) => Math.max(0, Math.min(255, Math.round(gain * 128)));
  for (let v = 0; v < paints.length; v++) {
    const [r, g, b] = tone(mesh.positions[v * 3]!, mesh.positions[v * 3 + 2]!);
    paints[v] = (byte(r) | byte(g) << 8 | byte(b) << 16 | 255 << 24) >>> 0;
  }
  return { ...mesh, uvs: undefined, paints };
}

/** Meshes with positions, normals, paints and indices, as one. */
export function concatMeshes(meshes: readonly MeshData[]): MeshData {
  const total = meshes.reduce((n, m) => n + m.positions.length / 3, 0), indices = meshes.reduce((n, m) => n + m.indices.length, 0);
  const out = { positions: new Float32Array(total * 3), normals: new Float32Array(total * 3), paints: new Uint32Array(total), indices: new Uint32Array(indices) };
  let v = 0, i = 0;
  for (const m of meshes) {
    out.positions.set(m.positions, v * 3); out.normals.set(m.normals, v * 3); out.paints.set(m.paints!, v);
    for (let k = 0; k < m.indices.length; k++) out.indices[i + k] = m.indices[k]! + v;
    v += m.positions.length / 3; i += m.indices.length;
  }
  return out as MeshData;
}
