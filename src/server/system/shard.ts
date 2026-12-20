// The system shard: live ships while their owners are aboard, saved whole when they leave;
// their unoccupied exteriors linger briefly in open space without flight, collision or interaction.
// each ship's cabin a frame where players walk and take the helm, with its decor and its pet; normal flight is
// stepped from held inputs on the pilot's send timeline, with bounded prediction on the pilot's client;
// the guns and mining (gunnery.ts, mining.ts), the holds and sharing what a group scoops; fight (enemies.ts: enemies, their
// bolts; here the ships' Shields, death, and the loot a death leaves floating); committed Warp;
// discoveries; beam points and `beam_down`; recall arrivals; the window feed; the flight sandbox's dev ops.
import { cabinEmoteRefusal } from "../../shared/emote-rules";
import { encodeMessage, type CommandResult } from "../../shared/protocol/envelope";
import type { Arrival, Destination, Entity, EntityLeaveReason, NavigationBlock, ServerEvents, ShipVisitState } from "../../shared/protocol/entities";
import { LOCAL_RANGE, quatYaw, shardKey, type ShardAddress } from "../../shared/protocol/entities";
import type { AbilitySlotView, ShipActivity, ShipStateEvent, SpaceSession, ShipLook } from "../../shared/protocol/space";
import { shipStateDelta, SPACE_COMMANDS } from "../../shared/protocol/space";
import { courseGates, gateCrossing, raceGates, SOL_RACES } from "../../shared/race";
import { REACH } from "../../shared/reach";
import { objectiveOpen, starterWanted, wantsRock, type QuestEvent } from "../../shared/quests";
import { CONTENT, type Guns, type ShipDefense } from "../../shared/content";
import { defenseView, fullDefense, regen, soak, SOL_SPAWNS, type Defense } from "../../shared/fight";
import { deepSpaceDamage, inFatigueSpace, nearestCore, regionOf, SOL_REGION_EDGES } from "../../shared/deep-space";
import { abilityBar, GUNNERY, rockSolidAt } from "../../shared/gunnery";
import { hullBound, hullReach } from "../../shared/enemy-hull";
import { helmAbilityRefusal, helmLeaveRefusal, helmRefusal, helmTakeRefusal } from "../../shared/helm-press";
import { dockedAt, shipStopped } from "../../shared/dock";
import { armoredHit, moduleEffect, shipStats, shipUtility } from "../../shared/ship-stats";
import { SHIP_ABILITIES, shipAbilityCooldownMs, shipAbilityRange } from "../../shared/ship-abilities";
import { toldToParty } from "../../shared/loot";
import { MINE, rockSolid, SOL_MINEABLES, type Mineable } from "../../shared/mining";
import {
  clearFlightOverlap, collisionShields, distance, forwardOf, IDLE_INPUT, restingState, scale,
  speedOf, add, type FlightInput, type FlightState, type FlightStats, type FlightWorld, type Quat, type Vec3,
} from "../../shared/flight";
import { cabinWalkable } from "../../shared/cabin-walk";
import {
  cabinFrame, cabinOf, cabinWorld, discoveriesAt, nearestStation, SOL, SPACE_FRAME,
  stationOfZone, stepShip, systemWorld, type StarSystem, type Station,
} from "../../shared/space";
import { withinBoundary } from "../../shared/space-boundary";
import { cleanFlightUpdate, FLIGHT_CONTROL } from "../../shared/pilot";
import { flightPathState, warpRide, type FlightPathRide } from "../../shared/flight-path";
import { noRideRoll } from "../../shared/ride-roll";
import { FlightGuard, TRAVEL_LIMIT } from "./flight-guard";
import { quickWarpHome, quickWarpRefusal, warpFlightRefusal } from "../../shared/warp";
import { interiorLayout } from "../../shared/interior";
import type { CommandMeta, LeaveReason, ShardEnv, ShipBoardingRequest } from "../shard/api";
import { regionShard, spaceShard } from "../shard/addresses";
import { ShardBase, type Placement, type Player } from "../shard/base";
import { friendOf, saveLocation, type CharacterRecord } from "../shard/store";
import { Characters, zonePads, type Character } from "../character";
import { ANALYTICS, fraction } from "../analytics/events";
import { Trades } from "../character/trade";
import { QuestShares } from "../character/sharing";
import { CharacterPanels } from "../character/panels";
import { hearMusic } from "../character/music";
import { musicArea } from "../../shared/music";
import { countItem, packed } from "../../shared/loadout";
import { aboardRefusal, endBuff, expireBuffs } from "../../shared/item-use";
import { addItems, appearanceOf, slotsOf } from "../character/character";
import { counting, ringsDue, wanted } from "../character/quests";
import {
  deleteWreck, harbourState, saveShip, saveWreck, shipById, shipOf, wreckOf, type ShipRecord, type WreckRecord,
} from "./ships";
import { unlockedPads } from "../../shared/pads";
import { GunState, type GunTarget, type Shot } from "./gunnery";
import { Mining } from "./mining";
import { Enemies, type BoltHit, type Enemy, type FightShip } from "./enemies";
import { Cabins } from "./cabins";
import { Exterior, SPACE_RANGE } from "./exterior";
import { Races } from "./race";
import { Arcade } from "./arcade";
import { cabinetInReach } from "../../shared/arcade";
import type { PayDirtKeys } from "../../shared/paydirt";
import { jukeboxInReach } from "../../shared/jukebox";
import { seatOfKey, type SeatSpot } from "../../shared/seating";
import { isSalvage } from "../../shared/inventory";
import { REMAINS } from "../../shared/remains";
import { derelict, emptied, type Derelict } from "./derelict";
import { findPool } from "../../shared/work";
import { liveRefitRefusal } from "../../shared/ship-refit";
import { customizeShip, shipCustomizationView } from "../ship-customization";
import { TRADE } from "../../shared/refusals";
import { systemDevOps } from "./dev";
import { SystemSandbox } from "./sandbox";

/** Where a guest's ship comes out beside the host's on leaving (m between their hulls' edges). */
const BESIDE_GAP = 40;
/** A ship whose handoff to its region's shard was refused (that shard down) is offered again this often (ms). */
const HANDOFF_RETRY_MS = 5000;
/** A pilot flying through floating loot their full bags can't take hears "Bags full" at most this often. */
const BAGS_FULL_WARN_MS = 5000;
/**
 * A pilot who has reported nothing for this long (ms) flies nothing: a hidden tab, a stalled client or a lost connection.
 * Reports run at 20 Hz while the helm draws. A shorter stall is the pilot's, its burst of reports taken whole when it ends
 * (FlightGuard); past this the shard flies the ship on in a context of its own, so a report sent before that is dropped.
 */
const PILOT_SILENT_MS = TRAVEL_LIMIT.stallSeconds * 1000;
/** A ship of `hull` at rest beside `host`, off its flank (level with the system's plane), facing as it does. */
function besideState(host: Pick<ShipRecord, "hull" | "state">, hull: string): FlightState {
  const forward = forwardOf(host.state.orientation), flat = Math.hypot(forward[0], forward[2]);
  const side: Vec3 = flat > 1e-3 ? [forward[2] / flat, 0, -forward[0] / flat] : [1, 0, 0];
  const gap = CONTENT.ships[host.hull]!.radius + CONTENT.ships[hull]!.radius + BESIDE_GAP;
  return restingState(add(host.state.position, scale(side, gap)), host.state.orientation);
}
/** A player ship's hull, paint and owner. Visible freight belongs to civilian traffic. */
export const shipLook = (ship: Pick<ShipRecord, "hull" | "ownerId" | "ownerName">): ShipLook => ({
  hull: ship.hull, ownerId: ship.ownerId, ownerName: ship.ownerName, cargo: null,
});
/** Shields in whole points for the crew (rounded up: any remaining buffer never reads 0). */
const defensePoints = (d: Defense): Defense => ({ shields: Math.ceil(d.shields) });

/** A ship the shard holds: its record, live flight, and who is aboard. */
interface Ship extends ShipRecord {
  stats: FlightStats;
  gunStats: Guns;
  maxDefense: ShipDefense;
  entity: Entity;
  pilotId: string | null;
  /** Authoritative Warp travel keeps its route whatever the pilot does; only roll is theirs, as `rideRoll` (shared/ride-roll.ts). */
  flightPath: FlightPathRide | null;
  rideRoll: FlightState;
  /** Placements, refused reports and committed-travel transitions invalidate earlier reports. */
  context: number;
  /** This context began by refusing the pilot's report: their client eases back onto the shard's state. */
  corrected: boolean;
  /** The latest report taken, and the controls it was flown under. */
  seq: number;
  input: FlightInput;
  /** What the hull's speed and turn rates still allow its pilot to report. */
  guard: FlightGuard;
  impact: number;
  /** Everyone aboard: in its cabin or at its helm. */
  crew: Set<SystemPlayer>;
  /** The last `ship_state` its crew got, as state, context, pilot and impact: an unchanged one is not sent again. */
  sentState: string;
  /** Its guns' auto, the shots in flight and its abilities' cooldowns. */
  guns: GunState;
  /** Where it was, and when (server ms), as last checked at the end of a tick or placed: a scoop, a ring and a race take what the ship passed through since. */
  from: Vec3;
  fromAt: number;
  /** When authoritative simulation or placement last advanced the state, server ms. */
  stateAt: number;
  /** When its pilot last reported, or this context began (server ms). */
  reportedAt: number;
  /** Its pilot fell silent past PILOT_SILENT_MS: the shard flies it as nobody's until they report in its new context. */
  silent: boolean;
  /** Its defence as last published on its entity, and as its crew last got it. */
  shownDefense: string;
  sentDefense: string;
  /** Found outside this shard's region: the shard its captain was handed to, and when (server ms); null when home. */
  handoff: ShardAddress | null;
  handoffAt: number;
  /** Destroyed: frozen and dark with the crew aboard until it is towed home (`tow`); null while it flies. */
  derelict: Derelict | null;
  /** Its Bulkhead while one runs: the share of every enemy hit it takes, until server ms `until`. */
  bulkhead: { kept: number; until: number } | null;
  /** A Barrier on it while one holds: the damage it still absorbs, until server ms `until`. */
  barrier: { points: number; until: number } | null;
}
interface SystemPlayer extends Player {
  character: Character;
  /** The ship this player is aboard (in its cabin or at its helm), null when none. */
  shipId: string | null;
  /** Last complete owner state actually sent to this recipient, including its session baseline. */
  sentShipState: ShipStateEvent | null;
  /** When this pilot last heard `bags_full` (BAGS_FULL_WARN_MS). */
  bagsFullAt: number;
}

/** The customization ops worked aboard (a piece moved, the jukebox's track): only in the captain's own cabin. */
const PIECE_OPS: ReadonlySet<string> = new Set(["interior_place", "interior_move", "interior_remove", "interior_music"]);

export class SystemShard extends ShardBase<SystemPlayer> {
  readonly system: StarSystem = SOL;
  /** The warp region this shard holds (its address's): its enemies, rocks, races and stations; a ship found outside it moves on. */
  readonly region: string;
  /** The live dice space work's finds roll (a test replaces it). */
  random: () => number = Math.random;
  readonly ships = new Map<string, Ship>();
  readonly mining: Mining;
  readonly enemies: Enemies;
  /** Unoccupied derelicts, including ships whose crew towed home early, by entity id. */
  readonly wrecks = new Map<string, { entity: Entity; derelict: Derelict }>();
  /** The wreck entity each destroyed ship its captain left behind lies as, by ship id: the captain returns to it. */
  private readonly derelictWrecks = new Map<string, string>();
  readonly races: Races;
  /** The flight world: Sol's solids but the rocks broken now. */
  private readonly world: FlightWorld;
  /** Reused crowd positions: one per independently flown ship, never its passengers. */
  private readonly respawnCrowd: Vec3[] = [];
  readonly cabins: Cabins;
  readonly exterior: Exterior;
  private readonly characters: Characters;
  private readonly trades: Trades<SystemPlayer>;
  private readonly shares: QuestShares<SystemPlayer>;
  private readonly panels: CharacterPanels<SystemPlayer>;
  private readonly arcade: Arcade;
  /** Allocated only for a development shard; normal simulation only reads its optional overrides. */
  private readonly sandbox?: SystemSandbox;
  private readonly visits = new Map<string, ShipVisitState>();
  /** When every captain's position is next sampled for analytics. */
  private sampleAt = 0;

  constructor(env: ShardEnv) {
    super(env, SPACE_COMMANDS);
    if (env.address.id !== SOL.id || !SOL.bodies.some(body => body.id === env.address.region))
      throw new Error(`${shardKey(env.address)}: a system shard holds one Sol warp region`);
    const region = this.region = env.address.region!;
    this.cabins = new Cabins({
      frames: this.frames, players: this.players, ship: id => this.ship(id),
      pilot: id => this.players.get(this.ship(id)?.pilotId ?? "") ?? null,
      now: () => env.now(), random: () => this.random(),
      addFrame: spec => { this.addFrame(spec); }, removeFrame: id => this.removeFrame(id),
      spawn: (entity, frameId) => this.spawn(entity, frameId),
      despawn: id => this.despawn(id, "EXPIRED"), publish: entity => this.publish(entity),
    });
    const here = (position: readonly number[]) => regionOf(this.system, position).id === region;
    this.characters = new Characters({
      db: env.db, send: (id, op, d) => env.send(id, op, d), now: () => env.now(), wallNow: env.wallNow, record: event => env.record(event),
      scope: `SYSTEM:${env.address.id}`,

      levelled: c => {
        this.send(c.id, "level_up", { sourceId: c.id, level: c.level });
        const player = this.players.get(c.id), ship = this.ship(player?.shipId ?? null);
        if (ship?.ownerId === c.id) this.levelShip(ship, c.level, !ship.derelict);
      },
      upgradesLearned: c => {
        const shipId = shipOf(env.db, c.id)!.id;
        if (this.ships.has(shipId)) this.refit(shipId);
      },
      questsSent: c => env.publish("party_quests", { id: c.id, quests: [...c.quests.keys()] }),
    });
    this.trades = new Trades({
      db: env.db, characters: this.characters, players: this.players, character: p => p.character,
      now: env.now, send: (id, op, d) => this.send(id, op, d),
      unavailable: p => {
        const ship = this.ship(p.shipId);
        if (!ship || p.frame.scene !== "INTERIOR" || p.frame.id !== cabinFrame(ship.id)) return TRADE.NEEDS_CABIN;
        return this.inCombat(ship) ? TRADE.IN_COMBAT : null;
      },
      changed: p => {
        this.characters.derive(p.character);
        this.characters.flush(p.character);
      },
    });
    // Presence aboard is the ships' own: crew of one ship are always near each other.
    this.shares = new QuestShares({
      db: env.db, characters: this.characters, players: this.players, character: p => p.character, party: id => env.party(id),
      near: (a, b) => {
        const one = this.ship(a.shipId), other = this.ship(b.shipId);
        return !!one && !!other && withinBoundary(one.state.position, other.state.position, 0, LOCAL_RANGE.space);
      },
      busy: p => this.trades.busy(p.id),
      inCombat: p => { const ship = this.ship(p.shipId); return !!ship && this.inCombat(ship); },
      now: env.now, send: (id, op, d) => this.send(id, op, d),
      changed: p => {
        this.characters.derive(p.character);
        this.characters.flush(p.character);
      },
    });
    this.panels = new CharacterPanels({
      characters: this.characters, character: p => p.character,
      changed: player => {
        this.characters.flush(player.character);
        Object.assign(player.entity, appearanceOf(player.character));
        this.publish(player.entity);
      },
    });
    this.arcade = new Arcade({ db: env.db, characters: this.characters, now: () => env.now(), wallNow: env.wallNow });
    this.addFrame({ id: SPACE_FRAME, scene: "HELM", collision: null, range: SPACE_RANGE });
    this.mining = new Mining({
      now: () => env.now(),
      spawn: entity => this.spawn(entity, SPACE_FRAME),
      despawn: id => this.despawn(id, "EXPIRED"),
      party: id => env.party(id),
      pilots: (tapper, at) => this.pilotsAt(tapper, at),
    }, new Map([...SOL_MINEABLES].filter(([, rock]) => here(rock.rock.position))));
    this.exterior = new Exterior({
      system: this.system, region, players: this.players, ships: this.ships, frames: this.frames, mining: this.mining,
      now: () => env.now(), send: (id, op, d) => env.send(id, op, d), feed: (topic, d) => env.publish(topic, d),
      dockOf: id => { const ship = this.ship(id); return ship ? this.dockOf(ship) : null; },
      seenBy: (entity, id) => this.seenBy(entity, id), sees: (entity, id) => this.sees(entity, id), ref: id => this.ref(id),
      publish: (entity, placed) => this.publish(entity, placed), despawn: (id, reason) => this.despawn(id, reason),
    });
    this.world = systemWorld(this.system, this.mining.broken);
    this.enemies = new Enemies({
      now: () => env.now(),
      spawn: entity => this.spawn(entity, SPACE_FRAME),
      despawn: id => this.despawn(id, "EXPIRED"),
      publish: entity => this.publish(entity),
      party: id => env.party(id),
    }, this.system, this.world, SOL_SPAWNS.filter(spawn => here(spawn.position)));
    this.races = new Races({
      db: env.db,
      send: (id, op, d) => env.send(id, op, d),
      // Flushed with the finish (`finished`).
      credit: (characterId, credits, raceId) => {
        const player = this.players.get(characterId);
        if (player) this.characters.addCredits(player.character, credits, "RACE", raceId);
      },
      xp: (characterId, amount) => {
        const player = this.players.get(characterId);
        if (!player) return 0;
        const before = player.character.xp;
        this.characters.awardXp(player.character, amount, "WORK", "RACE");
        return player.character.xp - before;
      },
      witnesses: characterId => this.wingmatesNear(characterId),
      finished: (characterId, raceId, ms) => {
        const player = this.players.get(characterId);
        if (!player) return;
        this.characters.record(player.character, "race", { race: raceId, ms });
        this.questEvent(player, { kind: "GO", activity: "RACE", target: raceId, place: { kind: "SPACE", target: raceId } });
        this.characters.flush(player.character);
      },
    }, new Map([...SOL_RACES].filter(([, race]) => here(raceGates(race, this.system)[0]!.position))), this.system);
    if (env.dev) {
      const sandbox = this.sandbox = new SystemSandbox();
      this.devTable = { ...this.devTable, ...systemDevOps<SystemPlayer, Ship>({
        system: this.system, characters: this.characters, mining: this.mining, arcade: this.arcade, enemies: this.enemies,
        races: this.races, sandbox, now: () => env.now(), online: () => [...this.players.values()].map(player => player.character),
        ship: id => this.ship(id),
        pilot: player => this.pilotOf(player),
        moveShip: (ship, state) => {
          ship.state = state;
          this.publishShip(ship);
          this.mirrorPilot(ship);
          this.placed(ship);
        },
        stopShip: ship => this.stopShip(ship),
        homeShip: ship => {
          ship.state = harbourState(nearestStation(this.system, ship.state.position), this.random);
          this.stopShip(ship);
          this.publishShip(ship);
          this.mirrorPilot(ship);
        },
        takeHelm: player => { this.takeHelm(player, true); },
        forcePet: (player, state, at) => {
          const pet = this.cabins.nearest(player);
          if (!pet) throw new Error("no pet in this cabin");
          pet.force(state, env.now(), { id: player.id, position: player.entity.motion.position }, at);
          this.publish(pet.entity);
          return pet;
        },
        stand: (player, [x, z], yaw) => {
          const ship = this.ship(player.shipId);
          if (!ship || player.frame.id !== cabinFrame(ship.id)) throw new Error("not aboard your ship");
          const cabin = cabinOf(ship.interior);
          if (!cabinWalkable(cabin, x, z)) throw new Error(`${x}, ${z} is not clear deck`);
          this.place(player, { frameId: cabinFrame(ship.id), position: [x, cabin.floor, z], yaw }, "DEV");
          return player.entity.motion.position;
        },
        refreshStats: () => this.refreshStats(),
        breakRock: (player, rock) => {
          // Broken as this pilot's shot would: a set for each pilot of their party near it.
          const { pilots, hitters } = this.mining.damage(rock.rock.id, rock.health, player.id)!;
          this.sendRockTaps();
          this.rockBroken(rock, pilots, hitters);
        },
        setDefense: (ship, shields) => {
          ship.defense.shields = Math.min(ship.maxDefense.shields, shields);
          this.defenseChanged(ship);
          if (ship.defense.shields <= 0) this.destroyed(ship);
        },
        killEnemy: (player, enemy, loaded) => {
          // Killed as this pilot's guns would: their tap, their credit.
          enemy.tapper ??= player.id;
          enemy.attackers.add(player.id);
          this.enemies.kill(enemy);
          this.killed(player, enemy, loaded);
        },
      }) };
    }
  }

  // ------------------------------------------------------------------------------------------------ ships

  private addShip(record: ShipRecord): Ship {
    const now = this.env.now(), derived = shipStats(record, this.sandbox?.overrides);
    const view = defenseView(record.defense, derived.defense);
    const ship: Ship = {
      // A whole number (the clock is fractional), new each time a ship comes out, so a client never mistakes an old one.
      ...record, stats: derived.flight, gunStats: derived.guns, maxDefense: derived.defense, pilotId: null, context: Math.floor(now), corrected: false,
      seq: 0, input: IDLE_INPUT, guard: new FlightGuard(now),
      impact: 0, flightPath: null, rideRoll: noRideRoll(),
      crew: new Set(), sentState: "", guns: new GunState(),
      from: [...record.state.position], fromAt: now, stateAt: now, reportedAt: now, silent: false,
      handoff: null, handoffAt: -Infinity, derelict: null, bulkhead: null, barrier: null,
      shownDefense: encodeMessage(view), sentDefense: encodeMessage({ ...defensePoints(record.defense), maxShields: derived.defense.shields }),
      entity: {
        id: record.id, kind: "SHIP", name: record.ownerName, level: record.level, asOf: now,
        motion: {
          position: [...record.state.position], velocity: [...record.state.velocity], orientation: [...record.state.orientation],
          acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "AIRBORNE",
        },
        ship: shipLook(record),
        activity: "IDLE",
        lingering: false,
        defense: view,
      },
    };
    ship.entity.activity = this.activityOf(ship);
    this.exterior.lingeringShips.delete(ship.id);
    this.ships.set(ship.id, ship);
    this.spawn(ship.entity, SPACE_FRAME);
    this.env.publish("ship_active", { shipId: ship.id });
    this.exterior.changed();
    return ship;
  }
  private ownerAboard(ship: Ship): boolean {
    for (const player of ship.crew) if (player.id === ship.ownerId) return true;
    return false;
  }
  /**
   * A ship is live only while its owner is aboard. Once they leave, its guests go home and it is stopped and saved.
   * Its exterior stays briefly, without simulation or interaction; reactivation replaces it under the same identity.
   * Handed to another region's shard (`carry`), its guests go with it, aboard again there behind their captain.
   */
  private putAway(ship: Ship, carry: ShardAddress | null = null) {
    if (this.ships.get(ship.id) !== ship || this.ownerAboard(ship)) return;
    // Wrecks already retain their exterior through towing; never leave a second recovered hull.
    const linger = !carry && !ship.derelict;
    // A captain's leaving waits for a committed Warp's arrival (lingerHeld); a ship put away mid-ride anyway finishes at
    // its destination, where its save has it. A destroyed hull stays where it lies, a wreck its captain comes back to.
    if (ship.flightPath && !carry) this.advanceFlightPath(ship, ship.flightPath.arrivesAt);
    if (ship.derelict) this.tow(ship, true);
    for (const guest of [...ship.crew]) {
      if (!carry) {
        this.sendHome(guest, ship);
        continue;
      }
      ship.crew.delete(guest);
      this.env.transfer(guest.id, carry, this.regionArrival(guest, ship));
    }
    if (!carry) this.stopShip(ship);
    this.saveTravelSafe(ship);
    this.enemies.forget(ship.id);
    this.ships.delete(ship.id);
    if (linger) this.exterior.linger(ship.entity);
    else this.despawn(ship.id, "DISCONNECTED");
    this.exterior.changed();
  }
  /** A ship is in combat while some enemy is fighting it. */
  private inCombat(ship: Ship): boolean {
    for (const enemy of this.enemies.enemies.values()) if (enemy.fight.has(ship.id)) return true;
    return false;
  }
  private ship(id: string | null): Ship | null {
    return id === null ? null : this.ships.get(id) ?? null;
  }
  private activityOf(ship: Ship): ShipActivity {
    if (ship.derelict) return "IDLE";
    if (ship.flightPath) return "FLIGHT_PATH";
    return shipStopped(speedOf(ship.state)) ? "IDLE" : "FLYING";
  }

  /** A stopped ship within a hub's docking zone, never a ship on a flight path. */
  private dockOf(ship: Ship): Station | null {
    return ship.flightPath ? null : dockedAt(this.system.stations, ship.state.position, speedOf(ship.state));
  }
  /** Docked, destroyed, unpiloted and automated-travel ships do not increase replenishment. */
  private respawnPositions(): readonly Vec3[] {
    const crowd = this.respawnCrowd;
    crowd.length = 0;
    for (const ship of this.ships.values())
      if (ship.pilotId !== null && !ship.flightPath && !ship.derelict && ship.defense.shields > 0 && !this.dockOf(ship))
        crowd.push(ship.state.position);
    return crowd;
  }
  /**
 * The captain's own ship. Its view (`ship_customize`, what the Ship window opens on) is given at any time. A change is
 * made only from a cabin or helm: live destruction and combat refuse it, and a guest aboard never touches the host's ship.
 */
  private customization(player: SystemPlayer, op: string, d: Record<string, unknown>): Partial<CommandResult> | void {
    if (op === "ship_customize") {
      this.send(player.id, "ship_customization", { ship: shipCustomizationView(this.env.db, player.character) });
      return;
    }
    if (player.frame.scene !== "INTERIOR" && player.frame.scene !== "HELM") throw new Error("NOT_ABOARD");
    const own = shipOf(this.env.db, player.id)!;
    // Pieces are placed by their owner standing in their own cabin, never from the helm or another captain's.
    if (PIECE_OPS.has(op) && player.frame.id !== cabinFrame(own.id)) throw new Error("NOT_ABOARD");
    // The jukebox is worked standing at one.
    if (op === "interior_music" && jukeboxInReach(own.interior, player.entity.motion.position, "SERVER") === null) throw new Error("OUT_OF_RANGE");
    // Never edit the saved row under a live ship without refitting its authoritative state.
    const live = this.ship(own.id);
    if (live) {
      if (player.frame.id !== cabinFrame(live.id) && (player.frame.scene !== "HELM" || live.pilotId !== player.id)) throw new Error("NOT_ABOARD");
      const blocked = liveRefitRefusal({ derelict: live.derelict, inCombat: this.inCombat(live) });
      if (blocked) throw new Error(blocked);
    }
    const result = customizeShip(this.env.db, player.character, op, d);
    if (live) this.refit(live.id);
    this.send(player.id, "ship_customization", { ship: shipCustomizationView(this.env.db, player.character) });
    return result;
  }
  /**
   * Warp (`anchorId`: the region whose planet is on the nose, `courseRegion`: the pilot's course's region, widening that planet's cone)
   * or Quick Warp (null: the arrival of the region the ship is in, or from deep space the one it left).
   */
  private startWarp(player: SystemPlayer, anchorId: string | null, courseRegion: string | null = null) {
    const ship = this.pilotOf(player);
    const now = this.env.now();
    const flight = { flightPath: !!ship.flightPath, inCombat: this.inCombat(ship), system: this.system, state: ship.state, stats: ship.stats };
    const refused = anchorId === null ? quickWarpRefusal(flight) : warpFlightRefusal(flight, anchorId, courseRegion);
    if (refused) throw new Error(refused);
    const home = quickWarpHome(this.system, ship.state.position, ship.region), destinationId = anchorId ?? home;
    // Warp goes round planets, stations and what lies by its ends, and passes the rest unseen; only a solid on the nose
    // too close to turn from knocks the ship out short of it, and flight meets it.
    let ride;
    try { ride = warpRide(this.system, ship.state, destinationId, ship.stats, this.world, anchorId === null ? "QUICK" : "AIMED"); }
    catch { throw new Error("WARP_UNAVAILABLE"); }
    this.beginFlightPath(ship, {
      kind: "WARP", route: ride.route, originId: home, destinationId,
      startedAt: now, arrivesAt: now + ride.seconds * 1000,
    });
  }
  private beginRace(player: SystemPlayer, raceId: string) {
    const ship = this.pilotOf(player);
    if (ship.ownerId !== player.id) throw new Error("NOT_YOUR_SHIP");
    if (ship.flightPath) throw new Error("IN_FLIGHT_PATH");
    if (this.races.run(player.id)?.raceId === raceId) throw new Error("ALREADY_RACING");
    if (this.inCombat(ship)) throw new Error("IN_COMBAT");
    const beacon = this.races.beaconOf(raceId);
    if (!beacon) throw new Error("NO_RACE");
    if (!withinBoundary(ship.state.position, beacon, 0, REACH.race.metres)) throw new Error("OUT_OF_RANGE");
    this.races.end(player.id, "INTERACTION");
    this.races.arm(player.id, raceId, this.env.now());
  }
  private beginFlightPath(ship: Ship, ride: FlightPathRide) {
    ship.flightPath = ride;
    ship.rideRoll = noRideRoll();
    ship.guns.stop();
    ship.guns.clear();
    this.enemies.forget(ship.id);
    if (ship.pilotId !== null) this.races.end(ship.pilotId, "FLIGHT_PATH");
    for (const crew of ship.crew) this.send(crew.id, "space_auto", { targetId: null });
    ship.state = flightPathState(ride, ride.startedAt, ship.rideRoll);
    ship.stateAt = ride.startedAt;
    this.saveTravelSafe(ship);
    this.publishShip(ship);
    this.mirrorPilot(ship);
    this.placed(ship);
  }
  /** Travel saves at its arrival, the pilot's roll on it, at rest; a derelict saves recovered at home. Neither mutates the live pose. */
  private saveTravelSafe(ship: Ship): FlightState {
    const state = ship.derelict ? harbourState(this.haven(ship.ownerId, ship.state.position), this.random)
      : ship.flightPath ? flightPathState(ship.flightPath, ship.flightPath.arrivesAt, { orientation: ship.rideRoll.orientation, spin: [0, 0, 0] }) : ship.state;
    saveShip(this.env.db, { id: ship.id, hull: ship.hull, level: ship.level, upgrades: ship.upgrades, defense: ship.derelict ? fullDefense(ship.maxDefense) : ship.defense, state, region: ship.region, leftFrom: ship.leftFrom });
    return state;
  }
  private advanceFlightPath(ship: Ship, now: number) {
    const ride = ship.flightPath!;
    ship.state = flightPathState(ride, now, ship.rideRoll);
    ship.stateAt = now;
    if (now >= ride.arrivesAt) {
      // The endpoint is still committed while changing regional authority. Advertising free flight here
      // enables inputs the leaving gateway cannot deliver, then the destination restores the arrival pose.
      if (this.ownerAboard(ship) && spaceShard(ship.state.position).region !== this.region) return;
      ship.flightPath = null;
      this.saveTravelSafe(ship);
      // Local arrival invalidates departure controls; regional arrival gets its context in the new shard.
      this.placed(ship);
    }
  }
  private stateEvent(ship: Ship): ShipStateEvent {
    return { shipId: ship.id, at: ship.stateAt, context: ship.context, corrected: ship.corrected, ack: ship.seq, input: ship.input,
      state: ship.state, pilotId: ship.pilotId, flightPath: ship.flightPath, impact: ship.impact,
      derelict: ship.derelict?.until ?? null, inCombat: this.inCombat(ship) };
  }
  /** Ordered transport deltas are relative only to this recipient's latest complete baseline. */
  private sendShipState(player: SystemPlayer, event: ShipStateEvent) {
    const previous = player.sentShipState;
    if (!previous || previous.shipId !== event.shipId || previous.context !== event.context)
      this.send(player.id, "ship_state", event);
    // A pilot flying free is told their report was taken, not handed their own state back.
    else this.send(player.id, "ship_state_delta", shipStateDelta(previous, event, event.pilotId === player.id && event.flightPath === null && event.derelict === null));
    player.sentShipState = event;
  }
  /** The crew's `ship_state`, when anything in it changed since they last got it. */
  private sendState(ship: Ship) {
    const sent = ship.crew.size ? JSON.stringify([ship.state, ship.context, ship.seq, ship.input, ship.pilotId, ship.flightPath, ship.impact, ship.derelict?.until, this.inCombat(ship)]) : "";
    if (sent === ship.sentState) return;
    ship.sentState = sent;
    const event = this.stateEvent(ship);
    for (const p of ship.crew) this.sendShipState(p, event);
  }
  /**
   * The shard moved the ship itself, or (`corrected`) refused its pilot's report and holds its own state: a new context,
   * which the pilot's client takes at once. A placement drops the controls; a refusal keeps them.
   */
  private placed(ship: Ship, corrected = false) {
    ship.context++;
    ship.corrected = corrected;
    ship.stateAt = ship.fromAt = ship.reportedAt = this.env.now();
    ship.silent = false;
    ship.from = [...ship.state.position];
    ship.seq = 0;
    if (!corrected) ship.input = IDLE_INPUT;
    ship.guard.reset(this.env.now());
    const event = this.stateEvent(ship);
    ship.sentState = "";
    for (const p of ship.crew) this.sendShipState(p, event);
  }
  private stopShip(ship: Ship) {
    ship.state.velocity = [0, 0, 0];
    ship.state.drift = [0, 0, 0];
    ship.state.spin = [0, 0, 0];
    ship.state.throttle = 0;
    this.placed(ship);
  }
  private pilotOf(player: SystemPlayer): Ship {
    const ship = this.ship(player.shipId);
    if (!ship || ship.pilotId !== player.id) throw new Error("NOT_AT_HELM");
    const dark = helmRefusal(!!ship.derelict);
    if (dark) throw new Error(dark);
    return ship;
  }
  private refreshStats() {
    for (const ship of this.ships.values()) {
      ship.stats = shipStats(ship, this.sandbox?.overrides).flight;
      for (const p of ship.crew) this.send(p.id, "flight_tuning", { stats: ship.stats, scoopReach: shipUtility(ship.upgrades).scoopReach });
    }
  }

  private levelShip(ship: Ship, level: number, refill: boolean) {
    if (ship.level === level && !refill) return;
    ship.level = level;
    ship.entity.level = level;
    const derived = shipStats(ship, this.sandbox?.overrides);
    ship.gunStats = derived.guns;
    ship.maxDefense = derived.defense;
    ship.defense.shields = refill ? ship.maxDefense.shields : Math.min(ship.defense.shields, ship.maxDefense.shields);
    this.defenseChanged(ship);
    this.abilitiesChanged(ship);
    this.publish(ship.entity);
  }

  // ------------------------------------------------------------------------------------------------ hooks

  protected override createPlayer(base: Player): SystemPlayer {
    const character = this.characters.load(base.id);
    let pruned = false;
    for (const id of character.discoveries) if (!this.system.waypoints.has(id)) {
      character.discoveries.delete(id);
      pruned = true;
    }
    if (pruned) {
      character.dirty.add("discoveries");
      this.characters.flush(character);
    }
    return Object.assign(base, { character, shipId: null, sentShipState: null, bagsFullAt: -Infinity });
  }
  protected arrive(record: CharacterRecord, arrival: Arrival): Placement {
    const own = shipOf(this.env.db, record.id)!;
    const { frameId, position, yaw } = record.location;
    const zoneId = arrival.kind === "RECALL" ? arrival.zoneId : null;
    // A saved berth is a location, not permission: owners board their own ship; guests still need a live ship
    // and consent. A saved helm never displaces a pilot who took it while that player was away.
    const board = (shipId: string | undefined): Ship | null => {
      if (!shipId) return null;
      const out = this.ships.get(shipId);
      if (out) return out.ownerId === record.id || this.visits.get(record.id)?.visit?.shipId === shipId ? out : null;
      const saved = shipById(this.env.db, shipId);
      if (!saved || saved.ownerId !== record.id) return null;
      // Beamed up from a station's pad, a ship left in that station's docking zone is where its captain left it; one
      // left anywhere else comes out in the station's spread.
      const station = zoneId === null ? null : stationOfZone(this.system, zoneId);
      if (station && !withinBoundary(saved.state.position, station.position, station.dock, 0)) saved.state = harbourState(station, this.random);
      const wreck = arrival.kind === "LOGIN" ? this.wreckFor(shipId) : null;
      if (wreck) {
        saved.state = restingState(wreck.position, wreck.orientation);
        saved.defense = { shields: 0 };
      }
      const ship = this.addShip(saved);
      if (wreck) this.restoreWreck(ship, wreck);
      return ship;
    };
    if (arrival.kind === "REGION") {
      const ship = board(arrival.shipId);
      if (!ship) throw new Error("NO_SHIP");
      return arrival.helm
        ? { frameId: SPACE_FRAME, position: [...ship.state.position], yaw: 0 }
        : { frameId: this.cabins.ensure(ship.id), position: arrival.position, yaw: arrival.yaw };
    }
    const helm = arrival.kind === "LOGIN" && frameId?.startsWith("helm:");
    const left = arrival.kind === "LOGIN" && (helm || frameId?.startsWith("cabin:")) && position
      ? board(frameId!.slice(helm ? 5 : 6)) : null;
    if (left) {
      if (helm && left.pilotId === null)
        return { frameId: SPACE_FRAME, position: [...left.state.position], yaw: 0 };
      const cabin = cabinOf(left.interior), world = cabinWorld(cabin);
      const at: Vec3 = helm ? [...cabin.helm] : position!;
      // Grounded furniture tops and in-flight jump poses are valid; a vanished room or missing ceiling is not.
      const valid = at.every(Number.isFinite) && !world.stuck(at) && Number.isFinite(world.ceilingHeight(at));
      return { frameId: this.cabins.ensure(left.id), position: valid ? at : [...cabin.pad], yaw: valid ? yaw : cabin.padYaw };
    }
    const ship = (arrival.kind === "RECALL" ? board(arrival.shipId) : null) ?? board(own.id);
    if (!ship) throw new Error("NO_SHIP");
    // Their own ship takes its captain back where they left it by transporter: at the helm, or on the cabin's pad.
    if (arrival.kind === "RECALL" && ship.ownerId === record.id && ship.leftFrom === "HELM")
      return { frameId: SPACE_FRAME, position: [...ship.state.position], yaw: 0 };
    const cabin = cabinOf(ship.interior);
    return { frameId: this.cabins.ensure(ship.id), position: [...cabin.pad], yaw: cabin.padYaw };
  }
  /** Aboard, a player is seen in what they wear and hold, like on the ground. */
  protected override onJoin(player: SystemPlayer, arrival: Arrival) {
    player.shipId = player.frame.id.startsWith("cabin:") ? player.frame.id.slice(6) : null;
    if (player.frame.id === SPACE_FRAME) {
      const savedFrame = player.record.location.frameId;
      const shipId = arrival.kind === "REGION" ? arrival.shipId
        : arrival.kind === "LOGIN" && savedFrame?.startsWith("helm:") ? savedFrame.slice(5)
        : shipOf(this.env.db, player.id)!.id;
      const ship = this.ship(shipId ?? null);
      if (!ship) throw new Error("NO_SHIP");
      player.shipId = ship.id;
      ship.pilotId = player.id;
      this.enemies.pilotChanged(ship.id);
      this.cabins.seat(ship, player);
      this.placed(ship);
      player.entity.motion = ship.entity.motion;
      player.entity.asOf = ship.entity.asOf;
    }
    Object.assign(player.entity, appearanceOf(player.character));
  }
  /** Renews the character, cabin occupants and public exterior as independent views. */
  protected override snapshot(player: SystemPlayer) {
    this.exterior.reset(player.id);
    super.snapshot(player);
    this.characters.snapshot(player.character);
    this.exterior.sync(player);
    this.trades.snapshot(player);
    this.shares.snapshot(player);
  }
  /** Joins the ship's crew once in; a failed join leaves no cabin, and no ship it brought out, behind. */
  override join(characterId: string, arrival: Arrival) {
    try {
      super.join(characterId, arrival);
    } catch (error) {
      this.exterior.leave(characterId);
      for (const frame of [...this.frames.values()]) this.cabins.vacate(frame);
      for (const ship of [...this.ships.values()]) this.putAway(ship);
      throw error;
    }
    const player = this.players.get(characterId)!;
    this.ship(player.shipId)?.crew.add(player);
  }
  /** A cabin or helm whose captain was away across a restart: the destroyed hull they left, if it still lies there. */
  private wreckFor(shipId: string): WreckRecord | null {
    const wreck = wreckOf(this.env.db, shipId);
    if (wreck && wreck.expiresWall <= this.env.wallNow()) {
      deleteWreck(this.env.db, shipId);
      return null;
    }
    return wreck;
  }
  /** The hull a captain left destroyed lies there again, with the pickups still floating round it. */
  private restoreWreck(ship: Ship, wreck: WreckRecord) {
    const now = this.env.now(), id = this.derelictWrecks.get(ship.id), live = id === undefined ? undefined : this.wrecks.get(id);
    if (id !== undefined && live) {
      this.wrecks.delete(id);
      this.derelictWrecks.delete(ship.id);
      this.despawn(id, "EXPIRED");
    }
    const derelict: Derelict = live?.derelict ?? { until: now + wreck.expiresWall - this.env.wallNow(), remains: wreck.remains, emptied: false };
    if (!live) for (const [index, item] of wreck.salvage.entries()) {
      const shares = wreck.shares[index];
      this.mining.scatter(wreck.position, CONTENT.ships[ship.hull]!.radius, [item],
        { shares: shares ? new Set(shares) : null, remains: wreck.remains, lifeMs: derelict.until - now });
    }
    ship.derelict = derelict;
    ship.entity.derelict = true;
    this.publish(ship.entity, true);
  }
  /** A new local frame or placement renews both its occupant view and its independent exterior view. */
  protected override place(player: SystemPlayer, placement: Placement, reason: string) {
    const from = player.frame;
    this.exterior.reset(player.id);
    player.sentShipState = null;
    try {
      super.place(player, placement, reason);
    } finally {
      this.cabins.vacate(from);
      this.trades.sweep();
      this.exterior.sync(player);
    }
  }
  protected override onMoved(_player: SystemPlayer) {
    this.trades.sweep();
  }
  /** Emotes are for walking about a cabin: not at the helm, not while the ship is in a fight. */
  protected override emoteRefusal(player: SystemPlayer) {
    const ship = this.ship(player.shipId);
    return cabinEmoteRefusal(player.frame.scene === "INTERIOR", !!ship && this.inCombat(ship));
  }
  /** The cushion `key` names aboard the cabin the captain stands in, in their reach and free; anyone aboard may sit. */
  protected override seatFor(player: SystemPlayer, key: string): SeatSpot {
    const ship = this.ship(player.shipId), spot = ship && player.frame.id === cabinFrame(ship.id) ? seatOfKey(ship.interior, key) : null;
    if (!spot) throw new Error("INVALID_TARGET");
    const at = player.entity.motion.position;
    if (Math.hypot(at[0] - spot.at[0], at[2] - spot.at[2]) > REACH.seat.metres) throw new Error("OUT_OF_RANGE");
    for (const [id, entity] of player.frame.entities) if (id !== player.id && entity.emote?.seat === key) throw new Error("SEAT_TAKEN");
    return spot;
  }
  protected override onLeave(player: SystemPlayer, reason: LeaveReason) {
    this.exterior.leave(player.id);
    this.trades.cancel(player.id, TRADE.CAPTAIN_LEFT);
    this.shares.leave(player.id);
    const ship = this.ship(player.shipId);
    if (ship?.pilotId === player.id && !(reason === "TRANSFER" && ship.handoff)) {
      this.releaseHelm(ship);
      ship.state.throttle = 0;
    }
    this.races.drop(player.id);
    this.enemies.release(player.id);
    // Timers are saved on every leave, so food and drink's logged-out pause starts here.
    player.character.dirty.add("buffs");
    this.characters.saveChanges(player.character);
  }
  protected override engaged(player: SystemPlayer) {
    const ship = this.ship(player.shipId);
    return !!ship && !ship.derelict && this.inCombat(ship);
  }
  protected override onLogoutStart(player: SystemPlayer) {
    this.trades.cancel(player.id, TRADE.CAPTAIN_LOGGING_OUT);
    this.races.end(player.id, "INTERACTION");
  }
  protected override cancelsLogout(op: string, d: Record<string, unknown>) {
    // The helm's steady stream of reports under idle controls is not the captain acting.
    if (op === "flight_update") {
      const update = cleanFlightUpdate(d);
      return !update || update.input.pitch !== 0 || update.input.yaw !== 0 || update.input.roll !== 0
        || update.input.throttleUp || update.input.throttleDown;
    }
    return super.cancelsLogout(op, d);
  }
  protected override onDetach(player: SystemPlayer) {
    this.trades.cancel(player.id, TRADE.CAPTAIN_LEFT);
    this.races.drop(player.id);
  }
  /** A committed Warp: a captain whose client is gone rides it to arrival and leaves then. */
  protected override lingerHeld(player: SystemPlayer, now: number) {
    const ride = this.ship(player.shipId)?.flightPath;
    return !!ride && now < ride.arrivesAt;
  }
  protected override afterLeave(player: SystemPlayer, reason: LeaveReason) {
    const ship = this.ship(player.shipId);
    ship?.crew.delete(player);
    this.cabins.vacate(player.frame);
    // A captain handed to another region's shard takes their guests along.
    if (ship) this.putAway(ship, reason === "TRANSFER" && ship.ownerId === player.id ? ship.handoff : null);
  }
  /**
   * Save the ship's resting region (a ride's arrival, a destroyed hull where it lies), retaining whether its occupant was
   * walking or piloting. Helm locations include the ship identity so a returning guest must pass the same boarding permission check.
   */
  protected override persist(player: SystemPlayer) {
    const ship = this.ship(player.shipId);
    if (!ship) return super.persist(player);
    const saved = this.saveTravelSafe(ship), at = ship.derelict ? ship.state.position : saved.position;
    const key = shardKey(spaceShard(at));
    if (player.frame.id === SPACE_FRAME)
      return saveLocation(this.env.db, player.id, key, `helm:${ship.id}`, ship.state.position, 0);
    saveLocation(this.env.db, player.id, key, player.frame.id, player.entity.motion.position, quatYaw(player.entity.motion.orientation));
  }
  override shutdown() {
    super.shutdown();
    for (const ship of this.ships.values()) {
      this.saveTravelSafe(ship);
      // A destroyed hull still lying here is there after the restart.
      if (ship.derelict && this.env.now() < ship.derelict.until)
        this.rememberWreck(ship.id, ship.derelict, ship.state.position, ship.state.orientation);
    }
    for (const shipId of this.derelictWrecks.keys()) this.saveWreckOf(shipId);
    this.cabins.dispose();
    this.exterior.dispose();
  }
  protected override sessionExtras(player: SystemPlayer): Record<string, unknown> {
    const ship = this.ship(player.shipId);
    if (!ship) {
      player.sentShipState = null;
      return {};
    }
    const hull = CONTENT.ships[ship.hull]!;
    const space: SpaceSession = {
      systemId: this.system.id,
      traffic: this.exterior.session(player),
      ship: { id: ship.id, name: hull.name, ...shipLook(ship) },
      stats: ship.stats, scoopReach: shipUtility(ship.upgrades).scoopReach, state: player.sentShipState = this.stateEvent(ship), discovered: [...player.character.discoveries],
      broken: [...this.mining.broken], tappedRocks: this.foreignTaps(player.id), interior: ship.interior,
      defense: defensePoints(ship.defense), maxShields: ship.maxDefense.shields, race: this.races.run(player.id), bests: this.races.bests(player.id),
      abilities: this.abilitiesView(ship), auto: ship.guns.targetId,
    };
    return { space };
  }

  // ------------------------------------------------------------------------------------------------ commands

  protected override onCommand(player: SystemPlayer, op: string, d: Record<string, unknown>, _seq: number, meta: CommandMeta): Partial<CommandResult> | false | void {
    try {
      if (op.startsWith("trade_")) return this.trades.command(player, op, d);
      if (op.startsWith("quest_share")) return this.shares.command(player, op, d);
      return this.handleCommand(player, op, d, meta);
    } finally {
      this.trades.sweep();
    }
  }
  private handleCommand(player: SystemPlayer, op: string, d: Record<string, unknown>, meta: CommandMeta): Partial<CommandResult> | false | void {
    if (this.panels.command(player, op, d)) return;
    switch (op) {
      case "ship_customize": case "exterior_apply": case "interior_apply": case "interior_place": case "interior_move": case "interior_remove": case "interior_style": case "interior_music":
        return this.customization(player, op, d);
      case "completion_open":
        this.send(player.id, "completion", this.characters.completion(player.character));
        return;
      case "music_heard": {
        const ship = this.ship(player.shipId);
        hearMusic(player.character, d.trackId as string, musicArea(null, ship?.state.position ?? null, this.system));
        this.characters.flush(player.character);
        return;
      }
      case "flight_update": return this.report(player, d, meta);
      case "warpStart": return this.startWarp(player, d.anchorId as string, (d.courseRegion as string | undefined) ?? null);
      case "quickWarp": return this.startWarp(player, null);
      case "helm_take": return this.takeHelm(player);
      case "helm_leave": return this.leaveHelm(player);
      case "navigation": return this.sendNavigation(player);
      case "transport": return this.transport(player);
      case "beam_down": return this.beamDown(player, d.padId as string);
      case "ship_leave": return this.leaveVisit(player);
      case "beam_ship": return this.beamShip(player, d.shipId as string);
      case "space_ability": return this.ability(player, d.slot as number, d.target as string | null);
      case "space_respawn": {
        // Only the owner calls the tow; guests leave the wreck instead (`ship_leave`), and the automatic tow takes all aboard home.
        const ship = this.ship(player.shipId);
        if (!ship?.derelict) throw new Error("NOT_DEFEATED");
        if (ship.ownerId !== player.id) throw new Error("NOT_YOUR_SHIP");
        return this.tow(ship);
      }
      case "race_begin": return this.beginRace(player, d.raceId as string);
      case "race_leave":
        this.races.end(player.id, "INTERACTION");
        return;
      case "pet_pet": {
        const pet = this.cabins.nearest(player);
        if (!pet) throw new Error("INVALID_TARGET");
        pet.pat(player.id, player.entity.motion.position, this.env.now());
        this.publish(pet.entity);
        return;
      }
      case "arcade_open": case "arcade_play": case "arcade_start": case "arcade_finish": {
        // Any captain aboard plays any cabinet in reach, a guest too: the tries are their own.
        const ship = this.ship(player.shipId), game = d.game as string;
        if (!ship || player.frame.scene !== "INTERIOR" || player.frame.id !== cabinFrame(ship.id)
          || !cabinetInReach(ship.interior, player.entity.motion.position, "SERVER", game)) throw new Error("OUT_OF_RANGE");
        if (ship.derelict) throw new Error("DESTROYED");
        if (op === "arcade_open") return { arcade: this.arcade.view(player.character, game) };
        if (op === "arcade_play") return this.arcade.play(player.character, game);
        if (op === "arcade_start") return this.arcade.start(player.character, game);
        return this.arcade.finish(player.character, game, d.seed as number, d.keys as PayDirtKeys);
      }
      case "item_use": throw new Error(aboardRefusal(packed(player.character, d.instanceId as string).stack.itemId));
      // Tonics and food used on the ground run on aboard; their ability buffs ended with the ground, so those are already off.
      case "buff_cancel":
        if (typeof d.itemId !== "string") return;
        endBuff(player.character, d.itemId, this.env.now());
        this.characters.flush(player.character);
        return;
      default: throw new Error("INVALID_INPUT");
    }
  }

  // ------------------------------------------------------------------------------------------------ guns, the hold, decor

  /**
   * A combat target by id as the guns at `from` see it now: a whole rock or a living enemy, `radius` its surface's
   * distance from its centre toward them (an enemy's hull, shared/enemy-hull.ts); null when there is none.
   */
  private gunTarget(id: string, from: Vec3): GunTarget | null {
    const rock = this.mining.rock(id);
    if (rock) {
      const center = rock.rock.position;
      return { position: center, velocity: [0, 0, 0], radius: rockSolid(rock.rock), isTarget: rockSolidAt(center) };
    }
    const enemy = this.enemies.enemy(id);
    if (enemy) return { position: enemy.position, velocity: enemy.velocity,
      radius: hullReach(enemy.def.hull, enemy.position, enemy.orientation, from), isTarget: () => false };
    return null;
  }
  /**
   * The friendly ship a friendly ability asked for `target` as it stands now: another ship that is not destroyed, with
   * its hull's reach; null for none, the ship itself, or anything that is no ship, so the ability lands on the caster.
   */
  private friendOf(ship: Ship, target: string | null): Ship | null {
    const friend = target === null || target === ship.id ? undefined : this.ships.get(target);
    return friend && !friend.derelict ? friend : null;
  }
  /** The ship's ability bar as its crew sees it. */
  private abilitiesView(ship: Ship): AbilitySlotView[] {
    return abilityBar(ship.hull, ship.upgrades, ship.level).map(({ slot, abilityId, ability }) => ({
      slot, abilityId, name: ability.name, target: SHIP_ABILITIES[ability.kind].target,
      cooldownMs: shipAbilityCooldownMs(ability), readyAt: abilityId ? ship.guns.cooldowns.get(abilityId) ?? 0 : 0,
      range: shipAbilityRange(ability, ship.gunStats),
      ...(ability.kind === "GUNS" ? { kind: ability.kind, damage: ship.gunStats.damage, interval: ship.gunStats.interval } : moduleEffect(ability)),
    }));
  }
  private abilitiesChanged(ship: Ship) {
    const bar = this.abilitiesView(ship);
    for (const p of ship.crew) this.send(p.id, "space_abilities", { bar });
  }
  /**
 * The ability on bar slot `slot`, off its cooldown (no Cycle: each keeps its own). A hostile one needs its target in
 * range and in sight (an enemy, for all but the volley, which switches the guns on at it); a friendly one lands on the
 * friendly ship asked for, in range and in sight, else on the ship itself.
 */
  private ability(player: SystemPlayer, slot: number, target: string | null) {
    const ship = this.pilotOf(player), now = this.env.now();
    const entry = abilityBar(ship.hull, ship.upgrades, ship.level).find(s => s.slot === slot);
    const at = target === null ? null : this.gunTarget(target, ship.state.position);
    const enemy = target === null ? undefined : this.enemies.enemy(target), friend = this.friendOf(ship, target);
    const refused = helmAbilityRefusal({
      ability: entry ? { kind: entry.ability.kind, range: shipAbilityRange(entry.ability, ship.gunStats) } : null, flightPath: !!ship.flightPath,
      readyAt: entry?.abilityId ? ship.guns.cooldowns.get(entry.abilityId) ?? 0 : 0, now,
      from: ship.state.position, targetId: target, target: at && { ...at, enemy: !!enemy, boss: enemy?.def.rank === "BOSS" },
      friend: friend && { position: friend.state.position, radius: CONTENT.ships[friend.hull]!.radius, isTarget: () => false }, world: this.world,
    });
    if (refused) throw new Error(refused);
    // No refusal: the slot is on the bar, and a target asked for is there.
    const { abilityId, ability } = entry!;
    if (ability.kind === "GUNS") {
      if (target === null) {
        if (ship.guns.stop()) this.send(player.id, "space_auto", { targetId: null });
      } else {
        if (ship.guns.start(target)) this.send(player.id, "space_auto", { targetId: target });
      }
      return;
    }
    if (abilityId === null) throw new Error("NO_ABILITY");
    const landsOn = friend ?? ship;
    switch (ability.kind) {
      case "VOLLEY": {
        this.showShots(ship, ship.guns.volley(target!, CONTENT.ships[ship.hull]!.mounts, ship.state, at!, ability.missiles, ability.damage, ability.speed, now));
        if (ship.guns.start(target!)) this.send(player.id, "space_auto", { targetId: target });
        break;
      }
      case "TAUNT": if (!this.enemies.taunt(enemy!, ship.id, ability.seconds, ability.lead)) throw new Error("INVALID_TARGET"); break;
      case "FLARE": this.enemies.flare(ship.id, ability.kept); break;
      case "BULKHEAD": ship.bulkhead = { kept: ability.kept, until: now + ability.seconds * 1000 }; break;
      case "BARRIER":
        landsOn.barrier = { points: ability.absorb, until: now + ability.seconds * 1000 };
        this.enemies.helped(ship.id, landsOn.id, ability.absorb);
        break;
      case "FIELD_REPAIR": {
        const before = landsOn.defense.shields;
        landsOn.defense.shields = Math.min(landsOn.maxDefense.shields, before + ability.restore);
        this.enemies.helped(ship.id, landsOn.id, landsOn.defense.shields - before);
        this.defenseChanged(landsOn);
        break;
      }
      case "EMP": this.enemies.interrupt(enemy!, ability.lockout); break;
      case "ION_SNARE": this.enemies.snare(enemy!, ability.kept, ability.seconds); break;
      case "JAMMER": this.enemies.jam(enemy!, ability.seconds); break;
      default:
        ability satisfies never;
    }
    const readyAt = now + shipAbilityCooldownMs(ability);
    ship.guns.cooldowns.set(abilityId, readyAt);
    for (const p of ship.crew) this.send(p.id, "space_ability_used", { slot, readyAt });
  }
  /** Public shots are visible from the same nearby ships' helms and cabins. */
  private showShots(ship: Ship, shots: readonly Shot[]) {
    for (const shot of shots) for (const other of this.ships.values()) {
      if (!withinBoundary(other.state.position, shot.origin, 0, GUNNERY.seen)) continue;
      for (const viewer of other.crew)
        this.send(viewer.id, "space_bolt", { shipId: ship.id, origin: shot.origin, velocity: shot.velocity, at: shot.at, targetId: shot.targetId, kind: shot.kind });
    }
  }
  /**
 * The guns' tick for each piloted ship: the auto stops when its target is gone, else fires what comes due; the hits
 * due land on a rock or an enemy (gone by then: the shot is spent).
 */
  private gunnery(now: number) {
    for (const ship of this.ships.values()) {
      const player = ship.pilotId === null ? undefined : this.players.get(ship.pilotId);
      if (!player || ship.flightPath) continue;
      if (ship.guns.targetId !== null) {
        const target = this.gunTarget(ship.guns.targetId, ship.state.position);
        if (!target) {
          ship.guns.stop();
          this.send(player.id, "space_auto", { targetId: null });
        } else this.showShots(ship, ship.guns.run(ship.gunStats, CONTENT.ships[ship.hull]!.mounts, ship.state, target, this.world, now));
      }
      for (const shot of ship.guns.land(now)) this.land(player, ship, shot);
    }
  }
  /** A shot's hit lands on its target: what it does. */
  private land(player: SystemPlayer, ship: Ship, shot: Shot) {
    const id = shot.targetId, rock = this.mining.rock(id), enemy = this.enemies.enemy(id);
    if (rock) {
      const tapped = this.mining.taps.has(id);
      // MINING cuts rock alone; the shot's damage to enemies is untouched.
      const result = this.mining.damage(id, shot.damage * shipUtility(ship.upgrades).rockDamage, player.id)!;
      this.exterior.showRockHealth(id, result.health, result.max);
      if (result.broke) this.rockBroken(rock, result.pilots, result.hitters);
      if (result.broke || !tapped) this.sendRockTaps();
    } else if (enemy) {
      const { damage, killed } = this.enemies.damage(enemy, shot.damage, ship.id, player.id);
      for (const viewer of ship.crew) this.send(viewer.id, "enemy_hit", { id, damage });
      if (killed) this.killed(player, enemy);
    }
  }
  /**
   * A rock broke, a set of its fragments owed to each of `pilots` (null: one set, anyone's): everyone is told. Its quest
   * items fall as a kill's do, for anyone in its fight: each of those pilots, and each of `hitters` still piloting near it,
   * whose open objective takes an item from this rock gets one, privately.
   */
  private rockBroken(rock: Mineable, pilots: ReadonlySet<string> | null, hitters: ReadonlySet<string>) {
    const at = this.env.now();
    for (const p of this.players.values()) this.send(p.id, "rocks_broken", { ids: [rock.rock.id], at });
    const fighters = new Set(pilots);
    for (const id of hitters)
      if (this.within(id, rock.rock.position) && this.ship(this.players.get(id)!.shipId)?.pilotId === id) fighters.add(id);
    for (const id of fighters) {
      const player = this.players.get(id);
      if (!player) continue;
      const c = player.character, drops = new Set<string>();
      for (const [questId, state] of c.quests) {
        const quest = CONTENT.quests[questId]!;
        for (const o of quest.objectives)
          if (o.kind === "GET" && o.source?.kind === "ROCK" && wantsRock(o, rock) && objectiveOpen(quest, o, state) && wanted(c, o.target) > 0)
            drops.add(o.target);
      }
      if (drops.size) this.mining.scatter([...rock.rock.position], rock.rock.radius * 0.5, [...drops], { shares: new Set([id]) });
    }
  }

  // ------------------------------------------------------------------------------------------------ quests

  /** Quest credit for something done in space (shared/quests.ts): counted, and the character's changes sent. */
  private questEvent(player: SystemPlayer, event: QuestEvent, amount = 1) {
    if (!counting(player.character, event).length) return;
    this.characters.event(player.character, event, amount);
    this.characters.flush(player.character);
  }
  /**
   * The helm's quest credit each tick while the ship is flown, for everyone aboard: a dock (stopped in a station's
   * docking zone) and the next marker of each one's ordered GO course.
   */
  private helmQuests(ship: Ship) {
    const dock = this.dockOf(ship);
    for (const player of ship.crew) {
      if (dock) this.questEvent(player, { kind: "GO", target: `${dock.id}:DOCK`, place: { kind: "SPACE", target: dock.id } });
      for (const { raceId, gate } of ringsDue(player.character)) {
        const ring = courseGates(raceId)?.[gate];
        if (ring && gateCrossing(ring, ship.from, ship.state.position) !== null) this.questEvent(player, { kind: "GO", target: `${raceId}:${gate}`, place: { kind: "SPACE", target: raceId }, gate });
      }
    }
  }

  // ------------------------------------------------------------------------------------------------ fight

  /** Its defence changed: its entity's view (to 1/100) and its crew's points, each sent when it changed. */
  private defenseChanged(ship: Ship) {
    const view = defenseView(ship.defense, ship.maxDefense), shown = encodeMessage(view);
    if (shown !== ship.shownDefense) {
      ship.shownDefense = shown;
      ship.entity.defense = view;
      this.publish(ship.entity);
    }
    const points = { ...defensePoints(ship.defense), maxShields: ship.maxDefense.shields }, sent = encodeMessage(points);
    if (sent === ship.sentDefense) return;
    ship.sentDefense = sent;
    for (const p of ship.crew) this.send(p.id, "ship_defense", points);
  }
  /**
   * An enemy hit a ship: its ARMOR divides the hit, a running Bulkhead keeps only its share of what is left, a Barrier
   * absorbs what it can, and the rest drains Shields; at 0 the ship is destroyed.
   */
  private shipHit(hit: BoltHit) {
    const ship = this.ships.get(hit.shipId);
    if (!ship || ship.flightPath || this.sandbox?.invulnerable(ship) || ship.derelict) return;
    const now = this.env.now();
    if (ship.bulkhead && ship.bulkhead.until <= now) ship.bulkhead = null;
    if (ship.barrier && ship.barrier.until <= now) ship.barrier = null;
    let taken = armoredHit(hit.damage, ship.maxDefense) * (ship.bulkhead?.kept ?? 1);
    if (ship.barrier) {
      const absorbed = Math.min(ship.barrier.points, taken);
      ship.barrier.points -= absorbed;
      taken -= absorbed;
      if (ship.barrier.points <= 0) ship.barrier = null;
    }
    const damage = soak(ship.defense, taken);
    for (const p of ship.crew) this.send(p.id, "ship_hit", { shipId: ship.id, damage });
    this.defenseChanged(ship);
    if (ship.defense.shields <= 0) this.destroyed(ship);
  }
  /** A tick past every core's margin drains a constant share of maximum Shields, without entering combat. A drain is no hit: the gauge falls without a hit's flash. */
  private deepSpace(ship: Ship, dt: number) {
    soak(ship.defense, deepSpaceDamage(ship.maxDefense.shields, dt));
    this.defenseChanged(ship);
    if (ship.defense.shields <= 0) this.destroyed(ship, true);
  }
  /**
   * A ship at Shields 0: a derelict, frozen and dark where it died with its crew aboard; the enemies let it
   * go. Each crew member's inventory salvage floats round it, theirs and every captain's near. Deep Space
   * keeps salvage (`preserveSalvage`): there is nobody out there to pick it up. After REMAINS.ms, regardless of loot,
   * or when its crew asks (`space_respawn`), it is towed home (`tow`).
   */
  private destroyed(ship: Ship, preserveSalvage = false) {
    if (ship.derelict) return;
    const at: Vec3 = [...ship.state.position], now = this.env.now(), remains = `${ship.id}:${now}`;
    const bags = new Map<string, Record<string, number>>();
    const enemies = this.enemies.fighting(ship.id), [x, y, z] = at;
    for (const player of ship.crew)
      this.characters.record(player.character, "defeat", { cause: preserveSalvage ? "DEEP_SPACE" : "ENEMY", enemies, x, y, z });
    if (ship.guns.stop() && ship.pilotId !== null) this.send(ship.pilotId, "space_auto", { targetId: null });
    ship.guns.clear();
    this.enemies.forget(ship.id);
    if (ship.pilotId !== null) this.enemies.release(ship.pilotId);
    if (ship.pilotId !== null) this.races.end(ship.pilotId, "DESTROYED");
    if (!preserveSalvage) for (const player of ship.crew) {
      const lost: Record<string, number> = {}, items: string[] = [];
      for (const container of player.character.containers) for (let slot = 0; slot < container.length; slot++) {
        const stack = container[slot];
        if (!stack || !isSalvage(stack.itemId)) continue;
        lost[stack.itemId] = (lost[stack.itemId] ?? 0) + stack.count;
        for (let n = 0; n < stack.count; n++) items.push(stack.itemId);
        container[slot] = null;
      }
      bags.set(player.id, lost);
      if (!items.length) continue;
      player.character.dirty.add("slots");
      this.characters.derive(player.character);
      this.characters.flush(player.character);
      const near = [...this.players.keys()].filter(id => id !== player.id && this.within(id, at));
      this.mining.scatter(at, CONTENT.ships[ship.hull]!.radius, items, { shares: new Set([player.id, ...near]), remains });
    }
    ship.derelict = { until: now + REMAINS.ms, remains, emptied: false };
    // A committed ride ends where the hull died: the derelict stays put and its tow home is no resumed route.
    ship.flightPath = null;
    ship.entity.derelict = true;
    this.stopShip(ship);
    this.publishShip(ship);
    this.publish(ship.entity, true);
    this.mirrorPilot(ship);
    this.saveTravelSafe(ship);
    this.rememberWreck(ship.id, ship.derelict, ship.state.position, ship.state.orientation);
    for (const p of ship.crew) {
      this.send(p.id, "ship_destroyed", { items: bags.get(p.id) ?? {} });
      this.sendShipState(p, this.stateEvent(ship));
    }
  }

  private tow(ship: Ship, remember = false) {
    // An early tow recovers the crew, not the wreck: its dark hull remains with its scattered loot.
    if (ship.derelict && this.env.now() < ship.derelict.until) {
      const id = `wreck-${crypto.randomUUID()}`;
      const entity: Entity = { ...ship.entity, id, name: `${ship.entity.name}'s derelict`, activity: "IDLE",
        motion: { ...ship.entity.motion, position: [...ship.state.position], velocity: [...ship.state.velocity], orientation: [...ship.state.orientation] } };
      this.wrecks.set(id, { entity, derelict: ship.derelict });
      this.spawn(entity, SPACE_FRAME);
      if (remember) {
        this.derelictWrecks.set(ship.id, id);
        this.saveWreckOf(ship.id);
      }
    }
    if (!remember) deleteWreck(this.env.db, ship.id);
    ship.derelict = null;
    delete ship.entity.derelict;
    ship.state = { ...harbourState(this.haven(ship.ownerId, ship.state.position), this.random) };
    this.stopShip(ship);
    ship.defense = fullDefense(ship.maxDefense);
    this.placed(ship);
    this.publishShip(ship);
    this.publish(ship.entity, true);
    this.mirrorPilot(ship);
    this.defenseChanged(ship);
    saveShip(this.env.db, ship);
    this.sendState(ship);
  }
  /** The places `characterId` has charted in this system: the live captain's, else the saved ones. */
  private charted(characterId: string): ReadonlySet<string> {
    const live = this.players.get(characterId);
    if (live) return live.character.discoveries;
    return new Set(this.env.db.query<{ key: string }, [string, string]>(
      "SELECT key FROM character_flags WHERE character_id = ? AND scope = ? AND kind = 'DISCOVERY'").all(characterId, `SYSTEM:${this.system.id}`).map(row => row.key));
  }
  /**
   * Where a ship lost at `from` is brought to rest: the station nearest it that `captainId` has charted in this region,
   * else the nearest station of the region, else the nearest of the system. Never another region's shard.
   */
  private haven(captainId: string, from: Vec3): Station {
    const here = this.system.stations.filter(station => spaceShard(station.position).region === this.region);
    const charted = this.charted(captainId), known = here.filter(station => charted.has(station.id));
    const pool = known.length ? known : here.length ? here : this.system.stations;
    return pool.reduce((best, station) => distance(from, station.position) < distance(from, best.position) ? station : best);
  }
  /** Saves the wreck a captain left behind that this shard still shows. */
  private saveWreckOf(shipId: string) {
    const id = this.derelictWrecks.get(shipId), wreck = id === undefined ? undefined : this.wrecks.get(id);
    if (wreck) this.rememberWreck(shipId, wreck.derelict, wreck.entity.motion.position, wreck.entity.motion.orientation);
  }
  /** Saves a destroyed hull: where it lies, until when, and the pickups still floating round it. */
  private rememberWreck(shipId: string, derelict: Derelict, position: Vec3, orientation: Quat) {
    const { items, shares } = this.mining.salvageOf(derelict.remains);
    saveWreck(this.env.db, shipId, { expiresWall: this.env.wallNow() + derelict.until - this.env.now(), remains: derelict.remains,
      position: [...position], orientation: [...orientation], salvage: items, shares });
  }
  /**
   * `enemy` exploded, killed by `player`: nearby pilots hear of it, its tapper's party near it (shared/remains.ts) each
   * earn its authored XP, and every attacker its quest credit. Each of that party piloting a ship there gets a roll of
   * its own: the enemy's loot with one blueprint roll, floating round its derelict for that pilot alone. The tapper
   * need not be here; with nobody tapping it, the party is the killer's. `loaded`: a dev kill whose loot hits every roll.
   */
  private killed(player: SystemPlayer, enemy: Enemy, loaded = false) {
    const now = this.env.now();
    for (const p of this.players.values()) {
      const own = this.ship(p.shipId);
      if (own && withinBoundary(own.state.position, enemy.position, 0, GUNNERY.seen))
        this.send(p.id, "enemy_killed", { id: enemy.id, enemyId: enemy.def.id });
    }
    const tapperId = enemy.tapper ?? player.id, tapper = this.players.get(tapperId), shares = this.sharesAt(tapperId, enemy.position);
    const tapperShip = tapper && this.ship(tapper.shipId);
    if (enemy.spawn && tapper) this.characters.record(tapper.character, "kill", {
      enemy: enemy.def.id, enemyLevel: enemy.def.level, ms: Math.round(now - enemy.tappedAt), party: shares.size,
      fighters: enemy.attackers.size, weapon: tapperShip?.hull ?? null,
      shields: tapperShip ? fraction(tapperShip.defense.shields, tapperShip.maxDefense.shields) : 0,
    });
    for (const id of shares) {
      const sharer = this.players.get(id);
      if (!sharer) continue;
      this.characters.awardXp(sharer.character, enemy.def.xp, "KILL", enemy.def.id);
      this.characters.flush(sharer.character);
    }
    // Quest credit goes to everyone aboard each attacking ship near the kill; a quest item drops only for an attacker
    // still flying, since only a pilot scoops.
    const attackers = [...enemy.attackers].map(id => this.players.get(id))
      .filter((a): a is SystemPlayer => !!a && this.within(a.id, enemy.position));
    const aboard = new Set(attackers.flatMap(a => [...this.ship(a.shipId)?.crew ?? [a]]));
    for (const p of aboard) this.questEvent(p, { kind: "DEFEAT", target: enemy.def.id, place: { kind: "SPACE", target: enemy.def.id } });
    for (const attacker of attackers) {
      if (this.ship(attacker.shipId)?.pilotId !== attacker.id) continue;
      const id = attacker.id, c = attacker.character, active = new Set(c.quests.keys()), drops = new Set<string>();
      for (const quest of CONTENT.questList) {
        const starter = quest.starter;
        if (starter?.enemies.includes(enemy.def.id) && starterWanted(quest.id, c.completed, active, countItem(c, starter.item)) &&
          (starter.percent === undefined || this.random() * 100 < starter.percent)) drops.add(starter.item);
        const state = c.quests.get(quest.id);
        // An open objective's item drops from its source, privately, at most one of each item a kill.
        if (state) for (const o of quest.objectives)
          if (o.kind === "GET" && o.source?.kind === "DROP" && o.source.enemies.includes(enemy.def.id) && objectiveOpen(quest, o, state) &&
            wanted(c, o.target) > 0 && !drops.has(o.target) && (o.source.percent === undefined || this.random() * 100 < o.source.percent))
            drops.add(o.target);
      }
      if (drops.size) this.mining.scatter([...enemy.position], hullBound(enemy.def.hull), [...drops], { shares: new Set([id]), remains: enemy.id });
    }
    const finds = findPool(enemy.def.level);
    for (const id of this.pilotsAt(tapperId, enemy.position)) {
      const items = this.enemies.loot(enemy, loaded).flatMap(d => Array<string>(d.quantity).fill(d.item));
      if (finds.length && this.random() < enemy.def.blueprintChance) items.push(finds[Math.floor(this.random() * finds.length)]!);
      if (items.length) this.mining.scatter([...enemy.position], hullBound(enemy.def.hull), items, { shares: new Set([id]), remains: enemy.id });
    }
    // Its body stays frozen and dark while its loot floats.
    const entity = enemy.entity;
    entity.derelict = true;
    entity.spaceEnemy = { ...entity.spaceEnemy!, engaged: null };
    entity.motion = { ...entity.motion, position: [...enemy.position], velocity: [0, 0, 0], orientation: [...enemy.orientation] };
    entity.asOf = now;
    this.wrecks.set(enemy.id, { entity, derelict: derelict(now, enemy.id, this.mining.remaining(enemy.id) > 0) });
    this.publish(entity, true);
  }
  /** Player wrecks retain their full lifetime; empty NPC wrecks clear sooner. */
  private expireWrecks(now: number) {
    for (const [id, wreck] of this.wrecks) {
      if (wreck.entity.kind === "SPACE_ENEMY" && !this.mining.remaining(wreck.derelict.remains)) emptied(wreck.derelict, now);
      if (now >= wreck.derelict.until) {
        this.wrecks.delete(id);
        for (const [shipId, wreckId] of this.derelictWrecks) if (wreckId === id) this.derelictWrecks.delete(shipId);
        this.despawn(id, "EXPIRED");
      }
    }
  }
  /**
   * A kill's or break's share: its tapper's party aboard a ship within MINE.wingRange of `at`. Read from those here, whose
   * party this shard knows, so a tapper gone elsewhere still has one.
   */
  private sharesAt(tapper: string, at: Vec3): Set<string> {
    return new Set([...this.players.keys()].filter(id => this.env.party(id).includes(tapper) && this.within(id, at)));
  }
  /** Of a kill's or break's share, those piloting a ship: each gets a roll or set of its own, since only a pilot scoops. */
  private pilotsAt(tapper: string, at: Vec3): Set<string> {
    return new Set([...this.sharesAt(tapper, at)].filter(id => this.ship(this.players.get(id)!.shipId)?.pilotId === id));
  }
  /** Whether captain `id` is aboard a ship here within MINE.wingRange of `at`. */
  private within(id: string, at: Vec3): boolean {
    const ship = this.ship(this.players.get(id)?.shipId ?? null);
    return !!ship && withinBoundary(ship.state.position, at, 0, MINE.wingRange);
  }
  /** Refit the live cabin without touching its pilot, flight controls, committed travel or damage. */
  private refit(shipId: string) {
    const ship = this.ships.get(shipId), record = ship && shipById(this.env.db, shipId);
    if (!ship || !record) return;
    const nextRooms = new Map(record.interior.rooms.map(room => [room.design, room]));
    const changedIds = new Set(ship.interior.rooms.filter(room => {
      const next = nextRooms.get(room.design);
      return !next || JSON.stringify(room.placement) !== JSON.stringify(next.placement);
    }).map(room => room.design));
    const layout = interiorLayout(ship.interior);
    // Only rooms whose placement changed or that left the layout relocate their occupants; a hull never touches the cabin.
    const changedRooms = layout.spaces.filter(room => changedIds.has(room.id));
    const roomsMoved = changedIds.size > 0 || JSON.stringify(record.interior.rooms) !== JSON.stringify(ship.interior.rooms);
    // The pieces the refit placed, moved or took away: only a pet whose own placement or bed is among them is placed again.
    const before = new Map(ship.interior.placements.map(p => [p.id, JSON.stringify(p)])), after = new Map(record.interior.placements.map(p => [p.id, JSON.stringify(p)]));
    const changed = new Set([...before.keys(), ...after.keys()].filter(id => before.get(id) !== after.get(id)));
    Object.assign(ship, { hull: record.hull, upgrades: record.upgrades, interior: record.interior });
    const derived = shipStats(ship, this.sandbox?.overrides);
    ship.stats = derived.flight;
    ship.gunStats = derived.guns;
    ship.maxDefense = derived.defense;
    ship.defense.shields = Math.min(ship.defense.shields, ship.maxDefense.shields);
    this.defenseChanged(ship);
    ship.entity.ship = shipLook(ship);
    this.publish(ship.entity);
    this.exterior.changed();
    const frameId = cabinFrame(ship.id), aboard = [...this.frames.get(frameId)?.entities.keys() ?? []].flatMap(id => this.players.get(id) ?? []);
    // Clients cover the outgoing cabin before any occupant moves or residents are replaced.
    const refit = { shipId: ship.id, hull: ship.hull, interior: ship.interior };
    for (const p of new Set([...ship.crew, ...aboard])) this.send(p.id, "ship_refit", refit);
    if (roomsMoved || changed.size) {
      const cabin = cabinOf(ship.interior), world = cabinWorld(cabin);
      for (const p of aboard) {
        // Whoever sat on a piece that moved or went, or in a room that did, stands.
        const sat = p.entity.emote?.seat;
        if (sat && (roomsMoved || changed.has(sat.slice(0, sat.lastIndexOf(":"))))) this.emotes.cancel(p);
        const at = p.entity.motion.position, [x, , z] = at;
        // Whoever stood in a room that moved goes to the pad; whoever a piece landed on steps clear of it.
        if (changedRooms.some(({ box: [x0, z0, x1, z1] }) => x >= x0 - 0.3 && x <= x1 + 0.3 && z >= z0 - 0.3 && z <= z1 + 0.3) || !Number.isFinite(world.ceilingHeight(at)))
          this.place(p, { frameId, position: [...cabin.pad], yaw: cabin.padYaw }, "REFIT");
        else if (world.stuck(at) || !cabinWalkable(cabin, x, z, 0)) {
          const clear = world.freeSpot(at);
          this.place(p, clear && cabinWalkable(cabin, clear[0], clear[2], 0) ? { frameId, position: clear, yaw: quatYaw(p.entity.motion.orientation) } : { frameId, position: [...cabin.pad], yaw: cabin.padYaw }, "REFIT");
        }
      }
    }
    if (roomsMoved || changed.size) this.cabins.refit(ship, roomsMoved ? undefined : changed);
    const tuning = { stats: ship.stats, scoopReach: shipUtility(ship.upgrades).scoopReach };
    for (const p of ship.crew) this.send(p.id, "flight_tuning", tuning);
    this.abilitiesChanged(ship);
  }
  /** Takes the helm (the dev op `helm` from anywhere aboard; the op only beside the console). A derelict's console may be sat at too: it stays frozen and dark, its pilot's controls dropped. */
  private takeHelm(player: SystemPlayer, anywhere = false) {
    const ship = this.ship(player.shipId);
    if (!ship) throw new Error("NOT_ABOARD");
    const refused = helmTakeRefusal({
      position: player.frame.id === cabinFrame(ship.id) ? player.entity.motion.position : null, pilotId: ship.pilotId,
      ownerId: ship.ownerId, captainId: player.id, cabin: cabinOf(ship.interior), side: "SERVER", anywhere,
    });
    if (refused) throw new Error(refused);
    if (ship.pilotId !== null) this.leaveHelm(this.players.get(ship.pilotId)!);
    ship.pilotId = player.id;
    this.enemies.pilotChanged(ship.id);
    this.place(player, { frameId: SPACE_FRAME, position: [...ship.state.position], yaw: 0 }, "HELM_TAKE");
    this.cabins.seat(ship, player);
    this.mirrorPilot(ship);
    this.placed(ship);
  }
  private leaveHelm(player: SystemPlayer) {
    const ship = this.ship(player.shipId);
    if (!ship) throw new Error("NOT_AT_HELM");
    const refused = helmLeaveRefusal(ship.pilotId, player.id);
    if (refused) throw new Error(refused);
    this.races.end(player.id, "INTERACTION");
    this.releaseHelm(ship);
    this.place(player, { frameId: this.cabins.ensure(ship.id), position: [...cabinOf(ship.interior).helm], yaw: 0 }, "HELM_LEAVE");
  }
  /** Release held controls and guns without changing the ship's throttle or committed travel. */
  private releaseHelm(ship: Ship) {
    ship.pilotId = null;
    this.cabins.seat(ship, null);
    this.enemies.pilotChanged(ship.id);
    ship.guns.stop();
    ship.guns.clear();
    ship.input = IDLE_INPUT;
  }
  /** The zone below a docked ship and its unlocked pads, main first; null undocked. */
  private padsBelow(player: SystemPlayer, ship: Ship): { zoneId: string; pads: Destination[] } | null {
    const station = this.dockOf(ship);
    if (!station) return null;
    const zone = CONTENT.zones[station.zone]!;
    const pads = unlockedPads(zone, zonePads(this.env.db, player.id, zone.id));
    pads.sort((a, b) => Number(!!b.main) - Number(!!a.main));
    return { zoneId: zone.id, pads: pads.map(pad => ({ kind: "PAD", id: pad.id, zoneId: zone.id, name: pad.name })) };
  }

  private navigation(player: SystemPlayer): { destinations: Destination[]; blocked: NavigationBlock | null } {
    const ship = this.ship(player.shipId);
    if (!ship) return { destinations: [], blocked: "NOT_DOCKED" };
    const below = this.padsBelow(player, ship);
    const pads = below?.pads ?? [];
    if (ship.ownerId !== player.id) {
      const own = shipOf(this.env.db, player.id)!;
      return { destinations: [{ kind: "SHIP", id: own.id, name: "Your Ship", hull: own.hull }, ...this.inCombat(ship) ? [] : pads], blocked: null };
    }
    const ships = this.beamable(player, ship).map((other): Destination => ({ kind: "SHIP", id: other.id, name: `${other.ownerName}'s Ship`, hull: other.hull }));
    return {
      destinations: [...pads, ...ships],
      blocked: !below && !ships.length ? "NOT_DOCKED" : this.inCombat(ship) ? "IN_COMBAT" : null,
    };
  }
  /** Whether `ownerId`'s ship welcomes captain `id` aboard: their party member or friend (Visits.board takes the same consent at the beam). */
  private welcomes(ownerId: string, id: string): boolean {
    return this.env.party(id).includes(ownerId) || friendOf(this.env.db, ownerId, id);
  }
  /** The live ships `player` may beam to from `own`: a welcoming captain's, within REACH.ship, none while either is destroyed or on a committed ride. */
  private beamable(player: SystemPlayer, own: Ship): Ship[] {
    if (own.derelict || own.flightPath) return [];
    return [...this.ships.values()].filter(other => other !== own && other.ownerId !== player.id && !other.derelict && !other.flightPath &&
      withinBoundary(own.state.position, other.state.position, 0, REACH.ship.metres) && this.welcomes(other.ownerId, player.id));
  }

  private beamShip(player: SystemPlayer, shipId: string) {
    const own = this.ship(player.shipId);
    if (!own || own.ownerId !== player.id) throw new Error("NOT_ABOARD");
    // A ship is out only while its captain is aboard: an absent captain's has nothing to beam to.
    const host = this.ships.get(shipId);
    if (!host || host === own) throw new Error("NO_SHIP");
    if (own.derelict || host.derelict) throw new Error("DESTROYED");
    if (own.flightPath || host.flightPath) throw new Error("IN_FLIGHT_PATH");
    if (!this.welcomes(host.ownerId, player.id)) throw new Error("NOT_ALLOWED");
    if (!withinBoundary(own.state.position, host.state.position, 0, REACH.ship.metres)) throw new Error("OUT_OF_RANGE");
    if (this.inCombat(own)) throw new Error("IN_COMBAT");
    this.races.end(player.id, "INTERACTION");
    own.leftFrom = player.frame.id === SPACE_FRAME ? "HELM" : "CABIN";
    this.env.publish("ship_visit_board", { id: player.id, ownerId: host.ownerId, shipId: host.id });
  }
  private sendNavigation(player: SystemPlayer) {
    this.send(player.id, "navigation", this.navigation(player));
  }
  /** The interact key asks for an authoritative list; the client explicitly chooses where to beam. */
  private transport(player: SystemPlayer) {
    return { navigation: this.navigation(player) };
  }
  /**
 * Docked, the owner beams down to the requested unlocked pad of the zone below, and everyone aboard
 * goes with them; their ship, its owner gone, is put away (putAway). A guest beams down alone, out of a fight.
 */
  private beamDown(player: SystemPlayer, padId: string) {
    const ship = this.ship(player.shipId);
    if (!ship) throw new Error("NOT_ABOARD");
    if (ship.derelict) throw new Error("DESTROYED");
    const visiting = ship.ownerId !== player.id, below = this.padsBelow(player, ship);
    const refused = this.navigation(player).blocked ?? (!below ? "NOT_DOCKED" : visiting && this.inCombat(ship) ? "IN_COMBAT" : null);
    if (refused || !below) {
      this.sendNavigation(player);
      throw new Error(refused ?? "NOT_DOCKED");
    }
    const pad = below.pads.find(pad => pad.id === padId);
    if (!pad) throw new Error("PAD_LOCKED");
    const to = { kind: "ZONE", id: below.zoneId } as const, arrival = { kind: "BEAM", padId: pad.id } as const;
    if (visiting) {
      this.endVisit(player);
      ship.crew.delete(player);
      this.env.transfer(player.id, to, arrival);
      return;
    }
    this.races.end(player.id, "INTERACTION");
    ship.leftFrom = player.frame.id === SPACE_FRAME ? "HELM" : "CABIN";
    for (const guest of [...ship.crew]) if (guest !== player) {
      this.endVisit(guest);
      ship.crew.delete(guest);
      this.env.transfer(guest.id, to, arrival);
    }
    this.persist(player);
    this.characters.saveChanges(player.character);
    this.env.transfer(player.id, to, arrival);
  }
  /** Outside committed travel, visitors can go home without beam range, owner presence or party membership; from a derelict's console too. */
  private leaveVisit(player: SystemPlayer) {
    const ship = this.ship(player.shipId);
    const seated = ship?.derelict && ship.pilotId === player.id && player.frame.scene === "HELM";
    if (!ship || !seated && (player.frame.scene !== "INTERIOR" || player.frame.id !== cabinFrame(ship.id))) throw new Error("NOT_ABOARD");
    if (ship.ownerId === player.id) throw new Error("NOT_ALLOWED");
    if (ship.flightPath) throw new Error("IN_FLIGHT_PATH");
    this.sendHome(player, ship);
  }
  private endVisit(player: SystemPlayer) {
    if (!this.visits.get(player.id)?.visit) return;
    this.visits.delete(player.id);
    this.env.publish("ship_visit_end", { id: player.id });
  }
  /**
   * A guest leaves `from`: for their own ship, which comes out beside it (in its region's shard), or, when `from` is a
   * derelict, at the guest's own nearest charted harbour rather than beside a wreck.
   */
  private sendHome(player: SystemPlayer, from: Ship | null) {
    this.endVisit(player);
    from?.crew.delete(player);
    const own = shipOf(this.env.db, player.id)!;
    if (from && !this.ships.has(own.id)) {
      own.state = from.derelict ? harbourState(this.haven(player.id, from.state.position), this.random) : besideState(from, own.hull);
      own.region = from.region;
      saveShip(this.env.db, own);
    }
    const at = (this.ships.get(own.id)?.state ?? own.state).position;
    this.env.transfer(player.id, spaceShard(at), { kind: "RECALL", shipId: own.id, zoneId: null });
  }

  // ------------------------------------------------------------------------------------------------ simulation

  /** The pilot's entity rides with the ship: interest in open space is measured from it. */
  private mirrorPilot(ship: Ship) {
    const pilot = ship.pilotId ? this.players.get(ship.pilotId) : undefined;
    if (!pilot) return;
    pilot.entity.motion = ship.entity.motion;
    pilot.entity.asOf = ship.entity.asOf;
  }
  /** The ship's state changed: its entity follows, and a moved pose is due a look at the next feed. */
  private publishShip(ship: Ship) {
    const s = ship.state, was = ship.entity.motion;
    if (s.position.some((v, i) => v !== was.position[i]) || s.orientation.some((v, i) => v !== was.orientation[i])) {
      this.exterior.changed();
    }
    ship.entity.motion = {
      position: [...s.position], velocity: [...s.velocity], orientation: [...s.orientation],
      acceleration: [0, 0, 0], angularVelocity: [-s.spin[0], -s.spin[1], s.spin[2]], locomotion: "AIRBORNE",
    };
    ship.entity.asOf = this.env.now();
    const activity = this.activityOf(ship);
    if (activity !== ship.entity.activity) {
      ship.entity.activity = activity;
      this.publish(ship.entity);
    }
  }
  /**
   * A pilot's report of their own flight (shared/pilot.ts): taken when the hull could have flown it (FlightGuard), its impact
   * costing the Shields as reported; otherwise refused, and the shard's own state starts a new context their client takes.
   * A committed ride keeps its route whatever the pilot does, so a report on one carries its roll alone.
   */
  private report(player: SystemPlayer, d: Record<string, unknown>, meta: CommandMeta): false {
    const ship = this.ship(player.shipId), update = cleanFlightUpdate(d);
    if (!ship || ship.pilotId !== player.id) throw new Error("NOT_AT_HELM");
    if (!update) throw new Error("INVALID_INPUT");
    // A derelict answers to nobody: its pilot's reports are dropped until it is towed home.
    if (ship.derelict || update.context !== ship.context || update.seq <= ship.seq) return false;
    const now = this.env.now();
    ship.seq = update.seq;
    ship.reportedAt = now;
    ship.silent = false;
    const taken = ship.flightPath
      ? ship.guard.roll(ship.rideRoll, update.state, ship.stats, now, meta)
      : ship.guard.check(ship.state, update.state, update.impact, ship.stats, this.world, now, meta);
    if (typeof taken === "string") {
      this.placed(ship, true);
      return false;
    }
    if (ship.flightPath) {
      ship.input = { ...IDLE_INPUT, roll: update.input.roll };
      ship.rideRoll = taken;
      return false;
    }
    ship.state = taken;
    ship.input = update.input;
    ship.stateAt = now;
    this.collided(ship, update.impact);
    return false;
  }
  /** Nobody flies it: it flies on under idle controls, its throttle held, from its state's time to now in bounded steps. */
  private coast(ship: Ship, now: number) {
    const seconds = (now - ship.stateAt) / 1000, steps = Math.ceil(seconds / FLIGHT_CONTROL.maxSeconds);
    ship.stateAt = now;
    ship.input = IDLE_INPUT;
    for (let i = 0; i < steps; i++) {
      const step = stepShip(this.system, ship.state, IDLE_INPUT, ship.stats, seconds / steps, this.world);
      ship.state = step.state;
      this.collided(ship, step.impact);
    }
  }
  private collided(ship: Ship, impact: number) {
    if (impact <= 0) return;
    ship.impact = Math.max(ship.impact, impact);
    collisionShields(ship.defense, ship.maxDefense.shields, ship.stats.maxSpeed, impact);
    this.defenseChanged(ship);
  }
  protected override onTick(now: number, dt: number) {
    if (now >= this.sampleAt) {
      this.sampleAt = now + ANALYTICS.positionMs;
      for (const player of this.players.values()) {
        const ship = this.ship(player.shipId);
        if (!ship || ship.derelict || player.entity.afk) continue;
        const [x, y, z] = ship.state.position;
        this.characters.record(player.character, "pos", { x, y, z, area: null });
      }
    }
    for (const ship of [...this.ships.values()]) {
      if (ship.derelict) {
        if (now >= ship.derelict.until) this.tow(ship);
        continue;
      }
      // Empty saved pools enter the same defeat flow as a live fatal hit, never regeneration.
      if (ship.defense.shields <= 0) {
        this.destroyed(ship);
        continue;
      }
      // Recovery starts on combat exit.
      const max = ship.maxDefense;
      const fatigued = !ship.flightPath && inFatigueSpace(SOL_REGION_EDGES, ship.state.position);
      if (!fatigued && !this.inCombat(ship) && regen(ship.defense, max, dt)) this.defenseChanged(ship);
      // The pilot fell silent: the gap since their last report is flown, then the shard takes the ship in a new context,
      // placed as any move of the shard's own: their client snaps to it, as on a reconnection, never easing over it.
      if (ship.pilotId !== null && !ship.silent && !ship.flightPath && now - ship.reportedAt > PILOT_SILENT_MS) {
        this.coast(ship, now);
        this.placed(ship);
        ship.silent = true;
      }
      // A stopped, unpowered ship can rest. A selected throttle must still launch it without a pilot, and a silent
      // pilot's ship flies on as nobody's does.
      const unpiloted = ship.pilotId === null || ship.silent;
      if (!ship.flightPath && unpiloted && ship.state.throttle === 0 && speedOf(ship.state) < 0.01 && Math.hypot(...ship.state.spin) < 0.001) {
        if (ship.state.velocity.some(v => v !== 0) || ship.state.spin.some(v => v !== 0)) {
          this.stopShip(ship);
          this.publishShip(ship);
        }
        if (fatigued) this.deepSpace(ship, dt);
        ship.stateAt = now;
        continue;
      }
      // A pilot flies their own ship and reports it (`report`); nobody's flies on alone; travel keeps its committed route.
      const riding = ship.flightPath !== null;
      if (riding) this.advanceFlightPath(ship, now);
      else if (unpiloted) this.coast(ship, now);
      if (fatigued) this.deepSpace(ship, dt);
      this.publishShip(ship);
      if (!riding && ship.pilotId !== null) this.helmQuests(ship);
      this.mirrorPilot(ship);
      if (!riding && ship.pilotId !== null) this.discover(ship, ship.from);
    }
    this.gunnery(now);
    this.fight(dt);
    // Publish each ship's updated state, including idle cabins.
    for (const ship of this.ships.values()) {
      this.sendState(ship);
      ship.impact = 0;
    }
    this.trades.sweep();
    this.shares.sweep();
    for (const player of this.players.values()) if (expireBuffs(player.character, now)) this.characters.flush(player.character);
    this.mine(dt);
    this.expireWrecks(now);
    this.exterior.expire(now);
    this.raceTick(now);
    // What the next tick's scoops, rings and races take from: where each ship is now.
    for (const ship of this.ships.values()) {
      ship.from = [...ship.state.position];
      ship.fromAt = ship.stateAt;
      // One look at the cores places the ship: deep space keeps the region last left (Quick Warp's way back), and the
      // nearest core's region is the shard that holds it.
      const core = nearestCore(this.system, ship.state.position)!;
      if (distance(ship.state.position, core.center) <= core.radius) ship.region = core.regionId;
      this.handOff(ship, now, core.regionId);
    }
    this.cabins.tick(now, dt);
    this.exterior.feedWindows(now);
    this.exterior.refreshTraffic(now);
    this.exterior.pass(now);
  }
  private regionArrival(player: SystemPlayer, ship: Ship): Arrival {
    return { kind: "REGION", shipId: ship.id, helm: ship.pilotId === player.id,
      position: [...player.entity.motion.position], yaw: quatYaw(player.entity.motion.orientation) };
  }
  /**
   * A ship in another region `region` (arrived from a Warp, towed, moved by a dev op) goes to that region's shard: its
   * captain is handed over and their guests follow (`leave`); a refused handoff is tried again after HANDOFF_RETRY_MS.
   * A committed ride is handed over only at its endpoint; the destination releases its controls.
   */
  private handOff(ship: Ship, now: number, region: string) {
    if (ship.flightPath && now < ship.flightPath.arrivesAt || ship.derelict || now - ship.handoffAt < HANDOFF_RETRY_MS) return;
    if (region === this.region) {
      ship.handoff = null;
      return;
    }
    const to = regionShard(region);
    const captain = [...ship.crew].find(p => p.id === ship.ownerId);
    if (!captain) return;
    ship.handoff = to;
    ship.handoffAt = now;
    this.persist(captain);
    this.env.transfer(captain.id, to, this.regionArrival(captain, ship));
  }
  /** The enemies' tick: what they fire goes to the pilots near; what hits a ship lands on it. */
  private fight(dt: number) {
    if (!this.enemies.active) return;
    const ships: FightShip[] = [];
    for (const s of this.ships.values()) ships.push({
      id: s.id, from: s.from, position: s.state.position, velocity: s.state.velocity, radius: CONTENT.ships[s.hull]!.radius, level: s.level,
      state: s.state, stats: s.stats,
      targetable: s.pilotId !== null && !s.flightPath && !this.sandbox?.invulnerable(s) && !s.derelict,
    });
    const { fired, hits } = this.enemies.tick(dt, ships, this.respawnPositions());
    for (const bolt of fired) for (const other of this.ships.values())
      if (withinBoundary(other.state.position, bolt.origin, 0, GUNNERY.seen))
        for (const viewer of other.crew)
          this.send(viewer.id, "space_bolt", { shipId: bolt.id, origin: bolt.origin, velocity: bolt.velocity, at: bolt.at, targetId: bolt.targetId, kind: "GUN" });
    for (const hit of hits) this.shipHit(hit);
  }
  /**
 * Mining's tick: flown ships scoop the fragments they may take as they pass through them (their own party's, or
 * anyone's), each once, into that pilot's inventory; a pilot flying through one their full bags can't take is told
 * (throttled), the fragment left floating; taps let go are announced, and broken rocks that come back.
 */
  private mine(dt: number) {
    const miners = [];
    for (const s of this.ships.values()) if (s.pilotId !== null && !s.flightPath && !s.derelict) {
      const character = this.players.get(s.pilotId)!.character;
      miners.push({ id: s.id, pilotId: s.pilotId, from: s.from, to: s.state.position, reach: shipUtility(s.upgrades).scoopReach, inventory: () => slotsOf(character) });
    }
    const { scoops, full, restored, untapped } = this.mining.tick(dt, miners, this.respawnPositions());
    const now = this.env.now();
    for (const shipId of full) {
      const pilot = this.players.get(this.ships.get(shipId)!.pilotId!);
      if (!pilot || now - pilot.bagsFullAt < BAGS_FULL_WARN_MS) continue;
      pilot.bagsFullAt = now;
      this.send(pilot.id, "bags_full", {});
    }
    if (scoops.length) this.env.db.transaction(() => {
      for (const { shipId, itemId, fragmentId, position, source } of scoops) {
        const ship = this.ships.get(shipId)!, pilot = this.players.get(ship.pilotId!);
        if (!pilot) continue;
        addItems(pilot.character, [{ item: itemId, quantity: 1 }]);
        this.send(pilot.id, "salvage_scooped", { itemId, count: 1, fragmentId, position });
        if (toldToParty(itemId))
          this.env.publish("party_loot", { id: pilot.id, name: pilot.character.name, itemId, count: 1 } satisfies ServerEvents["party_loot"]);
        this.characters.record(pilot.character, "item", { item: itemId, count: 1, source: source ? "MINED" : "SCOOPED" });
        this.questEvent(pilot, { kind: "GET", target: itemId });
        // Only mined fragments carry an award. Kill loot and fallen captains' salvage cannot pay mining XP.
        if (source) this.characters.awardXp(pilot.character, source.xp, "PICKUP", itemId);
        this.characters.derive(pilot.character);
        this.characters.flush(pilot.character);
      }
      for (const shipId of this.derelictWrecks.keys()) this.saveWreckOf(shipId);
      for (const ship of this.ships.values()) if (ship.derelict)
        this.rememberWreck(ship.id, ship.derelict, ship.state.position, ship.state.orientation);
    })();
    if (untapped) this.sendRockTaps();
    if (restored.length) {
      for (const p of this.players.values()) this.send(p.id, "rocks_restored", { ids: restored });
      for (const id of restored) {
        const rock = this.mining.rock(id)!;
        this.exterior.showRockHealth(id, rock.health, rock.health);
      }
      for (const ship of this.ships.values()) {
        const near = restored.some(id => {
          const rock = this.mining.rock(id)!.rock;
          return distance(ship.state.position, rock.position) <= rockSolid(rock) + ship.stats.keel + ship.stats.radius;
        });
        if (!near || !clearFlightOverlap(ship.state, ship.stats, this.world)) continue;
        this.placed(ship);
        this.publishShip(ship);
        this.mirrorPilot(ship);
      }
    }
  }
  /** Race's tick (race.ts): only manually flown segments may cross gates. */
  private raceTick(now: number) {
    const movers = [...this.ships.values()].filter(s => s.pilotId !== null).map(s => ({
      characterId: s.pilotId!, name: this.players.get(s.pilotId!)?.character.name ?? s.ownerName,
      from: s.from, to: s.state.position, fromAt: s.fromAt, toAt: s.stateAt, flying: !s.flightPath,
    }));
    this.races.tick(now, movers);
  }
  /** The character's party members whose own ship is within MINE.wingRange of the character's ship. */
  private wingmatesNear(characterId: string): string[] {
    const ship = this.ship(this.players.get(characterId)?.shipId ?? null);
    if (!ship) return [];
    return this.env.party(characterId).filter(memberId => {
      const member = memberId !== characterId ? this.players.get(memberId) : undefined, own = member && this.ship(member.shipId);
      return !!own && own.ownerId === memberId && withinBoundary(own.state.position, ship.state.position, 0, MINE.wingRange);
    });
  }
  /** Rocks tapped by someone outside `viewerId`'s party: greyed for them, their fragments not theirs. */
  private foreignTaps(viewerId: string): string[] {
    return [...this.mining.taps].filter(([, tapper]) => !this.env.party(tapper).includes(viewerId)).map(([id]) => id);
  }
  /** Each player hears the rocks now tapped by someone outside their party. */
  private sendRockTaps() {
    for (const p of this.players.values()) this.send(p.id, "rock_taps", { ids: this.foreignTaps(p.id) });
  }
  /** Enemies use viewer-relative hostility and grey taps, just like ground fights. */
  protected override seenBy(entity: Entity, viewerId: string): Entity {
    if (entity.spaceEnemy) {
      const enemy = this.enemies.enemy(entity.id), tapper = enemy?.tapper ?? null;
      const party = this.env.party(viewerId);
      const pilot = enemy?.target ? this.ships.get(enemy.target)?.pilotId : null;
      const hostile = !!enemy && (enemy.disposition === "HOSTILE" ||
        (!enemy.returning && party.some(id => enemy.attackers.has(id) || id === pilot)));
      const tapped = tapper !== null && !this.env.party(tapper).includes(viewerId);
      return { ...entity, hostile, ...(tapped ? { spaceEnemy: { ...entity.spaceEnemy, tapped: true } } : {}) };
    }
    return entity;
  }
  /** A kill's loot shows only to the pilot it was rolled for, a fallen captain's salvage only as its rights allow. */
  protected override sees(entity: Entity, viewerId: string): boolean {
    return !entity.salvage || this.mining.shows(entity.id, viewerId);
  }
  /** Everyone aboard a manually flown ship charts its swept segment; flight-path rides never chart new places. */
  private discover(ship: Ship, from = ship.state.position) {
    if (ship.flightPath) return;
    const found = discoveriesAt(this.system, ship.state.position, from);
    if (!found.length) return;
    for (const player of ship.crew) for (const waypoint of found) {
      if (player.character.discoveries.has(waypoint.id)) {
        this.questEvent(player, { kind: "GO", target: waypoint.id, place: { kind: "SPACE", target: waypoint.id } });
        continue;
      }
      if (this.characters.discover(player.character, waypoint.id, { kind: "SPACE", target: waypoint.id })) {
        this.characters.flush(player.character);
        this.send(player.id, "discovered", { placeId: waypoint.id, name: waypoint.name });
      }
    }
  }

  protected override publish(entity: Entity, placed = false) {
    super.publish(entity, placed);
    const frame = this.frameOf(entity.id);
    if (frame) this.exterior.publish(entity, frame, placed);
  }

  protected override spawn(entity: Entity, frameId: string) {
    super.spawn(entity, frameId);
    this.exterior.publish(entity, this.frames.get(frameId)!, true);
  }

  protected override despawn(id: string, reason: EntityLeaveReason) {
    this.exterior.remove(id, reason);
    super.despawn(id, reason);
  }

  // ------------------------------------------------------------------------------------------------ feeds

  protected override onFeed(topic: string, d: unknown) {
    if (topic === "ship_active") {
      const { shipId } = d as { shipId: string };
      if (this.exterior.lingeringShips.delete(shipId)) this.despawn(shipId, "TRANSFERRED");
      return;
    }
    if (topic === "ship_board_check") {
      const request = d as ShipBoardingRequest, ship = this.ships.get(request.shipId);
      const reason = !ship || ship.ownerId !== request.ownerId ? "NO_SHIP"
        : this.dockOf(ship)?.zone !== request.zoneId ? "OUT_OF_RANGE" : null;
      this.env.publish("ship_board_checked", { id: request.id, requestId: request.requestId, reason });
      return;
    }
    if (topic === "ship_visits") {
      const { id, ...state } = d as ShipVisitState & { id: string };
      const previous = this.visits.get(id)?.visit;
      if (state.visit) this.visits.set(id, state);
      else this.visits.delete(id);
      const player = this.players.get(id), ship = player && this.ship(player.shipId);
      if (previous && !state.visit && player && ship?.id === previous.shipId && ship.ownerId !== id) this.sendHome(player, ship);
      return;
    }
    // A party changed: every tap is read from its tapper's party as it is now.
    if (topic === "party") {
      this.enemies.partyChanged();
      this.sendRockTaps();
      return;
    }
    const { shipId } = d as { shipId?: string };
    if (typeof shipId !== "string") return;
    if (topic === "ship_changed") this.refit(shipId);
  }
}
