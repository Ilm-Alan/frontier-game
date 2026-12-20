import type { MeshData, Part } from "./mesh";
import { transform } from "./mesh";
import type { Vec3 } from "./types";
import type { ParametricSurface } from "./surface";

export interface LatticeBounds { min: Readonly<Vec3>; max: Readonly<Vec3> }
type Axis = 0 | 1 | 2;

/** Bounds in the common model space, including panels, inserts and any other geometry being deformed. */
export function latticeBounds(geometry: readonly { positions: ArrayLike<number> }[]): LatticeBounds {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const mesh of geometry) for (let v = 0; v < mesh.positions.length; v++) {
    const axis = v % 3 as Axis, value = mesh.positions[v]!;
    min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
  }
  return { min, max };
}

/** Tensor-product Bernstein FFD. Controls are absolute model-space points, indexed X fastest, then Y, then Z.
 * Apply one cage after composing the entire model, before baking. Outside the bounds the polynomial extrapolates;
 * it is deliberately not clamped (clamping makes a crease at the cage boundary). Keep the whole model inside.
 */
export class Lattice {
  readonly controls: Float64Array;
  readonly bounds: LatticeBounds;
  readonly dimensions: Readonly<Vec3>;
  private readonly rest: Float64Array;
  private readonly span: Vec3;
  private readonly basis: Float64Array[];
  private readonly derivative: Float64Array[];
  private readonly lower: Float64Array[];

  constructor(bounds: LatticeBounds, dimensions: Readonly<Vec3> = [4, 4, 4]) {
    if (!dimensions.every(n => Number.isInteger(n) && n >= 2 && n <= 12)) throw new Error("Lattice dimensions must be integers 2..12");
    this.bounds = { min: [...bounds.min], max: [...bounds.max] };
    this.dimensions = [...dimensions];
    this.span = [0, 1, 2].map(a => bounds.max[a]! - bounds.min[a]!) as Vec3;
    if (!this.span.every(n => Number.isFinite(n) && n > 0) || !bounds.min.every(Number.isFinite)) throw new Error("Lattice needs finite, nonzero bounds on every axis");
    this.controls = new Float64Array(dimensions[0] * dimensions[1] * dimensions[2] * 3);
    for (let k = 0; k < dimensions[2]; k++) for (let j = 0; j < dimensions[1]; j++) for (let i = 0; i < dimensions[0]; i++) {
      const at = this.index(i, j, k), ijk = [i, j, k];
      for (let a = 0; a < 3; a++) this.controls[at + a] = bounds.min[a]! + this.span[a]! * ijk[a]! / (dimensions[a]! - 1);
    }
    this.rest = this.controls.slice();
    this.basis = dimensions.map(n => new Float64Array(n));
    this.derivative = dimensions.map(n => new Float64Array(n));
    this.lower = dimensions.map(n => new Float64Array(n));
  }

  index(i: number, j: number, k: number): number {
    return (i + this.dimensions[0] * (j + this.dimensions[1] * k)) * 3;
  }

  private bernstein(t: number, degree: number, out: Float64Array): void {
    out.fill(0); out[0] = 1;
    for (let n = 1; n <= degree; n++) {
      for (let i = n; i >= 0; i--) out[i] = (i < n ? out[i]! * (1 - t) : 0) + (i ? out[i - 1]! * t : 0);
    }
  }

  /** Writes position and optional row-major d(position)/d(input); no per-vertex allocation. */
  sample(x: number, y: number, z: number, out: { [n: number]: number }, jacobian?: Float64Array): void {
    for (let a = 0; a < 3; a++) {
      const t = ((a === 0 ? x : a === 1 ? y : z) - this.bounds.min[a]!) / this.span[a]!;
      const degree = this.dimensions[a]! - 1, b = this.basis[a]!, d = this.derivative[a]!, low = this.lower[a]!;
      this.bernstein(t, degree, b);
      if (jacobian) {
        this.bernstein(t, degree - 1, low);
        for (let i = 0; i <= degree; i++) d[i] = degree * ((i ? low[i - 1]! : 0) - (i < degree ? low[i]! : 0)) / this.span[a]!;
      }
    }
    out[0] = x; out[1] = y; out[2] = z;
    if (jacobian) { jacobian.fill(0); jacobian[0] = jacobian[4] = jacobian[8] = 1; }
    const [bx, by, bz] = this.basis, [dx, dy, dz] = this.derivative;
    for (let k = 0; k < this.dimensions[2]; k++) for (let j = 0; j < this.dimensions[1]; j++) for (let i = 0; i < this.dimensions[0]; i++) {
      const at = this.index(i, j, k), weight = bx![i]! * by![j]! * bz![k]!;
      const wx = jacobian ? dx![i]! * by![j]! * bz![k]! : 0;
      const wy = jacobian ? bx![i]! * dy![j]! * bz![k]! : 0;
      const wz = jacobian ? bx![i]! * by![j]! * dz![k]! : 0;
      for (let a = 0; a < 3; a++) {
        const delta = this.controls[at + a]! - this.rest[at + a]!;
        out[a] = out[a]! + weight * delta;
        if (jacobian) {
          jacobian[a * 3] = jacobian[a * 3]! + wx * delta;
          jacobian[a * 3 + 1] = jacobian[a * 3 + 1]! + wy * delta;
          jacobian[a * 3 + 2] = jacobian[a * 3 + 2]! + wz * delta;
        }
      }
    }
  }

  map(point: Readonly<Vec3>): Vec3 {
    const out: Vec3 = [0, 0, 0]; this.sample(point[0], point[1], point[2], out); return out;
  }

  /** Suitable for Manifold.warp; warp preserves Manifold's face/material provenance. */
  readonly warp = (point: Vec3): void => { this.sample(point[0], point[1], point[2], point); };

  /** Surface parameters remain unchanged; all seated offsets follow exactly the same spatial deformation. */
  surface(surface: ParametricSurface): ParametricSurface {
    return { ...surface, at: (u, v, offset) => this.map(surface.at(u, v, offset)) };
  }

  /** Preserves topology, vertex splits (creases), UVs, materials, joints and weights. Drops space-dependent baked AO.
   * The inverse-transpose Jacobian transports each authored normal independently, never welding hard edges.
   * A folded/singular cage is rejected rather than silently producing inverted geometry.
   */
  deformGeometry<T extends { positions: Float32Array<ArrayBuffer>; normals?: Float32Array<ArrayBuffer>; occlusion?: Uint32Array<ArrayBuffer> }>(geometry: T): T {
    const positions = new Float32Array(geometry.positions.length);
    const normals = geometry.normals ? new Float32Array(geometry.normals.length) : undefined;
    const out = new Float64Array(3), J = new Float64Array(9);
    for (let v = 0; v < positions.length; v += 3) {
      this.sample(geometry.positions[v]!, geometry.positions[v + 1]!, geometry.positions[v + 2]!, out, J);
      const a = J[0]!, b = J[1]!, c = J[2]!, d = J[3]!, e = J[4]!, f = J[5]!, g = J[6]!, h = J[7]!, i = J[8]!;
      const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
      const det = a * A + b * B + c * C;
      if (!(det > 1e-10)) throw new Error(`Lattice folds or collapses at vertex ${v / 3}`);
      positions[v] = out[0]!; positions[v + 1] = out[1]!; positions[v + 2] = out[2]!;
      if (normals && geometry.normals) {
        const nx = geometry.normals[v]!, ny = geometry.normals[v + 1]!, nz = geometry.normals[v + 2]!;
        const tx = A * nx + B * ny + C * nz;
        const ty = (c * h - b * i) * nx + (a * i - c * g) * ny + (b * g - a * h) * nz;
        const tz = (b * f - c * e) * nx + (c * d - a * f) * ny + (a * e - b * d) * nz;
        const length = Math.hypot(tx, ty, tz) || 1;
        normals[v] = tx / length; normals[v + 1] = ty / length; normals[v + 2] = tz / length;
      }
    }
    const { occlusion: _baked, ...rest } = geometry;
    return { ...rest, positions, ...(normals ? { normals } : {}) } as T;
  }

  deformMesh<T extends MeshData>(mesh: T): T { return this.deformGeometry(mesh); }

  /** Bake instances into common model space before the nonlinear move; paints and all other part metadata survive. */
  deformParts(parts: readonly Part[]): Part[] {
    return parts.flatMap(part => {
      const { instances, ...base } = part;
      return instances ? instances.map((matrix, i) => ({ ...base, name: `${part.name}:${i}`, mesh: this.deformMesh(transform(part.mesh, matrix)) }))
        : [{ ...base, mesh: this.deformMesh(part.mesh) }];
    });
  }

  private edit(move: (point: Vec3, rest: Vec3) => Vec3): this {
    for (let at = 0; at < this.controls.length; at += 3) {
      const q = move([this.controls[at]!, this.controls[at + 1]!, this.controls[at + 2]!], [this.rest[at]!, this.rest[at + 1]!, this.rest[at + 2]!]);
      this.controls.set(q, at);
    }
    return this;
  }

  /** Smooth control-layer slab in normalized rest coordinates; scales around the bounds centre.
   * The polynomial cage smooths layer edits spatially; a slab narrower than the layer spacing needs a denser cage.
   */
  scaleSlab(axis: Axis, low: number, high: number, scale: Readonly<Vec3>): this {
    if (!(low >= 0 && high <= 1 && low < high) || !scale.every(n => Number.isFinite(n) && n > 0)) throw new Error("Invalid lattice slab or scale");
    return this.edit((p, rest) => {
      const t = (rest[axis] - this.bounds.min[axis]) / this.span[axis];
      const s = Math.max(0, Math.min(1, Math.min(t - low, high - t) / Math.min((high - low) / 4, 1 / (this.dimensions[axis] - 1))));
      const weight = s * s * (3 - 2 * s);
      return p.map((v, a) => {
        const centre = (this.bounds.min[a]! + this.bounds.max[a]!) / 2;
        return centre + (v - centre) * (1 + (scale[a]! - 1) * weight);
      }) as Vec3;
    });
  }

  /** Linearly scale the two perpendicular axes along the selected normalized rest axis. */
  taper(axis: Axis, lowScale: number, highScale: number): this {
    if (![lowScale, highScale].every(n => Number.isFinite(n) && n > 0)) throw new Error("Taper scales must be positive");
    return this.edit((p, rest) => {
      const t = (rest[axis] - this.bounds.min[axis]) / this.span[axis], scale = lowScale + (highScale - lowScale) * t;
      return p.map((v, a) => a === axis ? v : (this.bounds.min[a]! + this.bounds.max[a]!) / 2 + (v - (this.bounds.min[a]! + this.bounds.max[a]!) / 2) * scale) as Vec3;
    });
  }

  /** Move control layers toward a sphere (0 unchanged, 1 spherical controls), centred in the bounds. */
  bulge(amount: number, radius = Math.max(...this.span) / 2): this {
    if (!(amount >= 0 && amount <= 1 && radius > 0 && Number.isFinite(radius))) throw new Error("Bulge needs amount 0..1 and a positive radius");
    return this.edit(p => {
      const delta = p.map((v, a) => v - (this.bounds.min[a]! + this.bounds.max[a]!) / 2) as Vec3;
      const length = Math.hypot(...delta);
      if (!length) return p;
      return p.map((v, a) => v + delta[a]! * (radius / length - 1) * amount) as Vec3;
    });
  }
}
