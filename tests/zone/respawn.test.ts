import { afterEach, expect, test } from "bun:test";
import type { Zone, ZonePad } from "../../src/shared/content";
import { CONTENT } from "../../src/shared/content";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { vendorStock } from "../../src/shared/vendors";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { npcAt, shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

// Faraday has one pad; this shard's copy of the zone gets a second one at the Observation deck.
const main = CONTENT.zones.FARADAY_STATION!.pads.find(pad => pad.main)!;
const yard: ZonePad = { id: "OBSERVATION_PAD", name: "Observation", area: "OBSERVATION", position: [18, 0, -27.5], yaw: 0 };
const nearYard: [number, number, number] = [yard.position[0] - 10, 0, yard.position[2]];
const nearMain: [number, number, number] = [main.position[0] + 3, 0, main.position[2]];

/** This shard's copy of the zone with the second pad, and `more` of the zone changed. */
async function padZone(more: Partial<Zone> = {}) {
  h = await startGame();
  const zone = shardOf(h);
  (zone as { zone: Zone }).zone = { ...zone.zone, pads: [...zone.zone.pads, yard], ...more };
  const ada = await h.newPlayer("Ada");
  return { ada, zone, p: zone.players.get(ada.id)! };
}

test("a defeated captain respawns at the nearest pad they hold, never one they have not reached", async () => {
  const { ada, zone, p } = await padZone();
  const fall = (at: [number, number, number]) => {
    standAt(h, ada, at);
    ada.dev("zone.defeat");
    expect(p.combat.defeated).toBe(true);
  };
  const respawn = () => {
    expect(ada.command("respawn", {}).status).toBe("APPLIED");
    expect(p.combat.defeated).toBe(false);
    expect(p.combat.shields.value).toBe(p.combat.shields.max);
    return p.entity.motion.position;
  };
  fall(nearYard);
  expect(respawn()).toEqual([...main.position]);
  standAt(h, ada, [...yard.position]);
  expect(p.c.pads.has(yard.id)).toBe(true);
  fall(nearYard);
  expect(respawn()).toEqual([...yard.position]);
  fall(nearMain);
  expect(respawn()).toEqual([...main.position]);
  // Held pads outlast the session.
  expect(zone.characters.load(ada.id).pads.has(yard.id)).toBe(true);
});

test("a zone's return point takes a defeated captain who fell nearer it than any pad they hold, unreached", async () => {
  const { ada, p } = await padZone({ returns: [{ id: "OBSERVATION_RETURN", area: "OBSERVATION", position: [...yard.position], yaw: 1 }] });
  expect(p.c.pads.has(yard.id)).toBe(false);
  for (const [fell, back] of [[nearYard, yard.position], [nearMain, main.position]] as const) {
    standAt(h, ada, [...fell]);
    ada.dev("zone.defeat");
    expect(ada.command("respawn", {}).status).toBe("APPLIED");
    expect(p.entity.motion.position).toEqual([...back]);
  }
});

test("only a defeated captain can respawn, and the body stays where it fell", async () => {
  const { ada, zone, p } = await padZone();
  standAt(h, ada, nearYard);
  expect(ada.command("respawn", {})).toMatchObject({ status: "REJECTED", reason: "NOT_DEFEATED" });
  expect(p.entity.motion.position).toEqual(nearYard);
  ada.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!;
  expect(ada.command("respawn", {}).status).toBe("APPLIED");
  expect(ada.command("respawn", {})).toMatchObject({ status: "REJECTED", reason: "NOT_DEFEATED" });
  expect(body.entity.motion.position).toEqual(nearYard);
  expect(zone.bodies.has(body.entity.id)).toBe(true);
});

test("a defeated captain's commands are refused and change nothing until they respawn", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), zone = shardOf(h), p = zone.players.get(ada.id)!, c = p.c;
  const [jolt] = addItems(c, [{ item: "SHIELD_JOLT", quantity: 2 }]);
  const wares = vendorStock("QUARTERMASTER").find(item => item !== "SHIELD_JOLT")!;
  const bot = zone.encounters.spawnDev(ada.id, "MAINTENANCE_DRONE", 1, [-2, 0, 3], 0, h.now());
  standAt(h, ada, npcAt("FARADAY_STORES_KEEPER"), 0);
  c.credits = 1000;
  const buy = { vendorId: "QUARTERMASTER", itemId: wares, count: 1 };
  const refused = (op: string, d: Record<string, unknown>) => expect(ada.command(op, d)).toMatchObject({ status: "REJECTED", reason: "DEFEATED" });
  expect(ada.command("vendor_buy", buy).status).toBe("APPLIED");
  const owned = countItem(c, wares), credits = c.credits;
  ada.dev("zone.defeat");
  h.advance(100);
  refused("vendor_buy", buy);
  refused("vendor_sell", { vendorId: "QUARTERMASTER", instanceId: jolt!.instanceId });
  refused("item_use", { instanceId: jolt!.instanceId });
  refused("item_move", { from: 0, to: 5 });
  refused("item_destroy", { instanceId: jolt!.instanceId });
  refused("interact", { entityId: "npc-FARADAY_STORES_KEEPER" });
  refused("cast", { abilityId: "PUNCH", targetId: bot.entity.id });
  refused("auto", { on: true, targetId: bot.entity.id });
  refused("beam_up", { shipId: null });
  refused("transport", {});
  refused("navigation", {});
  expect(ada.command("trade_invite", { name: "Ada" }).status).toBe("REJECTED");
  expect([countItem(c, wares), c.credits, countItem(c, "SHIELD_JOLT")]).toEqual([owned, credits, 2]);
  expect(bot.threat.has(ada.id)).toBe(false);
  // A fallen captain stays put: movement is corrected back.
  ada.sendMotion({ ...p.entity.motion, position: [-9, 0, 3] });
  h.advance(100);
  expect(ada.all("motion_ack").at(-1)?.corrected).toBe(true);
  expect(p.entity.motion.position).toEqual(npcAt("FARADAY_STORES_KEEPER"));
  expect(ada.command("respawn", {}).status).toBe("APPLIED");
  standAt(h, ada, npcAt("FARADAY_STORES_KEEPER"), 0);
  expect(ada.command("vendor_buy", buy).status).toBe("APPLIED");
});

test("a captain who falls in a fight is forgotten by every enemy, which go home healed", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), zone = shardOf(h);
  const bot = zone.encounters.spawnDev(ada.id, "WELDING_DRONE", 3, [0, 0, 6], 0, h.now());
  standAt(h, ada, [0, 0, 0], 0);
  zone.encounters.claim(bot, ada.id, h.now(), 5);
  bot.entity.shields!.value = bot.entity.shields!.max / 2;
  expect(zone.encounters.inCombat(ada.id)).toBe(true);
  ada.dev("zone.defeat");
  h.advance(100);
  expect(bot.threat.size).toBe(0);
  expect(bot.owner).toBeNull();
  expect(zone.encounters.inCombat(ada.id)).toBe(false);
  expect(bot.entity.state).toBe("EVADING");
  h.advance(20_000);
  expect(bot.entity.state).toBe("IDLE");
  expect(bot.entity.shields!.value).toBe(bot.entity.shields!.max);
});
