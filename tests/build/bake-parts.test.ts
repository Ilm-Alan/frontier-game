import { expect, test } from "bun:test";
import { assemble } from "../../build/bake/assemble";
import { ATLAS_WIDTH, type Unit } from "../../build/bake/unit";
import { bakeProbeSupport, writeBakeProbeParts } from "../../build/bake/parts";
import type { Scene } from "../../build/bake/scene";
import { applyBakeProbePart, LIGHT_WORDS, NO_PROBE, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, SUN_TILE_BYTES, SUN_TILE_WORDS, readBake, readBakePatch, type Bake } from "../../src/engine/bake-format";

function unit(room: number, width: number, height: number): Unit {
  const count = width * height;
  const sun = new Uint8Array(SUN_TILE_BYTES).fill(room ? 0xc7 : 0x31);
  return {
    charts: new Float32Array([1, 0, 0, 0, 0, 1, 1, 1, 0, 0, width, height, 0, 1, 1, 1, 0, 0]),
    triangleCharts: new Uint32Array([0]),
    lampLight: Uint32Array.from({ length: count }, (_, i) => 0x98123456 + room * 10 + i),
    indirect: Uint32Array.from({ length: count }, (_, i) => 0xa3876543 + room * 10 + i),
    direction: Uint8Array.from({ length: count * 4 }, (_, i) => 190 + room * 10 + i),
    lightKey: Uint8Array.from({ length: count }, (_, i) => 220 + room * 10 + i),
    sunCells: new Uint32Array([0]), tiles: 1, sun,
    probes: new Uint32Array([room]), probeRecords: new Float32Array([room, 0.25, 0.5, 0.75]),
    probeIrradiance: new Uint16Array(192).fill(1100 + room), probeDistance: new Uint16Array(288).fill(2200 + room),
    // The first room bakes the zone's second box, the second its first.
    roomMapBoxes: new Uint32Array([1 - room]), roomMapRecords: new Float32Array(ROOM_MAP_RECORD_FLOATS).fill(room + 0.5),
    roomMaps: Uint32Array.from({ length: ROOM_MAP_WORDS }, (_, i) => 0x40000000 + room * 0x1000000 + i),
    stats: { sceneCharts: 1, coarseTexels: count, sunCharts: 1 },
  };
}

function scene(room: number): Scene {
  return { corners: new Float32Array(0), uvs: new Float32Array(0), normals: new Float32Array(0), shading: new Float32Array(0),
    stops: new Uint8Array(0), kind: new Uint8Array(0), paint: new Uint32Array(0), paints: [], room: new Uint8Array(0),
    packTriangle: new Uint32Array(0), packTriangles: [1], lamps: new Float32Array(16).fill(room + 0.25), lampRoom: new Uint8Array([room]) };
}

/** The legacy GPU upload's packed words, independently reconstructed from a full bake. */
function packed(bake: Bake): Uint32Array {
  const sunAt = 8 + bake.lampLight.length * LIGHT_WORDS, mapsAt = sunAt + Math.ceil(bake.sun.length / 4);
  const words = new Uint32Array(mapsAt + bake.roomMaps.length);
  for (let i = 0; i < bake.lampLight.length; i++) {
    const at = 8 + i * LIGHT_WORDS, d = i * 4;
    words[at] = bake.lampLight[i]!; words[at + 1] = bake.indirect[i]!;
    words[at + 2] = bake.direction[d]! | bake.direction[d + 1]! << 8 | bake.direction[d + 2]! << 16 | bake.direction[d + 3]! << 24;
    words[at + 3] = bake.lightKey[i]!;
  }
  for (let i = 0; i < bake.sun.length; i++) words[sunAt + (i >> 2)]! |= bake.sun[i]! << ((i & 3) * 8);
  words.set(bake.roomMaps, mapsAt);
  return words;
}

test("streamed assembly preserves global metadata and exact room words: a room's sun tiles after its predecessor's, its map at its box's place", () => {
  const units = [unit(0, 2, 2), unit(1, 1, 1)], scenes = [scene(0), scene(1)], slots = new Uint32Array([0, 1]);
  const placement = [{ pack: "room-a", triangles: 1, sun: [0, 1, 0] as const }, { pack: "room-b", triangles: 1 }];
  const full = readBake(assemble(units, scenes, slots, 2, [0, 0, 0], [2, 1, 1], false, placement).buffer, "full");
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  const streamed = readBake(assemble(units, scenes, slots, 2, [0, 0, 0], [2, 1, 1], false, placement, 1.5, { id: "station-light", files }).buffer, "streamed");
  expect(full.json.parts).toBeUndefined();
  expect(streamed.json.light).toEqual(full.json.light);
  expect(streamed.json.sun).toEqual(full.json.sun);
  expect(streamed.json.rooms).toEqual(full.json.rooms);
  expect(streamed.json.stats).toEqual(full.json.stats);
  expect(streamed.json.probes).toEqual(full.json.probes);
  for (const name of ["triangleCharts", "charts", "lampRecords", "sunCells", "probeSlots", "probeRecords", "roomMapRecords"] as const)
    expect(streamed[name]).toEqual(full[name]);
  // The zone's first box is the second room's.
  expect([...full.roomMapRecords]).toEqual([...new Array(ROOM_MAP_RECORD_FLOATS).fill(1.5), ...new Array(ROOM_MAP_RECORD_FLOATS).fill(0.5)]);
  for (const name of ["lampLight", "indirect", "direction", "lightKey", "sun", "roomMaps"] as const) {
    expect(streamed[name].byteLength).toBe(0);
    expect(streamed.json.sections[name].bytes).toBe(0);
  }
  for (const name of ["probeIrradiance", "probeDistance"] as const) {
    expect(streamed.json.sections[name].bytes).toBe(0);
    expect(streamed[name].every(value => value === 0)).toBe(true);
  }
  const identity = streamed.json;
  for (const name of Object.values(streamed.json.probeParts!).flat().reverse()) applyBakeProbePart(streamed, files[name]!.buffer, name);
  expect(streamed.json).toBe(identity);
  expect(streamed.probeIrradiance).toEqual(full.probeIrradiance);
  expect(streamed.probeDistance).toEqual(full.probeDistance);
  const expected = packed(full), sunAt = 8 + full.lampLight.length * LIGHT_WORDS, mapsAt = sunAt + 2 * SUN_TILE_WORDS;
  const loaded = new Uint32Array(expected.length), written = new Set<number>();
  for (let room = 0; room < 2; room++) {
    const pack = placement[room]!.pack, names = streamed.json.parts![pack]!;
    expect(names).toEqual([`station-light-${pack}-part-0.bake`]);
    const wanted = new Set<number>(), own = new Set<number>();
    const width = units[room]!.charts[10]!, height = units[room]!.charts[11]!;
    const x = Math.floor(full.charts[room * 16 + 7]!), y = Math.floor(full.charts[room * 16 + 9]!);
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) for (let k = 0; k < LIGHT_WORDS; k++)
      wanted.add(8 + ((y + row) * ATLAS_WIDTH + x + col) * LIGHT_WORDS + k);
    for (let at = room * SUN_TILE_WORDS; at < (room + 1) * SUN_TILE_WORDS; at++) wanted.add(sunAt + at);
    for (let at = 0; at < ROOM_MAP_WORDS; at++) wanted.add(mapsAt + (1 - room) * ROOM_MAP_WORDS + at);
    for (const name of names) {
      const words = readBakePatch(files[name]!.buffer, name).words;
      for (let job = 0; job < words[0]!; job++) {
        const at = 4 + job * 4, target = words[at]!, count = words[at + 1]!, source = words[at + 2]!;
        expect([...words.subarray(source, source + count)]).toEqual([...expected.subarray(target, target + count)]);
        for (let i = 0; i < count; i++) {
          expect(own.has(target + i)).toBe(false);
          own.add(target + i); written.add(target + i); loaded[target + i] = words[source + i]!;
        }
      }
    }
    expect([...own].sort((a, b) => a - b)).toEqual([...wanted].sort((a, b) => a - b));
    expect(own.has(sunAt + room * SUN_TILE_WORDS)).toBe(true);
  }
  expect(loaded[sunAt]).toBe(0x31313131);
  expect(loaded[sunAt + SUN_TILE_WORDS]).toBe(0xc7c7c7c7);
  expect(loaded[mapsAt]).toBe(0x41000000);
  expect(loaded[mapsAt + ROOM_MAP_WORDS]).toBe(0x40000000);
  for (const at of written) expect(loaded[at]).toBe(expected[at]);
  // Arrival order cannot change the words.
  for (const name of Object.values(streamed.json.parts!).flat().reverse()) {
    const words = readBakePatch(files[name]!.buffer, name).words;
    for (let job = 0; job < words[0]!; job++) {
      const at = 4 + job * 4;
      loaded.set(words.subarray(words[at + 2]!, words[at + 2]! + words[at + 1]!), words[at]!);
    }
  }
  for (const at of written) expect(loaded[at]).toBe(expected[at]);
});

test("probe support contains every biased interpolation corner without shipping distant rooms", () => {
  const counts = [24, 3, 3], slots = Uint32Array.from({ length: 24 * 3 * 3 }, (_, i) => i);
  slots[3] = NO_PROBE;
  const owned = new Uint32Array([2 + 24 * (1 + 3)]);
  const support = bakeProbeSupport(new Float32Array([1.2, 0.4, 0.5, 2.7, 1.8, 1.9]), owned, slots, [0, 0, 0], counts, 1);
  const selected = new Set(support);
  for (const x of [1.2, 2.7]) for (const y of [0.4, 1.8]) for (const z of [0.5, 1.9])
    for (const bias of [-0.7, 0.7]) for (let corner = 0; corner < 8; corner++) {
      const c = [x, y, z].map((p, k) => Math.max(0, Math.min(counts[k]! - 1, Math.floor(p + bias) + ((corner >> k) & 1))));
      const slot = slots[c[0]! + 24 * (c[1]! + 3 * c[2]!)]!;
      if (slot !== NO_PROBE) expect(selected.has(slot)).toBe(true);
    }
  expect(selected.has(20 + 24 * 4)).toBe(false);
  expect(selected.has(NO_PROBE)).toBe(false);
  const irradiance = Uint16Array.from({ length: slots.length * 192 }, (_, i) => i & 65535);
  const distance = Uint16Array.from({ length: slots.length * 288 }, (_, i) => (i * 3) & 65535);
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  const parts = writeBakeProbeParts({ id: "station-light", files }, new Map([["room-a", support]]), irradiance, distance);
  expect(parts["room-a"]).toEqual(["station-light-room-a-probes-part-0.bake"]);
  expect(files[parts["room-a"]![0]!]!.byteLength).toBe(16 + support.length * 964);
});

