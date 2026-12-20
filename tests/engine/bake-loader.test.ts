import { expect, test } from "bun:test";
import { loadManifest } from "../../src/engine/assets";
import { loadBakeParts, loadBakedAsset } from "../../src/engine/bake-loader";
import { applyBakeProbePart, BAKE_VERSION, writeBake, writeBakePatch, writeBakeProbePart } from "../../src/engine/bake-format";

test("room lighting requests contain only selected parts and share already downloaded parts", async () => {
  const parts = { "room-a": ["lighting-room-a-part-0.bake"], "room-b": ["lighting-room-b-part-0.bake"] };
  const probeParts = { "room-a": ["lighting-room-a-probes-part-0.bake"], "room-b": ["lighting-room-b-probes-part-0.bake"] };
  const irradiance = Uint16Array.from({ length: 384 }, (_, i) => (i * 331) & 65535), distance = Uint16Array.from({ length: 576 }, (_, i) => (65535 - i * 137) & 65535);
  const a = writeBakeProbePart(new Uint32Array([0]), irradiance, distance);
  const b = writeBakeProbePart(new Uint32Array([0, 1]), irradiance, distance);
  const metadata = writeBake({ version: BAKE_VERSION, rooms: [{ pack: "room-a", triangles: 0 }, { pack: "room-b", triangles: 0 }],
    charts: 0, lamps: 0, light: { width: 1, height: 1 }, sun: { tiles: 0 },
    probes: { origin: [0, 0, 0], spacing: 1, counts: [2, 1, 1], active: 2 }, stats: {}, parts, probeParts,
  }, { triangleCharts: new Uint32Array(), charts: new Float32Array(), lampRecords: new Float32Array(), lampLight: new Uint32Array(),
    indirect: new Uint32Array(), direction: new Uint8Array(), lightKey: new Uint8Array(),
    sunCells: new Uint32Array(), sun: new Uint8Array(), probeSlots: new Uint32Array([0, 1]), probeRecords: new Float32Array(8),
    probeIrradiance: new Uint16Array(), probeDistance: new Uint16Array(), roomMapRecords: new Float32Array(), roomMaps: new Uint32Array() });
  const patch = writeBakePatch([{ at: 8, data: new Uint32Array([42]) }]);
  const requests: string[] = [], realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(async (input: Request | URL | string) => {
    const name = String(input);
    if (name.includes("manifest")) return Response.json({ build: "bake-loader-test", identity: true });
    requests.push(name);
    return new Response(name.endsWith("lighting.bake") ? metadata : name.includes("probes") ? name.includes("room-a") ? a : b : patch);
  }, { preconnect: realFetch.preconnect });
  try {
    await loadManifest();
    const bake = await loadBakedAsset("lighting.bake", ["room-a"]);
    expect(requests).toEqual(["/assets/lighting.bake", "/assets/lighting-room-a-part-0.bake", "/assets/lighting-room-a-probes-part-0.bake"]);
    const identity = bake.json;
    expect(bake.probeRevision).toBe(1);
    expect(bake.probeIrradiance.subarray(0, 192)).toEqual(irradiance.subarray(0, 192));
    expect(bake.probeDistance.subarray(0, 288)).toEqual(distance.subarray(0, 288));
    expect(bake.probeIrradiance.subarray(192).every(value => value === 0)).toBe(true);
    expect(bake.patches).toHaveLength(1);
    await loadBakeParts(bake, ["room-b"], "next");
    expect(requests.at(-1)).toBe("/assets/lighting-room-b-probes-part-0.bake");
    expect(bake.json).toBe(identity);
    expect(bake.probeIrradiance).toEqual(irradiance);
    expect(bake.probeDistance).toEqual(distance);
    expect(bake.probeRevision).toBe(2);
    expect(bake.patches).toHaveLength(2);
    await loadBakeParts(bake, ["room-b", "room-a", "room-b"]);
    expect(requests).toHaveLength(5);
    expect(bake.probeRevision).toBe(2);
    expect(() => applyBakeProbePart(bake, b.buffer.slice(0, -2), "truncated")).toThrow("length");
    const invalid = a.slice();
    new Uint32Array(invalid.buffer, 16, 1)[0] = 2;
    expect(() => applyBakeProbePart(bake, invalid.buffer, "bad-slot")).toThrow("slot");
    expect(bake.probeRevision).toBe(2);
    const obsolete = a.slice();
    new DataView(obsolete.buffer).setUint32(4, 1, true);
    expect(() => applyBakeProbePart(bake, obsolete.buffer, "obsolete")).toThrow("header");
    expect(bake.probeIrradiance).toEqual(irradiance);
    await expect(loadBakeParts(bake, ["room-missing"])).rejects.toThrow("no lighting");
    delete bake.json.probeParts;
    await expect(loadBakeParts(bake, ["room-a"])).rejects.toThrow("streamed lighting/probe parts");
  } finally { globalThis.fetch = realFetch; }
});
