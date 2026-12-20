// What the client build in dist/ was made from, recorded beside it (`.build.json`) so the play server's next start can tell
// what need not be done again (src/server/index.ts, build/client/main.ts):
// - `identity` (build/core/identity.ts) and `assets` (what the generators, the registry and the last-good plan read) both
//   unchanged: a last-good build would publish what dist already holds, so none is made.
// - `small` (the paintings, flipbooks, body textures, sky and audio) unchanged: those files are linked from the served
//   build instead of made again.
// - `complete` and `assets` unchanged: every pack and bake was made from these inputs, so the background rebuild would find
//   nothing stale, however the client code changed.
// A key covers its inputs and nothing else, wider rather than narrower when unsure: a false change costs a rebuild, a false
// match serves old output.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { filesHash } from "../core/cache";
import { buildIdentity } from "../core/identity";
import { draftBake } from "../core/draft";
import { MEASURED_FILES } from "../core/asset-file";
import { ASSETS, DEV_ASSETS } from "../registry";

const ROOT = resolve(import.meta.dir, "../..");
export const STAMP = ".build.json";

export interface BuildInputs {
  /** The bundle's pairing with the server code. */
  identity: string;
  /** The small assets written by `smallAssets` (build/client/main.ts). */
  small: string;
  /** Everything the generators, the registry and the last-good plan read: the build modules' imports, `content/` and `assets/`. */
  assets: string;
}
export interface BuildStamp extends BuildInputs {
  /** Every pack and bake in this build was made from the inputs `assets` covers (a last-good build keeps older ones). */
  complete: boolean;
  /** The logical names of the small assets, as the manifest lists them. */
  smallFiles: string[];
}

/**
 * The modules writing the small assets (build/client/main.ts `smallAssets`); their import graphs, `content/` and the data
 * they read key them, with every terrain generator (build/terrain/<zone>.ts), which the grids' writer loads by name.
 */
const SMALL_ENTRIES = ["build/client/raster.ts", "build/textures/bodies.ts", "build/textures/fx.ts", "build/textures/sky.ts",
  "build/textures/tiles.ts", "build/audio/build.ts", "build/clips/clips.ts", "build/terrain/files.ts"];
/** Source data too large to read on every start: its files' sizes and modification times stand for it, as `make` would. */
const DATA_DIRS = ["assets/paintings", "assets/data", "assets/audio"];

const files = (pattern: string): string[] => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT, onlyFiles: true })];

function listing(dirs: readonly string[]): string {
  const rows: string[] = [];
  for (const dir of dirs) {
    const base = join(ROOT, dir);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name), stat = statSync(path);
      rows.push(`${path.slice(ROOT.length + 1)}\0${stat.size}\0${stat.mtimeMs}`);
    }
  }
  return rows.sort().join("\n");
}

const digest = (...parts: string[]): string => {
  const hash = new Bun.CryptoHasher("sha256");
  for (const part of parts) hash.update(`${part}\0`);
  return hash.digest("hex");
};

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Every file reached from `entries` through relative imports, each read once; repo-relative and sorted. `staticOnly` skips dynamic imports. */
async function closure(entries: readonly string[], staticOnly = false): Promise<string[]> {
  const seen = new Set(entries.map(entry => resolve(ROOT, entry)));
  for (let level = [...seen]; level.length;) {
    const next = new Set<string>();
    await Promise.all(level.map(async file => {
      if (!/\.[cm]?[jt]sx?$/.test(file)) return;
      for (const { path, kind } of transpiler.scanImports(await Bun.file(file).text()))
        if (path.startsWith(".") && (!staticOnly || kind !== "dynamic-import")) {
          const imported = Bun.resolveSync(path, dirname(file));
          if (!seen.has(imported)) { seen.add(imported); next.add(imported); }
        }
    }));
    level = [...next];
  }
  return [...seen].map(file => relative(ROOT, file)).sort();
}

/**
 * Every key of this checkout (`identity` may be given when the caller has it). `assets` follows what makes the packs and
 * bakes as the generators' own keys do, through imports: every build module bar the publisher (build/client/) and
 * build/build.ts, whose dynamic imports only measure the client's residents (`checkSceneBudget`, run on every publish);
 * build/build.ts counts for its eager imports. Also whatever they read besides: build/, content/, the measured files, the registry's `extra`.
 */
export async function buildInputs(identity?: string): Promise<BuildInputs> {
  const generators = files("build/**/*.ts").filter(file => file !== "build/build.ts" && !file.startsWith("build/client/"));
  const [small, assets] = await Promise.all([
    closure([...SMALL_ENTRIES, ...files("build/terrain/*.ts")]).then(graph => filesHash([...graph, ...files("content/**/*"), "build/client/main.ts"])),
    Promise.all([closure(generators), closure(["build/build.ts"], true)]).then(graphs => filesHash([...new Set(graphs.flat()), ...files("build/**/*"), ...files("content/**/*"),
      ...MEASURED_FILES.filter(file => existsSync(join(ROOT, file))), ...[...ASSETS, ...DEV_ASSETS].flatMap(source => source.extra)])),
  ]);
  return {
    identity: identity ?? await buildIdentity(ROOT),
    small: digest(small, Bun.version, listing(DATA_DIRS)),
    // A draft bake (build/core/draft.ts) is other output from the same inputs.
    assets: digest(assets, Bun.version, listing(["assets"]), draftBake() ? "draft bakes" : "full bakes"),
  };
}

/** The stamp published beside `dir`'s client, or null (never built here, or by an older tool). */
export function readStamp(dir: string): BuildStamp | null {
  try {
    const stamp = JSON.parse(readFileSync(join(dir, STAMP), "utf8")) as Partial<BuildStamp>;
    return typeof stamp.identity === "string" && typeof stamp.small === "string" && typeof stamp.assets === "string"
      && typeof stamp.complete === "boolean" && Array.isArray(stamp.smallFiles) ? stamp as BuildStamp : null;
  } catch { return null; }
}
