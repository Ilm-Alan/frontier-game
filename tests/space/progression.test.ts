import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { type Harness, type ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip, shipOf } from "../../src/server/system/ships";
import { beamAboard } from "../harness/boarding";
import { addItems } from "../../src/server/character/character";
import { CONTENT, HELM_ABILITIES, LEVEL_MAX, MISSILE_VOLLEY, SHIP_STOCK, STARTER_HULL, type HelmAbility } from "../../src/shared/content";
import { add } from "../../src/shared/flight";
import { levelThreshold } from "../../src/shared/rules";
import { SOL, stationById } from "../../src/shared/space";
import { POWER_GROWTH, powerAt } from "../../src/shared/power";
import { shipAbility, shipDefense, shipGuns } from "../../src/shared/ship-stats";

/** Helm ability `id` as a level-1 owner has it, narrowed to its kind (the generic narrowing TypeScript cannot follow). */
function helm<K extends HelmAbility["kind"]>(id: string, kind: K): Extract<HelmAbility, { kind: K }> {
  const ability = HELM_ABILITIES[id];
  if (ability?.kind !== kind) throw new Error(`${id} is no ${kind}`);
  return ability as Extract<HelmAbility, { kind: K }>;
}
const volley = helm(MISSILE_VOLLEY, "VOLLEY"), repair = helm("FIELD_REPAIR", "FIELD_REPAIR");
/** The Maiden's bar slot for hull ability `id` (the guns 1, the volley 2, its abilities from 3). */
const slotOf = (id: string) => CONTENT.ships[STARTER_HULL]!.abilities.indexOf(id) + 3;

const OPEN = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

async function aboard(name: string, level: number) {
  const client = await h.newPlayer(name);
  h.db.query("UPDATE characters SET xp = ? WHERE id = ?").run(levelThreshold(level), client.id);
  const shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  // The plain origin has no character writer; the system loads the persisted XP.
  return { client, ship: shard().ships.get(shipId)! };
}
function install(client: ScriptedClient, id: string) {
  const c = shard().players.get(client.id)!.character;
  const [blueprint] = addItems(c, [{ item: `BLUEPRINT_${id}`, quantity: 1 }]);
  expect(client.command("item_use", { instanceId: blueprint!.instanceId }).status).toBe("APPLIED");
}
/** Unlocks hull `hullId` for `client` and flies it. */
function fly(client: ScriptedClient, hullId: string) {
  shard().players.get(client.id)!.character.unlocks.HULL.add(hullId);
  expect(client.command("exterior_apply", { hullId }).status).toBe("APPLIED");
}
function target(client: ScriptedClient) {
  const { id } = client.dev("system.spawn", { enemyId: "PIRATE_MARAUDER", distance: 220 }) as { id: string };
  const enemy = shard().enemies.enemy(id)!;
  enemy.def = { ...enemy.def, speed: 0, defense: { shields: 100000 },
    guns: { ...enemy.def.guns, range: 1 }, signatures: enemy.def.signatures.map(s => ({ ...s, range: 1 })) };
  enemy.defense.shields = 100000;
  return id;
}
function firstHit(client: ScriptedClient, id: string) {
  client.drain();
  expect(client.command("space_ability", { slot: 1, target: id }).status).toBe("APPLIED");
  for (let elapsed = 0; elapsed < 1000 && !client.has("enemy_hit"); elapsed += 100) h.advance(100);
  expect(client.command("space_ability", { slot: 1, target: null }).status).toBe("APPLIED");
  const hit = client.take("enemy_hit").damage;
  h.advance(500);
  return hit;
}

test("level and installed guns scale real hits once; hull swaps preserve combat power and damage", async () => {
  h = await startSystem();
  const { client, ship } = await aboard("Ada", 11);
  const stockShields = ship.maxDefense.shields, levelDamage = ship.gunStats.damage;
  install(client, "FOCUSED_GUN_COILS");
  install(client, "SHIELD_CAPACITOR");
  const [coils, capacitor] = [CONTENT.upgrades.FOCUSED_GUN_COILS!, CONTENT.upgrades.SHIELD_CAPACITOR!];
  const shields = stockShields * capacitor.gain!, damage = levelDamage * coils.gain!;
  expect(ship.maxDefense.shields).toBeCloseTo(shields);
  client.dev("system.helm");
  client.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  expect(firstHit(client, target(client))).toBeCloseTo(damage);
  client.dev("system.kill");
  h.advance(4000);
  client.dev("system.defense", { shields: 100 });
  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  h.advance(4000);
  const c = shard().players.get(client.id)!.character;
  const pioneer = CONTENT.ships.ORCHARD_PIONEER!;
  c.unlocks.HULL.add(pioneer.id);
  const before = ship.defense.shields;
  expect(client.command("exterior_apply", { hullId: pioneer.id }).status).toBe("APPLIED");
  expect(ship.defense.shields).toBe(before);
  expect(ship.maxDefense.shields).toBeCloseTo(shields);
  expect(ship.gunStats.damage).toBeCloseTo(damage);
});

test("an owner levelling aboard scales damage, restores and maximum Shields and fills them, keeping cooldowns; saves retain damage", async () => {
  h = await startSystem();
  const { client, ship } = await aboard("Ada", 1);
  install(client, "MISSILE_RACK");
  install(client, "MODULE_BAY");
  client.dev("system.helm");
  client.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  const killed = target(client), c = shard().players.get(client.id)!.character;
  client.dev("system.defense", { shields: 50 });
  expect(client.command("space_ability", { slot: slotOf("FIELD_REPAIR"), target: null }).status).toBe("APPLIED");
  const readyAt = ship.guns.cooldowns.get("FIELD_REPAIR");
  expect(ship.defense.shields).toBeCloseTo(50 + repair.restore);
  const enemy = shard().enemies.enemy(killed)!;
  enemy.def = { ...enemy.def, xp: levelThreshold(11) - c.xp };
  client.dev("system.kill");
  expect(ship.level).toBe(11);
  expect(ship.maxDefense).toEqual(shipDefense(ship.level, []));
  expect(ship.maxDefense.regen).toBeCloseTo(SHIP_STOCK.defense.regen * powerAt(ship.level));
  expect(ship.defense.shields).toBe(ship.maxDefense.shields);
  expect(client.all("ship_defense").at(-1)!.maxShields).toBeCloseTo(ship.maxDefense.shields, 2);
  expect(ship.guns.cooldowns.get("FIELD_REPAIR")).toBe(readyAt);
  const bar = client.all("space_abilities").at(-1)!.bar;
  expect(bar.find(a => a.kind === "GUNS")!.damage).toBeCloseTo(SHIP_STOCK.guns.damage * powerAt(ship.level));
  expect(bar.find(a => a.kind === "VOLLEY")!.damage).toBeCloseTo(volley.damage * powerAt(ship.level));
  expect(bar.find(a => a.kind === "FIELD_REPAIR")!.restore).toBeCloseTo(repair.restore * powerAt(ship.level));
  client.drain();
  const id = target(client);
  expect(client.command("space_ability", { slot: 2, target: id }).status).toBe("APPLIED");
  client.command("space_ability", { slot: 1, target: null });
  h.advance(2000);
  expect(client.all("enemy_hit").map(hit => hit.damage)).toHaveLength(4);
  for (const hit of client.all("enemy_hit")) expect(hit.damage).toBeCloseTo(volley.damage * powerAt(ship.level));
  shard().shutdown();
  const saved = shipOf(h.db, client.id)!;
  expect(saved.level).toBe(11);
  expect(saved.defense.shields).toBe(ship.defense.shields);
});

test("Field Repair restores its levelled points to the ship itself with no friend targeted, and respects its cooldown and the full-Shields cap", async () => {
  h = await startSystem();
  const { client, ship } = await aboard("Ada", 11);
  install(client, "MODULE_BAY");
  const slot = slotOf("FIELD_REPAIR"), restored = repair.restore * powerAt(ship.level);
  client.dev("system.helm");
  client.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  client.dev("system.defense", { shields: 10 });
  const usedAt = h.now();
  expect(client.command("space_ability", { slot, target: null }).status).toBe("APPLIED");
  expect(ship.defense.shields).toBeCloseTo(10 + restored);
  expect(ship.guns.cooldowns.get("FIELD_REPAIR")).toBe(usedAt + repair.cooldown * 1000);
  h.jump(repair.cooldown * 1000 - 1);
  expect(client.command("space_ability", { slot, target: null })).toMatchObject({ status: "REJECTED", reason: "COOLDOWN" });
  h.advance(1);
  client.dev("system.defense", { shields: ship.maxDefense.shields - 1 });
  expect(client.command("space_ability", { slot, target: null }).status).toBe("APPLIED");
  expect(ship.defense.shields).toBe(ship.maxDefense.shields);
});

test("a new captain flies the guns alone; Missiles opens the volley and each Modules ladder its own hull ability slot, and a cooldown outlasts a hull swap", async () => {
  h = await startSystem();
  const { client, ship } = await aboard("Ada", 4);
  expect(ship.hull).toBe(STARTER_HULL);
  client.dev("system.helm");
  client.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  const bar = () => (client.all("space_abilities").at(-1)?.bar ?? client.session!.space!.abilities).map(slot => [slot.slot, slot.abilityId]);
  expect(bar()).toEqual([[1, null]]);
  expect(client.command("space_ability", { slot: 3, target: null })).toMatchObject({ status: "REJECTED", reason: "NO_ABILITY" });

  const maiden = CONTENT.ships[STARTER_HULL]!.abilities;
  install(client, "MODULE_BAY");
  expect(bar()).toEqual([[1, null], [3, maiden[0]!]]);
  install(client, "MISSILE_RACK");
  // Each slot is its own ladder: the third opens without the second.
  install(client, "MODULE_ARRAY");
  expect(bar()).toEqual([[1, null], [2, MISSILE_VOLLEY], [3, maiden[0]!], [5, maiden[2]!]]);
  install(client, "MODULE_RACK");
  expect(bar()).toEqual([[1, null], [2, MISSILE_VOLLEY], [3, maiden[0]!], [4, maiden[1]!], [5, maiden[2]!]]);
  client.dev("system.defense", { shields: 10 });
  expect(client.command("space_ability", { slot: slotOf("FIELD_REPAIR"), target: null }).status).toBe("APPLIED");

  expect(client.command("helm_leave", {}).status).toBe("APPLIED");
  const other = CONTENT.ships.POSTMASTER!;
  fly(client, other.id);
  expect(bar()).toEqual([[1, null], [2, MISSILE_VOLLEY], ...other.abilities.map((id, i) => [3 + i, id])]);
  expect(client.command("exterior_apply", { hullId: STARTER_HULL }).status).toBe("APPLIED");
  client.dev("system.helm");
  expect(client.command("space_ability", { slot: slotOf("FIELD_REPAIR"), target: null })).toMatchObject({ status: "REJECTED", reason: "COOLDOWN" });
});

test("a guest at the helm uses the owner's progression, not the guest's higher level", async () => {
  h = await startSystem();
  const { client: owner, ship } = await aboard("Ada", 5);
  const { client: guest } = await aboard("Bo", 20);
  owner.command("party_invite", { name: "bo" });
  guest.command("party_accept", { inviteId: guest.take("party_invite_received").inviteId });
  expect(beamAboard(h, guest, owner).status).toBe("APPLIED");
  guest.dev("system.helm");
  guest.dev("system.teleport", { position: OPEN, forward: [0, 0, 1] });
  const shown = guest.session!.space!.abilities[0]!;
  const expected = SHIP_STOCK.guns.damage * powerAt(ship.level);
  expect(firstHit(guest, target(guest))).toBeCloseTo(expected);
  expect(ship.level).toBe(5);
  expect(ship.maxDefense).toEqual(shipDefense(ship.level, []));
  expect(guest.session!.space!.maxShields).toBeCloseTo(ship.maxDefense.shields, 2);
  expect(shown).toMatchObject({ kind: "GUNS", damage: expect.closeTo(expected) });
});

test("every ship fit uses the shared curve once for damage, capacity and recovery at every level", () => {
  for (const fit of [[], [CONTENT.upgrades.FOCUSED_GUN_COILS!, CONTENT.upgrades.SHIELD_CAPACITOR!],
    [CONTENT.upgrades.OVERCHARGED_GUN_COILS!, CONTENT.upgrades.SHIELD_BANK!]]) {
    const baseGun = shipGuns(1, fit), baseDefense = shipDefense(1, fit);
    for (let level = 1; level <= LEVEL_MAX; level++) {
      expect(shipGuns(level, fit).damage / baseGun.damage).toBeCloseTo(powerAt(level), 10);
      expect(shipDefense(level, fit).shields / baseDefense.shields).toBeCloseTo(powerAt(level), 10);
      expect(shipDefense(level, fit).regen / baseDefense.regen).toBeCloseTo(powerAt(level), 10);
      const missiles = [CONTENT.upgrades.MISSILE_RACK!, CONTENT.upgrades.SEEKER_HEADS!];
      const scaled = shipAbility(MISSILE_VOLLEY, level, [...fit, missiles[1]!]), mended = shipAbility("FIELD_REPAIR", level, fit);
      expect(scaled.kind === "VOLLEY" && scaled.damage / volley.damage).toBeCloseTo(powerAt(level) * missiles[1]!.gain!, 10);
      expect(mended.kind === "FIELD_REPAIR" && mended.restore / repair.restore).toBeCloseTo(powerAt(level), 10);
      if (level + 3 <= LEVEL_MAX) {
        expect(shipGuns(level + 3, fit).damage / shipGuns(level, fit).damage).toBeCloseTo(POWER_GROWTH ** 3, 10);
        expect(shipDefense(level + 3, fit).shields / shipDefense(level, fit).shields).toBeCloseTo(POWER_GROWTH ** 3, 10);
      }
    }
  }
  for (const level of [0, LEVEL_MAX + 1, 1.5, NaN]) {
    expect(() => shipGuns(level, [])).toThrow(RangeError);
    expect(() => shipDefense(level, [])).toThrow(RangeError);
  }
});
