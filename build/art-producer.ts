// Fast authoring producer only: the game build's fresh-process pack boundary is unchanged.
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Subprocess } from "bun";
import { ASSETS, DEV_ASSETS } from "./registry";
import { cacheRead, cacheWrite, filesHash, importGraph, writeWhole } from "./core/cache";
import { generatorEnvironment, retryManifold, withGeneratorSlot } from "./core/generation";
import type { AssetId } from "./core/types";
import type { PackStats } from "./core/pack";
import { readPack } from "../src/engine/pack";
import { decorPackId } from "../src/engine/assets";
import { interiorPackId, interiorParts } from "../src/shared/interior";
import { DECOR_SOURCES } from "./decor/catalog";
import { HULL_SOURCES } from "./ship/catalog";
import type { ArtGenerateRequest, ArtGenerated, ArtGeneratorOptions, ArtReply, ArtWork, ArtWorkResult } from "./art";
import { zoneOfLayout, type RoomId } from "../src/shared/world";
import { roomSky } from "../src/client/view/sky";

const ROOT = resolve(import.meta.dir, "..");
const CACHE = join(ROOT, ".generated/assets/art");
const WRITER = ["build/art.ts", "build/art-producer.ts", "build/art-worker.ts", "build/core/generation.ts", "build/core/cache.ts"];
const PACK_ENTRY = "build/core/pack.ts";
const BAKE_ENTRIES = ["build/bake/bake.ts", "build/bake/tree.ts", "build/bake/gpu-page.ts"];
const transpiler = new Bun.Transpiler({ loader: "ts" });

export interface Target { id: AssetId; root: string; entry: string; extra: readonly string[]; imports: string; call: string }
const quote = JSON.stringify;
const modulePath = (entry: string) => quote(join(ROOT, entry));
const digest = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** The selected source is bundled, never imported into this long-lived controller. */
export async function targetOf(pack: string, requestedRoot: string | null): Promise<Target> {
  let root = requestedRoot ?? "";
  if (pack === "room") {
    if (!root) throw new Error("room art requires a room id");
    pack = `room-${root.replace(/^room:/, "").toLowerCase().replaceAll("_", "-")}`;
  }
  if (pack.startsWith("room-") && !root.startsWith("room:"))
    root = `room:${(root || pack.slice("room-".length)).toUpperCase().replaceAll("-", "_")}`;
  if (pack.startsWith("decor-") && !root) root = `decor:${pack.slice("decor-".length)}`;
  const source = [...ASSETS, ...DEV_ASSETS].find(source => source.id === pack);
  if (!source) throw new Error(`Unknown art pack ${pack}`);
  let entry = source.entry, id = source.id;
  const extra = [...source.extra];
  let imports = `import * as generator from ${modulePath(entry)};`, call: string;
  if (pack === "station-exterior" && root.startsWith("module:")) {
    entry = "build/space/faraday-wheel.ts";
    imports = `import { generateWheelModule } from ${modulePath(entry)};`;
    call = `generateWheelModule(${quote(root)})`;
  } else if (pack.startsWith("decor-") && source.entry === "build/ship/interiors/items.ts") {
    call = `generator.generateDecorItem(${quote(root)})`;
  } else if ((pack === "decor" && root) || pack.startsWith("decor-")) {
    id = decorPackId(root);
    if (pack !== "decor" && pack !== id) throw new Error(`${pack} does not contain ${root}`);
    const recipe = DECOR_SOURCES[root as keyof typeof DECOR_SOURCES];
    if (!recipe) throw new Error(`No decor preset ${root}`);
    entry = recipe.entry;
    imports = `import { ${recipe.build} as build } from ${modulePath(entry)};\nimport { decorDocument } from ${modulePath("build/decor/document.ts")};`;
    call = `decorDocument(${quote(root)}, build())`;
    extra.push("build/decor/catalog.ts", ...(await importGraph("build/decor/document.ts")));
  } else if (pack === "decor") {
    call = "generator.generateDecor()";
  } else if (pack === "ship") {
    if (!root) call = "generator.generateShips()";
    else {
      const recipe = Object.values(HULL_SOURCES).find(recipe =>
        Object.entries(recipe.variants).some(([slot, variant]) => `ship-part:${slot === "heart" ? "engines" : slot}:${variant}` === root));
      if (!recipe) throw new Error(`No ship root ${root}`);
      entry = recipe.entry;
      imports = `import { ${recipe.build} as design } from ${modulePath(entry)};\nimport { generateShipRoot } from ${modulePath("build/ship/modules.ts")};`;
      call = `generateShipRoot(design, ${quote(root)})`;
      extra.push("build/ship/catalog.ts", ...(await importGraph("build/ship/modules.ts")));
    }
  } else if (pack.startsWith("interior-")) {
    const part = interiorParts().find(part => interiorPackId(part) === pack);
    if (!part) throw new Error(`Unknown interior pack ${pack}`);
    call = `generator.generateInteriorPack(${quote(part)})`;
  } else if (pack === "station-exterior") {
    call = "generator.generateExterior()";
  } else if (pack === "station-windows") {
    imports += `\nimport { ROOM_LAYOUTS } from ${modulePath("src/shared/world.ts")};`;
    call = "generator.generateWindowView(ROOM_LAYOUTS)";
  } else {
    const fixture: Record<string, string> = { "dev-test-solids": "testSolids", "dev-light-room": "lightRoom", "dev-haul-lineup": "haulLineup" };
    const names = transpiler.scan(await Bun.file(join(ROOT, entry)).text()).exports.filter(name => name.startsWith("generate"));
    const name = fixture[pack] ?? (names.length === 1 ? names[0] : undefined);
    if (!name) throw new Error(`Art cannot select generator export in ${entry}`);
    call = `generator.${name}()`;
  }
  return { id, root, entry, extra, imports, call };
}

/** Serial requests share one native worker; source saves produce a fresh, content-addressed bundled import graph. */
class ArtProducer {
  private worker?: Subprocess;
  private workerCode = "";
  private served = 0;
  private pending?: { file: string; resolve(result: ArtWorkResult): void; reject(error: Error): void };
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: number;
  private closed = false;
  private readonly maxRss: number;
  private readonly maxRequests: number;
  private readonly idleMs: number;

  constructor(options: ArtGeneratorOptions = {}) {
    this.maxRss = options.maxRssBytes ?? 768 * 1024 * 1024;
    this.maxRequests = options.maxRequests ?? 8;
    this.idleMs = options.idleMs ?? 60_000;
  }

  generate(request: ArtGenerateRequest): Promise<ArtGenerated> {
    if (this.closed) return Promise.reject(new Error("ArtGenerator is closed"));
    const work = this.queue.then(() => this.generateSelected(request));
    this.queue = work.catch(() => {});
    return work;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.queue;
    await this.stopWorker();
  }

  private async generateSelected(request: ArtGenerateRequest): Promise<ArtGenerated> {
    const graphStarted = performance.now();
    const target = await targetOf(request.pack, request.root);
    const outDir = resolve(request.outDir);
    await mkdir(outDir, { recursive: true });
    const file = join(outDir, `${target.id}.pack`);
    const packFiles = [...new Set([...(await importGraph(target.entry)), ...(await importGraph(PACK_ENTRY)), ...(await importGraph("build/core/manifold.ts")), ...target.extra, ...WRITER])].sort();
    const bakeFiles = request.quickBake && target.id.startsWith("room-")
      ? [...new Set((await Promise.all(BAKE_ENTRIES.map(entry => importGraph(entry)))).flat())].sort() : [];
    const extra = [...new Set([...packFiles, ...bakeFiles])].filter(entry => entry !== target.entry).sort();
    const cacheId = `dev-art-${digest(`${target.id}\0${target.root}`)}` as const;
    let bundleMs = 0, cacheMs = performance.now() - graphStarted, moduleLoadMs = 0, generatedMs = 0, bakeMs = 0;
    let fromCache = true, stats: PackStats | undefined, hash = "", bakeFile: string | undefined, workerPid: number | undefined, outputRoot = target.root;
    // A save racing the bundle or native generation must not publish or cache an ambiguously-versioned pack.
    for (;;) {
      const keyed = performance.now();
      const code = await filesHash(packFiles);
      hash = digest(`${target.id}\0${target.root}\0${code}`);
      const hit = await cacheRead(cacheId, hash, "pack", CACHE);
      cacheMs += performance.now() - keyed;
      if (hit) {
        await writeWhole(file, hit);
        const { counts, roots } = readPack(hit.buffer, file).json;
        outputRoot = roots.length === 1 ? roots[0]!.name : "";
        stats = { triangles: counts.triangles, vertices: counts.vertices, clusters: counts.clusters, bytes: hit.byteLength };
      } else {
        fromCache = false;
        const source = `${target.imports}\nimport { writePack, rootName } from ${modulePath(PACK_ENTRY)};\nimport { withManifoldScope } from ${modulePath("build/core/manifold.ts")};\nexport async function produce() {\n  const output = withManifoldScope(() => ${target.call});\n  const documents = (Array.isArray(output) ? output : [output])${target.root ? `.filter(doc => (doc.root ?? rootName(doc.id)) === ${quote(target.root)})` : ""};\n  if (!documents.length${target.root ? " || documents.length !== 1" : ""}) throw new Error(${quote(`No unique root ${target.root} in ${target.id}`)});\n  if (documents.some(doc => doc.id !== ${quote(target.id)})) throw new Error('Generator returned a different pack id');\n  return { ...writePack(documents), root: documents.length === 1 ? (documents[0].root ?? rootName(documents[0].id)) : '' };\n}\n`;
        const started = performance.now();
        const bundle = await this.bundle(`${cacheId}-pack`, hash, source);
        bundleMs += performance.now() - started;
        if (await filesHash(packFiles) !== code) continue;
        const result = await this.run({ bundle, file, kind: "pack" });
        generatedMs += result.generatedMs;
        moduleLoadMs += result.moduleLoadMs;
        workerPid = result.workerPid;
        stats = result.stats;
        outputRoot = result.root ?? target.root;
        const cachedAt = performance.now();
        if (await filesHash(packFiles) !== code) continue;
        await cacheWrite(cacheId, hash, "pack", new Uint8Array(await Bun.file(file).arrayBuffer()), CACHE);
        cacheMs += performance.now() - cachedAt;
      }
      if (bakeFiles.length) {
        bakeFile = join(outDir, "station-light.bake");
        const room = target.root.slice("room:".length);
        const sky = JSON.stringify(roomSky(room as RoomId));
        const started = performance.now();
        const bakeCode = await filesHash(bakeFiles);
        const bakeHash = digest(`art-room-quick\0${hash}\0${bakeCode}\0${sky}`);
        const hit = await cacheRead(cacheId, bakeHash, "bake", CACHE);
        cacheMs += performance.now() - started;
        if (hit) await writeWhole(bakeFile, hit);
        else {
          fromCache = false;
          const source = `import { bakeStation } from ${modulePath(BAKE_ENTRIES[0]!)};\nimport { readPack } from ${modulePath("src/engine/pack.ts")};\nexport async function produce(file) { return bakeStation([readPack(await Bun.file(file).arrayBuffer(), file)], { draft: true, skies: { ${quote(room)}: ${sky} }, zone: ${quote(zoneOfLayout(room as RoomId))}, rooms: [${quote(room)}] }); }\n`;
          const bundledAt = performance.now();
          const bundle = await this.bundle(`${cacheId}-bake`, bakeHash, source);
          bundleMs += performance.now() - bundledAt;
          if (await filesHash(bakeFiles) !== bakeCode || await filesHash(packFiles) !== code) continue;
          const result = await this.run({ bundle, file: bakeFile, kind: "bake", inputFile: file });
          bakeMs += result.bakeMs;
          moduleLoadMs += result.moduleLoadMs;
          workerPid = result.workerPid;
          const cachedAt = performance.now();
          if (await filesHash(bakeFiles) !== bakeCode || await filesHash(packFiles) !== code) continue;
          await cacheWrite(cacheId, bakeHash, "bake", new Uint8Array(await Bun.file(bakeFile).arrayBuffer()), CACHE);
          cacheMs += performance.now() - cachedAt;
        }
        // Include lighting inputs in the returned identity so the daemon cannot keep a stale lit view.
        hash = bakeHash;
      }
      if (!stats) throw new Error(`Art worker returned no pack stats for ${target.id}`);
      return { id: target.id, root: outputRoot, entry: target.entry, extra, hash, generatedMs, bakeMs, fromCache, stats, file, bakeFile,
        bundleMs, cacheMs, moduleLoadMs, workerPid };
    }
  }

  private async bundle(id: AssetId, hash: string, source: string): Promise<string> {
    const dir = join(CACHE, "bundles");
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${id}-${hash}.mjs`);
    if (await Bun.file(file).exists()) return file;
    const virtual = join(ROOT, "build/art-target.ts");
    const built = await Bun.build({
      entrypoints: [virtual], target: "bun", format: "esm", packages: "external",
      plugins: [{ name: "art-source-locations", setup(build) {
        build.onResolve({ filter: /(?:^|\/)art-target\.ts$/ }, () => ({ path: virtual, namespace: "art-target" }));
        build.onLoad({ filter: /.*/, namespace: "art-target" }, () => ({ contents: source, loader: "ts" }));
        build.onResolve({ filter: /.*/, namespace: "art-target" }, args => {
          const path = Bun.resolveSync(args.path, ROOT);
          return { path, namespace: "file", external: path === join(ROOT, "build/core/manifold.ts") };
        });
        build.onResolve({ filter: /(?:^|\/)manifold(?:\.ts)?$/ }, args => {
          if (!args.path.startsWith(".") && !args.path.startsWith("/")) return;
          const path = Bun.resolveSync(args.path, dirname(args.importer));
          if (path === join(ROOT, "build/core/manifold.ts")) return { path, external: true };
        });
        build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async args => {
          const contents = await Bun.file(args.path).text();
          // Bundling must not move source-relative WASM/data paths or the baker's worker URLs into .generated.
          const located = contents.replace(/((?:from\s*|import\s*)["'])([^"']+)(["'])/g, (statement, before, specifier, after) => {
            if (!specifier.startsWith(".") || !/\/manifold(?:\.ts)?$/.test(specifier)) return statement;
            const path = Bun.resolveSync(specifier, dirname(args.path));
            return path === join(ROOT, "build/core/manifold.ts") ? `${before}${path}${after}` : statement;
          }).replace(/import\.meta\.dir\b/g, quote(dirname(args.path)))
            .replace(/import\.meta\.url\b/g, quote(pathToFileURL(args.path).href)).replace(/import\.meta\.main\b/g, "false");
          return { contents: located, loader: args.path.endsWith(".js") || args.path.endsWith(".mjs") ? "js" : "ts" };
        });
      } }],
    });
    if (!built.success || built.outputs.length !== 1) throw new Error(`Art bundle failed:\n${built.logs.map(log => String(log)).join("\n")}`);
    await cacheWrite(id, hash, "mjs", new Uint8Array(await built.outputs[0]!.arrayBuffer()), dir);
    return file;
  }

  private async run(request: ArtWork): Promise<ArtWorkResult> {
    return withGeneratorSlot(() => retryManifold(request.file, async () => {
      clearTimeout(this.idle);
      // The externalized native singleton is warm until its own transitive inputs move.
      const code = await filesHash([...WRITER, ...(await importGraph("build/core/manifold.ts"))]);
      if (this.worker && this.workerCode !== code) await this.stopWorker();
      if (!this.worker) this.startWorker(code);
      const worker = this.worker!;
      const result = await new Promise<ArtWorkResult>((resolve, reject) => {
        this.pending = { file: request.file, resolve, reject };
        worker.send(request);
      });
      if (++this.served >= this.maxRequests || result.rss >= this.maxRss) await this.stopWorker();
      else {
        const timer = setTimeout(() => { void this.stopWorker(); }, this.idleMs);
        timer.unref();
        this.idle = Number(timer);
      }
      return result;
    }), request.file);
  }

  private startWorker(code: string): void {
    this.workerCode = code;
    this.served = 0;
    const worker = Bun.spawn([process.execPath, "build/art-worker.ts"], {
      cwd: ROOT, env: generatorEnvironment(), stdout: "ignore", stderr: "inherit",
      ipc: (reply: ArtReply) => {
        const pending = this.pending;
        this.pending = undefined;
        if (!pending) return;
        if ("error" in reply) {
          // All failed generators retire; native traps then use the existing one-fresh-process retry policy.
          void this.stopWorker();
          pending.reject(reply.trapped ? new WebAssembly.RuntimeError(reply.error) : new Error(reply.error));
        } else pending.resolve(reply.result);
      },
      onExit: (_worker, code, signal, error) => {
        if (this.worker !== worker) return;
        this.worker = undefined;
        const pending = this.pending;
        this.pending = undefined;
        pending?.reject(new Error(`Art worker exited (${signal ?? code}): ${error?.message ?? "no response"}`));
      },
    });
    this.worker = worker;
  }

  private async stopWorker(): Promise<void> {
    clearTimeout(this.idle);
    this.idle = undefined;
    const worker = this.worker;
    this.worker = undefined;
    if (!worker) return;
    worker.kill();
    await worker.exited;
  }
}

if (import.meta.main) {
  let producer: ArtProducer | undefined;
  process.on("message", async (message: { request: ArtGenerateRequest; options: ArtGeneratorOptions }) => {
    producer ??= new ArtProducer(message.options);
    try {
      process.send?.({ result: await producer.generate(message.request) });
    } catch (error) {
      process.send?.({ error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  });
  process.on("disconnect", async () => { await producer?.close(); process.exit(); });
}
