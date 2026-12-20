// A pack leaves the world with its last hold; one let go while loading leaves as it arrives; one loaded without a hold stays.
import { expect, test } from "bun:test";
import { createPackCache } from "../../src/client/view/pack-cache";
import type { Pack } from "../../src/engine/pack";
import type { SceneWorld } from "../../src/engine/scene";
import type { PackHandle } from "../../src/engine/world";

test("the pack cache takes a pack out with its last hold, and one let go while loading as it arrives", async () => {
  const placed = new Map<PackHandle, boolean>();
  const world = {
    addPack(pack: Pack, options?: { zone?: boolean }) {
      const handle: PackHandle = { pack, roots: new Map(), triangleBase: 0 };
      placed.set(handle, options?.zone === true);
      return handle;
    },
    removePack(handle: PackHandle) { if (!placed.delete(handle)) throw new Error("not placed"); },
  } as unknown as SceneWorld;
  const arriving = new Map<string, () => void>();
  const cache = createPackCache(world, id => {
    const { promise, resolve } = Promise.withResolvers<Pack>();
    arriving.set(id, () => resolve({ json: { id } } as unknown as Pack));
    return promise;
  }, () => {});
  const ids = () => [...placed.keys()].map(handle => handle.pack.json.id).sort();

  const room = cache.pack("room-arrivals");
  void cache.pack("room-arrivals");
  arriving.get("room-arrivals")!();
  const { handle } = await room;
  // A zone's room goes with its zone: the world takes it from its pools' high ends.
  expect(placed.get(handle)).toBe(true);
  cache.release("room-arrivals");
  expect(ids()).toEqual(["room-arrivals"]);
  cache.release("room-arrivals");
  expect(placed.has(handle)).toBe(false);
  expect(() => cache.release("room-arrivals")).toThrow(/not held/);

  // Let go before it arrived: in and out again at once.
  const early = cache.pack("room-yard-berth");
  cache.release("room-yard-berth");
  arriving.get("room-yard-berth")!();
  await early;
  expect(ids()).toEqual([]);

  // Preloaded, never held: it stays, at the low end with everything that is no zone's own.
  const preloaded = cache.load("chest", "now");
  arriving.get("chest")!();
  expect(placed.get((await preloaded).handle)).toBe(false);
  expect(ids()).toEqual(["chest"]);

  // Open ground is its zone's own as its rooms are; a cabin's rooms and its decor come and go on their own.
  const ends: Record<string, boolean> = {};
  for (const id of ["terrain-tycho", "interior-bridge-core", "decor-fern"]) {
    const loading = cache.load(id, "now");
    arriving.get(id)!();
    ends[id] = placed.get((await loading).handle)!;
  }
  expect(ends).toEqual({ "terrain-tycho": true, "interior-bridge-core": false, "decor-fern": false });
});

test("a late rejected load cannot evict its successful replacement", async () => {
  const stale = Promise.withResolvers<Pack>();
  const replacement = Promise.withResolvers<Pack>();
  const placed = new Set<PackHandle>();
  let fetches = 0;
  const world = {
    addPack(pack: Pack) {
      const handle: PackHandle = { pack, roots: new Map(), triangleBase: 0 };
      placed.add(handle);
      return handle;
    },
    removePack(handle: PackHandle) { if (!placed.delete(handle)) throw new Error("not placed"); },
  } as unknown as SceneWorld;
  const cache = createPackCache(world, () => ++fetches === 1 ? stale.promise : replacement.promise, () => {});
  const old = cache.pack("room-arrivals");
  const rejected = old.then(() => null, (error: unknown) => error);
  cache.release("room-arrivals");
  const next = cache.pack("room-arrivals");
  replacement.resolve({ json: { id: "room-arrivals" } } as unknown as Pack);
  const loaded = await next;
  stale.reject(new Error("old download failed"));
  expect(await rejected).toEqual(new Error("old download failed"));
  expect((await cache.load("room-arrivals", "now")).handle).toBe(loaded.handle);
  expect(fetches).toBe(2);
  cache.release("room-arrivals");
  expect(placed.size).toBe(0);
});
