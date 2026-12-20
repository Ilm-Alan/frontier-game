import type { CrossSection, Manifold, Vec2, Vec3 } from "manifold-3d";
import { manifold } from "./manifold";

/**
 * Metric parameter space: u/v and offset are metres. A caller may convert an angular coordinate to arc metres.
 * Foundations remain caller-owned: armour, a pressure dome, a pack or a hull supplies its own outer/inner solids.
 * Panels follow that foundation, openings cut it, and inserts are joined only after those openings are cut.
 */
export interface ParametricSurface {
  at(u: number, v: number, offset: number): Vec3;
  /** Exact parameter lines between foundation facets; panels are cut here before mapping so their faces stay planar. */
  uBreaks?: readonly number[];
  vBreaks?: readonly number[];
}
/** A unit-normal plane; a panel's back conforms to the foundation unless a second plane is supplied. */
export interface SurfacePlane { point: Readonly<Vec3>; normal: Readonly<Vec3> }
export interface PatchOptions {
  back: number;
  front: number;
  bevel?: number;
  plane?: SurfacePlane;
  /** Optional parallel rear face for a thin seated plate, paired with `plane`. */
  backPlane?: SurfacePlane;
  /** UV edge length before mapping; choose the sampling scale appropriate to the foundation's curvature. */
  maxEdge?: number;
}
export interface OpeningOptions extends PatchOptions {
  /** Start of the opening's outward-widening lip bevel, in foundation-offset metres. */
  lipStart?: number;
}
export interface SurfaceGeometry<Material> {
  positions: Float32Array;
  indices: Uint32Array;
  /** One material per triangle, preserving the original operands through all booleans. */
  materials: readonly Material[];
}
export interface GrilleOptions<Material> {
  centre: Vec2;
  size: Vec2;
  slats: number;
  thickness: number;
  overlap: number;
  /** Slat direction in the surface's metric UV plane, in radians. */
  angle?: number;
  barBevel?: number;
  /** Short blades root into the frame at their ends instead of exposing deep horizontal shelves. */
  bladeDepth?: number;
  back: number;
  backingFront: number;
  front: number;
  cavity: Material;
  bars: Material;
  plane?: SurfacePlane;
  /** Distances behind a supplied front plane; omitted for a foundation-following insert. */
  recess?: { backing: number; bars: number };
}
export interface LampOptions<Material> {
  /** Outside face of the housing, and the outward direction of its bored lens socket. */
  face: Vec3;
  normal: Vec3;
  apertureRadius: number;
  lensRadius: number;
  /** Horizontal/vertical aperture ratio; one is a circular lens. */
  aspect?: number;
  recess: number;
  lensThickness: number;
  bezelLip: number;
  overlap: number;
  socketDepth: number;
  housing: Material;
  bezel: Material;
  lens: Material;
  /** A hotter centre inside the lens, sharing its depth and physical seat. */
  core?: { radius: number; material: Material };
  sides?: number;
}

/** A closed bevelled outline mapped onto a curved surface, optionally ending on one or two flat seat planes. */
export function surfacePatch(surface: ParametricSurface, region: CrossSection,
  { back, front, bevel = 0, plane, backPlane, maxEdge = 0.025 }: PatchOptions): Manifold {
  const { Manifold } = manifold();
  let shape: Manifold;
  if (bevel > 0) {
    const inset = region.offset(-bevel, "Miter");
    if (inset.isEmpty()) throw new Error("Surface panel is narrower than its bevel");
    shape = inset.extrude(front - back - 2 * bevel).translate([0, 0, back + bevel])
      .minkowskiSum(Manifold.sphere(bevel, 4));
  } else shape = region.extrude(front - back).translate([0, 0, back]);
  // Refine once before cutting: adjacent cells must share identical edge samples after a nonlinear warp.
  shape = shape.refineToLength(maxEdge);
  const warp = (piece: Manifold) => piece.warp(p => {
    if (plane) {
      const base = surface.at(p[0], p[1], 0), outward = surface.at(p[0], p[1], 1), n = plane.normal;
      const mx = outward[0] - base[0], my = outward[1] - base[1], mz = outward[2] - base[2];
      const target = (n[0] * (plane.point[0] - base[0]) + n[1] * (plane.point[1] - base[1]) +
        n[2] * (plane.point[2] - base[2])) / (n[0] * mx + n[1] * my + n[2] * mz);
      let rear = back;
      if (backPlane) {
        const b = backPlane.normal;
        rear = (b[0] * (backPlane.point[0] - base[0]) + b[1] * (backPlane.point[1] - base[1]) +
          b[2] * (backPlane.point[2] - base[2])) / (b[0] * mx + b[1] * my + b[2] * mz);
      }
      const depth = rear + (target - rear) * (p[2] - back) / (front - back);
      p[0] = base[0] + mx * depth; p[1] = base[1] + my * depth; p[2] = base[2] + mz * depth;
    } else {
      const q = surface.at(p[0], p[1], p[2]);
      p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
    }
  });
  if (!surface.uBreaks?.length && !surface.vBreaks?.length) return warp(shape);
  const bounds = shape.boundingBox(), epsilon = shape.tolerance();
  let cells = [{ shape, bounds }];
  const split = (axis: 0 | 1, cuts: readonly number[] | undefined) => {
    if (!cuts) return;
    const normal: Vec3 = axis === 0 ? [1, 0, 0] : [0, 1, 0];
    for (const cut of cuts) {
      if (cut <= bounds.min[axis] + epsilon || cut >= bounds.max[axis] - epsilon) continue;
      const next: typeof cells = [];
      for (const cell of cells) {
        if (cut <= cell.bounds.min[axis] + epsilon || cut >= cell.bounds.max[axis] - epsilon) {
          next.push(cell);
          continue;
        }
        for (const half of cell.shape.splitByPlane(normal, cut))
          if (!half.isEmpty()) next.push({ shape: half, bounds: half.boundingBox() });
      }
      cells = next;
    }
  };
  split(0, surface.uBreaks);
  split(1, surface.vBreaks);
  return Manifold.union(cells.map(cell => warp(cell.shape)));
}

const behind = (plane: SurfacePlane, distance: number): SurfacePlane => ({
  point: [plane.point[0] - plane.normal[0] * distance, plane.point[1] - plane.normal[1] * distance,
    plane.point[2] - plane.normal[2] * distance], normal: plane.normal,
});

/**
 * Compose geometry, not surface stickers. join/remove merge or replace foundation volumes; panel raises a mapped
 * outline; opening bores it; inset/grille/lamp seat their inserts afterwards. finish returns JS-owned geometry and
 * triangle materials, with no rig, paint-channel, asset-family or renderer dependency.
 */
export class SurfaceBuilder<Material> {
  private body: Manifold;
  private readonly hollow: Manifold | undefined;
  private readonly openings: Manifold[] = [];
  private readonly inserts: Manifold[] = [];
  private readonly paints = new Map<number, Material>();
  constructor(readonly surface: ParametricSurface, outer: Manifold, paint: Material,
    { hollow, maxEdge = 0.025 }: { hollow?: { solid: Manifold; material: Material }; maxEdge?: number } = {}) {
    this.body = this.label(outer, paint);
    this.hollow = hollow ? this.label(hollow.solid, hollow.material) : undefined;
    this.maxEdge = maxEdge;
  }
  private readonly maxEdge: number;
  private label(shape: Manifold, paint: Material): Manifold {
    const original = shape.asOriginal();
    this.paints.set(original.originalID(), paint);
    return original;
  }
  /** Union a closed world-space volume into the foundation. */
  join(shape: Manifold, paint: Material): void { this.body = this.body.add(this.label(shape, paint)); }
  /** Replace part of the current foundation before adding its replacement volume. */
  remove(shape: Manifold, reveal: Material): void { this.body = this.body.subtract(this.label(shape, reveal)); }
  panel(region: CrossSection, paint: Material, options: PatchOptions): void {
    this.join(surfacePatch(this.surface, region, { maxEdge: this.maxEdge, ...options }), paint);
  }
  /** Cut through the final shell and panels, retaining the requested reveal material on the opening's walls. */
  opening(region: CrossSection, reveal: Material, { back, front, bevel = 0, lipStart = 0, plane }: OpeningOptions): void {
    this.openings.push(this.label(surfacePatch(this.surface, region, { back, front, plane, maxEdge: this.maxEdge }), reveal));
    if (bevel > 0) this.openings.push(this.label(surfacePatch(this.surface, region.offset(bevel, "Miter"),
      { back: lipStart, front: front + bevel, bevel, plane, maxEdge: this.maxEdge }), reveal));
  }
  /** Union a world-space insert after hollowing and boring; its edges must overlap its actual seat. */
  insert(shape: Manifold, paint: Material): void { this.inserts.push(this.label(shape, paint)); }
  inset(region: CrossSection, paint: Material, options: PatchOptions): void {
    this.insert(surfacePatch(this.surface, region, { maxEdge: this.maxEdge, ...options }), paint);
  }
  /** A solid backing and physical bars recessed inside an already-defined opening/frame. */
  grille(region: CrossSection, { centre, size, slats, thickness, overlap, back, backingFront, front,
    cavity, bars, plane, recess, angle = 0, barBevel = thickness / 6, bladeDepth }: GrilleOptions<Material>): void {
    const { CrossSection } = manifold(), c = Math.cos(angle), s = Math.sin(angle);
    const backing = plane && recess ? behind(plane, recess.backing) : plane;
    const barPlane = plane && recess ? behind(plane, recess.bars) : plane;
    this.inset(region.offset(overlap, "Miter"), cavity, { back, front: backingFront, plane: backing });
    for (let row = 0; row < slats; row++) {
      const v = (row - (slats - 1) / 2) * size[1] * 0.88 / slats, half = size[0] / 2 + overlap, h = thickness / 2;
      const outline: Vec2[] = [[-half, v - h], [half, v - h], [half, v + h], [-half, v + h]];
      const bar = new CrossSection([outline.map(([x, y]): Vec2 =>
        [centre[0] + x * c - y * s, centre[1] + x * s + y * c])]);
      this.inset(bar, bars, { back: bladeDepth === undefined ? back : front - bladeDepth, front, bevel: barBevel,
        plane: barPlane, backPlane: bladeDepth !== undefined && barPlane ? behind(barPlane, bladeDepth) : undefined });
    }
  }
  /** Merge a supplied housing, bore its socket, then seat a dark annular bezel and a recessed lens in that socket. */
  lamp(housing: Manifold, options: LampOptions<Material>): void {
    const { Manifold } = manifold(), { face, apertureRadius, lensRadius, recess, lensThickness,
      bezelLip, overlap, socketDepth, sides = 12, aspect = 1 } = options;
    const length = Math.hypot(...options.normal), n: Vec3 = options.normal.map(c => c / length) as Vec3;
    const rotation: Vec3 = [-Math.asin(n[1]) * 180 / Math.PI, Math.atan2(n[0], n[2]) * 180 / Math.PI, 0];
    const cylinder = (from: number, to: number, radius: number) => Manifold.cylinder(to - from, radius, radius, sides)
      .scale([aspect, 1, 1]).rotate(rotation)
      .translate([face[0] + n[0] * from, face[1] + n[1] * from, face[2] + n[2] * from]);
    this.join(housing, options.housing);
    this.openings.push(this.label(cylinder(-socketDepth, socketDepth * 2, apertureRadius), options.bezel));
    const bezelBack = -recess - lensThickness - overlap * 3;
    const bezel = cylinder(bezelBack, -bezelLip, apertureRadius + overlap)
      .subtract(cylinder(bezelBack - overlap * 3, overlap, lensRadius - overlap));
    this.insert(bezel, options.bezel);
    const lens = cylinder(-recess - lensThickness, -recess, lensRadius);
    if (options.core) {
      const core = cylinder(-recess - lensThickness, -recess, options.core.radius);
      this.insert(lens.subtract(core), options.lens);
      this.insert(core, options.core.material);
    } else this.insert(lens, options.lens);
  }
  /** Remove numerical slivers within the caller's maximum geometric displacement before exporting material runs. */
  finish(tolerance?: number): SurfaceGeometry<Material> {
    const { Manifold } = manifold();
    let body = this.hollow ? this.body.subtract(this.hollow) : this.body;
    if (this.openings.length) body = body.subtract(Manifold.union(this.openings));
    if (this.inserts.length) body = body.add(Manifold.union(this.inserts));
    if (body.status() !== "NoError") throw new Error(`Invalid surface assembly (${body.status()})`);
    const mesh = body.simplify(tolerance).getMesh(), count = mesh.vertProperties.length / mesh.numProp;
    const positions = mesh.numProp === 3 ? mesh.vertProperties : new Float32Array(count * 3);
    if (mesh.numProp !== 3) for (let v = 0; v < count; v++) for (let c = 0; c < 3; c++)
      positions[v * 3 + c] = mesh.vertProperties[v * mesh.numProp + c]!;
    const materials = new Array<Material>(mesh.triVerts.length / 3);
    for (let run = 0; run < mesh.runOriginalID.length; run++) {
      const id = mesh.runOriginalID[run]!, paint = this.paints.get(id);
      if (paint === undefined) throw new Error(`Surface assembly lost material ${id}`);
      materials.fill(paint, mesh.runIndex[run]! / 3, mesh.runIndex[run + 1]! / 3);
    }
    return { positions, indices: mesh.triVerts, materials };
  }
}
