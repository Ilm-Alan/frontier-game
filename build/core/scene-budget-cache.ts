// Reuse the resident allocator gate by the inputs it actually consumes, not by a build-wide timestamp.
import { open, stat, type FileHandle } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { CACHE, cacheRead, cacheWrite } from "./cache";
import { generatorKey, type PackReads } from "./pack-key";
import { checkTour, GEOMETRY_POOLS, measuredCapacity, scenes, type PoolCounts, type Residents, type Scene, type Tour } from "./scene-budget";
import type { AssetId } from "./types";
import type { PackJson } from "../../src/engine/pack-format";
import { loadedGeometryPools } from "../../src/engine/assets";
import { CONTENT, HELM_ABILITIES, LEVEL_MAX, SHIP_STOCK, UPGRADE_KINDS } from "../../src/shared/content";
import { flightStats } from "../../src/shared/flight";
import { interiorDesignParts, interiorPackId } from "../../src/shared/interior";

/** What the budget's policy reads of the data modules: the cabins' rooms and the ships and upgrades sizing them. */
const policyReads = (): PackReads => ({
  "CONTENT.rooms": CONTENT.rooms, "CONTENT.ships": CONTENT.ships, "CONTENT.upgrades": CONTENT.upgrades, LEVEL_MAX, HELM_ABILITIES, SHIP_STOCK, UPGRADE_KINDS,
  interiorDesignParts: String(interiorDesignParts), interiorPackId: String(interiorPackId), loadedGeometryPools: String(loadedGeometryPools), flightStats: String(flightStats),
});

export interface SceneBudget { readonly capacity: PoolCounts; readonly each: readonly Scene[]; readonly toured: Tour }
/** Fingerprint compact composition inputs; select extremal modular residents only after reading pack counts. */
export interface ResidentComposition {
  readonly key: string;
  readonly packs: readonly string[];
  readonly residents: (counts: (id: string) => PoolCounts) => Residents;
}
const headers = new Map<string, { identity: string; counts: PoolCounts }>();
let last: { key: string; dir: string; budget: SceneBudget } | undefined;
const pending = new Map<string, Promise<SceneBudget>>();
let policy: Promise<string> | undefined;
const CACHE_ID = "resident-scene-budget" as AssetId;
const identityOf = (info: BigIntStats): string => `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;

async function identity(path: string): Promise<string | null> {
  try { return identityOf(await stat(path, { bigint: true })); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null; throw error; }
}

/** Read a stable header through its open descriptor; renames cannot attach another file's counts to this identity. */
async function header(path: string, expected: string): Promise<PoolCounts | null | undefined> {
  const hit = headers.get(path);
  if (hit?.identity === expected) return hit.counts;
  let file: FileHandle;
  try { file = await open(path, "r"); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null; throw error; }
  try {
    if (identityOf(await file.stat({ bigint: true })) !== expected) return undefined;
    const prefix = Buffer.allocUnsafe(8);
    const { bytesRead } = await file.read(prefix, 0, 8, 0);
    if (bytesRead !== 8) throw new Error(`${path}: incomplete pack header`);
    const bytes = Buffer.allocUnsafe(prefix.readUInt32LE(4));
    let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, 8 + offset);
      if (!read.bytesRead) throw new Error(`${path}: incomplete pack header JSON`);
      offset += read.bytesRead;
    }
    if (identityOf(await file.stat({ bigint: true })) !== expected) return undefined;
    const json: PackJson = JSON.parse(bytes.toString("utf8"));
    const counts = Object.fromEntries(GEOMETRY_POOLS.map(pool => [pool, json.counts[pool]])) as unknown as PoolCounts;
    headers.set(path, { identity: expected, counts });
    return counts;
  } finally {
    await file.close();
  }
}

/**
 * Null only for an unavailable required pack. Unchanged files reuse their header counts; unchanged composition,
 * counts and allocator sources reuse the successful gate, including across generator/publication processes.
 * Recheck file identities before returning so a replacement during measurement cannot publish a stale budget.
 */
export async function residentSceneBudget(composition: ResidentComposition, resolvePack: (name: string) => string | null,
  dir = CACHE): Promise<SceneBudget | null> {
  const ids = composition.packs;
  const paths = ids.map(id => resolvePack(`${id}.pack`));
  if (paths.some(path => path === null)) return null;
  const files = paths as string[];
  const code = await (policy ??= generatorKey({ id: "scene-budget", entry: "build/core/scene-budget.ts", reads: policyReads,
    extra: ["build/core/scene-budget-cache.ts", "build/build.ts", "src/shared/interior.ts", "src/engine/assets.ts"] })
    .catch(error => { policy = undefined; throw error; }));
  for (;;) {
    const before = await Promise.all(files.map(identity));
    if (before.some(value => value === null)) return null;
    const counts = await Promise.all(files.map((path, i) => header(path, before[i]!)));
    if (counts.some(value => value === null)) return null;
    if (counts.some(value => value === undefined)) continue;
    const key = new Bun.CryptoHasher("sha256").update(JSON.stringify([code, composition.key, ids.map((id, i) => [id, counts[i]])])).digest("hex");
    let budget = last?.key === key && last.dir === dir ? last.budget : undefined;
    if (!budget) {
      const flightKey = `${dir}\0${key}`;
      let work = pending.get(flightKey);
      if (!work) {
        work = (async () => {
          const stored = await cacheRead(CACHE_ID, key, "json", dir);
          let measured: SceneBudget;
          if (stored) measured = JSON.parse(new TextDecoder().decode(stored)) as SceneBudget;
          else {
            const byId = new Map(ids.map((id, i) => [id, counts[i]!]));
            const count = (id: string) => byId.get(id)!;
            const residents = composition.residents(count);
            const each = scenes(residents, count), capacity = measuredCapacity(each);
            measured = { each, capacity, toured: checkTour(residents, count, capacity) };
            await cacheWrite(CACHE_ID, key, "json", new TextEncoder().encode(JSON.stringify(measured)), dir);
          }
          last = { key, dir, budget: measured };
          return measured;
        })();
        pending.set(flightKey, work);
      }
      try { budget = await work; }
      finally { if (pending.get(flightKey) === work) pending.delete(flightKey); }
    }
    const after = await Promise.all(files.map(identity));
    if (after.some(value => value === null)) return null;
    if (after.some((value, i) => value !== before[i])) continue;
    return budget;
  }
}
