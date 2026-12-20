// Fight's rules on the system shard: one Shields pool per ship, direction-independent damage and delayed recovery;
// enemies that engage flown ships; the guns' auto and the enemies' fire under one
// server rule (cone, range, line of sight: the static world is cover, civilians never); kills exploding and
// leaving their loot floating, a roll for each pilot of the tapper's party; death and respawn (crew salvage floats where the ship died,
// for its captains near).
import { fightShip } from "../harness/combat";
import { afterEach, describe, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import { ALL_REGIONS, type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { shipOf } from "../../src/server/system/ships";
import { beamAboard } from "../harness/boarding";
import { add, cloneState, cross, distance, EMPTY_WORLD, IDLE_INPUT, length, normalize, scale, sub, type Collider, type FlightWorld, type Vec3 } from "../../src/shared/flight";
import { blocked, GUNNERY, gunsBlock } from "../../src/shared/gunnery";
import { SOL_TRAFFIC, trafficPose } from "../../src/shared/traffic";
import { CONTENT, SHIP_STOCK, STARTER_HULL } from "../../src/shared/content";
import { hullBound } from "../../src/shared/enemy-hull";
import { regen, soak, type Defense } from "../../src/shared/fight";
import { rockSolid, SOL_MINEABLES } from "../../src/shared/mining";
import { cabinOf, nearestStation, SOL, SOL_WORLD, stationById, localPoseUp } from "../../src/shared/space";
import { regionOf } from "../../src/shared/deep-space";
import { REMAINS } from "../../src/shared/remains";
import { addItems } from "../../src/server/character/character";
import { countItem, equip, moveSlot } from "../../src/shared/loadout";
import { findPool } from "../../src/shared/work";

const WAYFARER = CONTENT.ships[STARTER_HULL]!, MAX = SHIP_STOCK.defense, GUNS = SHIP_STOCK.guns;
const DRONE = CONTENT.spaceEnemies.SCOUT_DRONE!;
const FARADAY = stationById(SOL, "FARADAY")!, DEIMOS = SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!;
/** Open space well clear of Faraday, its rocks and every spawn. */
const OPEN = add(FARADAY.position, [0, 3000, 0]);
/** Above Deimos, clear of its structure and its spawns. */
const BY_DEIMOS = add(DEIMOS.position, [0, 2000, 0]);
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** Aboard and at the helm, at `position` (facing `forward`), still. */
async function flying(name: string, position: Vec3, forward: Vec3 = [0, 0, 1], level = 1) {
  const { client, shipId } = await aboard(h, name, { level });
  client.dev("system.helm");
  client.dev("system.teleport", { position, forward });
  return { client, shipId };
}
const shipOfId = (id: string) => shard().ships.get(id)!;
/** Switches the guns' auto on at `target` and lets them fire until it is gone (killed, broken), at most `seconds`. */
function shoot(client: ScriptedClient, target: string, seconds = 60) {
  expect(client.command("space_ability", { slot: 1, target }).status).toBe("APPLIED");
  for (let t = 0; t < seconds * 1000 && shard().enemies.enemy(target); t += 100) h.advance(100);
  h.advance(500);
}
/** Every bolt and missile `shipId` fired that the client was shown, from the start. */
const boltsOf = (client: ScriptedClient, shipId: string) => client.all("space_bolt").filter(b => b.shipId === shipId);
/** Puts `a`, `b` (and more) in one group. */
function group(lead: ScriptedClient, ...others: ScriptedClient[]) {
  for (const other of others) {
    lead.command("party_invite", { name: other.name.toLowerCase() });
    other.command("party_accept", { inviteId: other.take("party_invite_received").inviteId });
  }
}
/** Holds enemy `id` still and its guns silent (a target to test hits on). */
function freeze(id: string) {
  const enemy = shard().enemies.enemy(id)!;
  enemy.def = { ...enemy.def, speed: 0, guns: { ...enemy.def.guns, range: 1 }, signatures: enemy.def.signatures.map(s => ({ ...s, range: 1 })) };
  enemy.velocity = [0, 0, 0];
}
/** Gives enemy `id` a defence nothing here wears through (a target that outlasts the test). */
function tough(id: string) {
  shard().enemies.enemy(id)!.defense = { shields: 1e5 };
}

describe("defence", () => {
  test("hits cap overkill; eligible recovery caps at maximum and never revives destroyed ships", () => {
    const d: Defense = { shields: 35 };
    expect(soak(d, 25)).toBe(25);
    expect(d.shields).toBe(10);
    expect(soak(d, 500)).toBe(10);
    expect(d.shields).toBe(0);
    const max = { shields: 160, regen: 16 }, later = { shields: 20 };
    expect(regen(d, max, 1)).toBe(false);
    expect(d.shields).toBe(0);
    expect(regen(later, max, 0.1)).toBe(true);
    expect(later.shields).toBe(21.6);
    regen(later, max, 100);
    expect(later.shields).toBe(max.shields);
  });

  test("a ship's Shields recover on combat exit, replicate and persist", async () => {
    h = await startSystem();
    const { client, shipId } = await flying("Ada", OPEN);
    client.dev("system.defense", { shields: 40 });
    fightShip(shard(), shipOfId(shipId));
    h.advance(2800);
    expect(shipOfId(shipId).defense.shields).toBe(40);
    shard().enemies.forget(shipId);
    h.advance(1200);
    const { shields } = shipOfId(shipId).defense;
    expect(shields - 40).toBeCloseTo(MAX.regen * 1.2, 7);
    expect(client.all("ship_defense").at(-1)!.shields).toBe(Math.ceil(shields));
    client.dev("system.stop");
    shard().shutdown();
    expect(shipOf(h.db, client.id)!.defense.shields).toBe(shields);
  });

  test("an engaged enemy blocks passive recovery even without hits, and recovery begins on combat exit", async () => {
    h = await startSystem();
    const { client, shipId } = await flying("Ada", OPEN);
    client.dev("system.defense", { shields: 40 });
    const { id } = client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 400 }) as { id: string };
    freeze(id);
    h.advance(10_000);
    expect(shipOfId(shipId).defense.shields).toBe(40);
    client.dev("system.kill");
    h.advance(100);
    expect(shipOfId(shipId).defense.shields).toBeCloseTo(40 + MAX.regen * 0.1, 7);
  });
});

describe("enemies", () => {
  test("an explicitly hostile drone engages a flown ship in range and its bolts wear the ship down", async () => {
    h = await startSystem();
    // High above Highport, away from the Moon and clear of the tender's cutters.
    const highport = SOL.structures.find(s => s.id === "LUNAR_HIGHPORT")!.position, up = localPoseUp(SOL, highport);
    const at = add(highport, scale(up, 3000));
    shard().enemies.add({ ...DRONE, disposition: "HOSTILE" }, at, [0, 0, 0, 1], null, null);
    // A parked ship is never a target.
    const { client: parked, shipId: parkedId } = await aboard(h, "Bo");
    const { client, shipId } = await flying("Ada", add(at, scale(up, 500)), scale(up, -1));
    client.drain();
    for (let i = 0; i < 40 && !client.has("ship_hit"); i++) h.advance(250);
    const hit = client.take("ship_hit");
    expect(hit.shipId).toBe(shipId);
    expect(hit.damage).toBe(DRONE.guns.damage);
    const engaged = [...shard().enemies.enemies.values()].filter(e => e.target === shipId);
    expect(engaged.length).toBeGreaterThan(0);
    expect(engaged.every(e => e.def.id === "SCOUT_DRONE" && e.entity.spaceEnemy!.engaged === shipId)).toBe(true);
    const seen = [...client.view.values()].filter(e => e.kind === "SPACE_ENEMY");
    expect(seen.some(e => e.spaceEnemy?.engaged === shipId)).toBe(true);
    expect(seen.every(e => e.defense !== undefined && e.spaceEnemy !== undefined)).toBe(true);
    expect(seen.find(e => e.spaceEnemy!.engaged === shipId)!.spaceEnemy!.enemyId).toBe("SCOUT_DRONE");
    // Its bolts are drawn by the pilots near, and they told on the ship's defence.
    expect(client.all("space_bolt").some(b => engaged.some(e => e.id === b.shipId))).toBe(true);
    const d = shipOfId(shipId).defense;
    expect(d.shields).toBeLessThan(MAX.shields);
    expect(shipOfId(shipId).entity.defense!.shields).toBeLessThan(1);
    expect(shipOfId(parkedId).defense).toEqual({ shields: MAX.shields });
    expect(parked.has("ship_hit")).toBe(false);
  });

  test("the guns are an auto: targeting alone never fires; switched on, they fire only inside the cone, in range and in sight", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await flying("Ada", OPEN, [0, 0, 1]);
    const { id, position } = ada.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 400 }) as { id: string; position: Vec3 };
    freeze(id);
    tough(id);
    ada.drain();
    // A target picked is only a target: nothing fires until the guns are switched on.
    h.advance(1000);
    expect(boltsOf(ada, shipId)).toEqual([]);
    expect(ada.command("space_ability", { slot: 1, target: "enemy-404" })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
    expect(ada.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
    expect(ada.take("space_auto")).toEqual({ targetId: id });
    h.advance(1000);
    const bolts = boltsOf(ada, shipId);
    expect(bolts.length).toBeGreaterThanOrEqual(Math.floor(1 / GUNS.interval) - 1);
    expect(bolts.length).toBeLessThanOrEqual(Math.ceil(1 / GUNS.interval) + 1);
    expect(bolts.every(b => b.targetId === id && b.kind === "GUN")).toBe(true);
    // The server decides the hits: each drains Shields when its bolt arrives.
    const hits = ada.all("enemy_hit");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(bolts.length);
    expect(hits[0]!.id).toBe(id);
    expect(hits[0]!.damage).toBe(GUNS.damage);
    // Turned 35° off it (past the 25° cone) the guns hold fire, still on; 15° off they fire again.
    const turn = (degrees: number, at: Vec3 = OPEN) => {
      const a = (degrees * Math.PI) / 180, toward = normalize(sub(position, at));
      ada.dev("system.teleport", { position: at, forward: normalize(add(scale(toward, Math.cos(a)), scale(normalize(cross(toward, [0, 1, 0])), Math.sin(a)))) });
      const before = boltsOf(ada, shipId).length;
      h.advance(1000);
      return boltsOf(ada, shipId).length - before;
    };
    expect(turn(35)).toBe(0);
    expect(turn(15)).toBeGreaterThan(0);
    // Out of range: held fire, the auto still on.
    expect(turn(0, add(position, [0, 0, -(GUNS.range + 200)]))).toBe(0);
    expect(ada.has("space_auto")).toBe(false);
    expect(turn(0)).toBeGreaterThan(0);
    // Off again: nothing more.
    expect(ada.command("space_ability", { slot: 1, target: null }).status).toBe("APPLIED");
    expect(ada.take("space_auto")).toEqual({ targetId: null });
    expect(turn(0)).toBe(0);
  });

  test("the first ability key only switches the guns on: pressed again on the same target they stay on, and a new target takes them there", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await flying("Ada", OPEN, [0, 0, 1]);
    const near = ada.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 400 }) as { id: string };
    const far = ada.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 450 }) as { id: string };
    for (const { id } of [near, far]) { freeze(id); tough(id); }
    ada.drain();
    expect(ada.command("space_ability", { slot: 1, target: near.id }).status).toBe("APPLIED");
    expect(ada.take("space_auto")).toEqual({ targetId: near.id });
    for (let press = 0; press < 3; press++) {
      expect(ada.command("space_ability", { slot: 1, target: near.id }).status).toBe("APPLIED");
      expect(ada.has("space_auto")).toBe(false);
    }
    expect(shipOfId(shipId).guns.targetId).toBe(near.id);
    // The key's click twin on another enemy: the guns go there, and only a press with no target (Esc, clearing) turns them off.
    expect(ada.command("space_ability", { slot: 1, target: far.id }).status).toBe("APPLIED");
    expect(ada.take("space_auto")).toEqual({ targetId: far.id });
    expect(shipOfId(shipId).guns.targetId).toBe(far.id);
  });

  test("a rock blocks shots both ways: the guns hold fire behind it, and an enemy behind it cannot hit you", async () => {
    h = await startSystem();
    const rock = [...SOL_MINEABLES.values()].find(m => rockSolid(m.rock) > 15)!.rock;
    const gap = rockSolid(rock) + 160;
    const at = add(rock.position, [0, 0, -gap]);
    const { client: ada, shipId } = await flying("Ada", at, [0, 0, 1]);
    // A cutter straight beyond the rock, held there; its guns live. Held, it must never break off its run, which it could
    // never come about from: `keepAt` 0, so it never closes to its break distance (its id would otherwise pick one).
    const { id } = ada.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 2 * gap }) as { id: string };
    const enemy = shard().enemies.enemy(id)!;
    enemy.def = { ...enemy.def, speed: 0, keepAt: 0, guns: { ...enemy.def.guns, range: 3 * gap }, signatures: enemy.def.signatures.map(s => ({ ...s, range: 1 })) };
    ada.drain();
    expect(ada.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
    h.advance(3000);
    expect(boltsOf(ada, shipId)).toEqual([]);
    expect(ada.all("space_bolt").some(b => b.shipId === id)).toBe(false);
    expect(ada.has("ship_hit")).toBe(false);
    // Out of its shadow: the guns open up, and so does the cutter.
    const clear = add(at, [rockSolid(rock) + 60, 0, 0]);
    ada.dev("system.teleport", { position: clear, forward: normalize(sub(enemy.position, clear)) });
    for (let i = 0; i < 40 && !ada.has("ship_hit"); i++) h.advance(250);
    expect(boltsOf(ada, shipId).length).toBeGreaterThan(0);
    expect(ada.all("enemy_hit").length).toBeGreaterThan(0);
    const fired = ada.all("space_bolt").filter(b => b.shipId === id);
    expect(fired.length).toBeGreaterThan(0);
    expect(fired.every(b => b.targetId === shipId)).toBe(true);
    expect(ada.take("ship_hit").shipId).toBe(shipId);
  });

  test("a ship kill's blueprint rolls and XP belong to the tapper's nearby party, each pilot their own, not an unrelated finisher", async () => {
    h = await startSystem();
    const { client: ada } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 600, 0]), [0, 0, 1], 18);
    const { client: cy } = await flying("Cy", add(OPEN, [0, 650, 0]));
    group(bo, cy);
    // A kill drops only finds priced at or below its level: the first space enemy high enough to drop one.
    const finder = Object.values(CONTENT.spaceEnemies).sort((a, b) => a.level - b.level).find(e => findPool(e.level).length)!, findId = findPool(finder.level)[0]!;
    const { id } = ada.dev("system.spawn", { enemyId: finder.id, distance: 150 }) as { id: string };
    const enemy = shard().enemies.enemy(id)!;
    enemy.tapper = bo.id;
    enemy.attackers.add(bo.id);
    const adaCharacter = shard().players.get(ada.id)!.character, boCharacter = shard().players.get(bo.id)!.character;
    const adaXp = adaCharacter.xp, boXp = boCharacter.xp;
    const cyCharacter = shard().players.get(cy.id)!.character, cyXp = cyCharacter.xp;
    shard().random = () => 0;
    ada.dev("system.kill");
    // Every blueprint roll hits: Bo and Cy each have one of their own floating there.
    const finds = [...shard().mining.fragments.values()].filter(f => f.itemId === findId);
    expect(finds.map(f => [...f.shares!]).sort()).toEqual([[bo.id], [cy.id]].sort());
    const find = finds.find(f => f.shares!.has(bo.id))!;
    expect(distance(find.entity.motion.position, enemy.position)).toBeLessThan(hullBound(finder.hull) + 1);
    h.advance(200);
    expect(bo.view.has(find.entity.id)).toBe(true);
    expect(ada.view.has(find.entity.id)).toBe(false);
    bo.dev("system.teleport", { position: find.entity.motion.position });
    h.advance(100);
    expect(countItem(adaCharacter, findId)).toBe(0);
    expect(countItem(boCharacter, findId)).toBe(1);
    expect(adaCharacter.xp).toBe(adaXp);
    expect(boCharacter.xp).toBe(boXp + enemy.def.xp);
    expect(cyCharacter.xp).toBe(cyXp + enemy.def.xp);
  });

  test("with its tapper gone from space, a kill still pays the tapper's party near it, never an unrelated finisher", async () => {
    h = await startSystem();
    const { client: ada } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 600, 0]));
    // Dee tapped it and is gone, down on the ground; Bo, of her party, fought on.
    const dee = await h.newPlayer("Dee");
    group(dee, bo);
    const { id } = ada.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 150 }) as { id: string };
    const enemy = shard().enemies.enemy(id)!;
    enemy.tapper = dee.id;
    enemy.attackers.add(bo.id);
    const adaCharacter = shard().players.get(ada.id)!.character, boCharacter = shard().players.get(bo.id)!.character;
    const adaXp = adaCharacter.xp, boXp = boCharacter.xp;
    ada.dev("system.kill");
    const owed = [...shard().mining.fragments.values()].filter(f => f.remains === id).map(f => [...f.shares!]);
    expect(owed.length).toBeGreaterThan(0);
    expect(owed.every(shares => shares.length === 1 && shares[0] === bo.id)).toBe(true);
    expect(boCharacter.xp).toBe(boXp + enemy.def.xp);
    expect(adaCharacter.xp).toBe(adaXp);
  });

  test("a kill explodes where it was and its loot floats there, a roll for each pilot of its tapper's party, each seeing and scooping only their own", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 600, 0]));
    const { client: cy } = await flying("Cy", add(OPEN, [0, 900, 0]));
    group(ada, bo);
    // Loaded dice: every roll hits, every first pick; no blueprint.
    shard().enemies.rng = () => 0;
    shard().random = () => 0.99;
    const { id } = ada.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 150 }) as { id: string };
    freeze(id);
    const at = [...shard().enemies.enemy(id)!.position] as Vec3;
    ada.drain();
    bo.drain();
    shoot(ada, id);
    // The kill stops the guns: their target is gone.
    expect(ada.all("space_auto").at(-1)).toEqual({ targetId: null });
    expect(ada.take("enemy_killed")).toEqual({ id, enemyId: "SCOUT_DRONE" });
    expect(bo.take("enemy_killed")).toEqual({ id, enemyId: "SCOUT_DRONE" });
    expect(shard().enemies.enemy(id)).toBeNull();
    // Every roll of the drone's table, its first pick, for Ada and for Bo, all floating where it died.
    const drop = CONTENT.loot[CONTENT.spaceEnemies.SCOUT_DRONE!.loot]!.rolls.map(({ picks: [pick] }) => {
      if (!pick || !("item" in pick)) throw new Error("the drone's rolls each pick an item first");
      return pick.item;
    }).sort();
    const loot = [...shard().mining.fragments.values()].filter(f => f.remains === id);
    expect(loot).toHaveLength(2 * drop.length);
    expect(loot.every(f => distance(f.entity.motion.position, at) < 60)).toBe(true);
    for (const client of [ada, bo])
      expect(loot.filter(f => f.shares?.size === 1 && f.shares.has(client.id)).map(f => f.itemId).sort()).toEqual(drop);
    h.advance(200);
    // Each is shown their own alone: Cy, who sees Ada's ship, sees none of it.
    expect(cy.view.has(shipId)).toBe(true);
    for (const f of loot) {
      expect(ada.view.has(f.entity.id)).toBe(f.shares!.has(ada.id));
      expect(bo.view.has(f.entity.id)).toBe(f.shares!.has(bo.id));
      expect(cy.view.has(f.entity.id)).toBe(false);
    }
    // Cy flies through it all for nothing; Bo scoops his own, decor and salvage alike, and leaves Ada's floating.
    for (const client of [cy, bo]) for (const f of loot) {
      client.dev("system.teleport", { position: f.entity.motion.position });
      h.advance(100);
    }
    const cyCharacter = shard().players.get(cy.id)!.character, boCharacter = shard().players.get(bo.id)!.character;
    for (const itemId of drop) {
      expect(countItem(cyCharacter, itemId)).toBe(0);
      expect(countItem(boCharacter, itemId)).toBe(1);
    }
    expect(bo.all("salvage_scooped").map(s => s.itemId).sort()).toEqual(drop);
    expect(countItem(shard().players.get(ada.id)!.character, "DRONE_CORE")).toBe(0);
    expect(shard().mining.remaining(id)).toBe(drop.length);
    // Ada's is still there for her.
    for (const f of loot) {
      ada.dev("system.teleport", { position: f.entity.motion.position });
      h.advance(100);
    }
    expect(countItem(shard().players.get(ada.id)!.character, "DRONE_CORE")).toBe(1);
    expect(shard().mining.remaining(id)).toBe(0);

    // The boss Marauder's kill: its sure star chart floats with its salvage for its killer alone, and flying to it scoops
    // it (all of a boss's many pieces would overfill a new captain's bags).
    ada.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
    const { id: marauder } = ada.dev("system.loot", { enemyId: "PIRATE_MARAUDER", loaded: true }) as { id: string };
    const floating = [...shard().mining.fragments.values()].filter(f => f.remains === marauder && f.shares?.has(ada.id));
    const chart = floating.find(f => f.itemId === "DECOR_STAR_CHART")!;
    expect(chart).toBeDefined();
    const scooped = ada.all("salvage_scooped").length;
    ada.dev("system.teleport", { position: chart.entity.motion.position });
    h.advance(100);
    const took = ada.all("salvage_scooped").slice(scooped).map(s => s.itemId);
    expect(took).toContain("DECOR_STAR_CHART");
    expect(took.every(itemId => floating.some(f => f.itemId === itemId))).toBe(true);
  });

  test("enemy hits, damage and party-relative taps reach observers and survive late interest arrival", async () => {
    h = await startSystem();
    const { client: ada } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 600, 0]));
    const { client: cy } = await flying("Cy", add(OPEN, [0, 40_000, 0]));
    expect(cy.command("helm_leave", {}).status).toBe("APPLIED");
    const { id } = ada.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 150 }) as { id: string };
    freeze(id);
    h.advance(100);
    for (const client of [ada, bo, cy]) client.drain();
    expect(ada.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
    for (let elapsed = 0; elapsed < 2000 && !ada.has("enemy_hit"); elapsed += 100) h.advance(100);
    expect(ada.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
    const enemy = shard().enemies.enemy(id)!;
    expect(ada.all("enemy_hit").length).toBeGreaterThan(0);
    // The numbers are the shooter's crew's; an observer reads the damage off the enemy's defense.
    expect(bo.has("enemy_hit")).toBe(false);
    expect(cy.has("enemy_hit")).toBe(false);
    expect(bo.view.get(id)?.defense).toEqual(enemy.entity.defense);
    expect(bo.view.get(id)!.defense!.shields).toBeLessThan(1);
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBe(true);
    group(ada, bo);
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBeUndefined();
    expect(bo.command("party_leave", {}).status).toBe("APPLIED");
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBe(true);
    bo.dev("system.teleport", { position: add(OPEN, [0, 40_000, 0]) });
    h.advance(1200);
    expect(bo.view.has(id)).toBe(false);
    shard().enemies.damage(enemy, GUNS.damage, null, ada.id);
    bo.dev("system.teleport", { position: add(OPEN, [0, 600, 0]) });
    h.advance(100);
    expect(bo.view.get(id)?.defense).toEqual(enemy.entity.defense);
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBe(true);
    const { client: dee } = await flying("Dee", add(OPEN, [0, 900, 0]));
    h.advance(100);
    expect(dee.view.get(id)?.defense).toEqual(enemy.entity.defense);
    expect(dee.view.get(id)?.spaceEnemy?.tapped).toBe(true);
    shard().enemies.release(ada.id);
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBeUndefined();
    expect(dee.view.get(id)?.spaceEnemy?.tapped).toBeUndefined();
  });

  test("the first pilot to hit an enemy taps it for their party; a stranger sees it greyed; it lets go when they leave the fight", async () => {
    h = await startSystem();
    const { client: ada } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 600, 0]));
    const { client: cy } = await flying("Cy", add(OPEN, [0, 900, 0]));
    group(ada, bo);
    const { id } = ada.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 150 }) as { id: string };
    freeze(id);
    tough(id);
    const enemy = shard().enemies.enemy(id)!;
    shard().enemies.damage(enemy, 1, shard().players.get(ada.id)!.shipId, ada.id);
    shard().enemies.damage(enemy, 1, null, cy.id);
    h.advance(200);
    expect(enemy.tapper).toBe(ada.id);
    expect(cy.view.get(id)?.spaceEnemy?.tapped).toBe(true);
    expect(bo.view.get(id)?.spaceEnemy?.tapped).toBeUndefined();
    // Ada's ship lost (or her gone): none of her party is left fighting it.
    shard().enemies.release(ada.id);
    h.advance(200);
    expect(enemy.tapper).toBeNull();
    expect(cy.view.get(id)?.spaceEnemy?.tapped).toBeUndefined();
    shard().enemies.damage(enemy, 1, null, cy.id);
    expect(enemy.tapper).toBe(cy.id);
  });
});

describe("death", () => {

  test("empty player wrecks survive manual towing for five minutes while empty NPC wrecks clear after one", async () => {
    h = await startSystem();
    const { client, shipId } = await flying("Ada", OPEN);
    const { id } = client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 200 }) as { id: string };
    shard().enemies.rng = () => 0;
    shard().random = () => 0.99;
    client.dev("system.kill");
    for (const fragment of [...shard().mining.fragments.values()]) {
      if (!shard().mining.remaining(id)) break;
      client.dev("system.teleport", { position: fragment.entity.motion.position });
      h.advance(100);
    }
    expect(shard().mining.remaining(id)).toBe(0);
    client.dev("system.inventory", { items: {} });
    client.dev("system.defense", { shields: 0 });
    expect(client.command("space_respawn", {}).status).toBe("APPLIED");
    const wreck = [...shard().wrecks.values()].find(w => w.entity.kind === "SHIP")!;
    h.jump(59_900);
    expect(shard().wrecks.has(id)).toBe(true);
    expect(shard().wrecks.has(wreck.entity.id)).toBe(true);
    h.advance(100);
    expect(shard().wrecks.has(id)).toBe(false);
    expect(shard().wrecks.has(wreck.entity.id)).toBe(true);
    h.jump(239_900);
    expect(shard().wrecks.has(wreck.entity.id)).toBe(true);
    h.advance(100);
    expect(shard().wrecks.has(wreck.entity.id)).toBe(false);
    expect(shipOfId(shipId).derelict).toBeNull();
  });

  test("destroyed near Deimos: the owner's tow restores the whole crew at the nearest other station, a passenger's is refused, and the wreck stays", async () => {
    h = await startSystem({ shards: ALL_REGIONS });
    const { client, shipId } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
    group(client, bo);
    expect(beamAboard(h, bo, client).status).toBe("APPLIED");
    h.advance(100);
    client.dev("system.inventory", { items: { IRON_ORE: 4 } });
    client.dev("system.helm");
    client.dev("system.teleport", { position: BY_DEIMOS, forward: [0, 0, 1] });
    h.advance(200);
    expect(client.session!.shard).toEqual({ kind: "SYSTEM", id: "SOL", region: "MARS" });
    expect(bo.session!.frameId).toBe(`cabin:${shipId}`);
    const mars = h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "MARS" });
    client.dev("system.defense", { shields: 5 });
    const { id } = client.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 300 }) as { id: string };
    client.drain();
    for (let i = 0; i < 40 && !client.has("ship_destroyed"); i++) h.advance(250);
    expect(client.take("ship_destroyed")).toEqual({ items: { IRON_ORE: 4 } });
    const ship = mars.ships.get(shipId)!;
    expect(countItem(mars.players.get(client.id)!.character, "IRON_ORE")).toBe(0);
    expect(h.db.query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM character_items WHERE character_id = ? AND item_id = 'IRON_ORE'").get(client.id)!.count).toBe(0);
    const spilled = [...mars.mining.fragments.values()].filter(f => distance(f.entity.motion.position, BY_DEIMOS) < 400);
    expect(spilled.map(f => f.itemId)).toEqual(["IRON_ORE", "IRON_ORE", "IRON_ORE", "IRON_ORE"]);
    expect(spilled.every(f => f.shares?.has(client.id))).toBe(true);
    expect(spilled.every(f => f.expiresAt === ship.derelict!.until)).toBe(true);
    expect(ship.entity.derelict).toBe(true);
    expect(ship.defense.shields).toBe(0);
    expect(distance(ship.state.position, BY_DEIMOS)).toBeLessThan(400);
    const { position, orientation } = structuredClone(ship.state);
    expect(ship.state.velocity).toEqual([0, 0, 0]);
    expect(ship.state.spin).toEqual([0, 0, 0]);
    expect(ship.state.throttle).toBe(0);
    h.advance(1000);
    expect(ship.state.position).toEqual(position);
    expect(ship.state.orientation).toEqual(orientation);
    expect(countItem(mars.players.get(client.id)!.character, "IRON_ORE")).toBe(0);
    expect(bo.command("space_respawn", {})).toMatchObject({ status: "REJECTED", reason: "NOT_YOUR_SHIP" });
    expect(ship.derelict).not.toBeNull();
    expect(client.command("space_respawn", {}).status).toBe("APPLIED");
    expect(ship.derelict).toBeNull();
    const wreck = [...mars.wrecks.values()].find(w => w.entity.kind === "SHIP")!;
    expect(wreck.entity.derelict).toBe(true);
    // Towed into the nearest station's approach spread, stopped, whole, still at the helm.
    const harbour = nearestStation(SOL, BY_DEIMOS);
    expect(harbour.id).not.toBe(DEIMOS.id);
    expect(regionOf(SOL, harbour.position).id).not.toBe("MARS");
    expect(distance(ship.state.position, harbour.spread.center)).toBeLessThanOrEqual(harbour.spread.radius);
    expect(ship.state.orientation).toEqual(harbour.spread.orientation);
    expect(distance(ship.state.position, harbour.position)).toBeLessThan(harbour.dock);
    expect(ship.state.velocity).toEqual([0, 0, 0]);
    expect(ship.pilotId).toBe(client.id);
    expect(ship.defense).toEqual({ shields: MAX.shields });
    expect(distance(client.all("ship_state").at(-1)!.state.position, ship.state.position)).toBeLessThan(0.01);
    expect(mars.enemies.enemy(id)!.target).toBeNull();
    h.advance(1000);
    const home = { kind: "SYSTEM", id: "SOL", region: regionOf(SOL, harbour.position).id } as const;
    const recovered = h.shard<SystemShard>(home).ships.get(shipId)!;
    expect(mars.ships.has(shipId)).toBe(false);
    expect(mars.players.has(client.id) || mars.players.has(bo.id)).toBe(false);
    expect([...recovered.crew].map(player => player.id).sort()).toEqual([client.id, bo.id].sort());
    expect(recovered.pilotId).toBe(client.id);
    expect(recovered.state.velocity).toEqual([0, 0, 0]);
    expect(recovered.state.spin).toEqual([0, 0, 0]);
    expect(recovered.state.throttle).toBe(0);
    expect(recovered.defense).toEqual({ shields: MAX.shields });
    expect(client.session!.shard).toEqual(home);
    expect(client.session!.scene).toBe("HELM");
    expect(bo.session!.shard).toEqual(home);
    expect(bo.session!.scene).toBe("INTERIOR");
    expect(bo.session!.frameId).toBe(`cabin:${shipId}`);
    expect(bo.session!.space!.ship.id).toBe(shipId);
    expect(wreck.entity.motion.position).toEqual(position);
    expect(wreck.entity.motion.orientation).toEqual(orientation);
    expect(wreck.entity.motion.velocity).toEqual([0, 0, 0]);
    expect(mars.enemies.enemy(id)!.target).toBeNull();
    h.jump(REMAINS.ms);
    expect([...mars.wrecks.values()].some(w => w.entity.kind === "SHIP")).toBe(false);
    expect(spilled.some(f => mars.mining.fragments.has(f.entity.id))).toBe(false);
  });

  test("a derelict's console can be sat at and left, but it stays frozen and cannot be operated or customized before recovery", async () => {
    h = await startSystem();
    const { client, shipId } = await flying("Ada", OPEN);
    client.dev("system.defense", { shields: 0 });
    const ship = shipOfId(shipId), wreck = ship.derelict!;
    expect(wreck).not.toBeNull();
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    expect(ship.pilotId).toBeNull();
    expect(client.session!.scene).toBe("INTERIOR");
    expect(client.session!.frameId).toBe(`cabin:${shipId}`);
    const from = client.movement!.motion, position = add(from.position, [0, 0, -0.2]);
    h.advance(100);
    client.sendMotion({ ...from, position, velocity: [0, 0, -2] });
    expect(client.all("motion_ack").at(-1)!.corrected).toBe(false);
    expect(shard().players.get(client.id)!.entity.motion.position).toEqual(position);
    expect(client.command("exterior_apply", { hullId: STARTER_HULL })).toMatchObject({ status: "REJECTED", reason: "DESTROYED" });
    expect(client.command("space_ability", { slot: 1, target: null })).toMatchObject({ status: "REJECTED", reason: "NOT_AT_HELM" });
    // Sitting down again is allowed; the hull stays frozen whatever its pilot asks of it.
    const frozen = structuredClone(ship.state);
    expect(client.command("helm_take", {}).status).toBe("APPLIED");
    expect(ship.pilotId).toBe(client.id);
    expect(client.all("player_placed").at(-1)).toMatchObject({ scene: "HELM", reason: "HELM_TAKE" });
    expect(client.all("ship_state").at(-1)).toMatchObject({ pilotId: client.id, derelict: wreck.until });
    const flown = cloneState(ship.state);
    flown.position = add(flown.position, [0, 0, 5]);
    flown.throttle = 1;
    client.send("flight_update", { seq: ship.seq + 1, context: ship.context, input: { ...IDLE_INPUT, throttleUp: true, yaw: 1 }, state: flown, impact: 0 });
    h.advance(1000);
    expect(ship.state).toEqual(frozen);
    expect(client.command("space_ability", { slot: 1, target: null })).toMatchObject({ status: "REJECTED", reason: "DESTROYED" });
    expect(client.command("exterior_apply", { hullId: STARTER_HULL })).toMatchObject({ status: "REJECTED", reason: "DESTROYED" });
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    expect(ship.pilotId).toBeNull();
    expect(client.command("helm_take", {}).status).toBe("APPLIED");
    h.advance(1000);
    expect(ship.derelict).toBe(wreck);
    expect(ship.defense.shields).toBe(0);
    // Towing home works from the console as it does from the cabin.
    expect(client.command("space_respawn", {}).status).toBe("APPLIED");
    expect(ship.derelict).toBeNull();
    expect(ship.pilotId).toBe(client.id);
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    expect(client.command("helm_take", {}).status).toBe("APPLIED");
  });

  /** Open space above Ellis Yard, which is nearer than Faraday or Gantry Works. */
  const BY_ELLIS = add(stationById(SOL, "ELLIS_YARD")!.position, [0, 3000, 0]);
  const inSpread = (position: Vec3, id: string) => {
    const { spread } = stationById(SOL, id)!;
    return distance(position, spread.center) <= spread.radius;
  };
  /** Gives `client`'s character exactly the charted stations `ids`. */
  const chart = (client: ScriptedClient, ids: readonly string[]) => {
    const found = shard().players.get(client.id)!.character.discoveries;
    found.clear();
    for (const id of ids) found.add(id);
  };

  test.each([
    ["a nearer undiscovered station is passed over for the nearest charted one", ["FARADAY", "GANTRY_WORKS"], "FARADAY"],
    ["nothing charted falls back to the nearest station", [], "ELLIS_YARD"],
  ] as const)("a derelict is towed home to the owner's nearest charted harbour: %s", async (_name, charted, expected) => {
    h = await startSystem();
    const { client, shipId } = await flying("Ada", BY_ELLIS);
    chart(client, charted);
    client.dev("system.defense", { shields: 0 });
    const ship = shipOfId(shipId);
    expect(ship.derelict).not.toBeNull();
    expect(client.command("space_respawn", {}).status).toBe("APPLIED");
    expect(inSpread(ship.state.position, expected)).toBe(true);
    expect(ship.derelict).toBeNull();
  });

  test("a guest cannot tow, but leaves a derelict from the cabin or its console to their own nearest charted harbour", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
    group(ada, bo);
    expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
    h.advance(100);
    ada.dev("system.helm");
    ada.dev("system.teleport", { position: BY_ELLIS });
    chart(ada, ["FARADAY"]);
    chart(bo, ["GANTRY_WORKS"]);
    ada.dev("system.defense", { shields: 0 });
    const ship = shipOfId(shipId), cabin = cabinOf(ship.interior), boShip = shipOf(h.db, bo.id)!.id;
    expect(ship.derelict).not.toBeNull();
    expect(bo.command("space_respawn", {})).toMatchObject({ status: "REJECTED", reason: "NOT_YOUR_SHIP" });
    expect(ship.derelict).not.toBeNull();
    // A guest may sit at the dead console once the owner stands, and leave from it.
    expect(ada.command("helm_leave", {}).status).toBe("APPLIED");
    bo.dev("system.stand", { at: [cabin.helm[0], cabin.helm[2]], yaw: 0 });
    expect(bo.command("helm_take", {}).status).toBe("APPLIED");
    expect(ship.pilotId).toBe(bo.id);
    expect(bo.command("ship_leave", {}).status).toBe("APPLIED");
    h.advance(200);
    expect(ship.derelict).not.toBeNull();
    expect(ship.crew.has(shard().players.get(bo.id)!)).toBe(false);
    const landed = (shard().ships.get(boShip) ?? shipOf(h.db, bo.id)!).state.position;
    expect(inSpread(landed, "GANTRY_WORKS")).toBe(true);
    expect(distance(landed, ship.state.position)).toBeGreaterThan(1000);
  });

  test.each(["unlooted", "collected", "empty"] as const)("automatic tow waits five minutes with %s salvage", async loot => {
    h = await startSystem();
    const { client: ada, shipId } = await flying("Ada", OPEN);
    const { client: bo } = await flying("Bo", add(OPEN, [0, 200, 0]));
    ada.dev("system.inventory", { items: loot === "empty" ? {} : { IRON_ORE: 1 } });
    // Destruction must cancel existing linear and angular motion, not just stop new input.
    const ship = shipOfId(shipId);
    ship.state.velocity = [10, 20, 30];
    ship.state.drift = [5, -10, 15];
    ship.state.spin = [0.1, 0.2, 0.3];
    ship.state.throttle = 1;
    const { position, orientation } = structuredClone(ship.state), diedAt = h.now();
    ada.dev("system.defense", { shields: 0 });
    expect(ada.command("space_ability", { slot: 1, target: null })).toMatchObject({ status: "REJECTED", reason: "DESTROYED" });
    if (loot === "collected") {
      const fragment = [...shard().mining.fragments.values()][0]!;
      bo.dev("system.teleport", { position: fragment.entity.motion.position });
      h.advance(200);
      expect(countItem(shard().players.get(bo.id)!.character, "IRON_ORE")).toBe(1);
    }
    for (const elapsed of [60_100, 299_900]) {
      h.jump(diedAt + elapsed - h.now());
      expect(ship.derelict).not.toBeNull();
      expect(ship.state.position).toEqual(position);
      expect(ship.state.orientation).toEqual(orientation);
      expect(ship.state.velocity).toEqual([0, 0, 0]);
      expect(ship.state.drift).toEqual([0, 0, 0]);
      expect(ship.state.spin).toEqual([0, 0, 0]);
      expect(ship.state.throttle).toBe(0);
      expect(ada.all("ship_state").at(-1)!.derelict).toBe(diedAt + 300_000);
    }
    h.advance(100);
    expect(ship.derelict).toBeNull();
    expect(ship.defense.shields).toBe(MAX.shields);
    const harbour = nearestStation(SOL, position);
    expect(distance(ship.state.position, harbour.spread.center)).toBeLessThanOrEqual(harbour.spread.radius);
  });

  test("each crew member's salvage is immediately available to the nearby captains; late arrivals never gain rights", async () => {
    h = await startSystem();
    const { client: ada, shipId } = await aboard(h, "Ada"), { client: bo } = await aboard(h, "Bo");
    group(ada, bo);
    beamAboard(h, bo, ada);
    h.advance(200);
    expect(bo.session!.space!.ship.id).toBe(shipId);
    const a = shard().players.get(ada.id)!.character, b = shard().players.get(bo.id)!.character;
    const gear = addItems(a, [{ item: "DECOR_HERB_BOX", quantity: 1 }])[0]!;
    addItems(a, [{ item: "FUSE_CLIP", quantity: 3 }]);
    const [questItem] = addItems(a, [{ item: "BALLAST_CELL", quantity: 3 }]);
    addItems(b, [{ item: "BRAKE_SHOE", quantity: 2 }]);
    // Cabin crew lose salvage from every equipped bag, not just their backpack.
    const [bag] = addItems(b, [{ item: "SURVEY_SATCHEL", quantity: 1 }]);
    equip(b, bag!.instanceId);
    const [bagSalvage] = addItems(b, [{ item: "FUSE_CLIP", quantity: 1 }]);
    const index = b.containers[0]!.findIndex(s => s?.instanceId === bagSalvage!.instanceId);
    moveSlot(b, index, b.containers[0]!.length);
    addItems(a, [{ item: "IRON_ORE", quantity: 4 }, { item: "FUSE_CLIP", quantity: 2 }]);
    ada.dev("system.helm");
    ada.dev("system.teleport", { position: OPEN });
    expect(bo.session!.scene).toBe("INTERIOR");
    ada.drain();
    bo.drain();
    ada.dev("system.defense", { shields: 0 });
    expect(ada.take("ship_destroyed")).toEqual({ items: { IRON_ORE: 4, FUSE_CLIP: 5 } });
    expect(bo.take("ship_destroyed")).toEqual({ items: { BRAKE_SHOE: 2, FUSE_CLIP: 1 } });
    for (const itemId of ["FUSE_CLIP", "IRON_ORE"]) expect(countItem(a, itemId)).toBe(0);
    for (const itemId of ["FUSE_CLIP", "BRAKE_SHOE"]) expect(countItem(b, itemId)).toBe(0);
    // Only salvage drops: gear, decor and quest items stay.
    expect(countItem(a, "DECOR_HERB_BOX")).toBe(1);
    expect(countItem(a, "BALLAST_CELL")).toBe(3);
    expect(a.containers.flat().find(stack => stack?.instanceId === questItem!.instanceId)).toEqual(questItem!);
    expect(a.containers.flat().find(s => s?.instanceId === gear.instanceId)).toEqual(gear);
    expect(shipOfId(shipId).entity.derelict).toBe(true);
    for (const c of [a, b]) {
      const saved = h.db.query<{ item_id: string }, [string]>("SELECT item_id FROM character_items WHERE character_id = ? AND place = 'PACK'").all(c.id);
      expect(saved.some(row => CONTENT.items[row.item_id]!.kind === "SALVAGE")).toBe(false);
    }
    const fragments = [...shard().mining.fragments.values()];
    expect(fragments.every(f => distance(f.entity.motion.position, OPEN) <= WAYFARER.radius + 0.01)).toBe(true);
    expect(fragments.map(f => f.itemId).sort()).toEqual([...Array<string>(4).fill("IRON_ORE"), ...Array<string>(6).fill("FUSE_CLIP"), "BRAKE_SHOE", "BRAKE_SHOE"].sort());
    const target = fragments[0]!;
    expect(shard().mining.shows(target.entity.id, ada.id)).toBe(true);
    expect(shard().mining.shows(target.entity.id, bo.id)).toBe(true);
    const { client: cy } = await flying("Cy", add(OPEN, [0, 0, 40]));
    h.advance(200);
    expect(fragments.some(f => cy.view.has(f.entity.id))).toBe(false);
    cy.dev("system.teleport", { position: target.entity.motion.position });
    h.advance(100);
    expect(countItem(shard().players.get(cy.id)!.character, target.itemId)).toBe(0);
    // Waiting does not make loot public.
    cy.dev("system.teleport", { position: add(target.entity.motion.position, [0, 200, 0]) });
    h.jump(REMAINS.emptiedMs);
    expect(cy.view.has(target.entity.id)).toBe(false);
    expect(ada.command("space_respawn", {}).status).toBe("APPLIED");
    ada.dev("system.teleport", { position: target.entity.motion.position });
    h.advance(100);
    expect(countItem(a, target.itemId)).toBeGreaterThan(0);
  });
});

describe("cover", () => {
  /** A world of `solids` alone. */
  const only = (solids: readonly Collider[]): FlightWorld => ({ colliders(_c, _r, visit) { for (const s of solids) visit(s); } });
  const across = (solid: Collider) => {
    const side = solid.kind === "SPHERE" ? solid.radius : length(solid.half);
    return { from: add(solid.center, [side + 50, 0, 0] as Vec3), to: add(solid.center, [-side - 50, 0, 0] as Vec3) };
  };

  test("guns use inclusive target-surface range, including a source inside the target", () => {
    const from: Vec3 = [0, 0, 0], nose: Vec3 = [0, 0, 1], radius = 25, range = 100;
    const target: Vec3 = [0, 0, range + radius];
    expect(gunsBlock(from, nose, target, radius, range, GUNNERY.cone, EMPTY_WORLD, () => false)).toBeNull();
    expect(gunsBlock(from, nose, [0, 0, range + radius + 0.01], radius, range, GUNNERY.cone, EMPTY_WORLD, () => false)).toBe("OUT_OF_RANGE");
    expect(gunsBlock(from, nose, [0, 0, -radius / 2], radius, 0, GUNNERY.cone, EMPTY_WORLD, () => false)).toBeNull();
  });

  test("cover beyond a target's near surface does not block its shot", () => {
    const from: Vec3 = [0, 0, 0], target: Vec3 = [0, 0, 125];
    const behindSurface: Collider = { kind: "SPHERE", center: [0, 0, 110], radius: 5 };
    const beforeSurface: Collider = { kind: "SPHERE", center: [0, 0, 90], radius: 5 };
    expect(blocked(from, target, 25, only([behindSurface]), () => false)).toBe(false);
    expect(blocked(from, target, 25, only([beforeSurface]), () => false)).toBe(true);
  });

  test("a station's boxes and tanks block shots both ways, as rocks do; a civilian never does", () => {
    for (const kind of ["BOX", "ELLIPSOID"] as const) {
      const solid = SOL.structures.flatMap(structure => structure.colliders).find(c => c.kind === kind)!;
      const { from, to } = across(solid);
      expect(blocked(from, to, 5, only([solid]), () => false), kind).toBe(true);
      expect(blocked(to, from, 5, only([solid]), () => false), kind).toBe(true);
      expect(gunsBlock(from, normalize(sub(to, from)), to, 5, distance(from, to), GUNNERY.cone, only([solid]), () => false)).toBe("NO_LINE_OF_SIGHT");
      // A ship nosed into the station fires out of it.
      expect(blocked(solid.center, to, 5, only([solid]), () => false), kind).toBe(false);
    }
    // A shuttle mid-run, far from any station: a shot straight through it is clear.
    const shuttle = SOL_TRAFFIC.vehicles.get("civil:ellis-shuttle:0")!, lane = SOL_TRAFFIC.lanes.get(shuttle.lane)!;
    const at = trafficPose(SOL_TRAFFIC, shuttle, (lane.travelSeconds / 2 - shuttle.phaseSeconds) * 1000).position;
    expect(blocked(add(at, [200, 0, 0]), add(at, [-200, 0, 0]), 5, SOL_WORLD, () => false)).toBe(false);
  });

});
