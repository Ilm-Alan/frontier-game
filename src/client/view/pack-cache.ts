// The view's pack cache: each pack loaded once into the world and shared. Every
// `pack` call holds it and `release` gives one hold back; the last hold given back takes it out of the world (it loads
// again, from the asset store, when next asked for). Loaded without a hold (`load`: a preload or prefetch), a pack
// stays until it has been held and let go.
import type { Priority } from "../../engine/assets";
import type { Pack } from "../../engine/pack";
import type { SceneWorld } from "../../engine/scene";
import type { PackHandle } from "../../engine/world";
import type { LoadedPack } from "./context";

/** What a frame spends adding a streamed pack to the world (ms). */
const SLICE_MS = 2;

/**
 * A zone's own packs: its rooms (station.ts `roomPackId`) and its open ground (shared/world.ts `terrainPackId`). They
 * all go together when the zone is left, and nothing else is as large, so the world takes their runs from its pools'
 * high ends (engine/world.ts GpuWorld `addPack`): free in one piece for the next zone's, whatever came and went at
 * the low end meanwhile. The build walks its budget by this same rule (build/core/scene-budget.ts).
 *
 * Tried: the ground at the low end, with rooms, cabins and decor at the high end. Tycho's ground takes two fifths of
 * a pool, and a pack first loaded while it stood (Sol's set, at a first beam up) kept its run above it: beaming back
 * down found no run long enough, and the game said "Couldn't load this area". Tried on the build's tours: everything
 * that goes at the high end, where a cabin loaded under the ground outlived it and nearly every tour failed.
 */
export const ZONE_PACK = /^(room|terrain)-/;

export interface PackCache {
  /** Loads `id` (once) and holds it. */
  pack(id: string, priority?: Priority): Promise<LoadedPack>;
  /** Gives back one hold; the last takes the pack out of the world (its instances must be removed first). */
  release(id: string): void;
  /** Loads `id` (once) without holding it; a pack already asked for at `now` is promoted. */
  load(id: string, priority: Priority): Promise<LoadedPack>;
}

/** `fetchPack`: a pack's bytes read (engine/assets.ts at `priority`); `promote`: a load waiting at NEXT becomes NOW. */
export function createPackCache(world: SceneWorld, fetchPack: (id: string, priority: Priority) => Promise<Pack>, promote: (id: string) => void): PackCache {
  interface Cached { loading: Promise<LoadedPack> | null; holds: number; handle: PackHandle | null; urgent: boolean }
  const packs = new Map<string, Cached>();
  function entry(id: string, priority: Priority): Cached {
    const cached = packs.get(id);
    if (cached?.loading) {
      if (priority === "now") {
        promote(id);
        cached.urgent = true;
      }
      return cached;
    }
    // A rejected held request keeps its holds until the owner releases them; the next request can retry.
    const made: Cached = cached ?? { loading: null, holds: 0, handle: null, urgent: false };
    made.urgent = priority === "now";
    made.loading = fetchPack(id, priority).then(async pack => {
      // A pack streamed in while the game plays is added a slice a frame; one something waits on, at once.
      const options = { zone: ZONE_PACK.test(id) };
      const handle = world.addPackSliced && !made.urgent ? await world.addPackSliced(pack, () => made.urgent ? Infinity : SLICE_MS, undefined, options) : world.addPack(pack, options);
      made.handle = handle;
      // Let go while it loaded: out again at once.
      if (packs.get(id) !== made) world.removePack(handle);
      return { pack, handle };
    }).catch(error => {
      made.loading = null;
      if (packs.get(id) === made && !made.holds) packs.delete(id);
      throw error;
    });
    packs.set(id, made);
    return made;
  }
  return {
    pack(id, priority = "now") {
      const cached = entry(id, priority);
      cached.holds++;
      return cached.loading!;
    },
    release(id) {
      const cached = packs.get(id);
      if (!cached || cached.holds <= 0) throw new Error(`${id}.pack is not held`);
      if (--cached.holds) return;
      packs.delete(id);
      if (cached.handle) world.removePack(cached.handle);
    },
    load: (id, priority) => entry(id, priority).loading!,
  };
}
