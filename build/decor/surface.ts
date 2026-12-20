// The decor presets' shared surface tools: a quad grid of points with normals from the grid itself, tubes swept along a
// path with a radius that can swell and pinch along it (wicker rounds, braided rag, a rolled rim), flat panels of
// painted cells (a canvas, a print, a woven runner), foliage leaves, and paint mixes from the palette ramps (
// "Palette": colour only from look.ts PALETTE).
import type { Manifold } from "manifold-3d";
import { concat, type MeshData, type Part } from "../core/mesh";
import { revolve } from "../core/shapes";
import type { Vec3 } from "../core/types";
import { meshPart, tone } from "../core/paint";
import { painted, shipPaint } from "../ship/parts";
import type { PaletteClass } from "../../src/shared/look";

/** Genuine small wooden pieces: the wood finish in their own palette colour (value UVs from `merge`). */
export function woodPart(name: string, mesh: MeshData, color: string): Part {
  return meshPart(name, mesh, { family: "trim", recipe: "wood", tint: "colour", color });
}

/** Small genuine metal fittings: the ships' painted chrome or brass, valued down the ship's span. */
export function metalPart(name: string, mesh: MeshData, swatch: "brass" | "chrome" = "brass", occludes = true): Part {
  return { ...meshPart(name, painted(mesh, { swatch }), shipPaint({ swatch }), occludes), uvs: "value" };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A hash of an integer cell to [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise in [0, 1) at (x, y), cells one unit wide. */
export function noise2(x: number, y: number, seed = 0): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed), c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Revolves a closed (radius, height) profile about +y, whichever way round it was drawn. */
export function lathe(profile: readonly [number, number][], segments: number): Manifold {
  let area = 0;
  for (let k = 0; k < profile.length; k++) {
    const [x0, y0] = profile[k]!, [x1, y1] = profile[(k + 1) % profile.length]!;
    area += x0 * y1 - x1 * y0;
  }
  return revolve(area < 0 ? [...profile].reverse() : [...profile], segments);
}

/**
 * A flat panel `w` × `h` in the xy plane at depth `z`, facing +z, centred on the origin, cut into `cols` × `rows` cells,
 * each painted `paint(u, v)` (u, v in [0, 1] at the cell's middle, v up), or left out where it gives null (a shape
 * other than a rectangle): one mesh per colour.
 */
export function mosaic(w: number, h: number, cols: number, rows: number, z: number, paint: (u: number, v: number) => string | null): [string, MeshData][] {
  const cells = new Map<string, number[]>();
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const color = paint((i + 0.5) / cols, (j + 0.5) / rows);
      if (color === null) continue;
      const list = cells.get(color) ?? [];
      list.push(i, j);
      cells.set(color, list);
    }
  return [...cells].map(([color, list]) => {
    const count = list.length / 2, positions = new Float32Array(count * 12), normals = new Float32Array(count * 12), indices = new Uint32Array(count * 6);
    for (let k = 0; k < count; k++) {
      const x0 = -w / 2 + (list[k * 2]! * w) / cols, y0 = -h / 2 + (list[k * 2 + 1]! * h) / rows, x1 = x0 + w / cols, y1 = y0 + h / rows;
      positions.set([x0, y0, z, x1, y0, z, x0, y1, z, x1, y1, z], k * 12);
      for (let v = 0; v < 4; v++) normals.set([0, 0, 1], k * 12 + v * 3);
      indices.set([k * 4, k * 4 + 1, k * 4 + 3, k * 4, k * 4 + 3, k * 4 + 2], k * 6);
    }
    return [color, { positions, normals, indices }];
  });
}

/** A foliage mesh under construction: leaves pushed as fans, with the foliage ramp's UVs (station/foliage.ts paintedFoliage). */
export interface Leaves { positions: number[]; normals: number[]; uvs: number[]; indices: number[] }
export const leaves = (): Leaves => ({ positions: [], normals: [], uvs: [], indices: [] });
/** The foliage ramp's rows painted light uses (station/foliage.ts FOLIAGE_ROWS): undersides dark, tops light. */
const ROWS = [0.12, 0.92] as const;
/**
 * A leaf as a fan round `centre` through `outline` (points in order round it), its middle raised `fold` along `normal`
 * (a midrib), painted by how squarely it faces up and its height over `base` across `rise` metres; `shade` its ramp column.
 */
export function leafFan(out: Leaves, centre: Vec3, outline: readonly Vec3[], normal: Vec3, fold: number, shade: number, base: number, rise: number) {
  const first = out.positions.length / 3, n = normalize(normal);
  const height = (p: Vec3) => Math.min(1, Math.max(0, (p[1] - base) / rise)), facing = 0.5 + 0.5 * n[1];
  const row = (p: Vec3) => ROWS[0] + (ROWS[1] - ROWS[0]) * Math.min(1, 0.3 * height(p) + 0.7 * facing * facing);
  const middle: Vec3 = [centre[0] + n[0] * fold, centre[1] + n[1] * fold, centre[2] + n[2] * fold];
  for (const p of [middle, ...outline]) {
    out.positions.push(...p);
    out.normals.push(...n);
    out.uvs.push(shade, row(p));
  }
  for (let k = 0; k < outline.length; k++) out.indices.push(first, first + 1 + k, first + 1 + ((k + 1) % outline.length));
}
export function leafMesh(out: Leaves): MeshData {
  return {
    positions: new Float32Array(out.positions), normals: new Float32Array(out.normals),
    uvs: new Float32Array(out.uvs), indices: new Uint32Array(out.indices),
  };
}

/**
 * A quad grid over `rows` × `cols` points (`rows[i][j]`), its normals from the grid's own differences, turned toward
 * `outward(i, j)`, and its triangles wound to face them. `wrap` closes the grid across its columns (a tube's round).
 */
export function gridMesh(points: readonly (readonly Vec3[])[], outward: (i: number, j: number) => Vec3, wrap = false): MeshData {
  const rows = points.length, cols = points[0]!.length;
  const positions = new Float32Array(rows * cols * 3), normals = new Float32Array(rows * cols * 3);
  const at = (i: number, j: number) => points[Math.max(0, Math.min(rows - 1, i))]![wrap ? (j + cols) % cols : Math.max(0, Math.min(cols - 1, j))]!;
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const p = points[i]![j]!, k = (i * cols + j) * 3;
      let n = normalize(cross(sub(at(i + 1, j), at(i - 1, j)), sub(at(i, j + 1), at(i, j - 1))));
      if (!Number.isFinite(n[0]) || (n[0] === 0 && n[1] === 0 && n[2] === 0)) n = normalize(outward(i, j));
      if (dot(n, outward(i, j)) < 0) n = [-n[0], -n[1], -n[2]];
      positions.set(p, k);
      normals.set(n, k);
    }
  const indices: number[] = [];
  const spans = wrap ? cols : cols - 1;
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < spans; j++) {
      const a = i * cols + j, b = i * cols + ((j + 1) % cols), c = (i + 1) * cols + j, d = (i + 1) * cols + ((j + 1) % cols);
      const pa = points[i]![j]!, face = cross(sub(points[i + 1]![j]!, pa), sub(points[i]![(j + 1) % cols]!, pa));
      const n: Vec3 = [normals[a * 3]!, normals[a * 3 + 1]!, normals[a * 3 + 2]!];
      if (dot(face, n) >= 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  return { positions, normals, indices: new Uint32Array(indices) };
}

/** A point along a path: where it is, the way it runs, and the side its cross-section's x points to. */
export interface PathPoint { at: Vec3; tangent: Vec3; side: Vec3 }

/**
 * A tube along `path` (each point's cross-section in the plane of its `side` and the up of `side` × tangent), its
 * section `profile` (x along the side, y up the section) scaled at each point by `swell(i, j)`. `closed` joins the
 * last point to the first; an open tube's ends taper shut over `taper` points.
 */
export function tube(path: readonly PathPoint[], profile: readonly [number, number][], swell: (i: number, j: number) => number, closed: boolean, taper = 2): MeshData {
  const count = closed ? path.length + 1 : path.length;
  const points: Vec3[][] = [], centres: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const k = i % path.length, { at, tangent, side } = path[k]!;
    const up = normalize(cross(side, tangent));
    const end = closed ? 1 : Math.min(1, (Math.min(i, count - 1 - i) + 0.35) / (taper + 0.35));
    points.push(profile.map(([x, y], j) => {
      const s = swell(k, j) * end;
      return [at[0] + side[0] * x * s + up[0] * y * s, at[1] + side[1] * x * s + up[1] * y * s, at[2] + side[2] * x * s + up[2] * y * s];
    }));
    centres.push(at);
  }
  return gridMesh(points, (i, j) => sub(points[i]![j]!, centres[i]!), true);
}

/** A round section of `sides` points about the origin, radius `r` (x side, y up), starting on the side. */
export const roundSection = (r: number, sides: number): [number, number][] =>
  Array.from({ length: sides }, (_, j) => [r * Math.cos((2 * Math.PI * j) / sides), r * Math.sin((2 * Math.PI * j) / sides)]);

/** Palette ramp `a` at `ta` mixed `f` of the way to ramp `b` at `tb`, in sRGB like tone. */
export function mix(a: PaletteClass, ta: number, b: PaletteClass, tb: number, f: number): string {
  return mixHex(tone(a, ta), tone(b, tb), f);
}
export function mixHex(a: string, b: string, f: number): string {
  const hex = (value: string) => [1, 3, 5].map(i => Number.parseInt(value.slice(i, i + 2), 16));
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, c) => Math.round(v + (y[c]! - v) * f).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** Meshes gathered by key (one paint each), concatenated per key. */
export class Buckets {
  private readonly meshes = new Map<string, MeshData[]>();
  add(key: string, mesh: MeshData) {
    const list = this.meshes.get(key);
    if (list) list.push(mesh);
    else this.meshes.set(key, [mesh]);
  }
  entries(label: string): [string, MeshData][] {
    return [...this.meshes].map(([key, list]) => [key, concat(list, `${label}:${key}`)]);
  }
}
