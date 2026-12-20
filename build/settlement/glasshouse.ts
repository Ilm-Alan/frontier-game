import type { Manifold } from "manifold-3d";
import { drawingLodDocuments } from "../core/drawing-lod";
import { concat, type AssetDocument, type MeshData, type Paint } from "../core/mesh";
import { made } from "../core/paint";
import { facetedBlob } from "../core/shapes";
import { rng } from "../core/random";
import type { AssetId, Vec3 } from "../core/types";
import { valueUvs } from "../core/value";
import { band, box, cylinder, hose, hull, lathe, rod } from "../machines/kit/geometry";
import { boxMap } from "../space/plating";
import { SOLID } from "../../src/shared/terrain";
import { hungLamp, tank } from "./kit";
import type { Finish, Yard } from "./yard";

/** A wall of a glasshouse, by the way it faces: its gables face east and west, its sides north and south. */
export type Side = "north" | "south" | "east" | "west";
/**
 * An opening in a wall: its middle on the wall's line (x, z) and its clear width. A gable's is a sliding door; a
 * side's fills a bay between two columns, so its middle is a bay's.
 */
export interface Opening { side: Side; x: number; z: number; wide: number }
/**
 * A glasshouse over a field: its walls' lines (west and east x, north and south z), its doors, the side bay a
 * harvester broke out through (open to the ground as a door is), the gable and z its plant room stands at, and the
 * name stencilled on its sign (STENCIL's letters).
 */
export interface Glasshouse {
  x0: number; x1: number; z0: number; z1: number; doors: readonly Opening[]; breach: Opening;
  plant: { side: "east" | "west"; z: number }; name: string;
}
/** The beds under a glasshouse: from x0 to x1, each row's z (build/settlement/kit.ts `field`). */
export interface Beds { x0: number; x1: number; rows: readonly number[] }

/**
 * What lies on a pane's outer face. `band`: the sky it reflects along its top, the pale band of a ship's canopy as the
 * game paints it. `dust`: the drift up from its foot, palest where it lies thickest. The glass between
 * stays clear, so what is inside shows through. Neither shades what is under it: the sun comes through.
 */
const PANES = {
  band: { family: "trim", recipe: "canopy" },
  dust: made("matte", "chalk", 0.34),
  /** The roof's dust: a film over the whole pane, palest toward its gutter, dimming where wiped thin near its ridge. */
  film: made("matte", "chalk", 0.4),
  /** That film seen from under the roof, the sun coming through it: a pale glow overhead. */
  frost: made("matte", "chalk", 0.78),
} as const satisfies Readonly<Record<string, Paint>>;
type Face = keyof typeof PANES;
/**
 * How a pane fares: the chance it is out of its frame, and how far up it the dust drifts (a share of its height, lowest
 * to highest). The low row is drifted half way and more, the roof from its gutter; above, dust lies only along the bar.
 */
interface Fate { out: number; dust: readonly [number, number] }
const FATE = {
  low: { out: 0.05, dust: [0.45, 0.72] },
  middle: { out: 0.07, dust: [0.05, 0.12] },
  high: { out: 0.05, dust: [0.04, 0.08] },
  peak: { out: 0.04, dust: [0.03, 0.06] },
  roof: { out: 0.035, dust: [0.3, 0.75] },
  leaf: { out: 0, dust: [0.12, 0.3] },
} as const satisfies Readonly<Record<string, Fate>>;

/** Heights over the house's datum, a plane on the ground at or above it everywhere under the house; a door's head over its ground. */
const UP = { knee: 0.9, low: 2.5, high: 4.4, gutter: 6.2, head: 4.4 } as const;
/** Members' sections (m): columns, gable posts, girder chords and webs, mullions and transoms, glazing bars; the knee wall's half thickness. */
const SECTION = { column: 0.3, post: 0.26, chord: [0.14, 0.18], web: 0.08, mullion: [0.1, 0.14], bar: [0.07, 0.09], knee: 0.16 } as const;
/** A bay between columns, a pane's width, a Venlo roof's span about this wide, its pitch, and its girders' depth. */
const BAY = 6, PANE = 2, SPAN = 5.5, PITCH = 36 * Math.PI / 180, GIRDER = 1.05;

type V = Vec3;
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a: V, b: V, t: number): V => add(a, sub(b, a), t);
/** `v` turned `angle` about the unit `axis` (Rodrigues). */
function turn(v: V, axis: V, angle: number): V {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add([v[0] * c, v[1] * c, v[2] * c], cross(axis, v), s), axis, dot(axis, v) * (1 - c));
}

/** A straight member from `a` to `b`, `wide` across and `deep` toward `up` (squared to the member): the hull of its eight corners. */
function beam(a: V, b: V, wide: number, deep: number, up: V = [0, 1, 0]): Manifold {
  const n = unit(sub(b, a));
  let side = cross(n, up);
  if (Math.hypot(...side) < 1e-3) side = cross(n, [1, 0, 0]);
  side = unit(side);
  const depth = cross(side, n);
  return hull([a, b].flatMap(end => [-1, 1].flatMap(sw => [-1, 1].map(sd => add(add(end, side, sw * wide / 2), depth, sd * deep / 2)))));
}
/** A flat sheet through `corners` (three or four, in order), `thick` through along `normal`: a pane's glass, a plate. */
function sheet(corners: readonly V[], normal: V, thick = 0.02): Manifold {
  return hull(corners.flatMap(c => [add(c, normal, -thick / 2), add(c, normal, thick / 2)]));
}
/** One face through `corners` (three or four, in order), seen only from the side `normal` points to. */
function face(corners: readonly V[], normal: V): MeshData {
  const ordered = dot(cross(sub(corners[1]!, corners[0]!), sub(corners[2]!, corners[0]!)), normal) < 0 ? [...corners].reverse() : corners;
  return {
    positions: Float32Array.from(ordered.flat()), normals: Float32Array.from(ordered.flatMap(() => normal)),
    indices: Uint32Array.from(ordered.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]),
  };
}
/**
 * A band seen only from the side `normal` points to, between a foot from `a` to `b` and a top `rise` (one height share
 * per point along it, evenly spaced) of the way to `c` over `a` and `d` over `b`: a drift's ragged edge.
 */
function strip(a: V, b: V, c: V, d: V, rise: readonly number[], normal: V): MeshData {
  const n = rise.length - 1, feet = rise.map((_, i) => mix(a, b, i / n)), tops = rise.map((r, i) => mix(feet[i]!, mix(c, d, i / n), r));
  const flip = dot(cross(sub(b, a), sub(tops[0]!, a)), normal) < 0, indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const [f0, f1, t0, t1] = [i, i + 1, n + 1 + i, n + 2 + i];
    indices.push(...(flip ? [f0, t1, f1, f0, t0, t1] : [f0, f1, t1, f0, t1, t0]));
  }
  const points = [...feet, ...tops];
  return { positions: Float32Array.from(points.flat()), normals: Float32Array.from(points.flatMap(() => normal)), indices: Uint32Array.from(indices) };
}

/**
 * The stencil letters a sign is painted in, each on a grid 3 wide and 5 high: its strokes, each broken short of its
 * ends where a stencil's bridges hold the card together.
 */
const STENCIL: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>> = {
  H: [[0, 0, 0, 5], [3, 0, 3, 5], [0, 2.5, 3, 2.5]],
  O: [[0, 0, 3, 0], [3, 0, 3, 5], [3, 5, 0, 5], [0, 5, 0, 0]],
  U: [[0, 5, 0, 0], [0, 0, 3, 0], [3, 0, 3, 5]],
  S: [[3, 5, 0, 5], [0, 5, 0, 2.5], [0, 2.5, 3, 2.5], [3, 2.5, 3, 0], [3, 0, 0, 0]],
  E: [[3, 5, 0, 5], [0, 5, 0, 0], [0, 0, 3, 0], [0, 2.5, 2.2, 2.5]],
  "1": [[1.5, 0, 1.5, 5], [0.5, 4, 1.5, 5], [0.5, 0, 2.5, 0]],
  "2": [[0, 5, 3, 5], [3, 5, 3, 2.5], [3, 2.5, 0, 2.5], [0, 2.5, 0, 0], [0, 0, 3, 0]],
  " ": [],
};

function wheel(at: V, radius: number, axis: "x" | "z"): Manifold[] {
  const across: V = axis === "x" ? [0, 0, radius] : [radius, 0, 0], along: V = axis === "x" ? [0.08, 0, 0] : [0, 0, 0.08];
  return [band(radius, radius * 0.12, at, axis, 12), rod(sub(at, across), add(at, across), radius * 0.09, 4),
    rod(add(at, [0, -radius, 0]), add(at, [0, radius, 0]), radius * 0.09, 4), rod(sub(at, along), at, radius * 0.14, 6)];
}

/** The panes' faces of a farm's glasshouses, kept apart from the yard's finishes: each house's are a root of their own. */
export class Panes {
  private readonly roots = new Map<string, Map<Face, MeshData[]>>();
  /** Keeps `mesh` in `finish`, its paint's value running `value[0]` at its foot to `value[1]` at its top. */
  keep(root: string, finish: Face, mesh: MeshData, value: readonly [number, number]): void {
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) { lo = Math.min(lo, mesh.positions[i]!); hi = Math.max(hi, mesh.positions[i]!); }
    let faces = this.roots.get(root);
    if (!faces) this.roots.set(root, faces = new Map());
    const meshes = faces.get(finish), valued = { ...mesh, uvs: valueUvs(mesh, [lo, hi], 1, value) };
    if (meshes) meshes.push(valued); else faces.set(finish, [valued]);
  }
  /** Each root's document and its coarse far one. */
  documents(id: AssetId): AssetDocument[] {
    return [...this.roots].flatMap(([root, faces]) => drawingLodDocuments({
      id, root, anchors: [], rays: false,
      parts: [...faces].map(([finish, meshes]) => ({ name: `${root}-${finish}`, mesh: concat(meshes, `${root} ${finish}`), paint: PANES[finish], occludes: false, uvs: "value" as const })),
    }));
  }
}

/**
 * A plane y = a + b·x + c·z fitted to the ground under the footprint by least squares, raised until no sample of the
 * ground stands above it: the house's datum. Its lines stay straight, so a gutter or a chord is one member.
 */
function datumOf(yard: Yard, { x0, x1, z0, z1 }: Glasshouse): (x: number, z: number) => number {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, samples: V[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += 1) for (let z = z0; z <= z1 + 1e-6; z += 1) samples.push([x - cx, yard.ground(x, z), z - cz]);
  let sy = 0, sxx = 0, szz = 0, sxy = 0, szy = 0;
  for (const [x, y, z] of samples) { sy += y; sxx += x * x; szz += z * z; sxy += x * y; szy += z * y; }
  // The samples lie on a grid centred on (cx, cz), so x and z are uncorrelated and each slope is its own ratio.
  const a = sy / samples.length, b = sxy / sxx, c = szy / szz;
  const lift = Math.max(...samples.map(([x, y, z]) => y - (a + b * x + c * z)));
  return (x, z) => a + lift + b * (x - cx) + c * (z - cz);
}

/** A wall: its side, the axis it runs along from `from` to `to`, its line on the other axis and which way is out. */
interface Wall { side: Side; along: "x" | "z"; line: number; out: 1 | -1; from: number; to: number }

/** Builds glasshouse `house` over `beds` in `root` of `yard` with its solids, its panes' faces into `panes`. */
export function glasshouse(yard: Yard, panes: Panes, root: string, house: Glasshouse, beds: Beds, key: string): void {
  const p = yard.across(root), random = rng(`settlement:glasshouse:${key}`), datum = datumOf(yard, house);
  const { x0, x1, z0, z1 } = house, bays = Math.round((x1 - x0) / BAY), spans = Math.round((z1 - z0) / SPAN), span = (z1 - z0) / spans;
  if (Math.abs(bays * BAY - (x1 - x0)) > 1e-6) throw new Error(`glasshouse ${key}: ${x1 - x0} m long is not whole bays of ${BAY} m`);
  const rise = span / 2 * Math.tan(PITCH), gutters = Array.from({ length: spans + 1 }, (_, k) => z0 + k * span), ridges = gutters.slice(1).map(z => z - span / 2);
  /** Height over the datum of the roof's glass over z: up from each gutter to its span's ridge. */
  const roof = (z: number) => UP.gutter + rise * (1 - Math.abs(((z - z0) % span + span) % span - span / 2) / (span / 2));
  const at = (x: number, z: number, up: number): V => [x, datum(x, z) + up, z];
  const ground = (x: number, z: number) => yard.ground(x, z);
  /**
   * A pane of glass by `fate`, out of its frame (`fell` scatters it) or in it: dust drifted up from its foot to a
   * ragged edge, and the sky along its top.
   */
  const glaze = (corners: readonly V[], normal: V, fate: Fate, fell: () => void) => {
    const lift = (points: readonly V[], by = 0.016) => points.map(c => add(c, normal, by));
    const keep = (finish: Face, mesh: MeshData, value: readonly [number, number]) => panes.keep(`${root}-panes`, finish, mesh, value);
    if (random() < fate.out) {
      fell();
      // Some leave a shard standing in the top of the frame.
      if (corners.length === 4 && random() < 0.4) keep("band", face(lift([corners[3]!, corners[2]!, mix(corners[3]!, corners[0]!, 0.3 + random() * 0.4)]), normal), [0.74, 0.95]);
      return;
    }
    p.add("glass", () => sheet(corners, normal));
    const [a, b] = [corners[0]!, corners[1]!], [c, d] = corners.length === 4 ? [corners[3]!, corners[2]!] : [corners[2]!, corners[2]!];
    if (fate === FATE.roof) {
      // A roof pane is one film of dust over the whole of it, and the same film's glow under it. Drifted from its
      // gutter like a wall pane's, it read from the road as pale stripes, and from inside the roof was clear.
      keep("film", face(lift(corners, 0.02), normal), [0.92 - random() * 0.1, 0.55 + random() * 0.15]);
      keep("frost", face(lift(corners, -0.02), [-normal[0], -normal[1], -normal[2]]), [0.85, 0.7]);
      return;
    }
    const deep = fate.dust[0] + random() * (fate.dust[1] - fate.dust[0]), rise = Array.from({ length: 7 }, () => Math.min(0.95, deep * (0.75 + random() * 0.5)));
    const [la, lb, lc, ld] = lift([a, b, c, d], 0.02);
    keep("dust", strip(la!, lb!, lc!, ld!, rise, normal), [0.95, 0.35]);
    // A gable's triangles end in the roof's line; every other pane shows the sky along its top.
    if (corners.length === 4) {
      const band = 0.14 + random() * 0.07;
      keep("band", face(lift([mix(a, c, 1 - band), mix(b, d, 1 - band), d, c]), normal), [0.79 - random() * 0.02, 0.9]);
    }
  };

  const walls: Wall[] = [
    { side: "north", along: "x", line: z0, out: -1, from: x0, to: x1 }, { side: "south", along: "x", line: z1, out: 1, from: x0, to: x1 },
    { side: "west", along: "z", line: x0, out: -1, from: z0, to: z1 }, { side: "east", along: "z", line: x1, out: 1, from: z0, to: z1 },
  ];
  /** A point of wall `w` at `s` along it, `up` over the datum and `off` out from its line. */
  const on = (w: Wall, s: number, up: number, off = 0): V => w.along === "x" ? at(s, w.line + off * w.out, up) : at(w.line + off * w.out, s, up);
  /** The same at height `y`. */
  const onY = (w: Wall, s: number, y: number, off = 0): V => { const q = on(w, s, 0, off); return [q[0], y, q[2]]; };
  const groundOn = (w: Wall, s: number, off = 0) => { const q = on(w, s, 0, off); return ground(q[0], q[2]); };
  const gable = (w: Wall) => w.along === "z";
  /** Height of a wall's top at `s`: the gutter on a side, the roof's line on a gable. */
  const ceiling = (w: Wall, s: number) => on(w, s, gable(w) ? roof(s) : UP.gutter)[1];
  /** A wall solid over `a` to `b` along `w`, from `y0` up to `y1`, `out` either side of its line: its top stood on. */
  const solid = (w: Wall, a: number, b: number, y0: number, y1: number, out: readonly [number, number] = [-0.2, 0.2]) => {
    const q = on(w, a, 0, out[0]), r = on(w, b, 0, out[1]);
    p.solid([Math.min(q[0], r[0]), y0, Math.min(q[2], r[2])], [Math.max(q[0], r[0]), y1, Math.max(q[2], r[2])], SOLID.top);
  };
  /** A streak of `finish` run down the face of wall `w` from `y` at `s`, `long` and `wide` at its head, `off` out from its line. */
  const streak = (w: Wall, s: number, y: number, long: number, wide: number, off: number, finish: Finish) =>
    p.add(finish, () => hull([[s - wide, y], [s + wide, y], [s - 0.012, y - long], [s + 0.012, y - long]].flatMap(([q, h]) => [onY(w, q!, h!, off), onY(w, q!, h!, off + 0.006)])));
  /** Plates two metres square along a wall, their courses level with the datum. */
  const plates = (w: Wall) => (q: Readonly<V>): readonly [number, number] => [w.along === "x" ? q[0] : q[2], q[1] - datum(q[0], q[2]) + 1.1];
  /** An opening's span along its wall, from jamb to jamb (station to station). */
  const opening = (w: Wall, o: Opening): readonly [number, number] | undefined => {
    if (o.side !== w.side) return undefined;
    const s = w.along === "x" ? o.x : o.z, line = w.along === "x" ? o.z : o.x;
    if (Math.abs(line - w.line) > 1e-6) throw new Error(`glasshouse ${key}: the ${o.side} opening at (${o.x}, ${o.z}) is off its wall`);
    if (!gable(w) && (Math.abs(((s - x0) / BAY) % 1 - 0.5) > 1e-6 || Math.abs(o.wide - (BAY - SECTION.column)) > 1e-6))
      throw new Error(`glasshouse ${key}: a side's opening fills a bay, ${BAY - SECTION.column} m clear between its columns`);
    const reach = gable(w) ? o.wide / 2 + SECTION.column / 2 : BAY / 2;
    return [s - reach, s + reach];
  };
  const shards: { x: number; z: number; size: number }[] = [];
  /** Shards of a pane fallen out over `[a, b]` along `w`, lying either side of it out to `reach`. */
  const fallen = (w: Wall, a: number, b: number, count: number, reach: number) => {
    for (let k = 0; k < count; k++) {
      const q = on(w, a + random() * (b - a), 0, (random() - 0.35) * reach);
      shards.push({ x: q[0], z: q[2], size: 0.08 + random() * 0.22 });
    }
  };

  /**
   * A sliding door's two leaves, its opening `a` to `b` clear along `w` under `head`: run back on their track outside
   * past `a`, one behind the other, under a cream hood. Each leaf an ochre frame, its stiles and rails standing proud
   * of a sunk panel with a moulding round it and an iron brace across, a steel kick plate on its foot, a pull and its
   * lock at its leading edge, and four panes above. `jumped`: the outer one is off the track at its far end, leaning
   * out on the dust.
   */
  const sliding = (w: Wall, a: number, b: number, head: number, jumped: boolean) => {
    const long = (b - a) / 2 + 0.1, top = head + 0.1, normal: V = w.along === "x" ? [0, 0, w.out] : [w.out, 0, 0];
    // The hood over the track, from past the parked leaves to past the far jamb, on brackets; dust along its top.
    p.plated(() => hull([a - long - 0.5, b + 0.3].flatMap(s => [onY(w, s, head + 0.12, 0.12), onY(w, s, head + 0.12, 0.72), onY(w, s, head + 0.62, 0.12), onY(w, s, head + 0.5, 0.72)])), plates(w));
    p.add("dust", () => hull([a - long - 0.45, b + 0.25].flatMap(s => [onY(w, s, head + 0.61, 0.16), onY(w, s, head + 0.52, 0.66), onY(w, s, head + 0.66, 0.2)])));
    p.add("frame", () => [beam(onY(w, a - long - 0.45, head + 0.2, 0.4), onY(w, b + 0.25, head + 0.2, 0.4), 0.08, 0.1),
      ...[a - long - 0.3, a, b].map(s => beam(onY(w, s, head + 0.2, 0.12), onY(w, s, head + 0.2, 0.5), 0.08, 0.12))]);
    for (const [k, off] of [[0, 0.3], [1, 0.52]] as const) {
      const s0 = a - long - k * 0.14, s1 = a + 0.05 - k * 0.14, fell = jumped && k === 1;
      // Its corners: bottom near, bottom far, top far, top near; a jumped leaf's near end dropped and kicked out.
      const corners: V[] = [onY(w, s0, groundOn(w, s0, off) + 0.04, off + (fell ? 0.55 : 0)), onY(w, s1, groundOn(w, s1, off) + 0.04, off),
        onY(w, s1, top, off), onY(w, s0, top - (fell ? 0.45 : 0), off + (fell ? 0.2 : 0))];
      const leaf = (u: number, v: number, out = 0): V => { const bottom = mix(corners[0]!, corners[1]!, u); return add(mix(bottom, mix(corners[3]!, corners[2]!, u), v), normal, out); };
      const tall = top - corners[0]![1], kick = 1.3 / tall, plate = 0.34 / tall, rail = 0.08 / tall, stile = 0.08 / long, mid = (1 + kick) / 2;
      p.add("trim", () => [beam(leaf(stile, 0), leaf(stile, 1), 0.16, 0.1, normal), beam(leaf(1 - stile, 0), leaf(1 - stile, 1), 0.16, 0.1, normal),
        beam(leaf(0, rail * 1.5), leaf(1, rail * 1.5), 0.24, 0.1, normal), ...[kick, 1 - rail].map(v => beam(leaf(0, v), leaf(1, v), 0.16, 0.1, normal)),
        beam(leaf(0.5, kick), leaf(0.5, 1), 0.07, 0.06, normal), beam(leaf(0, mid), leaf(1, mid), 0.07, 0.06, normal),
        // The sunk panel, and the moulding round it standing off it.
        sheet([leaf(0, 0), leaf(1, 0), leaf(1, kick), leaf(0, kick)].map(q => add(q, normal, -0.025)), normal, 0.03),
        ...[[0.12, 0.12 + rail * 2, 0.88, 0.12 + rail * 2], [0.12, kick - rail, 0.88, kick - rail], [0.12, 0.12 + rail * 2, 0.12, kick - rail], [0.88, 0.12 + rail * 2, 0.88, kick - rail]]
          .map(([u0, v0, u1, v1]) => beam(leaf(u0!, v0!, -0.005), leaf(u1!, v1!, -0.005), 0.04, 0.03, normal))]);
      p.add("frame", () => beam(leaf(0.16, plate + 0.04, 0.0), leaf(0.84, kick - rail * 1.2, 0.0), 0.07, 0.025, normal));
      p.add("steel", () => [...[0.15, 0.85].map(u => cylinder(0.08, 0.05, 0.01, add(leaf(u, 1), [0, 0.12, 0]), w.along === "x" ? "z" : "x", 10)),
        sheet([leaf(0.03, 0.01, 0.055), leaf(0.97, 0.01, 0.055), leaf(0.97, plate, 0.055), leaf(0.03, plate, 0.055)], normal, 0.012),
        // The pull on two stand-offs at the leading edge, its lock under it.
        beam(leaf(0.9, kick + 0.06, 0.13), leaf(0.9, kick + 0.06 + 0.45 / tall, 0.13), 0.035, 0.035, normal),
        ...[kick + 0.06, kick + 0.06 + 0.45 / tall].map(v => beam(leaf(0.9, v, 0.05), leaf(0.9, v, 0.13), 0.03, 0.03))]);
      p.add("frame", () => box([0.1, 0.16, 0.06], 0.01, leaf(0.9, kick - 0.06, 0.06)));
      for (const [v0, v1] of [[kick, mid], [mid, 1 - rail]] as const) for (const [u0, u1] of [[stile, 0.5], [0.5, 1 - stile]] as const)
        glaze([leaf(u0, v0), leaf(u1, v0), leaf(u1, v1), leaf(u0, v1)], normal, FATE.leaf, () => {});
    }
    solid(w, a - long - 0.4, a + 0.1, Math.min(groundOn(w, a), groundOn(w, a - long)) - 1, head + 0.4, [0.15, jumped ? 1.1 : 0.75]);
  };

  // ---- the walls: knee wall, columns and posts, glazing, doors ----
  for (const w of walls) {
    const normal: V = w.along === "x" ? [0, 0, w.out] : [w.out, 0, 0];
    const doors = house.doors.map(o => opening(w, o)).filter(o => o !== undefined), breach = opening(w, house.breach);
    // Its stations: a side's columns every bay; a gable's corners, door jambs and a post under each gutter clear of a door.
    const stations = gable(w)
      ? [...new Set([w.from, ...doors.flat(), ...gutters.filter(z => doors.every(([a, b]) => z < a - 0.8 || z > b + 0.8)), w.to])].sort((m, n) => m - n)
      : Array.from({ length: bays + 1 }, (_, k) => x0 + k * BAY);
    for (const s of stations) {
      const size = gable(w) && !doors.some(([a, b]) => Math.abs(s - a) < 1e-6 || Math.abs(s - b) < 1e-6) ? SECTION.post : SECTION.column;
      if (gable(w) && (s === w.from || s === w.to)) continue;
      p.add("shell", () => [beam(onY(w, s, groundOn(w, s) - 0.3), on(w, s, (gable(w) ? roof(s) : UP.gutter) - 0.05), size, size), box([size + 0.22, 0.08, size + 0.22], 0.02, on(w, s, UP.knee + 0.04))]);
    }
    for (let i = 0; i + 1 < stations.length; i++) {
      const a = stations[i]!, b = stations[i + 1]!, same = (o: readonly [number, number] | undefined) => !!o && Math.abs(o[0] - a) < 1e-6 && Math.abs(o[1] - b) < 1e-6;
      const door = doors.some(same), broken = same(breach), feet = [a, (a + b) / 2, b].map(s => groundOn(w, s));
      const lowest = Math.min(...feet), head = Math.max(...feet) + UP.head, wall = Math.min(ceiling(w, a), ceiling(w, b));
      /** The heights a pane fills between at `s`, bottom to top: the coping (over a door, its head), the transoms, the top. */
      const bottom = (s: number) => door ? head : on(w, s, UP.knee)[1];
      const lines = (s: number) => [bottom(s), ...[UP.low, UP.high, UP.gutter].map(up => on(w, s, up)[1]), ceiling(w, s)];
      const fates = [FATE.low, FATE.middle, FATE.high, FATE.peak];

      // Columns a pane apart; on a gable one meets each ridge, where the roof's line turns.
      const count = Math.max(1, Math.round((b - a) / PANE));
      let cuts = Array.from({ length: count + 1 }, (_, k) => a + (b - a) * k / count);
      if (gable(w)) for (const zr of ridges.filter(zr => zr > a + 0.3 && zr < b - 0.3)) {
        const near = cuts.reduce((best, s, k) => Math.abs(s - zr) < Math.abs(cuts[best]! - zr) ? k : best, 0);
        if (near > 0 && near < cuts.length - 1 && Math.abs(cuts[near]! - zr) < 0.7) cuts[near] = zr; else cuts = [...cuts, zr].sort((m, n) => m - n);
      }
      for (let c = 0; c + 1 < cuts.length; c++) {
        const sa = cuts[c]!, sb = cuts[c + 1]!, la = lines(sa), lb = lines(sb), ca = ceiling(w, sa), cb = ceiling(w, sb);
        for (let r = 0; r + 1 < la.length; r++) {
          // The pane between line r and line r + 1, clipped to the wall's top and above the door's head.
          const loA = Math.max(la[r]!, bottom(sa)), loB = Math.max(lb[r]!, bottom(sb)), hiA = Math.min(la[r + 1]!, ca), hiB = Math.min(lb[r + 1]!, cb);
          const dA = hiA - loA, dB = hiB - loB;
          if (dA < 0.05 && dB < 0.05) continue;
          if (broken && r < 2) {
            // Smashed out below the high transom: its glass in the dust, a shard left hanging in one column.
            fallen(w, sa, sb, 6, 4.5);
            if (r === 1 && c === 1) panes.keep(`${root}-panes`, "band", face([onY(w, sa, hiA, 0.016), onY(w, sb, hiB, 0.016), onY(w, sa + (sb - sa) * 0.35, hiA - 1.1, 0.016)], normal), [0.74, 0.95]);
            continue;
          }
          // Where the roof's line comes down past the pane's bottom inside the column, the pane is a triangle.
          const t = Math.min(1, Math.max(0, dA / (dA - dB))), sc = sa + (sb - sa) * t, yc = loA + (loB - loA) * t;
          const corners = dA >= 0.05 && dB >= 0.05 ? [onY(w, sa, loA), onY(w, sb, loB), onY(w, sb, hiB), onY(w, sa, hiA)]
            : dA > dB ? [onY(w, sa, loA), onY(w, sc, yc), onY(w, sa, hiA)] : [onY(w, sc, yc), onY(w, sb, loB), onY(w, sb, hiB)];
          glaze(corners, normal, door && r < 3 ? FATE.high : fates[r]!, () => fallen(w, sa, sb, 3, 2.5));
          // The transom over it, as far as it runs under the wall's top.
          const eA = ca - la[r + 1]!, eB = cb - lb[r + 1]!;
          if (eA > 0.05 || eB > 0.05) {
            // Where the line runs into the wall's top inside the column, the transom stops there.
            const meet = sa + (sb - sa) * Math.min(1, Math.max(0, eA / (eA - eB))), from = eA > 0.05 ? sa : meet, to = eB > 0.05 ? sb : meet;
            const y = (s: number) => la[r + 1]! + (lb[r + 1]! - la[r + 1]!) * (s - sa) / (sb - sa);
            if (to - from > 0.05) p.add("shell", () => beam(onY(w, from, y(from)), onY(w, to, y(to)), SECTION.mullion[0], SECTION.mullion[1], normal));
            // Dust along the low transom's top, where it lies on the ledge outside.
            if (r === 0 && to - from > 0.05) p.add("dust", () => hull([from, to].flatMap(s => [onY(w, s, y(s) + 0.068, -0.02), onY(w, s, y(s) + 0.068, 0.07), onY(w, s, y(s) + 0.1, 0.0)])));
          }
        }
        // The mullion at the column's far side (a station has its own post).
        if (c + 2 < cuts.length) {
          if (!broken) p.add("shell", () => beam(onY(w, sb, bottom(sb)), onY(w, sb, ceiling(w, sb)), SECTION.mullion[0], SECTION.mullion[1], normal));
          else {
            // Torn off below and bent out from the high transom where the harvester went through.
            const knee = on(w, sb, UP.high - 0.2), end = on(w, sb + (random() - 0.5) * 0.4, UP.low - 0.4, 0.6 + random() * 0.7);
            p.add("shell", () => [beam(onY(w, sb, ceiling(w, sb)), knee, SECTION.mullion[0], SECTION.mullion[1], normal), beam(knee, end, SECTION.mullion[0], SECTION.mullion[1], normal)]);
          }
        }
      }
      const reach = SECTION.column / 2;
      if (door) {
        // The head over the door, and the door run back on its track; the first door's outer leaf has jumped it.
        p.add("shell", () => beam(onY(w, a, head), onY(w, b, head), 0.3, 0.3, normal));
        p.add("steel", () => sheet([[a + reach, -0.4], [b - reach, -0.4], [b - reach, 0.4], [a + reach, 0.4]].map(([s, off]) => onY(w, s!, groundOn(w, s!, off) + 0.02, off)), [0, 1, 0], 0.03));
        sliding(w, a + reach, b - reach, head, house.doors[0]!.side === w.side);
        solid(w, a, b, head, wall);
        continue;
      }
      if (broken) {
        // The knee wall knocked down to a stub on its footing, its pieces thrown out with the glass; a transom hanging.
        p.add("footing", () => [hull([a + 0.3, b - 0.3].flatMap(s => [-1, 1].flatMap(side => [onY(w, s, lowest + 0.12, side * SECTION.knee), onY(w, s, lowest - 0.3, side * SECTION.knee)]))),
          ...Array.from({ length: 8 }, () => {
            const q = on(w, a + 0.4 + random() * (b - a - 0.8), 0, 0.4 + random() * 2.6), size: V = [0.2 + random() * 0.4, 0.15 + random() * 0.2, 0.15 + random() * 0.3];
            return box(size, 0.03, [0, 0, 0], [random() * 40, random() * 180, random() * 40]).translate([q[0], ground(q[0], q[2]) + size[1] * 0.3, q[2]]);
          })]);
        p.add("shell", () => Array.from({ length: 3 }, () => {
          const q = on(w, a + 0.6 + random() * (b - a - 1.2), 0, 0.8 + random() * 2.2);
          return box([0.9 + random() * 0.6, 0.03, 0.5 + random() * 0.4], 0.01, [0, 0, 0], [random() * 20, random() * 180, random() * 20]).translate([q[0], ground(q[0], q[2]) + 0.05, q[2]]);
        }));
        p.add("shell", () => beam(on(w, a + 0.1, UP.low), on(w, a + 1.6, UP.low - 1.3, 0.35), SECTION.mullion[0], SECTION.mullion[1], normal));
        continue;
      }
      // The knee wall of riveted plate up to its iron coping, sunk into the ground; dust banked against its foot outside.
      p.plated(() => hull([a, b].flatMap(s => [-1, 1].flatMap(side => [on(w, s, UP.knee, side * SECTION.knee), onY(w, s, lowest - 0.3, side * SECTION.knee)]))), plates(w));
      p.add("frame", () => beam(on(w, a, UP.knee + 0.04), on(w, b, UP.knee + 0.04), 0.08, SECTION.knee * 2 + 0.12));
      p.add("dust", () => [hull([a, b].flatMap(s => [on(w, s, UP.knee + 0.08, -0.06), on(w, s, UP.knee + 0.08, 0.22), on(w, s, UP.knee + 0.115, 0.06)])),
        ...cuts.slice(1).map((sb, c) => hull([cuts[c]!, sb].flatMap(s => [onY(w, s, groundOn(w, s, 0.25) + 0.34, SECTION.knee + 0.02),
          onY(w, s, groundOn(w, s, 1.1) - 0.04, 1.1), onY(w, s, groundOn(w, s, 0.25) - 0.35, SECTION.knee)])))]);
      // Its wear: grime run down from the coping, scuffs along its foot over the drift, rust under the columns' bolts.
      // Streaks a few centimetres wide and two or three to a bay read only up close; from the road, wide, long and
      // many, they read as the wall's weather.
      const face0 = SECTION.knee + 0.004;
      for (let n = 0; n < 9; n++) streak(w, a + 0.3 + random() * (b - a - 0.6), on(w, a, UP.knee - 0.02)[1], 0.3 + random() * 0.45, 0.07 + random() * 0.12, face0, "grime");
      for (let n = 0; n < 2; n++) {
        const s = a + 0.4 + random() * (b - a - 0.8), wide = 0.15 + random() * 0.35, y = Math.max(groundOn(w, s - wide, 0.2), groundOn(w, s + wide, 0.2)) + 0.32;
        p.add("grime", () => hull([[s - wide, y + 0.04], [s - wide * 0.3, y + 0.12 + random() * 0.15], [s + wide * 0.5, y + 0.1 + random() * 0.12], [s + wide, y], [s, y - 0.06]].flatMap(([q, h]) => [onY(w, q!, h!, face0), onY(w, q!, h!, face0 + 0.006)])));
      }
      if (!gable(w)) for (const s of [a + 0.12, b - 0.12]) if (random() < 0.5) streak(w, s, on(w, s, UP.knee - 0.02)[1], 0.15 + random() * 0.35, 0.025, face0, "primer");
      // What ran down from the gutter's joints and dried on the glass under it.
      if (!gable(w)) for (let n = 0; n < 5; n++) streak(w, a + 0.3 + random() * (b - a - 0.6), on(w, a, UP.gutter - 0.14)[1], 0.6 + random() * 1.4, 0.1 + random() * 0.14, 0.05, "grime");
      solid(w, a - reach, b + reach, lowest - 1, wall);
    }
  }

  // ---- the roof: gutters on the columns, girders across, a Venlo run of small roofs over them ----
  const slopes = ridges.flatMap(zr => [[zr - span / 2, zr], [zr + span / 2, zr]] as const);
  /** The outward normal of the slope from its gutter at `zg` up to its ridge at `zr`. */
  const normalOf = (zg: number, zr: number): V => {
    const n = unit(cross(sub(at(x0, zr, UP.gutter + rise), at(x0, zg, UP.gutter)), sub(at(x1, zg, UP.gutter), at(x0, zg, UP.gutter))));
    return n[1] < 0 ? [-n[0], -n[1], -n[2]] : n;
  };
  // The glass as a shell over the house, stood on and walked under: strips along it a sixteenth of a span deep, each as
  // high as the glass along its ridge side, so a captain up on the roof climbs a slope a step at a time.
  p.relief(x0 - 0.2, z0, x1 + 0.2, z1, (x, z) => datum(x, z) + roof(z), { kind: SOLID.glass, cell: span / 16, level: 0.1, thick: 0.3 });
  // The gutters, galvanised, out past each gable; at the gables each drains down an iron downpipe clear of the doors.
  const gableDoors = house.doors.filter(o => o.side === "east" || o.side === "west");
  p.add("steel", () => gutters.map(z => beam(at(x0 - 0.45, z, UP.gutter - 0.06), at(x1 + 0.45, z, UP.gutter - 0.06), 0.38, 0.24)));
  for (const [x, out] of [[x0, -1], [x1, 1]] as const) for (const z of gutters) {
    if (gableDoors.some(o => o.x === x && Math.abs(z - o.z) < o.wide / 2 + 1)) continue;
    const xp = x + out * 0.42, foot = ground(xp, z);
    p.add("frame", () => [rod(at(xp, z, UP.gutter - 0.15), [xp, foot + 0.35, z], 0.07, 8), rod([xp, foot + 0.35, z], [xp + out * 0.35, foot + 0.12, z], 0.07, 8),
      ...[1.5, 3.5, 5.5].map(up => box([0.22, 0.06, 0.2], 0.02, at(x + out * 0.3, z, up)))]);
    // What ran from its joints, down the knee wall behind it.
    streak(walls[out < 0 ? 2 : 3]!, Math.min(z1 - 0.1, Math.max(z0 + 0.1, z + 0.08)), at(x, z, UP.knee - 0.02)[1], 0.3 + random() * 0.35, 0.06, SECTION.knee + 0.004, "grime");
  }
  // A girder across the house at every column but the gables', a vertical at each gutter and ridge, Warren diagonals between.
  const nodes = Array.from({ length: 2 * spans + 1 }, (_, i) => z0 + i * span / 2);
  for (let k = 1; k < bays; k++) {
    const x = x0 + k * BAY, T = (z: number) => at(x, z, UP.gutter - 0.2), B = (z: number) => at(x, z, UP.gutter - 0.2 - GIRDER);
    p.add("shell", () => [beam(T(z0), T(z1), SECTION.chord[0], SECTION.chord[1]), beam(B(z0 + 0.4), B(z1 - 0.4), SECTION.chord[0], SECTION.chord[1]),
      ...nodes.slice(1, -1).map(z => beam(B(z), T(z), SECTION.web, SECTION.web)),
      ...nodes.slice(0, -1).map((z, i) => i % 2 ? beam(T(z), B(Math.min(nodes[i + 1]!, z1 - 0.4)), SECTION.web, SECTION.web) : beam(B(Math.max(z, z0 + 0.4)), T(nodes[i + 1]!), SECTION.web, SECTION.web)),
      // A post from the girder up to each ridge.
      ...ridges.map(zr => beam(T(zr), at(x, zr, UP.gutter + rise - 0.1), SECTION.web, SECTION.web))]);
    // Dust on both chords' tops, where it came in through the vents and the broken panes.
    const ledge = (chord: (z: number) => V, za: number, zb: number) => hull([za, zb].flatMap(z => [add(chord(z), [-0.06, 0.09, 0]), add(chord(z), [0.06, 0.09, 0]), add(chord(z), [0, 0.12, 0])]));
    p.add("dust", () => [ledge(T, z0, z1), ledge(B, z0 + 0.4, z1 - 0.4)]);
  }
  // The ridge bars, each capped; the glazing bars from gutter to ridge a pane apart.
  const columns = Array.from({ length: Math.round((x1 - x0) / PANE) + 1 }, (_, j) => x0 + j * PANE);
  p.add("shell", () => [...ridges.map(zr => beam(at(x0 - 0.2, zr, UP.gutter + rise), at(x1 + 0.2, zr, UP.gutter + rise), 0.12, 0.16)),
    ...columns.flatMap(x => slopes.map(([zg, zr]) => beam(at(x, zg, UP.gutter + 0.05), at(x, zr, UP.gutter + rise + 0.02), SECTION.bar[0], SECTION.bar[1], normalOf(zg, zr))))]);
  p.add("steel", () => ridges.map(zr => beam(at(x0 - 0.25, zr, UP.gutter + rise + 0.1), at(x1 + 0.25, zr, UP.gutter + rise + 0.1), 0.26, 0.04)));

  // Each roof's panes, and in every bay a vent sash hinged at the ridge, wound open on its rack arm: on the north slope
  // of one roof, the south slope of the next. Two hang wide, their glass gone.
  const wide = new Set([Math.floor(random() * bays * spans), Math.floor(random() * bays * spans)]);
  for (const [n, [zg, zr]] of slopes.entries()) {
    const normal = normalOf(zg, zr), roofIndex = Math.floor(n / 2), vents = n % 2 === roofIndex % 2;
    for (let j = 0; j + 1 < columns.length; j++) {
      const xa = columns[j]!, xb = columns[j + 1]!;
      const corners: V[] = [at(xa, zg, UP.gutter), at(xb, zg, UP.gutter), at(xb, zr, UP.gutter + rise), at(xa, zr, UP.gutter + rise)];
      if (vents && j % 3 === 1) {
        const hinge = corners[3]!, axis = unit(sub(corners[2]!, hinge)), flung = wide.has(roofIndex * bays + Math.floor(j / 3));
        const down = sub(add(corners[0]!, normal, 0.1), hinge), angle = (flung ? 1.15 : 0.42) * (turn(down, axis, 0.1)[1] > down[1] ? 1 : -1);
        const sash = corners.map(q => add(hinge, turn(sub(add(q, normal, 0.1), hinge), axis, angle)));
        const sashNormal = unit(cross(sub(sash[1]!, sash[0]!), sub(sash[3]!, sash[0]!))), outward: V = dot(sashNormal, normal) < 0 ? [-sashNormal[0], -sashNormal[1], -sashNormal[2]] : sashNormal;
        p.add("shell", () => sash.map((q, i) => beam(q, sash[(i + 1) % 4]!, SECTION.bar[0], SECTION.bar[1], outward)));
        if (!flung) glaze(sash, outward, { out: 0, dust: [0.2, 0.5] }, () => {});
        p.add("steel", () => rod(mix(corners[0]!, corners[1]!, 0.5), mix(sash[0]!, sash[1]!, 0.5), 0.025, 5));
        continue;
      }
      glaze(corners, normal, FATE.roof, () => {
        for (let s = 0; s < 3; s++) shards.push({ x: xa + random() * (xb - xa), z: Math.min(zg, zr) + random() * Math.abs(zr - zg), size: 0.1 + random() * 0.2 });
      });
    }
  }

  // ---- inside: the grow lamps, dark, and the water ----
  const girders = Array.from({ length: bays - 1 }, (_, k) => x0 + (k + 1) * BAY), chord = UP.gutter - 0.2 - GIRDER, hung = chord - 0.9;
  for (const zb of beds.rows) for (const x of girders.filter(x => x > beds.x0 + 0.5 && x < beds.x1 - 0.5)) {
    // A hooded lamp across the bed on two hangers from the chord; one in a dozen hangs from one, its far end dropped.
    const dropped = random() < 0.08, a = at(x, zb - 0.45, hung), b = add(at(x, zb + 0.45, hung), [0, dropped ? -0.75 : 0, 0]);
    p.add("frame", () => [beam(a, b, 0.34, 0.16), rod(add(a, [0, 0.08, 0.1]), at(x, zb - 0.35, chord), 0.012, 4),
      ...(dropped ? [] : [rod(add(b, [0, 0.08, -0.1]), at(x, zb + 0.35, chord), 0.012, 4)])]);
    p.add("glass", () => beam(add(a, [0, -0.09, 0]), add(b, [0, -0.09, 0]), 0.26, 0.03));
  }
  // What still grows: in some beds two rows of the last sowing, struck through where the reapers have cut, the rest
  // stubble. With every bed bare, the houses read from the road as empty sheds.
  for (const zb of beds.rows) {
    if (random() > 0.45) continue;
    const from = beds.x0 + random() * 6, to = beds.x1 - random() * 6, plants: V[] = [];
    let cut = 0;
    for (let x = from; x < to; x += 0.55) {
      if (cut > 0) { cut -= 0.55; continue; }
      if (random() < 0.04) { cut = 2 + random() * 6; continue; }
      for (const dz of [-0.32, 0.32]) if (random() < 0.85) plants.push([x + (random() - 0.5) * 0.15, ground(x, zb + dz) + 0.1, zb + dz]);
    }
    p.add("greens", () => plants.map((q, k) => { const r = 0.13 + (k % 5) * 0.025; return facetedBlob(q, [r, r * 0.75, r], 0, `${key}:sown:${zb}:${k}`); }));
  }
  // Over each bed its spray line, hung from every girder, a nozzle every three metres; across the beds' heads the header.
  const spray = chord - 0.45, hx = beds.x0 - 0.8, last = Math.max(...beds.rows), riser = z0 + 0.7;
  for (const zb of beds.rows) {
    const zs = zb - 0.6, foot = ground(hx, zs);
    p.add("steel", () => [rod(at(hx, zs, spray), at(beds.x1, zs, spray), 0.035, 6),
      ...girders.filter(x => x > hx && x < beds.x1).map(x => rod(at(x, zs, spray), at(x, zs, chord), 0.012, 4)),

      rod(at(hx, zs, spray), [hx, foot + 0.2, zs], 0.03, 6)]);
    p.add("brass", () => Array.from({ length: Math.floor((beds.x1 - hx) / 3) }, (_, n) => cylinder(0.025, 0.09, 0.008, add(at(hx + 1.5 + n * 3, zs, spray), [0, -0.07, 0]), "y", 6)));
    p.add("valve", () => wheel([hx + 0.1, foot + 1.2, zs], 0.11, "x"));
    p.add("rubber", () => hose([[hx, foot + 0.2, zs], [hx + 0.4, ground(hx + 0.4, zs) + 0.1, zs + 0.2], [beds.x0, ground(beds.x0, zb + 0.3) + 0.11, zb + 0.3]], 0.022, 6));
  }
  // The header, hung from the girders' line, and its riser down to the main under the north wall, through the knee wall.
  const low = ground(hx, riser) + 0.45, outside = z0 - 0.7;
  p.add("steel", () => [rod(at(hx, last - 0.6, spray), at(hx, riser, spray), 0.05, 8), rod(at(hx, riser, spray), [hx, low, riser], 0.05, 8),
    rod([hx, low, riser], [hx, low, outside], 0.05, 8), rod([hx, low, outside], [hx, ground(hx, outside) - 0.3, outside], 0.05, 8)]);
  p.add("frame", () => [...[z0 - 0.3, z0 + 0.3].map(z => cylinder(0.1, 0.05, 0.01, [hx, low, z], "z", 10)),
    ...[riser + 1, (riser + last) / 2, last - 0.6].map(z => rod(at(hx, z, spray), at(hx, z, UP.gutter - 0.2), 0.014, 4))]);
  p.add("valve", () => wheel([hx + 0.1, low + 0.8, riser], 0.15, "x"));

  // ---- the side door's work lamp, still lit, and the co-op's sign beside it ----
  const side = house.doors.find(o => o.side === "north" || o.side === "south");
  if (side) {
    const w = walls.find(each => each.side === side.side)!, z = side.z - w.out * 0.6, facing: V = [0, 0, w.out];
    p.add("frame", () => beam(at(side.x, side.z, UP.high + 0.4), at(side.x, z, UP.high + 0.4), 0.06, 0.06));
    hungLamp(yard.pieceAt(root, at(side.x, z, UP.high + 0.4)), 0.4);
    // The sign beside the door, clear of the parked leaves, as the co-op signs its habitats: an iron board on two posts,
    // a cream rule round it, the co-op's mark of three colours and the house's name stencilled in cream; dust on its top
    // edge and rust run from its bolts. It reads left to right from outside.
    const s = side.x + BAY / 2 + 1.7, foot = groundOn(w, s, 1.6), dir = w.out, U = 0.08;
    const pt = (u: number, y: number, off: number) => onY(w, s + dir * u, foot + y, off);
    const panel = (u0: number, u1: number, y0: number, y1: number, off: number) => [pt(u0, y0, off), pt(u1, y0, off), pt(u1, y1, off), pt(u0, y1, off)];
    p.add("frame", () => [...[-1.15, 1.15].map(u => beam(pt(u, -0.4, 1.52), pt(u, 2.6, 1.52), 0.1, 0.1)), sheet(panel(-1.5, 1.5, 1.45, 2.45, 1.6), facing, 0.05)]);
    p.add("shell", () => [[-1.42, 1.53, 1.42, 1.53], [-1.42, 2.37, 1.42, 2.37], [-1.42, 1.53, -1.42, 2.37], [1.42, 1.53, 1.42, 2.37]]
      .map(([u0, y0, u1, y1]) => beam(pt(u0!, y0!, 1.632), pt(u1!, y1!, 1.632), 0.035, 0.01, facing)));
    for (const [k, finish] of [[0, "mark"], [1, "trim"], [2, "shell"]] as const) p.add(finish, () => sheet(panel(-1.32 + k * 0.18, -1.17 + k * 0.18, 1.67, 2.23, 1.632), facing, 0.012));
    const strokes = [...house.name].flatMap((letter, i) => {
      const glyph = STENCIL[letter];
      if (!glyph) throw new Error(`glasshouse ${key}: no stencil letter "${letter}"`);
      // Each stroke stops a quarter of a grid square short of its ends: the stencil's bridges.
      return glyph.map(([gx0, gy0, gx1, gy1]) => {
        const long = Math.hypot(gx1 - gx0, gy1 - gy0), t = 0.25 / long, u = -0.72 + i * 3.9 * U;
        return [u + (gx0 + (gx1 - gx0) * t) * U, 1.75 + (gy0 + (gy1 - gy0) * t) * U, u + (gx1 - (gx1 - gx0) * t) * U, 1.75 + (gy1 - (gy1 - gy0) * t) * U] as const;
      });
    });
    p.add("shell", () => strokes.map(([u0, y0, u1, y1]) => beam(pt(u0, y0, 1.632), pt(u1, y1, 1.632), 0.055, 0.01, facing)));
    p.add("steel", () => [-1.45, 1.45].flatMap(u => [1.5, 2.4].map(y => cylinder(0.022, 0.03, 0.006, pt(u, y, 1.635), w.along === "x" ? "z" : "x", 6))));
    p.add("dust", () => hull([-1.5, 1.5].flatMap(u => [pt(u, 2.45, 1.575), pt(u, 2.45, 1.625), pt(u, 2.475, 1.6)])));
    for (const u of [-1.45, 1.45]) streak(w, s + dir * u, foot + 2.38, 0.2 + random() * 0.25, 0.018, 1.628, "primer");
    for (const u of [-1.15, 1.15]) { const q = on(w, s + dir * u, 0, 1.52); p.solid([q[0] - 0.08, foot - 1, q[2] - 0.08], [q[0] + 0.08, foot + 2.6, q[2] + 0.08], SOLID.post); }
  }

  // ---- the plant room at one gable: its heater's flue over the roofline, the water tank beside it ----
  {
    const w = walls.find(each => each.side === house.plant.side)!, s = house.plant.z, foot = groundOn(w, s, 2);
    const corner = (along: number, off: number, y: number) => onY(w, s + along, y, off);
    const room = [corner(-1.7, 0.6, foot - 0.3), corner(1.7, 0.6, foot - 0.3), corner(1.7, 3.2, foot - 0.3), corner(-1.7, 3.2, foot - 0.3)];
    const centre = mix(room[0]!, room[2]!, 0.5);
    p.plated(() => hull([...room, ...[corner(-1.7, 0.6, foot + 2.9), corner(1.7, 0.6, foot + 2.9), corner(1.7, 3.2, foot + 2.5), corner(-1.7, 3.2, foot + 2.5)]]), boxMap(centre));
    p.add("frame", () => [hull([corner(-1.9, 0.45, foot + 2.9), corner(1.9, 0.45, foot + 2.9), corner(1.9, 3.45, foot + 2.45), corner(-1.9, 3.45, foot + 2.45),
      corner(-1.9, 0.45, foot + 3.02), corner(1.9, 0.45, foot + 3.02), corner(1.9, 3.45, foot + 2.57), corner(-1.9, 3.45, foot + 2.57)]),
      // The flue: up beside the room, stayed to the gable, a cap over its top.
      rod(corner(1.2, 2.6, foot + 2.6), corner(1.2, 2.6, foot + 9.6), 0.2, 12), beam(corner(1.2, 2.6, foot + 7), corner(1.2, 0.2, foot + 7), 0.06, 0.06),
      lathe([[0, 0], [0.42, 0], [0.42, 0.04], [0, 0.26]], corner(1.2, 2.6, foot + 9.7), "y", 12)]);
    p.add("trim", () => sheet([corner(-1.1, 3.22, foot + 0.02), corner(-0.1, 3.22, foot + 0.02), corner(-0.1, 3.22, foot + 2.0), corner(-1.1, 3.22, foot + 2.0)], w.along === "x" ? [0, 0, w.out] : [w.out, 0, 0], 0.05));
    p.add("steel", () => [rod(corner(-1.4, 0.6, foot + 1.6), corner(-1.4, -0.2, foot + 1.6), 0.06, 8), rod(corner(0.6, 3.2, foot + 0.6), corner(0.6, 5.4, foot + 0.6), 0.06, 8)]);
    p.add("valve", () => wheel(corner(-1.4, 0.35, foot + 1.6), 0.14, w.along === "x" ? "z" : "x"));
    const box0 = on(w, s - 1.9, 0, 0.45), box1 = on(w, s + 1.9, 0, 3.45);
    p.solid([Math.min(box0[0], box1[0]), foot - 1, Math.min(box0[2], box1[2])], [Math.max(box0[0], box1[0]), foot + 2.9, Math.max(box0[2], box1[2])], SOLID.top);
    p.solid([corner(1.2, 2.6, 0)[0] - 0.22, foot, corner(1.2, 2.6, 0)[2] - 0.22], [corner(1.2, 2.6, 0)[0] + 0.22, foot + 9.6, corner(1.2, 2.6, 0)[2] + 0.22], SOLID.post);
    const t = on(w, s + 0.6, 0, 7.2);
    tank(yard.piece(root, t[0], t[2], w.along === "x" ? 0 : Math.PI / 2));
  }

  // What fell, lying flat in the dust.
  for (const { x, z, size } of shards) {
    const y = ground(x, z) + 0.02, a = random() * Math.PI * 2;
    panes.keep(`${root}-panes`, "band", face([0, 2.1, 4].map((t): V => [x + Math.cos(a + t + random() * 0.4) * size, y, z + Math.sin(a + t + random() * 0.4) * size]), [0, 1, 0]), [0.86, 0.86]);
  }
}
