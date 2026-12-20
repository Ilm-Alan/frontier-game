// A star system's physical layout and named waypoints: bodies,
// stations, scenery sites, fields, clear lanes, colliders, discoveries and the ship's cabin.
// content/systems/<system>.ts; fields.ts makes the fields' pieces.
// Positions are authored world metres in float64; astronomical navigation uses sol-frame's celestial axes.
import { SOL_SOURCE } from "../../content/systems/sol";
import {
  add, colliderBound, distance, dot, length, lookRotation, multiply, normalize, rotate, conjugate, scale, stepFlight, sub,
  axisAngle, type Collider, type FlightInput, type FlightState, type FlightStats, type FlightWorld,
  type Quat, type Vec3,
} from "./flight";
import { CONTENT, type CabinLayout } from "./content";
import { interiorLayout, type ShipInterior } from "./interior";
import { CABIN_CLEARANCE, cabinWalkable } from "./cabin-walk";
import { CABIN_DOOR_HEIGHT } from "./room-kit";
import type { CameraBound, CameraSpace } from "./camera";
import { createWorld, GRAVITY, type Box, type GroundWorld } from "./ground";
import { LANDMARKS, type LandmarkId } from "./landmarks";
import { ORBITAL_SHELL, orbitPose } from "./orbit";
import { fieldColliders, HULK_SOLIDS, resolveField, ROCK_SOLID, type Field, type Lane, type Piece } from "./fields";
import type { ColliderSource, FieldSource, LevelRange, LevelSpan, OrbitalStructureSource, SystemSource } from "./content/types";
import { crossesWaypointDiscovery, SALVAGE_CACHE_NAME, type Waypoint, type WaypointActivity } from "./waypoint";
import { raceBeaconPosition } from "./race-rules";
import { REACH, stationDock } from "./reach";
import { spawnRadius } from "./patrol";

// ---- content -----------------------------------------------------------------------------------------------------

/** Normalises an authored single level or `[low, high]` span into a `[low, high]` range. */
export function levelRange(span: LevelSpan): LevelRange {
  return typeof span === "number" ? [span, span] : span;
}

export type BodyKind = "EARTH" | "LUNA" | "MARS" | "VENUS" | "CERES" | "SUN";
/** A world: a body the sun lights. */
export type World = Body & { kind: Exclude<BodyKind, "SUN"> };
/**
 * A real sphere at a fixed place; ships skim tangentially along its near-surface orbital shell. The sun is one, a
 * region with its own arrival like the worlds it lights.
 */
export interface Body {
  id: string; name: string; kind: BodyKind; level: number; levels: LevelRange;
  position: Vec3; radius: number; orbitalShell: number;
  /** Unit axes, system frame: the north pole and the equator at longitude 0. */
  north: Vec3; prime: Vec3;
}
export interface Pose { position: Vec3; orientation: Quat }
/** Visual orbital-hardware models, independent of transporter services. */
export type StationModel = "STATION" | "WORKS" | "ICE" | "FREEPORT" | "YARD" | "BEAM" | "SUNDOWN";
export interface OrbitalStructure {
  id: string; name: string; level: number; levels: LevelRange; model: StationModel;
  /** Its symbol on the chart and the helm (a name in client/hud/marks.ts), and its centre in its region's chart overview (1000 × 600; null keeps it at its geographic anchor). */
  mark: string; chart: readonly [number, number] | null;
  /** The anchor: hull-local axes to system; orbitPose places it from its orbit, tipped by its lean. */
  position: Vec3; orientation: Quat;
  /** The body it orbits, its flight metres above that body's orbital shell, and the degrees it leans from nadir-locked. */
  body: string; altitude: number; lean: number;
  /** Bounding radius of its solids. */
  radius: number;
  colliders: Collider[];
}
/** An orbital place with a validated transporter connection to a walkable zone. */
export interface Station extends OrbitalStructure {
  zone: string;
  /** Transporter approach: the hull radius plus `REACH.station` (shared/reach.ts). */
  dock: number;
  /** Each tow, and each beam-up to a ship left elsewhere, draws a fresh collision-clear point from server-owned dice. */
  spread: Spread;
}
/** A ball beside a station ships are spread through, system frame, every ship in it facing `orientation`. */
interface Spread { center: Vec3; radius: number; orientation: Quat }
/** A region's one Warp arrival, unmarked: every Warp into the region and every Quick Warp back to it drops out in its spread. */
export interface WarpAnchor {
  /** The region's body. */
  id: string;
  spread: Spread;
}
/** What a cache's payload breaks into (mining.ts): its salvage, in `fragments` pieces. */
interface SiteCache { rock: Piece; item: string; fragments: number; lamp: Vec3 }
export interface Site {
  id: string; name: string; model?: "WRECK" | "BEACON"; level: number; levels: LevelRange;
  landmark?: LandmarkId;
  position: Vec3; rotation: Quat; scale: number;
  /** Its own field (fields.ts), null for none; `fieldRadius` how far its field, hull and cache reach. */
  field: Field | null; fieldRadius: number;
  cache?: SiteCache;
  colliders: Collider[];
}
export interface ExplorationRegion {
  id: string; places: readonly string[];
  at: readonly [number, number]; radius: readonly [number, number];
}
export interface StarSystem {
  /** What players read: its star's name and the word, "Sol System", so the star's name alone always means the star. */
  id: string; name: string;
  /** The system's one star, among `bodies`: every place is lit from where it stands (`toSun`). */
  sun: Body;
  bodies: Body[]; structures: OrbitalStructure[]; stations: Station[]; sites: Site[];
  /** Every field, its places' and the free ones (fields.ts); the clear lanes between hubs. */
  fields: Field[]; lanes: Lane[];
  exploration: ExplorationRegion[];
  waypoints: ReadonlyMap<string, Waypoint>;
  warpAnchors: ReadonlyMap<string, WarpAnchor>;
  /** Every body, structure, site and free field by the body its authored anchor chain hangs from (a body by itself). */
  bodyOf: ReadonlyMap<string, string>;
}

// ---- models ------------------------------------------------------------------------------------------------------

/**
 * Engine's build/space packs: the fields' pieces (fields.ts FIELD_MODELS: rocks normalised to a bounding radius of 1,
 * scaled per instance to their radius), the hulk about 50 m long along +z, the beacon about 8 m across.
 */
export const SPACE_MODELS = {
  rocks: { pack: "space-rocks" },
  wreck: { pack: "space-wreck", root: "wreck" },
  /** `root` a place's beacon; `ring` a course gate's ring of light, a torus of radius 1 about +y. */
  beacon: { pack: "space-beacon", root: "beacon", ring: "gate-ring" },
  landmarks: { pack: "space-landmarks" },
  /** An enemy is drawn with its content `model` root (`enemy:<id>`). */
  enemies: { pack: "space-enemies" },
  /**
   * Faraday (build/space/exterior.ts): orbital `root` and its luminous `glazing` are composed independently of the rooms.
   * `windowRoot` is the ground-only dressed room neighbourhood, hollowed to plating and open at every aperture.
   */
  station: { pack: "station-exterior", root: "station-exterior", glazing: "station-glazing", windowPack: "station-windows", windowRoot: "station-window-view" },
  /** The depots (build/space/depots.ts), each its own place inside its authored colliders (shared/depot-shape.ts), by station model. */
  depots: {
    pack: "space-depots",
    /**
     * Flight draws each depot from these roots. A depot with walked rooms is cut along their walls: its outside, and
     * `:rooms`, what stands where the rooms are (none at the Yard, whose rooms stand clear of its hull, dressed outside
     * their windows); `:floods`, the lamps whose light flight casts: the Yard's floods and Sundown's lamps (build/space/depots.ts).
     */
    roots: {
      WORKS: ["depot:WORKS", "depot:WORKS:rooms"], ICE: ["depot:ICE", "depot:ICE:rooms"], FREEPORT: ["depot:FREEPORT"], YARD: ["depot:YARD", "depot:YARD:floods"], BEAM: ["depot:BEAM"],
      SUNDOWN: ["depot:SUNDOWN", "depot:SUNDOWN:rooms", "depot:SUNDOWN:floods"],
    } as Readonly<Record<Exclude<StationModel, "STATION">, readonly string[]>>,
    /**
     * Ground-only exteriors leave the rooms, their plating and their windows' glazing empty: the outside root and its
     * neighbours (the Yard's: its rooms' own modules round their walls, build/space/depot-yard.ts).
     */
    windowRoots: {
      YARD: ["depot:YARD", "depot:YARD:windows"], WORKS: ["depot:WORKS", "depot:WORKS:windows"], ICE: ["depot:ICE"],
      SUNDOWN: ["depot:SUNDOWN"],
      // No zone stands in the Freeport yet; a zone that does is cut from it as the others are (build/space/depots.ts).
      FREEPORT: ["depot:FREEPORT", "depot:FREEPORT:windows"],
    } as Readonly<Partial<Record<Exclude<StationModel, "STATION">, readonly string[]>>>,
  },
  /** Civilian freight, hung from its root's top centre under the keel: 3.2 × 1.2 × 4 m. */
  cargo: { pack: "space-cargo", roots: { CRATES: "cargo:CRATES", CASES: "cargo:CASES", CANISTERS: "cargo:CANISTERS" } },
} as const;
const BEACON_RADIUS = 5;

// ---- resolving -----------------------------------------------------------------------------------------------------

/** Turns station-local `p` into system coordinates. */
export const fromLocal = (anchor: Pose, p: readonly number[]): Vec3 => add(anchor.position, rotate(anchor.orientation, p));
/** Turns system `p` into the anchor's local coordinates. */
export const toLocal = (anchor: Pose, p: readonly number[]): Vec3 => rotate(conjugate(anchor.orientation), sub(p, anchor.position));

function stationColliders(anchor: Pose, sources: readonly ColliderSource[]): Collider[] {
  const out: Collider[] = [];
  for (const c of sources) {
    if (c.kind === "RING") {
      for (let k = 0; k < c.segments; k++) {
        const a = (2 * Math.PI * k) / c.segments;
        out.push({ kind: "SPHERE", center: fromLocal(anchor, [c.center[0] + c.radius * Math.cos(a), c.center[1], c.center[2] + c.radius * Math.sin(a)]), radius: c.tube });
      }
      continue;
    }
    const [center, half] = "min" in c ? [c.min.map((v, k) => (v + c.max[k]!) / 2), c.min.map((v, k) => (c.max[k]! - v) / 2)] : [c.center, c.half];
    const yaw = axisAngle([0, 1, 0], "yaw" in c ? c.yaw ?? 0 : 0);
    const local = "tilt" in c && c.tilt !== undefined ? multiply(yaw, axisAngle([1, 0, 0], c.tilt)) : yaw;
    const pose = { center: fromLocal(anchor, center), orientation: multiply(anchor.orientation, local), half: half as Vec3 };
    out.push(c.kind === "BOX" ? { kind: "BOX", ...pose, bevel: c.bevel ?? 0 } : { kind: "ELLIPSOID", ...pose });
  }
  return out;
}

/**
 * A system as authored, resolved: every position in system coordinates, every rock placed. Nothing here checks the
 * source: the content check does (content/validate-space.ts), and the game trusts what passed it.
 */
export function resolveSystem(source: SystemSource): StarSystem {
  const anchors = new Map<string, Vec3>(), bodyOf = new Map<string, string>();
  const bodies: Body[] = source.bodies.map(b => {
    const position = b.position as Vec3, levels = levelRange(b.level);
    anchors.set(b.id, position);
    bodyOf.set(b.id, b.id);
    return { id: b.id, name: b.name, kind: b.kind, level: levels[0], levels, position, radius: b.radius, orbitalShell: ORBITAL_SHELL * b.radius, north: b.north as Vec3, prime: b.prime as Vec3 };
  });
  const structures: OrbitalStructure[] = source.structures.map(s => {
    const { body: bodyId, altitude, latitude, longitude, heading, lean = 0 } = s.orbit, levels = levelRange(s.level);
    const level = orbitPose(bodies.find(b => b.id === bodyId)!, { altitude, latitude, longitude, heading });
    const anchor = { position: level.position, orientation: lean ? multiply(level.orientation, axisAngle([1, 0, 0], lean * Math.PI / 180)) : level.orientation };
    anchors.set(s.id, anchor.position);
    bodyOf.set(s.id, bodyId);
    return { id: s.id, name: s.name, level: levels[0], levels, model: s.model, mark: s.mark, chart: s.chart, ...anchor, body: bodyId, altitude, lean, radius: s.radius, colliders: stationColliders(anchor, s.colliders) };
  });
  /** An authored place in system coordinates: an offset in an orbital hull's axes, else the system's. */
  const placeAt = (at: { from: string; offset: readonly number[] }): Vec3 => {
    const structure = structures.find(s => s.id === at.from);
    return structure ? fromLocal(structure, at.offset) : add(anchors.get(at.from)!, at.offset);
  };
  const sites: Site[] = [];
  /** Resolve fields after every physical solid is known, preserving their sampling order. */
  const owned: { site: Site; field: FieldSource; hull: readonly Collider[] }[] = [];
  for (const p of source.sites) {
    const position = placeAt(p.at), rotation = p.rotation ? normalize4(p.rotation) : [0, 0, 0, 1] as Quat, size = p.scale ?? 1, levels = levelRange(p.level);
    const site: Site = {
      id: p.id, name: p.name, ...(p.model ? { model: p.model } : {}), level: levels[0], levels,
      position, rotation, scale: size,
      field: null, fieldRadius: 0, colliders: [],
    };
    if (p.landmark !== undefined) {
      site.landmark = p.landmark;
      site.colliders = LANDMARKS[p.landmark].map(s => ({
        kind: s.kind, center: add(position, rotate(rotation, scale(s.center, size))),
        orientation: s.orientation ? multiply(rotation, s.orientation) : rotation, half: scale(s.half, size),
      }));
    }
    if (p.model === "WRECK") {
      site.colliders = site.landmark ? site.colliders : HULK_SOLIDS.map(s => ({
        ...s, center: add(position, rotate(rotation, scale(s.center, size))), half: scale(s.half, size),
        orientation: multiply(rotation, s.orientation), ...(s.kind === "BOX" && s.bevel !== undefined ? { bevel: s.bevel * size } : {}),
      }));
      site.fieldRadius = 30 * size;
    } else if (p.model === "BEACON") {
      site.colliders = [{ kind: "SPHERE", center: position, radius: BEACON_RADIUS * size }];
      site.fieldRadius = BEACON_RADIUS * size;
    }
    for (const collider of site.colliders) {
      const radius = collider.kind === "SPHERE" ? collider.radius : length(collider.half);
      site.fieldRadius = Math.max(site.fieldRadius, distance(position, collider.center) + radius);
    }
    if (p.cache !== undefined) {
      const { radius, fragments, item } = p.cache;
      const rock: Piece = { id: `${p.id}:cache`, model: "salvage-cache", radius, rotation, position: add(position, rotate(rotation, scale(p.cache.offset, size))) };
      site.cache = { rock, item, fragments, lamp: add(position, rotate(rotation, scale(p.cache.lamp, size))) };
      site.fieldRadius = Math.max(site.fieldRadius, distance(position, rock.position) + radius);
    }
    // A wreck's debris keeps clear of its physical hull, and a site's named rocks of its cache.
    if (p.field !== undefined) owned.push({ site, field: p.field, hull: [
      ...p.model === "WRECK" ? site.colliders : [],
      ...site.cache ? [{ kind: "SPHERE" as const, center: site.cache.rock.position, radius: site.cache.rock.radius }] : [],
    ] });
    anchors.set(p.id, position);
    bodyOf.set(p.id, bodyOf.get(p.at.from)!);
    sites.push(site);
  }
  const warpAnchors = new Map<string, WarpAnchor>();
  for (const entry of source.warpAnchors ?? []) {
    const body = bodies.find(b => b.id === entry.id)!, center = placeAt(entry.at);
    warpAnchors.set(entry.id, { id: entry.id, spread: { center, radius: entry.radius, orientation: lookRotation(sub(body.position, center), body.north) } });
  }
  const structureAt = (id: string) => structures.find(s => s.id === id)!.position;
  const lanes: Lane[] = source.lanes.map(l => ({
    id: l.id, from: l.from, to: l.to, points: [structureAt(l.from), ...(l.via ?? []).map(at => placeAt(at)), structureAt(l.to)], clear: l.clear,
  }));
  // What strewn pieces keep out of: no rock inside a body's shell nor so near it that a hull meets the rock at the shell;
  // none in a station's or a place's solids, nor its cache.
  const keepOut = [
    ...bodies.map(body => ({ center: body.position, radius: body.orbitalShell + 25 })),
    ...structures.map(s => ({ center: s.position, radius: s.radius + 50 })),
    ...sites.flatMap(p => p.colliders.map(c => ({ center: c.center, radius: colliderBound(c) + 10 }))),
    ...sites.flatMap(p => p.cache ? [{ center: p.cache.rock.position, radius: p.cache.rock.radius + 10 }] : []),
  ];
  const fields: Field[] = [];
  for (const { site, field: authored, hull } of owned) {
    const fieldLevel = Math.floor((site.levels[0] + site.levels[1]) / 2);
    const field = resolveField(site.id, site.name, fieldLevel, site.id, site.position, authored, { hull, lanes, keepOut, at: placeAt });
    site.field = field;
    site.fieldRadius = Math.max(site.fieldRadius, field.bounds);
    fields.push(field);
  }
  for (const f of source.fields) {
    const levels = levelRange(f.level);
    fields.push(resolveField(f.id, f.name, Math.floor((levels[0] + levels[1]) / 2), null, placeAt(f.at), f, { hull: [], lanes, keepOut, at: placeAt }));
    bodyOf.set(f.id, bodyOf.get(f.at.from)!);
  }
  const waypoints = new Map<string, Waypoint>();
  const stations: Station[] = [];
  for (const raw of source.waypoints) {
    const id = raw.id, structure = structures.find(s => s.id === id), place = (structure ?? sites.find(s => s.id === id))!;
    const activities = raw.activities.map((activity): WaypointActivity => {
      if (activity.kind === "GATHERING" && "fieldId" in activity) {
        const field = fields.find(field => field.id === activity.fieldId)!;
        return { ...activity, id: `GATHERING:FIELD:${field.id}`, name: field.name, position: field.center, radius: field.bounds, markerId: id };
      }
      if (activity.kind === "GATHERING") {
        const activityId = `GATHERING:CACHE:${activity.cacheId}`, rock = sites.find(site => site.id === activity.cacheId)!.cache!.rock;
        return { ...activity, id: activityId, name: SALVAGE_CACHE_NAME, position: rock.position, radius: rock.radius, markerId: `activity:${id}:${activityId}` };
      }
      if (activity.kind === "COMBAT") {
        const activityId = `COMBAT:${activity.spawnId}`, spawn = source.spawns.find(spawn => spawn.id === activity.spawnId)!;
        return {
          ...activity, id: activityId, name: CONTENT.spaceEnemies[spawn.enemyId]!.name, position: placeAt(spawn.at),
          radius: spawnRadius({ enemyId: spawn.enemyId, count: spawn.count, ...(spawn.disposition !== undefined ? { disposition: spawn.disposition } : {}) }),
          markerId: `activity:${id}:${activityId}`,
        };
      }
      if (activity.kind === "RACE") {
        const activityId = `RACE:${activity.raceId}`, race = source.races.find(race => race.id === activity.raceId)!, [start, next] = race.gates;
        return {
          ...activity, id: activityId, name: race.name, position: raceBeaconPosition(placeAt(start!.at), placeAt(next!.at), race.level),
          radius: REACH.race.metres, markerId: `activity:${id}:${activityId}`,
        };
      }
      const authored = source.structures.find(s => s.id === activity.stationId)!;
      const station: Station = { ...structure!, zone: authored.zone!, dock: stationDock(structure!.radius), spread: spreadOf(structure!, authored.spread!) };
      stations.push(station);
      return { ...activity, id: `TRANSPORTER:${station.id}`, name: station.name, position: station.position, radius: station.dock, markerId: id };
    });
    const station = stations.find(station => station.id === id);
    waypoints.set(id, { id, name: place.name, level: place.level, levels: place.levels, position: place.position, radius: station ? station.dock : raw.radius!, activities });
  }
  const exploration: ExplorationRegion[] = source.exploration.map(({ id, places, at, radius }) => ({ id, places, at, radius }));
  return {
    id: source.id, name: source.name, sun: bodies.find(body => body.kind === "SUN")!, bodies, structures, stations, sites, fields, lanes, exploration,
    waypoints, warpAnchors, bodyOf,
  };
}
function normalize4(q: readonly number[]): Quat {
  const l = Math.hypot(...q);
  return [q[0]! / l, q[1]! / l, q[2]! / l, q[3]! / l];
}

export const SOL: StarSystem = resolveSystem(SOL_SOURCE);
/** Toward the sun from `at` (unit, system frame). */
export const toSun = (system: StarSystem, at: readonly number[]): Vec3 => normalize(sub(system.sun.position, at));
/**
 * How far from a body's centre a ship is stopped: its orbital shell and, for a flown `hull`, the hull's reach along its
 * nose (its radius and keel). A world's distance is measured to here, so it reads nothing once the ship can go no nearer.
 */
export const bodyStop = (body: Pick<Body, "orbitalShell">, hull: Pick<FlightStats, "radius" | "keel"> | null): number =>
  body.orbitalShell + (hull ? hull.radius + hull.keel : 0);
/** What Engine's sky pass draws (src/engine/space.ts SystemSky): Sol's sun where it stands, and the worlds it lights. */
export const SOL_SKY = { sun: SOL.sun, bodies: SOL.bodies.filter((body): body is World => body.kind !== "SUN") } as const;
export const stationById = (system: StarSystem, id: string) => system.stations.find(s => s.id === id) ?? null;
export const stationOfZone = (system: StarSystem, zone: string) => system.stations.find(s => s.zone === zone) ?? null;
/**
 * Whether a transporter reaches zone `zone`: a station carries it. Open ground no station carries has no beam point
 * yet: only the dev tools take a captain there, and no list a player reads names it.
 */
export const zoneReached = (system: StarSystem, zone: string): boolean => stationOfZone(system, zone) !== null;
/** A station's spread as authored: its centre in station axes, its radius, and the ships' heading (yaw about the station's up, then the nose raised by `pitch`; ship local: nose +z, right −x). */
function spreadOf(anchor: Pose, s: NonNullable<OrbitalStructureSource["spread"]>): Spread {
  return {
    center: fromLocal(anchor, s.center), radius: s.radius,
    orientation: multiply(anchor.orientation, multiply(axisAngle([0, 1, 0], s.yaw), axisAngle([1, 0, 0], -s.pitch))),
  };
}
/**
 * Where a ship arrives: a fresh point in the station's spread, uniform in its ball, drawn with the server's dice, never
 * identity. The content gate keeps every spread clear of solids by the largest hull's reach, so any point serves;
 * ships never collide with each other, so two may share one.
 */
export function spreadPose(station: Pick<Station, "spread">, next: () => number): Pose {
  const { center, radius, orientation } = station.spread;
  // Uniform in the ball: a direction on the sphere, the radius by the cube root.
  const z = 2 * next() - 1, turn = 2 * Math.PI * next(), r = radius * Math.cbrt(next()), ring = Math.sqrt(1 - z * z);
  return { position: add(center, scale([ring * Math.cos(turn), z, ring * Math.sin(turn)], r)), orientation };
}

// ---- local frames --------------------------------------------------------------------------------------------------

/**
 * Local pose roll for spawned ships, warp paths and staged cameras; navigation never reads this frame.
 * Up follows the apparent-size-weighted nearby bodies' radials. At a station it blends into the deck orientation.
 * Flight itself has no preferred roll.
 *
 * Averaging each radial's lean from authored +y avoids an abrupt handover between bodies. Beneath a body the lean
 * folds back toward +y inside the narrowest cone that bounds frame rotation by LEVEL_TURN. This avoids the pole
 * singularity an everywhere-radial pose frame would otherwise have. Bodies inside their own orbital shell give no up.
 */
export const STATION_FRAME = { full: 6000, fade: 18000 } as const;
const BODY_FRAME_POWER = 4;
const BODY_FRAME_CUT = 0.16;
const LEVEL_TURN = 600;
const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** The frame at up +y: north +x, east +z. */
const LEVEL_NORTH: Quat = [0, -Math.SQRT1_2, 0, Math.SQRT1_2];
/**
 * A body's fold: up away from it at `angle` or less from +y keeps its own lean (its turn `angle`); past it the lean
 * is `most` times the sine of its angle from +y, falling to none straight down. `most` is its shell over LEVEL_TURN, the
 * lean's longest stretch of a turn; `angle` where that runs out (angle / sin angle = most).
 */
const FOLDS = new WeakMap<Body, { most: number; angle: number }>();
function foldOf(body: Body) {
  let fold = FOLDS.get(body);
  if (!fold) {
    const most = body.orbitalShell / LEVEL_TURN;
    let low = 0, high = most > 1 ? Math.PI : 0;
    while (high - low > 1e-12) {
      const mid = (low + high) / 2;
      if (mid / Math.sin(mid) < most) low = mid; else high = mid;
    }
    FOLDS.set(body, fold = { most, angle: high });
  }
  return fold;
}
/** A local pose frame for spawn/warp roll and staged cameras only; never a navigation reference. */
export function localPoseFrame(system: StarSystem, p: readonly number[]): Quat {
  // Each body's size on screen: to the power, less a share of the biggest's, is its weight.
  const near: { body: Body; away: Vec3; size: number }[] = [];
  let biggest = 0;
  for (const body of system.bodies) {
    const away = sub(p as Vec3, body.position), range = length(away);
    if (range <= body.orbitalShell) continue;
    near.push({ body, away: scale(away, 1 / range), size: body.radius / range });
    biggest = Math.max(biggest, body.radius / range);
  }
  // Each body's up as a turn from +y (x and z: its lean, as long as the turn), folded beneath it, then averaged.
  let x = 0, z = 0, total = 0;
  for (const { body, away, size } of near) {
    const weight = Math.max(0, size ** BODY_FRAME_POWER - BODY_FRAME_CUT * biggest ** BODY_FRAME_POWER);
    if (weight === 0) continue;
    const { most, angle } = foldOf(body), lean = Math.hypot(away[0], away[2]), from = Math.atan2(lean, away[1]);
    const stretch = from > angle ? most : lean < 1e-12 ? 1 : from / lean;
    x += weight * away[0] * stretch;
    z += weight * away[2] * stretch;
    total += weight;
  }
  // Near a station, its deck's up and its rooms' north take over, weighted by its fade and its nearness: at a station
  // the frame is the station's own, whatever bodies stand round it.
  let most = 0, weights = 0, yaw = 0, sx = 0, sz = 0;
  for (const s of system.structures) {
    const range = distance(p, s.position), fade = smoothstep(STATION_FRAME.fade, STATION_FRAME.full, range);
    if (fade === 0) continue;
    const weight = fade / (range * range + 1e4) ** 2, [lx, lz] = leanOf(rotate(s.orientation, [0, 1, 0]));
    const rooms = rotate(conjugate(levelTurned(lx, lz)), rotate(s.orientation, [0, 0, -1]));
    weights += weight;
    sx += weight * lx;
    sz += weight * lz;
    yaw += weight * Math.atan2(rooms[0], -rooms[2]);
    most = Math.max(most, fade);
  }
  const bx = total > 0 ? x / total : 0, bz = total > 0 ? z / total : 0;
  if (most === 0) return levelTurned(bx, bz);
  const level = levelTurned(bx + most * (sx / weights - bx), bz + most * (sz / weights - bz));
  return multiply(level, axisAngle([0, 1, 0], -most * yaw / weights));
}
/** The level frame turned from +y by (x, z): up leaning that way by that turn (radians), the system's north carried along. */
function levelTurned(x: number, z: number): Quat {
  const turn = Math.hypot(x, z);
  return turn < 1e-12 ? LEVEL_NORTH : multiply(axisAngle([z / turn, 0, -x / turn], turn), LEVEL_NORTH);
}
/** The lean (x, z) of unit `up` (never straight down) from +y: its direction, as long as its turn. */
function leanOf(up: Vec3): [number, number] {
  const lean = Math.hypot(up[0], up[2]), stretch = lean < 1e-12 ? 1 : Math.atan2(lean, up[1]) / lean;
  return [up[0] * stretch, up[2] * stretch];
}
/** Local pose up for arranging ships against scenery, not the absolute compass or pitch zero. */
export const localPoseUp = (system: StarSystem, p: readonly number[]): Vec3 => rotate(localPoseFrame(system, p), [0, 1, 0]);

/** Where the ray from `eye` along unit `direction` first meets the body's sphere (its visible disc), metres; null on a miss. */
export function bodyHit(body: Pick<Body, "position" | "radius">, eye: readonly number[], direction: readonly number[]): number | null {
  const to = sub(body.position, eye as Vec3), along = dot(to, direction as Vec3);
  const discriminant = body.radius * body.radius - (dot(to, to) - along * along);
  if (discriminant < 0) return null;
  const hit = along - Math.sqrt(discriminant);
  return hit > 0 ? hit : null;
}

// ---- collision -----------------------------------------------------------------------------------------------------

/**
 * The static world of a system for the flight model: keep-out spheres, stations, places' solids (wrecks, beacons,
 * landmarks) and caches, and every field's collidable pieces (fields.ts), all but the `broken`
 * ones (mining.ts). The set is read live, so the world follows it. Everything but `broken` is laid out once here, so a
 * query only looks into the objects its reach touches.
 */
export function systemWorld(system: StarSystem, broken: ReadonlySet<string> = NONE_BROKEN): FlightWorld {
  // A body's shell as flight meets it, made once. Fields that never collide (dust) are never asked.
  const shells = system.bodies.map(body => ({ body, solid: { kind: "SPHERE", center: body.position, radius: body.orbitalShell, response: "SLIDE" } as Collider }));
  // Each station's solids with their bounds, so a query near a station visits only the parts its reach touches.
  const structures = system.structures.map(structure => ({ structure, solids: structure.colliders.map(solid => ({ solid, bound: colliderBound(solid) })) }));
  const caches = system.sites.map(poi => {
    const rock = poi.cache?.rock;
    return rock ? { rock, solid: { kind: "SPHERE", center: rock.position, radius: rock.radius * ROCK_SOLID } as Collider } : null;
  });
  const fields = system.fields.filter(field => field.kind !== "DUST");
  return {
    colliders(center, reach, visit) {
      const x = center[0]!, y = center[1]!, z = center[2]!, slack = reach + 1;
      for (const { body, solid } of shells)
        if (mayReach(body.position, body.orbitalShell, x, y, z, slack) && within(center, body.position, body.orbitalShell + reach)) visit(solid);
      for (const { structure, solids } of structures) {
        if (!mayReach(structure.position, structure.radius, x, y, z, slack) || !within(center, structure.position, structure.radius + reach)) continue;
        for (const { solid, bound } of solids)
          if (mayReach(solid.center, bound, x, y, z, slack) && within(center, solid.center, bound + reach)) visit(solid);
      }
      for (let i = 0; i < system.sites.length; i++) {
        const poi = system.sites[i]!;
        if (!mayReach(poi.position, poi.fieldRadius, x, y, z, slack) || !within(center, poi.position, poi.fieldRadius + reach)) continue;
        for (const c of poi.colliders) if (c.kind !== "SPHERE" || within(center, c.center, c.radius + reach)) visit(c);
        const cache = caches[i];
        if (cache && within(center, cache.rock.position, cache.rock.radius * ROCK_SOLID + reach) && !broken.has(cache.rock.id)) visit(cache.solid);
      }
      for (const field of fields) if (mayReach(field.center, field.bounds, x, y, z, slack)) fieldColliders(field, center, reach, broken, visit);
    },
    objects(center, reach, visit) {
      const x = center[0]!, y = center[1]!, z = center[2]!, slack = reach + 1;
      for (const body of system.bodies)
        if (mayReach(body.position, body.orbitalShell, x, y, z, slack) && within(center, body.position, body.orbitalShell + reach)) visit(body.position, body.orbitalShell, false);
      for (const structure of system.structures)
        if (mayReach(structure.position, structure.radius, x, y, z, slack) && within(center, structure.position, structure.radius + reach)) visit(structure.position, structure.radius, false);
      for (const poi of system.sites)
        if (mayReach(poi.position, poi.fieldRadius, x, y, z, slack) && within(center, poi.position, poi.fieldRadius + reach)) visit(poi.position, poi.fieldRadius, true);
      for (const field of fields)
        if (mayReach(field.center, field.bounds, x, y, z, slack) && within(center, field.center, field.bounds + reach)) visit(field.center, field.bounds, true);
    },
  };
}
/** Whether the sphere of `bound` metres about `at` may be within `slack` of (x, y, z): a cheap test that passes everything the exact distance accepts, since no point a metre beyond on one axis is nearer. */
function mayReach(at: readonly number[], bound: number, x: number, y: number, z: number, slack: number): boolean {
  const limit = bound + slack;
  return Math.abs(x - at[0]!) <= limit && Math.abs(y - at[1]!) <= limit && Math.abs(z - at[2]!) <= limit;
}
/** Whether `a` and `b` stand nearer than `metres` (≥ 0), by squares: flight and Warp's sweep ask this of every solid and object they look at. */
function within(a: readonly number[], b: readonly number[], metres: number): boolean {
  const x = a[0]! - b[0]!, y = a[1]! - b[1]!, z = a[2]! - b[2]!;
  return x * x + y * y + z * z < metres * metres;
}
const NONE_BROKEN: ReadonlySet<string> = new Set();
/** Sol with every rock whole (the window views, tests, tools); a shard and the helm build theirs on their own broken set. */
export const SOL_WORLD = systemWorld(SOL);

// ---- flight --------------------------------------------------------------------------------------------------------

/** Normal player flight shares its static-world solver between authority and prediction. */
export function stepShip(system: StarSystem, from: FlightState, input: FlightInput, stats: FlightStats, dt: number, world: FlightWorld = systemWorld(system)) {
  return stepFlight(from, input, stats, dt, world);
}

// ---- discovery, docking, windows -----------------------------------------------------------------------------------

/** Places crossed by an authoritative flight segment; stationary visits use a zero-length segment. */
export function discoveriesAt(system: StarSystem, p: Vec3, from: Vec3 = p): Waypoint[] {
  const found: Waypoint[] = [];
  for (const waypoint of system.waypoints.values())
    if (crossesWaypointDiscovery(waypoint, from, p)) found.push(waypoint);
  return found;
}

/** A broad region hint lasts until all its authored places have been charted by this character. */
export const unexploredRegions = (system: StarSystem, discovered: ReadonlySet<string>) =>
  system.exploration.filter(region => region.places.some(id => !discovered.has(id)));

/** The station nearest `p`: where a destroyed ship is towed. */
export function nearestStation(system: StarSystem, p: Vec3): Station {
  return system.stations.reduce((best, s) => distance(p, s.position) < distance(p, best.position) ? s : best);
}

/** A system pose seen from `anchor`'s local frame (the zone's room coordinates). */
export function poseToLocal(anchor: Pose, pose: Pose): Pose {
  return { position: toLocal(anchor, pose.position), orientation: multiply(conjugate(anchor.orientation), pose.orientation) };
}

// ---- the cabin -------------------------------------------------------------------------------------------------------

/** A ship's walkable cabin: its placed rooms round the helm, with the cached walking geometry shared by every ship with the same layout. */
export function cabinOf(interior: ShipInterior): CabinLayout {
  return interiorLayout(interior).cabin;
}
/** A ship's cabin frame id, and the frame of the open system the helm flies in. */
export const cabinFrame = (shipId: string): string => `cabin:${shipId}`;
export const SPACE_FRAME = "SPACE";
/** Whether a body at `position` in the cabin is near enough the helm console to take it: the shard allows the cabin's whole `helmReach`, the client (its prompt and its press) that less `REACH.helm.slack`. */
export function helmInReach(cabin: Pick<CabinLayout, "helm" | "helmReach">, position: Vec3, side: "CLIENT" | "SERVER"): boolean {
  return distance(position, cabin.helm) <= cabin.helmReach - (side === "CLIENT" ? REACH.helm.slack : 0);
}
/** Whether a body at `position` is near enough the cabin's pet (at `pet`) to pat it. */
export function petInReach(position: Vec3, pet: Vec3): boolean {
  return Math.hypot(position[0] - pet[0], position[2] - pet[2]) <= REACH.pet.metres;
}
/** The same ground solver used in stations, over this layout's shell and standable furniture. */
export function cabinWorld(cabin: CabinLayout): GroundWorld {
  let world = cabinWorlds.get(cabin);
  if (!world) {
    const boxes = [...cabinShellBoxes(cabin), ...cabin.furniture.map((piece, i) => furnitureBox(cabin, piece, i))];
    world = createWorld(boxes);
    cabinWorlds.set(cabin, world);
  }
  return world;
}
const cabinWorlds = new WeakMap<CabinLayout, GroundWorld>();
/** The server reads the live layout on every call, including after a hull or room change. */
export function cabinCollision(cabin: () => CabinLayout) {
  return {
    clearSweep: (a: Vec3, b: Vec3) => cabinWorld(cabin()).clearSweep(a, b),
    groundHeight: (p: Vec3) => cabinWorld(cabin()).groundHeight(p),
    ceilingHeight: (p: Vec3) => cabinWorld(cabin()).ceilingHeight(p),
    stuck: (p: Vec3) => cabinWorld(cabin()).stuck(p),
    freeSpot: (p: Vec3) => cabinWorld(cabin()).freeSpot(p),
    stepMovement: (...step: Parameters<GroundWorld["stepMovement"]>) => cabinWorld(cabin()).stepMovement(...step),
    gravity: GRAVITY,
    steep: () => false,
    follows: () => false,
    open: () => false,
  };
}
/** Wall and ceiling slab thickness for cabin sight and movement envelopes. */
const SLAB = 0.1;
/** Shell sight/movement slabs without furniture: what hides a nameplate, chat bubble or pointer target aboard. */
export function cabinShellBoxes(cabin: CabinLayout): readonly Box[] {
  let boxes = shellBoxes.get(cabin);
  if (boxes) return boxes;
  boxes = [];
  const y0 = cabin.floor;
  for (const room of cabin.rooms) {
    const { id, box: [x0, z0, x1, z1], ceiling: h, chamfer = 0, bowRadius = 0 } = room, y = y0 + h / 2;
    // Each wall: along x at z (fore and aft) or along z at x (port and starboard), less its corner cuts and doorways.
    const walls = [
      { name: "aft", fixed: z0 - SLAB / 2, from: x0 + chamfer, to: x1 - chamfer, alongX: true },
      { name: "fore", fixed: z1 + SLAB / 2, from: x0 + Math.max(chamfer, bowRadius), to: x1 - Math.max(chamfer, bowRadius), alongX: true },
      { name: "port", fixed: x0 - SLAB / 2, from: z0 + chamfer, to: z1 - Math.max(chamfer, bowRadius), alongX: false },
      { name: "starboard", fixed: x1 + SLAB / 2, from: z0 + chamfer, to: z1 - Math.max(chamfer, bowRadius), alongX: false },
    ];
    for (const { name, fixed, from, to, alongX } of walls) {
      const gaps = cabin.doors
        .filter(({ at: [dx, dz], normal }) => (normal === "Z") === alongX && Math.abs((alongX ? dz : dx) - fixed) < 0.5)
        .map(({ at: [dx, dz], width }) => [Math.max(from, (alongX ? dx : dz) - width / 2), Math.min(to, (alongX ? dx : dz) + width / 2)] as const)
        .filter(([lo, hi]) => hi > lo)
        .sort((a, b) => a[0] - b[0]);
      let start = from;
      for (const [g0, g1] of [...gaps, [to, to] as const]) {
        const end = Math.min(to, g0);
        if (end - start > 0.05) {
          const mid = (start + end) / 2, length = end - start;
          boxes.push({
            id: `${id}-${name}-${boxes.length}`, kind: "WALL",
            center: alongX ? [mid, y, fixed] : [fixed, y, mid], size: alongX ? [length, h, SLAB] : [SLAB, h, length],
          });
        }
        // The lintel over the doorway, its head to the ceiling.
        if (g1 > g0 && h > CABIN_DOOR_HEIGHT) {
          const mid = (g0 + g1) / 2, length = g1 - g0, ly = y0 + (CABIN_DOOR_HEIGHT + h) / 2, lh = h - CABIN_DOOR_HEIGHT;
          boxes.push({
            id: `${id}-${name}-lintel-${boxes.length}`, kind: "WALL",
            center: alongX ? [mid, ly, fixed] : [fixed, ly, mid], size: alongX ? [length, lh, SLAB] : [SLAB, lh, length],
          });
        }
        start = Math.max(start, g1);
      }
    }
    // Fill the excluded corners, not just their edges: recovery must not find deck outside the hull.
    // Small axis-aligned strips follow the authored cuts conservatively to within 5 cm.
    if (chamfer) {
      const steps = Math.max(2, Math.ceil(chamfer / 0.05)), side = chamfer / steps;
      for (const [cx, cz, sx, sz] of [[x0, z0, 1, 1], [x1, z0, -1, 1], [x0, z1, 1, -1], [x1, z1, -1, -1]] as const)
        for (let i = 0; i < steps; i++) {
          const depth = chamfer - i * side;
          boxes.push({ id: `${id}-corner-${boxes.length}`, kind: "WALL", center: [cx + sx * (i + 0.5) * side, y, cz + sz * depth / 2], size: [side, h, depth] });
        }
    }
    if (bowRadius) {
      const steps = Math.max(2, Math.ceil(bowRadius / 0.05)), side = bowRadius / steps;
      for (const [cx, sx] of [[x0, 1], [x1, -1]] as const)
        for (let i = 0; i < steps; i++) {
          const reach = bowRadius - i * side, depth = bowRadius - Math.sqrt(Math.max(0, bowRadius ** 2 - reach ** 2));
          boxes.push({ id: `${id}-bow-${boxes.length}`, kind: "WALL", center: [cx + sx * (i + 0.5) * side, y, z1 - depth / 2], size: [side, h, depth] });
        }
    }
    boxes.push({ id: `${id}-ceiling`, kind: "CEILING", center: [(x0 + x1) / 2, y0 + h + SLAB / 2, (z0 + z1) / 2], size: [x1 - x0 + 2 * SLAB, SLAB, z1 - z0 + 2 * SLAB] });
    boxes.push({ id: `${id}-deck`, kind: "FLOOR", center: [(x0 + x1) / 2, y0 - SLAB / 2, (z0 + z1) / 2], size: [x1 - x0 + 2 * SLAB, SLAB, z1 - z0 + 2 * SLAB] });
  }
  // Door bounds include the short threshold between the rooms' decks.
  for (const [i, { at: [x, z], width, normal }] of cabin.doors.entries())
    boxes.push({ id: `door-${i}-threshold`, kind: "FLOOR", center: [x, y0 - SLAB / 2, z], size: normal === "Z" ? [width, SLAB, 1] : [1, SLAB, width] });
  shellBoxes.set(cabin, boxes);
  return boxes;
}
const shellBoxes = new WeakMap<CabinLayout, Box[]>();
function furnitureBox(cabin: CabinLayout, { kind, box: [x0, z0, x1, z1], height }: CabinLayout["furniture"][number], i: number): Box {
  return { id: `furniture-${i}-${kind}`, kind: kind === "FLOOR_LAMP" || kind === "PARTITION" || kind === "TROPHY_WALL" ? "WALL" : "FIXTURE", center: [(x0 + x1) / 2, cabin.floor + height / 2, (z0 + z1) / 2], size: [x1 - x0, height, z1 - z0] };
}
/** Walked cabin envelopes, including doorway thresholds; rendered scenery supplies camera obstruction on the client. */
export function cabinCameraSpace(cabin: CabinLayout): CameraSpace {
  let space = cameraSpaces.get(cabin);
  if (space) return space;
  const y0 = cabin.floor, bounds: CameraBound[] = cabin.rooms.map(({ box: [x0, z0, x1, z1], ceiling, chamfer = 0, bowRadius }) => ({ lo: [x0, y0, z0], hi: [x1, y0 + ceiling, z1], chamfer, ...(bowRadius ? { bowRadius } : {}) }));
  // A doorway's gap through the wall (or the two walls back to back), as wide as its door and half a metre either side.
  for (const { at: [x, z], width, normal } of cabin.doors) {
    const [ax, az] = normal === "Z" ? [width / 2, 0.5] : [0.5, width / 2];
    bounds.push({ lo: [x - ax, y0, z - az], hi: [x + ax, y0 + CABIN_DOOR_HEIGHT, z + az], chamfer: 0 });
  }
  space = { bounds };
  cameraSpaces.set(cabin, space);
  return space;
}
const cameraSpaces = new WeakMap<CabinLayout, CameraSpace>();
/**
 * Whether `from` sees `to` aboard: no wall, lintel or ceiling of the cabin (its camera boxes) stands between them. A
 * point on a box's face is seen from the side it faces: a segment only grazing a box (a millionth of it inside) passes.
 */
export function cabinSees(cabin: CabinLayout, from: readonly number[], to: readonly number[]): boolean {
  for (const { center, size } of cabinShellBoxes(cabin)) {
    // The share of the segment inside the box's three slabs.
    let near = 0, far = 1;
    for (let axis = 0; axis < 3 && near < far; axis++) {
      const a = from[axis]!, d = to[axis]! - a, lo = center[axis]! - size[axis]! / 2, hi = center[axis]! + size[axis]! / 2;
      if (Math.abs(d) < 1e-9) {
        if (a <= lo || a >= hi) far = 0;
        continue;
      }
      const t0 = (lo - a) / d, t1 = (hi - a) / d;
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
    }
    if (far - near > 1e-6) return false;
  }
  return true;
}
/** The light probes' spacing over a cabin's rooms, m (the cabin view lays them over cabinProbeBoxes). */
export const CABIN_PROBE_SPACING = 0.75;
/** The boxes a cabin's light probes fill: each room, deck to ceiling. */
export function cabinProbeBoxes(cabin: CabinLayout): { min: Vec3; max: Vec3 }[] {
  return cabin.rooms.map(({ box: [x0, z0, x1, z1], ceiling }) => ({ min: [x0, cabin.floor, z0], max: [x1, cabin.floor + ceiling, z1] }));
}
/**
 * The deck a pet may roam to: points every `spacing` metres over the walkable deck, a body's clearance from walls and
 * furniture. Laid out once per layout.
 */
export function cabinRoamPoints(cabin: CabinLayout, spacing = 0.5): readonly (readonly [x: number, z: number])[] {
  let points = roamPoints.get(cabin);
  if (points) return points;
  points = [];
  for (const { box: [x0, z0, x1, z1] } of cabin.rooms)
    for (let x = x0 + spacing / 2; x < x1; x += spacing)
      for (let z = z0 + spacing / 2; z < z1; z += spacing)
        if (cabinWalkable(cabin, x, z, CABIN_CLEARANCE + 0.2)) points.push([x, z]);
  roamPoints.set(cabin, points);
  return points;
}
const roamPoints = new WeakMap<CabinLayout, (readonly [number, number])[]>();
/** Whether the straight line from `a` to `b` (x, z) keeps to clear deck (cabinWalkable at `margin`), sampled every 0.1 m. */
export function cabinClearLine(cabin: CabinLayout, a: readonly number[], b: readonly number[], margin: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b[0]! - a[0]!, b[2]! - a[2]!) / 0.1));
  for (let s = 1; s <= steps; s++)
    if (!cabinWalkable(cabin, a[0]! + ((b[0]! - a[0]!) * s) / steps, a[2]! + ((b[2]! - a[2]!) * s) / steps, margin)) return false;
  return true;
}
/** The grid a cabin path is searched over, m. */
const PATH_CELL = 0.2;
/** A path keeps this much further off than its walker must (m), so a step between its line's samples never grazes a jamb. */
const PATH_SLACK = 0.03;
/**
 * A way over clear deck (cabinWalkable at `walker`'s margin) from `from` to `to` round the walls and furniture: the
 * shortest walk over a PATH_CELL grid (diagonals too, never cutting a corner), pulled taut so it keeps only the corners it
 * turns at, its last point `to`; null when no clear deck joins them. `from` and `to` stand on clear deck.
 */
export function cabinPath(cabin: CabinLayout, from: readonly number[], to: readonly number[], walker: number): Vec3[] | null {
  const floor = cabin.floor, end: Vec3 = [to[0]!, floor, to[2]!], margin = walker + PATH_SLACK;
  if (cabinClearLine(cabin, from, to, margin)) return [end];
  const x0 = Math.min(...cabin.rooms.map(({ box }) => box[0])), z0 = Math.min(...cabin.rooms.map(({ box }) => box[1]));
  const nx = Math.ceil((Math.max(...cabin.rooms.map(({ box }) => box[2])) - x0) / PATH_CELL) + 1;
  const nz = Math.ceil((Math.max(...cabin.rooms.map(({ box }) => box[3])) - z0) / PATH_CELL) + 1;
  const at = (i: number): [number, number] => [x0 + (i % nx) * PATH_CELL, z0 + Math.floor(i / nx) * PATH_CELL];
  const clear = new Uint8Array(nx * nz);
  for (let i = 0; i < clear.length; i++) { const [x, z] = at(i); clear[i] = cabinWalkable(cabin, x, z, margin) ? 1 : 0; }
  // The clear cell nearest a point, as the walk's ends.
  const nearest = (p: readonly number[]) => {
    let best = -1, far = Infinity;
    for (let i = 0; i < clear.length; i++) {
      if (!clear[i]) continue;
      const [x, z] = at(i), d = Math.hypot(x - p[0]!, z - p[2]!);
      if (d < far) { far = d; best = i; }
    }
    return best;
  };
  const start = nearest(from), goal = nearest(to);
  if (start < 0 || goal < 0) return null;
  // Dijkstra over the grid (a few thousand cells): straight steps 1, diagonal √2 where both sides it passes are clear.
  const cost = new Float64Array(clear.length).fill(Infinity), back = new Int32Array(clear.length).fill(-1), done = new Uint8Array(clear.length);
  cost[start] = 0;
  const open = [start];
  while (open.length) {
    let k = 0;
    for (let j = 1; j < open.length; j++) if (cost[open[j]!]! < cost[open[k]!]!) k = j;
    const i = open[k]!;
    open[k] = open[open.length - 1]!;
    open.pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === goal) break;
    const ix = i % nx, iz = Math.floor(i / nx);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const jx = ix + dx, jz = iz + dz, j = jz * nx + jx;
      if ((!dx && !dz) || jx < 0 || jz < 0 || jx >= nx || jz >= nz || !clear[j] || done[j]) continue;
      if (dx && dz && (!clear[iz * nx + jx] || !clear[jz * nx + ix])) continue;
      const c = cost[i]! + (dx && dz ? Math.SQRT2 : 1);
      if (c < cost[j]!) { cost[j] = c; back[j] = i; open.push(j); }
    }
  }
  if (!done[goal]) return null;
  const cells: Vec3[] = [];
  for (let i = goal; i >= 0; i = back[i]!) { const [x, z] = at(i); cells.unshift([x, floor, z]); }
  cells[cells.length - 1] = end;
  // Taut: from each corner kept, on to the furthest point it sees in a clear line.
  const path: Vec3[] = [];
  let here: readonly number[] = from;
  for (let k = 0; k < cells.length;) {
    let far = k;
    for (let j = cells.length - 1; j > k; j--) if (cabinClearLine(cabin, here, cells[j]!, margin)) { far = j; break; }
    path.push(cells[far]!);
    here = cells[far]!;
    k = far + 1;
  }
  return path;
}
