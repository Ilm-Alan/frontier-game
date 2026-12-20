// A crater's rim wall as its drawn rock: the cliff no captain climbs, drawn finer than the walked grid and in its own
// forms, where the grid can only show a ramp.
//
// What it is and how it formed. A young crater's wall is its rim rock slumped inward in blocks, each a hundred metres
// and more along the wall, each dropped and tilted back its own way: so the wall steps up in benches that never run
// round at one height, and some blocks keep one bench where others keep two. A block's faces are jointed rock in
// courses, a stone standing metres proud of its neighbour or behind it; dust lies pale on every bench and every
// stone's top, and slides down between the blocks in chutes, where the wall falls back in a gully and its crest dips.
// The crest is the top course's stones, some fallen away: a broken line against the sky.
//
// How it meets the walked ground. The grid still stands under it as the wall a body cannot climb (src/shared/terrain.ts).
// The wall's foot is where the walked ground itself turns too steep to stand on, found bearing by bearing (`standOn`),
// so a hollow cut into the cliff's foot moves the wall back with it. The grid is drawn up to the last square wholly
// inside that foot; an apron of dust lies over its ragged end, and the wall rises from the apron on the grid's own
// slope for as high as a jump lands, so feet meet drawn rock.
//
// What failed before this, as a player saw it:
// - A relief of noise pushed along the grid's normals on the grid's own cliff (buttresses 2.6 m deep, 30 m across): on
//   a wall 160 m high it showed as nothing but its paint's blotches, and the crest, cut by the square grid, as a
//   saw's teeth.
// - The wall's foot taken from the plan's line alone: where a crater cut into the cliff a captain walked on into the
//   drawn rock. And the grid kept to any square touching the foot: its far corners stood out of the wall as grey
//   pyramids, metres high in the Dark's bay.
// - Stones a metre proud under painted joint lines: smooth slabs in crazy paving. The joints are modelled now.
// - Dust banked 25 m up the lowest face: the paint's streaks drew it out as flames.
import type { AssetDocument, Paint } from "../core/mesh";
import { rng } from "../core/random";
import type { AssetId } from "../core/types";
import { terrainHeight, terrainSlope, WALK_SLOPE, type Terrain } from "../../src/shared/terrain";
import { fbm3 } from "../textures/noise";
import { cliffValue } from "./pack";
import { dustByte } from "./stones";

/** The wall's rock (src/shared/recipes.ts `cliff`): the standing stones' own, in broad calm masses, painted in space. */
const CLIFF: Paint = { family: "field", recipe: "cliff" };

/** A rim: how far from the zone's middle its cliff's foot and its crest stand at bearing `a` (radians, from east through south). */
export interface Rim { foot(a: number): number; crest(a: number): number }

/**
 * Metres and degrees. `along` and `up`: its vertices' spacing along its foot and up its face. `kick`: how high its
 * lowest stretch keeps the walked grid's slope, `proud` in front of it. `apron`: its dust at the wall's foot, which
 * is the ground there: the grid stops `cut` inside the foot and the apron lies `over` metres in, `lift` over the walked
 * height, its edge `edge` further in and `sunk` under the grid. `riser`
 * and `tread`: how steep a block's faces stand and its benches lie. `benches`: the share of its height each bench
 * stands at, `stray` either way by block, `tilt` either way from a block's middle to its end, `wander` either way
 * along it, and `single` the share of blocks that keep the lower bench alone. `blocks`: a slump block's length along
 * the wall, `set` how far one stands forward of or behind the wall's line and `drop` how far its crest has sunk at
 * most. `gully`: its half width, how far back the wall falls in one and how far its crest dips. `courses`: how tall a
 * course of stones is, how long its stones, how far one stands proud of or behind the face, and how far a stone's own
 * value strays. `swell`: the face's slow swell, its depth and its length along the wall. `crest`: its stones' lengths,
 * how far their tops stray, the share of them fallen away and how far a gap drops, the flat behind its lip and the
 * drop behind that. `chunk`: the degrees of bearing a root spans.
 */
const WALL = {
  along: 3, up: 2.4, kick: 6, proud: 0.5,
  apron: { cut: 3, over: 11, edge: 3, sunk: 0.8, lift: 0.06 },
  riser: 77, tread: 11, benches: [0.3, 0.64], stray: 0.12, tilt: 0.07, wander: 0.03, single: 0.3,
  blocks: [70, 230], set: 12, drop: 14,
  gully: { half: [9, 20], back: 16, dip: 20 },
  courses: { tall: 9, long: [7, 15], proud: 3, value: 0.08, chisel: 1.6 },
  swell: { depth: 1.5, long: 55 },
  crest: { long: [8, 17], stray: 6, fallen: 0.2, gap: 11, back: 12, drop: 9 },
  chunk: 15,
} as const;
/** Rows up each stretch of its profile: the apron's sunk edge, the apron, the kick, then a face and a bench twice, the top face, the crest's flat and its back. */
const ROWS = [2, 11, 3, 17, 7, 17, 7, 18, 4, 3] as const;
/**
 * The stretches that are rock faces, and the first and last a course's stones show on: those are drawn in flat
 * facets, each triangle its own plane as the standing stones are, so a stone proud of its neighbour is a block with
 * chamfered edges. Shaded smooth across its vertices it was a pillow, and the wall a quilt of them.
 */
const FACES: readonly number[] = [3, 5, 7], FIRST = 3, LAST = 7;

const TAU = Math.PI * 2, DEGREE = Math.PI / 180;
const smooth = (t: number): number => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** A repeatable number in 0 … 1 for a pair of whole numbers. */
function hash(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x8da6b343) ^ Math.imul(b | 0, 0xd8163841);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * `rim` with its foot where `terrain`'s walked ground ends: at each bearing, the nearest point to the middle from which
 * the ground stays too steep to stand on all the way out to mid-cliff, looked for `reach` metres either side of the
 * plan's foot. Then the least line outside all of those that turns no more than `turn` metres a metre along the wall:
 * no column of the wall stands inside ground a neighbour's captain walks, and neighbours' feet stay close enough for
 * one apron to cover the grid's end under both.
 */
export function standOn(terrain: Terrain, rim: Rim, reach = 40, turn = 1): Rim {
  const BEARINGS = 4096, found = new Float32Array(BEARINGS);
  for (let i = 0; i < BEARINGS; i++) {
    const a = (i / BEARINGS) * TAU, cos = Math.cos(a), sin = Math.sin(a), plan = rim.foot(a);
    let r = Math.min(plan + reach, (plan + rim.crest(a)) / 2);
    while (r > plan - reach && terrainSlope(terrain, cos * (r - 1), sin * (r - 1)) > WALK_SLOPE) r -= 1;
    found[i] = r;
  }
  // Two sweeps round the ring each way carry every bearing's foot on to its neighbours, less the turn allowed between them.
  const turned = Float32Array.from(found);
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let i = 0; i < BEARINGS * 2; i++) { const at = i % BEARINGS, before = (at + BEARINGS - 1) % BEARINGS; turned[at] = Math.max(turned[at]!, turned[before]! - turn * turned[before]! * TAU / BEARINGS); }
    for (let i = BEARINGS * 2; i > 0; i--) { const at = i % BEARINGS, after = (at + 1) % BEARINGS; turned[at] = Math.max(turned[at]!, turned[after]! - turn * turned[after]! * TAU / BEARINGS); }
  }
  // The ground was felt for a metre at a time, so that line steps: the mean of the farthest foot near each bearing is
  // smooth and still outside every one of them. Stepped, the wall's foot ran in a saw's teeth along the floor.
  const near = (from: Float32Array, i: number, reach: number, pick: (values: number[]) => number): number =>
    pick(Array.from({ length: 2 * reach + 1 }, (_, k) => from[(i + k - reach + BEARINGS) % BEARINGS]!));
  const farthest = Float32Array.from(turned, (_, i) => near(turned, i, 5, values => Math.max(...values)));
  const foot = Float32Array.from(farthest, (_, i) => near(farthest, i, 3, values => values.reduce((sum, value) => sum + value, 0) / values.length));
  return {
    crest: rim.crest,
    foot: a => {
      const at = ((a / TAU) % 1 + 1) % 1 * BEARINGS, i = Math.floor(at);
      return lerp(foot[i % BEARINGS]!, foot[(i + 1) % BEARINGS]!, at - i);
    },
  };
}

/** Whether the wall is drawn in place of the walked grid at (x, z): from a little inside its cliff's foot, where its apron lies. */
export const behindWall = (rim: Rim, x: number, z: number): boolean => Math.hypot(x, z) > rim.foot(Math.atan2(z, x)) - WALL.apron.cut;

/**
 * A slump block: the bearings it runs between, how far it stands forward (−1 … 1 of `set`), how far it has dropped
 * (0 … 1 of `drop`), its benches' heights (shares) and how they tilt from its near end to its far one (−1 … 1 of
 * `tilt`), its lower bench's share of both benches' depth, and its gullies' half widths.
 */
interface Block { from: number; to: number; set: number; drop: number; benches: readonly [number, number]; tilt: number; split: number; half: readonly [number, number] }

/** The blocks round the rim, in order of bearing, the last ending where the first begins. */
function blocksOf(rim: Rim, id: string): Block[] {
  const random = rng(`${id}:wall`), blocks: Block[] = [];
  const pick = ([lo, hi]: readonly [number, number]) => lerp(lo, hi, random());
  let a = 0, half = pick(WALL.gully.half);
  while (a < TAU) {
    const wide = pick(WALL.blocks) / rim.foot(a), to = TAU - (a + wide) < WALL.blocks[0] / rim.foot(a) ? TAU : a + wide, next = pick(WALL.gully.half);
    // A block with one bench keeps its upper one as a narrow step under its crest.
    const single = random() < WALL.single;
    blocks.push({
      from: a, to, set: 2 * random() - 1, drop: random() ** 2,
      benches: [WALL.benches[0] + WALL.stray * (2 * random() - 1) + (single ? 0.1 : 0), single ? 0.93 : WALL.benches[1] + WALL.stray * (2 * random() - 1)],
      tilt: 2 * random() - 1, split: single ? 0.86 : lerp(0.3, 0.7, random()), half: [half, next],
    });
    a = to; half = next;
  }
  // The ring closes: the last block's far gully is the first's near one.
  blocks[blocks.length - 1] = { ...blocks.at(-1)!, half: [blocks.at(-1)!.half[0], blocks[0]!.half[0]] };
  return blocks;
}

/**
 * The wall as documents of pack `id`, a root each `chunk` degrees of bearing (`chunk-rim-<n>`: the ground's chunks'
 * kin, their paint running on across them). `rim`'s foot is the walked ground's own (`standOn`).
 */
export function wallDocuments(id: AssetId, terrain: Terrain, rim: Rim): AssetDocument[] {
  const blocks = blocksOf(rim, id), swell = fbm3("terrain-wall-swell", 1, 2);
  const columns = Math.round((TAU * rim.foot(0)) / WALL.along), rows = ROWS.reduce((sum, n) => sum + n + 1, 0);
  const positions = new Float32Array(columns * rows * 3), paints = new Uint32Array(columns * rows);
  const tanRiser = Math.tan(WALL.riser * DEGREE), tanTread = Math.tan(WALL.tread * DEGREE);
  const gain = (value: number) => Math.max(0, Math.min(255, Math.round(value * 128)));
  for (let column = 0; column < columns; column++) {
    // Its stones are counted along the wall by its own columns: a bearing's metres change with the foot's distance.
    const a = (column / columns) * TAU, cos = Math.cos(a), sin = Math.sin(a), foot = rim.foot(a), far = rim.crest(a) - foot, arc = column * WALL.along;
    const block = blocks.find(candidate => a < candidate.to)!;
    // How far into a gully this bearing stands: whole at a block's end, none past the gully's half width.
    const gully = Math.max(smooth(1 - ((a - block.from) * foot) / block.half[0]), smooth(1 - ((block.to - a) * foot) / block.half[1]));
    const height = (inward: number) => terrainHeight(terrain, cos * (foot - inward), sin * (foot - inward));
    const base = height(0), top = height(-far);
    // The crest: the top course's stones, each its own height and some fallen away, lower by its block's drop and
    // dipping where a gully cuts it.
    const stones = lerp(WALL.crest.long[0], WALL.crest.long[1], hash(7, Math.floor(arc / 400))), stone = Math.floor(arc / stones);
    const stands = WALL.crest.stray * (2 * hash(11, stone) - 1) - (hash(13, stone) < WALL.crest.fallen ? WALL.crest.gap : 0);
    const crest = top + (stands - WALL.drop * block.drop) * (1 - gully) - WALL.gully.dip * gully;
    // A block's benches run aslant of the wall and wander along it: no lip is a ruled line.
    const aslant = WALL.tilt * block.tilt * (2 * (a - block.from) / (block.to - block.from) - 1);
    const bench = [0, 1].map(k => block.benches[k]! + aslant + WALL.wander * swell([arc / 70, 3.3 + k * 5.1, 0])) as [number, number];
    const slope = Math.max(1.2, (top - base) / far), kick: readonly [number, number] = [WALL.kick / slope - WALL.proud, base + WALL.kick];
    const out = far + WALL.set * block.set, rise = crest - kick[1];
    // A block's profile from its kick: a face, a bench, a face, a bench, a face to the crest's lip. Its benches share
    // the depth its faces leave of the way out to its crest.
    const benches = Math.max(10, (out - kick[0] - rise / tanRiser) / (1 - tanTread / tanRiser));
    const deep = [benches * block.split, benches * (1 - block.split)] as const;
    const lip1: [number, number] = [kick[0] + Math.max(0, base + (crest - base) * bench[0] - kick[1]) / tanRiser, Math.max(kick[1], base + (crest - base) * bench[0])];
    const back1: [number, number] = [lip1[0] + deep[0], lip1[1] + deep[0] * tanTread];
    const lip2: [number, number] = [back1[0] + Math.max(0, base + (crest - base) * bench[1] - back1[1]) / tanRiser, Math.max(back1[1], base + (crest - base) * bench[1])];
    const back2: [number, number] = [lip2[0] + deep[1], Math.min(crest - 1, lip2[1] + deep[1] * tanTread)];
    const lip: [number, number] = [Math.max(out, back2[0] + 2), crest];
    // A gully's chute: one sagging run of dust from the kick to the crest, further back than any block.
    const chuteLip: [number, number] = [far + WALL.gully.back, crest];
    const chute = (t: number): [number, number] => [lerp(kick[0], chuteLip[0], t), lerp(kick[1], chuteLip[1], t) - 10 * Math.sin(Math.PI * t)];
    const blend = (stand: readonly [number, number], t: number): [number, number] => { const [x, y] = chute(t); return [lerp(stand[0], x, gully), lerp(stand[1], y, gully)]; };
    const end = blend(lip, 1), { over, edge, sunk, lift } = WALL.apron;
    const knots: (readonly [number, number])[] = [
      [-over - edge, height(over + edge) - sunk], [-over, height(over) + lift], [-WALL.proud, height(WALL.proud) + lift], kick,
      blend(lip1, 0.22), blend(back1, 0.36), blend(lip2, 0.6), blend(back2, 0.74), end,
      [end[0] + WALL.crest.back, end[1] - 1], [end[0] + WALL.crest.back + 10, end[1] - WALL.crest.drop],
    ];
    let row = 0;
    for (let stretch = 0; stretch < ROWS.length; stretch++) {
      const [x0, y0] = knots[stretch]!, [x1, y1] = knots[stretch + 1]!, face = FACES.includes(stretch);
      for (let k = 0; k <= ROWS[stretch]!; k++, row++) {
        const t = k / ROWS[stretch]!;
        // The apron lies on the walked ground itself, a hand over it, whatever the ground does under it.
        let x = lerp(x0, x1, t), y = stretch === 1 ? height(-x) + lift : lerp(y0, y1, t), value = 1;
        if (stretch >= FIRST && stretch <= LAST) {
          // The courses: each stone its own length along its course, metres proud of the face or behind it, lighter or
          // darker than its neighbours. A bench's dust and a chute's bury most of it; it grows in up the lowest face,
          // which stands on the kick where the walked ground is.
          // Most stand near the face and a few well off it; a course's joints step up and down along the wall, so no
          // joint is ruled round it: every stone equally proud, in level courses, was a wall of toy bricks.
          const course = Math.floor((y + 5 * hash(17, Math.floor(arc / 26))) / WALL.courses.tall), long = lerp(WALL.courses.long[0], WALL.courses.long[1], hash(3, course));
          const piece = Math.floor((arc + long * hash(5, course)) / long), shown = (face ? 1 : 0.3) * (1 - gully) * (stretch === FIRST ? smooth(t * 2.5) : 1);
          const stand = 2 * hash(course, piece) - 1;
          // Each stone's face is one or two broad planes, split along a line of its own and each tilted its own way, as
          // a block breaks: flat, a stone nine metres tall was one plain plane from the Landing under it; with every
          // facet of the mesh tilted at random it was a quilt of grey squares.
          const u = (arc + long * hash(5, course)) / long - piece - 0.5, w = (y + 5 * hash(17, Math.floor(arc / 26))) / WALL.courses.tall - course - 0.5;
          const turn = hash(piece + 31, course) * Math.PI, half = u * Math.cos(turn) + w * Math.sin(turn) > (hash(piece, course + 57) - 0.5) * 0.5 ? 1 : 0;
          const chisel = face ? WALL.courses.chisel * ((2 * hash(piece * 2 + half, course + 211) - 1) * u + (2 * hash(piece * 2 + half, course + 419) - 1) * w) : 0;
          x -= shown * (WALL.courses.proud * Math.sign(stand) * Math.abs(stand) ** 2.2 + chisel + WALL.swell.depth * swell([arc / WALL.swell.long, y / (WALL.swell.long * 1.6), 0]));
          value += shown * WALL.courses.value * (2 * hash(piece, course + 977) - 1);
        }
        const v = column * rows + row, r = foot + x, px = cos * r, pz = sin * r;
        positions[v * 3] = px; positions[v * 3 + 1] = y; positions[v * 3 + 2] = pz;
        // Dust: whole on the apron, thinning up the kick and gone a few metres up the face; whole down a chute; and
        // (the recipe's own) on whatever faces up.
        const banked = stretch < 2 ? 1 : stretch === 2 ? 1 - 0.5 * t : stretch === FIRST ? 0.5 * (1 - smooth(t * 8)) : 0;
        const dust = Math.max(banked, stretch >= FIRST && stretch <= LAST ? 0.9 * gully : 0);
        const bed = gain(cliffValue(px, y, pz) * value);
        paints[v] = (bed | bed << 8 | bed << 16 | dustByte(dust) << 24) >>> 0;
      }
    }
  }
  // Normals: each stretch's own, across its rows and the columns either side, so a bench's lip and a face's foot keep
  // their edge; the ring's columns wrap.
  const normals = new Float32Array(columns * rows * 3);
  const at = (column: number, row: number, k: number): number => positions[(((column + columns) % columns) * rows + row) * 3 + k]!;
  for (let column = 0; column < columns; column++) {
    let first = 0;
    for (const count of ROWS) {
      for (let k = 0; k <= count; k++) {
        const row = first + k, below = first + Math.max(0, k - 1), above = first + Math.min(count, k + 1);
        const ux = at(column, above, 0) - at(column, below, 0), uy = at(column, above, 1) - at(column, below, 1), uz = at(column, above, 2) - at(column, below, 2);
        const ax = at(column + 1, row, 0) - at(column - 1, row, 0), ay = at(column + 1, row, 1) - at(column - 1, row, 1), az = at(column + 1, row, 2) - at(column - 1, row, 2);
        // Along the wall (bearings turn from east through south) × up the face: out of the rock, toward the crater.
        let nx = uz * ay - uy * az, ny = ux * az - uz * ax, nz = uy * ax - ux * ay;
        const length = Math.hypot(nx, ny, nz) || 1, v = (column * rows + row) * 3;
        nx /= length; ny /= length; nz /= length;
        normals[v] = nx; normals[v + 1] = ny; normals[v + 2] = nz;
      }
      first += count + 1;
    }
  }
  const documents: AssetDocument[] = [], per = Math.round((columns * WALL.chunk) / 360);
  for (let c0 = 0, n = 0; c0 < columns; c0 += per, n++) {
    const across = Math.min(per, columns - c0) + 1, shared = across * rows;
    const p: number[] = new Array(shared * 3), nm: number[] = new Array(shared * 3), pt: number[] = new Array(shared), indices: number[] = [];
    for (let c = 0; c < across; c++) {
      const from = ((c0 + c) % columns) * rows;
      for (let k = 0; k < rows * 3; k++) { p[c * rows * 3 + k] = positions[from * 3 + k]!; nm[c * rows * 3 + k] = normals[from * 3 + k]!; }
      for (let k = 0; k < rows; k++) pt[c * rows + k] = paints[from + k]!;
    }
    /** A facet: a triangle of its own three vertices, its normal its plane's. */
    const facet = (corners: readonly [number, number, number]): void => {
      const [a, b, c] = corners.map(v => v * 3) as [number, number, number];
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz) || 1;
      for (const v of corners) {
        indices.push(pt.length);
        p.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!); nm.push(nx / length, ny / length, nz / length); pt.push(pt[v]!);
      }
    };
    for (let c = 0; c < across - 1; c++) {
      let first = 0;
      ROWS.forEach((count, stretch) => {
        for (let k = 0; k < count; k++) {
          const a = c * rows + first + k, b = a + rows;
          // Counter-clockwise seen from the crater: on along the wall, then up the face.
          if (stretch >= FIRST && stretch <= LAST) { facet([a, b + 1, a + 1]); facet([a, b, b + 1]); }
          else indices.push(a, b + 1, a + 1, a, b, b + 1);
        }
        first += count + 1;
      });
    }
    documents.push({ id, root: `chunk-rim-${n}`, anchors: [], rays: false, parts: [
      { name: "wall", mesh: { positions: new Float32Array(p), normals: new Float32Array(nm), paints: new Uint32Array(pt), indices: new Uint32Array(indices) }, paint: CLIFF, occludes: true, smooth: true },
    ] });
  }
  return documents;
}
