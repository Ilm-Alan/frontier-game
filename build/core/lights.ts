// Local lights from explicitly authored emissive fixtures. Each opted-in mesh is split into its
// emitters (connected pieces, with small neighbouring pieces gathered into one fixture), and each emitter is fitted
// with a light the engine shades by (src/engine/lights.ts): a segment swept by a radius for strips, a disc for lamp
// faces, rings and screens, a ball for compact lenses. Which way it shines comes from the asset itself: short rays from
// each face of the emitter find the wall, ceiling, pilaster or shade it is mounted on, and the light faces away from them.
import type { PackLight } from "../../src/engine/pack-format";
import { buildBvh } from "../../src/engine/bvh";
import { beamPattern } from "../../src/engine/lamp-beam";
import { FIXTURE_KINDS, FIXTURES, GLOW_COLORS, GLOW_LEVELS, LAMP_COLORS, LAMP_GLOW_LEVELS, LUMEN, SUIT_LAMP_LEVEL, type Fixture, type FixtureKind } from "../../src/shared/fixtures";
import type { AssetDocument, LightHint, MeshData, Part } from "./mesh";
import type { Mat4, Vec3 } from "./types";

/** Each glow colour's catalogue levels: a lamp colour's glow level, or a glow colour's (a hue may glow at several). */
const GLOWS = new Map<string, number[]>();
for (const [hex, level] of [
  ...Object.entries(LAMP_COLORS).map(([key, hex]) => [hex, LAMP_GLOW_LEVELS[key as keyof typeof LAMP_COLORS]] as const),
  ...Object.entries(GLOW_COLORS).map(([key, hex]) => [hex, GLOW_LEVELS[key as keyof typeof GLOW_COLORS]] as const),
]) GLOWS.set(hex, [...GLOWS.get(hex) ?? [], level]);
/**
 * The light rule and the emission model on one part of `where`: a light is a catalogue lamp (of
 * `palette` where one is given) with nothing else of its light authored, in its kind's colour at its kind's face level; a
 * glow that lights nothing takes a catalogue colour at its catalogue level, or is a lamp's face whose light a bake
 * fits from it (`lampKindOf`: the station exterior). Throws on anything else; returns the part.
 */
export function cataloguedPart(part: Part, where: string, palette?: readonly FixtureKind[]): Part {
  if (part.paint.family !== "emissive") return part;
  const color = part.paint.color ?? "";
  if (part.paint.tint === "worn" && !part.light) {
    // A worn lamp shows the colour its wearer chose (a person's suit lamps), always at the suit lamp level.
    if (part.paint.level !== SUIT_LAMP_LEVEL) throw new Error(`${where}: ${part.name} is a worn lamp at ${part.paint.level}, not ${SUIT_LAMP_LEVEL}`);
    return part;
  }
  if (!part.light) {
    if (!palette && lampKindOf(part.paint)) return part;
    const levels = GLOWS.get(color);
    if (levels === undefined) throw new Error(`${where}: ${part.name} glows ${color}, no lamp or glow colour of src/shared/fixtures.ts`);
    if (!levels.includes(part.paint.level!)) throw new Error(`${where}: ${part.name} glows ${color} at ${part.paint.level}, not its catalogue level (${levels.join(", ")})`);
    return part;
  }
  const { kind } = part.light;
  if (!FIXTURES[kind]) throw new Error(`${where}: ${part.name} lights as ${kind}, no catalogue lamp kind`);
  if (palette && !palette.includes(kind)) throw new Error(`${where}: ${part.name} hangs a ${kind}, not in its palette (${palette.join(", ")})`);
  if (color !== LAMP_COLORS[FIXTURES[kind].color]) throw new Error(`${where}: ${part.name} is a ${kind} painted ${color}, not its kind's colour`);
  if (part.paint.level !== FIXTURES[kind].face) throw new Error(`${where}: ${part.name} is a ${kind} shown at ${part.paint.level}, not its kind's face ${FIXTURES[kind].face}`);
  return part;
}

/** The catalogue lamp whose glowing face `paint` is (its kind's colour at its kind's face level), or undefined: a lamp's face tells its kind. */
export function lampKindOf(paint: { color?: string; level?: number }): FixtureKind | undefined {
  return FIXTURE_KINDS.find(kind => paint.color === LAMP_COLORS[FIXTURES[kind].color] && paint.level === FIXTURES[kind].face);
}

/** Pieces smaller than this (m, their box's longest side) are gathered with their neighbours into one fixture. */
const SMALL = 0.4;
/** The largest a gathered fixture grows (m, longest side). */
const FIXTURE = 1.0;
/** A strip longer than this is lit as several segments, so each lights its own stretch of wall and floor (unless `whole`). */
const SEGMENT = 3;
/** How far a mounting surface may stand behind an emitter's face (m) and still hide that face. */
const MOUNT_REACH = 0.4;

type Tri = [Vec3, Vec3, Vec3];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
const point = (m: Mat4, p: Vec3): Vec3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
const direction = (m: Mat4, d: Vec3): Vec3 =>
  normalize([m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]);

/** The surfaces that can hide an emitter's face: every triangle of an asset that is not itself light. */
export class Occluders {
  private readonly nodes: Float32Array;
  private readonly links: Uint32Array;
  private readonly triangles: Float32Array;

  constructor(corners: Float32Array) {
    const { nodes, order } = buildBvh(corners);
    this.nodes = nodes;
    this.links = new Uint32Array(nodes.buffer);
    // Corners in leaf order, so a leaf's triangles are contiguous.
    this.triangles = new Float32Array(order.length * 9);
    order.forEach((t, i) => this.triangles.set(corners.subarray(t * 9, t * 9 + 9), i * 9));
  }

  /** Whether the ray from `o` along unit `d` meets any triangle, from either side, within `tMax`. */
  hits(o: Vec3, d: Vec3, tMax: number): boolean {
    return this.walk(o, d, tMax, true) < tMax;
  }

  /** How far the ray from `o` along unit `d` goes before it meets a triangle from either side; `tMax` if none within it. */
  nearest(o: Vec3, d: Vec3, tMax: number): number {
    return this.walk(o, d, tMax, false);
  }

  private walk(o: Vec3, d: Vec3, tMax: number, any: boolean): number {
    const n = this.nodes, links = this.links, tris = this.triangles;
    if (!n.length) return tMax;
    const inv = [1 / d[0], 1 / d[1], 1 / d[2]] as const;
    const stack = [0];
    let best = tMax;
    while (stack.length) {
      const i = stack.pop()! * 8;
      let near = 0, far = best;
      for (let a = 0; a < 3; a++) {
        const t0 = (n[i + a]! - o[a]!) * inv[a]!, t1 = (n[i + 4 + a]! - o[a]!) * inv[a]!;
        near = Math.max(near, Math.min(t0, t1));
        far = Math.min(far, Math.max(t0, t1));
      }
      if (near > far) continue;
      const link = links[i + 3]!, count = links[i + 7]!;
      if (!count) { stack.push(link, link + 1); continue; }
      for (let k = link; k < link + count; k++) {
        const t = k * 9;
        const v0: Vec3 = [tris[t]!, tris[t + 1]!, tris[t + 2]!];
        const e1 = sub([tris[t + 3]!, tris[t + 4]!, tris[t + 5]!], v0), e2 = sub([tris[t + 6]!, tris[t + 7]!, tris[t + 8]!], v0);
        const p = cross(d, e2), det = dot(e1, p);
        if (Math.abs(det) < 1e-12) continue;
        const s = sub(o, v0), u = dot(s, p) / det;
        if (u < 0 || u > 1) continue;
        const q = cross(s, e1), v = dot(d, q) / det;
        if (v < 0 || u + v > 1) continue;
        const hit = dot(e2, q) / det;
        if (hit > 1e-4 && hit < best) {
          if (any) return hit;
          best = hit;
        }
      }
    }
    return best;
  }
}

const LIGHT_FAMILIES: readonly string[] = ["emissive", "glass", "sunlight"];

/** A document's light-blocking surfaces in root space; null without illuminating fixtures or blocking surfaces. */
export function occludersOf(doc: AssetDocument, anchorWorld: (anchor: AssetDocument["anchors"][number]) => Mat4): Occluders | null {
  const children = doc.anchors.flatMap(anchor => (anchor.children ?? []).map(part => ({ part, matrices: [anchorWorld(anchor)] })));
  const placed = [...doc.parts.map(part => ({ part, matrices: part.instances ?? [null] })), ...children];
  if (doc.skeleton || !placed.some(({ part }) => part.paint.family === "emissive" && part.light)) return null;
  const corners: number[] = [];
  for (const { part, matrices } of placed) {
    if (LIGHT_FAMILIES.includes(part.paint.family)) continue;
    const { positions, indices } = part.mesh;
    for (const m of matrices) for (const v of indices) {
      const p: Vec3 = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
      corners.push(...(m ? point(m as Mat4, p) : p));
    }
  }
  return corners.length ? new Occluders(new Float32Array(corners)) : null;
}

/** The mesh's triangles grouped into connected pieces (corners welded at a millimetre). */
function pieces(mesh: MeshData): Tri[][] {
  const { positions, indices } = mesh;
  const weld = new Map<string, number>();
  const id = new Int32Array(positions.length / 3);
  for (let v = 0; v < id.length; v++) {
    const key = `${Math.round(positions[v * 3]! * 1000)},${Math.round(positions[v * 3 + 1]! * 1000)},${Math.round(positions[v * 3 + 2]! * 1000)}`;
    let w = weld.get(key);
    if (w === undefined) weld.set(key, (w = weld.size));
    id[v] = w;
  }
  const parent = Array.from({ length: weld.size }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(id[indices[t]!]!);
    for (const k of [1, 2]) { const b = find(id[indices[t + k]!]!); if (b !== a) parent[b] = a; }
  }
  const groups = new Map<number, Tri[]>();
  for (let t = 0; t < indices.length; t += 3) {
    const corner = (k: number): Vec3 => { const v = indices[t + k]!; return [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!]; };
    const root = find(id[indices[t]!]!);
    const list = groups.get(root) ?? [];
    list.push([corner(0), corner(1), corner(2)]);
    groups.set(root, list);
  }
  return [...groups.values()];
}

function box(tris: readonly Tri[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const tri of tris) for (const p of tri) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a]!, p[a]!); max[a] = Math.max(max[a]!, p[a]!); }
  return { min, max };
}
const longest = (b: { min: Vec3; max: Vec3 }) => Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);

/** Large pieces stand alone; small ones join the nearest fixture they fit in, so a bank of slots is one light. */
function fixtures(mesh: MeshData): Tri[][] {
  const out: Tri[][] = [];
  const gathered: { tris: Tri[]; bounds: { min: Vec3; max: Vec3 } }[] = [];
  for (const piece of pieces(mesh)) {
    const bounds = box(piece);
    if (longest(bounds) > SMALL) { out.push(piece); continue; }
    const home = gathered.find(g => longest({
      min: [0, 1, 2].map(a => Math.min(g.bounds.min[a]!, bounds.min[a]!)) as Vec3,
      max: [0, 1, 2].map(a => Math.max(g.bounds.max[a]!, bounds.max[a]!)) as Vec3,
    }) <= FIXTURE);
    if (!home) { gathered.push({ tris: [...piece], bounds }); continue; }
    home.tris.push(...piece);
    for (let a = 0; a < 3; a++) {
      home.bounds.min[a] = Math.min(home.bounds.min[a]!, bounds.min[a]!);
      home.bounds.max[a] = Math.max(home.bounds.max[a]!, bounds.max[a]!);
    }
  }
  return [...out, ...gathered.map(g => g.tris)];
}

/** Eigenvectors of a symmetric 3×3 (Jacobi rotations), as unit columns. */
function principalAxes(c: number[][]): Vec3[] {
  const a = c.map(row => [...row]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    let off = 0;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      off += Math.abs(a[p]![q]!);
      if (Math.abs(a[p]![q]!) < 1e-14) continue;
      const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) {
        const akp = a[k]![p]!, akq = a[k]![q]!;
        a[k]![p] = cs * akp - sn * akq; a[k]![q] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p]![k]!, aqk = a[q]![k]!;
        a[p]![k] = cs * apk - sn * aqk; a[q]![k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k]![p]!, vkq = v[k]![q]!;
        v[k]![p] = cs * vkp - sn * vkq; v[k]![q] = sn * vkp + cs * vkq;
      }
    }
    if (off < 1e-12) break;
  }
  return [0, 1, 2].map(k => normalize([v[0]![k]!, v[1]![k]!, v[2]![k]!]));
}

/**
 * How much a beam of `focus` raises its axis's light: what the lamp's face sends through its cone (its cosine, widened
 * by `wrap`) over the beam's own share of the cone, so a focus moves a lamp's light toward its axis and never adds to it.
 */
function beamGain(cone: number, focus: number, wrap: number): number {
  const STEPS = 256;
  let face = 0, beam = 0;
  for (let i = 0; i < STEPS; i++) {
    const c = 1 - ((i + 0.5) / STEPS) * (1 - cone);
    face += Math.max(0, Math.min(1, (c + wrap) / (1 + wrap))) * beamPattern(c, cone, 0);
    beam += beamPattern(c, cone, focus);
  }
  return face / beam;
}

/**
 * The lights of one catalogue lamp's emissive mesh (its own space). Its kind (src/shared/fixtures.ts) gives each fixture
 * (each gathered glowing piece) its lumens, or a strip its lumens a metre, whatever the face's area, and its beam.
 * `toRoot` places it where `occluders` were gathered (identity for the asset's own parts, the anchor's matrix for an
 * anchor's, the first matrix for an instanced part's).
 */
export function emitterLights(mesh: MeshData, hint: LightHint, toRoot: Mat4 | null, occluders: Occluders | null): PackLight[] {
  const lights: PackLight[] = [];
  const fixture: Fixture = FIXTURES[hint.kind];
  const omni = fixture.beam === "omni", whole = fixture.strip === "whole";
  const beamed = typeof fixture.beam === "object" ? fixture.beam : undefined, coneDegrees = beamed?.cone;
  for (const tris of fixtures(mesh)) {
    // Area-weighted spread of the corners: its axes are the emitter's length, width and depth.
    let area = 0;
    const mean: Vec3 = [0, 0, 0];
    const faces = tris.map(([a, b, c]) => {
      const n = cross(sub(b, a), sub(c, a)), twice = length(n);
      area += twice / 2;
      for (const p of [a, b, c]) for (let k = 0; k < 3; k++) mean[k] = mean[k]! + p[k]! * twice / 6;
      return { normal: scale(n, 1 / (twice || 1)), area: twice / 2 };
    });
    if (area < 1e-6) continue;
    for (let k = 0; k < 3; k++) mean[k] = mean[k]! / area;
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    tris.forEach((tri, t) => {
      for (const p of tri) {
        const d = sub(p, mean);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i]![j] = cov[i]![j]! + d[i]! * d[j]! * faces[t]!.area;
      }
    });
    const axes = principalAxes(cov).map(axis => {
      let lo = Infinity, hi = -Infinity;
      for (const tri of tris) for (const p of tri) { const s = dot(p, axis); lo = Math.min(lo, s); hi = Math.max(hi, s); }
      return { axis, lo, hi, extent: hi - lo };
    }).sort((a, b) => b.extent - a.extent);
    const [e1, e2, e3] = axes as [typeof axes[0], typeof axes[0], typeof axes[0]];
    const centre = add(add(scale(e1.axis, (e1.lo + e1.hi) / 2), scale(e2.axis, (e2.lo + e2.hi) / 2)), scale(e3.axis, (e3.lo + e3.hi) / 2));
    const strip = e1.extent > 2.5 * e2.extent && e1.extent > 0.3;
    const flat = !strip && e2.extent > 2.5 * e3.extent;
    // The faces to test: a strip's four sides, a disc's two, a compact lens's six.
    const tested = strip ? [e2, e3] : flat ? [e3] : [e1, e2, e3];
    let facing: Vec3 = [0, 0, 0], open = 0, sideways = 0, allOpen = true;
    const candidates = tested.flatMap(e => [1, -1].map(sign => {
      const d = scale(e.axis, sign);
      const others = axes.filter(o => o !== e);
      const base = add(centre, scale(d, e.extent / 2 + 0.01));
      const samples = [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].map(([s, t]) =>
        add(add(base, scale(others[0]!.axis, s! * others[0]!.extent)), scale(others[1]!.axis, t! * others[1]!.extent)));
      // Each sample's way out to what stands in front of it, up to MOUNT_REACH: the mounting is the nearest.
      const reaches = occluders && toRoot ? samples.map(p => occluders.nearest(point(toRoot, p), direction(toRoot, d), MOUNT_REACH)) : samples.map(() => MOUNT_REACH);
      const blocked = reaches.filter(r => r < MOUNT_REACH).length / samples.length;
      const clear = reaches.reduce((sum, r) => sum + r, 0) / samples.length;
      const shown = faces.reduce((sum, f) => sum + f.area * Math.max(dot(f.normal, d), 0), 0);
      return { d, blocked, clear, shown };
    }));
    let lit = candidates.filter(c => c.blocked < 0.5);
    if (!lit.length) {
      // Something stands before every face (a prop, another fitting): the face it stands furthest from is the open one,
      // and a beamed lamp's light leaving into what stands there is a fitting placed in another's way.
      const best = candidates.reduce((most, c) => (c.clear > most.clear ? c : most));
      if (coneDegrees !== undefined && toRoot)
        throw new Error(`a ${hint.kind} at ${point(toRoot, centre).map(v => v.toFixed(2)).join(", ")} shines into something ${best.clear.toFixed(2)} m before its face`);
      lit = [best];
    }
    allOpen = lit.length === candidates.length;
    for (const c of lit) facing = add(facing, scale(c.d, c.shown));
    if (omni || allOpen || length(facing) < 1e-6) facing = [0, 0, 0];
    else {
      facing = normalize(facing);
      // Light leaving through the faces beside the main one reaches past the hemisphere.
      for (const c of lit) { const along = dot(c.d, facing); open += c.shown * Math.max(along, 0); sideways += c.shown * (1 - Math.abs(along)); }
    }
    const wrap = open > 0 ? Math.min(1, sideways / open) : 1;
    const cone = coneDegrees !== undefined ? Math.cos((coneDegrees * Math.PI) / 180) : undefined;
    // A face open all round has no axis to gather its light about: its beam stays even.
    const aimed = length(facing) > 0;
    const beam = cone !== undefined ? { cone, focus: aimed ? beamed!.focus : 0, gain: aimed ? beamGain(cone, beamed!.focus, wrap) : 1 } : undefined;
    if (strip) {
      const count = whole ? 1 : Math.ceil(e1.extent / SEGMENT), piece = e1.extent / count;
      const radius = Math.max(e2.extent / 2, 0.02);
      const power = (fixture.strip ? fixture.lumens * piece : fixture.lumens / count) * LUMEN;
      for (let k = 0; k < count; k++) {
        const at = add(centre, scale(e1.axis, -e1.extent / 2 + (k + 0.5) * piece));
        lights.push(light(at, scale(e1.axis, Math.max(piece / 2 - radius, 0)), radius, facing, wrap, beam, power));
      }
    } else {
      const radius = Math.max(flat ? Math.sqrt(e1.extent * e2.extent) / 2 : e1.extent / 2, 0.02);
      const power = (fixture.strip ? fixture.lumens * e1.extent : fixture.lumens) * LUMEN;
      lights.push(light(centre, [0, 0, 0], radius, facing, wrap, beam, power));
    }
  }
  return lights;
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;
function light(position: Vec3, axis: Vec3, radius: number, normal: Vec3, wrap: number, beam: { cone: number; focus: number; gain: number } | undefined, power: number): PackLight {
  return {
    position: position.map(round) as Vec3, axis: axis.map(round) as Vec3, radius: round(radius), normal: normal.map(round) as Vec3,
    wrap: round(wrap), ...(beam ? { cone: round(beam.cone), focus: beam.focus } : {}), power: round(power * (beam?.gain ?? 1)),
  };
}
