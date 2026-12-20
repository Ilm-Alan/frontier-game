// Reusable local room/helm packs, assembled identically aboard and in the draft cutaway: each room's bare shell (its
// pieces are placed items, view/decor.ts). The same world matrices place geometry, painted-screen anchors and each
// room's baked light (engine/cabin-light.ts).
import type { CabinRoom } from "../../engine/cabin-light";
import type { DesignLight } from "../../engine/cabin-light-format";
import { mat4, quat, type Mat4 } from "../../engine/math";
import type { Pack } from "../../engine/pack";
import type { PackAnchor } from "../../engine/pack-format";
import type { Instance, PackHandle } from "../../engine/world";
import { interiorPackId, interiorPartsOf, interiorRoot, moodTint, type ShipInterior } from "../../shared/interior";
import { loadDesignLight } from "./cabin-light";
import type { ViewContext } from "./context";
import { loadScreenPictures } from "./screens";

/** A placed part of a room (its core or a closure), its meshes in this pack's local coordinates. */
export interface CabinSpace { id: string; /** The room design this piece belongs to (its fixed furniture included). */ design: string; loaded: { pack: Pack; handle: PackHandle }; instances: Instance[]; world: Mat4 }
/** The cabin's parts, and each room as its baked light places it (none where the renderer lights the cabin live). */
export interface CabinModel { spaces: CabinSpace[]; rooms: CabinRoom[]; anchors: readonly PackAnchor[]; pictures: ReadonlyMap<string, ImageBitmap> }

/** Only the active cores and unused-socket closures. All instances/masks of a design share its core geometry. */
export function cabinPacks(interior: ShipInterior): string[] {
  return [...new Set(interiorPartsOf(interior).map(interiorPackId))];
}

export function cabinKey(interior: ShipInterior): string {
  return JSON.stringify([interior.lighting, interior.rooms.filter(room => room.placement).map(room => [room.design, room.placement])]);
}

/** Wait for every hold/instance allocation before a failed cabin can dispose its partial load. */
async function settled<T>(loads: readonly Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(loads), failed = results.find(result => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  return results.map(result => (result as PromiseFulfilledResult<T>).value);
}

/** Loads hidden component instances, holding their shared packs until the cabin is disposed. */
export async function loadCabinModel(ctx: ViewContext, interior: ShipInterior, baked = true): Promise<CabinModel> {
  const world = ctx.renderer.world;
  const made: CabinSpace[] = [];
  async function place(id: string, root: string, transform: Mat4, instanceId: string) {
    const loaded = await ctx.pack(id);
    const space: CabinSpace = { id, design: instanceId.split(":")[0]!, loaded, instances: [], world: transform };
    made.push(space);
    const meshes = loaded.handle.roots.get(root)!, metadata = loaded.pack.json.roots.find(r => r.name === root)!;
    for (const mesh of meshes) {
      const tint = mesh.paint.color ? moodTint(mesh.name, mesh.paint.color, interior.lighting) : null;
      const instance = world.addInstance(mesh, transform, { castsShadow: true, cameraCollision: true, ...(tint ? { tint: [...tint, 1] as [number, number, number, number] } : {}) });
      space.instances.push(instance);
      world.setVisible(instance, false);
    }
    const anchors = metadata.anchors.map(anchor => ({
      ...anchor, name: `${instanceId}:${anchor.name}`,
      matrix: [...mat4.multiply(mat4.create(), transform, new Float32Array(anchor.matrix))],
    }));
    return { space, anchors };
  }
  try {
    const parts = interiorPartsOf(interior);
    // Each design stands once in a cabin: its parts share its place, and its light is the design's.
    const designs = [...new Set(parts.map(part => part.design))];
    const lights = baked ? Promise.all(designs.map(loadDesignLight)) : Promise.resolve([] as DesignLight[]);
    const components = await settled(parts.map(part => {
      const { position: [x, z], rotation } = part.placement;
      const transform = mat4.compose(mat4.create(), [x, 0, z], quat.yaw(rotation * Math.PI / 2), [1, 1, 1]);
      return place(interiorPackId(part), interiorRoot(part), transform, part.design);
    }));
    const anchors = components.flatMap(({ anchors }) => anchors);
    const pictures = await loadScreenPictures(anchors.flatMap(({ extras }) => typeof extras.picture === "string" ? [extras.picture] : []));
    const spaces = components.map(({ space }) => space), light = await lights;
    const rooms = baked ? designs.map((design, d): CabinRoom => {
      const own = spaces.filter(space => space.design === design);
      return { light: light[d]!, world: own[0]!.world, parts: own.map(space => ({ handle: space.loaded.handle, instances: space.instances })) };
    }) : [];
    return { spaces, rooms, anchors, pictures };
  } catch (error) {
    // All component loads have settled: dispose partial instances without exposing an incomplete cabin.
    for (const { id, instances } of made) {
      for (const instance of instances) world.removeInstance(instance);
      ctx.release(id);
    }
    throw error;
  }
}

export function disposeCabinModel(ctx: ViewContext, model: CabinModel): void {
  for (const { id, instances } of model.spaces) {
    for (const instance of instances) ctx.renderer.world.removeInstance(instance);
    ctx.release(id);
  }
}
