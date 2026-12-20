// The rooms' maps (bake-format.ts `roomMaps`; build/bake/room-map.ts makes them): what a polished surface mirrors of
// the room it stands in. A surface already holds the light about its mirror direction (its baked bounce, or the
// probes'): right in strength wherever it stands, and a blur with no shapes in it. A room's map holds the room's
// detail about that blur, level by roughness: how the light about a direction through a lobe that wide stands to the
// mean about it. The lighting pass multiplies the two, so polished metal, glass and lacquer (SHOWN) show the room's
// windows, lamps and lit walls where they are, and everything else shows what it always did. The map is read where
// the mirror ray leaves the room's box, seen from the point the map was taken at, so what it shows holds its place as
// the eye walks. The maps' texels ride the bake's packed stream (baked.ts `bakedTex`: one sampled binding holds all a
// bake's pixels) and arrive with their rooms' light; where each stands rides the probes' uniform (gi-common.ts
// `Gi.rooms`), and which stand about each of the probes' grid points their buffer (`roomsNear`). A scene without a
// bake has none, and every detail is 1.
import { ROOM_MAP, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS } from "./bake-format";
import { bakedLightingModule } from "./baked";
import { giCommonModule } from "./gi-common";
import { wgsl } from "./shader";

/** Metres past its room's box a map fades out over: through a doorway one room's detail eases into the next's. */
const FADE = 0.75;
/**
 * Where a surface shows the room's shapes, and its pixels read a map at all: its own lobe up to a roughness of the
 * first `soft` (polished metal, brass, glass, a waxed chequer), none past the second (a sealed deck, oiled wood, paint,
 * cloth: their light about the mirror direction is the blur they hold already); its coat from the first `lacquer` of
 * a coat's weight to the second (enamel and a hull's livery wear a whole coat; oiled boards a fifth of one, and none
 * of this). Judged from the gameplay camera, a deck or a wall shows no change for its map's reads, and they fill a
 * view: only what shows the room pays for it.
 */
const SHOWN = { soft: [0.2, 0.3], lacquer: [0.3, 0.6] } as const;
/**
 * Floats a room's place in the probes' uniform (gi-common.ts `GiRoom`, three vec4): where its map was taken and the
 * cosine of the room's turn about the vertical, its box's least corner and the turn's sine, its greatest corner.
 */
export const ROOM_PLACE_FLOATS = 12;

/** A bake's rooms (bake-format.ts `roomMapRecords`) as they stand where they were baked: unturned. */
export function roomPlaces(records: Float32Array): Float32Array {
  const count = records.length / ROOM_MAP_RECORD_FLOATS, places = new Float32Array(count * ROOM_PLACE_FLOATS);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) places.set(records.subarray(i * ROOM_MAP_RECORD_FLOATS + k * 3, i * ROOM_MAP_RECORD_FLOATS + k * 3 + 3), i * ROOM_PLACE_FLOATS + k * 4);
    places[i * ROOM_PLACE_FLOATS + 3] = 1;
  }
  return places;
}

/**
 * Each of the probes' grid points' rooms (a bit a room, in `places` order): those a surface nearest that point can
 * stand within FADE of, so a pixel tests the one or two rooms about it and not the station's every room.
 */
export function roomsNear(origin: readonly number[], spacing: number, counts: readonly number[], places: Float32Array): Uint32Array {
  const [nx, ny, nz] = counts as [number, number, number], near = new Uint32Array(nx * ny * nz);
  // A surface a grid point is the nearest to stands within half a cell of it, or past the grid's edge by the fade.
  const reach = spacing / 2 + 2 * FADE;
  for (let r = 0; r < places.length / ROOM_PLACE_FLOATS; r++) {
    const lo = places.subarray(r * ROOM_PLACE_FLOATS + 4, r * ROOM_PLACE_FLOATS + 7), hi = places.subarray(r * ROOM_PLACE_FLOATS + 8, r * ROOM_PLACE_FLOATS + 11);
    const from = [0, 1, 2].map(k => Math.max(0, Math.ceil((lo[k]! - reach - origin[k]!) / spacing)));
    const to = [0, 1, 2].map(k => Math.min(counts[k]! - 1, Math.floor((hi[k]! + reach - origin[k]!) / spacing)));
    for (let z = from[2]!; z <= to[2]!; z++) for (let y = from[1]!; y <= to[1]!; y++) for (let x = from[0]!; x <= to[0]!; x++)
      near[x + nx * (y + ny * z)] = near[x + nx * (y + ny * z)]! | (1 << r);
  }
  return near;
}
/** Where each level starts among a map's words. */
const LEVEL_AT = Array.from({ length: ROOM_MAP.levels }, (_, level) =>
  Array.from({ length: level }, (_, above) => (ROOM_MAP.size >> above) ** 2).reduce((sum, texels) => sum + texels, 0));

/**
 * `roomDetail(P, R, roughness, coat, weight)`: what multiplies the light a surface at P holds about its mirror
 * direction R, for its own lobe of that roughness (`base`) and for its coat's (`coat`: its roughness, and its weight).
 * The lobe's footprint on the wall it meets is as wide as the surface is far from it, and the map's point sees that
 * footprint from its own distance: nearer the wall than the map's point, a surface mirrors a smaller patch of it,
 * sharper. What SHOWN leaves out reads nothing. Reads the consumer's `gi`, `giProbes` and `bakedTex`.
 */
export const roomMapModule = wgsl("room map", /* wgsl */ `
const ROOM_LEVEL_AT = array<u32, ${ROOM_MAP.levels}>(${LEVEL_AT.map(at => `${at}u`).join(", ")});

/** Where a map's first word lies in \`bakedTex\`: its column, its row in its layer, its layer. */
struct RoomMapAt { x: u32, y: u32, layer: u32 }
fn roomMapAt(map: u32, address: BakedAddress) -> RoomMapAt {
  let row = map / address.width;
  let layer = row / address.height;
  return RoomMapAt(map - row * address.width, row - layer * address.height, layer);
}

/**
 * Word \`offset\` of the map at \`at\`. A map's words and a column together stay far under 2²⁴, so the rows the word
 * lies past the map's first are an exact quotient in f32 (the half keeps a whole multiple clear of rounding): a map's
 * two integer divisions are its address's, not each texel's.
 */
fn roomWord(at: RoomMapAt, offset: u32, address: BakedAddress) -> u32 {
  let along = at.x + offset;
  let rows = u32((f32(along) + 0.5) / f32(address.width));
  var y = at.y + rows;
  var layer = at.layer;
  if (y >= address.height) { y -= address.height; layer += 1u; }
  return textureLoad(bakedTex, vec2i(i32(along - rows * address.width), i32(y)), i32(layer), 0).r;
}

/** Texel \`p\` of a map's level \`k\`, \`n\` texels a side; past an edge, the texel the octahedron folds onto it. */
fn roomTexel(at: RoomMapAt, k: u32, n: i32, texel: vec2i, address: BakedAddress) -> vec3f {
  var p = texel;
  if (p.x < 0 || p.x >= n) { p = vec2i(clamp(p.x, 0, n - 1), n - 1 - p.y); }
  if (p.y < 0 || p.y >= n) { p = vec2i(n - 1 - p.x, clamp(p.y, 0, n - 1)); }
  p = clamp(p, vec2i(0), vec2i(n - 1));
  return bakedRgb9e5(roomWord(at, ROOM_LEVEL_AT[k] + u32(p.y * n + p.x), address));
}

/** Level \`k\` of the map at \`at\`, at octahedral \`oct\` (0–1). */
fn roomLevel(at: RoomMapAt, k: u32, oct: vec2f, address: BakedAddress) -> vec3f {
  let n = i32(${ROOM_MAP.size}u >> k);
  let point = oct * f32(n) - 0.5;
  let lo = vec2i(floor(point));
  let f = point - floor(point);
  return mix(mix(roomTexel(at, k, n, lo, address), roomTexel(at, k, n, lo + vec2i(1, 0), address), f.x),
    mix(roomTexel(at, k, n, lo + vec2i(0, 1), address), roomTexel(at, k, n, lo + vec2i(1, 1), address), f.x), f.y);
}

/** A lobe of \`roughness\` about \`oct\` in the map at \`at\`; \`reach\`: how its footprint stands to the map's own view of it. */
fn roomLobe(at: RoomMapAt, oct: vec2f, roughness: f32, reach: f32, address: BakedAddress) -> vec3f {
  let level = clamp(roughness * reach, 0.0, 1.0) * ${ROOM_MAP.levels - 1}.0;
  let k = min(u32(level), ${ROOM_MAP.levels - 2}u);
  // The last level is the mean itself: ones, never read.
  var wider = vec3f(1.0);
  if (k < ${ROOM_MAP.levels - 2}u) { wider = roomLevel(at, k + 1u, oct, address); }
  return mix(roomLevel(at, k, oct, address), wider, level - f32(k));
}

struct RoomDetail { base: vec3f, coat: vec3f }
fn roomDetail(P: vec3f, R: vec3f, roughness: f32, coat: f32, weight: f32) -> RoomDetail {
  var detail = RoomDetail(vec3f(1.0), vec3f(1.0));
  let own = 1.0 - smoothstep(${SHOWN.soft[0]}, ${SHOWN.soft[1]}, roughness);
  let lacquer = smoothstep(${SHOWN.lacquer[0]}, ${SHOWN.lacquer[1]}, weight);
  if (gi.atlas.z == 0u || (own <= 0.0 && lacquer <= 0.0)) { return detail; }
  // The rooms about the grid point nearest P (roomsNear): one or two, a bit each.
  let cell = vec3u(clamp(vec3i(round((P - gi.origin.xyz) / gi.origin.w)), vec3i(0), vec3i(gi.counts.xyz) - 1));
  let index = giIndex(cell);
  var near = giProbes[gi.atlas.w + (index >> 2u)][index & 3u];
  if (near == 0u) { return detail; }
  let address = bakedAddress();
  // The bake resident holds the maps the probes' rooms name, or (another scene's atlas) none.
  let mapsAt = bakedHeader(7u);
  let count = min(gi.atlas.z, bakedHeader(3u));
  if (mapsAt == 0u) { return detail; }
  var base = vec3f(0.0);
  var coated = vec3f(0.0);
  var weights = 0.0;
  while (near != 0u) {
    let i = firstTrailingBit(near);
    near &= near - 1u;
    if (i >= count) { break; }
    let lo = gi.rooms[i].lo;
    let hi = gi.rooms[i].hi.xyz;
    let outside = length(max(max(lo.xyz - P, P - hi), vec3f(0.0)));
    if (outside >= ${FADE}) { continue; }
    let map = roomMapAt(mapsAt + i * ${ROOM_MAP_WORDS}u, address);
    // A room whose light has not arrived yet (its pack streams it) has no map: its last level's ones are still zeros.
    if (roomWord(map, ROOM_LEVEL_AT[${ROOM_MAP.levels - 1}], address) == 0u) { continue; }
    let w = 1.0 - outside / ${FADE};
    let p = clamp(P, lo.xyz, hi);
    let along = select(R, vec3f(1e-6), abs(R) < vec3f(1e-6));
    let t3 = (select(lo.xyz, hi, along > vec3f(0.0)) - p) / along;
    let t = max(min(t3.x, min(t3.y, t3.z)), 0.0);
    let at = gi.rooms[i].at;
    let seen = p + R * t - at.xyz;
    let far = max(length(seen), 1e-3);
    let reach = sqrt(clamp(t / far, 0.0625, 4.0));
    // Into the room's own frame, as its map was taken: a cabin's rooms stand turned (the turn's cosine and sine).
    let turned = vec3f(at.w * seen.x - lo.w * seen.z, seen.y, lo.w * seen.x + at.w * seen.z);
    let oct = giOctEncode(turned / far) * 0.5 + 0.5;
    if (own > 0.0) { base += roomLobe(map, oct, roughness, reach, address) * w; }
    if (lacquer > 0.0) { coated += roomLobe(map, oct, coat, reach, address) * w; }
    weights += w;
  }
  if (weights <= 0.0) { return detail; }
  let share = min(weights, 1.0);
  if (own > 0.0) { detail.base = mix(vec3f(1.0), base / weights, share * own); }
  if (lacquer > 0.0) { detail.coat = mix(vec3f(1.0), coated / weights, share * lacquer); }
  return detail;
}
`, [giCommonModule, bakedLightingModule]);
