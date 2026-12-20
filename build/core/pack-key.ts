// A pack's cache key: the generator's code, plus only the data the generator reads (declared beside it).
//
// The import walk stops at DATA modules (content, the shared data tables). What a generator reads of them is declared as
// `AssetSource.reads` and hashed as values, so a quest, a loot row, an NPC line or another zone's room moves no key. The
// same idea as build/bake/keys.ts, which keeps its own list for light.
//
// Declaring reads: `reads()` returns an object whose keys name what is read, as the module exports it: `PALETTE`, or
// `CONTENT.weaponTypes` for one registry of CONTENT. A value is any data (functions hash their source). `checkReads`
// fails the key when a generator's code imports a value from a data module that no key covers, so a generator cannot
// start reading data nobody hashes. A new generator file needs no registration beyond that: its imports are found by
// the walk.
import { dirname, join, relative, resolve } from "node:path";
import { importGraph, filesHash } from "./cache";

const ROOT = resolve(import.meta.dir, "../..");

/**
 * Modules that are data: every file of content/ and the content registry's loader (src/shared/content/), short of the
 * validators' combinators, which are code, and the list of prop kinds (src/shared/prop-kinds.ts), which a room's pack reads
 * by the kinds it places. Not walked and not hashed: a generator names what it reads of them in `reads`.
 */
const CONTENT_CODE = new Set(["src/shared/content/schema.ts"]);
export const isDataModule = (file: string): boolean =>
  file.startsWith("content/") || file === "src/shared/prop-kinds.ts" || (file.startsWith("src/shared/content/") && !CONTENT_CODE.has(file));

/**
 * Shared code that derives its values from data modules (world.ts and look.ts build the zones' layouts and looks from
 * content/zones; rules.ts reads enemies; …). It is walked and hashed as code, so an edit to a helper or constant it
 * holds moves every key that reaches it, and its own reads of data are not a generator's. A generator may import from
 * it only the names listed here (constants and functions of their arguments); any other name is derived from content,
 * and the generator declares the derived value in `reads`. Files reached only through one of these are not checked.
 */
export const SHARED_CODE: Readonly<Record<string, readonly string[]>> = {
  "src/client/beats.ts": ["ABSORB"],
  "src/engine/assets.ts": ["decorPackId"],
  "src/shared/abilities.ts": ["effectOf"],
  "src/shared/flight.ts": ["add", "axisAngle", "conjugate", "cross", "distance", "dot", "length", "lookRotation", "multiply", "normalize", "rotate", "scale", "slerp", "sub"],
  "src/shared/fields.ts": ["WRECK_BEND", "WRECK_FINS"],
  "src/shared/interior.ts": ["STATION_BACKBOARD_HEIGHT"],
  "src/shared/space.ts": ["SPACE_MODELS"],
  "src/shared/consumables.ts": [],
  "src/shared/race-rules.ts": [],
  "src/shared/rules.ts": ["distance", "ENEMY_SPEED"],
  "src/shared/station-sun.ts": ["sunSides"],
  "src/shared/traffic.ts": [],
  "src/shared/window-dressing.ts": ["yawQuatDegrees"],
  "src/shared/world.ts": ["WALL_THICKNESS", "CRATE_PALLET", "consoleDeckTiers", "crateStackCrates", "cupolaCorners", "roomBoxes"],
  "src/shared/look.ts": ["PALETTE", "PAINT_FAMILIES", "linearColor"],
};

export type PackReads = Readonly<Record<string, unknown>>;

/**
 * A registry module the generator imports whole but runs only part of (build/station/props.ts lists every prop builder; a
 * room places a few kinds). The walk neither lists nor follows `module`; it goes on from the `builders` the generator
 * uses, so a pack is keyed by those and not by the registry's every entry.
 */
export interface KeyedRegistry { module: string; builders: () => readonly string[] }

/** A generator keyed by its code and the data it reads: its entry, any further files it reads, and its declared reads. */
export interface KeyedGenerator { id: string; entry: string; extra: readonly string[]; reads: () => PackReads; registry?: KeyedRegistry }
/** What a pack's key is made from: an `AssetSource` (build/registry.ts): its entry, its row (what it passes the generator) and what it reads. */
export interface KeyedSource extends KeyedGenerator { generate: () => unknown; zone?: string; charts?: true }

// ---- canonical values ------------------------------------------------------------------------------------------

/** `value` as a string equal for equal data: key order is kept (it orders generator output), functions hash their source. */
export function canonical(value: unknown, seen: unknown[] = []): string {
  switch (typeof value) {
    case "undefined": return "u";
    case "boolean": return value ? "t" : "f";
    case "number": return Object.is(value, -0) ? "n-0" : `n${value}`;
    case "bigint": return `b${value}`;
    case "string": return JSON.stringify(value);
    case "function": return `fn(${String(value)})`;
    case "symbol": throw new TypeError("a pack read cannot be a symbol");
  }
  if (value === null) return "null";
  if (typeof value !== "object") throw new TypeError(`a pack read cannot be ${typeof value}`);
  if (seen.includes(value)) throw new TypeError("a pack read holds a cycle");
  seen.push(value);
  try {
    if (ArrayBuffer.isView(value)) return `${value.constructor.name}[${Array.from(value as unknown as ArrayLike<number>).join(",")}]`;
    if (Array.isArray(value)) return `[${value.map(item => canonical(item, seen)).join(",")}]`;
    if (value instanceof Map) return `Map{${[...value].map(([key, item]) => `${canonical(key, seen)}=>${canonical(item, seen)}`).join(",")}}`;
    if (value instanceof Set) return `Set{${[...value].map(item => canonical(item, seen)).join(",")}}`;
    return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item, seen)}`).join(",")}}`;
  } finally { seen.pop(); }
}

const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** Digests of values already hashed in one pass (one build): the same registry is read by dozens of packs. */
export type ReadsMemo = Map<unknown, string>;

function digestOf(value: unknown, memo?: ReadsMemo): string {
  if (memo && value !== null && (typeof value === "object" || typeof value === "function")) {
    const known = memo.get(value);
    if (known) return known;
    const digest = sha256(canonical(value));
    memo.set(value, digest);
    return digest;
  }
  return sha256(canonical(value));
}

// ---- the read check --------------------------------------------------------------------------------------------

const IMPORT = /\b(import|export)\s+(type\s+)?([^;]*?)\s+from\s*["']([^"']+)["']/g;
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
const sources = new Map<string, { stamp: string; text: Promise<string> }>();

function codeOf(file: string): Promise<string> {
  const source = Bun.file(join(ROOT, file)), stamp = `${source.lastModified}:${source.size}`;
  let known = sources.get(file);
  if (known?.stamp !== stamp) {
    known = { stamp, text: source.text().then(text => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")) };
    sources.set(file, known);
  }
  return known.text;
}

function resolveModule(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  try { return relative(ROOT, Bun.resolveSync(specifier, dirname(join(ROOT, from)))); } catch { return undefined; }
}

const covers = (keys: readonly string[], name: string) => keys.some(key => key === name || key.startsWith(`${name}.`));

/**
 * Throws when a file of `graph` reads a value of a data module, or a derived name of a SHARED_CODE module, that no key of
 * `reads` covers: `CONTENT` is read by registry (`CONTENT.items`), anything else by its exported name.
 */
export async function checkReads(id: string, graph: readonly string[], reads: PackReads): Promise<void> {
  const keys = Object.keys(reads);
  const problems: string[] = [];
  for (const file of graph) {
    if (!/\.[cm]?tsx?$/.test(file) || file in SHARED_CODE) continue;
    const text = await codeOf(file);
    for (const [, , type, clause, specifier] of text.matchAll(IMPORT)) {
      if (type) continue;
      const module = resolveModule(file, specifier!);
      if (!module) continue;
      const data = isDataModule(module), shared = SHARED_CODE[module];
      if (!data && !shared) continue;
      const named = /^\{([^}]*)\}$/.exec(clause!.trim());
      if (!named) { if (data) problems.push(`${file} imports ${clause!.trim()} from ${module}; import named values`); continue; }
      for (const part of named[1]!.split(",")) {
        const name = part.trim().replace(/^type\s.*/, "").split(/\s+as\s+/)[0]!.trim();
        if (!name || (shared && !data && shared.includes(name))) continue;
        if (name === "CONTENT") {
          const registries = new Set<string>();
          for (const [, registry] of text.matchAll(/\bCONTENT(?:\?)?\.(\w+)/g)) registries.add(registry!);
          if (registries.size === 0 || /\bCONTENT\b(?!\??\.\w)/.test(text.replace(IMPORT, ""))) problems.push(`${file} uses CONTENT whole; read CONTENT.<registry>`);
          for (const registry of registries) if (!keys.includes(`CONTENT.${registry}`) && !keys.includes("CONTENT")) problems.push(`${file} reads CONTENT.${registry}`);
        } else if (!covers(keys, name)) problems.push(`${file} reads ${name} from ${module}`);
      }
    }
    for (const [, specifier] of text.matchAll(DYNAMIC_IMPORT)) {
      const module = resolveModule(file, specifier!);
      if (module && isDataModule(module)) problems.push(`${file} imports ${module} dynamically; import its names at the top`);
    }
  }
  if (problems.length) throw new Error(`${id}: the generator reads data its \`reads\` does not declare (build/registry.ts, build/core/pack-key.ts):\n  ${[...new Set(problems)].join("\n  ")}`);
}

// ---- keys ------------------------------------------------------------------------------------------------------

/** What writes a pack besides the generator: the worker, the pack format and the mesh and paint code every generator builds with. */
export const PACK_KEY_WRITER = ["build/worker.ts", "build/core/generation.ts", "build/core/slots.ts",
  "build/core/pack.ts", "build/core/mesh.ts", "src/engine/bvh.ts", "build/core/anchors.ts", "build/core/lights.ts", "src/engine/pack-format.ts"];

/** Bump when the generator's output changes for a reason its sources do not show (a tool behaviour, say). */
const KEY_VERSION = 1;

/** One digest per input, named: `code:<file>`, `read:<name>`, `row`, `lock`. The key is a digest of these. */
export type PackInputs = Readonly<Record<string, string>>;

const TRANSPILERS = { ts: new Bun.Transpiler({ loader: "ts" }), tsx: new Bun.Transpiler({ loader: "tsx" }), js: new Bun.Transpiler({ loader: "js" }), jsx: new Bun.Transpiler({ loader: "jsx" }) };
const digests = new Map<string, { stamp: string; digest: Promise<string> }>();

function codeDigest(file: string): Promise<string> {
  const source = Bun.file(join(ROOT, file)), stamp = `${source.lastModified}:${source.size}`;
  let known = digests.get(file);
  if (known?.stamp !== stamp) {
    known = { stamp, digest: source.arrayBuffer().then(bytes => {
      const loader = /\.[cm]?(tsx?|jsx?)$/.exec(file)?.[1] as keyof typeof TRANSPILERS | undefined;
      if (loader) {
        try { return sha256(TRANSPILERS[loader].transformSync(new TextDecoder().decode(bytes))); } catch { /* it does not parse: its bytes stand */ }
      }
      return new Bun.CryptoHasher("sha256").update(new Uint8Array(bytes)).digest("hex");
    }) };
    digests.set(file, known);
  }
  return known.digest;
}

/** Every file the generator's code reaches short of `stop` (the data modules, the registry): its entry's graph and each builder's. */
async function codeGraph(source: KeyedGenerator, stop: (file: string) => boolean): Promise<string[]> {
  const halt = (file: string) => stop(file) || file === source.registry?.module;
  const entries = [source.entry, ...source.registry?.builders() ?? []];
  return [...new Set((await Promise.all(entries.map(entry => importGraph(entry, { has: halt })))).flat())].sort();
}

/**
 * A generator's inputs: each file its code reaches short of the data modules, its extra files, each declared read as a
 * value, and bun.lock; throws when it reads data its `reads` does not declare (`checkReads`).
 */
async function generatorInputs(source: KeyedGenerator, memo?: ReadsMemo): Promise<Record<string, string>> {
  const graph = await codeGraph(source, isDataModule);
  const reads = source.reads();
  await checkReads(source.id, await codeGraph(source, file => isDataModule(file) || file in SHARED_CODE), reads);
  const inputs: Record<string, string> = {};
  await Promise.all([...new Set([...graph, ...source.extra])].map(async file => { inputs[`code:${file}`] = await codeDigest(file); }));
  for (const [name, value] of Object.entries(reads)) inputs[`read:${name}`] = digestOf(value, memo);
  inputs.lock = await filesHash([]);
  return inputs;
}

/** Every input of `source`'s key, each hashed alone, so a changed key can say which input moved. */
export async function packInputs(source: KeyedSource, memo?: ReadsMemo): Promise<PackInputs> {
  const inputs = { version: String(KEY_VERSION), row: sha256(`${source.id}|${source.generate}|${source.zone}`),
    ...await generatorInputs({ ...source, extra: [...source.extra, ...PACK_KEY_WRITER] }, memo) };
  return Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => a < b ? -1 : 1));
}

/**
 * The cache key of a generator that is not a pack (planet paintings, flipbooks, solids): its code and the data it
 * declares reading, so a content edit it does not read leaves its output cached.
 */
export async function generatorKey(source: KeyedGenerator): Promise<string> {
  const inputs = await generatorInputs(source);
  return keyOfInputs(Object.fromEntries(Object.entries({ version: String(KEY_VERSION), ...inputs }).sort(([a], [b]) => a < b ? -1 : 1)));
}

/**
 * A digest of the data modules' files on disk that `source`'s generator reaches. Not part of the key (the key hashes what
 * is read, as values), but a build compares it before and after generating: a generator's worker reads the data from disk,
 * the key from what this process loaded, so a data edit made mid-build must not store the output under the old key.
 */
export async function dataGuard(source: KeyedSource): Promise<string> {
  const reached = new Set<string>();
  await codeGraph(source, file => isDataModule(file) && (reached.add(file), true));
  const hasher = new Bun.CryptoHasher("sha256");
  for (const file of [...reached].sort()) hasher.update(`${file}\0`).update(new Uint8Array(await Bun.file(join(ROOT, file)).arrayBuffer()));
  return hasher.digest("hex");
}

/** The cache key for `inputs`. */
export const keyOfInputs = (inputs: PackInputs): string => sha256(Object.entries(inputs).map(([name, digest]) => `${name}\0${digest}`).join("\n"));

/** A pack's cache key. */
export async function packKey(source: KeyedSource, memo?: ReadsMemo): Promise<string> {
  return keyOfInputs(await packInputs(source, memo));
}

/** The inputs that differ between two builds of a pack, named: what a rebuild's log line says moved. */
export function changedInputs(before: PackInputs | undefined, after: PackInputs): string[] {
  if (!before) return ["no earlier build"];
  const label = (name: string) => name.startsWith("code:") ? name.slice(5) : name.startsWith("read:") ? `reads ${name.slice(5)}`
    : name === "lock" ? "bun.lock" : name === "row" ? "its registry row" : "key version";
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().filter(name => before[name] !== after[name]).map(label);
}
