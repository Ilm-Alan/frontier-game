import { copyFile, link, mkdir, readdir, rename } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { normalizeAssetBase, type AssetManifest, type ManifestFile } from "../../src/engine/assets";
import { checkSceneBudget } from "../build";

/** Files served compressed (the server prefers zstd, then gzip; src/server/gateway/http.ts). */
const COMPRESSED = /\.(?:html|js|css|json|pack|bake|charts|ktx2|bin)$/;
/** A hashed file name: `<name>.<8 hex>.<ext>`. */
export const HASHED = /\.[0-9a-f]{8}\.[a-z0-9]+$/;

/** The build's manifest, with the previous build's hashed files this one dropped (kept until the next build). */
export type BuildManifest = Extract<AssetManifest, { files: unknown }> & { retired: string[] };

function contentHash(bytes: ArrayBuffer | Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 8);
}

/** `dir/name.ext` → `dir/name.<hash>.ext`. */
function hashedName(path: string, hash: string): string {
  const dot = path.lastIndexOf(".");
  return `${path.slice(0, dot)}.${hash}${path.slice(dot)}`;
}

/** Transport origins/prefixes never become disk paths; published layout always stays `assets/<hashed name>`. */
function localURL(url: string): string {
  const path = new URL(url, "https://build.invalid").pathname;
  const start = path.lastIndexOf("/assets/");
  if (start < 0 || !/^\/assets\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_.-]*$/.test(path.slice(start)) ||
    path.includes("..")) throw new Error(`Invalid published asset URL: ${url}`);
  return path.slice(start);
}

/**
 * Renames every file of `root/assets` and `root/main.{js,css}` to its hashed name, points index.html at them,
 * precompresses (`compress`) and writes `assets/manifest.json`. `previous`: the live build's directory, whose files
 * this build drops are carried over (`retired`) until the next build. `keep`: logical names this build takes from
 * `previous` as they are (its last good packs and bakes, build/client/main.ts `--last-good`), linked with their
 * compressed bodies rather than read again.
 */
export async function publishAssets(root: string, previous: string, compress: (path: string) => Promise<ManifestFile["wire"]>,
  keep: readonly string[] = [], assetBase?: string): Promise<BuildManifest> {
  const base = assetBase === undefined ? undefined : normalizeAssetBase(assetBase);
  const files: Record<string, ManifestFile> = {};
  const assets = join(root, "assets");
  const names = (await readdir(assets, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(assets.length + 1)).sort();
  await Promise.all(names.map(async name => {
    const bytes = await Bun.file(join(assets, name)).bytes();
    const hashed = hashedName(name, contentHash(bytes));
    await rename(join(assets, name), join(assets, hashed));
    files[name] = { url: base ? new URL(`assets/${hashed}`, base).href : `/assets/${hashed}`, bytes: bytes.byteLength,
      wire: COMPRESSED.test(name) ? await compress(join(assets, hashed)) : {} };
  }));
  const last = keep.length ? readManifest(join(previous, "assets")) : null;
  for (const name of keep) {
    const file = last && !last.identity ? last.files[name] : undefined;
    if (!file) throw new Error(`${previous} holds no ${name} to keep`);
    for (const suffix of ["", ".gz", ".zst"]) {
      const from = join(previous, localURL(file.url) + suffix), to = join(root, localURL(file.url) + suffix);
      if (suffix && !existsSync(from)) continue;
      await mkdir(dirname(to), { recursive: true });
      await link(from, to).catch(() => copyFile(from, to));
    }
    const path = localURL(file.url);
    files[name] = { ...file, url: base ? new URL(path.slice(1), base).href : path };
  }
  const client: Record<string, string> = {};
  for (const name of ["main.js", "main.css"]) {
    const bytes = await Bun.file(join(root, name)).bytes();
    client[name] = hashedName(name, contentHash(bytes));
    await rename(join(root, name), join(root, client[name]));
    await compress(join(root, client[name]));
  }
  const page = (await Bun.file(join(root, "index.html")).text())
    .replace(/"\/(main\.(?:js|css))"/g, (_, name: string) => `"/${client[name]}"`)
    .replace(/"\/assets\/([^"]+)"/g, (_, name: string) => {
      const file = files[name];
      if (!file) throw new Error(`index.html names /assets/${name}, which the build did not write`);
      return `"${file.url}"`;
    }).replace(/<(img|link)\b([^>]*?(?:src|href)="https?:\/\/[^"]+"[^>]*)>/g,
      (tag, kind: string, attributes: string) => base && !/\bcrossorigin\s*=/.test(attributes)
        ? `<${kind} crossorigin="anonymous"${attributes}>` : tag);
  await Bun.write(join(root, "index.html"), page);
  await compress(join(root, "index.html"));

  // Measure the files actually published, after last-good packs have been linked into this build.
  const geometryPools = await checkSceneBudget(assets, name => files[name] ? join(root, localURL(files[name]!.url)) : null);
  const retired = await carryOver(previous, root, new Set(Object.values(files).map(file => localURL(file.url))));
  // The build's identity: every file it names, by content, and the capacities measured from those files.
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  const build = contentHash(new TextEncoder().encode(JSON.stringify([client, Object.values(sorted).map(({ url }) => url), geometryPools])));
  const manifest: BuildManifest = { build, files: sorted, retired, ...(geometryPools ? { geometryPools } : {}), ...(base ? { assetBase: base } : {}) };
  await Bun.write(join(assets, "manifest.json"), JSON.stringify(manifest));
  await compress(join(assets, "manifest.json"));
  return manifest;
}

/** Catalogue cost is one negotiated body per current URL, never compressed siblings or retained old assets. */
export async function releaseSizeReport(root: string, manifest: BuildManifest) {
  for (const [name, file] of Object.entries(manifest.files)) {
    const path = join(root, localURL(file.url));
    if (!existsSync(path) || Bun.file(path).size !== file.bytes)
      throw new Error(`Release report: ${name} identity body is missing or differs from its manifest size`);
    for (const [codec, suffix] of [["gzip", ".gz"], ["zstd", ".zst"]] as const) {
      const declared = file.wire[codec];
      if (declared !== undefined && (!existsSync(path + suffix) || Bun.file(path + suffix).size !== declared))
        throw new Error(`Release report: ${name} ${codec} body is missing or differs from its manifest wire size`);
    }
  }
  const catalogue = [...new Map(Object.entries(manifest.files).map(([name, file]) =>
    [localURL(file.url), { name, path: localURL(file.url).slice(1), bytes: file.bytes,
      gzip: file.wire.gzip ?? file.bytes, zstd: file.wire.zstd ?? file.bytes }])).values()];
  const page = await Bun.file(join(root, "index.html")).text();
  const client = [...new Set([...page.matchAll(/["']\/(main\.[0-9a-f]{8}\.(?:js|css))["']/g)].map(match => match[1]!))];
  if (!client.some(name => name.endsWith(".js")) || !client.some(name => name.endsWith(".css")))
    throw new Error("Release report requires the current HTML's hashed JS and CSS");
  const entrypoints = ["index.html", "assets/manifest.json", ...client].map(path => {
    const bytes = Bun.file(join(root, path)).size;
    return { name: path, path, bytes,
      gzip: existsSync(join(root, `${path}.gz`)) ? Bun.file(join(root, `${path}.gz`)).size : bytes,
      zstd: existsSync(join(root, `${path}.zst`)) ? Bun.file(join(root, `${path}.zst`)).size : bytes };
  });
  const [catalogueTotal, currentTotal] = [catalogue, [...catalogue, ...entrypoints]].map(rows => rows.reduce((sum, row) => ({
    identity: sum.identity + row.bytes, gzip: sum.gzip + row.gzip, zstd: sum.zstd + row.zstd,
  }), { identity: 0, gzip: 0, zstd: 0 }));
  const current = new Set([...catalogue, ...entrypoints].map(row => row.path));
  const retired = new Set(manifest.retired.map(url => localURL(url).slice(1)));
  const deployment = { currentIdentityBytes: 0, currentCompressionBytes: 0,
    retiredIdentityBytes: 0, retiredCompressionBytes: 0, otherBytes: 0, totalBytes: 0 };
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(root, join(entry.parentPath, entry.name));
    const body = path.replace(/\.(?:gz|zst)$/, ""), compressed = body !== path;
    const size = Bun.file(join(root, path)).size;
    if (current.has(body)) deployment[compressed ? "currentCompressionBytes" : "currentIdentityBytes"] += size;
    else if (retired.has(body)) deployment[compressed ? "retiredCompressionBytes" : "retiredIdentityBytes"] += size;
    else deployment.otherBytes += size;
    deployment.totalBytes += size;
  }
  return { build: manifest.build, catalogue: catalogueTotal!, entrypoints, current: currentTotal!,
    largestAssets: {
      gzip: [...catalogue].sort((a, b) => b.gzip - a.gzip || a.name.localeCompare(b.name)).slice(0, 10),
      zstd: [...catalogue].sort((a, b) => b.zstd - a.zstd || a.name.localeCompare(b.name)).slice(0, 10),
    }, deployment,
    interpretation: "Current totals include each current asset body once plus current JS, CSS, HTML and manifest. Gzip/zstd use identity where that codec is absent. Catalogue is all assets, not a first-reveal download prediction. Deployment separately includes identity bodies, compression siblings and retired retention; sizes exclude HTTP headers and filesystem overhead." };
}

/** Copies the previous build's hashed files the new one no longer names; their URLs. */
async function carryOver(previous: string, root: string, current: ReadonlySet<string>): Promise<string[]> {
  const old = readManifest(join(previous, "assets"));
  if (!old || old.identity) return [];
  const retired: string[] = [];
  for (const { url } of Object.values(old.files)) {
    const path = localURL(url), from = join(previous, path), to = join(root, path);
    if (current.has(path) || !existsSync(from)) continue;
    await mkdir(dirname(to), { recursive: true });
    for (const suffix of ["", ".gz", ".zst"]) if (existsSync(from + suffix)) await copyFile(from + suffix, to + suffix);
    retired.push(url);
  }
  return retired.sort();
}

/** A served directory's manifest (`<assets>/manifest.json`), or null without one. */
export function readManifest(assets: string): AssetManifest | null {
  const path = join(assets, "manifest.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as AssetManifest : null;
}

/** The file on disk holding the logical asset `name` in a served `assets` directory, or null. */
export function assetPath(assets: string, name: string, manifest = readManifest(assets)): string | null {
  if (!manifest) return null;
  const path = manifest.identity ? join(assets, name) : manifest.files[name] ? join(assets, "..", localURL(manifest.files[name]!.url)) : null;
  return path && existsSync(path) ? path : null;
}

/** Every logical name in a served `assets` directory. */
export function assetNames(assets: string, manifest = readManifest(assets)): string[] {
  if (!manifest) return [];
  if (!manifest.identity) return Object.keys(manifest.files);
  const entries = existsSync(assets) ? readdirSync(assets, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()) : [];
  return entries.map(entry => relative(assets, join(entry.parentPath, entry.name)))
    .filter(name => name !== "manifest.json" && !name.endsWith(".gz") && !name.endsWith(".zst"));
}
