// The resident set's budget: measure the heaviest scene in each geometry pool, add explicit room for overlap and
// fragmentation, then gate those fixed capacities on seeded tours of the client's comings and goings through the
// pools' own allocator (src/engine/ranges.ts), each pack at the end of its pool the client puts it at (pack-cache.ts
// `ZONE_PACK`). The build checks both (build/build.ts `checkSceneBudget`).
import { RangePool } from "../../src/engine/ranges";
import { rng, type Seed } from "./random";
import { CONTENT } from "../../src/shared/content";
import { interiorDesignParts, interiorPackId } from "../../src/shared/interior";
import { activeUpgrades, upgradeLine } from "../../src/shared/ship-upgrades";
import { capacityOf } from "../../src/shared/ship-stats";
import { DEVICE_BUFFER_FLOOR } from "../../src/engine/gpu";
import { worldGeometryBytes } from "../../src/engine/world";
import { ZONE_PACK } from "../../src/client/view/pack-cache";

/** The pools a pack takes a run of each from (world.ts PACK_POOLS less the ray tracing scene's, which no game pack takes). */
export const GEOMETRY_POOLS = ["vertices", "clusters", "clusterVertices", "triangles", "skinVertices"] as const;
export type GeometryPool = (typeof GEOMETRY_POOLS)[number];
/** A pack's run of each pool (its pack-format.ts counts), or what a set of packs takes. */
export type PoolCounts = Readonly<Record<GeometryPool, number>>;

/** Every pack a session can hold, by id, as the client holds them (src/client/view/pack-cache.ts). */
export interface Residents {
  /** Held from the start and never let go: the actors, the ships, the chests. */
  readonly boot: readonly string[];
  /** Held from the first time aboard and never let go: Sol's set, the cargo, the pets. */
  readonly aboard: readonly string[];
  /** Each zone's own packs (its rooms, its open ground), held while it is the zone stood in, and its windows' packs, never let go once held. */
  readonly zones: Readonly<Record<string, { readonly rooms: readonly string[]; readonly exterior: readonly string[] }>>;
  /** Every cabin as drawn (a hull's home, or one choice of a slot interior's parts): held aboard, or in the cutaway. */
  readonly cabins: readonly (readonly string[])[];
  /** Presets shared by fixed dressing and owned decor; the scene envelope includes every preset once. */
  readonly decor: readonly string[];
}

/** A scene: the zone whose rooms it holds and what it takes of each pool. */
export interface Scene { readonly zone: string; readonly total: PoolCounts }

const zero = (): Record<GeometryPool, number> => ({ vertices: 0, clusters: 0, clusterVertices: 0, triangles: 0, skinVertices: 0 });

/** What `ids` take of each pool, each pack once. */
export function poolsOf(ids: Iterable<string>, counts: (id: string) => PoolCounts): PoolCounts {
  const total = zero();
  for (const id of new Set(ids)) for (const pool of GEOMETRY_POOLS) total[pool] += counts(id)[pool];
  return total;
}

/** The most rooms, the helm counted, any cabin can hold: the top tier of the cabin line. */
export function maxCapacity(): number {
  return capacityOf(activeUpgrades(new Set(upgradeLine("CABIN").map(({ id }) => id))));
}

/**
 * Each pool's extremal assembly: the largest helm design and the largest distinct other designs that fit beside
 * it, one fewer than the greatest capacity. A design's bundle holds its core and every seal, conservatively bounding
 * every socket mask for that owned design. Unplaced owned rooms add no geometry residency.
 */
export function modularCabins(counts: (id: string) => PoolCounts): string[][] {
  const bundles = Object.values(CONTENT.rooms).map(design => {
    const ids = interiorDesignParts(design.id).map(interiorPackId);
    return { helm: design.role === "HELM", ids, total: poolsOf(ids, counts) };
  });
  const helms = bundles.filter(bundle => bundle.helm), rooms = bundles.filter(bundle => !bundle.helm);
  return GEOMETRY_POOLS.map(pool => [
    ...[...helms].sort((a, b) => b.total[pool] - a.total[pool])[0]!.ids,
    ...[...rooms].sort((a, b) => b.total[pool] - a.total[pool]).slice(0, maxCapacity() - 1).flatMap(room => room.ids),
  ]);
}

/**
 * Reject an unpublishable resident envelope before a client encounters its first GPU allocation: no pool's buffer may
 * pass what the game requires of a device (DEVICE_BUFFER_FLOOR, the least a binding and a buffer hold). Content is never
 * trimmed to fit: this is the one place a pool meets a limit, and it is the device's.
 */
export function checkGeometryBuffers(capacity: PoolCounts): void {
  for (const [name, bytes] of Object.entries(worldGeometryBytes(capacity)))
    if (bytes > DEVICE_BUFFER_FLOOR)
      throw new Error(`resident ${name}: ${bytes} bytes exceeds the ${DEVICE_BUFFER_FLOOR}-byte storage binding every supported GPU offers`);
}

/**
 * The most each zone's scene can hold at once: everything that stays (`boot`, `aboard`, every zone's exterior), the
 * zone's rooms, twice each pool's heaviest cabin (one aboard, another in the customization cutaway; even shared
 * packs counted twice) and every decor preset (two cabins' decor hold at most all of them).
 */
export function scenes(residents: Residents, counts: (id: string) => PoolCounts): Scene[] {
  const stays = poolsOf([...residents.boot, ...residents.aboard, ...Object.values(residents.zones).flatMap(({ exterior }) => exterior)], counts);
  const decor = poolsOf(residents.decor, counts);
  const cabins = residents.cabins.map(cabin => poolsOf(cabin, counts));
  const twoCabins = zero();
  for (const pool of GEOMETRY_POOLS) twoCabins[pool] = 2 * Math.max(0, ...cabins.map(cabin => cabin[pool]));
  return Object.entries(residents.zones).map(([zone, { rooms }]) => {
    const total = zero(), own = poolsOf(rooms, counts);
    for (const pool of GEOMETRY_POOLS) total[pool] = stays[pool] + own[pool] + twoCabins[pool] + decor[pool];
    return { zone, total };
  });
}

/**
 * Each pool's heaviest measured scene, with 25% headroom for overlap and fragmentation. Round up to 256 elements;
 * even an unused pool has capacity one. The tour must pass these capacities as measured, never grow them until
 * a tour happens to fit.
 */
export function measuredCapacity(each: readonly Scene[]): PoolCounts {
  const peak = zero(), capacity = zero();
  for (const { total } of each) for (const pool of GEOMETRY_POOLS) peak[pool] = Math.max(peak[pool], total[pool]);
  for (const pool of GEOMETRY_POOLS) capacity[pool] = Math.max(1, Math.ceil(peak[pool] * 1.25 / 256) * 256);
  return capacity;
}

/** Each of the build gate's tours exercises the same 4000 comings and goings. */
export const TOUR_STEPS = 4000;
/** The tours the gate walks, each from its own seed: whether a pack finds its run depends on the order the others came and went in. */
export const TOURS = 8;

/** A tour's outcome: the most of each pool held at once, and its first failure. */
export interface Tour { readonly held: PoolCounts; readonly failure: string | null }

/**
 * `steps` seeded comings and goings, as the client makes them: landing in a zone (its packs taken once the last
 * zone's are given back), going aboard (the zone given back, for the helm and the cabin keep none; Sol's set the first
 * time; a cabin and its decor in place of the last), and the customization cutaway shown on a cabin or put away. Every
 * pack is held as the client holds it (a hold a holder, the last hold given back freeing its runs) and takes its runs
 * from `capacity`-sized pools as the world does (ranges.ts: a zone's own from the high end). The first pack no pool has
 * a run long enough for is the failure.
 */
export function tour(residents: Residents, counts: (id: string) => PoolCounts, capacity: PoolCounts, steps: number, seed: Seed): Tour {
  const pools = Object.fromEntries(GEOMETRY_POOLS.map(pool => [pool, new RangePool(capacity[pool])])) as Record<GeometryPool, RangePool>;
  const holding = new Map<string, { holds: number; starts: Record<GeometryPool, number> }>();
  const held = zero();
  let failure: string | null = null;
  const hold = (ids: readonly string[]) => {
    for (const id of ids) {
      const known = holding.get(id);
      if (known) { known.holds++; continue; }
      const take = counts(id), starts = zero();
      for (const pool of GEOMETRY_POOLS) {
        const start = pools[pool].allocate(take[pool], ZONE_PACK.test(id));
        if (start === null) {
          failure ??= `${id}: no run of ${take[pool]} ${pool} (${pools[pool].used} of ${capacity[pool]} held, the longest free run ${pools[pool].largestFree})`;
          for (const taken of GEOMETRY_POOLS.slice(0, GEOMETRY_POOLS.indexOf(pool))) pools[taken].release(starts[taken], take[taken]);
          return;
        }
        starts[pool] = start;
        held[pool] = Math.max(held[pool], pools[pool].used);
      }
      holding.set(id, { holds: 1, starts });
    }
  };
  const release = (ids: readonly string[]) => {
    for (const id of ids) {
      const known = holding.get(id);
      if (!known) continue;
      if (--known.holds) continue;
      holding.delete(id);
      for (const pool of GEOMETRY_POOLS) pools[pool].release(known.starts[pool], counts(id)[pool]);
    }
  };
  const draw = rng(seed), pick = <T>(list: readonly T[]): T => list[Math.floor(draw() * list.length)]!;
  const zones = Object.keys(residents.zones);
  /** A cabin's decor: a few presets, at random. */
  const decorOf = (): string[] => residents.decor.filter(() => draw() < 0.4);
  hold(residents.boot);
  let zone: string | null = pick(zones), rooms: readonly string[] = residents.zones[zone]!.rooms;
  hold([...residents.zones[zone]!.exterior, ...rooms]);
  let boarded = false, cabin: readonly string[] = [], decor: readonly string[] = [], cutaway: readonly string[] = [], cutawayDecor: readonly string[] = [];
  /** `next` held before `last` is given back, as the client does, so packs they share stay. */
  const swap = (last: readonly string[], next: readonly string[]) => {
    hold(next);
    release(last);
    return next;
  };
  for (let step = 0; step < steps && !failure; step++) {
    const move = draw();
    if (move < 0.4) {
      // A landing, from another zone or from aboard: the zone before it goes behind the transfer's black before this one's load.
      zone = pick(zones.filter(other => other !== zone));
      release(rooms);
      rooms = residents.zones[zone]!.rooms;
      hold(residents.zones[zone]!.exterior.filter(id => !holding.has(id)));
      hold(rooms);
    } else if (move < 0.75) {
      // Aboard: the helm and the cabin keep no zone, so the same one may be landed in again.
      release(rooms);
      rooms = [];
      zone = null;
      if (!boarded) hold(residents.aboard);
      boarded = true;
      // Fixed dressing shares the preset pool with owned decor. Conservatively exercise all of it with each cabin.
      cabin = swap(cabin, [...pick(residents.cabins), ...residents.decor]);
      decor = swap(decor, decorOf());
    } else {
      // The cutaway: shown on a cabin and its decor, or put away (both given back).
      const shown = draw() < 0.7;
      cutaway = swap(cutaway, shown ? [...pick(residents.cabins), ...residents.decor] : []);
      cutawayDecor = swap(cutawayDecor, shown ? decorOf() : []);
    }
  }
  return { held, failure };
}

/**
 * The tours walk the pools by the client's own rule for a zone's packs, so that rule must name the zones' rooms and
 * ground and nothing else: a new kind of zone pack the client kept at the low end would leave a gap under whatever
 * loaded after it, and one of another kind at the high end would outlive the zone it loaded under.
 */
function checkZonePacks(residents: Residents): void {
  const zones = Object.values(residents.zones);
  const others = [...residents.boot, ...residents.aboard, ...zones.flatMap(({ exterior }) => exterior), ...residents.cabins.flat(), ...residents.decor];
  const wrong = new Set([...zones.flatMap(({ rooms }) => rooms).filter(id => !ZONE_PACK.test(id)), ...others.filter(id => ZONE_PACK.test(id))]);
  if (wrong.size) throw new Error(`the resident set and the client (src/client/view/pack-cache.ts ZONE_PACK) disagree on which packs are a zone's own: ${[...wrong].join(", ")}`);
}

/** Reject fixed measured capacities on the first allocator failure of any tour, including fragmentation; never resize or retry. */
export function checkTour(residents: Residents, counts: (id: string) => PoolCounts, capacity: PoolCounts): Tour {
  checkZonePacks(residents);
  const held = zero();
  for (let k = 0; k < TOURS; k++) {
    const toured = tour(residents, counts, capacity, TOUR_STEPS, k ? `resident-tour-${k}` : "resident-tour");
    if (toured.failure) throw new Error(`a ${TOUR_STEPS}-step tour of the resident set found no room for ${toured.failure}`);
    for (const pool of GEOMETRY_POOLS) held[pool] = Math.max(held[pool], toured.held[pool]);
  }
  return { held, failure: null };
}
