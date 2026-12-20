// A zone's height grid (src/shared/terrain.ts) as its drawn ground: one static root a square chunk of the grid, named
// `chunk-<column>-<row>` (0, 0 the north-west), its vertices in zone coordinates so every root stands at the identity.
// Each grid square is cut along the same diagonal as the walked ground (north-west corner to south-east), so the feet
// meet the drawn surface; normals are the grid's own, smooth across squares and chunks alike. Unbaked: lit live.
// Its surface is a regolith recipe's (stones, clods and dust underfoot), and the zone paints its broad tones on it by
// place, a gain at every grid point: what shows from a kilometre off, where the recipe has faded to its mean. Where
// the ground is too steep to stand on it is rock instead, a part of its own on the grid's same points and normals, and
// each point's rockness, the same on both parts, paints the one into the other across a band either side of the edge.
// A zone may add its plan's marks as one more root, `marks`: a tall mast at each place and a pylon line along each of
// its flagged roads, standing on the grid; a pylon is a solid a body walks round. Its glass ponds are a root of their
// own, `ponds`.
import { AMBER_LIGHT, PAINTS } from "../core/paint";
import { toMesh, withManifoldScope } from "../core/manifold";
import { block, yawQuat } from "../core/primitives";
import { facetedBlob } from "../core/shapes";
import { rng } from "../core/random";
import { compose, concat, transform } from "../core/mesh";
import type { AssetDocument, MeshData, Paint, Part } from "../core/mesh";
import type { AssetId, Vec3 } from "../core/types";
import { box as chamfered, cylinder, lathe, ringSites, rod, sphere, strut, studs } from "../machines/kit/geometry";
import { cableRun } from "../station/rigging";
import { SOLID, terrainHeight, terrainSlope, type Terrain } from "../../src/shared/terrain";
import { finePoint, scarps, SCARP, smooth, type FinePoint } from "../../src/shared/terrain-drawn";
import { fbm3 } from "../textures/noise";

/**
 * A zone's plan to mark on its ground: each place's point, and the flagged roads, lines of points (x east, z south).
 * A place named in `built` has its own buildings and takes no mast.
 */
export interface TerrainMarks {
  places: Readonly<Record<string, readonly [number, number]>>;
  flagged: readonly (readonly (readonly [number, number])[])[];
  built?: readonly string[];
}
/** The ground's paint by place: the gain on its regolith's colour at (x, z), red, green and blue (1: as it is). */
export type GroundTone = (x: number, z: number) => readonly [number, number, number];
/** A pond of black glass lying on the ground: its middle, its surface's height, and its rim's points in order round it. */
export interface Pond { at: readonly [number, number]; level: number; rim: readonly (readonly [number, number])[] }
/** Grid squares along a chunk's side (160 m of Tycho's 2.5 m squares). The east and south chunks take what is left. */
export const CHUNK_SQUARES = 64;

/** A crater floor's regolith (src/shared/recipes.ts `regolith`): painted on the ground's own plane. */
export const GROUND: Paint = { family: "tile", recipe: "regolith" };
/**
 * Impact glass (src/shared/recipes.ts `pond-glass`): melt that pooled and set, painted as the ground is, a mirror to
 * the sky and the sun; and its shore, the ground's own regolith bleached pale.
 */
const GLASS: Paint = { family: "tile", recipe: "pond-glass" };
const SHORE: Paint = GROUND;
/** Steep ground (src/shared/recipes.ts `scarp`): the floor's stone in ribs, between slumps of its dust. */
export const FACE_ROCK: Paint = { family: "field", recipe: "scarp" };

/** The grid's normal at grid point (column, row): central differences inside the grid, one-sided at its edges. */
function normalAt(terrain: Terrain, column: number, row: number, out: Float32Array, at: number): void {
  const { heights, width, depth, cell } = terrain;
  const west = Math.max(0, column - 1), east = Math.min(width - 1, column + 1);
  const north = Math.max(0, row - 1), south = Math.min(depth - 1, row + 1);
  const dx = (heights[row * width + east]! - heights[row * width + west]!) / ((east - west) * cell);
  const dz = (heights[south * width + column]! - heights[north * width + column]!) / ((south - north) * cell);
  const length = Math.hypot(dx, 1, dz);
  out[at] = -dx / length; out[at + 1] = 1 / length; out[at + 2] = -dz / length;
}
/**
 * Cliff relief (scarpMesh): how far (m) a buttress stands out of a big face or a gully sinks into it at most, how many
 * metres across one is about (`across`), and how much longer it runs up the face than across (1 / `upright`).
 */
const RELIEF = { depth: 2.6, across: 30, upright: 0.4 } as const;
const relief = fbm3("terrain-relief", 1 / RELIEF.across, 3);
const ribs = fbm3("terrain-ribs", 1 / SCARP.ribs[1], 3);
/**
 * A face's chiselling: from what rockness its triangles start turning to their own flat normals and where they are
 * whole, and how far whole (`share`) they go.
 */
const FACETS = { rock: [0.7, 0.95], share: 0.85 } as const;
/**
 * Stones lying at the faces' feet where the apron banks: how much the point must be raised (m), between which
 * rocknesses, the share of such points that hold one, and their sizes (m). Drawn only, never solid: small enough to
 * step over.
 */
const RUBBLE = { raised: 0.04, rock: [0.2, 0.75], chance: 0.07, size: [0.12, 0.32], level: 0.5 } as const;
/**
 * A cliff's masses: how far one's value strays from the rock's and how fast they change along the wall and up it
 * (a metre).
 */
const MASSES = { depth: 0.12, along: 0.02, up: 0.035 } as const;
const masses = fbm3("terrain-beds", 1, 3, 0.45);
/**
 * The value of a cliff's rock at (x, y, z), as a gain on the rock's own: broad masses of lighter and darker, wider
 * than tall. Ground that turns to rock as it steepens takes them too.
 */
export const cliffValue = (x: number, y: number, z: number): number => 1 + MASSES.depth * masses([x * MASSES.along, y * MASSES.up, z * MASSES.along]);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Grid columns `c0` … `c1` and rows `r0` … `r1` (corner points, inclusive) as its ground and its steep ground. Ground
 * a body stands on is `ground`, one smooth mesh on the grid's own points, each painted by `tone`. Every square within
 * a point of a face (WALK_SLOPE) is `rock` instead (FACE_ROCK): drawn finer than the grid in the shape SCARP gives
 * it, the walked grid still standing under it as the wall a body slides from. Both carry each point's `tone` and
 * rockness, and the fine shape, its normals and its paint come to the grid's own at the band's outer edge, so the two
 * meet without a gap, a crease or a line in the paint. A square any of whose corners is not `drawn` is left out:
 * another mesh stands there and covers the grid's ragged end (a rim's wall, build/terrain/wall.ts).
 */
function chunkMesh(terrain: Terrain, c0: number, c1: number, r0: number, r1: number, tone: GroundTone | undefined, drawn: ((x: number, z: number) => boolean) | undefined): { ground: MeshData; rock: MeshData | null; rubble: MeshData | null } {
  const { heights, width, depth, x0, z0, cell } = terrain;
  const across = c1 - c0 + 1, down = r1 - r0 + 1, { rocky, band: bands } = scarps(terrain);
  const positions = new Float32Array(across * down * 3), normals = new Float32Array(across * down * 3);
  const paints = new Uint32Array(across * down), byte = (gain: number) => Math.max(0, Math.min(255, Math.round(gain * 128)));
  for (let r = 0; r < down; r++)
    for (let c = 0; c < across; c++) {
      const v = (r * across + c) * 3, column = c0 + c, row = r0 + r;
      positions[v] = x0 + column * cell; positions[v + 1] = heights[row * width + column]!; positions[v + 2] = z0 + row * cell;
      normalAt(terrain, column, row, normals, v);
      // The alpha byte is the point's rockness.
      const [red, green, blue] = tone ? tone(positions[v]!, positions[v + 2]!) : [1, 1, 1];
      paints[v / 3] = (byte(red) | byte(green) << 8 | byte(blue) << 16 | rocky[row * width + column]! << 24) >>> 0;
    }
  /** How much of the fine shape a grid point takes (Scarps `band`). */
  const banded = (column: number, row: number): number => bands[Math.min(depth - 1, Math.max(0, row)) * width + Math.min(width - 1, Math.max(0, column))]!;
  // The fine shape at fine lattice point (fc, fr): the walked grid as drawn (src/shared/terrain-drawn.ts finePoint),
  // and on steep ground pushed out along its level normal by the ribs, as much as the point is in the band.
  // Remembered, as its neighbours read it again for their normals: its place, how far it was raised and its rockness.
  const split = SCARP.split, shapes = new Map<number, readonly [number, number, number, number, number]>();
  const sample: FinePoint = { walked: 0, raised: 0, off: 0, east: 0, south: 0, band: 0, rock: 0 };
  const shape = (fc: number, fr: number): readonly [number, number, number, number, number] => {
    const key = fr * 1e6 + fc, known = shapes.get(key);
    if (known) return known;
    const { walked, raised, off, east, south, band, rock } = finePoint(terrain, fc, fr, sample);
    let x = x0 + fc / split * cell, z = z0 + fr / split * cell;
    const y = walked + raised;
    // Ribs on the face, and on a big face's inside the buttresses and gullies of its relief. A face that runs on
    // under another mesh keeps to the grid there, so it never stands out through that mesh's foot.
    const steep = band * smooth((rock - 0.5) / 0.5), inner = band * smooth((rock - 0.85) / 0.15), slope = Math.hypot(east, south), reach = 4 * cell;
    if (steep > 0 && slope > 1e-6 && !(drawn && !(drawn(x - reach, z) && drawn(x + reach, z) && drawn(x, z - reach) && drawn(x, z + reach)))) {
      // At a lip, where the smoothed ground falls under the walked, the ribs die out: pushed out there, the top of a wall
      // stood out over its own foot and showed a thin overhang under the floor's edge.
      const crest = off < 0 ? 1 - smooth(-off / 0.35) : 1;
      const push = crest * (steep * SCARP.ribs[0] * (1 - 2 * Math.min(1, Math.abs(ribs([x, y * SCARP.ribs[2], z])))) + inner * RELIEF.depth * relief([x, y * RELIEF.upright, z]));
      x -= east / slope * push; z -= south / slope * push;
    }
    const found = [x, y, z, raised, rock] as const;
    shapes.set(key, found);
    return found;
  };
  const indices: number[] = [], fine: { positions: number[]; normals: number[]; paints: number[]; indices: number[] } = { positions: [], normals: [], paints: [], indices: [] };
  const made = new Map<number, number>();
  /** The fine mesh's vertex at fine lattice point (fc, fr), made the first time it is asked for. */
  const vertex = (fc: number, fr: number): number => {
    const key = fr * 1e6 + fc, known = made.get(key);
    if (known !== undefined) return known;
    const [x, y, z, raised, rock] = shape(fc, fr), e = shape(fc + 1, fr), w = shape(fc - 1, fr), s = shape(fc, fr + 1), n = shape(fc, fr - 1);
    const ax = s[0] - n[0], ay = s[1] - n[1], az = s[2] - n[2], bx = e[0] - w[0], by = e[1] - w[1], bz = e[2] - w[2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, length = Math.hypot(nx, ny, nz) || 1;
    // The grid's own normal and paint, as the coarse ground interpolates them, given over to the fine shape's normal
    // as the point is in the band.
    const c = Math.floor(fc / split), r = Math.floor(fr / split), fx = fc / split - c, fz = fr / split - r, local = (r - r0) * across + (c - c0);
    const corners = [local, local + (fx > 0 ? 1 : 0), local + (fz > 0 ? across : 0), local + (fx > 0 ? 1 : 0) + (fz > 0 ? across : 0)] as const;
    const mixed = (read: (v: number) => number): number => lerp(lerp(read(corners[0]), read(corners[1]), fx), lerp(read(corners[2]), read(corners[3]), fx), fz);
    const band = mixed(v => banded(c0 + v % across, r0 + Math.floor(v / across)));
    const normal = [nx, ny, nz].map((own, k) => lerp(mixed(v => normals[v * 3 + k]!), own / length, band));
    const scale = Math.hypot(normal[0]!, normal[1]!, normal[2]!) || 1;
    const channel = (k: number): number => Math.round(mixed(v => paints[v]! >>> 8 * k & 255));
    // A banked apron is dust.
    const dusted = Math.max(0, Math.min(1, rock - SCARP.dust * Math.max(0, raised)));
    const index = fine.positions.length / 3;
    fine.positions.push(x, y, z); fine.normals.push(normal[0]! / scale, normal[1]! / scale, normal[2]! / scale);
    fine.paints.push((channel(0) | channel(1) << 8 | channel(2) << 16 | 128 + Math.round(127 * dusted) << 24) >>> 0);
    made.set(key, index);
    return index;
  };
  /**
   * A triangle of the face drawn chiselled: its own three corners, each turned from its smooth normal toward the
   * triangle's own flat one by its weight (none at the band's edge, so it meets the shared mesh without a crease), as
   * the rim's wall is shaded flat. Shaded smooth, a sunlit wall read soft and pale, like snow.
   */
  const faceted = (shared: readonly number[], weights: readonly number[]): void => {
    const p = shared.map(v => [fine.positions[v * 3]!, fine.positions[v * 3 + 1]!, fine.positions[v * 3 + 2]!] as const);
    const ux = p[1]![0] - p[0]![0], uy = p[1]![1] - p[0]![1], uz = p[1]![2] - p[0]![2], vx = p[2]![0] - p[0]![0], vy = p[2]![1] - p[0]![1], vz = p[2]![2] - p[0]![2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1, smoothY = shared.reduce((sum, v) => sum + fine.normals[v * 3 + 1]!, 0);
    const flip = ny * smoothY < 0 ? -1 : 1;
    nx *= flip / length; ny *= flip / length; nz *= flip / length;
    shared.forEach((v, k) => {
      const w = weights[k]!, index = fine.positions.length / 3;
      const mx = lerp(fine.normals[v * 3]!, nx, w), my = lerp(fine.normals[v * 3 + 1]!, ny, w), mz = lerp(fine.normals[v * 3 + 2]!, nz, w), scale = Math.hypot(mx, my, mz) || 1;
      fine.positions.push(...p[k]!); fine.normals.push(mx / scale, my / scale, mz / scale); fine.paints.push(fine.paints[v]!);
      fine.indices.push(index);
    });
  };
  for (let r = 0; r < down - 1; r++)
    for (let c = 0; c < across - 1; c++) {
      const nw = r * across + c, ne = nw + 1, sw = nw + across, se = sw + 1, column = c0 + c, row = r0 + r;
      if (drawn && ![nw, ne, sw, se].every(v => drawn(positions[v * 3]!, positions[v * 3 + 2]!))) continue;
      // Both halves wound counter-clockwise seen from above (x east, z south): north-east of the diagonal, then
      // south-west, as the walked ground is cut (src/shared/terrain.ts `terrainHeight`).
      if (Math.max(banded(column, row), banded(column + 1, row), banded(column, row + 1), banded(column + 1, row + 1)) <= 0) {
        indices.push(nw, se, ne, nw, sw, se);
        continue;
      }
      for (let j = 0; j < split; j++) for (let i = 0; i < split; i++) {
        const fc = column * split + i, fr = row * split + j;
        for (const corners of [[[fc, fr], [fc + 1, fr + 1], [fc + 1, fr]], [[fc, fr], [fc, fr + 1], [fc + 1, fr + 1]]] as const) {
          const shared = corners.map(([a, b]) => vertex(a, b));
          const weights = corners.map(([a, b]) => FACETS.share * smooth((shape(a, b)[4] - FACETS.rock[0]) / (FACETS.rock[1] - FACETS.rock[0])));
          if (Math.max(...weights) <= 0) { fine.indices.push(...shared); continue; }
          faceted(shared, weights);
        }
      }
    }
  // Rubble at the faces' feet: stones a body steps over (no solids), where the apron banks against a face.
  const rubble: MeshData[] = [];
  for (const [key, [x, y, z, raised, rock]] of shapes) {
    // On ground a body stands on only: taken from wherever the apron raised a point, stones lay on the walls too.
    if (raised < RUBBLE.raised || rock < RUBBLE.rock[0] || rock > RUBBLE.rock[1]) continue;
    if (terrainSlope(terrain, x, z) > RUBBLE.level) continue;
    const random = rng(`terrain-rubble:${key}`);
    if (random() > RUBBLE.chance) continue;
    const size = RUBBLE.size[0] + random() * (RUBBLE.size[1] - RUBBLE.size[0]);
    const stone = facetedBlob([x + (random() - 0.5) * 0.6, y + size * 0.25, z + (random() - 0.5) * 0.6], [size * (0.8 + random() * 0.5), size * (0.5 + random() * 0.3), size * (0.8 + random() * 0.5)], 0, `terrain-rubble:${key}`);
    const paints = new Uint32Array(stone.positions.length / 3), byte = (gain: number) => Math.max(0, Math.min(255, Math.round(gain * 128)));
    const [red, green, blue] = tone ? tone(x, z) : [1, 1, 1];
    paints.fill((byte(red) | byte(green) << 8 | byte(blue) << 16 | 255 << 24) >>> 0);
    rubble.push({ ...stone, uvs: undefined, paints });
  }
  return {
    ground: { positions, normals, indices: new Uint32Array(indices), paints },
    rock: fine.indices.length ? { positions: new Float32Array(fine.positions), normals: new Float32Array(fine.normals), paints: new Uint32Array(fine.paints), indices: new Uint32Array(fine.indices) } : null,
    rubble: rubble.length ? concat(rubble, "rubble") : null,
  };
}

/**
 * The plan's marks. A slim beacon mast 24 m tall with a small amber lamp at its top stands at each place until the place
 * is built: a pin on the horizon a captain steers by, never a block that crowds the view. A pylon line runs beside
 * each flagged road, as a telegraph follows a road across a plain: a post every 40 m to the road's right with an arm
 * across its top, an amber lamp over it, and two cables sagging on to the next. The line shows a road's way from far
 * off and its lamps show it in shadow. Each stands a little into the ground so a slope never shows its foot floating.
 *
 * A pylon is made as a line pole is: a tapered steel tube bolted by its flange to a poured footing, step pegs up
 * alternate sides for the linesman, a switch box at shoulder height with its conduit down into the footing, a
 * crossarm clamped near the top with a brace to each side, a ribbed brown insulator hanging under each end to carry
 * the cable, and a hooded amber lamp on a neck above. A plain square stick with a block on top read as a placeholder.
 */
const MAST = { height: 24, thick: 0.6, top: 1.6, sunk: 0.5 } as const;
/**
 * A pylon: metres, but `sag`, a cable's drop at the middle of its span per metre of span squared (1.2 m over 40 m), and
 * `slope`, the steepest ground (degrees) one stands on. `step`: how far its foot may stand above or below its road.
 */
const PYLON = { every: 40, aside: 5, height: 9, post: 0.3, foot: 0.8, arm: 3, hang: 0.3, lamp: 0.4, sunk: 0.5, cable: 0.04, sag: 0.00075, clear: 8, slope: 24, step: 2 } as const;

/** Points every `every` metres along a line by distance from its start (its start included), each with the line's heading there. */
function alongLine(line: readonly (readonly [number, number])[], every: number): { at: readonly [number, number]; dx: number; dz: number }[] {
  const points: { at: readonly [number, number]; dx: number; dz: number }[] = [];
  let next = 0, walked = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]!, [bx, bz] = line[i]!, length = Math.hypot(bx - ax, bz - az);
    if (length === 0) continue;
    const dx = (bx - ax) / length, dz = (bz - az) / length;
    for (; next <= walked + length; next += every) {
      const t = next - walked;
      points.push({ at: [ax + dx * t, az + dz * t], dx, dz });
    }
    walked += length;
  }
  return points;
}

/**
 * Where each pylon stands: its foot, the heading of its road there, and which unbroken run of pylons it belongs to
 * (cables hang along a run, never across a gap). None stands where the ground beside the road is steep or stands
 * well off the road's own height: a crest's edge, a bank, a cutting.
 */
function pylonSpots(terrain: Terrain, marks: TerrainMarks): { at: Vec3; dx: number; dz: number; line: number }[] {
  const places = Object.values(marks.places), spots: { at: Vec3; dx: number; dz: number; line: number }[] = [], steep = Math.tan(PYLON.slope * Math.PI / 180);
  let run = 0;
  for (const road of marks.flagged) {
    run++;
    for (const { at: [rx, rz], dx, dz } of alongLine(road, PYLON.every)) {
      const x = rx - dz * PYLON.aside, z = rz + dx * PYLON.aside, y = terrainHeight(terrain, x, z);
      const stands = !places.some(([px, pz]) => Math.hypot(px - rx, pz - rz) < PYLON.clear)
        && terrainSlope(terrain, x, z) <= steep && Math.abs(y - terrainHeight(terrain, rx, rz)) <= PYLON.step;
      if (stands) spots.push({ at: [x, y, z], dx, dz, line: run });
      else run++;
    }
  }
  return spots;
}

/** The pylons as solids (src/shared/terrain.ts `Terrain.solids`): each a post as wide as its footing, which a body walks round. */
export function pylonSolids(terrain: Terrain, marks: TerrainMarks): number[] {
  const half = PYLON.foot / 2;
  return pylonSpots(terrain, marks).flatMap(({ at: [x, y, z] }) => [x - half, z - half, x + half, z + half, Math.round((y - 1) * 100) / 100, Math.round((y + PYLON.height) * 100) / 100, SOLID.post]);
}

/** The marks' parts: masts and their tops, and the pylons with their arms, lamps and cables, each one mesh in zone coordinates. */
function markParts(terrain: Terrain, marks: TerrainMarks): Part[] {
  return withManifoldScope(() => {
    const box = (min: [number, number, number], max: [number, number, number], bevel: number) => toMesh(block(min, max, bevel));
    const t = MAST.thick / 2, s = MAST.top / 2, { height, post, foot, arm, hang, lamp, sunk } = PYLON, p = post / 2, f = foot / 2, a = arm / 2;
    const shapes = {
      mast: box([-t, -MAST.sunk, -t], [t, MAST.height - MAST.top, t], 0.03),
      top: box([-s, MAST.height - MAST.top, -s], [s, MAST.height, s], 0.08),
      // A pylon about its own foot, the road running along its local x: its arm lies across the road.
      footing: box([-f, -sunk, -f], [f, 0.3, f], 0.04),
      post: concat([
        toMesh(lathe([[0, 0.3], [p * 1.15, 0.3], [p * 0.62, height], [0, height]], [0, 0, 0], "y", 10)),
        toMesh(chamfered([0.16, 0.34, 0.24], 0.02, [p + 0.06, 1.45, 0])),
      ], "pylon post"),
      arm: concat([
        box([-0.07, height - 0.9, -a], [0.07, height - 0.76, a], 0.01),
        // The flange and its bolts, the switch box's conduit, the pegs, the arm's clamp and braces, the lamp's neck and hood.
        toMesh(cylinder(p * 2, 0.05, 0.012, [0, 0.325, 0], "y", 10)), toMesh(studs(ringSites(p * 1.6, 6, [0, 0.35, 0], "y", 1), 0.05, 0.02)),
        toMesh(rod([p + 0.06, 1.28, 0], [p + 0.06, 0.3, 0], 0.02, 5)),
        ...Array.from({ length: 13 }, (_, k) => toMesh(rod([0, 1.9 + k * 0.45, 0], [(k % 2 ? -1 : 1) * 0.3, 1.9 + k * 0.45, 0], 0.014, 4))),
        toMesh(cylinder(p * 0.95, 0.2, 0.02, [0, height - 0.83, 0], "y", 10)),
        ...[-1, 1].map(side => toMesh(strut([0, height - 1.9, side * 0.1], [0, height - 0.9, side * a * 0.6], [0.04, 0.04], 0.008))),
        toMesh(rod([0, height, 0], [0, height + lamp * 0.5, 0], 0.03, 6)),
        toMesh(lathe([[0, 0.2], [lamp * 0.95, 0], [lamp * 1.02, 0.03], [0.06, 0.26], [0, 0.26]], [0, height + lamp * 1.15, 0], "y", 10)),
      ], "pylon arm"),
      // A ribbed insulator hanging under each end of the arm, the cable in its foot.
      insulator: concat([-a, a].map(z => toMesh(lathe([[0, 0], [0.04, 0], [0.085, 0.03], [0.04, 0.07], [0.085, 0.11], [0.04, 0.15], [0.085, 0.19], [0.04, 0.23], [0.04, hang], [0, hang]],
        [0, height - 0.9 - hang, z], "y", 8))), "pylon insulators"),
      lamp: toMesh(sphere(lamp * 0.62, [0, height + lamp * 0.95, 0], 8)),
    };
    const placed = { mast: [] as MeshData[], top: [] as MeshData[], footing: [] as MeshData[], post: [] as MeshData[], arm: [] as MeshData[], insulator: [] as MeshData[], lamp: [] as MeshData[], cable: [] as MeshData[] };
    for (const [place, [x, z]] of Object.entries(marks.places)) {
      if (marks.built?.includes(place)) continue;
      const m = compose([x, terrainHeight(terrain, x, z), z]);
      placed.mast.push(transform(shapes.mast, m));
      placed.top.push(transform(shapes.top, m));
    }
    // Each line's cables hang from the last pylon's arm ends on to this one's.
    let before: [Vec3, Vec3] | null = null, line = -1;
    for (const spot of pylonSpots(terrain, marks)) {
      const { at: [x, y, z], dx, dz } = spot;
      if (spot.line !== line) { before = null; line = spot.line; }
      // yawQuat turns local +x to (cos, -sin) in (x, z), so local +z lies to the road's right.
      const m = compose([x, y, z], yawQuat(Math.atan2(-dz, dx)));
      for (const name of ["footing", "post", "arm", "insulator", "lamp"] as const) placed[name].push(transform(shapes[name], m));
      const ends = [-a, a].map((side): Vec3 => [x - dz * side, y + height - 0.9 - hang, z + dx * side]) as [Vec3, Vec3];
      if (before) for (const k of [0, 1] as const) {
        const span = Math.hypot(ends[k][0] - before[k][0], ends[k][2] - before[k][2]);
        placed.cable.push(cableRun([before[k], ends[k]], PYLON.cable, span * span * PYLON.sag));
      }
      before = ends;
    }
    const parts: Part[] = [];
    const add = (name: keyof typeof placed, paint: Paint, occludes: boolean) => {
      if (placed[name].length) parts.push({ name, mesh: concat(placed[name], `marks ${name}`), paint, occludes });
    };
    add("mast", PAINTS.shell, true);
    add("top", AMBER_LIGHT, false);
    add("footing", PAINTS.chalk, true);
    add("post", PAINTS.shell, true);
    add("arm", PAINTS.iron, true);
    add("insulator", PAINTS.terracotta, true);
    add("lamp", AMBER_LIGHT, false);
    add("cable", PAINTS.steel, false);
    return parts;
  });
}

/**
 * Where each ring of a pond's glass lies between its middle (0) and its rim (1), and the gain on its colour there: deep
 * and dark in the middle, lighter in bands where the melt flowed and set, palest at the thin edge. No ring is even
 * round: its gain wavers by bearing.
 */
const POND_RINGS: readonly (readonly [at: number, gain: number])[] = [[0, 0.7], [0.3, 0.8], [0.52, 1.05], [0.7, 0.9], [0.84, 1.2], [0.94, 1.05], [1, 1.6]];
/**
 * A pond's shore, past its rim, the dust bleached by the melt's heat: as wide as `most` metres at most and nearly
 * none at its narrowest, its bleach a gain on the ground's tone between `bleach`'s ends, both wandering along it; its
 * outer edge `under` metres below the glass, on the bed. A band of one width and one pallor round every pond read
 * as a clean painted ring. `patches`: dust blown out over the glass's edge, how many to each `per` metres of radius,
 * `size`'s metres across, `lift` metres over the glass, and their gain on the tone.
 */
const POND_SHORE = { most: 2.4, bleach: [1.04, 1.3], under: 0.03, patches: { per: 7, size: [0.7, 2.2], lift: 0.012, gain: [1.14, 1.04] } } as const;

/** A pond's glass as one mesh, level and facing up: rings from its middle out to its rim, each painted its gain. */
function pondMesh({ at, level, rim }: Pond, n: number): MeshData {
  const round = rim.length, count = 1 + (POND_RINGS.length - 1) * round;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2), paints = new Uint32Array(count), indices: number[] = [];
  const put = (v: number, x: number, z: number, gain: number) => {
    const byte = Math.max(0, Math.min(255, Math.round(gain * 128)));
    positions[v * 3] = x; positions[v * 3 + 1] = level; positions[v * 3 + 2] = z; normals[v * 3 + 1] = 1; uvs[v * 2] = x + z; uvs[v * 2 + 1] = 1;
    paints[v] = (byte | byte << 8 | byte << 16 | 128 << 24) >>> 0;
  };
  put(0, at[0], at[1], POND_RINGS[0]![1]);
  const vertex = (ring: number, k: number) => 1 + (ring - 1) * round + k % round;
  for (let ring = 1; ring < POND_RINGS.length; ring++) {
    const [share, gain] = POND_RINGS[ring]!;
    for (let k = 0; k < round; k++) {
      const a = k / round * Math.PI * 2, waver = 1 + 0.22 * Math.sin(3 * a + ring * 1.7 + n) + 0.12 * Math.sin(7 * a + ring * 0.9 + n * 2.1);
      put(vertex(ring, k), at[0] + (rim[k]![0] - at[0]) * share, at[1] + (rim[k]![1] - at[1]) * share, gain * waver);
      // Counter-clockwise seen from above (x east, z south).
      if (ring === 1) indices.push(0, vertex(1, k + 1), vertex(1, k));
      else indices.push(vertex(ring - 1, k), vertex(ring - 1, k + 1), vertex(ring, k + 1), vertex(ring - 1, k), vertex(ring, k + 1), vertex(ring, k));
    }
  }
  return { positions, normals, uvs, paints, indices: new Uint32Array(indices) };
}

/**
 * A pond's shore as one mesh: a level band round its rim (POND_SHORE), wider and narrower, paler and less pale along
 * it, fading out to the ground's own tone at its outer edge; and the patches of dust lying over the glass's edge.
 */
function shoreMesh({ at, level, rim }: Pond, n: number, tone: GroundTone | undefined): MeshData {
  const round = rim.length, rows = [[0, 1], [0.45, 0.4], [1, 0]] as const;
  const positions: number[] = [], normals: number[] = [], paints: number[] = [], indices: number[] = [];
  const put = (x: number, y: number, z: number, gain: number): void => {
    const [red, green, blue] = tone ? tone(x, z) : [1, 1, 1];
    const byte = (k: number) => Math.max(0, Math.min(255, Math.round(k * gain * 128)));
    positions.push(x, y, z); normals.push(0, 1, 0); paints.push((byte(red) | byte(green) << 8 | byte(blue) << 16 | 128 << 24) >>> 0);
  };
  for (let k = 0; k < round; k++) {
    const [rx, rz] = rim[k]!, a = Math.atan2(rz - at[1], rx - at[0]), out = Math.hypot(rx - at[0], rz - at[1]) || 1;
    const wide = POND_SHORE.most * Math.min(1, Math.max(0.04, 0.45 + 0.3 * Math.sin(4 * a + n * 1.7) + 0.25 * Math.sin(11 * a + n * 0.6) + 0.15 * Math.sin(19 * a + n * 2.2)));
    const bleach = POND_SHORE.bleach[0] + (POND_SHORE.bleach[1] - POND_SHORE.bleach[0]) * (0.5 + 0.3 * Math.sin(6 * a + n * 2.7) + 0.2 * Math.sin(15 * a + n));
    for (const [reach, pale] of rows) {
      const d = wide * reach / out;
      put(rx + (rx - at[0]) * d, reach === 1 ? level - POND_SHORE.under : level, rz + (rz - at[1]) * d, 1 + (bleach - 1) * pale);
    }
    const v = k * 3, w = (k + 1) % round * 3;
    for (let row = 0; row < 2; row++) indices.push(v + row, w + row, w + row + 1, v + row, w + row + 1, v + row + 1);
  }
  // Each patch a lobed blot straddling the rim, longer along it than across, fanned from its middle.
  const random = rng(`pond-dust:${n}`), radius = rim.reduce((sum, [x, z]) => sum + Math.hypot(x - at[0], z - at[1]), 0) / round;
  const { per, size, lift, gain } = POND_SHORE.patches, sides = 11;
  for (let p = 0; p < Math.round(radius / per) + 2; p++) {
    const [rx, rz] = rim[Math.floor(random() * round)]!, out = Math.hypot(rx - at[0], rz - at[1]) || 1, ux = (rx - at[0]) / out, uz = (rz - at[1]) / out;
    const across = size[0] + random() * (size[1] - size[0]), stretch = 1 + random() * 0.9, inward = across * (0.15 + random() * 0.5);
    const cx = rx - ux * inward, cz = rz - uz * inward, first = positions.length / 3;
    put(cx, level + lift, cz, gain[0]);
    for (let s = 0; s < sides; s++) {
      const t = s / sides * Math.PI * 2, r = across / 2 * (0.6 + random() * 0.55), along = Math.cos(t) * r * stretch, outward = Math.sin(t) * r;
      // Along the rim (uz, −ux) and out from the middle (ux, uz), turned as x and z are, so the fan winds as the glass's does.
      put(cx + uz * along + ux * outward, level + lift, cz - ux * along + uz * outward, gain[1]);
      indices.push(first, first + 1 + (s + 1) % sides, first + 1 + s);
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), paints: new Uint32Array(paints), indices: new Uint32Array(indices) };
}

/**
 * Pack `id`'s documents: the grid's chunks, each a root; the plan's `marks` root when given; and a `ponds` root for the
 * glass ponds lying on it. `tone` paints the ground by place: the gain on its regolith's colour at each grid point,
 * red, green and blue (1: as it is, up to 2). `drawn` says where the grid is drawn at all (everywhere without): a
 * chunk wholly outside it is no root.
 */
export function terrainDocuments(id: AssetId, terrain: Terrain, { marks, tone, ponds, drawn }: { marks?: TerrainMarks; tone?: GroundTone; ponds?: readonly Pond[]; drawn?: (x: number, z: number) => boolean } = {}): AssetDocument[] {
  const columns = Math.ceil((terrain.width - 1) / CHUNK_SQUARES), rows = Math.ceil((terrain.depth - 1) / CHUNK_SQUARES);
  const documents: AssetDocument[] = [];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const c0 = column * CHUNK_SQUARES, r0 = row * CHUNK_SQUARES;
      const { ground, rock, rubble } = chunkMesh(terrain, c0, Math.min(terrain.width - 1, c0 + CHUNK_SQUARES), r0, Math.min(terrain.depth - 1, r0 + CHUNK_SQUARES), tone, drawn);
      const parts: Part[] = [];
      if (ground.indices.length) parts.push({ name: "ground", mesh: ground, paint: GROUND, occludes: true, smooth: true });
      if (rock) parts.push({ name: "rock", mesh: rock, paint: FACE_ROCK, occludes: true, smooth: true });
      if (rubble) parts.push({ name: "rubble", mesh: rubble, paint: FACE_ROCK, occludes: true, smooth: false });
      if (parts.length) documents.push({ id, root: `chunk-${column}-${row}`, anchors: [], rays: false, parts });
    }
  if (marks) documents.push({ id, root: "marks", anchors: [], rays: false, parts: markParts(terrain, marks) });
  if (ponds?.length) documents.push({
    id, root: "ponds", anchors: [], rays: false,
    parts: [
      { name: "glass", mesh: concat(ponds.map(pondMesh), "ponds"), paint: GLASS, occludes: false, smooth: true },
      { name: "shore", mesh: concat(ponds.map((pond, n) => shoreMesh(pond, n, tone)), "pond shores"), paint: SHORE, occludes: false, smooth: true },
    ],
  });
  return documents;
}
