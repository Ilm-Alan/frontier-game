// Open ground on the zone map, charted as the station plan charts its decks: flat tones and clean lines, never a
// picture of the ground. The floor is the ground inside the rim's foot, outlined by one wall line as a room is, and
// nothing beyond that line is drawn: the rim's cliff is the zone's wall, as a room's wall is the room's edge. Steep
// ground inside the floor (a mountain's crags, a trench's sides) and the rock that stands on it (a spire, a block, a
// boulder) are quiet wall shapes on it; a pylon or a mast is too slight to chart. The floor the
// sun never reaches is a darker floor tone with a crisp edge, and height reads by contour lines. Every outline is traced
// from the height grid as SVG path data (marching squares, joined into lines and thinned to about a metre), so it stays
// crisp at every zoom; made once per zone and kept.
import { CONTENT } from "../../shared/content";
import { HEIGHT } from "../../shared/ground";
import { SOLID, SOLID_NUMBERS, WALK_SLOPE, type Terrain } from "../../shared/terrain";

/** A zone's ground chart: SVG path data in zone metres (x east, z south), each region's outlines closed. */
export interface GroundChart {
  /** The ground inside the rim's foot, crags and all: the floor's fill, its wall line and the clip that keeps the rest on it. */
  readonly floor: string;
  /** The ground inside the floor too steep to stand on. */
  readonly walls: string;
  /** The glass lying on the floor: its ponds. */
  readonly glass: string;
  /** The floor in the sun's permanent shadow. */
  readonly shadow: string;
  /** Height every CONTOUR metres, without the stronger every MAJOR_CONTOUR. */
  readonly contours: string;
  readonly majorContours: string;
  /** The floor's extent in zone metres: what a map of the zone frames, the rock beyond the rim left out. */
  readonly bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number };
}

/** Metres between contour lines, and between the stronger ones. */
const CONTOUR = 10, MAJOR_CONTOUR = 50;
/** How far a traced line may stray from the grid's own, metres: about one, half a grid square. */
const THIN = 1;
/** Metres round the shortest contour loop drawn: a smaller one is the floor's grain, not a landform. */
const SPECK = 60;
/** Metres a sun ray must pass under the ground to count, so the ground's own triangles never shade the point they hold. */
const RAY_CLEARANCE = 0.05;
/** Metres a deck's solid or a sheet of glass may stand over the ground under it and still be charted: higher, a walker passes beneath it. */
const OVERHEAD = 1.5;

/** The tracer's working memory by edge (below): grown to the largest grid traced, and left clear after each trace. */
let links = new Int32Array(0), at = new Float32Array(0), seen = new Uint8Array(0);

/**
 * The marching squares lines where `values` (a `width` × `depth` grid, a row at a time) crosses `level`, each a flat
 * list of grid coordinates [column, row, …] and whether it closes on itself. A line meets the grid's edge open; with
 * `closed` the grid is read as standing in a margin below `level`, so every line closes and outlines a region.
 */
function trace(values: Float32Array, width: number, depth: number, level: number, closed: boolean): { points: number[]; loop: boolean }[] {
  if (closed) {
    const padded = new Float32Array((width + 2) * (depth + 2)).fill(level - 1);
    for (let row = 0; row < depth; row++) padded.set(values.subarray(row * width, (row + 1) * width), (row + 1) * (width + 2) + 1);
    return trace(padded, width + 2, depth + 2, level, false).map(({ points, loop }) => ({ points: points.map(value => value - 1), loop }));
  }
  // Each crossing stands on one edge between grid points: horizontal edge (column, row)–(column + 1, row) is
  // 2 × (row × width + column), vertical (column, row)–(column, row + 1) one more. A crossing joins at most two segments.
  const edges = 2 * width * depth;
  if (seen.length < edges) {
    links = new Int32Array(2 * edges).fill(-1);
    at = new Float32Array(2 * edges);
    seen = new Uint8Array(edges);
  }
  const touched: number[] = [];
  const cross = (edge: number) => {
    if (links[2 * edge] !== -1) return;
    const point = edge >> 1, column = point % width, row = (point - column) / width;
    const a = values[point]!, b = values[edge & 1 ? point + width : point + 1]!, t = (level - a) / (b - a);
    at[2 * edge] = edge & 1 ? column : column + t;
    at[2 * edge + 1] = edge & 1 ? row + t : row;
  };
  const link = (edge: number, other: number) => {
    if (links[2 * edge] === -1) { links[2 * edge] = other; touched.push(edge); } else links[2 * edge + 1] = other;
  };
  const join = (from: number, to: number) => {
    cross(from); cross(to);
    link(from, to); link(to, from);
  };
  for (let row = 0; row < depth - 1; row++) {
    for (let column = 0; column < width - 1; column++) {
      const i = row * width + column;
      const nw = values[i]! >= level, ne = values[i + 1]! >= level, se = values[i + width + 1]! >= level, sw = values[i + width]! >= level;
      const index = (nw ? 8 : 0) | (ne ? 4 : 0) | (se ? 2 : 0) | (sw ? 1 : 0);
      if (index === 0 || index === 15) continue;
      const top = 2 * i, bottom = 2 * (i + width), left = 2 * i + 1, right = 2 * (i + 1) + 1;
      // A saddle (opposite corners above) is read by the square's middle: above, it joins the two above corners.
      const middleAbove = (values[i]! + values[i + 1]! + values[i + width]! + values[i + width + 1]!) / 4 >= level;
      switch (index) {
        case 1: case 14: join(left, bottom); break;
        case 2: case 13: join(bottom, right); break;
        case 3: case 12: join(left, right); break;
        case 4: case 11: join(top, right); break;
        case 6: case 9: join(top, bottom); break;
        case 7: case 8: join(left, top); break;
        case 5: if (middleAbove) { join(left, top); join(bottom, right); } else { join(top, right); join(left, bottom); } break;
        case 10: if (middleAbove) { join(top, right); join(left, bottom); } else { join(left, top); join(bottom, right); } break;
      }
    }
  }
  const lines: { points: number[]; loop: boolean }[] = [];
  const walk = (start: number, loop: boolean) => {
    const points: number[] = [];
    for (let edge = start, previous = -1; edge !== -1 && !seen[edge];) {
      seen[edge] = 1;
      points.push(at[2 * edge]!, at[2 * edge + 1]!);
      const next = links[2 * edge] !== previous ? links[2 * edge]! : links[2 * edge + 1]!;
      previous = edge;
      edge = next;
    }
    if (loop) points.push(points[0]!, points[1]!);
    lines.push({ points, loop });
  };
  // Open lines from their ends first; what is left runs in loops.
  for (const edge of touched) if (!seen[edge] && links[2 * edge + 1] === -1) walk(edge, false);
  for (const edge of touched) if (!seen[edge]) walk(edge, true);
  for (const edge of touched) {
    links[2 * edge] = links[2 * edge + 1] = -1;
    seen[edge] = 0;
  }
  return lines;
}

/** Keeps the points of a line [x, z, …] that hold it within `tolerance` of itself (Douglas–Peucker). */
function thin(points: readonly number[], tolerance: number): number[] {
  const count = points.length / 2, keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const stack = [0, count - 1];
  while (stack.length) {
    const last = stack.pop()!, first = stack.pop()!;
    const ax = points[2 * first]!, az = points[2 * first + 1]!, dx = points[2 * last]! - ax, dz = points[2 * last + 1]! - az;
    const length = Math.hypot(dx, dz);
    let far = -1, farthest = tolerance;
    for (let k = first + 1; k < last; k++) {
      const px = points[2 * k]! - ax, pz = points[2 * k + 1]! - az;
      const away = length > 0 ? Math.abs(px * dz - pz * dx) / length : Math.hypot(px, pz);
      if (away > farthest) { farthest = away; far = k; }
    }
    if (far !== -1) { keep[far] = 1; stack.push(first, far, far, last); }
  }
  const kept: number[] = [];
  for (let k = 0; k < count; k++) if (keep[k]) kept.push(points[2 * k]!, points[2 * k + 1]!);
  return kept;
}

/**
 * Cuts each corner of a line [x, z, …] a quarter of the way along its sides (Chaikin), twice: the grid's half-square
 * steps round off into the curve they stand for. A loop is cut all round; an open line keeps its ends.
 */
function round(points: number[], loop: boolean): number[] {
  for (let pass = 0; pass < 2; pass++) {
    const count = points.length / 2, cut: number[] = loop ? [] : [points[0]!, points[1]!];
    for (let k = 0; k < (loop ? count : count - 1); k++) {
      const ax = points[2 * k]!, az = points[2 * k + 1]!, next = (k + 1) % count, bx = points[2 * next]!, bz = points[2 * next + 1]!;
      cut.push(0.75 * ax + 0.25 * bx, 0.75 * az + 0.25 * bz, 0.25 * ax + 0.75 * bx, 0.25 * az + 0.75 * bz);
    }
    if (!loop) cut.push(points.at(-2)!, points.at(-1)!);
    points = cut;
  }
  return points;
}

/**
 * The lines as one path's data in zone metres, a tenth of a metre fine. A region's outlines are `rounded`; a loop
 * shorter than `shortest` metres round, a speck, is dropped, as is a line thinned to a point.
 */
function pathData(terrain: Terrain, lines: readonly { points: number[]; loop: boolean }[], rounded: boolean, shortest = 0): string {
  const parts: string[] = [];
  for (const { points, loop } of lines) {
    let metres = points.map((value, k) => (k & 1 ? terrain.z0 : terrain.x0) + value * terrain.cell);
    if (loop) metres.length -= 2;
    if (rounded) metres = round(metres, loop);
    if (loop) {
      metres.push(metres[0]!, metres[1]!);
      let around = 0;
      for (let k = 2; k < metres.length; k += 2) around += Math.hypot(metres[k]! - metres[k - 2]!, metres[k + 1]! - metres[k - 1]!);
      if (around < shortest) continue;
    }
    const kept = thin(metres, THIN);
    if (kept.length < (loop ? 8 : 4)) continue;
    const end = loop ? kept.length - 2 : kept.length;
    let part = `M${kept[0]!.toFixed(1)} ${kept[1]!.toFixed(1)}`;
    for (let k = 2; k < end; k += 2) part += ` ${kept[k]!.toFixed(1)} ${kept[k + 1]!.toFixed(1)}`;
    parts.push(loop ? `${part}Z` : part);
  }
  return parts.join("");
}

/**
 * Charts `terrain` with the sun toward `sun` (a unit vector in the zone's axes: x east, y up, z south).
 * `deck`: the ground is a made deck at a station, not a world's surface. With no cliff anywhere on it, its floor is the
 * whole of it, the grid's own edge its wall line; and what stands clear over a walker's head (a roof, a canopy, a
 * gallery) is left off, so a hall on it charts as its walls and what stands on its floor, as a room's plan does.
 */
export function chartGround(terrain: Terrain, sun: readonly number[], deck = false): GroundChart {
  const { width, depth, cell, heights } = terrain, count = width * depth;
  // How much steeper than WALK_SLOPE the ground at each grid point is (negative where it can be stood on): the
  // steepest of the triangles meeting there, so the walls cover every one a walker slides off.
  const squares = new Float32Array((width - 1) * (depth - 1));
  for (let row = 0; row < depth - 1; row++) {
    for (let column = 0; column < width - 1; column++) {
      const i = row * width + column, nw = heights[i]!, ne = heights[i + 1]!, sw = heights[i + width]!, se = heights[i + width + 1]!;
      squares[row * (width - 1) + column] = Math.max(Math.hypot(ne - nw, se - ne), Math.hypot(se - sw, sw - nw)) / cell;
    }
  }
  const steep = new Float32Array(count);
  for (let row = 0; row < depth; row++) {
    for (let column = 0; column < width; column++) {
      let most = 0;
      for (let r = Math.max(0, row - 1); r <= Math.min(depth - 2, row); r++) {
        for (let c = Math.max(0, column - 1); c <= Math.min(width - 2, column); c++) most = Math.max(most, squares[r * (width - 1) + c]!);
      }
      steep[row * width + column] = most - WALK_SLOPE;
    }
  }
  // Beyond the rim: the ground a walk from the grid's edge reaches without climbing a wall.
  const outside = new Uint8Array(count), queue: number[] = [];
  const reach = (i: number) => {
    if (outside[i] || steep[i]! > 0) return;
    outside[i] = 1;
    queue.push(i);
  };
  const neighbours = (i: number, each: (next: number) => void) => {
    const column = i % width;
    if (column > 0) each(i - 1);
    if (column < width - 1) each(i + 1);
    if (i >= width) each(i - width);
    if (i < count - width) each(i + width);
  };
  for (let column = 0; column < width; column++) { reach(column); reach((depth - 1) * width + column); }
  for (let row = 0; row < depth; row++) { reach(row * width); reach(row * width + width - 1); }
  while (queue.length) neighbours(queue.pop()!, reach);
  // The rim: the steep ground that meets what lies beyond it (or the grid's edge), and all the steep ground it runs on into.
  const rim = new Uint8Array(count);
  const climb = (i: number) => {
    if (rim[i] || steep[i]! <= 0) return;
    rim[i] = 1;
    queue.push(i);
  };
  for (let i = 0; i < count; i++) {
    const column = i % width;
    if (column === 0 || column === width - 1 || i < width || i >= count - width) climb(i);
    else if (outside[i]) neighbours(i, climb);
  }
  while (queue.length) neighbours(queue.pop()!, climb);
  if (deck && !rim.includes(1)) outside.fill(0);
  // The floor crosses zero where the rim's steepness does, at the cliff's foot; the steep ground within it is floor too.
  const floor = new Float32Array(count), walls = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    floor[i] = outside[i] ? -1 : rim[i] ? -steep[i]! : steep[i]! > 0 ? 1 : -steep[i]!;
    walls[i] = outside[i] || rim[i] ? -1 : steep[i]!;
  }
  // Rock standing on the floor is wall too, whether a body stands on its top or not: each grid point a rock's solid
  // covers, and the one nearest a wall, or a solid taller than a body, too small to cover any. So a lone spire still
  // shows as a dot (a mark well past the walls' own, so its outline stands a metre and a half out from the point and
  // is no speck to thin away), and a building stepped in small squares as drawn is charted whole. Glass is charted by
  // the points its sheet covers, unless it is a roof a walker passes beneath. A post is left off.
  const glass = new Float32Array(count).fill(-1);
  for (let s = 0, solids = terrain.solids ?? new Float32Array(0); s < solids.length; s += SOLID_NUMBERS) {
    const kind = solids[s + 6]!;
    if (kind === SOLID.post) continue;
    const middle = [Math.round(((solids[s]! + solids[s + 2]!) / 2 - terrain.x0) / cell), Math.round(((solids[s + 1]! + solids[s + 3]!) / 2 - terrain.z0) / cell)] as const;
    const ground = heights[Math.min(depth - 1, Math.max(0, middle[1])) * width + Math.min(width - 1, Math.max(0, middle[0]))]!;
    if ((deck || kind === SOLID.glass) && solids[s + 4]! > ground + OVERHEAD) continue;
    const c0 = Math.ceil((solids[s]! - terrain.x0) / cell), c1 = Math.floor((solids[s + 2]! - terrain.x0) / cell);
    const r0 = Math.ceil((solids[s + 1]! - terrain.z0) / cell), r1 = Math.floor((solids[s + 3]! - terrain.z0) / cell);
    const mark = (column: number, row: number) => {
      const i = row * width + column;
      if (column < 0 || row < 0 || column >= width || row >= depth || outside[i] || rim[i]) return;
      if (kind === SOLID.glass) glass[i] = 1;
      else walls[i] = Math.max(walls[i]!, 2);
    };
    if (c1 >= c0 && r1 >= r0) for (let row = r0; row <= r1; row++) for (let column = c0; column <= c1; column++) mark(column, row);
    else if (kind === SOLID.wall || solids[s + 5]! > ground + HEIGHT) mark(middle[0], middle[1]);
  }

  // The permanent shadow: walking from a point toward the sun a grid square at a time, how far the ground rises above
  // the sun's ray (positive in shadow), or how near it comes below it, until the ray passes the highest ground or the
  // walk leaves the grid. The ground is read as terrainHeight reads it, on the grid's own triangles, in grid units.
  let highest = -Infinity;
  for (const height of heights) highest = Math.max(highest, height);
  const [sx, sy, sz] = sun as [number, number, number], across = Math.hypot(sx, sz);
  const stepColumn = across > 1e-9 ? sx / across : 0, stepRow = across > 1e-9 ? sz / across : 0;
  const rise = across > 1e-9 ? sy / across * cell : Infinity;
  const shadow = new Float32Array(count).fill(-1);
  for (let row = 0; row < depth; row++) {
    for (let column = 0; column < width; column++) {
      const i = row * width + column;
      if (outside[i]) continue;
      if (sy <= 0) { shadow[i] = 1; continue; }
      let nearest = -Infinity;
      for (let ray = heights[i]! + rise - RAY_CLEARANCE, gu = column + stepColumn, gv = row + stepRow; ray <= highest; ray += rise, gu += stepColumn, gv += stepRow) {
        if (gu < 0 || gv < 0 || gu > width - 1 || gv > depth - 1) break;
        const c = Math.min(width - 2, Math.floor(gu)), r = Math.min(depth - 2, Math.floor(gv)), u = gu - c, v = gv - r, k = r * width + c;
        const nw = heights[k]!, ne = heights[k + 1]!, sw = heights[k + width]!, se = heights[k + width + 1]!;
        const ground = u >= v ? nw + u * (ne - nw) + v * (se - ne) : nw + u * (se - sw) + v * (sw - nw);
        nearest = Math.max(nearest, ground - ray);
        if (nearest > 0) break;
      }
      shadow[i] = Number.isFinite(nearest) ? nearest : -1;
    }
  }

  let lowest = Infinity;
  for (const height of heights) lowest = Math.min(lowest, height);
  const contours: { points: number[]; loop: boolean }[] = [], majorContours: typeof contours = [];
  for (let level = Math.ceil(lowest / CONTOUR) * CONTOUR; level <= highest; level += CONTOUR) {
    (level % MAJOR_CONTOUR === 0 ? majorContours : contours).push(...trace(heights, width, depth, level, false));
  }
  // The floor's extent, for the view that frames it: a cell past its outermost points either way.
  let west = width, east = 0, north = depth, south = 0;
  for (let i = 0; i < count; i++) {
    if (floor[i]! <= 0) continue;
    const column = i % width, row = (i - column) / width;
    west = Math.min(west, column); east = Math.max(east, column); north = Math.min(north, row); south = Math.max(south, row);
  }
  return {
    floor: pathData(terrain, trace(floor, width, depth, 0, true), true),
    walls: pathData(terrain, trace(walls, width, depth, 0, true), true),
    glass: pathData(terrain, trace(glass, width, depth, 0, true), true),
    shadow: pathData(terrain, trace(shadow, width, depth, 0, true), true),
    contours: pathData(terrain, contours, false, SPECK),
    majorContours: pathData(terrain, majorContours, false, SPECK),
    bounds: { minX: terrain.x0 + (west - 1) * cell, maxX: terrain.x0 + (east + 1) * cell, minZ: terrain.z0 + (north - 1) * cell, maxZ: terrain.z0 + (south + 1) * cell },
  };
}

const charted = new Map<string, GroundChart>();
/** Zone `zoneId`'s ground chart: made the first time it is asked for, then the same every time after. */
export function groundChart(zoneId: string, terrain: Terrain, sun: readonly number[]): GroundChart {
  let chart = charted.get(zoneId);
  if (!chart) charted.set(zoneId, chart = chartGround(terrain, sun, !CONTENT.zones[zoneId]?.surface));
  return chart;
}
