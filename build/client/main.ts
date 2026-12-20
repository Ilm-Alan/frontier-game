import { copyFile, mkdir, mkdtemp, readdir, rename, rm, utimes } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CABIN_LIGHTS, generateAll, lastGoodPlan, shippedFiles, type LastGoodPlan } from "../build";
import { buildAudio } from "../audio/build";
import { stripRays } from "../core/pack";
import { assetFile, bakePartFiles, cabinLightCurrent, STANDING_SUN_ASSET, STREAMED_BAKES } from "../core/asset-file";
import { writeBodies } from "../textures/bodies";
import { writeSky } from "../textures/sky";
import { writeFlipbooks } from "../textures/fx";
import { normalizeAssetBase, RAY_PACKS } from "../../src/engine/assets";
import { LAYOUT_KEY } from "../../src/server/system/layout";
import { convertRasters } from "./raster";
import { assetPath, publishAssets, readManifest, releaseSizeReport, type BuildManifest } from "./assets";
import { assertBuiltOutput } from "./output-check";
import { pressureLine } from "../core/memory";
import { acquireSlot, lowerPriority, releaseSlot, slotCap } from "../core/slots";
import { writeTiles } from "../textures/tiles";
import { writeClips } from "../clips/clips";
import { writeTerrains } from "../terrain/files";
import { inlineBundledFonts } from "../../tools/lib/bundle";
import { assertContentIntegration } from "../../tools/lib/content-check";
import { buildIdentity } from "../core/identity";
import { DRAFT_BAKE_ENV, draftBake } from "../core/draft";
import { buildInputs, readStamp, STAMP, type BuildInputs, type BuildStamp } from "./stamp";
import { readStandingBake } from "../../src/engine/standing-bake";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";

/** Precompressed bodies by content (sha256), so an unchanged file (the bake: zstd 19 takes about 45 s) is never redone. */
const WIRE_CACHE = ".generated/wire";
/** Cached bodies unused this long are dropped at the end of a build. */
const WIRE_KEEP_MS = 7 * 24 * 3600_000;
/** Build staging, one directory per build in progress, named `<pid>-<random>` and renamed into dist/ when complete. */
const STAGING = ".generated/build";

/** Private artifacts are content-addressed independently of asset-only rebuilds and never copied into dist. */
const DEBUG_MAPS = ".generated/debug";
const RELEASE_REPORTS = ".generated/releases";

async function retainSourceMaps(staging: string) {
  const artifacts: { bundle: string; sha256: string; map: string }[] = [];
  for (const kind of ["js", "css"]) {
    const name = `main.${kind}`, body = await Bun.file(join(staging, name)).bytes();
    const sha256 = new Bun.CryptoHasher("sha256").update(body).digest("hex");
    const bundle = `main.${sha256.slice(0, 8)}.${kind}`, dir = join(DEBUG_MAPS, sha256);
    const map = join(dir, `${bundle}.map`), staged = join(staging, `${name}.map`);
    if (existsSync(staged)) {
      await mkdir(dir, { recursive: true });
      await copyFile(staged, map);
      await Bun.write(join(dir, "artifact.json"), JSON.stringify({ bundle, sha256, map }, null, 2));
      await rm(staged);
    }
    if (existsSync(map)) artifacts.push({ bundle, sha256, map });
  }
  return artifacts;
}
/** Writes `<path>.zst` (level 19) and `<path>.gz` (level 9) beside the file, through WIRE_CACHE; their sizes. */
async function compress(path: string): Promise<{ zstd: number; gzip: number }> {
  const bytes = await Bun.file(path).bytes();
  const key = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  const sizes = { zstd: 0, gzip: 0 };
  for (const [coding, suffix] of [["zstd", ".zst"], ["gzip", ".gz"]] as const) {
    const cached = `${WIRE_CACHE}/${key}${suffix}`;
    if (existsSync(cached)) await utimes(cached, new Date(), new Date());
    else await Bun.write(cached, coding === "zstd" ? await Bun.zstdCompress(bytes, { level: 19 }) : Bun.gzipSync(bytes, { level: 9 }));
    const body = await Bun.file(cached).bytes();
    await Bun.write(`${path}${suffix}`, body);
    sizes[coding] = body.byteLength;
  }
  return sizes;
}

/** Whether a process is running (EPERM: it is, as another user). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Removes the staging of builds whose process is gone: one killed mid-build never reaches its `finally`. */
async function sweepStaging(): Promise<void> {
  for (const name of await readdir(STAGING)) {
    const pid = Number(name.split("-")[0]);
    if (!(Number.isInteger(pid) && pid > 0 && alive(pid))) await rm(`${STAGING}/${name}`, { recursive: true, force: true });
  }
}

/**
 * `full`: the bundle and every asset built now (`bun run build`). `last-good`: the bundle and the small assets built now,
 * every pack and bake the served build holds taken from it as it is, building only those it lacks (build/build.ts
 * `lastGoodPlan`): what the play server serves at once. The small assets too come from the served build when what makes
 * them is unchanged (build/client/stamp.ts). `assets`: the served bundle kept and every asset built now: the
 * play server's background rebuild, so the client it serves stays the code it runs (src/server/index.ts).
 */
export type BuildMode = "full" | "last-good" | "assets";
/** `auto` includes the WebGL2 fallback, as every build does unless told otherwise; `webgpu` leaves it out. Renderer selection is independent of packaging. */
export type ClientTarget = "webgpu" | "auto";
/** Development keeps readable bundles and skips precompression; release packages the public output. */
export type BuildProfile = "development" | "release";

interface BuildReport {
  files: number;
  seconds: number;
  /** The published build's id (build/client/assets.ts). */
  build: string;
  /** Packs and bakes taken from the last good build (`last-good`). */
  kept: number;
}

/** Builds the client and the generated assets into a staging directory under.generated/build and swaps it into dist/, so dist/
 * holds this build and the files the previous one dropped (build/client/assets.ts `retired`), nothing older; outside
 * dist/ it writes generator caches and private release reports/debug maps under .generated. Shipped packs lose their BVH
 * unless the cabin's bake traces them (RAY_PACKS); release builds ship zstd and gzip beside every compressible file.
 * Fails when ffmpeg (>= 8, libopus) is missing.
 * Builds share a machine-wide cap (FRONTIER_BUILD_SLOTS, default 2; build/core/slots.ts), so agents building at once
 * don't thrash the machine: a build waits for a slot. A `last-good` build takes one only for the assets it must
 * generate, so the play server never waits behind other builds to serve. */
export async function buildClient(mode: BuildMode = "full", target: ClientTarget = "auto",
  profile: BuildProfile = "development", assetBase?: string, inputs?: BuildInputs): Promise<BuildReport> {
  if (profile !== "release" && assetBase !== undefined) throw new Error("External assets require --profile release");
  if (profile === "release" && draftBake()) throw new Error(`A release build always bakes in full: unset ${DRAFT_BAKE_ENV}`);
  const base = assetBase === undefined ? undefined : normalizeAssetBase(assetBase);
  await assertContentIntegration();
  if (mode === "last-good") return build(mode, target, profile, base, inputs);
  return inSlot(() => build(mode, target, profile, base, inputs));
}

async function inSlot<T>(run: () => Promise<T>): Promise<T> {
  const slot = await acquireSlot("build", slotCap("FRONTIER_BUILD_SLOTS", 2), "FRONTIER_BUILD_SLOTS");
  try {
    return await run();
  } finally {
    await releaseSlot(slot);
  }
}

/** Bundles the client and source maps into `staging`; publication owns private release-map retention. */
export async function bundleClient(staging: string, target: ClientTarget = "auto",
  profile: BuildProfile = "development"): Promise<void> {
  const identity = await buildIdentity();
  const repository = process.env.FRONTIER_REPOSITORY ?? "";
  if (repository && !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(repository)) throw new Error("Expected a public GitHub repository URL");
  const plugins: Bun.BunPlugin[] = profile === "release" ? [{ name: "no-dev-content", setup(build) {
    build.onLoad({ filter: /[\\/]content[\\/]dev[\\/][^\\/]+\.ts$/ }, () => ({ contents: "export default [];", loader: "js" }));
  } }] : [];
  const result = await Bun.build({
    entrypoints: [target === "auto" ? "src/client/runtime.ts" : "src/client/main.ts"],
    outdir: staging,
    naming: "main.[ext]",
    target: "browser",
    external: ["/assets/*"],
    // A release bundle leaves out the dev panels (scenes/game.ts) and the dev content (content/dev/): no player downloads them.
    plugins,
    define: { __FRONTIER_BUILD__: JSON.stringify(identity), __FRONTIER_DEV__: String(profile !== "release"), __FRONTIER_REPO__: JSON.stringify(repository) },
    minify: profile === "release",
    sourcemap: "external",
  });
  if (!result.success)
    throw new AggregateError(result.logs, "Client build failed");
  for (const output of result.outputs) {
    if (output.path.endsWith(".css"))
      await Bun.write(output.path, await inlineBundledFonts(await output.text(), result.outputs));
  }
  for (const output of result.outputs) if (output.path.endsWith(".woff2")) await rm(output.path);
  const world = await Bun.build({
    entrypoints: ["src/offline/world.ts"], target: "browser", minify: profile === "release",
    plugins: [...plugins, { name: "worker-identity", setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/]server[\\/]build\.ts$/ }, () => ({
        contents: `export const BUILD = ${JSON.stringify(identity)};`, loader: "js",
      }));
      build.onLoad({ filter: /[\\/]src[\\/]server[\\/]system[\\/]layout\.ts$/ }, () => ({
        contents: `export const LAYOUT_KEY = ${JSON.stringify(LAYOUT_KEY)};`, loader: "js",
      }));
    } }],
  });
  if (!world.success) throw new AggregateError(world.logs, "Offline world build failed");
  await Bun.write(`${staging}/assets/world.js`, world.outputs[0]!);
  await Bun.write(`${staging}/assets/sqlite.wasm`, Bun.file("node_modules/sql.js/dist/sql-wasm-browser.wasm"));
  await copyFile("src/offline/offline.js", `${staging}/offline.js`);
}

/** Publishes a staged client and assets; only release packaging uses the wire-body cache. */
export async function publishClient(staging: string, previous: string, profile: BuildProfile = "development",
  keep: readonly string[] = [], assetBase?: string): Promise<BuildManifest> {
  if (profile !== "release" && assetBase !== undefined) throw new Error("External assets require --profile release");
  const sourceMaps = profile === "release" ? await retainSourceMaps(staging) : [];
  if (profile === "release") await mkdir(WIRE_CACHE, { recursive: true });
  const manifest = await publishAssets(staging, previous, profile === "release" ? compress : async () => ({}), keep, assetBase);
  if (profile === "release") {
    const report = { ...await releaseSizeReport(staging, manifest), sourceMaps };
    const path = join(RELEASE_REPORTS, manifest.build, "report.json");
    await Bun.write(path, JSON.stringify(report, null, 2));
    console.log(`Release ${manifest.build}: current assets + JS/CSS/HTML/manifest ${report.current.gzip} B gzip / ${report.current.zstd} B zstd (identity fallback); catalogue assets ${report.catalogue.gzip} / ${report.catalogue.zstd} B`);
    console.log(`Deployment ${report.deployment.totalBytes} B; current compression siblings ${report.deployment.currentCompressionBytes} B; retired ${report.deployment.retiredIdentityBytes + report.deployment.retiredCompressionBytes} B. Report: ${path}`);
    for (const name of await readdir(WIRE_CACHE)) {
      const cached = Bun.file(`${WIRE_CACHE}/${name}`);
      if (Date.now() - cached.lastModified > WIRE_KEEP_MS) await rm(`${WIRE_CACHE}/${name}`);
    }
  }
  return manifest;
}

/** The served build's bundle copied into `staging` under its unhashed names (publishing names it as before); false without one. */
async function servedBundle(staging: string): Promise<boolean> {
  const names = existsSync("dist") ? await readdir("dist") : [];
  const served = ["js", "css"].map(kind => names.find(name => new RegExp(`^main\\.[0-9a-f]{8}\\.${kind}$`).test(name)));
  if (served.some(name => !name)) return false;
  const manifest = readManifest("dist/assets");
  if (!manifest || manifest.identity || !existsSync("dist/offline.js")) return false;
  await mkdir(`${staging}/assets`, { recursive: true });
  for (const name of ["world.js", "sqlite.wasm"]) {
    const file = assetPath("dist/assets", name, manifest);
    if (!file) return false;
    await copyFile(file, `${staging}/assets/${name}`);
  }
  await copyFile("dist/offline.js", `${staging}/offline.js`);
  await copyFile(`dist/${served[0]}`, `${staging}/main.js`);
  await copyFile(`dist/${served[1]}`, `${staging}/main.css`);
  if (existsSync("dist/main.js.map")) await copyFile("dist/main.js.map", `${staging}/main.js.map`);
  return true;
}

/**
 * Plans from the served manifest's existing files, rejecting what the engine no longer reads: obsolete full-pixel runtime
 * bake metadata, and a cabin light of an earlier format (its own, or its layers' bakes'). It rejects too a standing
 * sun bake that lacks one of this build's standing structures: a station added or renamed is drawn from that bake and
 * its pack, and a build kept without them is one the output check refuses, leaving the server on a build older than its code.
 */
export async function lastGoodBuildPlan(root: string): Promise<LastGoodPlan> {
  const served = readManifest(join(root, "assets"));
  const have = new Set(served && !served.identity
    ? Object.keys(served.files).filter(name => assetPath(join(root, "assets"), name, served) !== null) : []);
  const parts: Record<string, string[]> = {};
  for (const id of [...STREAMED_BAKES, STANDING_SUN_ASSET]) {
    const name = assetFile(id);
    if (have.has(name) && served && !served.identity) {
      const listed = await bakePartFiles(assetPath(join(root, "assets"), name, served)!);
      if (listed === null && STREAMED_BAKES.includes(id)) have.delete(name);
      else parts[id] = listed ?? [];
    }
  }
  for (const { id } of CABIN_LIGHTS) {
    const name = assetFile(id);
    if (have.has(name) && served && !await cabinLightCurrent(assetPath(join(root, "assets"), name, served)!)) have.delete(name);
  }
  const sun = assetFile(STANDING_SUN_ASSET);
  if (have.has(sun) && served) {
    const path = assetPath(join(root, "assets"), sun, served)!;
    let baked: ReadonlySet<string> | null = null;
    try { baked = new Set(readStandingBake(await Bun.file(path).arrayBuffer(), path).json.structures.map(entry => entry.id)); } catch { /* Not this rule's fault to find. */ }
    if (baked && STANDING_STRUCTURES.some(structure => !baked.has(structure.id))) have.delete(sun);
  }
  return lastGoodPlan(have, parts);
}

/** Discovers generated transport files and fails before publication if a runtime bake uses the obsolete format. */
async function generatedBakeParts(generated: readonly { id: string; file: string }[]): Promise<Record<string, string[]>> {
  const parts: Record<string, string[]> = {};
  for (const asset of generated) if (asset.file.endsWith(".bake")) {
    const listed = await bakePartFiles(asset.file);
    if (listed === null && STREAMED_BAKES.includes(asset.id))
      throw new Error(`${asset.file}: generated bake has no streamed lighting parts`);
    parts[asset.id] = listed ?? [];
  }
  return parts;
}

/**
 * The served build's compatible packs and bakes to keep (`last-good`); first generates into `assets` those it lacks,
 * with what pairs with them, in a build slot at low priority.
 */
async function lastGood(assets: string, staging: string): Promise<string[]> {
  const plan = await lastGoodBuildPlan("dist");
  if (plan.build.length) {
    console.log(`Building before serving, as the last good build lacks them: ${plan.build.join(", ")}`);
    lowerPriority();
    const fresh = `${staging}/fresh`;
    const generated = await inSlot(() => generateAll(fresh, plan.build));
    const freshParts = await generatedBakeParts(generated);
    await mkdir(assets, { recursive: true });
    for (const name of plan.build.flatMap(id => shippedFiles(id, freshParts)))
      await rename(`${fresh}/${name}`, `${assets}/${name}`);
    await rm(fresh, { recursive: true, force: true });
  }
  return plan.keep;
}

/** Every file under `dir` as a name relative to it; none when it does not exist yet. */
async function filesUnder(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1)).sort();
}

/**
 * The assets no generator cache holds whole: the paintings as WebP, the flipbooks, the bodies' maps, the sky and tiles, the
 * audio, the open grounds' grids. Written into `assets`; their logical names. Their modules key them (build/client/stamp.ts `SMALL_ENTRIES`).
 */
async function smallAssets(assets: string): Promise<string[]> {
  const before = new Set(await filesUnder(assets));
  await convertRasters(assets);
  await writeFlipbooks(assets);
  await writeBodies(assets);
  await writeSky(assets);
  await writeTiles(assets);
  await writeClips(assets);
  await writeTerrains(assets);
  console.log(`audio: ${buildAudio(assets).length} files (the music, its levels and the cue bank)`);
  return (await filesUnder(assets)).filter(name => !before.has(name));
}

/** The served build's small assets, when what makes them is unchanged and every one is still there; null otherwise. */
function servedSmallAssets(served: BuildStamp | null, inputs: BuildInputs): string[] | null {
  if (!served || served.small !== inputs.small || !served.smallFiles.length) return null;
  const manifest = readManifest("dist/assets");
  return manifest && !manifest.identity && served.smallFiles.every(name => assetPath("dist/assets", name, manifest) !== null) ? served.smallFiles : null;
}

async function build(mode: BuildMode, target: ClientTarget, profile: BuildProfile, assetBase?: string, given?: BuildInputs): Promise<BuildReport> {
  const started = performance.now();
  const page = await Bun.file("src/client/index.html").arrayBuffer();
  const [inputs, served] = [given ?? await buildInputs(), readStamp("dist")];
  await mkdir(STAGING, { recursive: true });
  await sweepStaging();
  const staging = await mkdtemp(`${STAGING}/${process.pid}-`), replaced = `${staging}-replaced`;
  const assets = `${staging}/assets`;
  try {
    const bundled = mode !== "assets" || !await servedBundle(staging);
    if (bundled) await bundleClient(staging, target, profile);
    await Bun.write(`${staging}/index.html`, page);
    await mkdir(assets, { recursive: true });
    const keep = mode === "last-good" ? await lastGood(assets, staging) : [];
    if (mode !== "last-good") {
      const generated = await generateAll(assets);
      await generatedBakeParts(generated);
      for (const { id, stats, fromCache } of generated)
        console.log(`${id}: ${stats.triangles} triangles, ${stats.clusters} clusters, ${stats.bytes} B${fromCache ? " (cached)" : ""}`);
    }
    const reused = mode === "last-good" ? servedSmallAssets(served, inputs) : null;
    if (reused) console.log(`Small assets unchanged: ${reused.length} files linked from the served build.`);
    const smallFiles = reused ?? await smallAssets(assets);
    for (const name of await readdir(assets))
      if (name.endsWith(".pack") && !RAY_PACKS.test(name))
        await Bun.write(`${assets}/${name}`, stripRays(await Bun.file(`${assets}/${name}`).bytes()));
    const files = (await readdir(staging, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile());
    const { build } = await publishClient(staging, "dist", profile, [...keep, ...reused ?? []], assetBase);
    await assertBuiltOutput(`${staging}/assets`);
    // The bundle of an assets-only build is the served one, so it keeps the served build's identity.
    const stamp: BuildStamp = { ...inputs, identity: bundled ? inputs.identity : served?.identity ?? "", smallFiles,
      complete: mode !== "last-good" || (served?.complete === true && served.assets === inputs.assets) };
    await Bun.write(`${staging}/${STAMP}`, JSON.stringify(stamp));
    // Publish only a complete build, by two renames: removed outputs must not survive a rebuild, and a running server
    // finds dist/ missing only between them.
    if (existsSync("dist")) await rename("dist", replaced);
    try {
      await rename(staging, "dist");
    } catch (error) {
      if (existsSync(replaced)) await rename(replaced, "dist");
      throw error;
    }
    return { files: files.length + keep.length + (reused?.length ?? 0), seconds: (performance.now() - started) / 1000, build, kept: keep.length };
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(replaced, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let target: ClientTarget | undefined;
  let profile: BuildProfile = "development";
  let assetBase: string | undefined;
  let inputs: BuildInputs | undefined;
  const modes = new Set<BuildMode>();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--last-good") modes.add("last-good");
    else if (arg === "--assets") modes.add("assets");
    else if (arg === "--target" || arg.startsWith("--target=")) {
      const value = arg === "--target" ? args[++index] : arg.slice("--target=".length);
      if (value !== "webgpu" && value !== "auto") throw new Error("--target must be webgpu or auto");
      target = value;
    } else if (arg === "--profile" || arg.startsWith("--profile=")) {
      const value = arg === "--profile" ? args[++index] : arg.slice("--profile=".length);
      if (value !== "development" && value !== "release") throw new Error("--profile must be development or release");
      profile = value;
    } else if (arg === "--asset-base" || arg.startsWith("--asset-base=")) {
      const value = arg === "--asset-base" ? args[++index] : arg.slice("--asset-base=".length);
      if (!value) throw new Error("--asset-base requires an absolute URL");
      assetBase = normalizeAssetBase(value);
    } else if (arg === "--inputs" || arg.startsWith("--inputs=")) {
      const value: unknown = JSON.parse((arg === "--inputs" ? args[++index] : arg.slice("--inputs=".length)) ?? "");
      if (typeof value !== "object" || value === null || !("identity" in value) || !("small" in value) || !("assets" in value)
        || typeof value.identity !== "string" || typeof value.small !== "string" || typeof value.assets !== "string")
        throw new Error("--inputs must be the JSON {identity, small, assets} (build/client/stamp.ts buildInputs)");
      inputs = { identity: value.identity, small: value.small, assets: value.assets };
    } else throw new Error(`Unknown build argument: ${arg}`);
  }
  if (modes.size > 1) throw new Error("--last-good and --assets are mutually exclusive");
  assetBase ??= profile === "release" ? process.env.FRONTIER_ASSET_BASE : undefined;
  const pressure = pressureLine();
  if (pressure) console.error(pressure);
  const mode: BuildMode = modes.values().next().value ?? "full";
  if (mode !== "last-good") lowerPriority();
  const { files, seconds, build, kept } = await buildClient(mode, target, profile, assetBase, inputs);
  console.log(`Built ${files} client files in ${seconds.toFixed(1)} s${kept ? `, ${kept} packs and bakes as last built` : ""}: build ${build}.`);
}
