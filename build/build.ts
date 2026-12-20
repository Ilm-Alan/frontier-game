// generateAll(outDir, only?, failures?): writes the lazy ASSETS registry (build/registry.ts), one engine pack per asset.
// CLI: bun build/build.ts [--only <assetId>[,<assetId>…]] --out <dir> [--json] [--keep-going]
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { draftBake } from "./core/draft";
import { assetFile, EXTERIOR_BAKE_ASSET, isCabinLight, HULL_CHASE_FILE, HULL_SOLIDS_FILE, SOLIDS_FILE, STANDING_SUN_ASSET, ZONE_BAKES } from "./core/asset-file";
import { cached, CACHE, importGraph, writeWhole } from "./core/cache";
import { changedInputs, dataGuard, generatorKey, isDataModule, keyOfInputs, PACK_KEY_WRITER, packInputs, type PackInputs, type ReadsMemo } from "./core/pack-key";
import { generatePack } from "./core/generation";
import { pressureLine } from "./core/memory";
import type { AssetId, GeneratedAsset } from "./core/types";
import { readPack } from "../src/engine/pack";
import { decorPackId } from "../src/engine/assets";
import { cabinLightId, interiorDesignParts, interiorPackId, interiorParts } from "../src/shared/interior";
import { CONTENT } from "../src/shared/content";
import { roomSkies } from "../src/client/view/sky";
import type { PoolCounts } from "./core/scene-budget";
import type { ResidentComposition } from "./core/scene-budget-cache";
import { STANDING_STRUCTURES } from "../src/shared/standing-structures";
import { MOTION_PACK } from "../src/shared/station-motion";
import { ASSETS, DEV_ASSETS, DECOR_ROOTS, STATION_ZONE, ZONE_BAKE_SOURCES, type AssetSource } from "./registry";
import { PROPS_REGISTRY } from "./station/reads";
import { TERRAINS } from "./terrain/zones";
import { assertContentIntegration } from "../tools/lib/content-check";

export { STREAMED_BAKES } from "./core/asset-file";

/** Geometry packs rebuilt and promoted with the fixed-sun atlas: the structures' own, and the motion pack's rest poses. */
export const STANDING_BAKE_SOURCES: readonly string[] = [...new Set([...STANDING_STRUCTURES.map(structure => structure.pack),
  ...(STANDING_STRUCTURES.some(structure => structure.movers.length) ? [MOTION_PACK] : [])])];

/** Each ground zone's room packs: a zone's rooms are measured, checked for doubled planes and baked together, in its own coordinates. */
const ZONE_ROOM = (zone: string) => (source: AssetSource) => source.zone === zone;
const ROOM_ZONES = ZONE_BAKE_SOURCES.map(source => source.zone);

/** Pack production sources outside the generators' import graphs: changing the worker/registry also invalidates packs (`PACK_KEY_WRITER`, and the registry whole for what its rows feed the bakes). */
const PACK_WRITER = [...PACK_KEY_WRITER, "build/registry.ts"];
/** What writes the bakes beside their own code: the pack writers, and this file's assembly of a bake from its packs. */
const BAKE_WRITER = [...PACK_WRITER, "build/build.ts"];
/** Each room design's baked light (build/bake/cabin.ts) and the packs it is baked from: its core and every closure. */
export const CABIN_LIGHTS: readonly { id: AssetId; design: string; packs: readonly string[] }[] = Object.keys(CONTENT.rooms).map(design =>
  ({ id: cabinLightId(design) as AssetId, design, packs: interiorDesignParts(design).map(interiorPackId) }));

const BAKE_ENTRY = "build/bake/bake.ts";

/** A written asset, with its cache key and the files that key covers besides its entry's import graph. */
interface BuiltAsset extends GeneratedAsset { hash: string; entry: string; extra: readonly string[]; skip?: readonly string[] }

/** Each bake with the packs it is baked from: a zone's light from its rooms, Faraday's hull light, the standing sun. */
function bakeSources(): Map<AssetId, readonly string[]> {
  return new Map<AssetId, readonly string[]>([
    ...ROOM_ZONES.map(zone => [ZONE_BAKES[zone]! as AssetId, ASSETS.filter(ZONE_ROOM(zone)).map(source => source.id)] as const),
    [EXTERIOR_BAKE_ASSET, ["station-exterior"]],
    ...CABIN_LIGHTS.map(({ id, packs }) => [id, packs] as const),
    [STANDING_SUN_ASSET, STANDING_BAKE_SOURCES],
  ]);
}

/** The files a shipped asset is written as, including every transport patch its metadata actually lists. */
export function shippedFiles(id: string, parts: Readonly<Record<string, readonly string[]>> = {}): string[] {
  const source = ASSETS.find(each => each.id === id);
  return source ? [`${id}.pack`] : [assetFile(id), ...(parts[id] ?? [])];
}

/** A complete last-good promotion: rebuild paired assets together and retain every other shipped file. */
export interface LastGoodPlan { build: AssetId[]; fresh: string[]; keep: string[] }

/**
 * For a build that serves the last good packs and bakes (build/client/main.ts `--last-good`), given the files the last good
 * build holds (`have`, logical names): `build`, the shipped assets it lacks, with every bake made from one of them and
 * every pack such a bake is made from, so a bake and its packs always come from one build; `fresh`, the files those
 * write; `keep`, every other shipped file, taken from the last good build as it is.
 */
export function lastGoodPlan(have: ReadonlySet<string>, parts: Readonly<Record<string, readonly string[]>> = {}): LastGoodPlan {
  const bakes = bakeSources();
  const shipped = [...ASSETS.map(source => source.id), ...bakes.keys()];
  const build = new Set(shipped.filter(id => !shippedFiles(id, parts).every(file => have.has(file))));
  for (let grew = true; grew;) {
    grew = false;
    for (const [bake, packs] of bakes) {
      if (!build.has(bake) && !packs.some(pack => build.has(pack as AssetId))) continue;
      for (const id of [bake, ...packs] as AssetId[]) if (!build.has(id)) { build.add(id); grew = true; }
    }
  }
  const fresh = [...build].flatMap(id => shippedFiles(id, parts));
  return { build: [...build], fresh, keep: shipped.filter(id => !build.has(id)).flatMap(id => shippedFiles(id, parts)) };
}

/**
 * Writes `<outDir>/<assetId>.pack` for every shipped asset (or just those in `only`, with what they are built from),
 * each through the.generated/assets cache, and returns every asset it wrote. With `failures`, an asset whose generator throws
 * is recorded there and the rest still build (its last good pack, if any, stays in `outDir`); without it the first
 * failure throws.
 */
export async function generateAll(outDir: string, only?: readonly AssetId[], failures?: { id: AssetId; error: string }[]): Promise<BuiltAsset[]> {
  await assertContentIntegration();
  const wanted = only && new Set<string>(only);
  const zoneBakes = ROOM_ZONES.filter(zone => !wanted || wanted.has(ZONE_BAKES[zone]!));
  const exteriorBake = !wanted || wanted.has(EXTERIOR_BAKE_ASSET);
  const standingBake = !wanted || wanted.has(STANDING_SUN_ASSET);
  const cabinLights = CABIN_LIGHTS.filter(({ id }) => !wanted || wanted.has(id));
  const known = [...ASSETS, ...DEV_ASSETS];
  const unknown = only?.filter(id => !known.some(source => source.id === id) && !Object.values(ZONE_BAKES).includes(id) && id !== EXTERIOR_BAKE_ASSET && id !== STANDING_SUN_ASSET && !isCabinLight(id));
  if (unknown?.length) throw new Error(`Unknown asset ${unknown.join(", ")}; known: ${known.map(source => source.id).join(", ")}, ${Object.values(ZONE_BAKES).join(", ")}, ${EXTERIOR_BAKE_ASSET}, ${STANDING_SUN_ASSET}`);
  // A bake builds only its own source packs; untouched zones retain their measured collision.
  const sources = !wanted ? ASSETS : known.filter(source => wanted.has(source.id)
    || (source.zone !== undefined && zoneBakes.includes(source.zone)) || (exteriorBake && source.id === "station-exterior")
    || (standingBake && STANDING_BAKE_SOURCES.includes(source.id)) || cabinLights.some(({ packs }) => packs.includes(source.id)));
  if (sources.length) await mkdir(outDir, { recursive: true });
  const generated: BuiltAsset[] = [];
  const memo: ReadsMemo = new Map();
  for (const source of sources) {
    try {
      generated.push(await generateOne(source, outDir, memo));
    } catch (error) {
      if (!failures) throw error;
      failures.push({ id: source.id, error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  if (zoneBakes.length) {
    const roomsOf = (zone: string) => generated.filter(asset => ASSETS.some(source => source.id === asset.id && ZONE_ROOM(zone)(source)));
    const whole = (zone: string) => roomsOf(zone).length === ASSETS.filter(ZONE_ROOM(zone)).length;

    try {
      if (!zoneBakes.every(whole)) throw new Error(`${SOLIDS_FILE}: a room failed to build`);
      // Imported here, as the generators and the baker are, so loading the registry never evaluates it.
      const { writeSolids } = await import("./station/solids");
      if (await writeSolids(outDir, zoneBakes.map(zone => ({ zone, rooms: roomsOf(zone) })))) console.error(`${SOLIDS_FILE}: the props' solids changed`);
    } catch (error) {
      if (!failures) throw error;
      console.error(`${SOLIDS_FILE}: FAILED, the last good solids stay\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    }
    for (const zone of zoneBakes) {
      const rooms = roomsOf(zone), asset = ZONE_BAKES[zone]! as AssetId;
      // No plane drawn twice across the zone: two rooms' packs, or (Faraday) a room's and the exterior's standing round
      // it, drawing one fail the build, as a room drawing one twice fails its own generator (build/station/room.ts
      // `planesDrawnTwice`). Under `failures` it is printed, like the solids.
      try {
        if (!whole(zone)) throw new Error(`${zone} planes: a room failed to build`);
        await checkStationPlanes(outDir, zone, rooms, zone === STATION_ZONE ? generated.find(built => built.id === "station-windows") : undefined);
      } catch (error) {
        if (!failures) throw error;
        console.error(`${zone} planes: FAILED\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      }
      try {
        generated.push(await generateBake(outDir, zone, rooms));
      } catch (error) {
        if (!failures) throw error;
        failures.push({ id: asset, error: error instanceof Error ? error.stack ?? error.message : String(error) });
      }
    }
  }
  if (exteriorBake) {
    try {
      const exterior = generated.find(asset => asset.id === "station-exterior");
      if (!exterior) throw new Error(`${EXTERIOR_BAKE_ASSET}: station-exterior failed to build`);
      // The registry must load without evaluating generators or the baker (shot-daemon discovery).
      const { bakeExterior } = await import("./bake/exterior");
      const { bytes, parts, hash } = await bakeExterior(readPack(await Bun.file(exterior.file).arrayBuffer(), exterior.file), { parts: true, draft: draftBake(), log: line => console.error(line) });
      const file = join(outDir, assetFile(EXTERIOR_BAKE_ASSET));
      for (const [name, bytes] of Object.entries(parts)) await writeChanged(join(outDir, name), bytes);
      await writeChanged(file, bytes);
      generated.push({ id: EXTERIOR_BAKE_ASSET, file, hash, entry: "build/bake/exterior.ts",
        extra: [...new Set([...await importGraph(exterior.entry), ...await importGraph("build/bake/tree.ts"), "build/bake/gpu-page.ts", ...BAKE_WRITER])].sort(),
        stats: { triangles: 0, vertices: 0, clusters: 0, bytes: bytes.byteLength + Object.values(parts).reduce((n, part) => n + part.byteLength, 0) }, fromCache: false });
    } catch (error) {
      if (!failures) throw error;
      failures.push({ id: EXTERIOR_BAKE_ASSET, error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  if (standingBake) {
    try {
      const sources = generated.filter(asset => STANDING_BAKE_SOURCES.includes(asset.id));
      const packs = new Map(await Promise.all(sources.map(async asset => [asset.id, readPack(await Bun.file(asset.file).arrayBuffer(), asset.file)] as const)));
      // Lazy loading is required: shot discovery reads the registry before evaluating any generator runtime.
      const { bakeStanding } = await import("./bake/standing");
      const { bytes, hash } = await bakeStanding(packs, { log: line => console.error(line) });
      const file = join(outDir, assetFile(STANDING_SUN_ASSET));
      await writeChanged(file, bytes);
      generated.push({ id: STANDING_SUN_ASSET, file, hash, entry: "build/bake/standing.ts",
        extra: [...new Set((await Promise.all(sources.map(source => importGraph(source.entry)))).flat())].sort(),
        stats: { triangles: 0, vertices: 0, clusters: 0, bytes: bytes.byteLength }, fromCache: false });
    } catch (error) {
      if (!failures) throw error;
      failures.push({ id: STANDING_SUN_ASSET, error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  if (cabinLights.length) {
    // Every design whose packs all built, on one GPU session; the rest fail as their packs did.
    const built = cabinLights.filter(({ packs }) => packs.every(pack => generated.some(asset => asset.id === pack)));
    for (const { id } of cabinLights.filter(light => !built.includes(light)))
      if (failures) failures.push({ id, error: `${id}: a room part failed to build` });
      else throw new Error(`${id}: a room part failed to build`);
    try {
      if (built.length) {
        // The registry must load without evaluating generators or the baker (shot-daemon discovery).
        const { bakeCabinLights } = await import("./bake/cabin");
        const lights = await bakeCabinLights(outDir, built.map(({ design }) => design), { draft: draftBake(), log: line => console.error(line) });
        const extra = [...new Set([...await importGraph("build/ship/interiors/packs.ts"), ...await importGraph("build/bake/tree.ts"), "build/bake/gpu-page.ts", ...BAKE_WRITER])].sort();
        for (const { id, design } of built) {
          const { bytes, hash, baked } = lights.get(design)!, file = join(outDir, assetFile(id));
          await writeChanged(file, bytes);
          generated.push({ id, file, hash, entry: "build/bake/cabin.ts", extra, stats: { triangles: 0, vertices: 0, clusters: 0, bytes: bytes.byteLength }, fromCache: baked === 0 });
        }
      }
    } catch (error) {
      if (!failures) throw error;
      for (const { id } of built) failures.push({ id, error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  // The moving hulls' and loads' parts (build/ship/solids.ts) from the ship and cargo just drawn: parts that disagree
  // with their drawing fail the build; under `failures` it is printed and the last good parts stay. Then the hulls'
  // chase scales from the ship alone. Imported here, as the props' solids are, so loading the registry never evaluates it.
  const ship = generated.find(asset => asset.id === "ship"), cargo = generated.find(asset => asset.id === "space-cargo");
  if (ship && cargo) {
    try {
      const { writeHullSolids } = await import("./ship/solids");
      if (await writeHullSolids(outDir, { ship: ship.hash, cargo: cargo.hash })) console.error(`${HULL_SOLIDS_FILE}: the hulls' parts changed`);
    } catch (error) {
      if (!failures) throw error;
      console.error(`${HULL_SOLIDS_FILE}: FAILED, the last good parts stay\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    }
  }
  if (ship) {
    try {
      const { writeHullChase } = await import("./ship/solids");
      if (await writeHullChase(outDir, ship.hash)) console.error(`${HULL_CHASE_FILE}: the hulls' chase scales changed`);
    } catch (error) {
      if (!failures) throw error;
      console.error(`${HULL_CHASE_FILE}: FAILED, the last good scales stay\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    }
  }
  try {
    await checkSceneBudget(outDir);
  } catch (error) {
    if (!failures) throw error;
    console.error(`resident packs: FAILED\n${error instanceof Error ? error.message : String(error)}`);
  }
  return generated;
}

let sceneComposition: ResidentComposition | undefined;

/**
 * Measure the resident packs' scene capacities and gate them on the fixed allocator tour, logging both. Resolve
 * logical pack names against `outDir` by default, or against a publisher's actual files (including last-good packs).
 * Reuse unchanged headers/composition and successful allocator gates; null only when a required pack is unavailable.
 */
export async function checkSceneBudget(outDir: string, resolvePack: (name: string) => string | null = name => join(outDir, name)): Promise<PoolCounts | null> {
  // Imported here, as the generators are, so loading the registry never evaluates them.
  const [{ ACTOR_PACKS, SHIP_PACKS }, { windowPacks }, { GEOMETRY_POOLS, TOURS, TOUR_STEPS, maxCapacity, modularCabins, checkGeometryBuffers }, { residentSceneBudget }] = await Promise.all([
    import("../src/client/view/index"), import("../src/client/view/station"), import("./core/scene-budget"), import("./core/scene-budget-cache"),
  ]);
  // A zone's scene holds its rooms' packs and its open ground's; a zone without rooms has no windows to look out of.
  const zones = Object.fromEntries([...new Set([...ROOM_ZONES, ...TERRAINS.map(({ zone }) => zone)])].map(zone => [zone, {
    rooms: [...ASSETS.filter(ZONE_ROOM(zone)), ...TERRAINS.filter(terrain => terrain.zone === zone)].map(({ id }) => id),
    exterior: ROOM_ZONES.includes(zone) ? windowPacks(zone) : [],
  }]));
  const parts = interiorParts();
  const key = JSON.stringify([ACTOR_PACKS, SHIP_PACKS, zones, maxCapacity(), parts, DECOR_ROOTS, ASSETS.map(({ id }) => id)]);
  if (sceneComposition?.key !== key) {
    sceneComposition = { key, packs: ASSETS.map(({ id }) => id), residents: counts => {
      // Includes every seal of each shared design, even when its active instances use different socket masks.
      const cabins = modularCabins(counts);
      const decor = DECOR_ROOTS.map(decorPackId), boot = [...ACTOR_PACKS, ...SHIP_PACKS, "chest"];
      const placed = new Set([...boot, ...Object.values(zones).flatMap(({ rooms, exterior }) => [...rooms, ...exterior]), ...parts.map(interiorPackId), ...decor]);
      // What is left of the shipped packs stays from the first time aboard: Sol's set, the cargo, the pets.
      return { boot, aboard: ASSETS.map(({ id }) => id).filter(id => !placed.has(id)), zones, cabins, decor };
    } };
  }
  const budget = await residentSceneBudget(sceneComposition, resolvePack);
  if (!budget) return null;
  const { capacity, each, toured } = budget;
  checkGeometryBuffers(capacity);
  const report = (total: PoolCounts) =>
    GEOMETRY_POOLS.map(pool => `${pool} ${total[pool]} of ${capacity[pool]} (${(100 * total[pool] / capacity[pool]).toFixed(1)}%)`).join(", ");
  console.error(`resident packs, each zone's heaviest scene:\n${each.map(({ zone, total }) => `  ${zone}: ${report(total)}`).join("\n")}\n  ${TOURS} tours of ${TOUR_STEPS} steps held at most: ${report(toured.held)}`);
  return capacity;
}

/** Bakes a zone's light from its rooms just written to `outDir`, each room's part through the cache. */
async function generateBake(outDir: string, zone: string, rooms: readonly BuiltAsset[]): Promise<BuiltAsset> {
  const id = ZONE_BAKES[zone]! as AssetId;
  if (rooms.length !== ASSETS.filter(ZONE_ROOM(zone)).length) throw new Error(`${id}: a room failed to build`);
  // Its rooms' files are those their keys cover (BuiltAsset.extra), not the builders a room's registry lists besides.
  const graphs = await Promise.all([...["build/bake/bake.ts", "build/bake/tree.ts", "build/bake/gpu-page.ts"].map(entry => importGraph(entry)),
    ...rooms.map(room => importGraph(room.entry, { has: file => room.skip?.includes(file) ?? false }))]);
  const extra = [...new Set([...graphs.flat(), ...rooms.flatMap(room => room.extra), ...BAKE_WRITER, "src/client/view/sky.ts", "src/engine/space.ts", "src/shared/orbit.ts", "src/shared/space.ts", "content/systems/sol.ts"])].sort();
  const { bakeStation, roomPacks } = await import("./bake/bake");
  const bakeStarted = performance.now();
  const { bytes, parts, baked, hash } = await bakeStation(await roomPacks(outDir, zone), { zone, skies: roomSkies(zone), parts: true, draft: draftBake(), log: line => console.error(line) });
  performance.measure("gen:bake", { start: bakeStarted });
  const file = join(outDir, assetFile(id));
  for (const [name, bytes] of Object.entries(parts)) await writeChanged(join(outDir, name), bytes);
  await writeChanged(file, bytes);
  return { id, file, stats: { triangles: 0, vertices: 0, clusters: 0, bytes: bytes.byteLength + Object.values(parts).reduce((n, part) => n + part.byteLength, 0) }, fromCache: baked.length === 0, hash, entry: BAKE_ENTRY, extra };
}

/**
 * Throws, listing every one, where two of the rooms' packs just written to `outDir`, or one and the ground-window
 * dressing (`exterior`, when built with them), draw one plane a room can see. The independently composed orbital
 * hull never co-renders with these rooms. Cached by the packs' keys and the check's sources.
 */
async function checkStationPlanes(outDir: string, zone: string, rooms: readonly BuiltAsset[], exterior?: BuiltAsset): Promise<void> {
  // Imported here, as writeSolids is, so loading the build never evaluates the station's generators.
  const { solidsReads } = await import("./station/solids");
  // The check is solids.ts's `packMeshes` and room.ts's `planesDrawnTwice`; the props registry stays out of it.
  const code = await generatorKey({ id: "station-planes", entry: "build/station/solids.ts", extra: await importGraph("build/station/room.ts", { has: file => file === PROPS_REGISTRY || isDataModule(file) }), reads: solidsReads });
  const packs = exterior ? [...rooms, exterior] : rooms;
  const key = new Bun.CryptoHasher("sha256").update([code, zone, ...packs.map(pack => `${pack.id}:${pack.hash}`)].join("\n")).digest("hex");
  await cached("station-planes" as AssetId, key, async () => {
    // Imported here, as the generators are, so loading the registry never evaluates them.
    const [{ packMeshes }, { planesDrawnTwice }, { ZONE_LAYOUTS }, { SPACE_MODELS }] = await Promise.all([
      import("./station/solids"), import("./station/room"), import("../src/shared/world"), import("../src/shared/space"),
    ]);
    const drawn = await Promise.all(packs.map(async ({ id, file }) => ({
      id, parts: packMeshes(readPack(await Bun.file(file).arrayBuffer(), file), id === exterior?.id ? SPACE_MODELS.station.windowRoot : undefined),
    })));
    const fights = planesDrawnTwice(drawn, ZONE_LAYOUTS[zone]!, true);
    if (fights.length) throw new Error(`${zone}'s packs draw faces in one plane (z-fighting):\n  ${fights.join("\n  ")}`);
    return new TextEncoder().encode("no plane drawn twice\n");
  }, undefined, "txt");
}

async function generateOne(source: AssetSource, outDir: string, memo: ReadsMemo): Promise<BuiltAsset> {
  let fromCache = true;
  // A pack keyed by the builders it uses (AssetSource.registry) is stamped by those, and its registry stays out of the walk.
  const registry = source.registry, skip = registry && [registry.module];
  const builders = await Promise.all((registry?.builders() ?? []).map(builder => importGraph(builder, { has: file => file === registry!.module })));
  const extra = [...new Set([...source.extra, ...PACK_WRITER, ...builders.flat()])];
  const guard = await dataGuard(source);
  const inputs = await packInputs(source, memo), key = keyOfInputs(inputs);
  const earlier = await readInputs(source.id);
  const bytes = await cached(source.id, key, async () => {
    fromCache = false;
    console.error(`${source.id}: stale, rebuilding`);
    console.error(`${source.id}: changed inputs: ${reasonOf(changedInputs(earlier, inputs))}`);
    const started = performance.now();
    const bytes = await generatePack(source.id);
    performance.measure("gen:generate", { start: started });
    return bytes;
  }, async () => await dataGuard(source) === guard ? keyOfInputs(await packInputs(source, memo)) : "data changed while generating");
  if (JSON.stringify(earlier) !== JSON.stringify(inputs)) await storeInputs(source.id, inputs);
  const file = join(outDir, `${source.id}.pack`);
  await writeChanged(file, bytes);
  const pack = readPack(bytes.buffer, file);
  const { counts } = pack.json;
  const stats = { triangles: counts.triangles, vertices: counts.vertices, clusters: counts.clusters, bytes: bytes.byteLength };

  const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  return { id: source.id, file, stats, fromCache, hash, entry: source.entry, extra, skip };
}

/** The inputs a pack's cached bytes were keyed on, kept beside them so a rebuild can say which input moved. */
const inputsFile = (id: string) => join(CACHE, `${id}.inputs.json`);
async function readInputs(id: string): Promise<PackInputs | undefined> {
  const file = Bun.file(inputsFile(id));
  return await file.exists() ? await file.json().catch(() => undefined) : undefined;
}
async function storeInputs(id: string, inputs: PackInputs): Promise<void> {
  await mkdir(CACHE, { recursive: true });
  await writeWhole(inputsFile(id), JSON.stringify(inputs));
}
/** The changed inputs for a log line: the first few, then a count. */
const reasonOf = (changed: readonly string[]) => changed.length > 6 ? `${changed.slice(0, 6).join(", ")} and ${changed.length - 6} more` : changed.join(", ") || "inputs unchanged; output not cached";

/**
 * Writes `file` whole (atomically: a page loading it never reads half), unless it already holds exactly `bytes`: a
 * build of cached assets reads them but never rewrites hundreds of megabytes it would only put back.
 */
async function writeChanged(file: string, bytes: Uint8Array): Promise<void> {
  const present = Bun.file(file);
  if (present.size === bytes.byteLength && await present.exists() && Buffer.from(await present.arrayBuffer()).equals(bytes)) return;
  await writeWhole(file, bytes);
}

if (import.meta.main) {
  const pressure = pressureLine();
  if (pressure) console.error(pressure);
  const { values } = parseArgs({ options: {
    only: { type: "string" }, out: { type: "string" }, json: { type: "boolean", default: false }, "keep-going": { type: "boolean", default: false },
  } });
  if (!values.out) throw new Error("Usage: bun build/build.ts [--only <assetId>[,<assetId>…]] --out <dir> [--json] [--keep-going]");
  const failed: { id: AssetId; error: string }[] = [];
  const assets = await generateAll(values.out, values.only?.split(",") as AssetId[] | undefined, values["keep-going"] ? failed : undefined);
  const ms = {
    generate: Math.round(performance.getEntriesByName("gen:generate").reduce((sum, entry) => sum + entry.duration, 0)),
    bake: Math.round(performance.getEntriesByName("gen:bake").reduce((sum, entry) => sum + entry.duration, 0)),
  };
  if (values.json) console.log(JSON.stringify({ assets, failed, ms }));
  else {
    for (const { id, file, stats, fromCache } of assets)
      console.log(`${id}: ${file} ${stats.triangles} triangles, ${stats.clusters} clusters, ${stats.bytes} B${fromCache ? " (cached)" : ""}`);
    for (const { id, error } of failed) console.error(`${id}: FAILED\n${error}`);
  }
}
