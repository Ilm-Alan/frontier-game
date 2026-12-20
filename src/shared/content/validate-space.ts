// Checks space content as authored: a star system (content/systems: its bodies, structures, sites, fields, lanes,
// waypoints and exploration), its races, courses and spawns, the civilian traffic, every zone's windows, and the mining
// tables. These are what the game's resolvers (space.ts resolveSystem, fields.ts, race.ts, fight.ts, traffic.ts,
// window-dressing.ts, mining.ts) take on trust. Each check throws, naming the first problem. What only the resolved
// system shows (extents, rocks as placed, region cores, patrol reach) the integration gate checks
// (tools/lib/content-integration.ts). Nothing here imports a registry, so the gate runs it before any is resolved.
import type { Content } from "./types";
import type { BodyKind, StationModel } from "../space";
import { dot, length, normalize, type Vec3 } from "../flight";
import { LANDMARKS } from "../landmarks";
import { MINING_CACHES, MINING_FIELDS, ROCK_SIZES, type RockSize } from "../../../content/mining";
import { TRANSFER_ANCHOR } from "../../../content/outer-transfer";

type Json = Record<string, unknown>;
const ID = /^[A-Z][A-Z0-9_]{0,47}$/;
const BODY_KINDS: readonly BodyKind[] = ["EARTH", "LUNA", "MARS", "VENUS", "CERES", "SUN"];
const STATION_MODELS: readonly StationModel[] = ["STATION", "WORKS", "ICE", "FREEPORT", "YARD", "BEAM", "SUNDOWN"];
const record = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
const isVec = (v: unknown, size = 3): v is number[] => Array.isArray(v) && v.length === size && v.every(n => typeof n === "number" && Number.isFinite(n));

function fail(where: string, message: string): never { throw new Error(`content/systems: ${where}: ${message}`); }
function num(o: Json, key: string, where: string): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v)) fail(where, `${key} must be a number`);
  return v;
}
function str(o: Json, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== "string" || !v) fail(where, `${key} must be a string`);
  return v;
}
function vec(o: Json, key: string, where: string, size = 3): number[] {
  const v = o[key];
  if (!isVec(v, size)) fail(where, `${key} must be ${size} numbers`);
  return v;
}
function list(o: Json, key: string, where: string): Json[] {
  const v = o[key];
  if (!Array.isArray(v)) fail(where, `${key} must be a list`);
  return v as Json[];
}

function checkColliders(raw: Json[], where: string) {
  for (const c of raw) {
    const name = `${where}.${String(c.name)}`;
    if (c.kind === "BOX" || c.kind === "ELLIPSOID") {
      let half: number[];
      if (c.kind === "BOX" && "min" in c) {
        const min = vec(c, "min", name), max = vec(c, "max", name);
        if (min.some((v, k) => v >= max[k]!)) fail(name, "min must lie below max");
        half = min.map((v, k) => (max[k]! - v) / 2);
      } else { vec(c, "center", name); half = vec(c, "half", name); }
      if (half.some(v => v <= 0)) fail(name, "half sizes must be positive");
      if ("yaw" in c) num(c, "yaw", name);
      if (c.kind === "BOX" && "tilt" in c) num(c, "tilt", name);
      const bevel = c.kind === "BOX" && "bevel" in c ? num(c, "bevel", name) : 0;
      if (bevel < 0 || bevel >= Math.min(...half)) fail(name, "bevel must be non-negative and smaller than every half size");
    } else if (c.kind === "RING") {
      vec(c, "center", name);
      for (const key of ["radius", "tube", "segments"]) num(c, key, name);
    } else fail(name, "kind must be BOX, ELLIPSOID or RING");
  }
}

/** A field as authored (content/types.ts FieldSource): `at` vets a tube's far end. */
function checkField(id: string, source: Json, at: (at: unknown, where: string) => void) {
  const where = `field ${id}`;
  if (!((source.seed as number) >>> 0 === source.seed)) fail(where, "seed must be a whole number");
  const a = record(source.area) ? source.area : fail(where, "area must be a ball, band or tube");
  if (a.shape === "BALL") {
    if (!positive(a.radius) || !((a.flatten as number) > 0 && (a.flatten as number) <= 1)) fail(where, "a ball needs a radius and a flatten in (0, 1]");
  } else if (a.shape === "BAND") {
    if (!isVec(a.along) || !isVec(a.across) || Math.abs(dot(normalize(a.along as Vec3), normalize(a.across as Vec3))) > 1e-3) fail(where, "a band's along and across must be at right angles");
    if (![a.length, a.width, a.thickness].every(positive)) fail(where, "a band needs a length, width and thickness");
  } else {
    if (!positive(a.radius)) fail(where, "a tube needs a radius");
    at(a.to, `${where} area.to`);
  }
  const strew = (source.strew ?? []) as Json[];
  for (const [i, layer] of strew.entries())
    if (!positive(layer.density) || !positive(layer.minRadius) || !((layer.maxRadius as number) >= (layer.minRadius as number))) fail(where, `strew ${i} needs a density and sizes`);
  const rocks = source.rocks as Json | undefined;
  if (rocks) {
    if (a.shape !== "BALL") fail(where, "named rocks stand in a ball");
    if (!(Number.isInteger(rocks.count) && (rocks.count as number) > 0) || !positive(rocks.minRadius) || !((rocks.maxRadius as number) >= (rocks.minRadius as number)))
      fail(where, "rocks need a count and sizes");
  }
  if (!rocks && !strew.length) fail(where, "a field needs rocks or strew");
  const ore = source.ore as Json | undefined;
  if (ore && !((ore.seamShare as number) >= 0 && (ore.seamShare as number) <= 1)) fail(where, "ore.seamShare must lie in [0, 1]");
  if (ore && !rocks) fail(where, "only named rocks are mined");
  const lane = source.lane as Json | undefined;
  if (lane && (!((lane.share as number) >= 0 && (lane.share as number) <= 1) || !((lane.ramp as number) >= 0))) fail(where, "lane.share lies in [0, 1], lane.ramp is metres");
  const clump = source.clump as Json | undefined;
  if (clump && (!positive(clump.size) || !((clump.gaps as number) >= 0 && (clump.gaps as number) < 1))) fail(where, "clump needs a size and gaps in [0, 1)");
  if (source.tint !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(source.tint))) fail(where, `tint ${String(source.tint)} must be #rrggbb`);
}

/** A field's mining table (content/mining.ts): its rocks each at one size. */
function checkMining(id: string) {
  const field = MINING_FIELDS[id];
  if (!field) fail(`field ${id}`, "missing authored mining field");
  if (field.name !== undefined && !/^[A-Z][A-Za-z' ]{1,31}$/.test(field.name)) fail(`field ${id}`, "its rocks' name is a short title-case name");
  if (field.respawnSeconds !== undefined && !(field.respawnSeconds >= 10)) fail(`field ${id}`, "its rocks' respawn is at least 10 seconds");
  const sized = new Set<number>();
  for (const size of Object.keys(field.rocks) as RockSize[]) {
    if (!Object.hasOwn(ROCK_SIZES, size)) fail(`field ${id}`, `unknown mining rock size ${size}`);
    for (const index of field.rocks[size]) {
      if (sized.has(index)) fail(`field ${id}`, `${id}:${index}: mining size is authored twice`);
      sized.add(index);
    }
  }
}

/** The places races, courses and spawns may stand off: a system's orbital structures and physical sites, authored or resolved. */
type Places = { structures: readonly { id: string }[]; sites: readonly { id: string }[] };
const anchorsIn = (places: Places, from: unknown) => places.structures.some(s => s.id === from) || places.sites.some(p => p.id === from);

/**
 * A star system as authored (content/systems/*.ts), with its races, courses, spawns and mining tables, against
 * `content`: everything space.ts resolveSystem and its kin take on trust.
 */
export function checkSystem(source: object, content: Content): void {
  const json = source as Json;
  const sys = str(json, "id", "system");
  const anchors = new Set<string>(), bodyOf = new Map<string, string>(), ids = new Set<string>();
  const claim = (id: string, where: string) => {
    if (!ID.test(id)) fail(where, `id ${id} must be SCREAMING_SNAKE`);
    if (ids.has(id)) fail(where, `duplicate id ${id}`);
    ids.add(id);
  };
  const unitVec = (o: Json, key: string, where: string): Vec3 => {
    const v = vec(o, key, where) as Vec3;
    if (Math.abs(length(v) - 1) > 1e-3) fail(where, `${key} must be a unit vector`);
    return v;
  };
  /** An authored place off an earlier body, structure or physical site; the body it hangs from. */
  const placeAt = (at: unknown, where: string): string => {
    if (!record(at)) fail(where, "at must be { from, offset: [x, y, z] }");
    const from = str(at, "from", where);
    if (!anchors.has(from)) fail(where, `at.from ${from} must name an earlier body, structure or physical site`);
    vec(at, "offset", where);
    return bodyOf.get(from)!;
  };
  /** An authored level: an integer in [1, 20], or a [low, high] integer range with 1 <= low <= high <= 20. */
  const levelSpan = (o: Json, key: string, where: string) => {
    const value = o[key];
    if (typeof value === "number") {
      if (!Number.isInteger(value) || value < 1 || value > 20) fail(where, `${key} must be an integer in [1, 20]`);
      return;
    }
    if (!Array.isArray(value) || value.length !== 2 || !value.every(n => typeof n === "number" && Number.isInteger(n))
      || value[0]! < 1 || value[1]! > 20 || value[0]! > value[1]!)
      fail(where, `${key} must be an integer or [low, high] range in [1, 20]`);
  };
  const bodies = list(json, "bodies", sys).map(b => {
    const id = str(b, "id", "body"), where = `body ${id}`;
    claim(id, where);
    levelSpan(b, "level", where);
    str(b, "name", where);
    vec(b, "position", where);
    const kind = str(b, "kind", where) as BodyKind, north = unitVec(b, "north", where), prime = unitVec(b, "prime", where);
    if (!BODY_KINDS.includes(kind)) fail(where, `kind must be one of ${BODY_KINDS.join(", ")}`);
    if (Math.abs(dot(north, prime)) > 1e-3) fail(where, "north and prime must be at right angles");
    if (!(num(b, "radius", where) > 0)) fail(where, "radius must be positive");
    anchors.add(id);
    bodyOf.set(id, id);
    return { id, name: b.name as string, kind };
  });
  const suns = bodies.filter(body => body.kind === "SUN"), sun = suns[0];
  if (!sun || suns.length > 1) fail(sys, "exactly one body must be the sun");
  if (str(json, "name", sys) !== `${sun.name} System`) fail(sys, `must be named for its star: "${sun.name} System"`);
  const structureSources = list(json, "structures", sys), structures = new Map<string, number>();
  for (const s of structureSources) {
    const id = str(s, "id", "structure"), where = `structure ${id}`;
    claim(id, where);
    const orbit = (record(s.orbit) ? s.orbit : fail(where, "an orbital structure needs its body, altitude, ground point and heading"));
    const bodyId = str(orbit, "body", `${where} orbit`);
    if (!bodies.some(b => b.id === bodyId)) fail(where, `orbit.body ${bodyId} must name a body`);
    if (!(num(orbit, "altitude", `${where} orbit`) > 0)) fail(where, "orbit.altitude must stand above the body's orbital shell");
    // At a pole north has no bearing to take a heading from.
    if (!(Math.abs(num(orbit, "latitude", `${where} orbit`)) < 89)) fail(where, "orbit.latitude must keep off the poles");
    num(orbit, "longitude", `${where} orbit`);
    num(orbit, "heading", `${where} orbit`);
    if (orbit.lean !== undefined && !(Math.abs(num(orbit, "lean", `${where} orbit`)) <= 180)) fail(where, "orbit.lean is degrees from nadir-locked, half a turn at most");
    if (!STATION_MODELS.includes(str(s, "model", where) as StationModel)) fail(where, `model must be one of ${STATION_MODELS.join(", ")}`);
    str(s, "name", where);
    levelSpan(s, "level", where);
    str(s, "mark", where);
    if (s.chart !== null) vec(s, "chart", where, 2);
    checkColliders(list(s, "colliders", where), where);
    structures.set(id, num(s, "radius", where));
    anchors.add(id);
    bodyOf.set(id, bodyId);
  }
  if (!structures.has(TRANSFER_ANCHOR)) fail(sys, `content/outer-transfer.ts lays its places off ${TRANSFER_ANCHOR}, which must be an orbital structure`);
  /** Each physical site, and each field (a site's own, or free), by id. */
  const sites = new Map<string, Json>(), fields = new Map<string, { source: Json; siteId: string | null }>();
  for (const p of list(json, "sites", sys)) {
    const id = str(p, "id", "site"), where = `site ${id}`;
    claim(id, where);
    if (p.model !== undefined && p.model !== "WRECK" && p.model !== "BEACON") fail(where, "model must be WRECK or BEACON");
    const body = placeAt(p.at, where);
    str(p, "name", where);
    levelSpan(p, "level", where);
    if (p.rotation !== undefined) vec(p, "rotation", where, 4);
    if (p.scale !== undefined) num(p, "scale", where);
    if (p.landmark !== undefined && !Object.hasOwn(LANDMARKS, String(p.landmark))) fail(where, "unknown landmark");
    if (p.field !== undefined) {
      if (!record(p.field)) fail(where, "field must be a field");
      fields.set(id, { source: p.field, siteId: id });
    }
    if (p.cache !== undefined) {
      if (p.landmark === undefined) fail(where, "a cache needs a permanent landmark socket");
      const cache = record(p.cache) ? p.cache : fail(where, "invalid cache");
      const radius = num(cache, "radius", where), fragments = num(cache, "fragments", where), item = str(cache, "item", where);
      if (!(radius > 0 && radius <= 22) || !Number.isInteger(fragments) || fragments < 1 || fragments > 7) fail(where, "invalid cache size or fragments");
      if (content.items[item]?.kind !== "SALVAGE") fail(where, "cache item must be salvage");
      vec(cache, "offset", where);
      vec(cache, "lamp", where);
      if (!MINING_CACHES[id]) fail(where, "missing authored cache");
    }
    sites.set(id, p);
    anchors.add(id);
    bodyOf.set(id, body);
  }
  if (json.warpAnchors !== undefined) {
    const warped = new Set<string>();
    for (const entry of list(json, "warpAnchors", sys)) {
      const id = str(entry, "id", "warp anchor"), where = `warp anchor ${id}`;
      if (Object.keys(entry).some(key => key !== "id" && key !== "at" && key !== "radius")) fail(where, "unknown field");
      if (!bodies.some(b => b.id === id)) fail(where, "id must name a body");
      if (warped.has(id)) fail(where, "exactly one warp anchor is allowed per region");
      if (num(entry, "radius", where) <= 0) fail(where, "radius must be positive");
      if (placeAt(entry.at, where) !== id) fail(where, `at.from must hang from ${id}`);
      warped.add(id);
    }
    for (const body of bodies) if (!warped.has(body.id)) fail(sys, `missing warp anchor for ${body.id}`);
  }
  for (const l of list(json, "lanes", sys)) {
    const where = `lane ${String(l.id)}`;
    claim(str(l, "id", "lane"), where);
    for (const end of [l.from, l.to]) if (!structures.has(end as string)) fail(where, `${String(end)} must name an orbital structure`);
    if (!positive(l.clear)) fail(where, "clear must be positive");
    for (const at of (l.via ?? []) as unknown[]) placeAt(at, where);
  }
  for (const f of list(json, "fields", sys)) {
    const id = str(f, "id", "field"), where = `field ${id}`;
    claim(id, where);
    str(f, "name", where);
    levelSpan(f, "level", where);
    placeAt(f.at, where);
    fields.set(id, { source: f, siteId: null });
  }
  for (const [id, { source }] of fields) {
    checkField(id, source, (at, where) => placeAt(at, where));
    if (source.ore) checkMining(id);
  }
  const spawns = list(json, "spawns", sys), races = list(json, "races", sys);
  checkSpawns(json as unknown as Places, spawns, content);
  const raceIds = checkRaces(json as unknown as Places, races);
  checkCourses(json as unknown as Places, list(json, "courses", sys), raceIds);
  const waypoints = new Set<string>(), stationZones = new Map<string, string>(), activityOwners = new Map<string, string>();
  for (const raw of list(json, "waypoints", sys)) {
    const id = str(raw, "id", "waypoint"), where = `waypoint ${id}`;
    if (waypoints.has(id)) fail(where, "duplicate waypoint");
    if (!structures.has(id) && !sites.has(id)) fail(where, `unknown physical owner ${id}`);
    const declared = list(raw, "activities", where);
    if (Object.keys(raw).some(key => key !== "id" && key !== "radius" && key !== "activities")) fail(where, "unknown waypoint field");
    let station = false;
    for (const activity of declared) {
      const kind = str(activity, "kind", where);
      let key: string, activityId: string;
      if (kind === "GATHERING" && "fieldId" in activity) {
        const fieldId = str(activity, "fieldId", where), field = fields.get(fieldId), mining = MINING_FIELDS[fieldId];
        if (!field?.source.ore || !mining || !Object.values(mining.rocks).some(indices => indices.length > 0)) fail(where, `field ${fieldId} has no real mineable resources`);
        if (field.siteId !== id) fail(where, `field ${fieldId} belongs to ${field.siteId ?? "no site"}`);
        key = "fieldId"; activityId = `GATHERING:FIELD:${fieldId}`;
      } else if (kind === "GATHERING") {
        const cacheId = str(activity, "cacheId", where);
        if (sites.get(cacheId)?.cache === undefined || !MINING_CACHES[cacheId]) fail(where, `cache ${cacheId} has no real mineable cache`);
        if (cacheId !== id) fail(where, `cache ${cacheId} belongs to another site`);
        key = "cacheId"; activityId = `GATHERING:CACHE:${cacheId}`;
      } else if (kind === "COMBAT") {
        const spawnId = str(activity, "spawnId", where);
        if (!spawns.some(spawn => spawn.id === spawnId)) fail(where, `unknown spawn ${spawnId}`);
        key = "spawnId"; activityId = `COMBAT:${spawnId}`;
      } else if (kind === "RACE") {
        const raceId = str(activity, "raceId", where);
        if (!raceIds.has(raceId)) fail(where, `unknown timed race ${raceId}`);
        key = "raceId"; activityId = `RACE:${raceId}`;
      } else if (kind === "TRANSPORTER") {
        const stationId = str(activity, "stationId", where), authored = structureSources.find(s => s.id === stationId);
        const zone = typeof authored?.zone === "string" ? content.zones[authored.zone] : undefined;
        if (stationId !== id || !zone || !zone.pads.some(pad => pad.main)) fail(where, `station ${stationId} has no real transporter destination`);
        const other = stationZones.get(zone.id);
        if (other !== undefined && other !== id) fail(where, `zone ${zone.id} already has a station`);
        stationZones.set(zone.id, id);
        const spread = record(authored!.spread) ? authored!.spread : fail(where, "a transporter needs a spread for beam-up and towing");
        if (!(num(spread, "radius", `${where} spread`) > 0)) fail(`${where} spread`, "radius must be positive");
        vec(spread, "center", `${where} spread`);
        num(spread, "yaw", `${where} spread`);
        num(spread, "pitch", `${where} spread`);
        station = true;
        key = "stationId"; activityId = `TRANSPORTER:${stationId}`;
      } else fail(where, `unknown activity ${kind}`);
      if (Object.keys(activity).length !== 2 || !(key in activity)) fail(where, `invalid activity edge ${activityId}`);
      const previous = activityOwners.get(activityId);
      if (previous) fail(where, `activity ${activityId} already owned by waypoint ${previous}`);
      activityOwners.set(activityId, id);
    }
    if (station && raw.radius !== undefined) fail(where, "a station's radius is its transporter approach; author none");
    // A site's field and cache reach only once resolved; the integration gate holds its radius to them.
    if (!station && (!(num(raw, "radius", where) > 0) || (structures.has(id) && (raw.radius as number) < structures.get(id)!)))
      fail(where, "radius must be positive and cover the place's field, hull and cache");
    waypoints.add(id);
  }
  const requireOwner = (activityId: string) => {
    if (!activityOwners.has(activityId)) fail(sys, `activity ${activityId} has no owning waypoint`);
  };
  for (const [id, { source }] of fields) if (source.ore) requireOwner(`GATHERING:FIELD:${id}`);
  for (const [id, site] of sites) if (site.cache !== undefined) requireOwner(`GATHERING:CACHE:${id}`);
  for (const spawn of spawns) requireOwner(`COMBAT:${String(spawn.id)}`);
  for (const race of races) requireOwner(`RACE:${String(race.id)}`);
  for (const source of structureSources) if (source.zone !== undefined || source.spread !== undefined) requireOwner(`TRANSPORTER:${String(source.id)}`);
  for (const r of list(json, "exploration", sys)) {
    const id = str(r, "id", "exploration region"), where = `exploration region ${id}`;
    claim(id, where);
    const places = r.places;
    if (!Array.isArray(places) || !places.length || !places.every(p => typeof p === "string" && waypoints.has(p))) fail(where, "places must name waypoints");
    if (vec(r, "radius", where, 2).some(radius => radius <= 0)) fail(where, "radius must be positive");
    vec(r, "at", where, 2);
  }
}

function raceFail(where: string, message: string): never { throw new Error(`content/systems races: ${where}: ${message}`); }
/** A course's gates, each `{ at: { from, offset }, radius }`, off the system's structures and sites. */
function checkGates(places: Places, where: string, raw: unknown): number {
  if (!Array.isArray(raw)) raceFail(where, "gates are required");
  for (const [i, g] of (raw as Json[]).entries()) {
    const at = g.at as Json | undefined;
    if (!at || typeof at.from !== "string" || !isVec(at.offset)) raceFail(where, `gates[${i}].at must be { from, offset: [x, y, z] }`);
    if (typeof g.radius !== "number" || !(g.radius >= 5 && g.radius <= 500)) raceFail(where, `gates[${i}].radius must be in [5, 500] m`);
    if (Object.keys(g).some(k => k !== "at" && k !== "radius") || Object.keys(at).some(k => k !== "from" && k !== "offset")) raceFail(where, `gates[${i}]: unknown field`);
    if (!anchorsIn(places, at.from)) raceFail(where, `gates[${i}].at.from must be an orbital structure or physical site`);
  }
  return raw.length;
}
const RACE_FIELDS = ["id", "name", "text", "gates", "level", "expectedSeconds", "xp", "medals"];
/** A system's races (race.ts resolveRaces): practice laps, medals and rewards at stock flight. Their ids. */
export function checkRaces(places: Places, raw: readonly object[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const r of raw as readonly Json[]) {
    const where = String(r.id);
    const text = (key: string) => { if (typeof r[key] !== "string" || !(r[key] as string).length) raceFail(where, `${key} must be a string`); };
    const seconds = (o: Json, key: string) => typeof o[key] === "number" && (o[key] as number) > 0 && (o[key] as number) <= 600 ? o[key] as number : raceFail(where, `${key} must be seconds in (0, 600]`);
    const medals = record(r.medals) ? r.medals : raceFail(where, "gates and medals are required");
    if (typeof r.level !== "number" || !Number.isInteger(r.level) || r.level < 1 || r.level > 20) raceFail(where, "level must be in [1, 20]");
    if (checkGates(places, where, r.gates) < 2) raceFail(where, "a course needs a start and a finish gate");
    seconds(r, "expectedSeconds");
    if (typeof r.xp !== "number" || !Number.isInteger(r.xp) || r.xp < 0 || r.xp > 1e6) raceFail(where, "xp must be a whole reward in [0, 1e6]");
    for (const key of ["id", "name", "text"]) text(key);
    if (!ID.test(r.id as string) || ids.has(r.id as string)) raceFail(where, "id must be a new SCREAMING_SNAKE id");
    // Scaling a lap to its level's flight keeps the medals' order.
    if (!(seconds(medals, "gold") < seconds(medals, "silver") && seconds(medals, "silver") < seconds(medals, "bronze"))) raceFail(where, "medals must be gold < silver < bronze");
    if (Object.keys(r).some(key => !RACE_FIELDS.includes(key)) || Object.keys(medals).length !== 3) raceFail(where, "unknown field");
    ids.add(r.id as string);
  }
  return ids;
}
/** A system's courses (race.ts resolveCourses), their ids apart from its races'. */
export function checkCourses(places: Places, raw: readonly object[], races: ReadonlySet<string>): void {
  const ids = new Set<string>();
  for (const c of raw as readonly Json[]) {
    const where = String(c.id);
    if (typeof c.id !== "string" || !ID.test(c.id) || ids.has(c.id) || races.has(c.id)) raceFail(where, "id must be a new SCREAMING_SNAKE id, no race's");
    if (typeof c.name !== "string" || !c.name) raceFail(where, "name must be a string");
    if (Object.keys(c).some(key => key !== "id" && key !== "name" && key !== "gates")) raceFail(where, "unknown field");
    checkGates(places, where, c.gates);
    ids.add(c.id);
  }
}

function spawnFail(where: string, message: string): never { throw new Error(`content/systems spawns: ${where}: ${message}`); }
const SPAWN_FIELDS = ["id", "enemyId", "at", "count", "disposition"];
/** A system's spawns (fight.ts resolveSpawns), anchored to its orbital structures or physical sites. */
export function checkSpawns(places: Places, raw: readonly object[], content: Pick<Content, "spaceEnemies">): void {
  const ids = new Set<string>();
  for (const s of raw as readonly Json[]) {
    const where = String(s.id);
    const number = (key: string, low: number, high: number) =>
      typeof s[key] === "number" && (s[key] as number) >= low && (s[key] as number) <= high ? s[key] as number : spawnFail(where, `${key} must be a number in [${low}, ${high}]`);
    if (typeof s.id !== "string" || !ID.test(s.id) || ids.has(s.id)) spawnFail(where, "id must be a new SCREAMING_SNAKE id");
    if (typeof s.enemyId !== "string" || !content.spaceEnemies[s.enemyId]) spawnFail(where, `enemyId ${String(s.enemyId)} is not a space enemy`);
    const at = s.at as Json | undefined;
    if (!at || typeof at.from !== "string" || !isVec(at.offset)) spawnFail(where, "at must be { from, offset: [x, y, z] }");
    if (!anchorsIn(places, at.from)) spawnFail(where, `at.from ${at.from} must name an orbital structure or physical site`);
    if (s.disposition !== undefined && s.disposition !== "NEUTRAL" && s.disposition !== "HOSTILE") spawnFail(where, "disposition must be NEUTRAL or HOSTILE");
    if (!Number.isInteger(number("count", 1, 20))) spawnFail(where, "count must be a whole number");
    if (Object.keys(s).some(key => !SPAWN_FIELDS.includes(key))) spawnFail(where, "unknown field");
    ids.add(s.id);
  }
}

/**
 * A traffic schedule (traffic.ts resolveSchedule; `where` names it): exact fields, sane clocks and hulls that exist.
 * Lanes and vehicles that name their ends hold them to `places`.
 */
export function checkSchedule(raw: unknown, where: string, content: Pick<Content, "ships">): void {
  const fail = (why: string): never => { throw new Error(`${where}: ${why}`); };
  const fields = (value: unknown, keys: string[], optional: string[] = []): Json => {
    if (!record(value)) fail("expected a record");
    const out = value as Json;
    if (keys.some(key => !(key in out)) || Object.keys(out).some(key => !keys.includes(key) && !optional.includes(key))) fail(`expected fields ${keys.join(", ")}`);
    return out;
  };
  const identifier = (value: unknown): string => typeof value === "string" && /^[A-Za-z0-9_:-]{1,64}$/.test(value) ? value : fail("invalid id");
  const seconds = (value: unknown, zero = false): number => typeof value === "number" && Number.isFinite(value) && value >= (zero ? 0 : 0.1) && value <= 3600 ? value : fail("invalid seconds");
  const items = (value: unknown): unknown[] => Array.isArray(value) && value.length > 0 ? value : fail("expected a nonempty list");
  const vector = (p: unknown) => isVec(p) && p.every(n => Math.abs(n) <= 1e7);
  const source = fields(raw, ["lanes", "vehicles"]);
  const cycles = new Map<string, number>();
  for (const value of items(source.lanes)) {
    const lane = fields(value, ["id", "dwellSeconds", "segments"], ["aside", "ends"]), id = identifier(lane.id);
    if (lane.ends !== undefined) {
      if (!Array.isArray(lane.ends) || lane.ends.length !== 2) fail("ends are a home and a far place");
      for (const end of lane.ends as unknown[]) identifier(end);
    }
    if (cycles.has(id)) fail("duplicate lane id");
    const segments = items(lane.segments).map(value => {
      const segment = fields(value, ["seconds", "points"]), points = items(segment.points);
      if (points.length !== 4 || !points.every(vector)) fail("a cubic needs four finite metre vectors");
      return { seconds: seconds(segment.seconds), points: points as Vec3[] };
    });
    const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (let i = 1; i < segments.length; i++) if (apart(segments[i - 1]!.points[3]!, segments[i]!.points[0]!) > 0.001) fail("disconnected spline");
    for (const segment of segments) if (apart(segment.points[0]!, segment.points[3]!) < 1) fail("degenerate spline");
    if (lane.aside !== undefined && (!vector(lane.aside) || segments.length < 3)) fail("aside is a metre vector, on a lane of three or more segments");
    cycles.set(id, 2 * (segments.reduce((sum, s) => sum + s.seconds, 0) + seconds(lane.dwellSeconds)));
  }
  const vehicles = new Set<string>();
  for (const value of items(source.vehicles)) {
    const v = fields(value, ["id", "lane", "hull", "cargo", "phaseSeconds"]);
    if (v.cargo !== null && v.cargo !== "CRATES" && v.cargo !== "CASES" && v.cargo !== "CANISTERS") fail("invalid cargo look");
    const id = identifier(v.id), cycle = cycles.get(identifier(v.lane)), hull = identifier(v.hull), phase = seconds(v.phaseSeconds, true);
    if (cycle === undefined || vehicles.has(id) || !content.ships[hull] || phase >= cycle) fail("invalid vehicle references, id or phase");
    vehicles.add(id);
  }
}
/** The civilian schedule (content/traffic.ts), anchored to one of `system`'s orbital structures, its lanes between its places. */
export function checkTraffic(system: { structures: readonly { id: string }[]; waypoints: ReadonlyMap<string, unknown> }, raw: unknown, content: Pick<Content, "ships">): void {
  const { anchor, ...schedule } = record(raw) ? raw : {};
  if (!system.structures.some(structure => structure.id === anchor)) throw new Error("content/traffic.ts: anchor must be an orbital structure");
  checkSchedule(schedule, "content/traffic.ts", content);
  for (const lane of schedule.lanes as Json[]) {
    const ends = lane.ends as unknown[] | undefined;
    if (!ends || !ends.every(place => system.waypoints.has(place as string))) throw new Error(`content/traffic.ts: lane ${String(lane.id)} must name its two ends, Sol places`);
  }
}

/**
 * Every zone's windows (window-dressing.ts): what passes them keeps a schedule, and a depot's exterior turns by whole
 * quarter turns, so the generator cuts the rooms along its axes.
 */
export function checkWindows(content: Pick<Content, "zones" | "ships">): void {
  for (const { id, windows } of Object.values(content.zones)) {
    if (!windows) continue;
    if (windows.traffic) checkSchedule(windows.traffic, `window-dressing ${id}`, content);
    if (windows.exterior.model !== "STATION" && windows.exterior.yaw % 90 !== 0)
      throw new Error(`zone ${id}: its window exterior must turn by whole quarter turns`);
  }
}
