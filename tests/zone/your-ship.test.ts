import { afterEach, expect, test } from "bun:test";
import { shipOf } from "../../src/server/system/ships";
import type { ZoneShard } from "../../src/server/zone/shard";
import type { SystemShard } from "../../src/server/system/shard";
import { add, scale, sub } from "../../src/shared/flight";
import { courseGates } from "../../src/shared/race";
import { SOL, stationById } from "../../src/shared/space";
import { Helm } from "../harness/helm";
import { CONTENT, STARTER_HELM, STARTER_HULL, STARTER_ROOM, type PartItem } from "../../src/shared/content";
import { npcQuestEntries } from "../../src/shared/quests";
import { WORK_SECONDS } from "../../src/shared/rules";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { objectAt, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

const YARD = CONTENT.zones.ELLIS_YARD!;
const MARA = YARD.npcs.find(({ npc }) => npc === "MARA_ELLIS")!.position;
const MAIN_PAD = YARD.pads.find(pad => pad.main)!;

test("a new captain owns the starter hull and beams up from the yard pad before any quest", async () => {
  h = await startGame({ start: "ELLIS_YARD" });
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "ELLIS_YARD" });
  const client = await h.newPlayer("Ada");
  const c = zone.players.get(client.id)!.c, ship = shipOf(h.db, client.id)!;
  expect(ship.hull).toBe(STARTER_HULL);
  expect(c.unlocks.HULL).toEqual(new Set([STARTER_HULL]));
  expect(c.unlocks.ROOM.has(STARTER_ROOM) && c.unlocks.ROOM.has(STARTER_HELM)).toBe(true);
  expect(zone.characters.view(c).shipId).toBe(ship.id);
  expect([...c.quests.keys(), ...c.completed]).toEqual([]);
  // Ship customization opens at once, from the ground.
  expect(client.command("ship_customize", {}).status).toBe("APPLIED");
  expect(client.all("ship_customization").at(-1)!.ship).toMatchObject({ shipId: ship.id, hullId: STARTER_HULL });
  // The pad offers the ship and takes the captain aboard.
  standAt(h, client, [...MAIN_PAD.position]);
  expect(client.command("navigation", {}).status).toBe("APPLIED");
  expect(client.all("navigation").at(-1)).toMatchObject({ blocked: null, destinations: [{ kind: "SHIP", id: ship.id }] });
  expect(client.command("beam_up", { shipId: null }).status).toBe("APPLIED");
  h.advance(100);
  expect(client.session!.scene).toBe("HELM");
  expect(h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "EARTH" }).ships.has(ship.id)).toBe(true);
});

test("Hands On opens the yard, then First Flight pays its Reactor for the rings, then Paperwork has the registry signed", async () => {
  h = await startGame({ start: "ELLIS_YARD" });
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "ELLIS_YARD" });
  const client = await h.newPlayer("Ada");
  const contact = zone.players.get(client.id)!.frame.entities.get("npc-MARA_ELLIS")!;
  expect(contact.shields).toMatchObject({ value: contact.shields!.max, regenPerSecond: 0 });
  expect(contact.shields!.max).toBeGreaterThan(0);
  const c = zone.players.get(client.id)!.c;
  const mara = [...MARA] as [number, number, number];
  standAt(h, client, mara);
  // Mara opens with Hands On; the flight and the paperwork wait their turn.
  expect(npcQuestEntries("MARA_ELLIS", zone.characters.view(c))).toEqual([{ kind: "OFFER", questId: "YARD_SPARRING" }]);
  expect(client.command("quest_accept", { questId: "YOUR_SHIP" })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(client.command("quest_accept", { questId: "PAPERWORK" })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  client.dev("zone.quest", { questId: "YARD_SPARRING", state: "DONE" });
  expect(npcQuestEntries("MARA_ELLIS", zone.characters.view(c))).toEqual([{ kind: "OFFER", questId: "YOUR_SHIP" }]);
  expect(client.command("quest_accept", { questId: "YARD_SPARRING" })).toMatchObject({ status: "REJECTED" });
  expect(client.command("quest_accept", { questId: "PAPERWORK" })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(client.command("quest_accept", { questId: "YOUR_SHIP" }).status).toBe("APPLIED");

  standAt(h, client, [...MAIN_PAD.position]);
  expect(client.command("beam_up", { shipId: null }).status).toBe("APPLIED");
  h.advance(100);
  const system = h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "EARTH" });
  const character = () => system.players.get(client.id)!.character;
  const helm = new Helm(client, (step) => h.advance(step));
  const station = stationById(SOL, "ELLIS_YARD")!, rings = courseGates("ELLIS_RINGS")!;
  // The first ring is straight off the nose where the ship comes out: full throttle, no steering, and it counts.
  for (let s = 0; s < 8 && !character().quests.get("YOUR_SHIP")?.RINGS; s++) helm.fly({ throttleUp: true }, 1000);
  expect(character().quests.get("YOUR_SHIP")?.RINGS).toBe(1);
  for (const gate of rings.slice(1)) {
    client.dev("system.teleport", { position: sub(gate.position, scale(gate.normal, 40)), forward: gate.normal, speed: 150 });
    helm.fly({ throttleUp: true }, 600);
  }
  expect(character().quests.get("YOUR_SHIP")?.RINGS).toBe(rings.length);
  helm.fly({ throttleDown: true }, 1600);
  client.dev("system.teleport", { position: add(station.position, [0, station.dock / 2, 0]) });
  h.advance(200);
  expect(client.command("quest_complete", { questId: "YOUR_SHIP", choice: null })).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(client.command("beam_down", { padId: MAIN_PAD.id }).status).toBe("APPLIED");
  h.advance(100);
  const returned = zone.players.get(client.id)!.c;
  standAt(h, client, mara);
  expect(client.command("quest_complete", { questId: "YOUR_SHIP", choice: null }).status).toBe("APPLIED");
  expect(returned.completed.has("YOUR_SHIP")).toBe(true);
  const reactor = returned.containers.flat().find((stack) => stack?.itemId === "LIFEBOAT_REACTOR")!;
  expect(reactor).toBeDefined();
  const player = zone.players.get(client.id)!, before = player.stats.maxShields;
  expect(client.command("equip", { instanceId: reactor.instanceId, slot: "REACTOR" }).status).toBe("APPLIED");
  expect(player.stats.maxShields).toBe(before + (CONTENT.items.LIFEBOAT_REACTOR as PartItem).stats.shields!);

  // The follow-up is offered by the same person, never taken by the turn-in itself.
  expect(returned.quests.has("PAPERWORK")).toBe(false);
  expect(npcQuestEntries("MARA_ELLIS", zone.characters.view(returned))).toEqual([{ kind: "OFFER", questId: "PAPERWORK" }]);
  expect(client.command("quest_accept", { questId: "PAPERWORK" }).status).toBe("APPLIED");
  standAt(h, client, objectAt("HULL_REGISTRY", YARD.id), Math.PI);
  expect(client.command("interact", { entityId: "object-HULL_REGISTRY" }).status).toBe("APPLIED");
  h.advance(WORK_SECONDS * 1000 + 200);
  standAt(h, client, mara);
  const xp = returned.xp, credits = returned.credits, owned = shipOf(h.db, client.id)!.id;
  expect(client.command("quest_complete", { questId: "PAPERWORK", choice: null }).status).toBe("APPLIED");
  expect([returned.xp - xp, returned.credits - credits]).toEqual([CONTENT.quests.PAPERWORK!.rewards.xp, CONTENT.quests.PAPERWORK!.rewards.credits]);
  expect(shipOf(h.db, client.id)!.id).toBe(owned);
  // Rosa's errand is the breadcrumb after the paperwork.
  expect(npcQuestEntries("MARA_ELLIS", zone.characters.view(returned))).toContainEqual({ kind: "OFFER", questId: "REPORT_TO_ROSA" });
});

test("Mara opens the quest browser while Kit independently opens ship services", async () => {
  h = await startGame({ start: "ELLIS_YARD" });
  const client = await h.newPlayer("Ada");
  const contacts = CONTENT.zones.ELLIS_YARD!.npcs;
  standAt(h, client, [...contacts.find(({ npc }) => npc === "MARA_ELLIS")!.position]);
  expect(client.command("interact", { entityId: "npc-MARA_ELLIS" }).status).toBe("APPLIED");
  expect(client.take("dialog_open").step).toEqual({ kind: "CONVERSATION" });
  expect(client.has("vendor_open")).toBe(false);
  standAt(h, client, [...contacts.find(({ npc }) => npc === "ELLIS_YARD_SHIPWRIGHT")!.position]);
  expect(client.command("interact", { entityId: "npc-ELLIS_YARD_SHIPWRIGHT" }).status).toBe("APPLIED");
  expect(client.has("dialog_open")).toBe(false);
  expect(client.take("vendor_open")).toMatchObject({ npcId: "ELLIS_YARD_SHIPWRIGHT", vendorId: "ELLIS_SHIPWRIGHTS" });
});
