import { afterEach, expect, test } from "bun:test";
import { aboard, EARTH, startSystem } from "../harness/system";
import type { Harness, ScriptedClient } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { addItems } from "../../src/server/character/character";
import { CONTENT, HELM_ABILITIES, MISSILE_VOLLEY } from "../../src/shared/content";
import { add, type Vec3 } from "../../src/shared/flight";
import { powerAt } from "../../src/shared/power";
import { armoredHit, moduleEffect, shipAbility } from "../../src/shared/ship-stats";
import { SOL, stationById } from "../../src/shared/space";
import { inFatigueSpace, SOL_REGION_EDGES } from "../../src/shared/deep-space";

const OPEN = add(stationById(SOL, "FARADAY")!.position, [0, 3000, 0]);
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

/** A captain of level 11 at the helm of hull `hull` (unlocked and flown) at `at`, every Modules tier learned. */
async function flying(name: string, hull: string, at: Vec3) {
  const { client, shipId } = await aboard(h, name, { level: 11 });
  const character = shard().players.get(client.id)!.character;
  character.unlocks.HULL.add(hull);
  expect(client.command("exterior_apply", { hullId: hull }).status).toBe("APPLIED");
  for (const tier of ["MODULE_BAY", "MODULE_RACK", "MODULE_ARRAY"]) {
    const [blueprint] = addItems(character, [{ item: `BLUEPRINT_${tier}`, quantity: 1 }]);
    expect(client.command("item_use", { instanceId: blueprint!.instanceId }).status).toBe("APPLIED");
  }
  client.dev("system.helm");
  client.dev("system.teleport", { position: at, forward: [0, 0, 1] });
  return { client, ship: shard().ships.get(shipId)! };
}
/** The bar slot of helm ability `id` on hull `hull` (the guns 1, the volley 2, its abilities from 3). */
const slotOf = (hull: string, id: string) => CONTENT.ships[hull]!.abilities.indexOf(id) + 3;
const press = (client: ScriptedClient, hull: string, id: string, target: string | null) =>
  client.command("space_ability", { slot: slotOf(hull, id), target });
/** An enemy hit landing on ship `shipId`, as the fight's own would. */
const hit = (shipId: string, damage: number) => shard()["shipHit"]({ shipId, enemyId: "test", damage, origin: OPEN, velocity: [0, 0, 1] });

test("Field Repair and Barrier land on the friendly ship targeted within reach, else on the caster; Bulkhead and Barrier blunt enemy hits", async () => {
  h = await startSystem();
  const healer = await flying("Ada", "KINGFISHER", OPEN);
  const friend = await flying("Bo", "RUST_BUCKET_WAYFARER", add(OPEN, [0, 0, 300]));
  const repair = HELM_ABILITIES.FIELD_REPAIR!, barrier = HELM_ABILITIES.BARRIER!;
  if (repair.kind !== "FIELD_REPAIR" || barrier.kind !== "BARRIER") throw new Error("helm abilities missing");
  const power = powerAt(11);

  friend.client.dev("system.defense", { shields: 10 });
  expect(press(healer.client, "KINGFISHER", "FIELD_REPAIR", friend.ship.id).status).toBe("APPLIED");
  expect(friend.ship.defense.shields).toBeCloseTo(10 + repair.restore * power);

  // The Barrier soaks what is left of each hit after ARMOR until it runs dry; the rest drains Shields.
  expect(press(healer.client, "KINGFISHER", "BARRIER", friend.ship.id).status).toBe("APPLIED");
  const shields = friend.ship.defense.shields, absorb = barrier.absorb * power, first = armoredHit(absorb / 2, friend.ship.maxDefense);
  hit(friend.ship.id, absorb / 2);
  expect(friend.ship.defense.shields).toBe(shields);
  hit(friend.ship.id, absorb);
  expect(friend.ship.defense.shields).toBeCloseTo(shields - (armoredHit(absorb, friend.ship.maxDefense) - (absorb - first)));

  // Bulkhead: only its kept share of a hit lands.
  const bulkhead = HELM_ABILITIES.BULKHEAD!;
  if (bulkhead.kind !== "BULKHEAD") throw new Error("Bulkhead missing");
  expect(press(friend.client, "RUST_BUCKET_WAYFARER", "BULKHEAD", null).status).toBe("APPLIED");
  const before = friend.ship.defense.shields;
  hit(friend.ship.id, 100);
  expect(friend.ship.defense.shields).toBeCloseTo(before - armoredHit(100, friend.ship.maxDefense) * bulkhead.kept);

  // Beyond reach a friend refuses; with no friend targeted, the repair lands on the caster.
  friend.client.dev("system.teleport", { position: add(OPEN, [0, 0, 5000]), forward: [0, 0, 1] });
  h.jump(repair.cooldown * 1000);
  expect(press(healer.client, "KINGFISHER", "FIELD_REPAIR", friend.ship.id)).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  healer.client.dev("system.defense", { shields: 10 });
  expect(press(healer.client, "KINGFISHER", "FIELD_REPAIR", null).status).toBe("APPLIED");
  expect(healer.ship.defense.shields).toBeCloseTo(10 + repair.restore * power);

  // Deep Space drains what nothing restores there: Field Repair refuses.
  const deep: Vec3 = [0, 5e7, 0];
  expect(inFatigueSpace(SOL_REGION_EDGES, deep)).toBe(true);
  healer.client.dev("system.teleport", { position: deep, forward: [0, 0, 1] });
  h.jump(repair.cooldown * 1000);
  expect(press(healer.client, "KINGFISHER", "FIELD_REPAIR", null)).toMatchObject({ status: "REJECTED", reason: "DEEP_SPACE" });
});

test("Taunt, EMP, Ion Snare and the Electronics Jammer take an enemy only; a boss shrugs off the snare and the jammer", async () => {
  h = await startSystem();
  const { client } = await flying("Ada", "SURVEY_PIONEER", OPEN);
  const { id: drone } = client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 300 }) as { id: string };
  expect(press(client, "SURVEY_PIONEER", "JAMMER", drone).status).toBe("APPLIED");
  expect(shard().enemies.enemy(drone)!.jammedUntil).toBeGreaterThan(h.now());
  expect(press(client, "SURVEY_PIONEER", "EMP", null)).toMatchObject({ status: "REJECTED", reason: "NO_TARGET" });
  const { id: boss } = client.dev("system.spawn", { enemyId: "PIRATE_MARAUDER", distance: 400 }) as { id: string };
  expect(press(client, "SURVEY_PIONEER", "ION_SNARE", boss)).toMatchObject({ status: "REJECTED", reason: "IMMUNE" });
  expect(press(client, "SURVEY_PIONEER", "EMP", boss).status).toBe("APPLIED");
});

test("every hull ability grows with its slot's Modules tier, and the bar carries the boost of the slot's own ladder", async () => {
  for (const id of Object.keys(HELM_ABILITIES).filter(id => id !== MISSILE_VOLLEY))
    expect(moduleEffect(shipAbility(id, 1, [], 1.75)), id).not.toEqual(moduleEffect(shipAbility(id, 1, [], 1)));

  h = await startSystem();
  const { client, ship } = await flying("Ada", "KINGFISHER", OPEN);
  const repair = HELM_ABILITIES.FIELD_REPAIR!;
  if (repair.kind !== "FIELD_REPAIR") throw new Error("Field Repair missing");
  const character = shard().players.get(client.id)!.character;
  // The Kingfisher carries Field Repair on slot 3: the first Modules ladder's second tier boosts it, and no other slot.
  const [blueprint] = addItems(character, [{ item: "BLUEPRINT_TUNED_MODULE_BAY", quantity: 1 }]);
  expect(client.command("item_use", { instanceId: blueprint!.instanceId }).status).toBe("APPLIED");
  const gain = CONTENT.upgrades.TUNED_MODULE_BAY!.gain!;
  client.dev("system.defense", { shields: 10 });
  expect(press(client, "KINGFISHER", "FIELD_REPAIR", null).status).toBe("APPLIED");
  expect(ship.defense.shields).toBeCloseTo(10 + repair.restore * powerAt(11) * gain);
  const barrier = client.all("space_abilities").at(-1)!.bar.find(slot => slot.kind === "BARRIER");
  const authored = HELM_ABILITIES.BARRIER!;
  if (barrier?.kind !== "BARRIER" || authored.kind !== "BARRIER") throw new Error("Barrier missing");
  expect(barrier.absorb).toBeCloseTo(authored.absorb * powerAt(11));
});
