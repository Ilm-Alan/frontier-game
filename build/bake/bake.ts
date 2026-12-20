// The station's baked light (the bake; bake-format.ts the file): every static
// surface's light path-traced on the GPU from the zone's room packs, room by room, each room's part cached by what it
// is made from.
//
// A room is baked in a scene of its own pack and its neighbours' (the rooms whose packs' bounds meet its own: those a
// door joins it to), so the light through its doors (their lamps, their shadows, their bounce) is right; the
// neighbours' charts take a few rays only, for the light they pass in, and only the neighbours' lamps that reach the
// room light it. Its key (`unitKeys`) hashes, as data, all a room's bake reads: its scene's triangles, what it reads of
// their paints (light.ts `paintReads`: never a recipe's brushwork, only its coarse colour) and lamps, the light field
// over them, its probes, and the baker's own code. So editing a room rebakes it and the neighbours it reaches and
// nothing else, a paint's grain or finish rebakes nothing, and the bake assembled from the rooms' parts is byte for byte
// the one made from nothing (build/bake/check.ts proves it).
//
// Each room's layout (unit.ts `Layout`: its charts, grids, points, sun tiles and tree) is cached apart, by its scene's
// geometry and sun alone (`layoutKeys`), and shared by draft and full bakes: a change to a room's lamps or its
// fittings' faces relights it and the neighbours it reaches with the GPU's light passes only.
//
// CLI lives in build/bake/main.ts; this module consumes plain sky data and imports no content.
import { serialize, deserialize } from "bun:jsc";
import { join } from "node:path";
import { BAKE_ASSET, ZONE_BAKES } from "../core/asset-file";
import { CACHE, cacheRead, cacheWrite } from "../core/cache";
import { withBakeSlot } from "../core/generation";
import { readPack, type Pack } from "../../src/engine/pack";
import { NO_PROBE } from "../../src/engine/bake-format";
import { SUN_TAN, ZONE_ROOMS, ZONE_SUN_TEXEL } from "../../src/shared/look";
import { WORLD_ID, type RoomId } from "../../src/shared/world";
import { stationLightField } from "../../src/client/view/light-field";
import { joinScenes, lampsReaching, roomPackId, stationScene } from "./scene";
import type { RoomSky } from "./shared";
import { BAKE_KERNELS, DRAFT, layoutRoom, lightRoom, QUALITY, PROBE_SPACING, type Context, type Layout, type Unit } from "./unit";
import { assemble } from "./assemble";
import { BakeGpu } from "./gpu";
import { layoutKeys, stationProbeBoxes, unitKeys } from "./keys";

/** Rooms baked at once: one's scene laid out on the CPU while another's rays run on the GPU. */
const ROOMS_AT_ONCE = 2;

interface BakeOptions {
  /** Each room's sky, its station's (view/sky.ts `zoneSky`): its sun is the sun its bake lights it by. */
  skies: Readonly<Partial<Record<RoomId, RoomSky>>>;
  /** A draft bake (unit.ts DRAFT): a fraction of the rays, for judging lamps; its rooms' parts cached apart from the full bake's. */
  draft?: boolean;
  /** The ground zone baked (world.ts WORLD_ID by default): its rooms (look.ts ZONE_ROOMS) and their light field. */
  zone?: string;
  /** Art-room iteration traces only these packs, in this order; the shipped bake always uses the zone's every room. */
  rooms?: readonly RoomId[];
  /** Bake every room afresh, reading no cached part (they are still written). */
  cold?: boolean;
  /** Where the rooms' parts and layouts are cached (default .generated/assets). */
  cache?: string;
  /** Ship metadata and bounded per-room GPU patches instead of the complete pixel sections. */
  parts?: boolean;
  log?: (line: string) => void;
}

export interface Baked {
  bytes: Uint8Array<ArrayBuffer>;
  parts: Record<string, Uint8Array<ArrayBuffer>>;
  /** The rooms baked this time (the rest came from the cache). */
  baked: RoomId[];
  /** The bake's identity: a hash of its rooms' keys. */
  hash: string;
}

/**
 * Bakes a ground zone (Faraday by default) from its room packs (look.ts ZONE_ROOMS order), or an explicitly named
 * art-room subset. Each room whose key moved is baked on the GPU; the rest read from the cache before assembly.
 */
export async function bakeStation(packs: readonly Pack[], options: BakeOptions): Promise<Baked> {
  const log = options.log ?? (() => {});
  const zone = options.zone ?? WORLD_ID;
  const rooms = options.rooms ?? ZONE_ROOMS[zone];
  if (!rooms) throw new Error(`bake: no rooms for zone ${zone}`);
  const quality = options.draft ? DRAFT : QUALITY;
  const cache = options.cache ?? CACHE;
  // A draft's parts are cached apart: a full bake never reads one, nor drops one for its own.
  const unitKind = options.draft ? "draft-unit" : "unit";
  const started = performance.now();
  if (!rooms.length || packs.length !== rooms.length) throw new Error(`bake: ${packs.length} packs for ${rooms.length} rooms`);
  // The sun's disc as its shadows are baked is the look's (SUN_TAN), the same as the live shadows', not the sky's own.
  const skies = rooms.map(room => {
    const sky = options.skies[room];
    if (!sky) throw new Error(`bake: no sky for ${room}`);
    return { ...sky, sunAngularRadius: Math.atan(SUN_TAN) };
  });

  // Each room alone: its bounds, its lamps, and its data's hash.
  const scenes = rooms.map((_, r) => stationScene(packs, [r], rooms.map(room => [`room:${room}`])));
  const bounds = scenes.map(scene => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < scene.corners.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, scene.corners[i + k]!); hi[k] = Math.max(hi[k]!, scene.corners[i + k]!); }
    return { lo, hi };
  });
  // A room's scene: the rooms whose packs' bounds meet its own (a door's two sides overlap by a wall's thickness), and
  // those its bounds meet swept toward its sun up to the station's top (a hull that can shade its windows: the
  // Garden's shades the Fabrication Court's).
  const top = Math.max(...bounds.map(b => b.hi[1]!));
  const reach = bounds.map((a, r) => bounds.flatMap((b, q) => {
    const sun = skies[r]!.sunDirection;
    let from = 0, to = Math.max(0, (top - a.lo[1]!) / sun[1]);
    for (let k = 0; k < 3; k++) {
      // a.lo + t·sun ≤ b.hi and b.lo ≤ a.hi + t·sun along each axis.
      if (Math.abs(sun[k]!) < 1e-9) { if (a.lo[k]! > b.hi[k]! || b.lo[k]! > a.hi[k]!) return []; continue; }
      const t0 = (b.lo[k]! - a.hi[k]!) / sun[k]!, t1 = (b.hi[k]! - a.lo[k]!) / sun[k]!;
      from = Math.max(from, Math.min(t0, t1)); to = Math.min(to, Math.max(t0, t1));
    }
    return from <= to ? [q] : [];
  }));
  const field = stationLightField(zone);

  // The probes' grid (gi.ts `place`): points within half a cell of a box; inside bits for those within one. Each
  // belongs to the first room whose pack's bounds hold it (or the nearest's).
  const boxes = stationProbeBoxes(zone, options.rooms);
  const plo = [Infinity, Infinity, Infinity], phi = [-Infinity, -Infinity, -Infinity];
  for (const box of boxes) for (let k = 0; k < 3; k++) { plo[k] = Math.min(plo[k]!, box.min[k]!); phi[k] = Math.max(phi[k]!, box.max[k]!); }
  const origin = plo.map(v => v + PROBE_SPACING / 2) as [number, number, number];
  const counts = [0, 1, 2].map(k => Math.max(1, Math.floor((phi[k]! - origin[k]!) / PROBE_SPACING) + 1)) as [number, number, number];
  const points = counts[0] * counts[1] * counts[2];
  const slots = new Uint32Array(points).fill(NO_PROBE);
  const owned: number[][] = rooms.map(() => []);
  const inside = new Uint8Array(Math.ceil(points / 8));
  let active = 0;
  for (let z = 0; z < counts[2]; z++) for (let y = 0; y < counts[1]; y++) for (let x = 0; x < counts[0]; x++) {
    const p = [origin[0] + x * PROBE_SPACING, origin[1] + y * PROBE_SPACING, origin[2] + z * PROBE_SPACING];
    const within = (margin: number) => boxes.some(box => [0, 1, 2].every(k => p[k]! >= box.min[k]! - margin && p[k]! <= box.max[k]! + margin));
    if (!within(PROBE_SPACING / 2)) continue;
    const index = x + counts[0] * (y + counts[1] * z);
    if (within(0)) inside[index >> 3] = inside[index >> 3]! | (1 << (index & 7));
    const away = bounds.map(({ lo, hi }) => Math.hypot(...[0, 1, 2].map(k => Math.max(lo[k]! - p[k]!, 0, p[k]! - hi[k]!))));
    owned[away.indexOf(Math.min(...away))]!.push(index);
    slots[index] = active++;
  }
  const probes = owned.map(list => new Uint32Array(list));
  // Each box's map (bake-format.ts `roomMaps`) is baked with the room whose pack's bounds hold its middle (or lie nearest it).
  const roomBoxes: NonNullable<Context["roomBoxes"]> = rooms.map(() => []);
  boxes.forEach(({ min, max }, index) => {
    const middle = min.map((v, k) => (v + max[k]!) / 2);
    const away = bounds.map(({ lo, hi }) => Math.hypot(...[0, 1, 2].map(k => Math.max(lo[k]! - middle[k]!, 0, middle[k]! - hi[k]!))));
    roomBoxes[away.indexOf(Math.min(...away))]!.push({ index, min, max });
  });

  const keys = await unitKeys(zone, scenes, bounds, reach, field, probes, inside, origin, counts, quality, skies, ZONE_SUN_TEXEL[zone], roomBoxes);
  const ids = rooms.map(room => `${BAKE_ASSET}-${roomPackId(room).slice("room-".length)}` as const);
  const units: (Unit | null)[] = await Promise.all(rooms.map(async (_, r) => {
    if (options.cold) return null;
    const hit = await cacheRead(ids[r]!, keys[r]!, unitKind, cache);
    return hit ? deserialize(hit) as Unit : null;
  }));
  let missing = rooms.flatMap((_, r) => (units[r] ? [] : [r]));
  log(`bake: ${((performance.now() - started) / 1000).toFixed(1)} s to key; baking ${missing.length ? missing.map(r => rooms[r]).join(", ") : "nothing"}`);
  if (missing.length && !options.draft) log(`${ZONE_BAKES[zone]}: stale, rebuilding`);
  const bakeMissing = async () => {
    const ctx: Context = { packs, rooms, quality, sunTexel: ZONE_SUN_TEXEL[zone], reach, probeOrigin: origin, probeCounts: counts, probeInside: inside, probes, roomBoxes, field, log, skies };
    const layouts = await layoutKeys(scenes, reach, quality, skies, ZONE_SUN_TEXEL[zone]);
    const gpu = await BakeGpu.open(BAKE_KERNELS);
    log(`bake: GPU ${gpu.adapter} after ${((performance.now() - started) / 1000).toFixed(1)} s`);
    try {
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(ROOMS_AT_ONCE, missing.length) }, async () => {
        while (next < missing.length) {
          const unit = next++, r = missing[unit]!;
          const whole = joinScenes(reach[r]!.map(q => scenes[q]!));
          const scene = { ...whole, ...lampsReaching(whole, r, bounds[r]!.lo, bounds[r]!.hi) };
          const hit = options.cold ? null : await cacheRead(ids[r]!, layouts[r]!, "layout", cache);
          let layout = hit ? deserialize(hit) as Layout : null;
          if (!layout) {
            layout = await layoutRoom(gpu, unit, r, ctx, scene);
            await cacheWrite(ids[r]!, layouts[r]!, "layout", serialize(layout, { binaryType: "nodebuffer" }), cache);
          }
          const made = await lightRoom(gpu, unit, r, ctx, scene, layout);
          await cacheWrite(ids[r]!, keys[r]!, unitKind, serialize(made, { binaryType: "nodebuffer" }), cache);
          units[r] = made;
        }
      }));
    } finally {
      await gpu.close();
    }
  };
  // A full bake waits for the machine's bake slot; another tree may have baked these parts meanwhile.
  if (missing.length && !options.draft) await withBakeSlot(async () => {
    if (!options.cold) for (const r of missing) {
      const hit = await cacheRead(ids[r]!, keys[r]!, unitKind, cache);
      if (hit) units[r] = deserialize(hit) as Unit;
    }
    missing = missing.filter(r => !units[r]);
    if (missing.length) await bakeMissing();
  });
  else if (missing.length) await bakeMissing();
  // Each room records the sun it was lit by, so the zone's view can hold it to its station's sky (view/station.ts `lightStation`).
  const placement = rooms.map((room, r) => ({ pack: roomPackId(room), triangles: scenes[r]!.packTriangles[0]!, sun: skies[r]!.sunDirection }));
  const parts: Baked["parts"] = {};
  const bytes = assemble(units as Unit[], scenes, slots, active, origin, counts, options.draft === true, placement, PROBE_SPACING,
    options.parts ? { id: ZONE_BAKES[zone]!, files: parts } : undefined);
  log(`bake: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  const hasher = new Bun.CryptoHasher("sha256");
  for (const key of keys) hasher.update(key);
  return { bytes, parts, baked: missing.map(r => rooms[r]!), hash: hasher.digest("hex") };
}

/** A zone's room packs (look.ts ZONE_ROOMS order) from a directory of built packs (`<id>.pack`). */
export async function roomPacks(dir: string, zone = WORLD_ID): Promise<Pack[]> {
  return Promise.all(ZONE_ROOMS[zone]!.map(async room => {
    const file = join(dir, `${roomPackId(room)}.pack`);
    return readPack(await Bun.file(file).arrayBuffer(), file);
  }));
}

