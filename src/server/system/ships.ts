// One lasting ship per captain: exterior flight and damage, the painted hull flown, and a hull-independent room library.
// Stored rooms keep their own placed pieces; only placed rooms' pieces take part in cabin collision and pets.
import type { SqlDatabase } from "../persistence/types";
import { LAYOUT_KEY } from "./layout";
import { CONTENT, STARTER_HELM, STARTER_HULL, STARTER_ROOM } from "../../shared/content";
import { restingState, type FlightState, type Quat, type Vec3 } from "../../shared/flight";
import { SOL, spreadPose, stationOfZone, type Station } from "../../shared/space";
import { WORLD_ID } from "../../shared/world";
import { decorItem, interiorBlockers, isInterior, starterInterior, type DecorOp, type InteriorDraft, type ShipInterior } from "../../shared/interior";
import { jukeboxRefusal, withMusic } from "../../shared/jukebox";
import type { MusicTrack } from "../../shared/audio-content";
import { decorOpOutcome, interiorOutcome, styleOutcome, styleRefusal, type InteriorOwnership } from "../../shared/ship-refit";
import { fullDefense, isWhole, type Defense } from "../../shared/fight";
import type { ActiveUpgrades } from "../../shared/protocol/ship";
import { finite, isRecord, shape, vector } from "../../shared/protocol/envelope";
import { capacityOf, shipStats } from "../../shared/ship-stats";
import { activeUpgrades } from "../../shared/ship-upgrades";
import { levelAt } from "../../shared/rules";
import { regionHolding, regionOf } from "../../shared/deep-space";

/** Where a ship that has never been out (or whose saved state is of another format) is: the hub zone's station's spread. */
export const homeStation = () => stationOfZone(SOL, WORLD_ID)!;
/** A ship's row, decoded. */
export interface ShipRecord {
  id: string;
  ownerId: string;
  ownerName: string;

  level: number;
  /** The painted ship flown now (a ShipHull id). */
  hull: string;
  /** The captain's active upgrades: the highest learned tier of each line, on whichever hull they fly. Derived, never stored. */
  upgrades: ActiveUpgrades;
  /** Where it is: its whole flight state, as it was left. */
  state: FlightState;
  /** The region whose core last held it: where Quick Warp takes it back from deep space. */
  region: string;
  /** Current Shields in points, bounded by the captain's derived capacity. */
  defense: Defense;
  /** The ship's entire room library, including stored instances, and every piece placed, stored rooms' too. */
  interior: ShipInterior;
  /** Where aboard its owner last left it by transporter, which is where they come back aboard: the helm, or the cabin's pad. */
  leftFrom: "HELM" | "CABIN";
}
interface ShipRow {
  id: string; owner_id: string; name: string; xp: number; hull: string;
  state: string; defense: string | null; left_from: string;
}

/** A ship at home: stopped on the orbital brake at a fresh server-random point of its home station's spread. */
export function homeState(next: () => number = Math.random): FlightState {
  return harbourState(homeStation(), next);
}
/** A ship at home, and the region home is in. */
function atHome(): Pick<ShipRecord, "state" | "region"> {
  const state = homeState();
  return { state, region: regionOf(SOL, state.position).id };
}
/** A fresh collision-clear placement at a station, for a tow or a beam-up to a ship left elsewhere, independent of player or ship identity. */
export function harbourState(station: Station, next: () => number = Math.random): FlightState {
  const pose = spreadPose(station, next);
  return restingState(pose.position, pose.orientation);
}

const STATE_FIELDS = Object.keys(restingState([0, 0, 0], [0, 0, 0, 1]));

function persistedJson(raw: string, context: string): unknown {
  try { return JSON.parse(raw); }
  catch (cause) { throw new Error(`Invalid persisted ${context}: malformed JSON`, { cause }); }
}
function isFlightState(value: unknown): value is FlightState {
  return isRecord(value) && shape(value, STATE_FIELDS)
    && vector(value.position, 3, Infinity) && vector(value.velocity, 3, Infinity)
    && vector(value.drift, 3, Infinity) && vector(value.orientation, 4, Infinity) && vector(value.spin, 3, Infinity)
    && finite(value.throttle) && finite(value.stun);
}

function decode(db: SqlDatabase, row: ShipRow): ShipRecord {
  const level = levelAt(row.xp);
  const saved = persistedJson(row.state, `ship ${row.id} state`);
  if (!isRecord(saved) || !shape(saved, ["layoutKey", "state", "region"]) || typeof saved.layoutKey !== "string"
    || saved.layoutKey.length === 0 || !isRecord(saved.state))
    throw new Error(`Invalid persisted ship ${row.id} state`);
  let state: FlightState, region: string;
  // A ship saved under another layout of the system restarts within the safe home spread: an edit to the system may
  // have put something where it lay. Corruption under the current layout never becomes a fresh state.
  if (saved.layoutKey === LAYOUT_KEY) {
    const kept = saved.region;
    if (!isFlightState(saved.state) || typeof kept !== "string" || !SOL.bodies.some(body => body.id === kept))
      throw new Error(`Invalid persisted ship ${row.id} state`);
    state = saved.state;
    region = kept;
  } else ({ state, region } = atHome());
  const upgrades = upgradesOf(db, row.owner_id), stored = interiorOf(db, row.id), interior = settledInterior(stored, capacityOf(upgrades));
  if (interior !== stored) saveInterior(db, row.id, interior);
  const max = shipStats({ hull: row.hull, upgrades, level }).defense;
  const kept = row.defense === null ? null : persistedJson(row.defense, `ship ${row.id} defense`);
  let defense: Defense;
  if (kept === null) defense = fullDefense(max);
  else {
    if (!isRecord(kept) || !finite(kept.shields)) throw new Error(`Invalid persisted ship ${row.id} defense`);
    defense = { shields: Math.max(0, Math.min(max.shields, kept.shields)) };
  }
  if (row.left_from !== "HELM" && row.left_from !== "CABIN") throw new Error(`Invalid persisted ship ${row.id} left_from`);
  return {
    id: row.id, ownerId: row.owner_id, ownerName: row.name, level, hull: row.hull,
    upgrades, state, region, defense, interior, leftFrom: row.left_from,
  };
}

/** The ship's room library and its committed layout, or the starter interior of a ship that has none saved. */
export function interiorOf(db: SqlDatabase, shipId: string): ShipInterior {
  const row = db.query<{ interior: string }, [string]>("SELECT interior FROM ship_assemblies WHERE ship_id = ?").get(shipId);
  if (!row) return starterInterior();
  const interior = persistedJson(row.interior, `ship ${shipId} interior`);
  if (!isInterior(interior)) throw new Error(`Invalid persisted ship ${shipId} interior`);
  return interior;
}

/**
 * A saved interior under today's content: a piece a content change left breaking a rule (a footprint grown, a room's
 * doorway moved) goes back to the bar, which costs nothing since every owned piece places any number of times; an
 * interior still broken after that (its helm, transporter or rooms) restarts as the starter's, keeping every room it
 * owns in its library. The interior itself when nothing breaks.
 */
function settledInterior(interior: ShipInterior, capacity: number): ShipInterior {
  let settled = interior;
  for (;;) {
    const blockers = interiorBlockers(settled, { capacity });
    if (!blockers.length) return settled;
    const loose = new Set(blockers.flatMap(b => b.placements).filter(id => {
      const role = decorItem(settled.placements.find(p => p.id === id)?.item ?? "")?.role;
      return role !== "HELM" && role !== "TRANSPORTER";
    }));
    if (!loose.size) break;
    settled = { ...settled, placements: settled.placements.filter(p => !loose.has(p.id) && !(p.on !== undefined && loose.has(p.on))) };
  }
  const starter = starterInterior(), held = new Set(starter.rooms.map(r => r.design));
  return { ...starter, rooms: [...starter.rooms, ...interior.rooms.filter(r => !held.has(r.design)).map(r => ({ design: r.design, placement: null }))] };
}

/** The captain's upgrades: the highest learned tier of each kind among their saved UPGRADE unlocks. */
export function upgradesOf(db: SqlDatabase, ownerId: string): ActiveUpgrades {
  return activeUpgrades(new Set(db.query<{ key: string }, [string]>(
    "SELECT key FROM character_flags WHERE character_id = ? AND scope = '' AND kind = 'UPGRADE'").all(ownerId).map(row => row.key)));
}

/** Saves a ship's interior: its rooms, lighting and placed pieces, one row. */
function saveInterior(db: SqlDatabase, shipId: string, interior: ShipInterior) {
  db.query("INSERT OR REPLACE INTO ship_assemblies (ship_id, interior) VALUES (?,?)").run(shipId, JSON.stringify(interior));
}
/**
 * The plan applied: rooms and lighting, judged by shared/ship-refit.ts (the client judges the same at the press); the
 * ship keeps its placements, its fixtures following the helm. Returns the interior saved.
 */
export function applyInterior(db: SqlDatabase, ship: ShipRecord, draft: InteriorDraft, owns: InteriorOwnership): ShipInterior {
  const outcome = interiorOutcome(ship, draft, owns);
  if ("refusal" in outcome) throw new Error(outcome.refusal);
  saveInterior(db, ship.id, outcome.interior);
  return outcome.interior;
}
/** The jukebox's track (null: the area's music), refused without a placed jukebox or for a track not collected. */
export function applyMusic(db: SqlDatabase, ship: ShipRecord, track: MusicTrack | null, collected: ReadonlySet<MusicTrack>): void {
  const refusal = jukeboxRefusal(ship.interior, track, collected);
  if (refusal) throw new Error(refusal);
  saveInterior(db, ship.id, withMusic(ship.interior, track));
}
/** One piece placed, moved or taken away, refused with the rule it breaks (its blocker code). Returns the interior saved. */
export function applyDecorOp(db: SqlDatabase, ship: ShipRecord, op: DecorOp, owns: ReadonlySet<string>): ShipInterior {
  const outcome = decorOpOutcome(ship.interior, op, { owns });
  if ("refusal" in outcome) throw new Error(outcome.refusal.code);
  saveInterior(db, ship.id, outcome.interior);
  return outcome.interior;
}
/** A room furnished in one of its styles: one asking for a piece the captain lacks is refused. */
export function applyStyle(db: SqlDatabase, ship: ShipRecord, room: string, style: string, owns: ReadonlySet<string>): void {
  const refusal = styleRefusal(ship.interior, room, style, { decor: owns });
  if (refusal) throw new Error(refusal);
  saveInterior(db, ship.id, styleOutcome(ship.interior, room, style, { decor: owns }));
}

/** The ship a character owns, or null. */
export function shipOf(db: SqlDatabase, characterId: string): ShipRecord | null {
  const row = db.query<ShipRow, [string]>("SELECT ships.*, characters.name, characters.xp FROM ships JOIN characters ON characters.id = ships.owner_id WHERE ships.owner_id = ?").get(characterId);
  return row ? decode(db, row) : null;
}
export function shipById(db: SqlDatabase, shipId: string): ShipRecord | null {
  const row = db.query<ShipRow, [string]>("SELECT ships.*, characters.name, characters.xp FROM ships JOIN characters ON characters.id = ships.owner_id WHERE ships.id = ?").get(shipId);
  return row ? decode(db, row) : null;
}

/**
 * Creates the captain's one ship, at rest beside Faraday at its own point of the station's spread (homeState), with
 * everything owning it yields: the starter ship, helm and helm and room designs.
 * Idempotent: an owner keeps their one ship. Returns its id.
 */
export function grantShip(db: SqlDatabase, characterId: string, hullId = STARTER_HULL): string {
  const existing = shipOf(db, characterId);
  if (existing) return existing.id;
  const hull = CONTENT.ships[hullId];
  if (!hull) throw new Error(`no hull ${hullId}`);
  const id = `ship-${crypto.randomUUID()}`;
  db.transaction(() => {
    db.query("INSERT INTO ships (id, owner_id, hull, state) VALUES (?,?,?,?)")
      .run(id, characterId, hull.id, savedState(atHome()));
    db.query("INSERT INTO ship_assemblies (ship_id, interior) VALUES (?,?)").run(id, JSON.stringify(starterInterior()));
    const now = Date.now();
    for (const [category, kind, key] of [["ships", "HULL", hull.id],
      ["interiors", "ROOM", STARTER_HELM], ["interiors", "ROOM", STARTER_ROOM]] as const) {
      db.query("INSERT OR IGNORE INTO character_acquisitions (character_id, category, entry_id, earned_at) VALUES (?,?,?,?)")
        .run(characterId, category, key, now);
      db.query("INSERT OR IGNORE INTO character_flags (character_id, scope, kind, key) VALUES (?, '', ?, ?)").run(characterId, kind, key);
    }
  })();
  return id;
}

/** Saves the painted ship a ship flies. */
export function setExterior(db: SqlDatabase, shipId: string, hullId: string) {
  db.query("UPDATE ships SET hull = ? WHERE id = ?").run(hullId, shipId);
}

/** Saves where a ship is (its whole state and region), its defence and where its owner left it from; not again when the row already holds them. */
export function saveShip(db: SqlDatabase, ship: Pick<ShipRecord, "id" | "hull" | "upgrades" | "level" | "state" | "region" | "defense" | "leftFrom">) {
  const defense = isWhole(ship.defense, shipStats(ship).defense) ? null : JSON.stringify(ship.defense);
  db.query("UPDATE ships SET state = ?1, defense = ?2, left_from = ?4 WHERE id = ?3 AND (state IS NOT ?1 OR defense IS NOT ?2 OR left_from IS NOT ?4)")
    .run(savedState(ship), defense, ship.id, ship.leftFrom);
}
/** A ship's saved place: a ship placed in a region's core (a beam-up, a tow) is in that region, whatever it last left. */
function savedState(ship: Pick<ShipRecord, "state" | "region">): string {
  return JSON.stringify({ layoutKey: LAYOUT_KEY, state: ship.state, region: regionHolding(SOL, ship.state.position) ?? ship.region });
}
/** A destroyed ship as saved: its hull's pose, its expiry and the loot round it. */
export interface WreckRecord {
  expiresWall: number; remains: string; position: Vec3; orientation: Quat; salvage: string[]; shares: (string[] | null)[];
}
export function saveWreck(db: SqlDatabase, shipId: string, wreck: WreckRecord) {
  db.query("INSERT OR REPLACE INTO ship_wrecks (ship_id, expires_wall, remains, pose, salvage, shares) VALUES (?,?,?,?,?,?)")
    .run(shipId, wreck.expiresWall, wreck.remains, JSON.stringify({ position: wreck.position, orientation: wreck.orientation }),
      JSON.stringify(wreck.salvage), JSON.stringify(wreck.shares));
}
export function wreckOf(db: SqlDatabase, shipId: string): WreckRecord | null {
  const row = db.query<{ expires_wall: number; remains: string; pose: string; salvage: string; shares: string | null }, [string]>(
    "SELECT expires_wall, remains, pose, salvage, shares FROM ship_wrecks WHERE ship_id = ?").get(shipId);
  if (!row) return null;
  const pose = JSON.parse(row.pose) as { position: Vec3; orientation: Quat };
  return { expiresWall: row.expires_wall, remains: row.remains, ...pose, salvage: JSON.parse(row.salvage),
    shares: JSON.parse(row.shares!) };
}
export function deleteWreck(db: SqlDatabase, shipId: string) {
  db.query("DELETE FROM ship_wrecks WHERE ship_id = ?").run(shipId);
}
