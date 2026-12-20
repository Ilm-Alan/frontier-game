// The resident set's budget: a scene holds what stays, one zone's packs, two cabins and the decor; a tour of comings
// and goings through the pools' allocator fails only where the pools are too small for what is held and the gaps left
// at the low end, and a zone's packs always find the high end free.
import { expect, test } from "bun:test";
import { mkdtemp, rename, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { residentSceneBudget, type ResidentComposition } from "../../build/core/scene-budget-cache";
import { checkGeometryBuffers, checkTour, GEOMETRY_POOLS, measuredCapacity, scenes, tour } from "../../build/core/scene-budget";
import type { PoolCounts, Residents } from "../../build/core/scene-budget";
import { DEVICE_BUFFER_FLOOR } from "../../src/engine/gpu";
import { worldGeometryBytes } from "../../src/engine/world";

/** A pack of `vertices`, its other pools in proportion. */
const take = (vertices: number): PoolCounts => ({ vertices, clusters: Math.ceil(vertices / 50), clusterVertices: vertices, triangles: vertices, skinVertices: 0 });
const SIZES: Readonly<Record<string, number>> = {
  person: 10, ship: 100, chest: 20, "space-depots": 400, "station-exterior": 300, "space-rocks": 50,
  "room-a1": 200, "room-a2": 300, "room-b1": 150, "room-c1": 60,
  "interior-large": 120, "interior-bridge": 40, "interior-lounge": 70, "interior-workshop": 60, "decor-bed": 20, "decor-fern": 10,
};
const counts = (id: string) => take(SIZES[id]!);
const RESIDENTS: Residents = {
  boot: ["person", "ship", "chest"],
  aboard: ["space-depots", "station-exterior", "space-rocks"],
  zones: {
    A: { rooms: ["room-a1", "room-a2"], exterior: ["station-exterior"] },
    B: { rooms: ["room-b1"], exterior: ["space-depots"] },
    C: { rooms: ["room-c1"], exterior: ["space-depots"] },
  },
  cabins: [["interior-large"], ["interior-bridge", "interior-lounge"], ["interior-bridge", "interior-workshop"]],
  decor: ["decor-bed", "decor-fern"],
};

test("a tour holds one zone's rooms at a time and fails only where the pools are too small", () => {
  const roomy = take(4000);
  const run = tour(RESIDENTS, counts, roomy, 2000, "budget");
  expect(run.failure).toBeNull();
  // Never two zones' rooms at once: at most the heaviest scene and a cabin swap's overlap (a third cabin, its decor).
  expect(run.held.vertices).toBeLessThanOrEqual(1640 + 120 + 30);
  expect(run.held.vertices).toBeGreaterThanOrEqual(880 + 500);
  const tight = tour(RESIDENTS, counts, take(1500), 2000, "budget");
  expect(tight.failure).toMatch(/: no run of \d+ \w+ \(\d+ of \d+ held, the longest free run \d+\)/);
});

test("the tour gate rejects a fixed budget instead of enlarging it until allocations fit", () => {
  const capacity = take(1500), before = { ...capacity };
  const toured = tour(RESIDENTS, counts, capacity, 4000, "resident-tour");
  expect(toured.failure).not.toBeNull();
  expect(() => checkTour(RESIDENTS, counts, capacity)).toThrow(`a 4000-step tour of the resident set found no room for ${toured.failure}`);
  expect(capacity).toEqual(before);
});

test("open ground taking two fifths of the pools finds its run again, however the cabins, their decor and Sol's set came and went", () => {
  // Tycho's share of the measured pools: one pack larger than everything that stays.
  const sizes: Readonly<Record<string, number>> = { ...SIZES, "terrain-d": 1300 };
  const sized = (id: string) => take(sizes[id]!);
  const residents: Residents = { ...RESIDENTS, zones: { ...RESIDENTS.zones, D: { rooms: ["terrain-d"], exterior: [] } } };
  const capacity = measuredCapacity(scenes(residents, sized));
  expect(1300 / capacity.vertices).toBeGreaterThan(0.4);
  for (let seed = 0; seed < 24; seed++) expect(tour(residents, sized, capacity, 4000, `ground-${seed}`).failure).toBeNull();
});

test("the gate refuses a zone's pack the client would not take for one", () => {
  const residents: Residents = { ...RESIDENTS, zones: { ...RESIDENTS.zones, D: { rooms: ["cave-d"], exterior: [] } } };
  expect(() => checkTour(residents, id => take(SIZES[id] ?? 100), take(4000))).toThrow(/disagree on which packs are a zone's own: cave-d$/);
});

test("content is never trimmed to a binding size: pools of three times Faraday's heaviest scene pass the gate, only the device's floor refuses", () => {
  // The pools a published build reserves for Faraday's heaviest scene (5.59 M static vertices) with headroom, three times over.
  const faraday = { vertices: 6_981_888, clusters: 115_968, clusterVertices: 7_280_640, triangles: 5_402_368, skinVertices: 239_616 };
  const tripled = Object.fromEntries(GEOMETRY_POOLS.map(pool => [pool, faraday[pool] * 3])) as PoolCounts;
  expect(() => checkGeometryBuffers(tripled)).not.toThrow();
  expect(worldGeometryBytes(tripled).positions).toBeGreaterThan(128 * 1024 * 1024 * 2);
  // The vertex pool that no longer fits a binding of the floor's size is rejected by name.
  const most = Math.floor(DEVICE_BUFFER_FLOOR / 16);
  expect(() => checkGeometryBuffers({ ...faraday, vertices: most })).not.toThrow();
  expect(() => checkGeometryBuffers({ ...faraday, vertices: most + 1 })).toThrow(/resident surfaces: \d+ bytes exceeds the 1073741824-byte storage binding/);
});

/** Header-only fixture: capacity consumes counts, never geometry bodies. */
function packHeader(vertices: number): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ counts: take(vertices) }));
  const bytes = new Uint8Array(8 + json.length);
  new DataView(bytes.buffer).setUint32(4, json.length, true);
  bytes.set(json, 8);
  return bytes;
}

function composition(residents: Residents): ResidentComposition {
  return {
    key: JSON.stringify(residents),
    packs: [...new Set([...residents.boot, ...residents.aboard, ...Object.values(residents.zones).flatMap(zone => [...zone.rooms, ...zone.exterior]),
      ...residents.cabins.flat(), ...residents.decor])],
    residents: () => residents,
  };
}

async function budgetFixture(run: (dir: string, cache: string, input: ResidentComposition) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "frontier-scene-budget-"));
  try {
    await Promise.all(Object.entries(SIZES).map(([id, vertices]) => Bun.write(join(dir, `${id}.pack`), packHeader(vertices))));
    await run(dir, join(dir, "cache"), composition(RESIDENTS));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("same-size pack rewrites invalidate cached counts even with the old mtime restored", async () => {
  await budgetFixture(async (dir, cache, input) => {
    const first = (await residentSceneBudget(input, name => join(dir, name), cache))!;
    const file = join(dir, "person.pack"), before = await stat(file);
    await Bun.write(file, packHeader(90));
    await utimes(file, before.atime, before.mtime);
    expect((await stat(file)).size).toBe(before.size);
    const changed = (await residentSceneBudget(input, name => join(dir, name), cache))!;
    expect(changed).not.toBe(first);
    expect(changed.each[0]!.total.vertices).toBe(first.each[0]!.total.vertices + 80);
  });
});

test("an atomic pack replacement invalidates a warm successful measurement", async () => {
  await budgetFixture(async (dir, cache, input) => {
    const first = (await residentSceneBudget(input, name => join(dir, name), cache))!;
    const replacement = join(dir, "next.pack");
    await Bun.write(replacement, packHeader(90));
    await rename(replacement, join(dir, "person.pack"));
    const changed = (await residentSceneBudget(input, name => join(dir, name), cache))!;
    expect(changed.each[0]!.total.vertices).toBe(first.each[0]!.total.vertices + 80);
  });
});

test("real allocator failures reject instead of returning or caching a successful capacity", async () => {
  await budgetFixture(async (dir, cache) => {
    const residents: Residents = { boot: [], aboard: [], zones: { A: { rooms: [], exterior: [] }, B: { rooms: [], exterior: [] } },
      cabins: [["cabin-a"], ["cabin-b"], ["cabin-c"]], decor: [] };
    const input = composition(residents);
    await Promise.all(input.packs.map(id => Bun.write(join(dir, `${id}.pack`), packHeader(10_000))));
    await expect(residentSceneBudget(input, name => join(dir, name), cache)).rejects.toThrow("tour of the resident set found no room");
    await expect(residentSceneBudget(input, name => join(dir, name), cache)).rejects.toThrow("tour of the resident set found no room");
    await Promise.all(input.packs.map(id => Bun.write(join(dir, `${id}.pack`), packHeader(10))));
    expect((await residentSceneBudget(input, name => join(dir, name), cache))!.toured.failure).toBeNull();
  });
});
