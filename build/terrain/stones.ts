// Standing stones: the rock that stands on open ground the way trees stand in a wood. Needles, fins, leaning slabs and
// low blocks, each a few sharp shards of many flat faces with rubble at their feet, and cobbles strewn on their own, as
// the painters of the Moon drew its peaks before anyone had seen them. A kit of shapes is made once, in metres with the
// ground at y = 0, and a zone stands copies of them about its ground, each turned and scaled its own way. A stone is
// drawn and walked alike: its solids are measured from the drawn rock over half-metre columns of ground, so a body is
// stopped by the face it sees, stands on a block's level top or a boulder, and walks in under a slab that leans.
import { compose, concat, transform } from "../core/mesh";
import type { AssetDocument, MeshData, Paint, Part } from "../core/mesh";
import { yawQuat } from "../core/primitives";
import { rng } from "../core/random";
import type { AssetId, Mat4 } from "../core/types";
import { SOLID, terrainHeight, type Terrain } from "../../src/shared/terrain";

export type StoneKind = "needle" | "fin" | "slab" | "block" | "cobble";
/** How many shapes the kit holds of each kind. */
export const STONE_SHAPES: Readonly<Record<StoneKind, number>> = { needle: 6, fin: 4, slab: 3, block: 4, cobble: 4 };
/** One stone stood on the ground: its kind and which of the kit's shapes, where (x east, z south), turned and scaled. */
export interface Stone { kind: StoneKind; shape: number; at: readonly [number, number]; yaw: number; scale: number }

/**
 * Rock: a stone's and a cliff's alike, so what stands on the floor is the stuff of the walls round it. Painted in
 * space where it stands (src/shared/recipes.ts `rock`): the paint is the place's, never the stone's, so no two stones
 * wear the same marks and a wall carries no tile to swirl or line up.
 */
export const ROCK: Paint = { family: "field", recipe: "rock" };
/** How high up a stone's foot the dust lies banked against it (m). */
const SKIRT = 1.6;
/** A stone's value from its foot to its tips: modelled as a painter lights a spire, dark low and light high. */
const MODEL = [0.8, 1.12] as const;
/** The paint word's alpha for a share of dust (the rock recipe's vertex dust): 128 none … 255 whole. */
export const dustByte = (share: number): number => 128 + Math.round(127 * Math.max(0, Math.min(1, share)));
/**
 * A rock face's paint (a mesh's `paints` word), its normal's rise `up`: `tone` and `own` (−1 … 1) of its own value as
 * a gain on the rock, a breath warm where lighter and cool where darker as a painter breaks grey rock into planes;
 * and, in its spare byte, the dust banked within the skirt of the ground `above` metres under it. Dust takes none of
 * the gain: where it lies whole (banked, or on a level face) the gain is 1.
 */
export function rockPaint(up: number, own: number, above = Infinity, tone = 1): number {
  // Where dust lies on a face by its rise is the recipe's own (its `dust.from` and `dust.to`).
  const lying = Math.min(1, Math.max(0, (up - 0.68) / 0.17)), banked = up > -0.2 ? Math.min(1, Math.max(0, 1 - above / SKIRT)) ** 2 : 0, dust = Math.max(lying, banked);
  const value = (1 + own * 0.1) * tone, hue = [1 + own * 0.03, 1, 1 - own * 0.03] as const;
  const byte = (k: number) => Math.max(0, Math.min(255, Math.round((value * hue[k]! + (1 - value * hue[k]!) * dust) * 128)));
  return (byte(0) | byte(1) << 8 | byte(2) << 16 | dustByte(banked) << 24) >>> 0;
}
/** Ground that steepens toward a face darkens toward its rock: the gain on the regolith's colour where it has turned whole. */
export const ROCK_TONE = [0.8, 0.8, 0.82] as const;
/** How far a stone's foot goes into the ground (m), so it stands in a slope without a gap under it. */
const SUNK = 2.5;
const TAU = Math.PI * 2;

type V3 = [number, number, number];

/** Flat-faced triangles gathered into one mesh: each its own three vertices and its face's normal. */
class Faces {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];

  /** Triangle a, b, c, turned to face away from `inside`. */
  add(a: V3, b: V3, c: V3, inside: V3): void {
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) return;
    nx /= length; ny /= length; nz /= length;
    const mx = (a[0] + b[0] + c[0]) / 3, my = (a[1] + b[1] + c[1]) / 3, mz = (a[2] + b[2] + c[2]) / 3;
    if (nx * (mx - inside[0]) + ny * (my - inside[1]) + nz * (mz - inside[2]) < 0) { [b, c] = [c, b]; nx = -nx; ny = -ny; nz = -nz; }
    for (const p of [a, b, c]) { this.positions.push(p[0], p[1], p[2]); this.normals.push(nx, ny, nz); }
  }

  mesh(): MeshData {
    const count = this.positions.length / 3, indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
    return { positions: new Float32Array(this.positions), normals: new Float32Array(this.normals), indices };
  }
}

/**
 * One shard: a many-sided column from under the ground at (`at`) to `height`, `radius` at the ground and narrowing to
 * `tip` of that by `power`, squeezed to `flat` of its width one way, turned by `turn`, its top `lean` metres off its
 * foot. Its sides break in at `shoulders` ledges, each a step narrower, and twist a little as they rise: broken rock,
 * never a cone. Its top is pinched to `crest` of its width across one line and tipped along it: a chisel's edge at
 * 0.15, a slanted roof at 0.6, a level top to stand on at 1.
 */
interface Shard { at: readonly [number, number]; height: number; radius: number; sides: number; flat: number; turn: number; lean: readonly [number, number]; tip: number; power: number; shoulders: number; crest: number; hewn?: boolean }
function shard(faces: Faces, random: () => number, { at, height, radius, sides: given, flat, turn, lean, tip, power, shoulders, crest, hewn }: Shard): void {
  // A hewn shard is a slab: few clean planes, straight along its lean, where the rest are rough and twisted. A rough
  // one has twice its sides, every other edge set back: chiselled flutes down it, so the light breaks into many planes.
  const cos = Math.cos(turn), sin = Math.sin(turn), level = crest >= 1, rough = hewn ? 0.3 : 1, sides = hewn ? given : given * 2;
  const corners = Array.from({ length: sides }, (_, k) => ({
    angle: (k + (random() - 0.5) * 0.7 * rough) * TAU / sides,
    reach: radius * (1 + (random() - 0.5) * 0.6 * rough) * (hewn || k % 2 === 0 ? 1 : 0.8 + random() * 0.1),
  }));
  const levels = (hewn ? [-SUNK / height, 0.28, 0.72, 1] : level ? [-SUNK / height, 0.12, 0.45, 0.8, 1] : [-SUNK / height, 0.06, 0.2, 0.36, 0.52, 0.66, 0.79, 0.9, 1])
    .map((t, i, all) => i === 0 || i === all.length - 1 ? t : t + (random() - 0.5) * 0.07);
  // Each shoulder: from its level up the shard is a step narrower.
  const steps = levels.map(() => 1);
  for (let s = 0; s < shoulders; s++) {
    const from = 2 + Math.floor(random() * (levels.length - 3)), step = level ? 0.86 + random() * 0.08 : 0.64 + random() * 0.2;
    for (let i = from; i < levels.length; i++) steps[i] = steps[i]! * step;
  }
  const middle = (t: number): V3 => { const s = Math.max(t, 0) ** (hewn ? 1 : 1.35); return [at[0] + lean[0] * s, t * height, at[1] + lean[1] * s]; };
  // The crest's line, and which end of it stands higher.
  const ridge = random() * Math.PI, rc = Math.cos(ridge), rs = Math.sin(ridge), tipped = level ? 0 : 0.5 + random() * 0.7;
  let twist = 0;
  const rings = levels.map((t, i) => {
    const last = i === levels.length - 1, narrow = Math.max(tip, (tip + (1 - tip) * (1 - Math.max(t, 0)) ** power) * steps[i]!) * (t < 0 ? 1.2 : 1), [mx, my, mz] = middle(t);
    twist += (random() - 0.5) * 0.22 * rough;
    return corners.map(({ angle, reach }): V3 => {
      const r = reach * narrow * (1 + (random() - 0.5) * 0.26 * rough);
      let u = Math.cos(angle + twist) * r, w = Math.sin(angle + twist) * r * flat, y = my + (i > 0 && !last ? (random() - 0.5) * 0.045 * height * rough : 0);
      if (last && !level) {
        // Pinched across the crest's line, and tipped along it.
        const along = u * rc + w * rs, across = (w * rc - u * rs) * crest;
        u = along * rc - across * rs; w = along * rs + across * rc;
        y += along * tipped;
      }
      return [mx + u * cos - w * sin, y, mz + u * sin + w * cos];
    });
  });
  // Each shoulder is a ledge: just under the ring where the shard steps narrower stands that ring again at the width
  // below it, so the step is a shelf facing up, where the floor's dust lies pale, and the column under it keeps its
  // width to the shelf. Without the shelf a shoulder was a long slope, and a needle one dark tone from foot to tip.
  const LEDGE = 0.3;
  const stack: { ring: V3[]; t: number; shelf: boolean }[] = [];
  rings.forEach((ring, i) => {
    const wider = i > 0 && i < rings.length - 1 ? steps[i - 1]! / steps[i]! : 1;
    if (wider > 1.001) {
      const [mx, , mz] = middle(levels[i]!);
      stack.push({ ring: ring.map(([x, y, z]): V3 => [mx + (x - mx) * wider, y - LEDGE, mz + (z - mz) * wider]), t: levels[i]!, shelf: false });
    }
    stack.push({ ring, t: levels[i]!, shelf: wider > 1.001 });
  });
  for (let i = 0; i + 1 < stack.length; i++) {
    const low = stack[i]!.ring, high = stack[i + 1]!.ring, axis = middle((stack[i]!.t + stack[i + 1]!.t) / 2);
    // A shelf lies level with the shard's middle there: what is inside it is the rock under it.
    const inside: V3 = stack[i + 1]!.shelf ? [axis[0], axis[1] - 2, axis[2]] : axis;
    for (let k = 0; k < sides; k++) {
      const a = low[k]!, b = low[(k + 1) % sides]!, c = high[(k + 1) % sides]!, d = high[k]!;
      if ((i + k) % 2) { faces.add(a, b, c, inside); faces.add(a, c, d, inside); }
      else { faces.add(a, b, d, inside); faces.add(b, c, d, inside); }
    }
  }
  // Its foot is closed under the ground, so the rock is a whole solid to measure. A level top is one plane.
  const foot = rings[0]!, under = middle(levels[0]!);
  for (let k = 0; k < sides; k++) faces.add(foot[k]!, foot[(k + 1) % sides]!, under, middle(0));
  const top = rings.at(-1)!, inside = middle(0.8);
  const crown: V3 = [top.reduce((sum, p) => sum + p[0], 0) / sides, top.reduce((sum, p) => sum + p[1], 0) / sides, top.reduce((sum, p) => sum + p[2], 0) / sides];
  for (let k = 0; k < sides; k++) faces.add(top[k]!, top[(k + 1) % sides]!, crown, inside);
}

/** A boulder at a stone's foot: a twenty-faced lump `radius` across, squat, half in the ground. */
const ICOSAHEDRON: readonly V3[] = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  return ([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]] as V3[])
    .map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] as V3; });
})();
const ICOSAHEDRON_FACES: readonly V3[] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];
function boulder(faces: Faces, random: () => number, at: readonly [number, number], radius: number): void {
  const squat = 0.55 + random() * 0.3, wide = 0.8 + random() * 0.5, centre: V3 = [at[0], radius * squat * 0.25, at[1]];
  const points = ICOSAHEDRON.map(([x, y, z]): V3 => {
    const r = radius * (0.75 + random() * 0.5);
    return [centre[0] + x * r * wide, centre[1] + y * r * squat, centre[2] + z * r];
  });
  for (const [a, b, c] of ICOSAHEDRON_FACES) faces.add(points[a]!, points[b]!, points[c]!, centre);
}

/** Boulders scattered round a foot `radius` across. */
function rubble(faces: Faces, random: () => number, radius: number, count: number, size: readonly [number, number]): void {
  for (let i = 0; i < count; i++) {
    const a = random() * TAU, d = radius * (0.85 + random() * 0.55);
    boulder(faces, random, [Math.cos(a) * d, Math.sin(a) * d], size[0] + random() ** 2 * (size[1] - size[0]));
  }
}

/** One shape of the kit: what is drawn, and the two rocks it is for a body, each a mesh of its own. */
interface Shape { drawn: MeshData; pointed: MeshData; level: MeshData; reach: number }

/** Shape `shape` of `kind`, in metres about its foot. */
function stoneShape(kind: StoneKind, shape: number): Shape {
  const random = rng(`stone:${kind}:${shape}`), sharp = new Faces(), flat = new Faces();
  const between = (low: number, high: number) => low + random() * (high - low);
  const out = (distance: number, angle: number): [number, number] => [Math.cos(angle) * distance, Math.sin(angle) * distance];
  if (kind === "needle") {
    // A spire with broken shoulders and a chisel's top, and one to three lesser ones crowding its foot, leaning out.
    const height = between(26, 46), radius = height / between(4.2, 5.4), bearing = random() * TAU;
    shard(sharp, random, { at: [0, 0], height, radius, sides: 6, flat: between(0.62, 0.9), turn: random() * TAU, lean: out(height * between(0.04, 0.16), bearing), tip: 0.16, power: between(0.55, 0.8), shoulders: 2, crest: between(0.15, 0.4) });
    const lesser = 1 + Math.floor(random() * 3);
    for (let i = 0; i < lesser; i++) {
      const a = bearing + Math.PI * between(0.45, 1.55), tall = height * between(0.3, 0.66);
      shard(sharp, random, { at: out(radius * between(0.8, 1.15), a), height: tall, radius: radius * between(0.55, 0.8), sides: 5, flat: between(0.55, 0.9), turn: random() * TAU, lean: out(tall * between(0.12, 0.28), a), tip: 0.2, power: between(0.6, 0.9), shoulders: 1, crest: between(0.15, 0.5) });
    }
    rubble(flat, random, radius * 1.3, 5 + Math.floor(random() * 4), [0.5, 2.4]);
  } else if (kind === "fin") {
    // A blade: thin shards overlapping in a row, tall and less tall, their tops a broken saw's edge.
    const height = between(17, 30), thick = height * between(0.11, 0.15), row = 3 + Math.floor(random() * 2), spacing = thick * 1.7, tilt = between(-0.1, 0.1), tallest = Math.floor(random() * row);
    for (let i = 0; i < row; i++) {
      const x = (i - (row - 1) / 2) * spacing, tall = height * (i === tallest ? 1 : between(0.4, 0.82));
      shard(sharp, random, { at: [x + between(-0.5, 0.5), between(-0.7, 0.7)], height: tall, radius: thick * between(1.6, 2.1), sides: 5, flat: between(0.36, 0.5), turn: between(-0.3, 0.3), lean: [tall * tilt + between(-1.2, 1.2), between(-1.2, 1.2)], tip: 0.3, power: between(0.5, 0.8), shoulders: 1, crest: between(0.2, 0.5) });
    }
    rubble(flat, random, spacing * row * 0.5, 4 + Math.floor(random() * 3), [0.5, 2]);
  } else if (kind === "slab") {
    // A monolith fallen half over, with room to walk in under it, and a piece of it lying at its foot.
    const height = between(15, 26), radius = height * between(0.26, 0.33), bearing = random() * TAU;
    shard(sharp, random, { at: [0, 0], height, radius, sides: 4, flat: between(0.34, 0.44), turn: bearing + Math.PI / 2, lean: out(height * between(0.34, 0.48), bearing), tip: 0.7, power: 1, shoulders: 0, crest: 0.7, hewn: true });
    const a = bearing + Math.PI * between(0.7, 1.3);
    shard(flat, random, { at: out(radius * 1.8, a), height: between(2.2, 3.6), radius: radius * between(0.9, 1.2), sides: 5, flat: 0.6, turn: random() * TAU, lean: [0, 0], tip: 0.8, power: 1, shoulders: 0, crest: 1 });
    rubble(flat, random, radius * 1.4, 4 + Math.floor(random() * 3), [0.6, 2.2]);
  } else if (kind === "cobble") {
    // A few lumps lying together, knee-high at most: what a pond's shore or a stone's foot strews about.
    const lumps = 2 + Math.floor(random() * 4);
    for (let i = 0; i < lumps; i++) boulder(flat, random, i === 0 ? [0, 0] : out(between(0.6, 1.8), random() * TAU), i === 0 ? between(0.5, 0.8) : between(0.18, 0.5));
  } else {
    // A block with a level top to stand on, and a lower one against it as a step up.
    const height = between(3.4, 6.5), radius = between(3.8, 6.2), bearing = random() * TAU;
    shard(flat, random, { at: [0, 0], height, radius, sides: 6, flat: between(0.7, 1), turn: random() * TAU, lean: [0, 0], tip: 0.8, power: 1, shoulders: 1, crest: 1 });
    shard(flat, random, { at: out(radius * 1.2, bearing), height: height * between(0.42, 0.58), radius: radius * between(0.55, 0.7), sides: 5, flat: between(0.7, 1), turn: random() * TAU, lean: [0, 0], tip: 0.82, power: 1, shoulders: 0, crest: 1 });
    rubble(flat, random, radius * 1.2, 3 + Math.floor(random() * 3), [0.5, 1.8]);
  }
  const pointed = sharp.mesh(), level = flat.mesh(), drawn = pointed.indices.length ? concat([pointed, level], `stone ${kind} ${shape}`) : level;
  let reach = 0;
  for (let i = 0; i < drawn.positions.length; i += 3) reach = Math.max(reach, Math.hypot(drawn.positions[i]!, drawn.positions[i + 2]!));
  return { drawn, pointed, level, reach };
}

const shapes = new Map<string, Shape>();
const kit = (kind: StoneKind, shape: number): Shape => {
  const key = `${kind}-${shape}`;
  let made = shapes.get(key);
  if (!made) shapes.set(key, made = stoneShape(kind, shape));
  return made;
};

/** Where stone `stone` stands on `terrain`: its foot on the ground at its middle. */
const placed = (terrain: Terrain, { at: [x, z], yaw, scale }: Stone): Mat4 => compose([x, terrainHeight(terrain, x, z), z], yawQuat(yaw), [scale, scale, scale]);

/** How far from its middle a stone reaches over the ground (m), its rubble included. */
export const stoneReach = (stone: Pick<Stone, "kind" | "shape" | "scale">): number => kit(stone.kind, stone.shape).reach * stone.scale;

/** The side of the squares of ground whose stones are drawn as one mesh (m): what is far off or behind is culled whole. */
const DRAWN = 160;

/**
 * The stones as one root, `standing`: each drawn where it stands and painted there (dust banked about its foot on the
 * ground it stands in, a tone of its own, lighter toward its tips), the stones of each square of ground one mesh.
 */
export function stoneDocument(id: AssetId, terrain: Terrain, stones: readonly Stone[]): AssetDocument {
  const squares = new Map<string, MeshData[]>();
  stones.forEach((stone, n) => {
    const random = rng(`stone:${n}`), tone = 0.94 + random() * 0.12;
    const mesh = transform(kit(stone.kind, stone.shape).drawn, placed(terrain, stone)), p = mesh.positions, count = p.length / 3;
    const paints = new Uint32Array(count), foot = terrainHeight(terrain, stone.at[0], stone.at[1]);
    let top = foot;
    for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]!);
    for (let v = 0; v < count; v += 3) {
      // A face's own value is the whole face's; the dust banked at a stone's foot fades up each face. The stone
      // lightens from its shadowed foot to its sunlit tips, as a painter models a spire.
      const own = (random() - 0.5) * 1.8, up = mesh.normals[v * 3 + 1]!;
      for (let k = 0; k < 3; k++) {
        const at = (v + k) * 3, rise = Math.max(0, Math.min(1, (p[at + 1]! - foot) / Math.max(4, top - foot)));
        paints[v + k] = rockPaint(up, own, p[at + 1]! - terrainHeight(terrain, p[at]!, p[at + 2]!), tone * (MODEL[0] + (MODEL[1] - MODEL[0]) * Math.sqrt(rise)));
      }
    }
    const key = `${Math.floor(stone.at[0] / DRAWN)}:${Math.floor(stone.at[1] / DRAWN)}`;
    let square = squares.get(key);
    if (!square) squares.set(key, square = []);
    square.push({ ...mesh, paints });
  });
  const parts: Part[] = [...squares].map(([key, meshes], n) => ({ name: `stones-${n}`, mesh: concat(meshes, `stones ${key}`), paint: ROCK, occludes: true, smooth: true }));
  return { id, root: "standing", anchors: [], rays: false, parts };
}

/** The side of a solid's column (m). */
const COLUMN = 0.5;
/** Pointed rock lower than this over the ground is no solid: the ground's own roughness. */
const LEAST = 0.1;
/** Level rock no higher than a stride takes is no solid either: a body walks over a boulder's edge as over the ground. */
const STEP_OVER = 0.3;
/** Under an overhang lower than this over the ground nobody fits: the rock there is solid from the ground up. */
const HEADROOM = 2;
/** An underside's height is kept down to this (m), and level tops within a band of this are one solid at the lowest of them: rock alike is one solid. */
const UNDER_STEP = 1, TOP_STEP = 0.2;

/** Where `mesh`'s surface stands over the middle of each column of the grid from (c0, r0): its highest and lowest there. */
function columns(mesh: MeshData, c0: number, r0: number, across: number, down: number): { tops: Float32Array; bottoms: Float32Array } {
  const p = mesh.positions, tops = new Float32Array(across * down).fill(-Infinity), bottoms = new Float32Array(across * down).fill(Infinity);
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i]!, ay = p[i + 1]!, az = p[i + 2]!, bx = p[i + 3]!, by = p[i + 4]!, bz = p[i + 5]!, cx = p[i + 6]!, cy = p[i + 7]!, cz = p[i + 8]!;
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    const cFrom = Math.max(0, Math.floor(Math.min(ax, bx, cx) / COLUMN) - c0), cTo = Math.min(across - 1, Math.floor(Math.max(ax, bx, cx) / COLUMN) - c0);
    const rFrom = Math.max(0, Math.floor(Math.min(az, bz, cz) / COLUMN) - r0), rTo = Math.min(down - 1, Math.floor(Math.max(az, bz, cz) / COLUMN) - r0);
    for (let r = rFrom; r <= rTo; r++) for (let c = cFrom; c <= cTo; c++) {
      const x = (c0 + c + 0.5) * COLUMN, z = (r0 + r + 0.5) * COLUMN;
      const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const y = ay + (by - ay) * u + (cy - ay) * v, at = r * across + c;
      if (y > tops[at]!) tops[at] = y;
      if (y < bottoms[at]!) bottoms[at] = y;
    }
  }
  return { tops, bottoms };
}

/**
 * The stones' solids, SOLID_NUMBERS a solid (src/shared/terrain.ts): measured from the drawn rock over half-metre
 * columns of ground, and columns alike joined into one. Pointed rock (a spire, a fin, a leaning slab) is a wall from
 * its underside up: nobody stands on a point or jumps over one, and a body walks in under a slab where there is
 * headroom. Level rock (a block, a boulder) is solid to its top, which a body stands on.
 */
export function stoneSolids(terrain: Terrain, stones: readonly Stone[]): Float32Array {
  const out: number[] = [];
  for (const stone of stones) {
    const shape = kit(stone.kind, stone.shape), at = placed(terrain, stone), reach = shape.reach * stone.scale;
    const c0 = Math.floor((stone.at[0] - reach) / COLUMN), r0 = Math.floor((stone.at[1] - reach) / COLUMN);
    const across = Math.floor((stone.at[0] + reach) / COLUMN) - c0 + 1, down = Math.floor((stone.at[1] + reach) / COLUMN) - r0 + 1;
    const pointed = columns(transform(shape.pointed, at), c0, r0, across, down), level = columns(transform(shape.level, at), c0, r0, across, down);
    // Each column: nothing, a wall from the ground or from an underside, or a top to stand on. Alike columns share a key.
    const keys = new Int32Array(across * down), grounds = new Float32Array(across * down), heights = new Float32Array(across * down);
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) {
      const i = r * across + c, ground = terrainHeight(terrain, (c0 + c + 0.5) * COLUMN, (r0 + r + 0.5) * COLUMN);
      grounds[i] = ground;
      if (pointed.tops[i]! > ground + LEAST) {
        const under = Math.floor(pointed.bottoms[i]! / UNDER_STEP);
        heights[i] = pointed.tops[i]!;
        // 1: a wall from the ground, as it is too where rubble lies under the overhang. Even keys from 2: a wall from
        // an underside, a step of height a key.
        keys[i] = under * UNDER_STEP < ground + HEADROOM || level.tops[i]! > ground + STEP_OVER ? 1 : 2 * (under + 100_000);
      } else if (level.tops[i]! > ground + STEP_OVER) {
        heights[i] = level.tops[i]!;
        // Odd keys from 3: a top, a band of height a key.
        keys[i] = 2 * (Math.floor(level.tops[i]! / TOP_STEP + 1e-4) + 100_000) + 1;
      }
    }
    // Runs of one key along each row, each carried down through the rows that have it whole: rectangles.
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) {
      const key = keys[r * across + c]!;
      if (!key) continue;
      let c1 = c;
      while (c1 + 1 < across && keys[r * across + c1 + 1] === key) c1++;
      let r1 = r;
      rows: while (r1 + 1 < down) {
        for (let k = c; k <= c1; k++) if (keys[(r1 + 1) * across + k] !== key) break rows;
        r1++;
      }
      // A wall is as tall as its tallest rock (it hides what is behind it); a top is its lowest, so feet never float.
      const wall = key === 1 || key % 2 === 0;
      let low = Infinity, high = wall ? -Infinity : Infinity;
      for (let j = r; j <= r1; j++) for (let k = c; k <= c1; k++) {
        const i = j * across + k;
        low = Math.min(low, grounds[i]!); high = wall ? Math.max(high, heights[i]!) : Math.min(high, heights[i]!);
        keys[i] = 0;
      }
      // Rock that stands on the ground goes a metre into it: nothing slips in under its foot on a slope.
      const bottom = key > 1 && wall ? (key / 2 - 100_000) * UNDER_STEP : low - 1;
      out.push((c0 + c) * COLUMN, (r0 + r) * COLUMN, (c0 + c1 + 1) * COLUMN, (r0 + r1 + 1) * COLUMN, Math.round(bottom * 100) / 100, Math.round(high * 100) / 100, wall ? SOLID.wall : SOLID.top);
      c = c1;
    }
  }
  return new Float32Array(out);
}
