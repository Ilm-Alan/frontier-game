// The person's modelling kit: meshes built as rings lofted along the rig's
// chains, every vertex carrying its own bone weights from the moment it is placed. A ring's weights are authored by
// where it sits on its chain (a knee's three loops 80/20, 50/50, 20/80), so the falloff across every joint is designed,
// not guessed. A loft's few authored rings are refined into a smooth surface through them (refine, smoothTube), and
// may stand off it where the make shows (a seam's tape, a bellows' ribs). Each piece creases its normals past an angle
// (`crease`), and every triangle carries its surface (paint channel and material family), so one piece can paint a
// cream stripe down a blue leg. The suit (build/person/suit) and the held tools (props.ts) are built from it.
//
// The suit was first built as a low-poly modeller builds one: eight points round a ring, every panel shaded flat. It
// read as folded card, its legs octagonal prisms, and never as cloth.
import type { Manifold } from "manifold-3d";
import { RIGS } from "../../src/shared/rigs";
import type { PersonMaterialFamily } from "../../src/shared/content/types";
import { manifold, toMesh } from "../core/manifold";
import type { Vec3 } from "../core/types";

export type V3 = Vec3;

// ---- the rig at rest ------------------------------------------------------------------------------------------------

export const BONES = RIGS.PERSON.bones;
export const BONE_INDEX: ReadonlyMap<string, number> = new Map(BONES.map((bone, i) => [bone.name, i]));
/** Each bone's origin in the model at rest (the rig rests unturned, so its offsets add). */
export const REST: ReadonlyMap<string, V3> = (() => {
  const rest = new Map<string, V3>();
  for (const bone of BONES) {
    const parent = bone.parent ? rest.get(bone.parent)! : [0, 0, 0] as V3;
    rest.set(bone.name, add(parent, bone.position));
  }
  return rest;
})();
export const at = (bone: string): V3 => {
  const p = REST.get(bone);
  if (!p) throw new Error(`PERSON has no bone ${bone}`);
  return [...p];
};

// ---- vectors --------------------------------------------------------------------------------------------------------

export function add(a: Readonly<V3>, b: Readonly<V3>): V3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub(a: Readonly<V3>, b: Readonly<V3>): V3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale(a: Readonly<V3>, s: number): V3 { return [a[0] * s, a[1] * s, a[2] * s]; }
export function lerp(a: Readonly<V3>, b: Readonly<V3>, t: number): V3 { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
export function dot(a: Readonly<V3>, b: Readonly<V3>): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(a: Readonly<V3>, b: Readonly<V3>): V3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export function length(a: Readonly<V3>): number { return Math.hypot(a[0], a[1], a[2]); }
export function unit(a: Readonly<V3>): V3 { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
const mirrorX = ([x, y, z]: Readonly<V3>): V3 => [-x, y, z];
export const smoothstep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
export const DEG = Math.PI / 180;

/** An orthonormal frame about `axis`: `side` and `front` across it, `front` as near +z (or `hint`) as it can be. */
function frameAbout(axis: Readonly<V3>, hint: Readonly<V3> = [0, 0, 1]): { axis: V3; side: V3; front: V3 } {
  const n = unit(axis);
  let front = sub(hint, scale(n, dot(hint, n)));
  if (length(front) < 1e-4) front = sub([0, 1, 0], scale(n, n[1]));
  front = unit(front);
  return { axis: n, side: cross(n, front), front };
}

// ---- weights --------------------------------------------------------------------------------------------------------

/** Bone → weight; normalised when written. */
export type Weights = ReadonlyArray<readonly [bone: string, weight: number]>;
export const rigid = (bone: string): Weights => [[bone, 1]];
/** `a` blended toward `b` by `t`. */
export function blend(a: Weights, b: Weights, t: number): Weights {
  const out = new Map<string, number>();
  for (const [bone, w] of a) out.set(bone, (out.get(bone) ?? 0) + w * (1 - t));
  for (const [bone, w] of b) out.set(bone, (out.get(bone) ?? 0) + w * t);
  return [...out].filter(([, w]) => w > 1e-4);
}
const mirrorName = (name: string) => name.replace(/\.(L|R)$/, (_, s: string) => (s === "L" ? ".R" : ".L"));
export const mirrorWeights = (weights: Weights): Weights => weights.map(([bone, w]) => [mirrorName(bone), w] as const);

/**
 * A joint's falloff along a chain: weights for a point `t` of the way from `a` (0) to `b` (1), where the blend from
 * `a`'s bone to `b`'s runs over `[from, to]` of it with a smoothstep. The designed loops sit
 * at 80/20, 50/50 and 20/80 across each hinge.
 */
export function across(lower: Weights, upper: Weights, t: number, from: number, to: number): Weights {
  return blend(lower, upper, smoothstep((t - from) / (to - from)));
}

// ---- surfaces -------------------------------------------------------------------------------------------------------

/** A triangle's paint channel and material family; `value` narrows its band of the swatch (a darker recess). */
export interface Surface { channel: string; family: PersonMaterialFamily; value?: readonly [lo: number, hi: number] }
export const surface = (channel: string, family: PersonMaterialFamily, value?: readonly [number, number]): Surface =>
  ({ channel, family, ...(value ? { value } : {}) });
/** The held tools' paints (content/person-paints.ts). */
export const TONE_ENAMEL = surface("tone", "enamel");
export const LEATHER_DARK = surface("leather_dark", "leather");
export const BRASS = surface("brass", "metal");
export const CHROME = surface("chrome", "metal", [0.3, 1]);
export const RUBBER = surface("rubber", "rubber");
export const WHITE = surface("white", "cloth", [0.7, 1]);
export const VISOR = surface("visor", "glass");

// ---- pieces ---------------------------------------------------------------------------------------------------------

/**
 * One piece of the person: positions, per-vertex weights, triangles with their surface, and how it shades: `crease`
 * degrees (faces meeting sharper read as an edge), or a channel's own angle in `creases`. Authored vertex normals
 * override that averaging where a smooth surface is sampled on a faceted mesh (the visor).
 */
export class Piece {
  readonly points: V3[] = [];
  readonly weights: Weights[] = [];
  readonly triangles: number[] = [];
  readonly surfaces: Surface[] = [];
  normals?: Map<number, V3>;
  /**
   * Each vertex's panel, where the piece is sewn from panels: two vertices at one point in different panels never share
   * a normal, so the seam between them reads as a crisp edge however gently the panels meet.
   */
  panels?: Map<number, number>;
  constructor(readonly name: string, readonly crease: number, readonly creases: Partial<Readonly<Record<string, number>>> = {}) {}

  vertex(p: Readonly<V3>, weights: Weights, normal?: Readonly<V3>, panel?: number): number {
    this.points.push([...p]);
    this.weights.push(weights);
    if (normal) (this.normals ??= new Map()).set(this.points.length - 1, [...normal]);
    if (panel !== undefined) (this.panels ??= new Map()).set(this.points.length - 1, panel);
    return this.points.length - 1;
  }
  /** A triangle facing away from `inside` (a point it encloses), or as given (counter-clockwise seen from outside). */
  tri(a: number, b: number, c: number, s: Surface, inside?: Readonly<V3>): void {
    if (inside) {
      const pa = this.points[a]!, pb = this.points[b]!, pc = this.points[c]!;
      const n = cross(sub(pb, pa), sub(pc, pa));
      const centroid = scale(add(add(pa, pb), pc), 1 / 3);
      if (dot(n, sub(centroid, inside)) < 0) [b, c] = [c, b];
    }
    this.triangles.push(a, b, c);
    this.surfaces.push(s);
  }
  /** a b c d round a quad; split on its shorter diagonal, facing away from `inside`. */
  quad(a: number, b: number, c: number, d: number, s: Surface, inside?: Readonly<V3>): void {
    const P = this.points;
    if (length(sub(P[a]!, P[c]!)) <= length(sub(P[b]!, P[d]!))) { this.tri(a, b, c, s, inside); this.tri(a, c, d, s, inside); }
    else { this.tri(a, b, d, s, inside); this.tri(b, c, d, s, inside); }
  }
  /** Appends `other` (its own vertices). */
  append(other: Piece): this {
    const base = this.points.length;
    this.points.push(...other.points.map(p => [...p] as V3));
    this.weights.push(...other.weights);
    if (other.normals) {
      const normals = this.normals ??= new Map();
      for (const [v, n] of other.normals) normals.set(v + base, [...n]);
    }
    if (other.panels) {
      const panels = this.panels ??= new Map();
      for (const [v, p] of other.panels) panels.set(v + base, p);
    }
    for (const t of other.triangles) this.triangles.push(t + base);
    this.surfaces.push(...other.surfaces);
    return this;
  }
  /** A copy mirrored across x = 0 (left ↔ right, winding kept outward). */
  mirrored(name = this.name): Piece {
    const out = new Piece(name, this.crease, this.creases);
    for (let v = 0; v < this.points.length; v++) {
      const normal = this.normals?.get(v), panel = this.panels?.get(v);
      out.vertex(mirrorX(this.points[v]!), mirrorWeights(this.weights[v]!), normal && mirrorX(normal), panel === undefined ? undefined : panel + MIRRORED);
    }
    for (let t = 0; t < this.triangles.length; t += 3) {
      out.triangles.push(this.triangles[t]!, this.triangles[t + 2]!, this.triangles[t + 1]!);
      out.surfaces.push(this.surfaces[t / 3]!);
    }
    return out;
  }
  /** This piece and its mirror as one, the points on x = 0 shared (welded) unless they lie in panels, which seam there. */
  symmetric(): this {
    const mirror = this.mirrored(), map = new Int32Array(mirror.points.length);
    const onPlane = new Map<string, number>();
    this.points.forEach((p, i) => { if (Math.abs(p[0]) < 1e-6 && !this.panels?.has(i)) onPlane.set(key(p), i); });
    for (let v = 0; v < mirror.points.length; v++) {
      const p = mirror.points[v]!, shared = Math.abs(p[0]) < 1e-6 && !mirror.panels?.has(v) ? onPlane.get(key(p)) : undefined;
      if (shared !== undefined) map[v] = shared;
      else {
        const id = this.points.length, normal = mirror.normals?.get(v), panel = mirror.panels?.get(v);
        map[v] = id;
        this.points.push(p);
        this.weights.push(mirror.weights[v]!);
        if (normal) (this.normals ??= new Map()).set(id, normal);
        if (panel !== undefined) (this.panels ??= new Map()).set(id, panel);
      }
    }
    for (let t = 0; t < mirror.triangles.length; t++) this.triangles.push(map[mirror.triangles[t]!]!);
    this.surfaces.push(...mirror.surfaces);
    return this;
  }
}
const key = (p: Readonly<V3>) => p.map(c => Math.round(c * 1e5)).join(",");
/** Added to a panel's number on the mirrored side, so the two sides seam where they meet. */
const MIRRORED = 1 << 10;

/** Left-side builders as one symmetric piece: the left and its mirror. */
export function pair(name: string, crease: number, left: (piece: Piece) => void, creases: Partial<Readonly<Record<string, number>>> = {}): Piece {
  const piece = new Piece(name, crease, creases);
  left(piece);
  return piece.append(piece.mirrored());
}

// ---- rings and lofts ------------------------------------------------------------------------------------------------

/** A ring of points and the weights each carries (one set for the whole ring, or one per point). */
export interface Ring { points: readonly V3[]; weights: Weights | readonly Weights[] }
export const weightAt = (ring: Ring, k: number): Weights =>
  (ring.weights.length > 0 && Array.isArray(ring.weights[0]) && typeof ring.weights[0]![0] !== "string"
    ? (ring.weights as readonly Weights[])[k]! : ring.weights as Weights);

/**
 * `sides` points round `centre` in the plane across `axis`: point k at angle `phase + k·360°/sides` from `front`
 * toward `side` (frameAbout), at the radii `radius(θ)` gives ([across side, across front]).
 */
export function ringAround(centre: Readonly<V3>, axis: Readonly<V3>, sides: number, radius: (theta: number) => readonly [number, number],
  { phase = 0, hint = [0, 0, 1] as Readonly<V3>, angles }: { phase?: number; hint?: Readonly<V3>; angles?: readonly number[] } = {}): V3[] {
  const f = frameAbout(axis, hint);
  return Array.from({ length: angles?.length ?? sides }, (_, k) => {
    const theta = angles ? angles[k]! : phase + (k * 2 * Math.PI) / sides;
    const [rs, rf] = radius(theta);
    return add(centre, add(scale(f.side, Math.sin(theta) * rs), scale(f.front, Math.cos(theta) * rf)));
  });
}
/** A ring's radii at angle θ: across its side and across its front. */
export type Radius = (theta: number) => readonly [number, number];
/** A superellipse's radii at θ: `side` and `front` half-widths, `back` the depth behind, squareness `n` (2 an ellipse). */
export function superellipse(side: number, front: number, back = front, n = 2): Radius {
  return theta => {
    const s = Math.sin(theta), c = Math.cos(theta);
    const depth = c >= 0 ? front : back;
    const r = 1 / Math.pow(Math.pow(Math.abs(s), n) + Math.pow(Math.abs(c), n), 1 / n);
    return [side * r, depth * r];
  };
}

/**
 * Lofts closed rings into a tube on `piece`. `surface` colours face (ring i → i + 1, segment k → k + 1). Caps (a fan
 * to the ring's centroid, pushed `dome` along the tube, outward or, negative, sunk in) close either end. The whole tube
 * winds one way, its faces' order following the rings', turned outward as one: by its enclosed volume when it is closed
 * (both ends capped, or its last ring back on its first, a band's section), else by its walls facing away from the
 * axis through the rings' centroids. A face judged alone turns wrongly where it cannot tell in from out: a cap sunk
 * deeper than its own reference point, a band's top, bottom and inner wall. Returns each ring's vertex indices.
 */
export function tube(piece: Piece, rings: readonly Ring[], surface: Surface | ((ring: number, segment: number) => Surface),
  { capStart = true, capEnd = true, startDome = 0, endDome = 0, startWeights, endWeights, panel }: {
    capStart?: boolean; capEnd?: boolean; startDome?: number; endDome?: number; startWeights?: Weights; endWeights?: Weights;
    /** The panel each face (ring span, segment) is sewn in (Piece.panels), or none. */
    panel?: (ring: number, segment: number) => number | undefined;
  } = {}): number[][] {
  const paint = typeof surface === "function" ? surface : () => surface;
  // A ring point's vertex in each panel that meets there.
  const made = new Map<string, number>();
  const at = (i: number, k: number, tag: number | undefined) => {
    const id = `${i},${k},${tag}`;
    let v = made.get(id);
    if (v === undefined) made.set(id, v = piece.vertex(rings[i]!.points[k]!, weightAt(rings[i]!, k), undefined, tag));
    return v;
  };
  const tagOf = (i: number, k: number) => panel?.(i, k);
  const index = rings.map((ring, i) => ring.points.map((_, k) => at(i, k, tagOf(Math.min(i, Math.max(0, rings.length - 2)), k))));
  const centres = rings.map(ring => scale(ring.points.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / ring.points.length));
  const P = piece.points, faces: [number, number, number, Surface][] = [];
  let outward = 0;
  for (let i = 0; i + 1 < rings.length; i++) {
    const n = rings[i]!.points.length;
    if (rings[i + 1]!.points.length !== n) throw new Error(`${piece.name}: ring ${i} has ${n} points, ring ${i + 1} ${rings[i + 1]!.points.length}`);
    const axis = lerp(centres[i]!, centres[i + 1]!, 0.5);
    for (let k = 0; k < n; k++) {
      // a[k] a[k + 1] b[k + 1] b[k] round a quad, split on its shorter diagonal.
      const tag = tagOf(i, k), next = (k + 1) % n;
      const q = [at(i, k, tag), at(i, next, tag), at(i + 1, next, tag), at(i + 1, k, tag)] as const, s = paint(i, k);
      const split = length(sub(P[q[0]]!, P[q[2]]!)) <= length(sub(P[q[1]]!, P[q[3]]!))
        ? [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] : [[q[0], q[1], q[3]], [q[1], q[2], q[3]]];
      for (const [u, v, w] of split) {
        faces.push([u!, v!, w!, s]);
        const centroid = scale(add(add(P[u!]!, P[v!]!), P[w!]!), 1 / 3);
        outward += dot(cross(sub(P[v!]!, P[u!]!), sub(P[w!]!, P[u!]!)), sub(centroid, axis));
      }
    }
  }
  const cap = (i: number, dome: number, weights: Weights | undefined, toward: number, start: boolean) => {
    const centre = centres[i]!, span = i === 0 ? 0 : i - 1, n = rings[i]!.points.length;
    const c = piece.vertex(add(centre, scale(unit(sub(centre, centres[toward]!)), dome)), weights ?? weightAt(rings[i]!, 0));
    // Against the walls' winding: the start ring's edges run k → k + 1 along the walls, the end ring's k + 1 → k.
    for (let k = 0; k < n; k++) {
      const tag = tagOf(span, k), here = at(i, k, tag), next = at(i, (k + 1) % n, tag), s = paint(span, k);
      faces.push(start ? [next, here, c, s] : [here, next, c, s]);
    }
  };
  const lofted = rings.length > 1;
  if (capStart && lofted) cap(0, startDome, startWeights, 1, true);
  if (capEnd && lofted) cap(rings.length - 1, endDome, endWeights, rings.length - 2, false);
  const looped = lofted && rings[0]!.points.every((p, k) => length(sub(p, rings.at(-1)!.points[k]!)) < 1e-9);
  if ((capStart && capEnd && lofted) || looped) {
    // Six times the enclosed volume: positive when the faces wind counter-clockwise seen from outside.
    outward = faces.reduce((sum, [u, v, w]) => sum + dot(P[u]!, cross(P[v]!, P[w]!)), 0);
  }
  for (const [u, v, w, s] of faces) {
    piece.triangles.push(...(outward < 0 ? [u, w, v] : [u, v, w]));
    piece.surfaces.push(s);
  }
  return index;
}

// ---- refinement -----------------------------------------------------------------------------------------------------

/**
 * The centripetal Catmull–Rom curve through p1 (t = 0) and p2 (t = 1), shaped by p0 and p3: it passes through every
 * authored point and never loops or overshoots where the points crowd unevenly (a knee's three close loops).
 */
export function catmull(p0: Readonly<V3>, p1: Readonly<V3>, p2: Readonly<V3>, p3: Readonly<V3>, t: number): V3 {
  const gap = (a: Readonly<V3>, b: Readonly<V3>) => Math.max(Math.sqrt(length(sub(b, a))), 1e-5);
  const t1 = gap(p0, p1), t2 = t1 + gap(p1, p2), t3 = t2 + gap(p2, p3), u = t1 + (t2 - t1) * t;
  const mix = (a: Readonly<V3>, b: Readonly<V3>, ta: number, tb: number) => lerp(a, b, (u - ta) / (tb - ta));
  const a1 = mix(p0, p1, 0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

/** A run of points with their weights: a ring round a limb, or a column up a loft. */
export interface Strand { points: readonly V3[]; weights: readonly Weights[] }
/**
 * How a strand's ends continue: `closed` round to its start; `mirror` across x = 0 (a half ring whose ends lie on the
 * mirror plane, so the two halves meet smoothly); or given points before its first and after its last (a loft going on
 * into its neighbour); else straight on. `flat` draws each span that share of the way from the curve to the straight
 * line between its points: 1 a facet a span, the panels of a sewn sleeve between.
 */
export interface Ends { closed?: boolean; mirror?: boolean; before?: Readonly<V3>; after?: Readonly<V3>; flat?: number }

/**
 * `strand` with each span cut into `parts(span)` along the Catmull–Rom curve through its points; weights blend
 * linearly. Returns the new strand; for each new span, the authored span it lies in; and for each new point, where it
 * lies along the authored points (span + fraction).
 */
export function refine(strand: Strand, parts: (span: number) => number, ends: Ends = {}): { strand: Strand; source: number[]; at: number[] } {
  const P = strand.points, n = P.length, closed = !!ends.closed, spans = closed ? n : n - 1;
  const point = (i: number): Readonly<V3> => {
    if (closed) return P[((i % n) + n) % n]!;
    if (i >= 0 && i < n) return P[i]!;
    const end = i < 0 ? 0 : n - 1, inner = i < 0 ? 1 : n - 2;
    const given = i < 0 ? ends.before : ends.after;
    if (given) return given;
    if (ends.mirror && Math.abs(P[end]![0]) < 1e-6) return [-P[inner]![0], P[inner]![1], P[inner]![2]];
    return sub(scale(P[end]!, 2), P[inner]!);
  };
  const points: V3[] = [], weights: Weights[] = [], source: number[] = [], at: number[] = [];
  for (let s = 0; s < spans; s++) {
    const m = Math.max(1, parts(s)), wa = strand.weights[s]!, wb = strand.weights[(s + 1) % n]!;
    for (let j = 0; j < m; j++) {
      points.push(j === 0 ? [...P[s]!] : lerp(catmull(point(s - 1), point(s), point(s + 1), point(s + 2), j / m), lerp(P[s]!, point(s + 1), j / m), ends.flat ?? 0));
      weights.push(j === 0 ? wa : blend(wa, wb, j / m));
      source.push(s);
      at.push(s + j / m);
    }
  }
  if (!closed) { points.push([...P[n - 1]!]); weights.push(strand.weights[n - 1]!); at.push(n - 1); }
  return { strand: { points, weights }, source, at };
}

/** A ring as a strand: its points, with one set of weights per point. */
export const strandOf = (ring: Ring): Strand => ({ points: ring.points, weights: ring.points.map((_, k) => weightAt(ring, k)) });

/**
 * Closed rings refined into a smooth loft: each ring cut `around` times a span round (`flat` of the way to straight
 * between its points, Ends), and between rings as many new rings as keep them at most `step` metres apart (`step(span)`
 * for each authored span), on Catmull–Rom curves through the authored points. Returns the rings; for each new ring
 * span and segment, the authored ones it lies in (for painting by the authored layout); and each new ring's and point's
 * place among the authored (span + fraction).
 */
export function refineRings(rings: readonly Ring[], around: number, step: number | ((span: number) => number), flat = 0):
  { rings: Ring[]; ringOf: number[]; segmentOf: number[]; ringAt: number[]; segmentAt: number[] } {
  const round = rings.map(ring => refine(strandOf(ring), () => around, { closed: true, flat }));
  const columns = round[0]!.strand.points.length;
  const gaps = rings.slice(0, -1).map((ring, i) => {
    let far = 0;
    for (let k = 0; k < ring.points.length; k++) far = Math.max(far, length(sub(rings[i + 1]!.points[k]!, ring.points[k]!)));
    return Math.ceil(far / (typeof step === "function" ? step(i) : step));
  });
  const columnsOut = Array.from({ length: columns }, (_, k) =>
    refine({ points: round.map(r => r.strand.points[k]!), weights: round.map(r => r.strand.weights[k]!) }, s => gaps[s]!));
  const count = columnsOut[0]!.strand.points.length;
  const out: Ring[] = Array.from({ length: count }, (_, i) => ({
    points: columnsOut.map(c => c.strand.points[i]!), weights: columnsOut.map(c => c.strand.weights[i]!),
  }));
  return { rings: out, ringOf: columnsOut[0]!.source, segmentOf: round[0]!.source, ringAt: columnsOut[0]!.at, segmentAt: round[0]!.at };
}

/**
 * `tube` over `rings` refined (refineRings, `flat` round), painted and sewn in panels (`panel`) by the authored ring
 * span and segment each face lies in. Each point may stand off the smooth surface, out from its ring's centre, by
 * `displace` (metres; its place among the authored rings and round them): a rib, a fold, a seam, a panel's puff.
 */
export function smoothTube(piece: Piece, rings: readonly Ring[], surface: Surface | ((ring: number, segment: number) => Surface),
  around: number, step: number | ((span: number) => number),
  options: Parameters<typeof tube>[3] & { displace?: (ring: number, segment: number) => number; flat?: number } = {}): number[][] {
  const { displace, flat, panel, ...tubeOptions } = options;
  const { rings: fine, ringOf, segmentOf, ringAt, segmentAt } = refineRings(rings, around, step, flat);
  if (displace) fine.forEach((ring, i) => {
    const centre = scale(ring.points.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / ring.points.length);
    ring.points = ring.points.map((p, k) => add(p, scale(unit(sub(p, centre)), displace(ringAt[i]!, segmentAt[k]!))));
  });
  const paint = typeof surface === "function" ? surface : () => surface;
  return tube(piece, fine, (i, k) => paint(ringOf[i]!, segmentOf[k]!),
    { ...tubeOptions, ...(panel ? { panel: (i: number, k: number) => panel(ringOf[i]!, segmentOf[k]!) } : {}) });
}

// ---- solids ---------------------------------------------------------------------------------------------------------

/** Points placed by a solid's mesh (a Manifold's): its triangles added on `piece` with weights from `weigh`. */
export function addMesh(piece: Piece, positions: Float32Array, indices: Uint32Array, s: Surface | ((centroid: V3) => Surface), weigh: (p: V3) => Weights): void {
  const base = piece.points.length;
  for (let v = 0; v < positions.length / 3; v++) {
    const p: V3 = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    piece.vertex(p, weigh(p));
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = base + indices[t]!, b = base + indices[t + 1]!, c = base + indices[t + 2]!;
    piece.triangles.push(a, b, c);
    piece.surfaces.push(typeof s === "function" ? s(scale(add(add(piece.points[a]!, piece.points[b]!), piece.points[c]!), 1 / 3)) : s);
  }
}

/** A solid's mesh on `piece`, painted by `s` and weighted by `w` (one of each, or by position), normals split at `crease`. */
export function solid(piece: Piece, shape: Manifold, s: Surface | ((centroid: V3) => Surface), w: Weights | ((p: V3) => Weights), crease = 40): void {
  const mesh = toMesh(shape, crease);
  addMesh(piece, mesh.positions, mesh.indices, s, typeof w === "function" ? w : () => w);
}

/** A rounded box, `size` across, its corners `r` (spheres of `segments`; a plain box at four or fewer), centred at `centre`. */
export function rounded(size: V3, r: number, centre: V3, segments: number): Manifold {
  const { Manifold } = manifold();
  if (segments <= 4) return Manifold.cube(size, true).translate(centre);
  return Manifold.hull([-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z =>
    Manifold.sphere(r, segments).translate([centre[0] + x * (size[0] / 2 - r), centre[1] + y * (size[1] / 2 - r), centre[2] + z * (size[2] / 2 - r)])))));
}

/** The hull of spheres of radius `r` at `points` (a rounded block, a blade, a strut), `segments` round. */
export function hull(points: readonly V3[], r: number, segments = 6): Manifold {
  const { Manifold } = manifold();
  return Manifold.hull(points.map(p => Manifold.sphere(r, segments).translate(p)));
}
/** The hull of `points` themselves, for a shape that is already solid across them (a plate's two faces). */
export const pointsHull = (points: readonly V3[]): Manifold => manifold().Manifold.hull(points as V3[]);
/** A box: `half` its half-sizes, its corners rounded by `r`. */
export const block = (centre: V3, half: V3, r: number, segments = 4): Manifold =>
  hull([-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z =>
    add(centre, [x * Math.max(0, half[0] - r), y * Math.max(0, half[1] - r), z * Math.max(0, half[2] - r)])))), r, segments);

/** A cylinder along y from `y0` to `y1`, radius `r` (tapering to `r1`), `segments` round, centred on x, z. */
export function rod(y0: number, y1: number, r: number, r1 = r, segments = 12, x = 0, z = 0): Manifold {
  const { Manifold } = manifold();
  return Manifold.cylinder(y1 - y0, r, r1, segments, false).rotate([-90, 0, 0]).translate([x, y0, z]);
}
