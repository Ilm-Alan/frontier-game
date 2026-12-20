import { expect, test } from "bun:test";
import { loadCabinModel } from "../../src/client/view/cabin-model";
import type { ViewContext } from "../../src/client/view/context";
import type { Instance, MeshHandle } from "../../src/engine/world";
import { interiorPackId, interiorPartsOf, starterInterior, type ShipInterior } from "../../src/shared/interior";

/** A pack cache/world seam: records real consumer holds, instance transforms and disposal without a GPU. */
function partContext(interior: ShipInterior, loadPart: (id: string) => Promise<void>) {
  const holds: string[] = [], released: string[] = [], removed: Instance[] = [], instances: Instance[] = [];
  const cache = new Map<string, unknown>();
  for (const part of interiorPartsOf(interior)) {
    const id = interiorPackId(part), mesh = { name: id, paint: {} } as MeshHandle;
    cache.set(id, { pack: { json: { id, roots: [{ name: id, anchors: [], meshes: [], extras: {} }] } }, handle: { roots: new Map([[id, [mesh]]]) } });
  }
  const world = {
    addInstance(mesh: MeshHandle, world: Float32Array) {
      const instance = { mesh, world } as Instance;
      instances.push(instance);
      return instance;
    },
    setVisible() {},
    removeInstance(instance: Instance) { removed.push(instance); },
  };
  const ctx = {
    renderer: { world },
    async pack(id: string) {
      await loadPart(id);
      holds.push(id);
      return cache.get(id);
    },
    release(id: string) { released.push(id); },
  } as unknown as ViewContext;
  return { ctx, holds, released, removed, instances };
}

test("a failed room part load settles every other part's allocation before disposing each partial hold", async () => {
  const interior: ShipInterior = { ...starterInterior(), rooms: [
    { design: "LOUNGE", placement: { position: [30, 40], rotation: 0 } },
    { design: "QUARTERS", placement: { position: [60, 40], rotation: 0 } },
  ], placements: [] };
  const parts = interiorPartsOf(interior).map(interiorPackId), failing = parts.find(id => id.includes("quarters"))!;
  const { promise: began, resolve: requested } = Promise.withResolvers<void>();
  const { promise: pending, resolve: finish } = Promise.withResolvers<void>();
  const state = partContext(interior, async id => {
    if (id === failing) throw new Error("missing part");
    requested();
    await pending;
  });
  const loading = loadCabinModel(state.ctx, interior, false);
  const rejected = loading.then(() => { throw new Error("incomplete cabin unexpectedly loaded"); }, error => error);
  await began;
  expect(state.released).toHaveLength(0);
  finish();
  expect((await rejected).message).toBe("missing part");
  expect(state.released.sort()).toEqual(state.holds.sort());
  expect(state.removed).toHaveLength(state.instances.length);
  expect(state.released.length).toBeGreaterThan(0);
});
