import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { CONTENT, HELM_ABILITIES, MISSILE_VOLLEY, SHIP_STOCK, STARTER_HULL, UPGRADE_KINDS } from "../../src/shared/content";
import { add, distance } from "../../src/shared/flight";
import { abilityBar } from "../../src/shared/gunnery";
import { SOL, stationById } from "../../src/shared/space";
import { LOCAL_RANGE } from "../../src/shared/protocol/entities";
import { ARMOR_FLOOR, armoredHit, capacityOf, referenceHit, shipAbility, shipDefense, shipStats, shipUtility, upgradesOf } from "../../src/shared/ship-stats";
import { activeUpgrades, upgradeLine, upgradeRequirement } from "../../src/shared/ship-upgrades";
import type { ActiveUpgrades } from "../../src/shared/protocol";

const OPEN = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
let h: Harness;
let dir: string | undefined;
afterEach(async () => { await h?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });
const shard = () => h.shard<SystemShard>(EARTH);
const stats = (upgrades: ActiveUpgrades) => shipStats({ hull: STARTER_HULL, upgrades, level: 1 });

test("each tier adds its amount to its own stat (a flat kind) or multiplies it by its gain, and leaves every other stat at stock", () => {
  const stock = stats({}), stockUtility = shipUtility({}), volley = HELM_ABILITIES[MISSILE_VOLLEY]!;
  // The Maiden's three: Field Repair, Bulkhead and EMP, each read as its effect over a tier-1 module's (1 while closed).
  const slot = (upgrades: ActiveUpgrades, n: number) => abilityBar(STARTER_HULL, upgrades, 1).find(entry => entry.slot === n)?.ability;
  const authored = (id: string) => shipAbility(id, 1, []);
  const read = (upgrades: ActiveUpgrades) => {
    const { flight, defense, guns } = stats(upgrades), utility = shipUtility(upgrades), missiles = shipAbility(MISSILE_VOLLEY, 1, upgradesOf(upgrades));
    const [repair, bulkhead, emp] = [3, 4, 5].map(n => slot(upgrades, n));
    const [repair1, bulkhead1, emp1] = ["FIELD_REPAIR", "BULKHEAD", "EMP"].map(authored);
    return {
      SPEED: flight.maxSpeed - stock.flight.maxSpeed, ACCEL: flight.accel - stock.flight.accel, BRAKES: flight.brake - stock.flight.brake,
      WARP: flight.warpPace / stock.flight.warpPace, DAMAGE: guns.damage / stock.guns.damage, FIRE_RATE: stock.guns.interval / guns.interval,
      SHIELDS: defense.shields / stock.defense.shields, RANGE: guns.range - stock.guns.range, MINING: utility.rockDamage / stockUtility.rockDamage,
      SCOOP: utility.scoopReach - stockUtility.scoopReach, ARMOR: defense.armor, CABIN: capacityOf(upgrades),
      MISSILES: missiles.kind === "VOLLEY" && volley.kind === "VOLLEY" ? missiles.damage / volley.damage : 1,
      MODULE_1: repair?.kind === "FIELD_REPAIR" && repair1?.kind === "FIELD_REPAIR" ? repair.restore / repair1.restore : 1,
      MODULE_2: bulkhead?.kind === "BULKHEAD" && bulkhead1?.kind === "BULKHEAD" ? (1 - bulkhead.kept) / (1 - bulkhead1.kept) : 1,
      MODULE_3: emp?.kind === "EMP" && emp1?.kind === "EMP" ? emp.lockout / emp1.lockout : 1,
      turning: [flight.pitchRate / stock.flight.pitchRate, flight.yawRate / stock.flight.yawRate, flight.rollRate / stock.flight.rollRate],
    };
  };
  const base = read({});
  expect(base.turning).toEqual([1, 1, 1]);
  expect(CONTENT.ships[STARTER_HULL]!.abilities).toEqual(["FIELD_REPAIR", "BULKHEAD", "EMP"]);
  for (const upgrade of Object.values(CONTENT.upgrades)) {
    const got = read({ [upgrade.kind]: upgrade.id });
    const wanted = { ...base, [upgrade.kind]: upgrade.kind === "CABIN" ? upgrade.capacity : upgrade.kind === "ARMOR" ? upgrade.armor! * referenceHit(1) : upgrade.amount ?? upgrade.gain };
    for (const [key, value] of Object.entries(wanted)) {
      if (Array.isArray(value)) expect(got[key as keyof typeof got], `${upgrade.id} ${key}`).toEqual(value);
      else expect(got[key as keyof typeof got] as number, `${upgrade.id} ${key}`).toBeCloseTo(value as number, 10);
    }
  }
});

test("active upgrades are the highest learned tier of each ladder; a tier needs the one below", () => {
  expect(activeUpgrades(new Set())).toEqual({});
  expect(activeUpgrades(new Set(["CRUISE_ENGINE"]))).toEqual({ SPEED: "CRUISE_ENGINE" });
  expect(activeUpgrades(new Set(["CRUISE_ENGINE", "PURSUIT_CORE", "HIGH_OUTPUT_ENGINE"]))).toEqual({ SPEED: "PURSUIT_CORE" });
  expect(activeUpgrades(new Set(["BRAKING_JETS", "SHIELD_CAPACITOR", "FOCUSED_GUN_COILS"])))
    .toEqual({ BRAKES: "BRAKING_JETS", SHIELDS: "SHIELD_CAPACITOR", DAMAGE: "FOCUSED_GUN_COILS" });
  expect(activeUpgrades(new Set(["NOT_AN_UPGRADE"]))).toEqual({});
  for (const kind of UPGRADE_KINDS) {
    const line = upgradeLine(kind);
    expect(line.map(u => u.tier)).toEqual(line.map((_, i) => i + 1));
    expect(activeUpgrades(new Set(line.map(u => u.id)))[kind]).toBe(line.at(-1)!.id);
    expect(upgradeRequirement(line[0]!.id, new Set())).toBeNull();
    for (let i = 1; i < line.length; i++) {
      expect(upgradeRequirement(line[i]!.id, new Set())).toBe(line[i - 1]!);
      expect(upgradeRequirement(line[i]!.id, new Set([line[i - 1]!.id]))).toBeNull();
    }
  }
});

test("the longest RANGE tier keeps every ship reach under the space presence range", () => {
  const top = upgradeLine("RANGE").at(-1)!;
  const volleys = Object.values(HELM_ABILITIES).flatMap(ability => ability.kind === "VOLLEY" ? [ability.range] : []);
  for (const reach of [SHIP_STOCK.guns.range, ...volleys]) expect(reach + top.amount!).toBeLessThan(LOCAL_RANGE.space);
});

test("ARMOR takes a flat share of a reference hit off every enemy hit, never below its floor, growing with the owner's level", () => {
  const plated = CONTENT.upgrades.PLATED_HULL!, bulwark = upgradeLine("ARMOR").at(-1)!;
  expect(shipDefense(1, []).armor).toBe(0);
  expect(armoredHit(40, shipDefense(1, []))).toBe(40);
  const armor = shipDefense(5, [plated]).armor;
  expect(armor).toBeCloseTo(plated.armor! * referenceHit(5), 10);
  expect(shipDefense(15, [plated]).armor).toBeGreaterThan(armor);
  // An ordinary hit loses the flat amount; a small one is floored at its share, only when the flat would take more.
  const hit = referenceHit(5);
  expect(armoredHit(hit, { armor })).toBeCloseTo(hit - armor, 10);
  const small = armor / (1 - ARMOR_FLOOR) * 0.5;
  expect(armoredHit(small, { armor })).toBeCloseTo(small * ARMOR_FLOOR, 10);
  const edge = armor / (1 - ARMOR_FLOOR);
  expect(armoredHit(edge, { armor })).toBeCloseTo(edge - armor, 10);
  expect(armoredHit(hit, shipDefense(5, [bulwark]))).toBeLessThan(armoredHit(hit, { armor }));
});

function install(client: ScriptedClient, id: string) {
  const c = shard().players.get(client.id)!.character;
  const [blueprint] = addItems(c, [{ item: `BLUEPRINT_${id}`, quantity: 1 }]);
  expect(client.command("item_use", { instanceId: blueprint!.instanceId }).status).toBe("APPLIED");
}
async function flying(name: string) {
  const client = await h.newPlayer(name), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  client.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  return { client, ship: shard().ships.get(shipId)!, c: shard().players.get(client.id)!.character };
}

test("a tier learned out of order is refused TIER_LOCKED and stays in the bag; in order it refits the live ship and outlasts a restart", async () => {
  dir = mkdtempSync(join(tmpdir(), "frontier-ladder-"));
  const database = join(dir, "frontier.db");
  h = await startSystem({ database });
  const { client, ship, c } = await flying("Ada"), stock = ship.stats.maxSpeed;
  const [early] = addItems(c, [{ item: "BLUEPRINT_HIGH_OUTPUT_ENGINE", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: early!.instanceId })).toMatchObject({ status: "REJECTED", reason: "TIER_LOCKED" });
  expect(c.unlocks.UPGRADE.has("HIGH_OUTPUT_ENGINE")).toBe(false);
  expect(countItem(c, "BLUEPRINT_HIGH_OUTPUT_ENGINE")).toBe(1);
  expect(ship.upgrades).toEqual({});

  install(client, "CRUISE_ENGINE");
  expect(ship.stats.maxSpeed).toBeCloseTo(stock + CONTENT.upgrades.CRUISE_ENGINE!.amount!, 9);
  expect(client.command("item_use", { instanceId: early!.instanceId }).status).toBe("APPLIED");
  expect(ship.upgrades).toEqual({ SPEED: "HIGH_OUTPUT_ENGINE" });
  expect(ship.stats.maxSpeed).toBeCloseTo(stock + CONTENT.upgrades.HIGH_OUTPUT_ENGINE!.amount!, 9);
  expect(client.all("flight_tuning").at(-1)!.stats.maxSpeed).toBeCloseTo(ship.stats.maxSpeed, 9);
  const [spare] = addItems(c, [{ item: "BLUEPRINT_CRUISE_ENGINE", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: spare!.instanceId })).toMatchObject({ status: "REJECTED", reason: "ALREADY_UNLOCKED" });

  // Every unlock at once learns each ladder bottom up: the top of each is active.
  client.dev("system.unlocks.all");
  expect(ship.upgrades).toEqual(Object.fromEntries(UPGRADE_KINDS.map(kind => [kind, upgradeLine(kind).at(-1)!.id])));
  const wall = h.wallNow();
  await h.stop();
  h = await startSystem({ database, uptimeMs: 5, wallTimeMs: wall + 5000 });
  const back = h.connect((await h.login("player_ada")).identity);
  back.take("session_ready");
  expect([...shard().ships.values()][0]!.upgrades).toEqual(Object.fromEntries(UPGRADE_KINDS.map(kind => [kind, upgradeLine(kind).at(-1)!.id])));
});

test("a RANGE tier lengthens the guns' and the volley's reach on the server", async () => {
  h = await startSystem();
  const { client, ship } = await flying("Ada");
  install(client, "MISSILE_RACK");
  const volley = HELM_ABILITIES.MISSILE_VOLLEY!;
  if (volley.kind !== "VOLLEY") throw new Error("Missile Volley is no volley");
  const bar = () => client.all("space_abilities").at(-1)?.bar ?? client.session!.space!.abilities;
  const volleySlot = bar().find(slot => slot.abilityId === "MISSILE_VOLLEY")!.slot;
  // A still, silent target beyond the stock reach and within the first RANGE tier's.
  const added = CONTENT.upgrades.LONG_BARRELS!.amount!, between = SHIP_STOCK.guns.range + added / 2;
  const { id } = client.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: between }) as { id: string };
  const enemy = shard().enemies.enemy(id)!;
  enemy.def = { ...enemy.def, speed: 0, keepAt: 0, guns: { ...enemy.def.guns, range: 1 }, signatures: enemy.def.signatures.map(s => ({ ...s, range: 1 })) };
  enemy.defense = { shields: 1e6 };
  h.advance(100);
  const gap = distance(enemy.position, ship.state.position);
  expect(gap).toBeGreaterThan(SHIP_STOCK.guns.range + 40);
  expect(client.command("space_ability", { slot: volleySlot, target: id })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });

  install(client, "LONG_BARRELS");
  expect(ship.gunStats.range).toBeCloseTo(SHIP_STOCK.guns.range + added, 9);
  expect(bar().find(slot => slot.kind === "GUNS")!.range).toBeCloseTo(SHIP_STOCK.guns.range + added, 9);
  expect(bar().find(slot => slot.abilityId === "MISSILE_VOLLEY")!.range).toBeCloseTo(volley.range + added, 9);
  client.drain();
  expect(client.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
  for (let i = 0; i < 20 && !client.has("enemy_hit"); i++) h.advance(100);
  expect(client.has("enemy_hit")).toBe(true);
  expect(client.command("space_ability", { slot: volleySlot, target: id }).status).toBe("APPLIED");
});

test("an enemy bolt or special on an armoured ship loses ARMOR's flat amount", async () => {
  h = await startSystem();
  const { client, ship } = await flying("Ada");
  const { id } = client.dev("system.spawn", { enemyId: "PIRATE_CUTTER", distance: 300 }) as { id: string };
  const enemy = shard().enemies.enemy(id)!, authored = enemy.def;
  /** The next hit the ship takes from the cutter firing only its guns, or only its special. */
  const nextHit = (kind: "BOLT" | "SPECIAL") => {
    enemy.def = { ...authored, speed: 0, keepAt: 0, ...kind === "BOLT"
      ? { signatures: authored.signatures.map(s => ({ ...s, range: 1 })) } : { guns: { ...authored.guns, range: 1 } } };
    client.drain();
    client.dev("system.defense", { shields: ship.maxDefense.shields });
    for (let i = 0; i < 200 && !client.has("ship_hit"); i++) h.advance(100);
    return client.take("ship_hit").damage;
  };
  const bare = { bolt: nextHit("BOLT"), special: nextHit("SPECIAL") };
  install(client, "PLATED_HULL");
  expect(ship.maxDefense.armor).toBeCloseTo(CONTENT.upgrades.PLATED_HULL!.armor! * referenceHit(ship.level), 9);
  // `ship_hit` carries hundredths.
  expect(nextHit("BOLT")).toBeCloseTo(armoredHit(bare.bolt, ship.maxDefense), 1);
  expect(nextHit("SPECIAL")).toBeCloseTo(armoredHit(bare.special, ship.maxDefense), 1);
  expect(bare.bolt - armoredHit(bare.bolt, ship.maxDefense)).toBeGreaterThan(0.5);
});
