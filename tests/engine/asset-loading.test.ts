import { afterEach, expect, test, vi } from "bun:test";
import { fetchAsset, loadManifest } from "../../src/engine/assets";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
function turn(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setImmediate(resolve);
  return promise;
}

async function withFetch(files: Record<string, () => Response | Promise<Response>>, run: (requests: string[]) => Promise<void>) {
  const requests: string[] = [];
  globalThis.fetch = Object.assign(async (input: Request | URL | string) => {
    const url = String(input);
    if (url.includes("manifest")) return Response.json({ build: "asset-loading-test", identity: true });
    requests.push(url);
    const file = files[url.replace(/^\/assets\//, "")];
    if (!file) throw new Error(`Unexpected asset ${url}`);
    return file();
  }, { preconnect: realFetch.preconnect });
  try {
    await loadManifest();
    await run(requests);
  } finally { globalThis.fetch = realFetch; }
}

const geometryPools = { vertices: 256, clusters: 1, clusterVertices: 1, triangles: 1, skinVertices: 1 };
const publishedManifest = {
  build: "content-hash",
  files: { "person.pack": { url: "/assets/person.12345678.pack", bytes: 0, wire: { gzip: 0, zstd: 12 } } },
  geometryPools,
};

/** A fresh page's manifest singleton, without introducing a production reset hook. */
async function manifestConsumer(value: unknown, assertions: string): Promise<void> {
  const child = Bun.spawn([process.execPath, "--eval", `
    import { strict as assert } from "node:assert";
    import { assetUrl, loadManifest, loadedGeometryPools } from ${JSON.stringify(new URL("../../src/engine/assets.ts", import.meta.url).pathname)};
    let requests = 0;
    globalThis.fetch = async () => { requests++; return Response.json(${JSON.stringify(value)}); };
    ${assertions}
  `], { stdout: "pipe", stderr: "pipe" });
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`Manifest consumer failed: ${stderr}`);
}

test("a malformed manifest rejects the shared load without exposing or retrying its contents", async () => {
  await manifestConsumer({ ...publishedManifest, files: { "person.pack": { url: "/assets/broken", bytes: -1, wire: {} } } }, `
    const first = loadManifest(), second = loadManifest();
    assert.equal(first, second);
    await assert.rejects(first);
    await assert.rejects(loadManifest());
    assert.equal(requests, 1);
    assert.throws(() => assetUrl("person.pack"));
    assert.equal(loadedGeometryPools(), null);
  `);
});

test("duplicate queued refinements both finish with independently readable bodies", async () => {
  const started = Promise.withResolvers<void>(), blocker = Promise.withResolvers<Response>();
  await withFetch({
    "scheduler-blocker": () => { started.resolve(); return blocker.promise; },
    "shared-sky-fields": () => new Response("sky fields"),
  }, async requests => {
    const foreground = fetchAsset("scheduler-blocker");
    await started.promise;
    const cabin = fetchAsset("shared-sky-fields", "next").then(response => response.text());
    const exterior = fetchAsset("shared-sky-fields", "next").then(response => response.text());
    await turn();
    blocker.resolve(new Response("foreground"));
    await foreground;
    expect(await Promise.all([cabin, exterior])).toEqual(["sky fields", "sky fields"]);
    expect(requests).toEqual(["/assets/scheduler-blocker", "/assets/shared-sky-fields"]);
  });
});

test("a download the network or a busy server fails is asked for again until it arrives, for every consumer", async () => {
  let attempts = 0;
  vi.useFakeTimers();
  try {
    await withFetch({
      "retry-fields": () => {
        if (++attempts === 1) throw new Error("network unavailable");
        return attempts === 2 ? new Response("restarting", { status: 503 }) : new Response("recovered");
      },
    }, async () => {
      const both = Promise.all([fetchAsset("retry-fields", "next"), fetchAsset("retry-fields", "next")].map(async load => (await load).text()));
      // Each failure waits before the next request: half a second, then a second.
      while (attempts < 3) {
        vi.advanceTimersByTime(500);
        await Promise.resolve();
      }
      expect(await both).toEqual(["recovered", "recovered"]);
    });
  } finally { vi.useRealTimers(); }
});

test("a file the server does not have fails every consumer at once and permits a later request", async () => {
  let attempts = 0;
  await withFetch({
    "gone-fields": () => ++attempts === 1 ? new Response("not found", { status: 404 }) : new Response("republished"),
  }, async () => {
    const results = await Promise.allSettled([fetchAsset("gone-fields", "next"), fetchAsset("gone-fields", "next")]);
    expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
    expect(await (await fetchAsset("gone-fields")).text()).toBe("republished");
    expect(attempts).toBe(2);
  });
});
