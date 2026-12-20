// The system shard's ops: ship state, pilots' flight reports, docked flight paths, the helm, the beam
// list and `beam_down`, discoveries, window ships, the guns, mining, loot pickups and fight (shields, enemies, death).
// Owned by Space; the space client (src/client/space/) and the zone's window view consume it.
//
// Ships are entities (kind "SHIP") in the system's open-space frame, replicated to every viewer with full
// orientations. The ship you are aboard receives full flight state each changed 10 Hz tick; owner metadata is incremental.
import { SHIP_ABILITY_SLOTS, type HelmAbility, type PetSpecies, type SpaceSignature } from "../content";
import type { ShipInterior } from "../interior";
import type { CargoLook } from "../haul";
import type { Defense, DefenseView } from "../fight";
import type { FlightInput, FlightState, FlightStats } from "../flight";
import { cleanFlightUpdate, type FlightUpdate } from "../pilot";
import type { Commands, Vec3 } from "./envelope";
import { bool, finite, id, isRecord, optional, shape, vector } from "./envelope";
import { RACE_COMMANDS, type RaceRun } from "./race";
import { CHARACTER_COMMANDS } from "./zone";
import type { TrafficSchedule } from "../traffic";
import type { FlightPathRide } from "../flight-path";
import { SHIP_CUSTOMIZATION_COMMANDS } from "./ship";
import { ARCADE_COMMANDS } from "./arcade";
import type { ServerEvents } from "./entities";

// ---------------------------------------------------------------------------------------------------- shared shapes

/** A ship as everyone sees it. Civilian traffic may carry visible freight. */
export interface ShipLook { hull: string; ownerId: string; ownerName: string; cargo: CargoLook | null }
/** What a ship is doing, for its look and sound: at rest, flown, or on a server-operated flight path. */
export type ShipActivity = "IDLE" | "FLYING" | "FLIGHT_PATH";

/** Cabin windows consume the same public replication records and clocks as the helm, in their own namespace. */
export type ExteriorEvent = {
  [K in "entity_enter" | "entity_update" | "entity_motion" | "entity_leave"]: { op: K; d: ServerEvents[K] }
}["entity_enter" | "entity_update" | "entity_motion" | "entity_leave"];

/**
 * A ship waiting at a zone's station: docked with its owner aboard (the window feed's `docked`, shard to shard: what the
 * zone's pads may beam a group member or friend onto), or a zone player's own, put away there until they beam up. The
 * zone's windows draw it at a dressing berth; no pose.
 */
export interface DockedShip { shipId: string; ownerId: string; ownerName: string; hull: string }

/** The ship you are aboard: its state as of `at` (server ms), under its context (shared/pilot.ts). */
export interface ShipStateEvent {
  shipId: string;
  at: number;
  /** Placements, refused reports and travel transitions begin a new context. */
  context: number;
  /** This context began by refusing the pilot's report: the shard holds its own state, and the pilot keeps their controls. */
  corrected: boolean;
  /** Latest report taken into this state, and the controls held at `at`. */
  ack: number;
  input: FlightInput;
  state: FlightState;
  /** The pilot's character id, null while nobody holds the helm. */
  pilotId: string | null;
  /** Committed server-operated Warp, null during manual flight; the ride owns its route. */
  flightPath: FlightPathRide | null;
  /** Hardest world impact since the last ship_state (its pilot's reported one, or the shard's own for a ship nobody flies), m/s (0 when none). */
  impact: number;
  /**
   * Destroyed: the ship stays frozen as a derelict until this server ms, the crew aboard; then (or on
   * `space_respawn`) it is towed whole to the nearest station. Loot never shortens the wait. Null while it flies.
   */
  derelict: number | null;
  /** Current authoritative combat state; changes also invalidate a cabin customization view. */
  inCombat: boolean;
}

/**
 * Ordered owner-state wire delta. A new ship or context always starts with a complete ship_state. `state` is left out
 * for the pilot whose own reports made it (`own`): their flight stands, and they take the shard's state only with a
 * new context, a ride or a derelict.
 */
export type ShipStateDelta = Pick<ShipStateEvent, "at" | "ack"> &
  Partial<Omit<ShipStateEvent, "shipId" | "context" | "corrected" | "at" | "ack">>;

/** Metadata is immutable between authoritative updates; equivalent held controls need not be resent. */
export function shipStateDelta(previous: ShipStateEvent, next: ShipStateEvent, own = false): ShipStateDelta {
  const update: ShipStateDelta = own ? { at: next.at, ack: next.ack } : { at: next.at, ack: next.ack, state: next.state };
  const a = previous.input, b = next.input;
  if (a.pitch !== b.pitch || a.yaw !== b.yaw || a.roll !== b.roll ||
    a.throttleUp !== b.throttleUp || a.throttleDown !== b.throttleDown) update.input = b;
  if (previous.pilotId !== next.pilotId) update.pilotId = next.pilotId;
  if (previous.flightPath !== next.flightPath) update.flightPath = next.flightPath;
  if (previous.impact !== next.impact) update.impact = next.impact;
  if (previous.derelict !== next.derelict) update.derelict = next.derelict;
  if (previous.inCombat !== next.inCombat) update.inCombat = next.inCombat;
  return update;
}

/** Merge every ordered wire record before batching prediction or notifying consumers; session_ready resets the baseline. */
export function mergeShipState(previous: ShipStateEvent, delta: ShipStateDelta): ShipStateEvent {
  return { ...previous, ...delta };
}

/** A beam point as the beam menu lists it, from where the ship is now. */
export interface BeamPointView { id: string; name: string; zoneId: string; distance: number; range: number; inRange: boolean }

/**
 * A pickup floating in space (entity kind "SALVAGE"): a rock's fragment, a kill's loot or a fallen captain's salvage,
 * scooped by flying through it. Only whoever is owed it is ever sent it (shared/remains.ts).
 */
interface SalvageLook { itemId: string; seam: boolean }
/**
 * One warned volume of a special, fixed in world space: a sphere round `center`, or a corridor (the capsule round the
 * segment `from`–`to`), `radius` metres wide; it discharges at server ms `resolvesAt`.
 */
export type SpaceVolume =
  | { shape: "SPHERE"; center: Vec3; radius: number; resolvesAt: number }
  | { shape: "CORRIDOR"; from: Vec3; to: Vec3; radius: number; resolvesAt: number };
/**
 * A special's warning and its brief release; timestamps use the authoritative server clock. Every volume is warned
 * from `startedAt`, in the order they discharge; `resolvesAt` is the last one's, `endsAt` the end of its release.
 */
export interface SpaceAttack {
  kind: SpaceSignature["kind"];
  targetId: string;
  volumes: SpaceVolume[];
  startedAt: number;
  resolvesAt: number;
  endsAt: number;
}
/**
 * A space enemy (entity kind "SPACE_ENEMY"; content/space-enemies.ts): which, and the ship it is fighting (null: none);
 * `tapped`: tapped by a pilot outside the viewer's party (per viewer): greyed.
 */
interface SpaceEnemyLook { enemyId: string; engaged: string | null; tapped?: boolean; attack?: SpaceAttack | null }
/**
 * What a cabin's pet is doing (server/system/pet.ts): the client animates it from this and its motion. LOAF is the
 * cat's: settled down where it is, paws tucked under, for a long while.
 */
export const PET_STATES = ["IDLE", "WANDER", "COME", "SIT", "PETTED", "LOAF", "SLEEP"] as const;
export type PetState = (typeof PET_STATES)[number];
interface PetLook {
  species: PetSpecies;
  /** Its decor item (the preset: its look). */
  itemId: string;
  name: string;
  state: PetState;
  /** Server ms the state began. */
  since: number;
  /** The player it is coming to, sitting for or being petted by; null otherwise. */
  focus: string | null;
}

/** `session_ready.space`. */
export interface SpaceSession {
  systemId: string;
  /** Nearby fixed civilian services, evaluated against the shared gateway clock. */
  traffic: TrafficSchedule;
  /** The ship you are aboard (yours, or one you visit), and how it looks. */
  ship: { id: string; name: string } & ShipLook;
  /** Its flight numbers, sandbox overrides applied: what your client predicts with. */
  stats: FlightStats;
  /** How far it scoops loose finds from (metres): its captain's SCOOP (shared/ship-stats.ts shipUtility). */
  scoopReach: number;
  state: ShipStateEvent;
  /** Every authored waypoint this character has visited. */
  discovered: string[];
  /** Rocks broken now (mining.ts ids): drawn gone, and out of the flight world. */
  broken: string[];
  /** Rocks tapped by a pilot outside your party: drawn greyed; their fragments aren't yours. */
  tappedRocks: string[];
  /** The ship's modular interior, including stored room instances. */
  interior: ShipInterior;
  /** Current and maximum Shields in points, including captain upgrades. */
  defense: Defense;
  maxShields: number;
  /** The race you are flying, or null. */
  race: RaceRun | null;
  /** Your best time (ms) on every course you have finished. */
  bests: Record<string, number>;
  /** The ship's ability bar, and the target its guns' auto runs at (null: off). */
  abilities: AbilitySlotView[];
  auto: string | null;
}

/** What a `space_bolt` is: a gun's bolt, or a missile (drawn homing on its target). */
export type BoltKind = "GUN" | "MISSILE";
/** A helm ability's effect: the ability resolved for the owner (content/types.ts ShipAbility), less its name, cooldown and reach. */
type EffectOf<A> = A extends unknown ? Omit<A, "name" | "cooldown" | "range"> : never;

export type ShipAbilityEffect = { kind: "GUNS"; damage: number; interval: number } | EffectOf<HelmAbility>;
/** Who a ship ability lands on: an enemy (or a rock, for the guns and the volley), the ship itself, or a friendly ship (the ship itself with none). */
export type ShipAbilityTarget = "HOSTILE" | "SELF" | "FRIENDLY";

export type AbilitySlotView = ShipAbilityEffect & {
  slot: number; abilityId: string | null; name: string;
  /** HOSTILE needs a target (the guns and the volley switch the guns on at it); FRIENDLY takes a friendly ship, else the ship itself. */
  target: ShipAbilityTarget;
  cooldownMs: number; readyAt: number;
  /** Its reach (m); 0 for one on the ship itself. */
  range: number;
};

// ---------------------------------------------------------------------------------------------------- commands

/** A combat target: a rock's mining id, or an enemy's entity id. */
const targetId = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_:-]{1,64}$/.test(value);

export const SPACE_COMMANDS: Commands = {
  ...SHIP_CUSTOMIZATION_COMMANDS,
  ...RACE_COMMANDS,
  ...ARCADE_COMMANDS,
  ...CHARACTER_COMMANDS,
  flight_update: (d) => cleanFlightUpdate(d) !== null,
  warpStart: (d) => shape(d, ["anchorId"], ["courseRegion"]) && id(d.anchorId) && optional(d, "courseRegion", id),
  quickWarp: (d) => shape(d, []),
  helm_take: (d) => shape(d, []),
  helm_leave: (d) => shape(d, []),
  ship_leave: (d) => shape(d, []),
  beam_ship: (d) => shape(d, ["shipId"]) && id(d.shipId),
  navigation: (d) => shape(d, []),
  transport: (d) => shape(d, []),
  beam_down: (d) => shape(d, ["padId"]) && id(d.padId),
  space_ability: (d) => shape(d, ["slot", "target"]) && Number.isInteger(d.slot) && (d.slot as number) >= 1 && (d.slot as number) <= SHIP_ABILITY_SLOTS &&
    (d.target === null || targetId(d.target)),
  pet_pet: (d) => shape(d, []),
  space_respawn: (d) => shape(d, []),
};

/** Dev ops (`dev { op: "system.<name>" }`, `--dev` only) and their argument checks. */
export const SPACE_DEV_ARGS = {
  tuning: (a: Record<string, unknown>) => shape(a, [], ["patch", "reset"]) && optional(a, "patch", isRecord) && optional(a, "reset", bool),
  teleport: (a: Record<string, unknown>) => shape(a, [], ["position", "waypointId", "forward", "up", "speed"]) &&
    optional(a, "position", (p) => vector(p, 3, 1e8)) && optional(a, "waypointId", id) &&
    optional(a, "forward", (f) => vector(f, 3, 2) && Math.hypot(...(f as number[])) > 0.1) &&
    optional(a, "up", (u) => vector(u, 3, 2) && Math.hypot(...(u as number[])) > 0.1) && optional(a, "speed", (s) => finite(s, 1000)),
  stop: (a: Record<string, unknown>) => shape(a, []),
  credits: (a: Record<string, unknown>) => shape(a, ["amount"]) && finite(a.amount, 1e7) && Number.isInteger(a.amount),
  unlock: (a: Record<string, unknown>) => shape(a, ["itemId"]) && id(a.itemId),
  hull: (a: Record<string, unknown>) => shape(a, ["hullId"]) && id(a.hullId),
  inventory: (a: Record<string, unknown>) => shape(a, ["items"]) && isRecord(a.items) &&
    Object.entries(a.items).every(([k, v]) => id(k) && finite(v, 10_000) && Number.isInteger(v) && (v as number) >= 0),
  break: (a: Record<string, unknown>) => shape(a, [], ["rockId"]) && optional(a, "rockId", (r) => typeof r === "string" && r.length <= 64),
  face: (a: Record<string, unknown>) => shape(a, [], ["rockId"]) && optional(a, "rockId", (r) => typeof r === "string" && r.length <= 64),
  pet: (a: Record<string, unknown>) => shape(a, ["state"], ["at"]) &&
    PET_STATES.some(state => state === a.state) && optional(a, "at", (p) => vector(p, 3, 100)),
  spawn: (a: Record<string, unknown>) => shape(a, ["enemyId"], ["distance"]) && id(a.enemyId) && optional(a, "distance", (d) => finite(d, 5000) && (d as number) > 0),
  defense: (a: Record<string, unknown>) => shape(a, ["shields"]) && finite(a.shields, 1e5) && (a.shields as number) >= 0,
  kill: (a: Record<string, unknown>) => shape(a, []),
  invulnerable: (a: Record<string, unknown>) => shape(a, ["on"]) && bool(a.on),
  enemies: (a: Record<string, unknown>) => shape(a, [], ["spawnId"]) && optional(a, "spawnId", id),
  despawn: (a: Record<string, unknown>) => shape(a, ["ids"]) && Array.isArray(a.ids) && a.ids.length <= 100 && a.ids.every(id),
  loot: (a: Record<string, unknown>) => shape(a, [], ["enemyId", "loaded"]) && optional(a, "enemyId", id) && optional(a, "loaded", bool),
  stand: (a: Record<string, unknown>) => shape(a, ["at", "yaw"]) && vector(a.at, 2, 100) && finite(a.yaw, 10),
} as const;

/** The cabin stand-in entity id of captain `captainId` seated at the helm (`Entity.seatOf`). */
export const seatedId = (captainId: string) => `seat-${captainId}`;

declare module "./entities" {
  interface Entity {
    /** Ships: painted hull and owner. */
    ship?: ShipLook;
    /** Ships: what it is doing. */
    activity?: ShipActivity;
    /** Unoccupied exterior retained briefly: visual only, never a target or a boardable ship. */
    lingering?: boolean;
    /** Fragments (kind "SALVAGE"): what scooping it gives. */
    salvage?: SalvageLook;
    /** A captain at the helm seen seated in the cabin's chair (kind "PLAYER", a stand-in for the captain flying in space): that captain's id. */
    seatOf?: string;
    /** A cabin's pet (kind "PET"). */
    pet?: PetLook;
    /** Ships and space enemies: Shields as a share of the maximum (published when it changes). */
    defense?: DefenseView;
    /** A space enemy (kind "SPACE_ENEMY"). */
    spaceEnemy?: SpaceEnemyLook;
    /** Ships and space enemies destroyed: frozen and dark where they died until they go. */
    derelict?: boolean;
  }
  interface SessionExtensions { space?: SpaceSession }
  interface ServerEvents {
    ship_state: ShipStateEvent;
    /** Wire-only owner update; receivers merge it before dispatching the complete ship_state to consumers. */
    ship_state_delta: ShipStateDelta;
    /** Civilian interest changed: fixed vehicle ids and schedule epoch, never per-tick poses. */
    traffic_schedule: TrafficSchedule;
    /** Your ship's flight numbers or scoop reach changed (upgrades, sandbox tuning). */
    flight_tuning: { stats: FlightStats; scoopReach: number };
    /** An authored waypoint visited for the first time. */
    discovered: { placeId: string; name: string };
    /** Public system-frame interest from the aboard ship's position, independent of cabin occupants' replication. */
    exterior: ExteriorEvent;
    /**
 * Zone shards: the ships waiting at this zone's station, your own first, for the windows' berths: when they change,
 * and on arriving or reconnecting.
     */
    window_ships: { ships: Pick<DockedShip, "shipId" | "hull">[] };
    /** A fragment entered your captain inventory: its id and world position at collection identify the pickup. */
    salvage_scooped: { itemId: string; count: number; fragmentId: string; position: Vec3 };
    /** You flew through floating loot you may take but your bags had no room for it: it stays floating (throttled). */
    bags_full: Record<string, never>;
    /** To everyone in open space: rocks that broke at authoritative server ms `at`, and rocks that came back. */
    rocks_broken: { ids: string[]; at: number };
    rocks_restored: { ids: string[] };
    /** To each pilot in space: every rock now tapped by someone outside your party (sent whenever that changes). */
    rock_taps: { ids: string[] };
    /** To nearby helm/cabin observers: authoritative rock health after hits, restoration and damaged-rock interest arrival. */
    rock_hit: { id: string; health: number; max: number };
    /**
 * To every pilot near (the shooter too): a bolt or missile a ship or enemy (`shipId`) fired at server ms `at`, for
 * drawing (system coordinates). It flies to its target (a rock's mining id, or an entity id) and decides nothing.
     */
    space_bolt: { shipId: string; origin: Vec3; velocity: Vec3; at: number; targetId: string | null; kind: BoltKind };
    /** To the pilot: the target the guns' auto runs at (null: off), whenever it starts, stops or loses its target. */
    space_auto: { targetId: string | null };
    /** To the crew: the ship's ability bar, on boarding, on a refit and on a level. */
    space_abilities: { bar: AbilitySlotView[] };
    /** To the crew: bar slot `slot` was used, and is ready again at server ms `readyAt`. Nothing else on the bar changed. */
    space_ability_used: { slot: number; readyAt: number };
    /**
 * To the crew and everyone aboard: onboard customization changed the hull, paint, rooms, lighting or placed pieces.
 * Stats, hold and ability bar follow as their own events.
     */
    ship_refit: { shipId: string; hull: string; interior: ShipInterior };
    /** To the crew of a ship hit: actual Shields damage. */
    ship_hit: { shipId: string; damage: number };
    /** To the crew: your ship's Shields (points) whenever they change. */
    ship_defense: Defense & { maxShields: number };
    /** To the crew of the ship that fired: actual Shields damage its hit dealt to `id`. Everyone else reads the enemy's defense. */
    enemy_hit: { id: string; damage: number };
    /** To pilots near: enemy `id` exploded where it was; its loot floats there, a roll for each pilot of its tapper's party. */
    enemy_killed: { id: string; enemyId: string };
    /**
     * To each crew member: the ship is destroyed and stays as a frozen derelict (`ship_state.derelict`); `items`, their
     * inventory's salvage, floats round it.
     */
    ship_destroyed: { items: Record<string, number> };
  }
  interface ClientCommands {
    /**
     * Starts committed directional travel to the region whose planet is on the nose (its arrival's id). `courseRegion` is
     * the region the pilot's course lies in, whose planet then counts within a wider cone; any pilot may set a course.
     */
    warpStart: { anchorId: string; courseRegion?: string };
    /** Starts committed travel to the arrival of the region the ship is in, or from deep space the one it left, whatever its nose. */
    quickWarp: Record<string, never>;
    /** The pilot's own flight as they flew it; the shard takes it within the hull's limits or refuses it with a new context. */
    flight_update: FlightUpdate;
    helm_take: Record<string, never>;
    helm_leave: Record<string, never>;
    /** A guest goes home (the transporter's Your Ship) aboard their own ship, which comes out beside this one, or at a harbour from a wreck. */
    ship_leave: Record<string, never>;
    /** The navigation panel's list (`navigation` back). */
    navigation: Record<string, never>;
    /** The interact key requests the authoritative destinations; the client explicitly sends its choice. */
    transport: Record<string, never>;
    /** Docked, beams down to the requested unlocked pad of the zone below; owners bring everyone aboard, guests travel alone. */
    beam_down: { padId: string };

    beam_ship: { shipId: string };
    /** Uses a ship action (1–8). Slot 1 starts guns at the target, or stops them when target is null. */
    space_ability: { slot: number; target: string | null };
    /** Beside your cabin's pet: a pat. */
    pet_pet: Record<string, never>;
  }
}
