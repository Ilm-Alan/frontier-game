// Camera obstruction, and what a pointer is on, come from packed drawing triangles, never light/shadow BVHs or authored
// collision proxies.
import type { CameraObstruction } from "../shared/camera";
import { buildBvh, type Bvh } from "./bvh";
import type { Vec3 } from "./math";
import type { Pack } from "./pack";
import { CLUSTER_WORDS, type PackMesh } from "./pack-format";
import type { Instance } from "./world";

/** Metres of numerical tolerance, not a camera radius or an obstruction thickness. */
const EPSILON = 1e-5;
const BARYCENTRIC_EPSILON = 1e-7;

interface Surface extends Bvh {
  readonly links: Uint32Array;
  readonly triangles: Float32Array;
}
interface Placement {
  readonly instance: Instance;
  readonly surface: Surface;
  readonly inverse: Float64Array;
  /** Same min.xyz, unused, max.xyz layout as a BVH node; doubles preserve transformed bounds. */
  readonly bounds: Float64Array;
  epsilon: number;
  index: number;
}

function surfaceOf(pack: Pack, mesh: PackMesh): Surface {
  const triangles = new Float32Array(mesh.triangleCount * 9);
  let at = 0;
  for (let c = mesh.clusterOffset; c < mesh.clusterOffset + mesh.clusterCount; c++) {
    const offset = c * CLUSTER_WORDS, vertices = pack.clusters[offset + 5]!, first = pack.clusters[offset + 6]!;
    const count = (pack.clusters[offset + 7]! >>> 8) & 255;
    for (let t = first; t < first + count; t++) {
      const triangle = pack.clusterTriangles[t]!;
      for (let corner = 0; corner < 3; corner++) {
        const vertex = pack.clusterVertices[vertices + ((triangle >>> (corner * 8)) & 255)]! * 3;
        triangles[at++] = pack.positions[vertex]!;
        triangles[at++] = pack.positions[vertex + 1]!;
        triangles[at++] = pack.positions[vertex + 2]!;
      }
    }
  }
  const bvh = buildBvh(triangles);
  return { ...bvh, links: new Uint32Array(bvh.nodes.buffer), triangles };
}

function meetsBounds(origin: Readonly<Vec3>, direction: Readonly<Vec3>, bounds: Float32Array | Float64Array,
  offset: number, epsilon: number, endEpsilon: number): boolean {
  let near = -endEpsilon, far = 1 + endEpsilon;
  for (let axis = 0; axis < 3; axis++) {
    const lo = bounds[offset + axis]! - epsilon, hi = bounds[offset + 4 + axis]! + epsilon;
    const o = origin[axis]!, d = direction[axis]!;
    // Avoid 0 × Infinity/NaN for rays parallel to a face, including rays exactly on its bounds.
    if (d === 0) { if (o < lo || o > hi) return false; }
    else {
      const a = (lo - o) / d, b = (hi - o) / d;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
      if (near > far) return false;
    }
  }
  return true;
}

/** Clips a coplanar segment against the triangle's three projected half planes, including zero-length segments: where it enters (0–1), or −1. */
function coplanarHit(triangles: Float32Array, t: number, origin: Readonly<Vec3>, direction: Readonly<Vec3>,
  nx: number, ny: number, nz: number, epsilon: number, endEpsilon: number): number {
  const distance = nx * (origin[0] - triangles[t]!) + ny * (origin[1] - triangles[t + 1]!) + nz * (origin[2] - triangles[t + 2]!);
  const normalSquared = nx * nx + ny * ny + nz * nz;
  if (!normalSquared || distance * distance > epsilon * epsilon * normalSquared) return -1;
  const drop = Math.abs(nx) > Math.abs(ny) ? (Math.abs(nx) > Math.abs(nz) ? 0 : 2) : (Math.abs(ny) > Math.abs(nz) ? 1 : 2);
  const x = (drop + 1) % 3, y = (drop + 2) % 3;
  const ax = triangles[t + x]!, ay = triangles[t + y]!;
  const bx = triangles[t + 3 + x]!, by = triangles[t + 3 + y]!;
  const cx = triangles[t + 6 + x]!, cy = triangles[t + 6 + y]!;
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const sign = area < 0 ? -1 : 1, tolerance = Math.abs(area) * BARYCENTRIC_EPSILON;
  let near = -endEpsilon, far = 1 + endEpsilon;
  for (let edge = 0; edge < 3; edge++) {
    const a = t + edge * 3, b = t + ((edge + 1) % 3) * 3;
    const ex = triangles[b + x]! - triangles[a + x]!, ey = triangles[b + y]! - triangles[a + y]!;
    const start = sign * (ex * (origin[y]! - triangles[a + y]!) - ey * (origin[x]! - triangles[a + x]!));
    const rate = sign * (ex * direction[y]! - ey * direction[x]!);
    if (rate === 0) { if (start < -tolerance) return -1; }
    else {
      const hit = (-tolerance - start) / rate;
      if (rate > 0) near = Math.max(near, hit);
      else far = Math.min(far, hit);
      if (near > far) return -1;
    }
  }
  return Math.max(near, 0);
}

/** Where the segment `origin`→`origin + direction` meets the triangle (0–1 along it), or −1. */
function meetsTriangle(triangles: Float32Array, t: number, origin: Readonly<Vec3>, direction: Readonly<Vec3>,
  epsilon: number, endEpsilon: number): number {
  const ax = triangles[t]!, ay = triangles[t + 1]!, az = triangles[t + 2]!;
  const ex = triangles[t + 3]! - ax, ey = triangles[t + 4]! - ay, ez = triangles[t + 5]! - az;
  const fx = triangles[t + 6]! - ax, fy = triangles[t + 7]! - ay, fz = triangles[t + 8]! - az;
  const dx = direction[0], dy = direction[1], dz = direction[2];
  const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx;
  const determinant = ex * px + ey * py + ez * pz;
  // Relative roundoff only: a fixed determinant cutoff loses very small or nearly edge-on lamp faces.
  if (Math.abs(determinant) <= 8 * Number.EPSILON * (Math.abs(ex * px) + Math.abs(ey * py) + Math.abs(ez * pz)))
    return coplanarHit(triangles, t, origin, direction, ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx, epsilon, endEpsilon);
  const sx = origin[0] - ax, sy = origin[1] - ay, sz = origin[2] - az;
  const u = (sx * px + sy * py + sz * pz) / determinant;
  if (u < -BARYCENTRIC_EPSILON || u > 1 + BARYCENTRIC_EPSILON) return -1;
  const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex;
  const v = (dx * qx + dy * qy + dz * qz) / determinant;
  if (v < -BARYCENTRIC_EPSILON || u + v > 1 + BARYCENTRIC_EPSILON) return -1;
  const hit = (fx * qx + fy * qy + fz * qz) / determinant;
  return hit >= -endEpsilon && hit <= 1 + endEpsilon ? Math.max(hit, 0) : -1;
}

/** One local BVH per authored source mesh, shared by every registered scenery placement. */
export class CameraSurfaces implements CameraObstruction {
  private readonly surfaces = new WeakMap<PackMesh, Surface>();
  private readonly held = new Map<Instance, Placement>();
  private readonly placements: Placement[] = [];
  private stack = new Uint32Array(0);
  private readonly worldDirection: Vec3 = [0, 0, 0];
  private readonly origin: Vec3 = [0, 0, 0];
  private readonly direction: Vec3 = [0, 0, 0];

  add(pack: Pack, instance: Instance): void {
    if (this.held.has(instance)) return;
    // Drawing LOD is raster detail, not a changing camera obstacle: keep its authored near geometry throughout.
    const mesh = instance.mesh.drawingLod?.near ?? instance.mesh, source = mesh.source, family = mesh.paint.family;
    if (instance.skin || source.skinOffset !== undefined || family === "glass" || family === "sunlight" || family === "water") return;
    let surface = this.surfaces.get(source);
    if (!surface) { surface = surfaceOf(pack, source); this.surfaces.set(source, surface); }
    if (!surface.nodes.length) return;
    const placement: Placement = { instance, surface, inverse: new Float64Array(16), bounds: new Float64Array(8), epsilon: 0, index: this.placements.length };
    this.held.set(instance, placement);
    this.placements.push(placement);
    if (this.stack.length < surface.nodes.length / 8) this.stack = new Uint32Array(surface.nodes.length / 8);
    this.touch(instance);
  }

  remove(instance: Instance): void {
    const placement = this.held.get(instance);
    if (!placement) return;
    this.held.delete(instance);
    const last = this.placements.pop()!;
    if (last !== placement) { last.index = placement.index; this.placements[last.index] = last; }
  }

  /** Called with world.touch: transform and broad phase are cached, never rebuilt by a camera query. */
  touch(instance: Instance): void {
    const placement = this.held.get(instance);
    if (!placement) return;
    const { inverse, bounds, surface } = placement, world = instance.world, nodes = surface.nodes;
    // Invert the affine placement in doubles: rounding an inverse translation to f32 can lose a thin face entirely.
    const a = world[0]!, b = world[1]!, c = world[2]!, d = world[4]!, e = world[5]!, f = world[6]!;
    const g = world[8]!, h = world[9]!, i = world[10]!, tx = world[12]!, ty = world[13]!, tz = world[14]!;
    const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
    const determinant = a * A + b * B + c * C;
    if (!determinant) throw new Error("CameraSurfaces.touch: singular placement");
    const scale = 1 / determinant;
    inverse[0] = A * scale; inverse[1] = (c * h - b * i) * scale; inverse[2] = (b * f - c * e) * scale;
    inverse[4] = B * scale; inverse[5] = (a * i - c * g) * scale; inverse[6] = (c * d - a * f) * scale;
    inverse[8] = C * scale; inverse[9] = (b * g - a * h) * scale; inverse[10] = (a * e - b * d) * scale;
    inverse[12] = -(inverse[0]! * tx + inverse[4]! * ty + inverse[8]! * tz);
    inverse[13] = -(inverse[1]! * tx + inverse[5]! * ty + inverse[9]! * tz);
    inverse[14] = -(inverse[2]! * tx + inverse[6]! * ty + inverse[10]! * tz);
    let reach = 0;
    for (let axis = 0; axis < 3; axis++) {
      let lo = world[12 + axis]!, hi = lo;
      for (let local = 0; local < 3; local++) {
        const a = world[local * 4 + axis]! * nodes[local]!, b = world[local * 4 + axis]! * nodes[4 + local]!;
        lo += Math.min(a, b); hi += Math.max(a, b);
      }
      bounds[axis] = lo; bounds[4 + axis] = hi;
      reach = Math.max(reach, Math.abs(inverse[axis]!) + Math.abs(inverse[4 + axis]!) + Math.abs(inverse[8 + axis]!));
    }
    placement.epsilon = EPSILON * reach;
  }

  blocked(from: Readonly<Vec3>, to: Readonly<Vec3>): boolean {
    return this.trace(from, to, true) !== null;
  }

  /**
   * The first drawn surface the segment `from`→`to` meets: its instance and how far along the segment (0–1), or null.
   * What a pointer is on, by the very triangles drawn.
   */
  first(from: Readonly<Vec3>, to: Readonly<Vec3>): { instance: Instance; along: number } | null {
    return this.trace(from, to, false);
  }

  /** The nearest hit along the segment, or with `any` the first found. */
  private trace(from: Readonly<Vec3>, to: Readonly<Vec3>, any: boolean): { instance: Instance; along: number } | null {
    const worldDirection = this.worldDirection, origin = this.origin, direction = this.direction;
    worldDirection[0] = to[0] - from[0]; worldDirection[1] = to[1] - from[1]; worldDirection[2] = to[2] - from[2];
    const endEpsilon = EPSILON / Math.max(EPSILON, Math.hypot(worldDirection[0], worldDirection[1], worldDirection[2]));
    let best: { instance: Instance; along: number } | null = null;
    for (let p = 0; p < this.placements.length; p++) {
      const placement = this.placements[p]!, { instance, surface, inverse, bounds, epsilon } = placement;
      if (!instance.visible || instance.renderable === false || instance.cover <= 0 || !meetsBounds(from, worldDirection, bounds, 0, EPSILON, endEpsilon)) continue;
      for (let axis = 0; axis < 3; axis++) {
        origin[axis] = inverse[axis]! * from[0] + inverse[4 + axis]! * from[1] + inverse[8 + axis]! * from[2] + inverse[12 + axis]!;
        direction[axis] = inverse[axis]! * worldDirection[0] + inverse[4 + axis]! * worldDirection[1] + inverse[8 + axis]! * worldDirection[2];
      }
      const { nodes, links, order, triangles } = surface;
      let pending = 1;
      this.stack[0] = 0;
      while (pending) {
        const offset = this.stack[--pending]! * 8;
        if (!meetsBounds(origin, direction, nodes, offset, epsilon, endEpsilon)) continue;
        const link = links[offset + 3]!, count = links[offset + 7]!;
        if (!count) { this.stack[pending++] = link; this.stack[pending++] = link + 1; continue; }
        for (let triangle = link; triangle < link + count; triangle++) {
          const along = meetsTriangle(triangles, order[triangle]! * 9, origin, direction, epsilon, endEpsilon);
          if (along < 0 || best && along >= best.along) continue;
          best = { instance, along };
          if (any) return best;
        }
      }
    }
    return best;
  }
}
