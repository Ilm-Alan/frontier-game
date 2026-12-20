// The zone shard: one handcrafted zone— its NPCs and interactables from the zone file,
// its enemies (encounters.ts), player combat (combat.ts), loot, vendors, quests, consumables, death and respawn, and
// the beam up to the ship from a transporter pad. Built on ShardBase (players, frames, interest, movement) and the
// character state every shard shares (character/).
import { CONTENT, type AbilityStatusId, type EnemyAttack, type PartItem, type ModItem, type Zone, type ZoneContainer } from "../../shared/content";
import { incapacitated, kitUses, resolveKit, resourceAt, resourceDefs, runSpeed, startValue, type Kit, type KitEffectOf } from "../../shared/abilities";
import { ENEMY_VERBS } from "../../shared/enemy-verbs";
import { flightMs } from "../../shared/shots";
import { zoneEmoteRefusal } from "../../shared/emote-rules";
import { isSalvage } from "../../shared/inventory";
import { REMAINS } from "../../shared/remains";
import { lootPicks, rollLoot, toldToParty } from "../../shared/loot";
import type { CommandResult, Vec3 } from "../../shared/protocol/envelope";
import type { Arrival, Destination, Entity, Motion, NavigationBlock, ServerEvents } from "../../shared/protocol/entities";
import { LOCAL_RANGE, motionAt, npcEntityId, quatYaw, yawQuat } from "../../shared/protocol/entities";
import { ZONE_COMMANDS, type CombatView, type Stack } from "../../shared/protocol/zone";
import { lookAt, objectiveOpen, shopOnly, starterWanted, toBuy } from "../../shared/quests";
import { mainPad, padAt, unlockedPads } from "../../shared/pads";
import { interactionDistance, PAD_REACH, REACH } from "../../shared/reach";
import { SEATS } from "../../shared/emotes";
import { INPUT_AGE_MS } from "../../shared/rewind";
import { Serial } from "../shard/serial";
import type { ActionId } from "../../shared/protocol/ids";
import {
  CHARACTER, COMBAT, CREDIT_RADIUS, attackReach, characterStats, distance, enemyAttack, enemyStats, landedHit,
  WORK_SECONDS, reachSpan,
} from "../../shared/rules";
import { buyPrice, vendorBuys, vendorStock } from "../../shared/vendors";
import { openGround } from "../../shared/world";
import { zoneCabinetInReach } from "../../shared/arcade";
import type { PayDirtKeys } from "../../shared/paydirt";
import { Arcade } from "../system/arcade";
import { groundAreaAt } from "../../shared/ground-areas";
import { Characters } from "../character";
import { Trades } from "../character/trade";
import { QuestShares } from "../character/sharing";
import { CharacterPanels } from "../character/panels";
import { hearMusic } from "../character/music";
import { musicArea } from "../../shared/music";
import { appearanceOf, equipmentWorn, slotsOf, type Character } from "../character/character";
import { countItem, gearBlocked, packed, takeStack } from "../../shared/loadout";
import { buffedCombat, endBuff, expireBuffs, restoreMeter, useBlocked, useConsumable } from "../../shared/item-use";
import { accept, containerFinds, counting, questView, talked, wanted } from "../character/quests";
import type { CommandMeta, LeaveReason, ShardEnv } from "../shard/api";
import { ShardBase, type Placement, type Player } from "../shard/base";
import { newGuard } from "../shard/movement";
import { INTEREST } from "../shard/interest";
import { friendOf, saveEach } from "../shard/store";
import type { DockedShip } from "../../shared/protocol/space";
import { shipById, shipOf } from "../system/ships";
import { customizeShip, shipCustomizationView } from "../ship-customization";
import { spaceShard } from "../shard/addresses";
import { Treasures, type Pile, type Treasure } from "./chests";
import { Combat, newCombatView, newResources, settle, type Fighter, type Training } from "./combat";
import { devOps } from "./dev";
import { ZoneSandbox } from "./sandbox";
import { Encounters, zoneSlots, type Bot } from "./encounters";
import { NpcWalks } from "./npc-walks";
import { record, type Sample } from "./history";
import { deleteBody, loadBodies, loadVitals, saveBody, saveVitals } from "./persist";
import { worldFor, type ZoneWorld } from "./world";
import { sellToVendor, vendorTrade, type VendorOp } from "../vendor-trade";
import { SOL, stationOfZone } from "../../shared/space";
import { TRADE } from "../../shared/refusals";
import { ANALYTICS, fraction } from "../analytics/events";

/** Whether two JSON-shaped values serialize alike: same keys in the same order (undefined-valued keys are absent), equal leaves. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const xs = Object.keys(x), ys = Object.keys(y);
  let i = 0, j = 0;
  for (;;) {
    while (i < xs.length && x[xs[i]!] === undefined) i++;
    while (j < ys.length && y[ys[j]!] === undefined) j++;
    if (i === xs.length || j === ys.length) return i === xs.length && j === ys.length;
    if (xs[i] !== ys[j] || !sameJson(x[xs[i]!], y[ys[j]!])) return false;
    i++; j++;
  }
}

export interface ZonePlayer extends Player, Fighter {
  c: Character;
  history: Sample[];
  combat: CombatView;
  /** Each CombatView key as last sent to the player (a copy): `combat` carries only the keys that changed since. */
  sentCombat: Partial<Record<keyof CombatView, unknown>>;
  /** The area (room) the player stands in, or null between rooms. */
  area: string | null;
  /** Where they stood when their area was last worked out: it is worked out again only once they have moved. */
  located: Vec3 | null;
  dropped: ServerEvents["salvage_dropped"] | null;
  /** The conversation under way (a quest giver's, a vendor's or a greeting), until its window closes (`talk_end`). */
  talk: { id: string; npcId: string } | null;
  /** The channel (its action id) in which the player asked to take everything the chest gives when it opens. */
  takeAll: ActionId | null;
}
/**
 * A fallen captain's body: their salvage, whose body it is and whether they are still down for it, and who may take
 * from it (fixed at the fall, shared/remains.ts).
 */
export interface Body extends Pile { owner: string; waiting: boolean; shares: ReadonlySet<string> }
/** Party frames hear a member's vitals at most this often. */
const VITALS_MS = 250;
/** A training target's shields, always full: what its bar reads. */
const TRAINING_SHIELDS = 1000;

export class ZoneShard extends ShardBase<ZonePlayer> {
  readonly zone: Zone;
  readonly world: ZoneWorld;
  readonly characters: Characters;
  /** The arcade at the zone's own cabinets (`Zone.cabinets`): the same tries and prizes as aboard, each captain's own. */
  private readonly arcade: Arcade;
  readonly encounters: Encounters;
  readonly combat: Combat;
  /** Its casts, shots, hits and enemy lives, numbered for its clients (serial.ts). */
  readonly serial = new Serial();
  private readonly trades: Trades<ZonePlayer>;
  private readonly shares: QuestShares<ZonePlayer>;
  private readonly panels: CharacterPanels<ZonePlayer>;
  private readonly sandbox?: ZoneSandbox;
  private readonly armedKits = new WeakMap<ZonePlayer, Kit>();
  private readonly heldMotion = new WeakSet<ZonePlayer>();
  /** Each person's entity by NPC id: where they stand now (a walking one moves). */
  readonly npcs = new Map<string, Entity>();
  /** The people who walk a round (content `Zone.npcs[].walk`): their entities move, so reach and arrival follow them. */
  private readonly walks: NpcWalks;
  private readonly objects = new Map<string, Entity>();
  /** The vitals last sent to each player's party (party_vitals), and when they may next go. */
  private readonly vitalsSent = new Map<string, string>();
  private vitalsAt = 0;
  /** When every captain's position is next sampled for analytics. */
  private sampleAt = 0;
  /** The zone instance's treasure chests: where each stands, its shared loot and who has opened it (chests.ts). */
  readonly treasures: Treasures;
  /**
   * Quest containers by entity id, always there, a scattered find's every place its own: who has opened each since the
   * zone came up (they see it open, and it shows them its loot window at once), who has that window open, and who has
   * `taken` from a scattered find's place. What it holds for a captain derives from their eligible quests and carried
   * items alone (containerFinds); a place of a scattered find they have taken from holds nothing while they carry any.
   */
  private readonly containers = new Map<string, { definition: ZoneContainer; entity: Entity; opened: Set<string>; taken: Set<string>; viewers: Set<string> }>();
  /** Training targets by entity id: struck by anyone, credited to each striker alone. */
  private readonly training = new Map<string, Training>();
  /** Fallen captains' bodies by entity id, until they expire (`corpseExpiresAt`); the captain is made to respawn then. */
  readonly bodies = new Map<string, Body>();
  private readonly touched = new Set<Entity>();
  /** Each space (room or open ground) belongs to this world's own zone area. */
  private readonly areaOfSpace: readonly (string | null)[];
  /** The ships docked at this zone's station, their owners aboard (the window feed's `docked`): V's group and friends' ships. */
  private docked: DockedShip[] = [];
  /** `docked` as last relayed: the system shard's keepalive repeats an unchanged list. */
  private dockedKey = "";
  /** A seam for tests: the dice. */
  random: () => number = Math.random;

  constructor(env: ShardEnv) {
    super(env, ZONE_COMMANDS);
    const zone = CONTENT.zones[env.address.id];
    if (!zone) throw new Error(`no zone ${env.address.id}`);
    this.zone = zone;
    this.world = worldFor(zone);
    // Startup load beats a hitch: every walk from the spawns is found now, never by the first chase across a room. Open
    // ground's walks are found by the build (navigation.ts `GroundWalks`): its floor is half-metre cells by the million.
    if (!openGround(zone)) for (const spawn of zone.spawns) for (const point of spawn.points) this.world.navigation.chart([...point.position]);
    const { ground, sight } = this.world;
    this.addFrame({ id: zone.id, scene: "ZONE", collision: ground, sight, ...openGround(zone) ? { range: INTEREST.openGround } : {} });
    this.areaOfSpace = this.world.areaOfSpace;
    const now = env.now();
    this.characters = new Characters({ db: env.db, send: env.send, now: env.now, wallNow: env.wallNow, record: env.record, scope: `ZONE:${zone.id}`,
      levelled: (c) => {
        const player = this.players.get(c.id);
        if (player) this.levelled(player, env.now());
        else this.send(c.id, "level_up", { sourceId: c.id, level: c.level });
      },
      upgradesLearned: c => env.publish("ship_changed", { shipId: shipOf(env.db, c.id)!.id }),
      questsSent: c => this.partyQuests(c) });
    this.arcade = new Arcade({ db: env.db, characters: this.characters, now: () => env.now(), wallNow: env.wallNow });
    this.trades = new Trades({
      db: env.db, characters: this.characters, players: this.players, character: p => p.c,
      now: env.now, send: (id, op, d) => this.send(id, op, d),
      unavailable: p => p.combat.defeated ? TRADE.DEFEATED
        : p.combat.inCombat || this.encounters.inCombat(p.id) ? TRADE.IN_COMBAT
        : p.combat.cast || p.combat.queued || p.entity.channel ? TRADE.BUSY : null,
      changed: p => this.changed(p, env.now()),
    });
    this.shares = new QuestShares({
      db: env.db, characters: this.characters, players: this.players, character: p => p.c, party: id => env.party(id),
      near: (a, b) => a.frame === b.frame && distance(a.entity.motion.position, b.entity.motion.position) <= LOCAL_RANGE.ground,
      busy: p => this.trades.busy(p.id) || !!p.talk,
      inCombat: p => p.combat.inCombat || this.encounters.inCombat(p.id),
      now: env.now, send: (id, op, d) => this.send(id, op, d),
      changed: p => this.changed(p, env.now()),
    });
    this.panels = new CharacterPanels({
      characters: this.characters, character: p => p.c,
      beforeEquipment: p => this.idle(p),
      weaponChanged: p => this.combat.startCooldowns(p.combat, this.kitFor(p.c.weapon), env.now()),
      changed: p => this.changed(p, env.now()),
    });
    const npcShields = characterStats(1, null, []).maxShields;
    this.walks = new NpcWalks(this.world.navigation, {
      talkers: npc => [...this.players.values()].flatMap(p => p.talk?.npcId === npc ? [p.entity.motion.position] : []),
      anyoneWithin: (at, range) => [...this.players.values()].some(({ entity: { motion: { position } } }) =>
        (position[0] - at[0]) ** 2 + (position[2] - at[2]) ** 2 <= range * range),
    });
    for (const { npc, position, yaw, seat, walk } of zone.npcs) {
      const definition = CONTENT.npcs[npc]!;
      // A seated contact is drawn sitting, the entity at the middle of the seat's cushion, as a captain at a helm is.
      const at: Vec3 = seat ? [position[0], position[1] + SEATS[seat], position[2]] : [...position];
      const entity: Entity = { id: npcEntityId(npc), kind: "NPC", npcId: npc, name: definition.name,
        motion: motionAt(at, yawQuat(yaw)), asOf: now, ...(seat ? { emote: { kind: "sit", startAt: now, on: seat } } : {}),
        shields: { value: npcShields, max: npcShields, regenPerSecond: 0, asOf: now } };
      this.npcs.set(npc, entity);
      this.spawn(entity, this.zone.id);
      if (walk) this.walks.add(npc, entity, walk, [...position], yaw, now);
    }
    for (const object of zone.interactables) {
      const entity: Entity = { id: `object-${object.id}`, kind: "OBJECT", objectId: object.id, name: object.name, motion: motionAt([...object.position]), asOf: now };
      this.objects.set(object.id, entity);
      this.spawn(entity, this.zone.id);
    }
    this.treasures = new Treasures(zone.chests, {
      spawn: (entity) => this.spawn(entity, this.zone.id), despawn: (id, reason) => this.despawn(id, reason), random: () => this.random(),
    }, now);
    for (const container of zone.containers) for (const [k, place] of [container, ...container.others ?? []].entries()) {
      const entity: Entity = { id: `chest-${container.id}${k ? `:${k}` : ""}`, kind: "CHEST", chestId: container.id, name: container.name,
        motion: motionAt([...place.position], yawQuat(place.yaw)), asOf: now };
      this.containers.set(entity.id, { definition: container, entity, opened: new Set(), taken: new Set(), viewers: new Set() });
      this.spawn(entity, this.zone.id);
    }
    for (const target of zone.training ?? []) {
      // Full shields that never go down (combat.ts hit leaves a training target untouched): its target frame and
      // nameplate draw a full bar, as a unit's do.
      const entity: Entity = { id: `training-${target.id}`, kind: "TRAINING", trainingId: target.id, name: target.name,
        motion: motionAt([...target.position], yawQuat(target.yaw)), asOf: now,
        shields: { value: TRAINING_SHIELDS, max: TRAINING_SHIELDS, regenPerSecond: 0, asOf: now } };
      this.training.set(entity.id, { entity, history: [], training: target });
      this.spawn(entity, this.zone.id);
    }
    // Bodies that lay here when the shard went down are still lying here, for as long as they had left.
    const wall = env.wallNow();
    for (const saved of loadBodies(env.db, zone.id)) {
      const expires = now + saved.expiresWall - wall;
      if (expires <= now) {
        deleteBody(env.db, zone.id, saved.id);
        continue;
      }
      const entity: Entity = { ...saved.entity, asOf: now, corpseExpiresAt: expires };
      this.bodies.set(entity.id, { entity, items: saved.items, viewers: new Set(), owner: saved.owner, waiting: saved.waiting,
        shares: new Set(saved.shares) });
      this.spawn(entity, zone.id);
    }
    this.encounters = new Encounters({
      combatants: () => this.players.values(),
      combatant: (id) => this.players.get(id),
      party: (id) => this.env.party(id),
      spawn: (entity) => this.spawn(entity, this.zone.id),
      despawn: (id, reason) => this.despawn(id, reason),
      publish: (entity) => this.touch(entity),
      broadcast: (op, d, near?: readonly Vec3[]) => this.broadcast(this.zone.id, op, d, near ? { near } : {}),
      attack: (bot, targetId, at, verb) => this.enemyAttack(bot, targetId, at, verb),
      castLanded: (bot, attack, targetId, at) => this.enemyCastLanded(bot, attack, targetId, at),
      support: (bot, support, at) => this.combat.support(bot, support, at),
      random: () => this.random(),
      serial: this.serial,
    }, zoneSlots(zone.spawns), now, zone.peaceful ?? false, this.world, !zone.instance);
    this.combat = new Combat({
      encounters: this.encounters, walls: this.world.ground.index, floors: this.world.ground,
      fighter: (id) => this.players.get(id),
      fighters: () => this.players.values(),
      random: () => this.random(),
      serial: this.serial,
      sync: (f, at) => this.sync(this.players.get(f.id)!, at),
      broadcast: (op, d, near, sync) => this.broadcast(this.zone.id, op, d as ServerEvents[typeof op], { near, sync }),
      defeated: (bot, at) => this.defeatBot(bot, at),
      training: (id) => this.training.get(id),
      trainings: () => this.training.values(),
      phaseShift: (f, distance, at, direction) => this.phaseShift(this.players.get(f.id)!, distance, at, "TELEPORT", direction),
      stopMovement: (f, at) => this.stopMovement(this.players.get(f.id)!, at),
      dotHit: (bot, f, verb, coefficient, at) => this.enemyHit(bot, f.id, at, verb, undefined, coefficient),
      party: id => this.env.party(id),
      restat: (f, at) => this.refresh(this.players.get(f.id)!, at),
      displace: (f, distance, at, direction) => this.phaseShift(this.players.get(f.id)!, distance, at, "CONTROL", direction),
      raise: (f, share, at) => this.raise(this.players.get(f.id)!, share, at),
      boon: (f, abilityId, effect, at) => this.boon(this.players.get(f.id)!, abilityId, effect, at),
      trained: (f, { training }) => this.characters.event(this.players.get(f.id)!.c,
        { kind: "HIT", target: training.id, place: { kind: "GROUND", zone: this.zone.id, target: training.id } }),
    });
    if (env.dev) {
      this.sandbox = new ZoneSandbox();
      this.devTable = { ...this.devTable, ...devOps(this, this.sandbox) };
    }
  }

  // ------------------------------------------------------------------------------------------------ joining

  protected arrive(record: { location: { frameId: string | null; position: Vec3 | null; yaw: number } }, arrival: Arrival): Placement {
    if (arrival.kind === "LOGIN" && record.location.frameId === this.zone.id && record.location.position)
      return { frameId: this.zone.id, position: record.location.position, yaw: record.location.yaw };
    const { start } = this.zone;
    if (arrival.kind === "NEW" && start) return { frameId: this.zone.id, position: [...start.position], yaw: start.yaw };
    const pad = (arrival.kind === "BEAM" && this.zone.pads.find(({ id }) => id === arrival.padId)) || mainPad(this.zone);
    return { frameId: this.zone.id, position: [...pad.position], yaw: pad.yaw };
  }
  protected createPlayer(base: Player): ZonePlayer {
    const now = this.env.now();
    const c = this.characters.load(base.id);
    // A discovery is an area of this zone; one that names no area (a connector found on its own before connectors
    // joined their rooms' places) is let go, as the system shard lets go of waypoints it no longer has.
    const stale = [...c.discoveries].filter(key => !this.zone.areas.some(area => area.id === key));
    if (stale.length) {
      for (const key of stale) c.discoveries.delete(key);
      c.dirty.add("discoveries");
      this.characters.flush(c);
    }
    const kit = this.kitFor(c.weapon);
    return Object.assign(base, {
      c, history: [], combat: newCombatView(1, now), sentCombat: {}, resources: newResources(now, c.level), kit,
      stats: characterStats(c.level, c.weapon ? { item: c.weapon.itemId } : null, equipmentWorn(c)), area: null, located: null, dropped: null, talk: null, takeAll: null,
    }) as ZonePlayer;
  }
  protected onJoin(p: ZonePlayer, arrival: Arrival) {
    const now = this.env.now();
    // Coming back to the world they left, a captain is as they left it: Shields as they stood, and still down if they fell.
    const saved = arrival.kind === "LOGIN" ? loadVitals(this.env.db, p.id) : null;
    if (saved?.defeated) {
      p.combat.defeated = true;
      p.dropped = saved.dropped && { items: saved.dropped };
    }
    this.combat.arm(p, p.kit, now);
    this.refresh(p, now);
    const shields = p.combat.shields;
    shields.value = saved ? Math.min(saved.shields, shields.max) : shields.max;
    shields.asOf = now;
    const body = saved?.defeated ? this.bodyWaiting(p.id) : undefined;
    if (body) p.entity.corpseExpiresAt = body.entity.corpseExpiresAt;
    this.mirror(p);
    record(p.history, p.entity.motion, now);
    if (arrival.kind === "NEW") this.characters.save(p.c);
    else this.characters.saveChanges(p.c);
    p.c.dirty.clear();
  }
  protected sessionExtras(p: ZonePlayer) {
    // The whole view starts the client afresh; `combat` sends only what changes after it.
    p.sentCombat = {};
    this.combatChanges(p);
    return { zone: { zoneId: this.zone.id, character: this.characters.view(p.c), combat: p.combat } };
  }
  /** A snapshot (arrival, reconnect) also brings the ships waiting outside the windows, which are sent only on change. */
  protected snapshot(p: ZonePlayer) {
    super.snapshot(p);
    this.windowShips(p);
    this.locate(p);
    if (p.combat.defeated && p.dropped) this.send(p.id, "salvage_dropped", p.dropped);
    this.trades.snapshot(p);
    this.shares.snapshot(p);
    this.partyQuests(p.c);
  }
  /** The captain's quest log as their party frame counts it (the full view rides `session_ready` here, not `character`). */
  private partyQuests(c: Character) {
    this.env.publish("party_quests", { id: c.id, quests: [...c.quests.keys()] });
  }
  /** A captain whose fall outlasted their body while they were away gets up at once. */
  override join(characterId: string, arrival: Arrival) {
    super.join(characterId, arrival);
    const p = this.players.get(characterId)!;
    if (p.combat.defeated && !this.bodyWaiting(p.id)) this.respawn(p, this.env.now());
  }
  /** Where the captain stands and how they stand: Shields as they are, and whether they are down. */
  protected override persist(p: ZonePlayer) {
    super.persist(p);
    saveVitals(this.env.db, p.id, { shields: resourceAt(p.combat.shields, this.env.now()), defeated: p.combat.defeated,
      dropped: p.combat.defeated ? p.dropped?.items ?? null : null });
  }
  protected override engaged(p: ZonePlayer) {
    return this.encounters.inCombat(p.id);
  }
  protected override emoteRefusal(p: ZonePlayer) {
    return zoneEmoteRefusal(p.combat, this.encounters.inCombat(p.id), !!p.entity.channel, this.env.now());
  }
  protected override onLogoutStart(p: ZonePlayer) {
    this.trades.cancel(p.id, TRADE.CAPTAIN_LOGGING_OUT);
    this.closeLoot(p);
  }
  protected override onDetach(p: ZonePlayer) {
    this.trades.cancel(p.id, TRADE.CAPTAIN_LEFT);
    this.closeLoot(p);
  }
  /**
 * The ships waiting at this station to `p`, for the windows' berths: their own first (put away here, it comes out at
 * this station when they beam up), then those docked here, owners aboard.
 */
  windowShips(p: ZonePlayer) {
    const own = shipOf(this.env.db, p.id)!, ships = [{ shipId: own.id, hull: own.hull }];
    for (const ship of this.docked) if (ship.ownerId !== p.id) ships.push({ shipId: ship.shipId, hull: ship.hull });
    this.send(p.id, "window_ships", { ships });
  }
  protected onLeave(p: ZonePlayer, _reason: LeaveReason) {
    this.trades.cancel(p.id, TRADE.CAPTAIN_LEFT);
    this.shares.leave(p.id);
    const now = this.env.now();
    this.combat.cancel(p, "ALL", "DISCONNECTED", now);
    this.combat.cleanup(p, now);
    this.vitalsSent.delete(p.id);
    this.combat.stopAuto(p, "DISCONNECTED", now);
    if (p.entity.channel) this.endChannel(p, "DISCONNECTED", now);
    this.encounters.forget(p.id);
    // Sandbox enemies leave with their spawner: none stays behind to fight the next player on a shared dev server.
    this.encounters.clearDev(p.id);
    this.saveTimers(p, now);
  }
  /** Buffs that ran out leave the save too. Timers are saved on every leave, so food's pause starts here. */
  private saveTimers(p: ZonePlayer, now: number) {
    p.c.buffs = p.c.buffs.filter(({ endsAt }) => endsAt > now);
    p.c.dirty.add("buffs");
    this.characters.saveChanges(p.c);
  }
  /** Captains still held when the shard stops (a dropped connection leaves its character in the world) keep their food's clock as at a leave. */
  override shutdown() {
    const now = this.env.now();
    saveEach(this.env.db, this.players.values(), (p) => this.saveTimers(p, now), (p) => `ZONE:${this.zone.id} ${p.id}`);
    super.shutdown();
  }
  protected moveSpeed(p: ZonePlayer, now: number) {
    return runSpeed(p.combat, now, p.combat.inCombat ? 0 : p.stats.mod.stride) * (p.combat.devSpeed ?? 1);
  }
  protected canMove(p: ZonePlayer) {
    return this.combat.canMove(p, this.env.now());
  }
  /** A placement (respawn, teleport) starts the player's pose history afresh; one that moves them breaks a cast or channel. */
  protected place(p: ZonePlayer, placement: Placement, reason: string) {
    const previous = p.entity.motion, now = this.env.now();
    super.place(p, placement, reason);
    p.history.length = 0;
    this.onMoved(p, previous, undefined);
    record(p.history, p.entity.motion, now);
  }
  protected onMoved(p: ZonePlayer, previous: Motion, path: Vec3[] | undefined) {
    const now = this.env.now();
    const moved = (point: Vec3) => distance(previous.position, point) > 0.005;
    if (moved(p.entity.motion.position) || path?.some(moved)) {
      if (p.combat.cast) this.combat.cancel(p, "CAST", "MOVED", now);
      if (p.entity.channel) this.endChannel(p, "MOVED", now);
    }
    record(p.history, p.entity.motion, now, p.motionSentAt);
    this.trades.sweep();
    this.locate(p);
  }
  /** Stops physical motion without rebuilding the scene or allowing old input to move a controlled player. */
  private stopMovement(p: ZonePlayer, now: number) {
    this.heldMotion.add(p);
    p.entity.motion = { ...p.entity.motion, velocity: [0, 0, 0], acceleration: [0, 0, 0],
      ...(p.entity.motion.airborneVelocity ? { airborneVelocity: [0, 0] as [number, number] } : {}) };
    p.entity.asOf = now;
    p.contextId = crypto.randomUUID();
    p.guard = { ...newGuard(now), takeoffAt: p.guard.takeoffAt, takeoffY: p.guard.takeoffY, launchSpeed: p.guard.launchSpeed };
    p.lastMotionAt = now;
    p.history.length = 0;
    record(p.history, p.entity.motion, now);
    this.broadcast(this.zone.id, "phase_shift", { sourceId: p.id, movement: this.controlled(p), reason: "CONTROL" },
      { near: [p.entity.motion.position] });
    this.touch(p.entity);
  }
  /** Sweep the full body along a straight horizontal path, stopping before the first obstruction. */
  private phaseShift(p: ZonePlayer, distance: number, now: number, reason: "TELEPORT" | "CONTROL", direction?: Vec3) {
    const previous = p.entity.motion, start = previous.position, yaw = quatYaw(previous.orientation);
    const wasHeld = this.heldMotion.delete(p);
    const length = direction ? Math.hypot(direction[0], direction[2]) : 0;
    const dx = length > 1e-6 ? direction![0] / length : Math.sin(yaw);
    const dz = length > 1e-6 ? direction![2] / length : Math.cos(yaw);
    const next: Vec3 = [...start], candidate: Vec3 = [...start], ground = this.world.ground;
    const steps = Math.ceil(distance / 0.025);
    for (let i = 1; i <= steps; i++) {
      const travelled = distance * i / steps;
      candidate[0] = start[0] + dx * travelled;
      candidate[2] = start[2] + dz * travelled;
      if (ground.collides(candidate) || !Number.isFinite(ground.groundHeight(candidate))) break;
      next[0] = candidate[0];
      next[2] = candidate[2];
    }
    const grounded = ground.groundHeight(next) >= next[1] - 0.001;
    p.entity.motion = { ...previous, position: next, velocity: [0, grounded ? 0 : previous.velocity[1], 0],
      acceleration: [0, 0, 0], locomotion: grounded ? "GROUNDED" : "AIRBORNE",
      ...(grounded ? {} : { airborneVelocity: [0, 0] as [number, number] }) };
    if (grounded) delete p.entity.motion.airborneVelocity;
    p.entity.asOf = now;
    p.contextId = crypto.randomUUID();
    const continuingArc = previous.locomotion === "AIRBORNE" && !wasHeld;
    p.guard = grounded ? newGuard(now) : { ...newGuard(now), takeoffAt: continuingArc ? p.guard.takeoffAt : now,
      takeoffY: continuingArc ? p.guard.takeoffY : next[1], launchSpeed: continuingArc ? p.guard.launchSpeed : 0 };
    p.lastMotionAt = now;
    p.history.length = 0;
    record(p.history, p.entity.motion, now);
    if (p.entity.channel) this.endChannel(p, "MOVED", now);
    this.broadcast(this.zone.id, "phase_shift", { sourceId: p.id, movement: this.controlled(p), reason }, { near: [start, next] });
    this.touch(p.entity);
    this.locate(p);
    this.trades.sweep();
  }
  protected seenBy(entity: Entity, viewerId: string): Entity {
    const bot = this.encounters.bots.get(entity.id);
    if (bot) return { ...entity, tag: this.encounters.tag(bot, viewerId), hostile: this.encounters.hostile(bot, viewerId) };
    // A treasure chest holds loot while it stands; each viewer sees it open once they have opened it, a container once
    // they have taken from it.
    const treasure = this.treasures.standing.get(entity.id);
    if (treasure) return { ...entity, tag: { loot: treasure.items.some(Boolean), xp: false, quest: false }, opened: treasure.opened.has(viewerId) };
    const container = this.containers.get(entity.id);
    if (container) return { ...entity, opened: container.opened.has(viewerId) };
    // A body is everyone's to see; its loot shows only to whoever may take it.
    const body = this.bodies.get(entity.id);
    return body ? { ...entity, tag: { loot: body.shares.has(viewerId) && body.items.some(Boolean), xp: false, quest: false } } : entity;
  }

  // ------------------------------------------------------------------------------------------------ state

  /** Weapon or fists, with the sandbox's overrides laid over the kit. */
  kitFor(weapon: Stack | null): Kit {
    const kit = resolveKit(weapon?.itemId ?? null);
    return this.sandbox?.applyKit(kit) ?? kit;
  }
  /**
 * Re-reads what the character holds: the kit in hand (re-armed when it changed), stats, shields' max, haste, and the
 * player's public appearance (their suit colours and weapon).
 */
  refresh(p: ZonePlayer, now: number) {
    const c = p.c, weapon = c.weapon;
    const kit = this.kitFor(weapon), equipment = equipmentWorn(c);
    if (this.armedKits.get(p) !== kit) {
      this.combat.arm(p, kit, now);
      this.armedKits.set(p, kit);
    }
    // Running buffs shape the stats, the status chips and the shields (shared/item-use.ts `buffedCombat`).
    const buffed = buffedCombat({ id: p.id, level: c.level, weapon, equipment, buffs: c.buffs }, p.combat, now);
    p.stats = buffed.stats;
    p.combat.statuses = buffed.statuses;
    Object.assign(p.combat.shields, buffed.shields);
    p.combat.haste = buffed.haste;
    p.combat.level = c.level;
    this.combat.regen(p, now);
    p.entity.level = c.level;
    Object.assign(p.entity, appearanceOf(c));
  }
  /** The player's public combat fields, as everyone sees them. */
  private mirror(p: ZonePlayer) {
    const e = p.entity, c = p.combat;
    e.shields = { ...c.shields };
    e.inCombat = c.inCombat;
    e.defeated = c.defeated;
    e.cast = c.cast;
    e.statuses = c.statuses;
    e.channel ??= null;
    this.touch(e);
  }
  /** Sends the player what changed of their combat clock, and everyone their public state. */
  sync(p: ZonePlayer, _now: number) {
    this.mirror(p);
    this.trades.sweep();
    const changes = this.combatChanges(p);
    if (changes) this.send(p.id, "combat", changes);
  }
  /** The CombatView keys that differ from what the player was last sent, marked sent; null when none do. */
  private combatChanges(p: ZonePlayer): Partial<CombatView> | null {
    let changes: Record<string, unknown> | null = null;
    for (const key of Object.keys(p.combat) as (keyof CombatView)[]) {
      const value = p.combat[key];
      if (sameJson(p.sentCombat[key], value)) continue;
      p.sentCombat[key] = structuredClone(value);
      (changes ??= {})[key] = value;
    }
    return changes as Partial<CombatView> | null;
  }
  /** Marks an entity's public state changed; published once at the end of the command or tick. */
  touch(entity: Entity) {
    this.touched.add(entity);
  }
  private flushAll() {
    this.trades.sweep();
    // Quests that changed may count where the player already stands (a GO accepted there, or opened by its `after`).
    for (const p of this.players.values()) if (p.c.dirty.has("quests")) this.areaEvents(p);
    for (const entity of this.touched) this.publish(entity);
    this.touched.clear();
    // Every changed character in one commit (most ticks: none, and no transaction at all).
    saveEach(this.env.db, [...this.players.values()].filter((p) => p.c.dirty.size), (p) => this.characters.flush(p.c),
      (p) => `ZONE:${this.zone.id} ${p.id}`);
  }
  /** Re-reads stats and objectives after the character's holdings changed, and syncs. */
  private changed(p: ZonePlayer, now: number) {
    this.characters.derive(p.c);
    this.refresh(p, now);
    this.sync(p, now);
  }

  // ------------------------------------------------------------------------------------------------ commands

  protected onCommand(p: ZonePlayer, op: string, d: Record<string, unknown>, seq: number, meta: CommandMeta) {
    try {
      return this.handle(p, op, d, seq, meta);
    } finally {
      this.flushAll();
    }
  }
  private handle(p: ZonePlayer, op: string, d: Record<string, unknown>, seq: number, meta: CommandMeta) {
    const now = this.env.now(), c = p.c, combat = p.combat;
    if (op.startsWith("trade_")) return this.trades.command(p, op, d);
    if (op.startsWith("quest_share")) return this.shares.command(p, op, d);
    if (op === "completion_open") {
      this.send(p.id, "completion", this.characters.completion(c));
      return;
    }
    if (op === "music_heard") return hearMusic(c, d.trackId as string, musicArea(this.zone.id, null));
    if (op === "respawn") return this.respawn(p, now);
    // A buff comes off even while held or fallen (Isolation Field incapacitates its own caster).
    if (op === "buff_cancel") return this.endBuff(p, d, now);
    if (combat.defeated) throw new Error("DEFEATED");
    if (op !== "cast" && op !== "cancel" && incapacitated(combat, now)) throw new Error("INCAPACITATED");
    if (this.panels.command(p, op, d)) return;
    switch (op) {
      case "cast": {
        if (p.entity.channel) throw new Error("BUSY");
        if (meta.sentAt > now + 50 || now - meta.sentAt > INPUT_AGE_MS + meta.latency) throw new Error("STALE_INPUT");
        const { status, action } = this.combat.press(p, d.abilityId as string, d.targetId as string | null, now,
          Math.min(meta.sentAt, now), d.direction as Vec3 | undefined, d.seenAt as number | undefined, d.point as Vec3 | undefined);
        return { status, actionId: action.actionId, startAt: action.startAt, endAt: action.endAt };
      }
      case "auto":
        if (d.on) this.combat.startAuto(p, null, d.targetId as string | null, now);
        else this.combat.stopAuto(p, "MANUAL", now);
        return;
      case "cancel": {
        const id = d.actionId as ActionId | undefined;
        if (id && ![combat.cast?.actionId, combat.queued?.actionId, p.entity.channel?.actionId].includes(id)) throw new Error("STALE_ACTION");
        if (!id || combat.cast?.actionId === id || combat.queued?.actionId === id) this.combat.cancel(p, "ALL", "MANUAL", now);
        if (p.entity.channel && (!id || p.entity.channel.actionId === id)) this.endChannel(p, "MANUAL", now);
        return;
      }
      case "item_use":
        return this.use(p, d.instanceId as string, now);
      case "ship_customize": case "exterior_apply": case "interior_apply": case "interior_style":
        return this.customization(p, op, d);
      // Pieces are placed aboard, in the cabin itself.
      case "interior_place": case "interior_move": case "interior_remove": case "interior_music":
        throw new Error("NOT_ABOARD");
      case "arcade_open": case "arcade_play": case "arcade_start": case "arcade_finish": {
        // A cabinet on the zone's own floor: anyone beside it plays, on their own tries, as aboard (system/shard.ts).
        const game = d.game as string;
        if (!zoneCabinetInReach(this.zone.id, p.entity.motion.position, "SERVER", game)) throw new Error("OUT_OF_RANGE");
        if (combat.defeated) throw new Error("DEFEATED");
        if (op === "arcade_open") return { arcade: this.arcade.view(c, game) };
        if (op === "arcade_play") return this.arcade.play(c, game);
        if (op === "arcade_start") return this.arcade.start(c, game);
        return this.arcade.finish(c, game, d.seed as number, d.keys as PayDirtKeys);
      }
      case "interact":
        return this.interact(p, d.entityId as string, d.takeAll === true, now);
      case "loot_take":
        return this.lootTake(p, d.sourceId as string, d.index as number | undefined, now);
      case "vendor_buy": case "vendor_sell": case "vendor_buyback":
        return this.trade(p, op, d, now);
      case "quest_accept": case "quest_complete":
        return this.quest(p, op, d.questId as string, d.choice as number | null | undefined, now);
      case "quest_talk":
        return this.say(p, d.questId as string, d.objectiveId as string, now);
      case "talk_shop": {
        const npcId = p.talk?.npcId, vendor = npcId ? CONTENT.npcs[npcId]?.vendor : undefined;
        if (!npcId || !vendor) throw new Error("INVALID");
        this.npcNear(p, npcId);
        return this.openVendor(p, vendor, npcId, p.talk!.id);
      }
      case "talk_menu": {
        const npcId = p.talk?.npcId;
        if (!npcId) throw new Error("INVALID");
        this.npcNear(p, npcId);
        return this.send(p.id, "dialog_open", { talk: p.talk!.id, npcId, step: { kind: "CONVERSATION" } });
      }
      case "talk_end":
        p.talk = null;
        return;
      case "navigation":
        return this.send(p.id, "navigation", this.navigation(p));
      case "transport":
        return this.transport(p, seq);
      case "beam_up":
        return this.beamUp(p, d.shipId as string | null, seq);
    }
    throw new Error("INVALID_INPUT");
  }
  /** Equipment changes only out of combat, with nothing under way. */
  private idle(p: ZonePlayer) {
    const blocked = gearBlocked(p.combat, !!p.entity.channel);
    if (blocked) throw new Error(blocked);
  }
  /** Interaction eligibility depends on range, never visibility or the player's heading. */
  private near(p: ZonePlayer, at: Vec3, reach: number) {
    if (distance(p.entity.motion.position, at) > reach) throw new Error("TOO_FAR");
  }
  /** Machinery shares the HUD's centre-based range and optional reach addition. */
  private objectNear(p: ZonePlayer, object: Zone["interactables"][number]) {
    if (interactionDistance(p.entity.motion.position, object) > REACH.work.metres) throw new Error("TOO_FAR");
  }
  private npcNear(p: ZonePlayer, npcId: string): Entity {
    const npc = this.npcs.get(npcId);
    if (!npc) throw new Error("INVALID_TARGET");
    this.near(p, npc.motion.position, REACH.talk.metres);
    return npc;
  }
  /** Refuses unless the NPC who keeps `vendorId` is in reach. */
  private vendorNear(p: ZonePlayer, vendorId: string) {
    const npcId = [...this.npcs.keys()].find(id => CONTENT.npcs[id]!.vendor === vendorId);
    if (!npcId) throw new Error("INVALID_TARGET");
    this.npcNear(p, npcId);
  }

  // ------------------------------------------------------------------------------------------------ consumables

  private use(p: ZonePlayer, instanceId: string, now: number) {
    const blocked = useBlocked(p.combat, !!p.entity.channel);
    if (blocked) throw new Error(blocked);
    const { itemId } = packed(p.c, instanceId).stack;
    useConsumable(p.c, instanceId, now, (jolt) => {
      const meter = jolt.restores === "SHIELDS" ? p.combat.shields : p.resources[jolt.restores]!;
      restoreMeter(jolt, meter, jolt.restores === "SHIELDS" || !!(p.kit && kitUses(p.kit, jolt.restores)), now);
    });
    this.broadcast(this.zone.id, "item_used", { sourceId: p.id, itemId }, { near: [p.entity.motion.position] });
    this.changed(p, now);
  }
  /** A consumable's buff or the captain's own ability buff, right-clicked off. */
  private endBuff(p: ZonePlayer, d: Record<string, unknown>, now: number) {
    if (typeof d.status === "string") return this.combat.endBuff(p, d.status as AbilityStatusId, now);
    endBuff(p.c, d.itemId as string, now);
    this.changed(p, now);
  }

  // ------------------------------------------------------------------------------------------------ talking and working

  private interact(p: ZonePlayer, entityId: string, takeAll: boolean, now: number) {
    const npc = [...this.npcs.values()].find(({ id }) => id === entityId);
    if (npc) return this.talk(p, npc.npcId!);
    const object = [...this.objects.values()].find(({ id }) => id === entityId);
    if (object) return this.work(p, object.objectId!, now);
    // A treasure chest or quest container opens with the player's own channel, then shows its loot; opened, it shows
    // it at once. One with nothing in it for them has nothing to open.
    const chest = this.treasures.standing.get(entityId) ?? this.containers.get(entityId);
    if (chest && !this.lootSource(entityId, p.id, now, true)?.lists.flat().some(Boolean)) throw new Error("CHEST_EMPTY");
    if (chest && !chest.opened.has(p.id)) {
      const channel = this.openChest(p, chest.entity.chestId!, chest.entity.motion.position, now);
      p.takeAll = takeAll ? channel.actionId : null;
      return channel;
    }
    this.lootWindow(p, entityId, now);
    if (takeAll) this.lootTake(p, entityId, undefined, now);
  }
  /**
   * Counts arriving at the person, then opens their conversation, or their shop straight away when it is all they
   * offer this captain (shared/quests.ts `shopOnly`).
   */
  private talk(p: ZonePlayer, npcId: string) {
    this.npcNear(p, npcId);
    this.combat.stopAuto(p, "INTERACT", this.env.now());
    const c = p.c;
    this.characters.arrive(c, { kind: "GROUND", zone: this.zone.id, target: npcId });
    const id = crypto.randomUUID();
    p.talk = { id, npcId };
    if (shopOnly(npcId, questView(c))) return this.openVendor(p, CONTENT.npcs[npcId]!.vendor!, npcId, id);
    this.send(p.id, "dialog_open", { talk: id, npcId, step: { kind: "CONVERSATION" } });
  }
  /** Refresh only the conversation still open with this person; closed sessions never reopen. */
  private refreshQuestList(p: ZonePlayer, npcId: string): void {
    if (p.talk?.npcId === npcId) this.send(p.id, "dialog_open", { talk: p.talk.id, npcId, step: { kind: "CONVERSATION" } });
  }
  /** Says a quest's TALK step to the person the open conversation is with. */
  private say(p: ZonePlayer, questId: string, objectiveId: string, now: number) {
    const objective = CONTENT.quests[questId]?.objectives.find(({ id }) => id === objectiveId);
    if (objective?.kind !== "TALK" || p.talk?.npcId !== objective.target) throw new Error("QUEST_UNAVAILABLE");
    this.npcNear(p, objective.target);
    talked(p.c, questId, objectiveId);
    this.changed(p, now);
  }
  /** Whether working interactable `id` would count for a USE step now. */
  private worksFor(c: Character, id: string): boolean {
    return counting(c, { kind: "USE", target: id, place: { kind: "GROUND", zone: this.zone.id, target: id } }).length > 0;
  }
  /** What interactable `id` shows this captain now (shared lookAt). */
  private lookFor(c: Character, id: string) {
    return lookAt(id, questView(c));
  }
  /** Starts working an interactable, for a USE step or a look: a stationary channel of WORK_SECONDS. */
  private work(p: ZonePlayer, objectId: string, now: number) {
    const object = this.zone.interactables.find(({ id }) => id === objectId)!;
    if (p.combat.cast || p.combat.queued || p.entity.channel) throw new Error("BUSY");
    this.objectNear(p, object);
    if (!this.worksFor(p.c, objectId) && !this.lookFor(p.c, objectId)) throw new Error("QUEST_UNAVAILABLE");
    this.combat.stopAuto(p, "INTERACT", now);
    const channel = { actionId: this.serial.action(), kind: "INTERACT" as const, objectId, startAt: now, endAt: now + WORK_SECONDS * 1000 };
    p.entity.channel = channel;
    this.touch(p.entity);
    return { actionId: channel.actionId, startAt: channel.startAt, endAt: channel.endAt };
  }
  /**
   * The work done: its USE step counts, and the captain sees what that step's `line` says there; with no step, they see
   * the thing's look (shared lookAt).
   */
  private finishWork(p: ZonePlayer, objectId: string, now: number) {
    const object = this.zone.interactables.find(({ id }) => id === objectId)!;
    this.objectNear(p, object);
    const c = p.c, event = { kind: "USE" as const, target: objectId, place: { kind: "GROUND" as const, zone: this.zone.id, target: objectId } };
    const steps = counting(c, event), look = steps.length ? null : this.lookFor(c, objectId);
    this.characters.event(c, event);
    this.characters.arrive(c, { kind: "GROUND", zone: this.zone.id, target: objectId });
    const seen = steps.find(({ objective }) => objective.line);
    if (seen) this.send(p.id, "look", { objectId, questId: seen.questId, id: seen.objective.id });
    if (look) this.send(p.id, "look", { objectId, questId: look.quest.id, id: look.look.id });
    this.changed(p, now);
  }
  /**
   * Starts opening chest or container `chestId` standing at `at`: the player's own stationary channel of WORK_SECONDS;
   * anyone else opening the same one has their own, and neither touches the other.
 */
  private openChest(p: ZonePlayer, chestId: string, at: Vec3, now: number) {
    if (p.combat.cast || p.combat.queued || p.entity.channel) throw new Error("BUSY");
    this.near(p, at, REACH.loot.metres);
    this.combat.stopAuto(p, "INTERACT", now);
    const channel = { actionId: this.serial.action(), kind: "CHEST" as const, objectId: chestId, startAt: now, endAt: now + WORK_SECONDS * 1000 };
    p.entity.channel = channel;
    this.touch(p.entity);
    return { actionId: channel.actionId, startAt: channel.startAt, endAt: channel.endAt };
  }
  /**
   * The opening done. A treasure chest still holding loot, or a quest container still holding something for the
   * player, is open for them: its loot in their loot window, taken from as they choose.
   */
  private finishChest(p: ZonePlayer, chestId: string, now: number) {
    const chest = this.containerBy(p, chestId) ?? this.treasures.of(chestId);
    if (!chest || !this.lootSource(chest.entity.id, p.id, now, true)?.lists.flat().some(Boolean)) return this.endChannel(p, "CHEST_EMPTY", now);
    const takeAll = !!p.entity.channel && p.takeAll === p.entity.channel.actionId;
    p.takeAll = null;
    this.endChannel(p, null, now);
    chest.opened.add(p.id);
    chest.viewers.add(p.id);
    this.touch(chest.entity);
    const window = { sourceId: chest.entity.id, name: chest.entity.name, items: this.lootSource(chest.entity.id, p.id, now)!.lists.flat() };
    if (!takeAll) return void this.send(p.id, "loot_window", window);
    // Takes what the bags hold as it opens. What they can't stays: the window opens saying why.
    try {
      this.lootTake(p, window.sourceId, undefined, now);
    } catch (error) {
      if (!(error instanceof Error) || !/^[A-Z_]+$/.test(error.message)) throw error;
      this.send(p.id, "loot_window", { ...window, refused: error.message });
    }
  }
  /** The place of quest container `chestId` the player stands nearest: a scattered find has several, each its own entity. */
  private containerBy(p: ZonePlayer, chestId: string) {
    let nearest: { entity: Entity; opened: Set<string>; viewers: Set<string> } | undefined, least = Infinity;
    for (const container of this.containers.values()) {
      if (container.definition.id !== chestId) continue;
      const metres = distance(p.entity.motion.position, container.entity.motion.position);
      if (metres < least) [nearest, least] = [container, metres];
    }
    return nearest;
  }
  /** Ends the player's channel: COMPLETE, or cancelled with `reason`. */
  private endChannel(p: ZonePlayer, reason: string | null, _now: number) {
    const channel = p.entity.channel;
    if (!channel) return;
    p.entity.channel = null;
    this.broadcast(this.zone.id, "action_end", { sourceId: p.id, actionId: channel.actionId, outcome: reason ? "CANCELLED" : "COMPLETE",
      ...(reason ? { reason } : {}) }, { near: [p.entity.motion.position] });
    this.touch(p.entity);
  }

  // ------------------------------------------------------------------------------------------------ travel

  /**
 * What the transporter lists on a pad: your own ship first, then every group member's and
 * friend's (their friends list naming you) docked at this zone's station; and why none can be taken from here.
 */
  private navigation(p: ZonePlayer): { destinations: Destination[]; blocked: NavigationBlock | null } {
    const own = shipOf(this.env.db, p.id)!;
    const destinations: Destination[] = [{ kind: "SHIP", id: own.id, name: "Your Ship", hull: own.hull }];
    const party = this.env.party(p.id);
    for (const ship of this.docked)
      if (ship.ownerId !== p.id && (party.includes(ship.ownerId) || friendOf(this.env.db, ship.ownerId, p.id)))
        destinations.push({ kind: "SHIP", id: ship.shipId, name: `${ship.ownerName}'s Ship`, hull: ship.hull });
    const blocked = p.combat.inCombat ? "IN_COMBAT"
      : !padAt(this.zone.pads, p.entity.motion.position, PAD_REACH.SERVER) ? "NOT_ON_PAD" : null;
    return { destinations, blocked };
  }
  /**
 * Beams the player up at once from the pad within their reach: aboard their own ship (null: the first listed), which comes
 * out at this zone's station, or a group member's or friend's docked here (the gateway takes the consent and moves them).
 */
  private beamUp(p: ZonePlayer, shipId: string | null, seq: number) {
    const { destinations, blocked } = this.navigation(p);
    if (blocked) {
      this.send(p.id, "navigation", { destinations, blocked });
      throw new Error(blocked);
    }
    if (p.combat.cast || p.combat.queued || p.entity.channel) throw new Error("BUSY");
    const to = shipId === null ? destinations[0] : destinations.find((d) => d.id === shipId);
    if (!to) throw new Error("NO_SHIP");
    this.flushAll();
    this.characters.saveChanges(p.c);
    // A wingmate's ship waits docked here; your own is put away until it is recalled: where you left it at this zone's
    // station, or brought out there from wherever else it was left. The space shard of that region takes you.
    const wingmate = this.docked.find((s) => s.shipId === to.id && s.ownerId !== p.id);
    const at = stationOfZone(SOL, this.zone.id)?.position ?? shipById(this.env.db, to.id)!.state.position;
    if (!wingmate) this.env.transfer(p.id, spaceShard(at), { kind: "RECALL", shipId: to.id, zoneId: this.zone.id });
    else {
      this.env.publish("ship_board", { id: p.id, ownerId: wingmate.ownerId, shipId: to.id, seq });
      return false;
    }
  }
  /**
 * The interact key on a pad: with exactly one place listed, beams there (refused as `beamUp` refuses); with several,
 * the answer carries the list for the window, and its reason if beams are refused.
 */
  private transport(p: ZonePlayer, seq: number) {
    const navigation = this.navigation(p);
    if (navigation.destinations.length !== 1) return { navigation };
    return this.beamUp(p, navigation.destinations[0]!.id, seq);
  }

  // ------------------------------------------------------------------------------------------------ loot

  /**
   * Loot window `id` as player `viewerId` sees it: a wreck's loot for them (their own kill roll and quest drops); an
   * opened treasure chest's or captain's body's pile; what an opened quest container holds for them now. Each list is
   * the one its stacks live in, so what one player takes from a shared pile is gone for everyone sharing it; `took`
   * marks a take as it is made and `after` follows it. Null when there is no such source for them; `shut` also looks
   * into a chest or container they haven't opened yet.
   */
  private lootSource(id: string, viewerId: string, now: number, shut = false):
    { entity: Entity; viewers: Set<string>; lists: (Stack | null)[][]; took?: () => void; after: () => void } | null {
    const body = this.bodies.get(id);
    if (body) return body.entity.corpseExpiresAt! <= now || !body.shares.has(viewerId) ? null
      : { entity: body.entity, viewers: body.viewers, lists: [body.items], after: () => { this.touch(body.entity); this.saveBody(body, now); } };
    const treasure = this.treasures.standing.get(id);
    if (treasure) return !shut && !treasure.opened.has(viewerId) ? null : { entity: treasure.entity, viewers: treasure.viewers, lists: [treasure.items],
      after: () => { if (!treasure.items.some(Boolean)) this.emptyTreasure(treasure, now); } };
    const container = this.containers.get(id), c = this.players.get(viewerId)?.c;
    if (container) {
      if (!c || (!shut && !container.opened.has(viewerId))) return null;
      const { definition, taken } = container, scattered = !!definition.others;
      const spent = scattered && taken.has(viewerId) && definition.items.some(({ item }) => countItem(c, item) > 0);
      return { entity: container.entity, viewers: container.viewers,
        lists: [spent ? [] : containerFinds(c, definition).map(({ item, quantity }) => ({ instanceId: `${id}-${item}`, itemId: item, count: quantity }))],
        took: () => { if (scattered) taken.add(viewerId); }, after: () => {} };
    }
    const b = this.encounters.bots.get(id);
    if (!b || b.entity.kind !== "CORPSE" || b.entity.corpseExpiresAt! <= now) return null;
    return { entity: b.entity, viewers: b.viewers, lists: [b.loot.get(viewerId) ?? []],
      after: () => { this.touch(b.entity); this.encounters.emptied(b, now); } };
  }
  private lootWindow(p: ZonePlayer, id: string, now: number) {
    const source = this.lootSource(id, p.id, now);
    if (!source) throw new Error("INVALID_TARGET");
    this.near(p, source.entity.motion.position, REACH.loot.metres);
    const items = source.lists.flat();
    if (!items.some(Boolean)) throw new Error("NO_LOOT");
    this.combat.stopAuto(p, "INTERACT", now);
    source.viewers.add(p.id);
    this.send(p.id, "loot_window", { sourceId: id, name: source.entity.name, items });
  }
  /**
 * Takes stack `index` of the player's loot window (all of it without one), first come first served: everyone else
 * looking into the same shared pile sees what is left at once, and a window left with nothing closes. The bags take
 * as much as they hold, a stack's count topping up theirs; the rest stays, and the taker's window says why
 * (BAGS_FULL). Refused with it when they hold none of it.
 */
  private lootTake(p: ZonePlayer, sourceId: string, index: number | undefined, now: number) {
    const source = this.lootSource(sourceId, p.id, now);
    if (!source) throw new Error("INVALID_TARGET");
    this.near(p, source.entity.motion.position, REACH.loot.metres);
    const slots = source.lists.flatMap((list) => list.map((stack, i) => ({ list, i, stack })));
    const take = lootPicks(slots.map(({ stack }) => stack), index).map(at => ({ ...slots[at]!, stack: slots[at]!.stack! }));
    if (!take.length) throw new Error("NO_LOOT");
    const got = this.characters.giveWhatFits(p.c, take.map(({ stack }) => ({ item: stack.itemId, quantity: stack.count })), "LOOT");
    if (!got.some(Boolean)) throw new Error("BAGS_FULL");
    take.forEach(({ list, i, stack }, at) => {
      const count = got[at]!;
      if (!count) return;
      if (toldToParty(stack.itemId))
        this.env.publish("party_loot", { id: p.id, name: p.c.name, itemId: stack.itemId, count } satisfies ServerEvents["party_loot"]);
      list[i] = count < stack.count ? { ...stack, count: stack.count - count } : null;
    });
    source.took?.();
    const left = take.some(({ stack }, at) => got[at]! < stack.count);
    this.changed(p, now);
    source.viewers.add(p.id);
    for (const id of [...source.viewers]) {
      const viewer = this.players.get(id), items = this.lootSource(sourceId, id, now)?.lists.flat() ?? [];
      if (viewer && items.some(Boolean) && distance(viewer.entity.motion.position, source.entity.motion.position) <= REACH.loot.metres)
        this.send(id, "loot_window", { sourceId, name: source.entity.name, items, ...(left && id === p.id ? { refused: "BAGS_FULL" } : {}) });
      else {
        source.viewers.delete(id);
        if (viewer) this.send(id, "loot_closed", { sourceId });
      }
    }
    // What the captain took and what the body then holds are saved together.
    this.env.db.transaction(() => {
      this.characters.flush(p.c);
      source.after();
    })();
  }
  /** An expired body goes (fading where it lay): its windows close, and its captain, still down, respawns. */
  private removeBody(body: Body, now: number) {
    const id = body.entity.id;
    this.bodies.delete(id);
    deleteBody(this.env.db, this.zone.id, id);
    for (const viewer of body.viewers) this.send(viewer, "loot_closed", { sourceId: id });
    this.despawn(id, "EXPIRED");
    const owner = this.players.get(body.owner);
    if (body.waiting && owner?.combat.defeated) this.respawn(owner, now);
  }
  /** An emptied treasure chest stands a minute with nothing to open, then goes: its windows close, anyone still opening it stops. */
  private emptyTreasure(treasure: Treasure, now: number) {
    for (const viewer of treasure.viewers) this.send(viewer, "loot_closed", { sourceId: treasure.entity.id });
    for (const p of this.players.values())
      if (p.entity.channel?.kind === "CHEST" && p.entity.channel.objectId === treasure.chest.id) this.endChannel(p, "CHEST_EMPTY", now);
    this.treasures.emptied(treasure, now);
    this.touch(treasure.entity);
  }
  /**
   * A captain falls: their body lies where they fell, holding their inventory salvage (none in an instance), and stays
   * there after they respawn. Its loot is the fall's at once: the captain's and everyone's near. It always lasts
   * REMAINS.ms regardless of loot; a captain still down then respawns.
   */
  private fall(p: ZonePlayer, now: number): Body {
    p.dropped = null;
    const items: Stack[] = [], counts: Record<string, number> = {};
    if (!this.zone.instance) for (const stack of slotsOf(p.c)) {
      if (!stack || !isSalvage(stack.itemId)) continue;
      items.push(takeStack(p.c, stack.instanceId));
      counts[stack.itemId] = (counts[stack.itemId] ?? 0) + stack.count;
    }
    if (items.length) {
      p.dropped = { items: counts };
      this.send(p.id, "salvage_dropped", p.dropped);
      this.characters.derive(p.c);
    }
    const at = p.entity.motion.position;
    const near = [...this.players.values()].filter(other => other.id !== p.id && distance(other.entity.motion.position, at) <= CREDIT_RADIUS).map(other => other.id);
    const expires = now + REMAINS.ms;
    const entity: Entity = { id: `body-${crypto.randomUUID()}`, kind: "CORPSE", name: p.c.name, bodyOf: p.id, colours: p.entity.colours,
      level: p.entity.level, defeated: true, motion: { ...p.entity.motion, velocity: [0, 0, 0] }, asOf: now, corpseExpiresAt: expires };
    const body: Body = { entity, items, viewers: new Set(), owner: p.id, waiting: true, shares: new Set([p.id, ...near]) };
    this.bodies.set(entity.id, body);
    this.spawn(entity, this.zone.id);
    p.entity.corpseExpiresAt = expires;
    return body;
  }
  /** Saves a body (new, looted, or its captain up again): it outlives the shard and its captain's session. */
  private saveBody(body: Body, now: number) {
    const { asOf: _, corpseExpiresAt, ...entity } = body.entity;
    saveBody(this.env.db, this.zone.id, { id: entity.id, owner: body.owner, waiting: body.waiting,
      expiresWall: this.env.wallNow() + (corpseExpiresAt! - now), entity, items: body.items, shares: [...body.shares] });
  }
  /** Whether this captain's fall still has a body waiting for them. */
  private bodyWaiting(id: string): Body | undefined {
    for (const body of this.bodies.values()) if (body.owner === id && body.waiting) return body;
  }
  /** Closes every loot window this captain has open. */
  private closeLoot(p: ZonePlayer) {
    const piles: { entity: Entity; viewers: Set<string> }[] = [...this.bodies.values(), ...this.treasures.standing.values(), ...this.containers.values(),
      ...[...this.encounters.bots.values()].filter(bot => bot.entity.kind === "CORPSE")];
    for (const pile of piles) if (pile.viewers.delete(p.id)) this.send(p.id, "loot_closed", { sourceId: pile.entity.id });
  }
  /** Whether a player is here, standing, and near enough a kill to share in it. */
  private eligible(id: string, at: Vec3) {
    const p = this.players.get(id);
    return !!p && !p.combat.defeated && distance(p.entity.motion.position, at) <= CREDIT_RADIUS;
  }
  /**
 * An enemy falls: full kill XP to its tapper and each of the tapper's party nearby, never split, and to each of them
 * a roll of its loot table of their own; quest credit and personal quest drops for everyone in its fight, party or
 * not. A captain's kill loot and quest drops share their one list on the wreck.
 */
  private defeatBot(b: Bot, now: number) {
    const owner = b.owner, fought = [...b.threat.keys()];
    this.encounters.defeat(b, now);
    const at = b.entity.motion.position;
    // An add gives loot, XP and quest credit only if its summon says so.
    const rewards = !b.add || b.add.rewards;
    // The tapper's party, read from those here (whose party this shard knows), so a tapper gone elsewhere still has one.
    const xpRecipients = owner && rewards ? [...this.players.keys()].filter((id) => this.env.party(id).includes(owner) && this.eligible(id, at)) : [];
    b.xpRecipients = new Set(xpRecipients);
    const questRecipients = rewards ? fought.filter((id) => this.eligible(id, at)) : [];
    for (const id of questRecipients) this.characters.event(this.players.get(id)!.c, { kind: "DEFEAT", target: b.enemy.id, place: { kind: "GROUND", zone: this.zone.id, target: b.enemy.id } });
    const tapper = owner ? this.players.get(owner) : undefined;
    if (tapper && !b.spawn.once) this.characters.record(tapper.c, "kill", {
      enemy: b.enemy.id, enemyLevel: b.entity.level!, ms: Math.round(now - b.tappedAt), party: xpRecipients.length, fighters: fought.length,
      weapon: tapper.c.weapon?.itemId ?? null, shields: fraction(resourceAt(tapper.combat.shields, now), tapper.combat.shields.max),
    });
    for (const id of xpRecipients) {
      const p = this.players.get(id)!;
      this.characters.awardXp(p.c, enemyStats(b.enemy, b.entity.level!).xp, "KILL", b.enemy.id);
    }
    // Kill loot: a roll of its own for each captain who earned the kill XP, the tapper here or not.
    for (const id of xpRecipients)
      b.loot.set(id, rollLoot(b.enemy.loot, b.entity.level!, () => this.random()).map(({ item, quantity }) =>
        ({ instanceId: crypto.randomUUID(), itemId: item, count: quantity })));
    // Quest items drop for each eligible captain whose open objective still wants them, at the source's chance (default always).
    for (const id of questRecipients) {
      const c = this.players.get(id)!.c, drops = new Set<string>();
      for (const [questId, state] of c.quests) {
        const quest = CONTENT.quests[questId]!;
        for (const o of quest.objectives)
          if (o.kind === "GET" && o.source?.kind === "DROP" && objectiveOpen(quest, o, state) &&
            (o.source.enemies.includes(b.enemy.id) || (b.enemy.family !== undefined && o.source.enemies.includes(b.enemy.family))) &&
            wanted(c, o.target) > 0 && !drops.has(o.target) && (o.source.percent === undefined || this.random() * 100 < o.source.percent))
            drops.add(o.target);
      }
      const active = new Set(c.quests.keys());
      for (const quest of CONTENT.questList) {
        const starter = quest.starter;
        if (starter && (starter.enemies.includes(b.enemy.id) || b.enemy.family !== undefined && starter.enemies.includes(b.enemy.family)) &&
          starterWanted(quest.id, c.completed, active, countItem(c, starter.item)) &&
          (starter.percent === undefined || this.random() * 100 < starter.percent)) drops.add(starter.item);
      }
      if (drops.size) b.loot.set(id, [...b.loot.get(id) ?? [], ...[...drops].map((itemId) => ({ instanceId: crypto.randomUUID(), itemId, count: 1 }))]);
    }
    this.encounters.emptied(b, now);
    this.touch(b.entity);
  }
  /**
 * A level reached: the new level's stats, Shields and Focus full, and its light
 * round the captain for them and everyone near.
 */
  private levelled(p: ZonePlayer, now: number) {
    this.refresh(p, now);
    this.refill(p, now);
    this.sync(p, now);
    this.broadcast(this.zone.id, "level_up", { sourceId: p.id, level: p.c.level }, { near: [p.entity.motion.position] });
  }

  // ------------------------------------------------------------------------------------------------ vendors

  private trade(p: ZonePlayer, op: VendorOp, d: Record<string, unknown>, now: number) {
    const vendorId = d.vendorId as string;
    this.vendorNear(p, vendorId);
    const sold = op === "vendor_sell" ? packed(p.c, d.instanceId as string).stack : null;
    const credits = vendorTrade(this.characters, p.c, vendorId, op, d);
    if (sold) this.send(p.id, "sold", { items: [{ itemId: sold.itemId, count: sold.count }], credits });
    this.changed(p, now);
  }

  private openVendor(p: ZonePlayer, vendorId: string, npcId: string, talk: string) {
    const items: ServerEvents["sold"]["items"] = [];
    let credits = 0;
    for (const stack of slotsOf(p.c)) {
      if (!stack || !isSalvage(stack.itemId) || !vendorBuys(vendorId, stack.itemId)) continue;
      credits += sellToVendor(this.characters, p.c, vendorId, stack);
      items.push({ itemId: stack.itemId, count: stack.count });
    }
    if (items.length) {
      this.changed(p, this.env.now());
      this.send(p.id, "sold", { items, credits });
    }
    // A quest item stands on the shelf only for a captain whose quest still asks to buy one.
    const quests = questView(p.c).quests;
    this.send(p.id, "vendor_open", { talk, vendorId, npcId,
      stock: vendorStock(vendorId).filter(itemId => CONTENT.items[itemId]!.kind !== "QUEST" || toBuy(itemId, quests, countItem(p.c, itemId)) > 0)
        .map(itemId => ({ itemId, price: buyPrice(vendorId, itemId)! })),
    });
  }

  // ------------------------------------------------------------------------------------------------ the captain's own ship

  /**
 * The captain's own ship, from anywhere on the ground: only its own record changes, never a client-named ship. Their
 * ship is out only while they are aboard it, so here it is put away at this station (or where they left it) and the
 * record is the whole truth. Its view (`ship_customize`, what the Ship window opens on) is given at any time; a fight
 * on the ground refuses a change, and the cabin's live refit is the system shard's.
 */
  private customization(p: ZonePlayer, op: string, d: Record<string, unknown>): Partial<CommandResult> | void {
    let result: Partial<CommandResult> | void = undefined;
    if (op !== "ship_customize") {
      this.idle(p);
      result = customizeShip(this.env.db, p.c, op, d);
      // Hull and paint show in this station's windows; every other shard's live copy is refitted by `ship_changed`.
      this.env.publish("ship_changed", { shipId: shipOf(this.env.db, p.id)!.id });
      this.windowShips(p);
    }
    this.send(p.id, "ship_customization", { ship: shipCustomizationView(this.env.db, p.c) });
    return result;
  }

  // ------------------------------------------------------------------------------------------------ quests

  /** Takes a quest from its giver, or hands one in. */
  private quest(p: ZonePlayer, op: string, questId: string, choice: number | null | undefined, now: number) {
    const c = p.c, quest = CONTENT.quests[questId];
    if (!quest) throw new Error("QUEST_UNAVAILABLE");
    if (p.combat.inCombat) throw new Error("IN_COMBAT");
    if (op === "quest_accept") {
      if (!quest.giver) throw new Error("QUEST_UNAVAILABLE");
      this.npcNear(p, quest.giver);
      accept(c, questId);
      this.characters.record(c, "quest", { quest: questId, op: "ACCEPT" });
      this.characters.derive(c);
      if (quest.giver) this.refreshQuestList(p, quest.giver);
      return;
    }
    this.npcNear(p, quest.turnIn);
    this.characters.complete(c, questId, choice ?? null);
    this.changed(p, now);
    this.refreshQuestList(p, quest.turnIn);
  }

  // ------------------------------------------------------------------------------------------------ fighting back

  private enemyAttack(b: Bot, targetId: string, now: number, verb: string) {
    const p = this.players.get(targetId), speed = verb === b.enemy.auto.verb ? ENEMY_VERBS[b.enemy.auto.verb].shotSpeed : 0;
    if (!p || p.combat.defeated || !speed) return this.enemyHit(b, targetId, now, verb);
    const actionId = this.serial.action(), from = b.entity.motion.position, to = p.entity.motion.position;
    const flight = this.combat.fly(now, now + flightMs(speed, from, to), at => this.enemyHit(b, targetId, at, verb, actionId));
    this.broadcast(this.zone.id, "combat_launch", { actionId, sourceId: b.entity.id, targetId, abilityId: verb, flightMs: flight }, { near: [from, to] });
  }
  /** An enemy's attack lands on a player standing on its ground, or its auto attack on its target; `actionId` a launched auto's. */
  private enemyHit(b: Bot, targetId: string, now: number, verb: string, actionId?: ActionId, dot?: number) {
    const p = this.players.get(targetId);
    if (!p || p.combat.defeated) return;
    // A burn's tick is steady: no crit and no spread.
    const crit = dot === undefined && this.random() < CHARACTER.critChance;
    const hits = enemyStats(b.enemy, b.entity.level!).damage, base = dot !== undefined ? hits.attack * dot : verb === b.enemy.auto.verb ? hits.auto : hits.attack;
    const damage = this.sandbox?.isInvulnerable(p) || this.combat.immune(p, now) ? 0 : base * (1 + this.combat.enemyRating(b, "power", now)) * (1 - p.stats.armorReduction) *
      (dot !== undefined ? 1 : 1 - COMBAT.damageVariance + this.random() * 2 * COMBAT.damageVariance) * (crit ? CHARACTER.critMultiplier : 1);
    // A shot from a machine that has since fallen still lands, but the fight is a living one's to take up.
    if (this.encounters.living(b.entity.id)) this.encounters.struck(b, p.id, now);
    // What gets past a Barrier lands whole, as a captain's own hits do.
    const through = this.combat.soak(p, damage, now), reaching = landedHit(through, this.random());
    this.strike(p, reaching, now);
    const shields = { ...p.combat.shields };
    // Only its defeat reaches everyone; the hit itself is detail for those near either end.
    this.broadcast(this.zone.id, "combat_hit", {
      eventId: this.serial.event(), ...(actionId ? { actionId } : {}), sourceId: b.entity.id, targetId: p.id, abilityId: verb, amount: reaching, crit,
      ...(damage > through ? { absorbed: damage - through } : {}),
      shields, defeated: p.combat.defeated, interrupted: false, ...(dot !== undefined ? { periodic: true } : {}),
    }, { ...(p.combat.defeated ? {} : { near: [b.entity.motion.position, p.entity.motion.position] }),
      sync: { id: p.id, fields: { shields } } });
    this.sync(p, now);
    if (dot !== undefined) return;
    // A telegraphed attack's effects (controls, burns, debuffs) land on the captain it caught, after its hit.
    const attack = verb === b.enemy.auto.verb ? undefined : enemyAttack(b.enemy, verb);
    // Where the enemy or this attack pushes back, the damage that got past a Barrier delays a charge under way (rules.ts PUSHBACK); live enemies set neither.
    if (reaching > 0 && !p.combat.defeated && (attack?.pushback || b.enemy.pushback)) this.combat.pushback(p, now);
    if (attack?.effects && !p.combat.defeated) this.combat.enemyEffects(b, attack, p, now);
    // Feedback returns a share of an auto attack that landed: the hit is the enemy's, the answer the captain's; a hit a Barrier swallowed whole returns none.
    if (verb === b.enemy.auto.verb && reaching > 0) this.combat.feedback(p, b, reaching, now);
  }
  /**
   * A cast completed: what it does to its caster (`self`), and, where it lays no ground, its effects on the captain it was cast
   * at if they stand within its reach (a cast deals no damage).
   */
  private enemyCastLanded(b: Bot, attack: EnemyAttack, targetId: string, now: number) {
    if (attack.self) this.combat.castSelf(b, attack, now);
    const p = this.players.get(targetId);
    if (!attack.groundless || !attack.effects || !p || p.combat.defeated || reachSpan(this.world.ground, b.entity.motion.position, p.entity.motion.position) > attackReach(attack)) return;
    if (this.encounters.living(b.entity.id)) this.encounters.struck(b, p.id, now);
    this.combat.enemyEffects(b, attack, p, now);
  }
  /** Damage lands on a player: it breaks a channel, and at no shields defeats them. */
  private strike(p: ZonePlayer, amount: number, now: number) {
    if (p.combat.defeated || this.combat.immune(p, now)) return;
    if (amount > 0) this.combat.damaged(p, now);
    const shields = p.combat.shields;
    settle(shields, now);
    shields.value = Math.max(0, shields.value - amount);
    if (p.entity.channel && amount > 0) this.endChannel(p, "DAMAGE", now);
    if (shields.value > 0) return;
    p.combat.defeated = true;
    this.trades.cancel(p.id, TRADE.PLAYER_DEFEATED);
    this.locate(p);
    const [x, y, z] = p.entity.motion.position;
    this.characters.record(p.c, "defeat", { cause: "ENEMY", x, y, z,
      enemies: [...this.encounters.bots.values()].filter(bot => bot.threat.has(p.id)).map(bot => bot.enemy.id) });
    const body = this.fall(p, now);
    p.entity.motion = { ...p.entity.motion, velocity: [0, p.entity.motion.velocity[1], 0] };
    this.combat.cancel(p, "ALL", "DEFEATED", now);
    this.combat.fall(p, now);
    // Food, drink and Tonics all end with the defeat.
    p.c.buffs = [];
    p.c.dirty.add("buffs");
    this.encounters.forget(p.id);
    this.refresh(p, now);
    // The salvage that left the captain and the body that holds it are saved together, with the fall itself.
    this.env.db.transaction(() => {
      this.characters.flush(p.c);
      this.persist(p);
      this.saveBody(body, now);
    })();
  }
  /**
   * Back on your feet at the nearest pad you hold or return point of the zone, shields full; your body stays where you
   * fell until it fades.
   */
  private respawn(p: ZonePlayer, now: number) {
    if (!p.combat.defeated) throw new Error("NOT_DEFEATED");
    const pad = this.nearestReturn(p);
    p.combat.defeated = false;
    p.dropped = null;
    const waiting = [...this.bodies.values()].filter(body => body.owner === p.id);
    for (const body of waiting) body.waiting = false;
    delete p.entity.corpseExpiresAt;
    p.combat.inCombat = false;
    this.refresh(p, now);
    p.combat.shields.value = p.combat.shields.max;
    this.mirror(p);
    this.place(p, { frameId: this.zone.id, position: [...pad.position], yaw: pad.yaw }, "RESPAWN");
    for (const body of waiting) this.saveBody(body, now);
    this.sync(p, now);
  }
  /**
   * Jump-Start: a fallen captain, still connected and down at their body, is raised where they lie with `share` of their
   * Shields. The salvage still on their body comes back to their bags; what others already took stays taken, so nothing
   * is made twice. Whether they were raised.
   */
  private raise(p: ZonePlayer, share: number, now: number): boolean {
    const body = [...this.bodies.values()].find(each => each.owner === p.id && each.waiting);
    if (!p.combat.defeated || p.detached || !body) return false;
    p.combat.defeated = false;
    p.dropped = null;
    delete p.entity.corpseExpiresAt;
    p.combat.inCombat = false;
    const left = body.items.flatMap((stack, at) => stack ? [{ at, stack }] : []);
    const got = this.characters.giveWhatFits(p.c, left.map(({ stack }) => ({ item: stack.itemId, quantity: stack.count })), "LOOT");
    left.forEach(({ at, stack }, index) => {
      const count = got[index]!;
      body.items[at] = count < stack.count ? { ...stack, count: stack.count - count } : null;
    });
    body.waiting = false;
    this.refresh(p, now);
    p.combat.shields.value = p.combat.shields.max * share;
    p.combat.shields.asOf = now;
    this.mirror(p);
    const emptied = !body.items.some(Boolean);
    this.env.db.transaction(() => {
      this.characters.flush(p.c);
      this.persist(p);
      if (emptied) deleteBody(this.env.db, this.zone.id, body.entity.id);
      else this.saveBody(body, now);
    })();
    if (emptied) {
      this.bodies.delete(body.entity.id);
      for (const viewer of body.viewers) this.send(viewer, "loot_closed", { sourceId: body.entity.id });
      this.despawn(body.entity.id, "EXPIRED");
    } else this.touch(body.entity);
    this.sync(p, now);
    return true;
  }
  /** Fortify: a long buff kept as food is, counting down only while they play and ending at defeat; a recast replaces it. */
  private boon(p: ZonePlayer, abilityId: string, effect: KitEffectOf<"BOON">, now: number) {
    if (p.combat.defeated) return;
    p.c.buffs = [...p.c.buffs.filter(buff => buff.itemId !== abilityId),
      { itemId: abilityId, effect: { kind: "BOON", shields: effect.shields }, startAt: now, endsAt: now + effect.durationMs }];
    p.c.dirty.add("buffs");
    this.refresh(p, now);
    this.changed(p, now);
    this.sync(p, now);
  }
  nearestReturn(p: ZonePlayer): { position: Readonly<Vec3>; yaw: number } {
    const at = p.entity.motion.position, places: readonly { position: Readonly<Vec3>; yaw: number }[] = [...unlockedPads(this.zone, p.c.pads), ...this.zone.returns ?? []];
    return places.reduce((best, place) => distance(place.position, at) < distance(best.position, at) ? place : best);
  }
  /** A pad is unlocked by reaching it. */
  private reachPads(p: ZonePlayer) {
    const pad = padAt(this.zone.pads, p.entity.motion.position, PAD_REACH.CLIENT);
    if (!pad || pad.main || p.c.pads.has(pad.id)) return;
    p.c.pads.add(pad.id);
    p.c.dirty.add("padIds");
  }

  // ------------------------------------------------------------------------------------------------ the tick

  protected onTick(now: number, dt: number) {
    // Shots land first: whatever was launched by now and is due has arrived.
    this.combat.landShots(now);
    if (now >= this.sampleAt) {
      this.sampleAt = now + ANALYTICS.positionMs;
      for (const p of this.players.values()) if (!p.combat.defeated && !p.entity.afk) {
        const [x, y, z] = p.entity.motion.position;
        this.characters.record(p.c, "pos", { x, y, z, area: p.area });
      }
    }
    for (const body of [...this.bodies.values()]) if (body.entity.corpseExpiresAt! <= now) this.removeBody(body, now);
    this.treasures.tick(now);
    for (const p of this.players.values()) {
      this.combat.tick(p, now);
      if (this.heldMotion.has(p) && this.combat.canMove(p, now)) {
        this.heldMotion.delete(p);
        if (p.entity.motion.locomotion === "AIRBORNE") {
          p.guard = { ...newGuard(now), takeoffAt: now, takeoffY: p.entity.motion.position[1], launchSpeed: 0 };
          p.contextId = crypto.randomUUID();
          p.entity.asOf = now;
          p.lastMotionAt = now;
          p.history.length = 0;
          record(p.history, p.entity.motion, now);
          this.broadcast(this.zone.id, "phase_shift", { sourceId: p.id, movement: this.controlled(p), reason: "CONTROL" },
            { near: [p.entity.motion.position] });
        }
      }
      this.expireBuffs(p, now);
      this.channel(p, now);
      this.locate(p);
      this.reachPads(p);
    }
    this.encounters.tick(now, dt);
    this.walks.tick(now, dt);
    this.combat.tickDots(now);
    this.combat.tickAuras(now);
    for (const p of this.players.values()) {
      const active = !p.combat.defeated && this.encounters.inCombat(p.id);
      if (active !== p.combat.inCombat) {
        p.combat.inCombat = active;
        this.refresh(p, now);
        this.sync(p, now);
      }
    }
    this.trades.sweep();
    this.shares.sweep();
    this.partyVitals(now);
    this.flushAll();
  }
  /**
 * Each party member's shields and defeat to their party's frames (gateway `party_vitals`), when they change, at most
 * every VITALS_MS.
 */
  private partyVitals(now: number) {
    if (now < this.vitalsAt) return;
    this.vitalsAt = now + VITALS_MS;
    for (const p of this.players.values()) {
      if (this.env.party(p.id).length < 2) continue;
      // Whole Shields rounded up, as every Shields reading shows them; the key changes only when the reading would.
      const shields = p.combat.shields, vitals = { shields: Math.ceil(resourceAt(shields, now)), maxShields: shields.max, defeated: p.combat.defeated };
      const key = `${vitals.shields}/${vitals.maxShields}/${vitals.defeated}`;
      if (this.vitalsSent.get(p.id) === key) continue;
      this.vitalsSent.set(p.id, key);
      this.env.publish("party_vitals", { id: p.id, vitals });
    }
  }
  private expireBuffs(p: ZonePlayer, now: number) {
    if (!expireBuffs(p.c, now)) return;
    this.refresh(p, now);
    this.sync(p, now);
    this.characters.flush(p.c);
  }
  private channel(p: ZonePlayer, now: number) {
    const channel = p.entity.channel;
    if (!channel) return;
    if (now < channel.endAt) return;
    if (channel.kind === "CHEST") return this.finishChest(p, channel.objectId, now);
    try {
      this.finishWork(p, channel.objectId, now);
      this.endChannel(p, null, now);
    } catch (error) {
      if (!(error instanceof Error) || !/^[A-Z_]+$/.test(error.message)) throw error;
      this.endChannel(p, error.message, now);
    }
  }
  /** Which area the player stands in; stepping into one runs its events. */
  private locate(p: ZonePlayer) {
    for (const [questId, state] of p.c.quests) {
      const quest = CONTENT.quests[questId]!;
      for (const objective of quest.objectives) {
        const done = state[objective.id] ?? 0;
        if (objective.kind !== "GO" || objective.place.kind !== "GROUND" || objective.place.zone !== this.zone.id
          || done >= objective.count || !objectiveOpen(quest, objective, state)) continue;
        const target = objective.sequence?.[done] ?? objective.place.target;
        // A person is arrived at where they stand now, their walk's stop as much as their post (talk reach as `npcNear`).
        const npc = this.npcs.get(target);
        const object = npc ? undefined : this.zone.interactables.find(({ id }) => id === target);
        const reach = npc ? distance(p.entity.motion.position, npc.motion.position)
          : object ? interactionDistance(p.entity.motion.position, object) : Infinity;
        if (reach <= REACH.talk.metres)
          this.characters.event(p.c, { kind: "GO", target: objective.sequence ? target : objective.target,
            place: { kind: "GROUND", zone: this.zone.id, target } });
      }
    }
    // Standing still, they are in the area they were in.
    const at = p.entity.motion.position, was = p.located;
    if (was && was[0] === at[0] && was[1] === at[1] && was[2] === at[2]) return;
    p.located = [at[0], at[1], at[2]];
    const space = this.world.sight.place(at);
    // In a room, the area holding it; off every room, open ground's areas answer by their outlines.
    const area = space === -1 ? groundAreaAt(this.zone.areas, at[0], at[2])?.id ?? null : this.areaOfSpace[space]!;
    if (area === p.area) return;
    p.area = area;
    this.areaEvents(p);
  }
  devDefeat(p: ZonePlayer) {
    if (!this.env.dev) throw new Error("DEV_ONLY");
    const now = this.env.now();
    this.strike(p, p.combat.shields.max, now);
    this.sync(p, now);
    this.flushAll();
  }
  /**
 * The area the player stands in: discovered, and its GO objectives counted. Runs on stepping into it and
 * whenever their quests change (flushAll; the sandbox's quest op).
 */
  areaEvents(p: ZonePlayer) {
    const area = p.area;
    if (!area) return;
    const c = p.c;
    const place = { kind: "GROUND" as const, zone: this.zone.id, target: area };
    if (!c.discoveries.has(area)) this.characters.discover(c, area, place);
    this.characters.arrive(c, place);
  }

  // ------------------------------------------------------------------------------------------------ feeds

  protected onFeed(topic: string, d: unknown) {
    if (topic === "window" && d && typeof d === "object" && "docked" in d && Array.isArray(d.docked)) {
      const key = JSON.stringify(d.docked);
      if (key === this.dockedKey) return;
      this.docked = d.docked as DockedShip[];
      this.dockedKey = key;
      for (const p of this.players.values()) this.windowShips(p);
    }
    // A party changed: each tap follows the tapper's party as it is now, and the new party hears everyone's vitals.
    if (topic === "party" && d && typeof d === "object" && "members" in d && Array.isArray(d.members)) {
      const members = d.members.filter((id): id is string => typeof id === "string");
      this.encounters.partyChanged();
      for (const id of members) this.vitalsSent.delete(id);
      this.flushAll();
    }
  }

  /** The player's equipped parts and mods, for tests and the sandbox. */
  equipmentOf(p: ZonePlayer): (PartItem | ModItem)[] {
    return equipmentWorn(p.c).map((id) => CONTENT.items[id] as PartItem | ModItem);
  }
  /** Refills a player's shields and resources (a level reached, the sandbox). */
  refill(p: ZonePlayer, now: number) {
    p.combat.shields.value = p.combat.shields.max;
    p.combat.shields.asOf = now;
    for (const def of resourceDefs()) if (def.scope === "CHARACTER") {
      const meter = p.resources[def.id]!;
      meter.value = startValue(def, meter.max);
      meter.asOf = now;
    }
  }
}
