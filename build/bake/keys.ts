import { join, resolve, relative } from "node:path";
import { filesHash, importGraph } from "../core/cache";
import { ZONE_BAKES } from "../core/asset-file";
import { CERES_PAINT, EARTH_PAINT, linearColor, STATION_EXPOSURE, STATION_SUN_KEY, SUN_COLOR, SUN_PEAK, MARS_PAINT, SKY, SKY_FIELD, ZONE_ROOMS, VENUS_PAINT } from "../../src/shared/look";
import { WORLD_ID, ZONE_LAYOUTS, type RoomId } from "../../src/shared/world";
import { BAKE_KEY_SCALE, LAMP_RECORD_FLOATS, NO_CHART, NO_PROBE, ROOM_MAP, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, roomMapDetail, SUN_LIT, SUN_SHADE, SUN_TILE, SUN_TILE_BYTES } from "../../src/engine/bake-format";
import { LIGHT_FIELD_FLOATS, type LightField } from "../../src/engine/light-field";
import { lightFieldRegion, paintReads, uvReads } from "./light";
import { lampsReaching, type Scene } from "./scene";
import type { Quality, RoomSky } from "./shared";
import { PROBE_SPACING } from "./unit";

/** A zone's probe boxes (client view/ground.ts): each room's and link's floor up to its ceiling (only `rooms`' when given). */
export function stationProbeBoxes(zone: string, rooms?: readonly RoomId[]): { min: [number, number, number]; max: [number, number, number] }[] {
  const layouts = ZONE_LAYOUTS[zone];
  if (!layouts) throw new Error(`bake: no layouts for zone ${zone}`);
  return layouts.filter(layout => !rooms || rooms.some(id => id === layout.id)).map(({ floor, ceiling }) => ({ min: [floor.minX, floor.y, floor.minZ], max: [floor.maxX, floor.y + ceiling, floor.maxZ] }));
}

const ROOT = resolve(import.meta.dir, "../..");
/**
 * Files the baker's import graph is not followed into: what it reads of them is hashed as data instead (DATA_READS,
 * the scenes, the light field's cells, the paints' coarse colours), so a prop moved in world.ts, a quest, another
 * room's look or a recipe's brushwork rebakes only the rooms whose data it changes.
 */
const STOP = new Set(["src/shared/world.ts", "src/shared/look.ts", "src/shared/recipes.ts", "src/engine/bake-format.ts", "src/engine/light-field.ts"]);
/**
 * Every value any bake reads from look.ts itself, hashed into every key (`bakerCode` checks the lists are whole). Where
 * the sun and Earth stand is not one: a room's sun and Earthshine are its station's sky (`unitKeys` `skies`, view/sky.ts
 * `zoneSky`).
 */
const FORMAT_READS = { BAKE_KEY_SCALE, LAMP_RECORD_FLOATS, NO_CHART, NO_PROBE, ROOM_MAP, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, roomMapDetail: String(roomMapDetail), SUN_LIT, SUN_SHADE, SUN_TILE, SUN_TILE_BYTES };
const FIELD_READS = { LIGHT_FIELD_FLOATS };
export const bakerReads = () => ({ STATION_EXPOSURE, STATION_SUN_KEY, SUN_COLOR, SUN_PEAK, EARTH_PAINT, MARS_PAINT, VENUS_PAINT, CERES_PAINT, SKY, SKY_FIELD, linearColor: String(linearColor), ...FORMAT_READS, ...FIELD_READS });
/** Every value a zone's bake reads from world.ts and look.ts besides `bakerReads`, hashed into each of its rooms' keys. */
const dataReads = (zone: string) => ({
  ...bakerReads(), WORLD_ID, ZONE_ROOMS: ZONE_ROOMS[zone], ZONE_LAYOUTS: stationProbeBoxes(zone), ZONE_BAKES: ZONE_BAKES[zone],
});
/** What the baker may call in recipes.ts: light.ts `paintReads` hashes what they give for every paint. */
const RECIPE_READS: Readonly<Record<string, true>> = { paintCoarse: true, isRecipeRef: true };

/**
 * The hash of radiance production: unit.ts (its kernels among its imports), its tree worker and `entries` short of STOP, and `files` alone.
 * Stopped modules contribute only represented values, never transport codecs or cache orchestration.
 * Reject unknown value imports rather than silently retaining stale light.
 */
export async function bakerCode(entries: readonly string[] = [], files: readonly string[] = []): Promise<string> {
  const graph = [...new Set((await Promise.all(["build/bake/unit.ts", "build/bake/tree.ts", ...entries].map(entry => importGraph(entry, STOP)))).flat())];
  const reads: Readonly<Record<string, object>> = {
    // ZONE_SUN_TEXEL is hashed by `unitKeys`' `sunTexel` argument.
    "src/shared/look.ts": { ...dataReads(WORLD_ID), ZONE_SUN_TEXEL: true }, "src/shared/world.ts": dataReads(WORLD_ID),
    "src/shared/recipes.ts": RECIPE_READS, "src/engine/bake-format.ts": FORMAT_READS, "src/engine/light-field.ts": FIELD_READS,
  };
  for (const file of graph) {
    for (const [, clause, from] of (await Bun.file(join(ROOT, file)).text()).matchAll(/\bimport\s+(?!type\b)([^;]*?)\s+from\s*["']([^"']+)["']/g)) {
      const module = relative(ROOT, resolve(ROOT, file, "..", from!)).replace(/(?:\.ts)?$/, ".ts");
      if (!STOP.has(module)) continue;
      const named = /^\s*\{([^}]*)\}\s*$/.exec(clause!);
      if (!named) throw new Error(`bake: ${file} reads ${clause!.trim()} from ${from}; use represented named imports in keys.ts`);
      for (const name of named[1]!.split(",").map(part => part.trim().split(/\s+as\s+/)[0]!).filter(part => part && !part.startsWith("type ")))
        if (!Object.hasOwn(reads[module]!, name))
          throw new Error(`bake: ${file} reads ${name} from ${from}; hash it in keys.ts or light.ts paintReads`);
    }
  }
  // Emission can change triangle indexing without changing any room generator or baker source.
  return filesHash([...graph, ...files, "build/core/mesh.ts", "build/core/pack.ts"]);
}
/** A typed array's bytes, for a hash. */
const bytesOf = (array: ArrayBufferView): Uint8Array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
/**
 * Each room's key: everything its bake reads, as data. Its scene's rooms' triangles, what it reads of their paints and
 * UVs (light.ts `paintReads`, `uvReads`) and lamps (each room hashed alone; a neighbour's only those that reach the room,
 * scene.ts `lampsReaching`), the light field's cells over them, its probes, the boxes whose maps it bakes, its sky,
 * DATA_READS, the rays, the baker's code and Bun.
 */
export async function unitKeys(
  zone: string, scenes: readonly Scene[], bounds: readonly { lo: number[]; hi: number[] }[], reach: readonly number[][], field: LightField,
  probes: readonly Uint32Array[], inside: Uint8Array, origin: readonly number[], counts: readonly number[], quality: Quality, skies: readonly RoomSky[],
  sunTexel?: number, roomBoxes?: readonly (readonly { index: number; min: readonly number[]; max: readonly number[] }[])[],
): Promise<string[]> {
  const common = JSON.stringify({ code: await bakerCode(), bun: Bun.version, quality, sunTexel, data: dataReads(zone), origin, counts, spacing: PROBE_SPACING, field: [field.origin, field.cell, field.width, field.height] });
  const rooms = scenes.map(scene => sceneHash(new Bun.CryptoHasher("sha256"), scene, new Float32Array(0)).digest("hex"));
  return reach.map((list, r) => {
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(`${common}\0${r}\0${JSON.stringify(skies[r])}\0${list.map(q => `${q}:${rooms[q]}`).join(",")}\0`);
    for (const q of list) {
      const lamps = lampsReaching(scenes[q]!, r, bounds[r]!.lo, bounds[r]!.hi).lamps;
      hasher.update(`${q}:${lamps.length}\0`).update(bytesOf(lamps));
    }
    const lo = [0, 2].map(k => Math.min(...list.map(q => bounds[q]!.lo[k]!))), hi = [0, 2].map(k => Math.max(...list.map(q => bounds[q]!.hi[k]!)));
    hasher.update(bytesOf(lightFieldRegion(field, lo[0]!, lo[1]!, hi[0]!, hi[1]!)));
    hasher.update(bytesOf(probes[r]!));
    hasher.update(new Uint8Array(Array.from(probes[r]!, index => (inside[index >> 3]! >> (index & 7)) & 1)));
    hasher.update(JSON.stringify(roomBoxes?.[r] ?? []));
    return hasher.digest("hex");
  });
}

/**
 * Each room's layout's key (unit.ts `Layout`): all a layout reads, as data. Its scene's rooms' geometry (their
 * triangles, normals, vertex normals, what each stops and what kind it is), its sun, the sun's grid, the rays that find
 * where the sun falls and which charts face no room, the baker's code and Bun; never a lamp, a paint or the light field.
 */
export async function layoutKeys(scenes: readonly Scene[], reach: readonly number[][], quality: Quality, skies: readonly RoomSky[], sunTexel?: number): Promise<string[]> {
  const common = JSON.stringify({ code: await bakerCode(), bun: Bun.version, sunRays: quality.sunRays, outside: quality.outside, sunTexel, format: FORMAT_READS });
  const rooms = scenes.map(scene => {
    const hasher = new Bun.CryptoHasher("sha256");
    for (const array of [scene.corners, scene.normals, scene.shading, scene.stops, scene.kind, scene.packTriangle]) hasher.update(bytesOf(array));
    return hasher.update(JSON.stringify([scene.kind.length, scene.packTriangles])).digest("hex");
  });
  return reach.map((list, r) => new Bun.CryptoHasher("sha256")
    .update(`${common}\0${r}\0${JSON.stringify([skies[r]!.sunDirection, skies[r]!.sunAngularRadius])}\0${list.map(q => `${q}:${rooms[q]}`).join(",")}`).digest("hex"));
}

/** What a bake reads of a scene, into `hasher`: its triangles, what it reads of their paints and UVs, and `lamps` (its own by default). */
export function sceneHash(hasher: Bun.CryptoHasher, scene: Scene, lamps = scene.lamps): Bun.CryptoHasher {
  for (const array of [scene.corners, uvReads(scene.paints, scene.paint, scene.uvs), scene.normals, scene.shading, scene.stops, scene.kind, scene.paint, scene.packTriangle, lamps])
    hasher.update(bytesOf(array));
  hasher.update(JSON.stringify([scene.kind.length, lamps.length, scene.paints.length, scene.packTriangles]));
  for (const bytes of paintReads(scene.paints)) hasher.update(bytes);
  return hasher;
}
