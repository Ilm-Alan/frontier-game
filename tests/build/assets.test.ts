// The build's hashed asset names and how the gateway serves them:
// a changed file changes its own name and nothing else's; hashed files are immutable, the page and the manifest
// revalidate; a dropped file stays for one build, for tabs open on the last build, and is gone after the next.
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishAssets, readManifest, type BuildManifest } from "../../build/client/assets";
import { CABIN_LIGHTS, lastGoodPlan, shippedFiles, STREAMED_BAKES } from "../../build/build";
import { assetFile, isCabinLight, STANDING_SUN_ASSET } from "../../build/core/asset-file";
import { lastGoodBuildPlan, publishClient } from "../../build/client/main";
import { writeCabinLight } from "../../src/engine/cabin-light-format";
import { startServer } from "../../src/server/gateway/http";
import { normalizeAssetBase } from "../../src/engine/assets";
import { BAKE_VERSION } from "../../src/engine/bake-format";
import { writeStandingBake } from "../../src/engine/standing-bake";
import { STANDING_STRUCTURES } from "../../src/shared/standing-structures";
import { shard as plain } from "../harness/plain-shard";

const ROOT = mkdtempSync(join(tmpdir(), "frontier-assets-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const PAGE = `<link rel="icon" href="/assets/icon.png" /><link rel="stylesheet" href="/main.css" /><script type="module" src="/main.js"></script>`;
/** A staged build: the page, the bundle and three assets, `person.pack` holding `person`. */
async function stage(name: string, person: string): Promise<string> {
  const dir = join(ROOT, name);
  mkdirSync(join(dir, "assets/audio"), { recursive: true });
  await Promise.all([
    Bun.write(join(dir, "index.html"), PAGE), Bun.write(join(dir, "main.js"), "boot()"), Bun.write(join(dir, "main.css"), "body{}"),
    Bun.write(join(dir, "assets/icon.png"), "png"), Bun.write(join(dir, "assets/person.pack"), person), Bun.write(join(dir, "assets/audio/hub.opus"), "opus"),
  ]);
  return dir;
}
const gzip = async (path: string) => {
  const bytes = Bun.gzipSync(await Bun.file(path).arrayBuffer());
  await Bun.write(`${path}.gz`, bytes);
  return { gzip: bytes.byteLength };
};
const urls = (manifest: BuildManifest) => Object.fromEntries(Object.entries(manifest.files).map(([name, file]) => [name, file.url]));

/** A metadata-only bake header: part discovery must never require its chart or pixel payload. */
function bakeHeader(parts?: Record<string, string[]>, version = BAKE_VERSION): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ version, parts, probeParts: parts ? {} : undefined })), bytes = new Uint8Array(8 + json.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x314b4246, true);
  view.setUint32(4, json.length, true);
  bytes.set(json, 8);
  return bytes;
}

/** Every shipped logical file is present, with explicit streamed metadata except for the standing-sun atlas and one-layer cabin lights. */
async function lastGoodFixture(name: string, parts: Record<string, string[]>) {
  const root = join(ROOT, name), files: BuildManifest["files"] = {};
  const names = [...lastGoodPlan(new Set()).fresh, ...Object.values(parts).flat()];
  for (const name of names) {
    const id = name.slice(0, -5), streamed = STREAMED_BAKES.includes(id);
    const bytes = isCabinLight(id) ? writeCabinLight([{ fitting: null, color: "", bytes: bakeHeader() }])
      : name.endsWith(".bake") && (streamed || id === STANDING_SUN_ASSET) ? bakeHeader(streamed ? parts[id] ? { room: parts[id]! } : {} : undefined)
      : new Uint8Array([17]);
    const url = `/assets/${name.replace(/(\.[^.]+)$/, ".01234567$1")}`;
    await Bun.write(join(root, url), bytes);
    files[name] = { url, bytes: bytes.byteLength, wire: {} };
  }
  const manifest: BuildManifest = { build: "last-good", files, retired: [] };
  await Bun.write(join(root, "assets/manifest.json"), JSON.stringify(manifest));
  return { root, manifest, names };
}

describe("release artifacts", () => {
  test("release maps identify exact bundle bytes and survive asset-only publication without entering public output", async () => {
    const bundle = `boot(${JSON.stringify(crypto.randomUUID())})`;
    const sha256 = new Bun.CryptoHasher("sha256").update(bundle).digest("hex");
    const debug = join(".generated/debug", sha256), reports: string[] = [];
    const map = JSON.stringify({ version: 3, file: "main.js", sources: ["client.ts"], sourcesContent: [bundle], names: [], mappings: "AAAA" });
    // A release prints its size summary: expected here, so kept out of the run's output.
    const summary = spyOn(console, "log").mockImplementation(() => {});
    try {
      const before = await stage("maps-before", "person v1");
      await Bun.write(join(before, "main.js"), bundle);
      await Bun.write(join(before, "main.js.map"), map);
      const first = await publishClient(before, join(ROOT, "none"), "release");
      reports.push(join(".generated/releases", first.build));
      const report = await Bun.file(join(reports[0]!, "report.json")).json();
      const artifact = report.sourceMaps.find((row: { sha256: string }) => row.sha256 === sha256);
      expect(artifact).toEqual({ bundle: `main.${sha256.slice(0, 8)}.js`, sha256,
        map: join(debug, `main.${sha256.slice(0, 8)}.js.map`) });
      expect(await Bun.file(join(before, artifact.bundle)).text()).toBe(bundle);
      expect(await Bun.file(artifact.map).text()).toBe(map);
      expect(await Bun.file(join(debug, "artifact.json")).json()).toEqual(artifact);
      expect(readdirSync(before, { recursive: true }).some(name => String(name).endsWith(".map"))).toBe(false);
      const after = await stage("maps-after", "person v2");
      await Bun.write(join(after, "main.js"), await Bun.file(join(before, artifact.bundle)).bytes());
      const second = await publishClient(after, before, "release");
      reports.push(join(".generated/releases", second.build));
      const next = await Bun.file(join(reports[1]!, "report.json")).json();
      expect(next.sourceMaps).toContainEqual(artifact);
      expect(second.build).not.toBe(first.build);
      expect(readdirSync(after, { recursive: true }).some(name => String(name).endsWith(".map"))).toBe(false);
      expect(next.current.gzip).toBeGreaterThan(0);
      expect(next.deployment.retiredIdentityBytes).toBe("person v1".length);
      const changed = await stage("maps-changed", "person v2");
      await Bun.write(join(changed, "main.js"), bundle + ";changed()");
      const third = await publishClient(changed, after, "release");
      reports.push(join(".generated/releases", third.build));
      const changedReport = await Bun.file(join(reports[2]!, "report.json")).json();
      expect(changedReport.sourceMaps.some((row: { sha256: string }) => row.sha256 === sha256)).toBe(false);
      expect(await Bun.file(artifact.map).text()).toBe(map);
      const dev = await stage("maps-dev", "person v3");
      await Bun.write(join(dev, "main.js.map"), map);
      await publishClient(dev, after, "development");
      expect(await Bun.file(join(dev, "main.js.map")).text()).toBe(map);
    } finally {
      summary.mockRestore();
      rmSync(debug, { recursive: true, force: true });
      for (const report of reports) rmSync(report, { recursive: true, force: true });
    }
  });
});

describe("hashed assets", () => {
  test("a changed asset changes exactly its own name; a dropped one stays one build", async () => {
    const first = await publishAssets(await stage("a", "person v1"), join(ROOT, "none"), gzip);
    const second = await publishAssets(await stage("b", "person v2"), join(ROOT, "a"), gzip);
    const before = urls(first), after = urls(second);
    expect(Object.keys(after)).toEqual(["audio/hub.opus", "icon.png", "person.pack"]);
    expect(after["person.pack"]).toMatch(/^\/assets\/person\.[0-9a-f]{8}\.pack$/);
    for (const name of Object.keys(after)) expect(after[name] === before[name]).toBe(name !== "person.pack");
    expect(second.retired).toEqual([before["person.pack"]!]);
    expect(await Bun.file(join(ROOT, "b", before["person.pack"]!)).text()).toBe("person v1");
    expect(readManifest(join(ROOT, "b/assets"))).toEqual(second);
    const page = await Bun.file(join(ROOT, "b/index.html")).text();
    expect(page).toContain(`href="${after["icon.png"]}"`);
    expect(page).toMatch(/src="\/main\.[0-9a-f]{8}\.js"/);
    // The next build carries v2's person over and drops v1's.
    const third = await publishAssets(await stage("c", "person v3"), join(ROOT, "b"), gzip);
    expect(third.retired).toEqual([after["person.pack"]!]);
    expect(existsSync(join(ROOT, "c", before["person.pack"]!))).toBe(false);
    expect(await Bun.file(join(ROOT, "c", after["person.pack"]!)).text()).toBe("person v2");
  });

  test("a last good file is kept as it is: same URL, its compressed bodies linked, nothing retired", async () => {
    const first = await publishAssets(await stage("k1", "person v1"), join(ROOT, "none"), gzip);
    const dir = await stage("k2", "person v2");
    rmSync(join(dir, "assets/person.pack"));
    const kept = await publishAssets(dir, join(ROOT, "k1"), gzip, ["person.pack"]);
    expect(kept.files["person.pack"]).toEqual(first.files["person.pack"]!);
    expect(kept.retired).toEqual([]);
    expect(await Bun.file(join(dir, first.files["person.pack"]!.url)).text()).toBe("person v1");
    expect(existsSync(join(dir, `${first.files["person.pack"]!.url}.gz`))).toBe(true);
  });

  test("asset bases reject unsafe schemes, credentials and ambiguous path/config boundaries", async () => {
    expect(normalizeAssetBase("https://assets.example.test/game")).toBe("https://assets.example.test/game/");
    expect(normalizeAssetBase("http://127.0.0.1:3001")).toBe("http://127.0.0.1:3001/");
    for (const base of ["//assets.example.test", "http://assets.example.test", "data:text/plain,assets",
      "https://name:secret@assets.example.test", "https://assets.example.test/?key=x", "https://assets.example.test/#fragment",
      "https://assets.example.test/a%2fb", "https://assets.example.test/a;b", "https://assets.example.test/a'b"])
      expect(() => normalizeAssetBase(base)).toThrow();
    await expect(publishClient("unused", "unused", "development", [], "https://assets.example.test/")).rejects.toThrow("release");
  });

  test("last-good plans retain every listed bake part and rebuild the whole paired group if one is missing", () => {
    const parts = {
      "station-light": ["station-light-room-hub-part-0.bake", "station-light-room-hub-part-1.bake"],
      "yard-light": ["yard-light-room-yard-berth-part-0.bake"],
      "faraday-light": ["faraday-light-station-exterior-part-0.bake", "faraday-light-station-exterior-part-1.bake"],
    };
    const everything = [...lastGoodPlan(new Set()).fresh, ...Object.values(parts).flat()];
    const held = lastGoodPlan(new Set(everything), parts);
    expect(held.build).toEqual([]);
    expect(held.fresh).toEqual([]);
    expect(held.keep.sort()).toEqual(everything.sort());
    const missing = parts["faraday-light"][1]!;
    const plan = lastGoodPlan(new Set(everything.filter(name => name !== missing)), parts);
    const missingMetadata = lastGoodPlan(new Set(everything.filter(name => name !== "faraday-light.bake")), parts);
    expect(plan.build).toEqual(missingMetadata.build);
    expect(plan.build).toContain("faraday-light");
    expect(plan.build).toContain("station-exterior");
    expect(plan.fresh).toEqual(missingMetadata.fresh);
    for (const name of ["station-exterior.pack", "faraday-light.bake", ...parts["faraday-light"]]) expect(plan.fresh).toContain(name);
    for (const name of ["faraday-light.bake", ...parts["faraday-light"]]) expect(plan.keep).not.toContain(name);
    for (const name of ["station-light.bake", ...parts["station-light"]]) expect(plan.keep).toContain(name);
    // A freshly generated metadata list replaces the old count rather than keeping or guessing old names.
    const fresh = ["faraday-light-station-exterior-part-0.bake"];
    expect(shippedFiles("faraday-light", { "faraday-light": fresh })).toEqual(["faraday-light.bake", ...fresh]);
  });

  test("last-good manifest intake rebuilds complete station or exterior groups when a listed patch is absent on disk", async () => {
    const parts = {
      "station-light": ["station-light-room-arrivals-part-0.bake"],
      "faraday-light": ["faraday-light-station-exterior-part-0.bake"],
    };
    for (const id of ["station-light", "faraday-light"] as const) {
      const { root, manifest, names } = await lastGoodFixture(`missing-${id}`, parts);
      const missing = parts[id][0]!;
      rmSync(join(root, manifest.files[missing]!.url));
      const plan = await lastGoodBuildPlan(root);
      expect(plan).toEqual(lastGoodPlan(new Set(names.filter(name => name !== missing)), parts));
      expect(plan.build).toContain(id);
      expect(plan.build).toContain(id === "station-light" ? "room-arrivals" : "station-exterior");
      for (const name of [assetFile(id), ...parts[id]]) expect(plan.keep).not.toContain(name);
      if (id === "faraday-light") expect(plan.build).toContain(STANDING_SUN_ASSET);
      else expect(plan.keep).toContain(assetFile(STANDING_SUN_ASSET));
    }
  });

  test("last-good manifest intake rebuilds a cabin light whose layers the engine no longer reads, with its room's packs", async () => {
    const { root, manifest } = await lastGoodFixture("obsolete-cabin", {});
    const [stale, current] = CABIN_LIGHTS as [typeof CABIN_LIGHTS[number], typeof CABIN_LIGHTS[number]];
    await Bun.write(join(root, manifest.files[assetFile(stale.id)]!.url),
      writeCabinLight([{ fitting: null, color: "", bytes: bakeHeader() }, { fitting: null, color: "", bytes: bakeHeader(undefined, BAKE_VERSION - 1) }]));
    const plan = await lastGoodBuildPlan(root);
    expect(plan.build).toContain(stale.id);
    expect(plan.build).toEqual(expect.arrayContaining([...stale.packs]));
    expect(plan.build).not.toContain(current.id);
    expect(plan.keep).toContain(assetFile(current.id));
  });

  test("last-good manifest intake rebuilds a standing sun bake that lacks a standing structure, with the packs it is baked from", async () => {
    const { root, manifest } = await lastGoodFixture("new-station", {});
    const sun = join(root, manifest.files[assetFile(STANDING_SUN_ASSET)]!.url);
    const bake = (structures: readonly { id: string }[]) => writeStandingBake({ depth: new Uint16Array(0),
      json: { version: 1, width: 0, height: 0, structures: structures.map(({ id }) => ({ id, pack: "", roots: [], position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: 1, rect: [0, 0, 0, 0], matrix: [], texel: 0, depthRange: 0 })) } });
    // Every structure listed: the bake stands.
    await Bun.write(sun, bake(STANDING_STRUCTURES));
    expect((await lastGoodBuildPlan(root)).keep).toContain(assetFile(STANDING_SUN_ASSET));
    // A station this build added is in neither the bake nor the kept depot pack: both are built before serving.
    await Bun.write(sun, bake(STANDING_STRUCTURES.slice(1)));
    const plan = await lastGoodBuildPlan(root);
    expect(plan.build).toContain(STANDING_SUN_ASSET);
    expect(plan.build).toEqual(expect.arrayContaining([...new Set(STANDING_STRUCTURES.map(structure => structure.pack))]));
    expect(plan.keep).not.toContain(assetFile(STANDING_SUN_ASSET));
  });

  test.each(["release", "development"] as const)("%s hashed files are immutable; raw and compressed serving revalidate correctly", async profile => {
    const dir = await stage(`served-${profile}`, "person");
    const manifest = await publishAssets(dir, join(ROOT, "none"), profile === "release" ? gzip : async () => ({}));
    const database = join(ROOT, `served-${profile}.sqlite`);
    const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
    const app = await startServer({
      port: 0, database, staticDir: dir, shards: [{ kind: "ZONE", id: "FARADAY_STATION" }], sources: { ZONE: source, SYSTEM: source },
      hosts: "inproc", hashCost: { memoryCost: 64, timeCost: 1 },
    });
    try {
      const pack = await fetch(`${app.origin}${manifest.files["person.pack"]!.url}`, { headers: { "Accept-Encoding": "zstd, gzip" } });
      expect(pack.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(pack.headers.get("content-encoding")).toBe(profile === "release" ? "gzip" : null);
      expect(await pack.text()).toBe("person");
      const page = await (await fetch(`${app.origin}/`)).text();
      const bundle = page.match(/src="([^"]+)"/)![1]!;
      const js = await fetch(`${app.origin}${bundle}`, { headers: { "Accept-Encoding": "zstd, gzip" } });
      expect(js.headers.get("content-encoding")).toBe(profile === "release" ? "gzip" : null);
      expect(await js.text()).toBe("boot()");
      for (const path of ["/", "/assets/manifest.json"]) {
        const response = await fetch(`${app.origin}${path}`);
        expect(response.headers.get("cache-control")).toBe("no-cache");
        const etag = response.headers.get("etag")!;
        expect(etag).toMatch(/^"[0-9a-f]+(-gzip)?"$/);
        expect((await fetch(`${app.origin}${path}`, { headers: { "If-None-Match": etag } })).status).toBe(304);
      }
      // A hashed name not yet published is a miss no CDN may keep.
      const missing = await fetch(`${app.origin}/assets/person.0123abcd.pack`);
      expect([missing.status, missing.headers.get("cache-control")]).toEqual([404, "no-store"]);
      expect((await fetch(`${app.origin}/assets/person.pack`)).status).toBe(404);
    } finally {
      await app.stop();
    }
  });
});
