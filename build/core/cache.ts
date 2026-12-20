// Generated engine packs cached by the hash of everything that can change them.
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { BAKE_ASSET, MEASURED_FILES } from "./asset-file";
import type { AssetId } from "./types";

/** What the cache holds: a generated asset, or one room's part of the station's bake (build/bake/bake.ts). */
type CacheId = AssetId | `${typeof BAKE_ASSET}-${string}`;

/** Bump when the generator's output changes for a reason its sources do not show (a tool behaviour, say). */
const GENERATOR_VERSION = 1;
const ROOT = resolve(import.meta.dir, "../..");
export const CACHE = join(ROOT, ".generated/assets");
const transpiler = new Bun.Transpiler({ loader: "ts" });
/**
 * Each script's imports as scanned, by absolute path, read again when the file changes (its modified time and size):
 * every pack's key walks a graph, and most graphs share most of their files, so a build scans each file once.
 */
const scanned = new Map<string, { stamp: string; imports: Promise<readonly { path: string; kind: string }[]> }>();
function importsOf(file: string): Promise<readonly { path: string; kind: string }[]> {
  const source = Bun.file(file), stamp = `${source.lastModified}:${source.size}`;
  let known = scanned.get(file);
  if (known?.stamp !== stamp) {
    known = { stamp, imports: source.text().then(text => transpiler.scanImports(text).map(({ path, kind }) => ({ path, kind }))) };
    scanned.set(file, known);
  }
  return known.imports;
}

/**
 * Every file reached from `entry` through relative imports, repo-relative and sorted, but the build's own MEASURED_FILES.
 * A file in `stop` is neither listed nor followed (the baker hashes what it reads from those as data).
 * `staticOnly` follows eagerly imported code, for restarting workers without cooling on geometry saves.
 */
export async function importGraph(entry: string, stop: { has(file: string): boolean } = new Set(), staticOnly = false): Promise<string[]> {
  const seen = new Set<string>();
  const queue = [resolve(ROOT, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file) || stop.has(relative(ROOT, file))) continue;
    seen.add(file);
    // A JSON (or other data) import is hashed as an input but holds no imports to follow.
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    // Resolved each walk: a file added since can change where a specifier leads without the importer changing.
    for (const { path, kind } of await importsOf(file))
      if (path.startsWith(".") && (!staticOnly || kind !== "dynamic-import")) queue.push(Bun.resolveSync(path, dirname(file)));
  }
  return [...seen].map(file => relative(ROOT, file)).filter(file => !MEASURED_FILES.includes(file)).sort();
}

/** sha256 over the files (repo-relative paths and contents), GENERATOR_VERSION and bun.lock. */
export async function filesHash(files: readonly string[]): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(`generator ${GENERATOR_VERSION}\0`);
  for (const file of [...new Set([...files.map(file => relative(ROOT, resolve(ROOT, file))), "bun.lock"])].sort()) {
    hasher.update(`${file}\0`);
    hasher.update(new Uint8Array(await Bun.file(join(ROOT, file)).arrayBuffer()));
    hasher.update("\0");
  }
  return hasher.digest("hex");
}

/**
 * .generated/assets/<id>-<hash>.<extension> (a pack, or the station's bake): returns the cached bytes, or produces, stores and
 * returns them (dropping stale hashes).
 * `rehash` reads the inputs again after producing: a source edited mid-generation leaves the output unstored, since
 * it matches neither hash for certain.
 */
export async function cached(assetId: AssetId, hash: string, produce: () => Promise<Uint8Array<ArrayBuffer>>,
  rehash?: () => Promise<string>, extension = "pack"): Promise<Uint8Array<ArrayBuffer>> {
  const hit = await cacheRead(assetId, hash, extension);
  if (hit) return hit;
  const bytes = await produce();
  if (rehash && await rehash() !== hash) return bytes;
  await cacheWrite(assetId, hash, extension, bytes);
  return bytes;
}

/** The bytes stored at `<dir>/<id>-<hash>.<extension>`, or null. */
export async function cacheRead(id: CacheId, hash: string, extension: string, dir = CACHE): Promise<Uint8Array<ArrayBuffer> | null> {
  const hit = Bun.file(join(dir, `${id}-${hash}.${extension}`));
  return await hit.exists() ? new Uint8Array(await hit.arrayBuffer()) : null;
}

/** Stores `<dir>/<id>-<hash>.<extension>`, dropping the id's other hashes. */
export async function cacheWrite(id: CacheId, hash: string, extension: string, bytes: Uint8Array, dir = CACHE): Promise<void> {
  const file = join(dir, `${id}-${hash}.${extension}`);
  await mkdir(dir, { recursive: true });
  const stale = new RegExp(`^${id.replace(/[-]/g, "\\-")}-[0-9a-f]{64}\\.${extension}$`);
  await Promise.all((await readdir(dir)).filter(name => stale.test(name)).map(name => rm(join(dir, name), { force: true })));
  await writeWhole(file, bytes);
}

/**
 * This process's temporary name beside `file`. Two generators on one tree (two shot daemons, a build beside a daemon)
 * write the same files; a shared temporary name let one rename the other's file away mid-write.
 */
export const temporaryOf = (file: string): string => `${file}.${process.pid}.tmp`;

/** Writes `file` through this process's temporary name, so no reader ever sees it half-written. */
export async function writeWhole(file: string, bytes: Uint8Array | string): Promise<void> {
  const temporary = temporaryOf(file);
  await Bun.write(temporary, bytes);
  await rename(temporary, file);
}
