import { isRecord } from "../shared/protocol/envelope";

/** One built file: its hashed URL, its size and its precompressed sizes on the wire. */
export interface ManifestFile {
  url: string;
  bytes: number;
  wire: { gzip?: number; zstd?: number };
}

/** Geometry elements reserved by this build, including measured scene headroom. */
export type GeometryPools = Readonly<Record<"vertices" | "clusters" | "clusterVertices" | "triangles" | "skinVertices", number>>;

/** `build`: a published build's content id (build/client/assets.ts); a tool's identity manifest just names itself. */
export type AssetManifest =
  | { build: string; identity?: undefined; files: Record<string, ManifestFile>; geometryPools?: GeometryPools; assetBase?: string }
  | { build: string; identity: true; geometryPools?: GeometryPools };

/** Validate the published and tool variants before any consumer keeps their values. */
export function parseAssetManifest(value: unknown): AssetManifest {
  if (!isRecord(value) || typeof value.build !== "string" || !value.build.trim() ||
    (value.identity !== undefined && value.identity !== true))
    throw new Error("Invalid asset manifest identity");
  if (value.assetBase !== undefined) {
    if (typeof value.assetBase !== "string") throw new Error("Invalid asset manifest asset base");
    normalizeAssetBase(value.assetBase);
  }
  if (value.geometryPools !== undefined) {
    const pools = value.geometryPools;
    if (!isRecord(pools) || !["vertices", "clusters", "clusterVertices", "triangles", "skinVertices"]
      .every(name => isManifestSize(pools[name])))
      throw new Error("Invalid asset manifest geometry pool capacity");
  }
  if (value.identity !== true && (!isRecord(value.files) || !Object.values(value.files).every(file =>
    isRecord(file) && typeof file.url === "string" && file.url.length > 0 && isManifestSize(file.bytes) &&
    isRecord(file.wire) && (file.wire.gzip === undefined || isManifestSize(file.wire.gzip)) &&
    (file.wire.zstd === undefined || isManifestSize(file.wire.zstd)))))
    throw new Error("Invalid asset manifest files");
  return value as AssetManifest;
}

function isManifestSize(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const MANIFEST_URL = "/assets/manifest.json";

/** Release asset root; paths stay beneath `<base>/assets/`. HTTP is only for local two-origin serving. */
export function normalizeAssetBase(value: string): string {
  const base = new URL(value);
  if ((base.protocol !== "https:" && !(base.protocol === "http:" &&
    (base.hostname === "localhost" || base.hostname === "127.0.0.1" || base.hostname === "[::1]"))) ||
    base.username || base.password || base.search || base.hash ||
    !/^\/(?:[a-zA-Z0-9_-]+\/?)*$/.test(base.pathname))
    throw new Error("Asset base must be HTTPS (or loopback HTTP), without credentials, query or fragment, and a plain directory path");
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return base.href;
}

/** Published worlds use their measured build budget; identity tools can provide their own. */
export function loadedGeometryPools(): GeometryPools | null {
  if (!manifest) return null;
  if (manifest.geometryPools) return manifest.geometryPools;
  if (manifest.identity) return null;
  throw new Error("The build manifest has no measured geometry pool budget");
}

/**
 * The packs whose BVH ships: reusable modular rooms/helms and decor presets (`interiorPackId`, `decorPackId`),
 * which the cabin bake traces in each instance's world frame; the build strips every
 * other pack's (build/core/pack.ts `stripRays`).
 */
export const RAY_PACKS = /^(?:interior|decor)-/;
/** The pack a cabin decor preset ships in: one per DECOR `model` root (`decor:basket-bed` → `decor-basket-bed`, build/decor). */
export function decorPackId(model: string): `decor-${string}` {
  return `decor-${model.replace(/^decor:/, "")}`;
}

let manifest: AssetManifest | null = null;
let loading: Promise<AssetManifest> | null = null;

/** Fetches the manifest once; every `assetUrl` waits on it. */
export function loadManifest(url = MANIFEST_URL): Promise<AssetManifest> {
  loading ??= (async () => {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const value: unknown = await response.json();
    manifest = parseAssetManifest(value);
    return manifest;
  })();
  return loading;
}

/** The URL of the built file `name` (its logical name under assets/). */
export function assetUrl(name: string): string {
  if (!manifest) throw new Error(`assetUrl(${name}) before loadManifest()`);
  if (manifest.identity) return `/assets/${name}`;
  const file = manifest.files[name];
  if (!file) throw new Error(`${name} is not in the build's manifest`);
  return file.url;
}
/** The published size of `name` in bytes; null for an identity (tool) manifest, which records no files. */
export function assetBytes(name: string): number | null {
  if (!manifest) throw new Error(`assetBytes(${name}) before loadManifest()`);
  return manifest.identity ? null : manifest.files[name]?.bytes ?? null;
}

/**
 * NOW: something on screen (or the veil) waits on it; starts at once. NEXT: a prefetch; at most two at a time, at low
 * fetch priority, and only while no NOW request is downloading, so a prefetch never slows what the player waits on.
 */
export type Priority = "now" | "next";
const NEXT_AT_ONCE = 2;
/** A download the network or a busy server failed is asked for again, as a lost connection is: after 0.5 s, doubling to 10 s. */
const RETRY = { firstMs: 500, maxMs: 10_000 } as const;
let nowLoading = 0, nextLoading = 0;
/** Prefetches waiting for a turn, by name: `promote` starts one at once when something comes to wait on it. */
const queued = new Map<string, (asNow: boolean) => void>();
/** Share immutable bytes, not a Response's consumable body. */
const loads = new Map<string, AssetLoad>();

function pump() {
  for (const [name, start] of queued) {
    if (nowLoading > 0 || nextLoading >= NEXT_AT_ONCE) return;
    queued.delete(name);
    start(false);
  }
}

/** A queued or active prefetch becomes NOW when a consumer comes to wait on it. */
export function promote(name: string): void {
  loads.get(name)?.promote();
}

/** The persistent store (the Cache API, keyed by hashed URL): the big files outlive the HTTP cache's limits. */
const STORE = "frontier-assets";
let store: Promise<Cache | null> | null = null;
/** The store, or null where there is none (an insecure origin, an identity manifest's unhashed names). */
function openStore(): Promise<Cache | null> {
  store ??= manifest?.identity || typeof caches === "undefined" ? Promise.resolve(null) : caches.open(STORE).catch(() => null);
  return store;
}

let pruned: Promise<void> | null = null;
/** Keep the installed build playable until its replacement has finished downloading. */
export function pruneStore(): Promise<void> {
  pruned ??= (async () => {
    const kept = await openStore();
    if (!kept || !manifest || manifest.identity) return;
    const live = new Set(Object.values(manifest.files).map(file => new URL(file.url, location.href).href));
    const installed = await caches.match(MANIFEST_URL, { cacheName: "frontier-shell" });
    if (installed) {
      const saved = parseAssetManifest(await installed.json());
      if (!saved.identity && saved.build !== manifest.build)
        for (const file of Object.values(saved.files)) live.add(new URL(file.url, location.href).href);
    }
    for (const request of await kept.keys()) if (!live.has(request.url)) await kept.delete(request);
  })();
  return pruned;
}

/** Asks the browser to keep the store through storage pressure, after a session worth keeping (web.dev). */
export function persistStore(): void {
  void navigator.storage?.persist?.().catch(() => false);
}

interface AssetBody {
  readonly blob: Blob;
  readonly headers: HeadersInit;
}

class AssetLoad {
  private now: boolean;
  private active = false;
  readonly body: Promise<AssetBody>;

  constructor(private readonly name: string, private readonly url: string, priority: Priority) {
    this.now = priority === "now";
    this.body = this.read();
  }

  promote(): void {
    if (this.now) return;
    this.now = true;
    const start = queued.get(this.name);
    if (start) {
      queued.delete(this.name);
      start(true);
    } else if (this.active) {
      nextLoading--;
      nowLoading++;
    }
  }

  private async read(): Promise<AssetBody> {
    const kept = await openStore();
    const hit = await kept?.match(this.url);
    if (hit) return { blob: await hit.blob(), headers: hit.headers };
    if (this.now) {
      this.active = true;
      nowLoading++;
    } else {
      const { promise, resolve } = Promise.withResolvers<void>();
      queued.set(this.name, (asNow) => {
        this.now = asNow;
        this.active = true;
        if (this.now) nowLoading++;
        else nextLoading++;
        resolve();
      });
      pump();
      await promise;
    }
    try {
      return await this.download(kept);
    } finally {
      this.active = false;
      if (this.now) nowLoading--;
      else nextLoading--;
      pump();
    }
  }

  /**
   * The file from the server. What the network drops or a busy server refuses (a 5xx, 408 or 429) is asked for again
   * until it arrives: whoever waits on it waits on, behind the veil, and nothing they built so far is thrown away. A
   * file the server does not have fails at once: this page's build is no longer served.
   */
  private async download(kept: Cache | null): Promise<AssetBody> {
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      try {
        // Filling the store, the HTTP cache would hold a second copy: skip it.
        const response = await fetch(this.url, { ...(this.now ? {} : { priority: "low" as const }), ...(kept ? { cache: "no-store" as const } : {}) });
        status = response.status;
        if (response.ok) {
          const blob = await response.blob(), headers = { "Content-Type": response.headers.get("content-type") ?? "application/octet-stream" };
          if (kept) void kept.put(this.url, new Response(blob, { headers })).catch(() => {});
          return { blob, headers };
        }
      } catch {
        // The network, before the answer or part-way through its body.
      }
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) throw new Error(`${this.url}: HTTP ${status}`);
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, Math.min(RETRY.maxMs, RETRY.firstMs * 2 ** attempt));
      await promise;
    }
  }
}

/** One shared download per file; each consumer owns an independently readable response. */
export async function fetchAsset(name: string, priority: Priority = "now"): Promise<Response> {
  let load = loads.get(name);
  if (!load) {
    load = new AssetLoad(name, assetUrl(name), priority);
    loads.set(name, load);
  } else if (priority === "now") load.promote();
  try {
    const { blob, headers } = await load.body;
    return new Response(blob, { headers });
  } finally {
    if (loads.get(name) === load) loads.delete(name);
  }
}
