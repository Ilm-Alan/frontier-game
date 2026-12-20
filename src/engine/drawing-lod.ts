// Select drawing geometry only. Instances keep their identity, placement, tints, visibility and shadow ownership.
import type { Camera } from "./lighting";
import type { Pack } from "./pack";
import type { Instance, MeshHandle } from "./world";

export interface DrawingLod { near: MeshHandle; far: MeshHandle; error: number; center: readonly number[]; radius: number }

/** Bind generated reductions after every root is loaded; untouched parts carry no extra mesh or runtime work. */
export function linkDrawingLods(pack: Pack, roots: ReadonlyMap<string, readonly MeshHandle[]>): void {
  for (const root of pack.json.roots) {
    const owner = root.extras?.drawingLodOf;
    if (typeof owner !== "string") continue;
    const full = roots.get(owner);
    if (!full) throw new Error(`${pack.json.id}: missing drawing LOD owner ${owner}`);
    for (const far of roots.get(root.name)!) {
      const near = full.find(mesh => mesh.name === far.name), error = far.source.extras?.drawingLodError;
      if (!near || typeof error !== "number" || !(error > 0)) throw new Error(`${root.name}/${far.name}: invalid drawing LOD`);
      const lo = near.boundsMin, hi = near.boundsMax;
      const lod: DrawingLod = { near, far, error,
        center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
        radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 };
      near.drawingLod = lod; far.drawingLod = lod;
    }
  }
}

export class DrawingLods {
  private readonly instances = new Set<Instance>();
  constructor(private readonly swap: (instance: Instance, mesh: MeshHandle) => void) {}
  add(instance: Instance): void { if (instance.mesh.drawingLod) this.instances.add(instance); }
  remove(instance: Instance): void { this.instances.delete(instance); }

  /** Enter below a quarter raster pixel, leave before half a pixel; the gap prevents threshold flicker. */
  update(camera: Camera, height: number): void {
    const pixelScale = height / (2 * Math.tan(camera.fovY / 2));
    for (const instance of this.instances) {
      if (!instance.visible || instance.cover <= 0 || instance.renderable === false) continue;
      const lod = instance.mesh.drawingLod!, m = instance.world, c = lod.center;
      const scale = Math.max(Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!));
      const x = m[0]! * c[0]! + m[4]! * c[1]! + m[8]! * c[2]! + m[12]! - camera.eye[0];
      const y = m[1]! * c[0]! + m[5]! * c[1]! + m[9]! * c[2]! + m[13]! - camera.eye[1];
      const z = m[2]! * c[0]! + m[6]! * c[1]! + m[10]! * c[2]! + m[14]! - camera.eye[2];
      const pixels = lod.error * scale * pixelScale / Math.max(1e-6, Math.hypot(x, y, z) - lod.radius * scale);
      const far = !camera.orthographic && pixels < (instance.mesh === lod.far ? 0.4 : 0.25);
      const mesh = far ? lod.far : lod.near;
      if (mesh !== instance.mesh) this.swap(instance, mesh);
    }
  }
}
