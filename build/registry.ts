// Lazy asset registry: authority validation reads dependencies without loading builders or browser rendering.
import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { AssetDocument } from "./core/mesh";
import type { AssetId } from "./core/types";
import { decorPackId } from "../src/engine/assets";
import { interiorPackId, interiorParts } from "../src/shared/interior";
import { CONTENT, type Zone } from "../src/shared/content";
import { ZONE_LAYOUTS } from "../src/shared/world";
import { ZONE_BAKES } from "../src/shared/look";
import type { KeyedRegistry, PackReads } from "./core/pack-key";
import { chestReads, fenceLayouts, fenceWindowLayouts, PROPS_REGISTRY, roomBuilders, roomReads, windowReads } from "./station/reads";
import { decorItemReads, haulLineupReads, interiorReads, shipReads } from "./ship/reads";
import { depotReads, enemyReads, landmarkReads, motionReads } from "./space/reads";
import { machineReads } from "./machines/kit/reads";
import { weaponReads } from "./weapons/kit/reads";
import { personReads } from "./person/reads";
import { terrainGenerator, TERRAINS } from "./terrain/zones";
const ROOT = resolve(import.meta.dir, "..");
/**
 * The decor packs the items and the zones' world changes draw from (`decor:<name>`; pets are in their own pack), each shipped
 * alone: a hand-made preset (build/decor) or a recipe item, a room's furniture or dressing or a fixture
 * (build/ship/interiors/items.ts).
 */
export const DECOR_ROOTS = [...new Set([
  ...Object.values(CONTENT.items).flatMap(item => item.kind === "DECOR" && item.model.startsWith("decor:") ? [item.model] : []),
  ...Object.values(CONTENT.zones).flatMap(zone => zone.worldChanges?.map(({ model }) => model) ?? []),
])].sort();
/** The recipe items by their pack root. */
const RECIPES = new Map(Object.values(CONTENT.items).flatMap(item => item.kind === "DECOR" && item.recipe ? [[item.model, item] as const] : []));

type Output = AssetDocument | readonly AssetDocument[];

export interface AssetSource {
  id: AssetId;
  /** The generator module, repo-relative: its import graph, short of the data modules, is the cache key's code. */
  entry: string;
  /** Non-code inputs (PNGs) that the import graph does not reach. */
  extra: readonly string[];
  /**
   * The data the generator reads (content, the shared data tables: build/core/pack-key.ts `DATA_FILES`), keyed by export
   * name (`CONTENT.items`, `ROOM_LOOKS`), hashed into the pack's key beside the generator's code. A generator that
   * reads data no key covers fails the build.
   */
  reads(): PackReads;
  /** One document, or one per root of a multi-root asset (writePack). */
  generate(): Promise<Output>;
  /** A registry the generator imports whole but runs only part of: its pack is keyed by the builders it uses (`KeyedRegistry`). */
  registry?: KeyedRegistry;
  /** A room's pack: its ground zone. Faraday Station's rooms bake, measure and check together (`STATION_ROOM`). */
  zone?: string;
}

/** Where the room generators stand: build/station/rooms/<room>.ts, a room's id in kebab case (`GARDEN_TERRACE` → `garden-terrace`). */
export const ROOMS_DIR = join(import.meta.dir, "station/rooms");
/**
 * The pack of every room of `zones` (their `presentation.rooms`) that has a generator file in `dir`, which exports the
 * one `generate…` function that draws it. A room without a file has no pack: the content gate names it.
 */
export function roomAssets(zones: Iterable<Zone>, dir = ROOMS_DIR): AssetSource[] {
  return [...zones].flatMap(zone => zone.presentation.rooms.flatMap((room): AssetSource[] => {
    const file = room.toLowerCase().replaceAll("_", "-"), module = join(dir, file);
    if (!existsSync(`${module}.ts`)) return [];
    return [{
      id: `room-${file}`, zone: zone.id, entry: relative(ROOT, `${module}.ts`), extra: [], reads: () => roomReads(zone.id, room),
      registry: { module: PROPS_REGISTRY, builders: () => roomBuilders(zone.id, room) },
      generate: async () => {
        const exports = await import(module) as Record<string, unknown>;
        const names = Object.keys(exports).filter(name => name.startsWith("generate"));
        if (names.length !== 1) throw new Error(`${file}.ts must export exactly one generate… function for ${room}, has ${names.length}`);
        // The pack's key covers its own layouts and its links', not the neighbours': a neighbour's props are unreadable meanwhile.
        const unfence = fenceLayouts(zone.id, room);
        try { return await (exports[names[0]!] as () => Output)(); } finally { unfence(); }
      },
    }];
  }));
}
/** The zone whose rooms look out on the station's own window neighbourhood (station-windows, plated rooms): the one that is not a depot. */
export const STATION_ZONE = Object.values(CONTENT.zones).find(zone => zone.windows?.exterior.model === "STATION")!.id;

/** Every asset the shipped build generates. */
export const ASSETS: readonly AssetSource[] = [
  ...roomAssets(Object.values(CONTENT.zones)),
  // Each open ground's drawn grid, unbaked: its grid file is a small asset (build/terrain/files.ts).
  ...TERRAINS.map((source): AssetSource => ({
    id: source.id, entry: source.entry, extra: source.extra, reads: () => ({}), generate: async () => (await terrainGenerator(source)).generateTerrain(source.id),
  })),
  { id: "machines", entry: "build/machines/kit/pack.ts", extra: [], reads: machineReads, generate: async () => (await import("./machines/kit/pack")).generateMachines() },
  { id: "ship", entry: "build/ship/ship.ts", extra: [], reads: shipReads, generate: async () => (await import("./ship/ship")).generateShips() },
  // Shared authored cores and small socket closures; each design's shell is baked at build (build/bake/cabin.ts).
  ...interiorParts().map((part): AssetSource => ({
    id: interiorPackId(part), entry: "build/ship/interiors/packs.ts", extra: [], reads: () => interiorReads(part), generate: async () => (await import("./ship/interiors/packs")).generateInteriorPack(part),
  })),
  { id: "station-exterior", entry: "build/space/exterior.ts", extra: [], reads: () => ({}), generate: async () => (await import("./space/exterior")).generateExterior() },
  {
    id: "station-windows", entry: "build/space/window-view.ts", extra: [],
    reads: () => windowReads(STATION_ZONE),
    generate: async () => {
      const unfence = fenceWindowLayouts(STATION_ZONE);
      try { return await (await import("./space/window-view")).generateWindowView(ZONE_LAYOUTS[STATION_ZONE]!); } finally { unfence(); }
    },
  },
  { id: "space-rocks", entry: "build/space/rocks.ts", extra: [], reads: () => ({}), generate: async () => (await import("./space/rocks")).generateRocks() },
  { id: "space-wreck", entry: "build/space/wreck.ts", extra: [], reads: () => ({}), generate: async () => (await import("./space/wreck")).generateWreck() },
  { id: "space-beacon", entry: "build/space/beacon.ts", extra: [], reads: () => ({}), generate: async () => (await import("./space/beacon")).generateBeaconPack() },
  { id: "space-depots", entry: "build/space/depots.ts", extra: [], reads: depotReads, generate: async () => (await import("./space/depots")).generateDepots() },
  { id: "space-cargo", entry: "build/space/cargo.ts", extra: [], reads: () => ({}), generate: async () => (await import("./space/cargo")).generateCargo() },
  { id: "space-enemies", entry: "build/space/enemies.ts", extra: [], reads: enemyReads, generate: async () => (await import("./space/enemies")).generateEnemies() },
  { id: "space-landmarks", entry: "build/space/landmarks.ts", extra: [], reads: landmarkReads, generate: async () => (await import("./space/landmarks")).generateLandmarks() },
  { id: "space-motion", entry: "build/space/motion.ts", extra: [], reads: motionReads, generate: async () => (await import("./space/motion")).generateMotion() },
  { id: "person", entry: "build/person/person.ts", extra: [], reads: personReads, generate: async () => (await import("./person/person")).generatePerson() },
  { id: "weapons", entry: "build/weapons/kit/pack.ts", extra: [], reads: weaponReads, generate: async () => (await import("./weapons/kit/pack")).generateWeapons() },
  { id: "pets", entry: "build/pets/pets.ts", extra: [], reads: () => ({}), generate: async () => (await import("./pets/pets")).generatePets() },
  ...DECOR_ROOTS.map((root): AssetSource => {
    const item = RECIPES.get(root);
    return item
      ? { id: decorPackId(root), entry: "build/ship/interiors/items.ts", extra: [], reads: () => decorItemReads(item), generate: async () => (await import("./ship/interiors/items")).generateDecorItem(root) }
      : { id: decorPackId(root), entry: "build/decor/decor.ts", extra: [], reads: () => ({}), generate: async () => (await import("./decor/decor")).generateDecorRoot(root) };
  }),
  { id: "chest", entry: "build/station/chest.ts", extra: [], reads: chestReads, generate: async () => (await import("./station/chest")).generateChest() },
];
/** The zone bakes the build produces, derived only from zones with registered room generators. */
export const ZONE_BAKE_SOURCES = [...new Set(ASSETS.flatMap(source => source.zone ? [source.zone] : []))]
  .map(zone => ({ zone, id: ZONE_BAKES[zone] }));

export const DEV_ASSETS: readonly AssetSource[] = [
  { id: "dev-test-solids", entry: "build/preview/dev-assets.ts", extra: [], reads: () => ({}), generate: async () => (await import("./preview/dev-assets")).testSolids() },
  { id: "dev-light-room", entry: "build/preview/dev-assets.ts", extra: [], reads: () => ({}), generate: async () => (await import("./preview/dev-assets")).lightRoom() },
  { id: "dev-haul-lineup", entry: "build/preview/haul-lineup.ts", extra: [], reads: haulLineupReads, generate: async () => (await import("./preview/haul-lineup")).haulLineup() },

  { id: "decor", entry: "build/decor/decor.ts", extra: [], reads: () => ({}), generate: async () => (await import("./decor/decor")).generateDecor() },
];
