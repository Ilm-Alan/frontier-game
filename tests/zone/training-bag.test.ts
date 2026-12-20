import { afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { CONTENT } from "../../src/shared/content";
import { HEIGHT, RADIUS } from "../../src/shared/ground";
import { createNavigation } from "../../src/shared/navigation";
import { lineOfSight, sightOrigin, targetAnchor } from "../../src/shared/rules";
import { zoneGeometry } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

const YARD = CONTENT.zones.ELLIS_YARD!;
const BAG = YARD.training!.find(({ id }) => id === "YARD_TRAINING_BAG")!;
const MARA = YARD.npcs.find(({ npc }) => npc === "MARA_ELLIS")!.position;
const BAG_ID = `training-${BAG.id}`;
/**
 * Open floor `radius` from the bag with a clear line to it, `turn` radians round it from the first side where the
 * whole span of spots the tests use stands free, and the yaw that faces the bag from there.
 */
const GEOMETRY = zoneGeometry(YARD.id), NAVIGATION = createNavigation(() => GEOMETRY.world.index);
function spotOn(side: number, radius: number, turn: number): { at: Vec3; yaw: number } | null {
  const angle = side + turn, at: Vec3 = [BAG.position[0] + Math.sin(angle) * radius, BAG.position[1], BAG.position[2] + Math.cos(angle) * radius];
  at[1] = NAVIGATION.floorUnder(at);
  const clear = NAVIGATION.walkable(at, RADIUS, HEIGHT) && !GEOMETRY.world.collides(at)
    && lineOfSight(sightOrigin(at), targetAnchor([...BAG.position], true), GEOMETRY.world.index, BAG.prop);
  return clear ? { at, yaw: angle + Math.PI } : null;
}
const SIDE = Array.from({ length: 64 }, (_, k) => k * Math.PI / 32).find(side =>
  [[1.3, -0.4], [1.3, 0], [1.3, 0.4], [2.75, 0], [2.751, 0]].every(([radius, turn]) => spotOn(side, radius!, turn!)))!;
const spot = (radius: number, turn = 0) => spotOn(SIDE, radius, turn)!;
/** Punch's cooldown, and a little over. */
const NEXT_PUNCH_MS = 1600;

/** A fresh captain with Hands On taken from Mara, the first thing she offers. */
function taken(client: ScriptedClient) {
  standAt(h, client, [...MARA]);
  expect(client.command("quest_accept", { questId: "YARD_SPARRING" }).status).toBe("APPLIED");
}

async function yard() {
  h = await startGame({ start: "ELLIS_YARD" });
  return h.shard<ZoneShard>({ kind: "ZONE", id: "ELLIS_YARD" });
}

test("three punches on the training bag finish Hands On, and Mara hands over the Riveted Plating", async () => {
  const zone = await yard();
  const client = await h.newPlayer("Ada"), player = zone.players.get(client.id)!;
  taken(client);
  const bag = client.sees(BAG.name)!;
  expect(bag).toMatchObject({ id: BAG_ID, kind: "TRAINING", trainingId: BAG.id });
  // Not an enemy: full Shields for its frame that never go down, no defeat, nothing that could be tapped or looted.
  const full = { value: bag.shields!.max, max: bag.shields!.max, regenPerSecond: 0 };
  expect(bag.shields).toMatchObject(full);
  expect(zone.encounters.bots.size).toBe(0);
  expect(player.c.weapon).toBeNull();
  // The bag's .4m body and the player's .35m body extend the authored 2m punch.
  const beyond = spot(2.751);
  standAt(h, client, beyond.at, beyond.yaw);
  expect(client.command("cast", { abilityId: "PUNCH", targetId: BAG_ID })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  const reach = spot(2.75);
  standAt(h, client, reach.at, reach.yaw);
  const xp = player.c.xp;
  for (let punch = 1; punch <= 3; punch++) {
    expect(client.command("cast", { abilityId: "PUNCH", targetId: BAG_ID })).toMatchObject({ status: "APPLIED" });
    expect(client.take("combat_hit", hit => hit.targetId === BAG_ID)).toMatchObject({ sourceId: client.id, defeated: false, shields: full });
    expect(player.c.quests.get("YARD_SPARRING")?.SPAR).toBe(punch);
    h.advance(NEXT_PUNCH_MS);
  }
  // A fourth punch still lands; the objective holds at its count.
  expect(client.command("cast", { abilityId: "PUNCH", targetId: BAG_ID }).status).toBe("APPLIED");
  expect(player.c.quests.get("YARD_SPARRING")?.SPAR).toBe(3);
  expect(player.combat.inCombat).toBe(false);
  expect(player.c.xp).toBe(xp);
  expect(client.sees(BAG.name)).toMatchObject({ id: BAG_ID, shields: full });
  standAt(h, client, [...MARA]);
  expect(client.command("quest_complete", { questId: "YARD_SPARRING", choice: null }).status).toBe("APPLIED");
  expect(player.c.completed.has("YARD_SPARRING")).toBe(true);
  // Rosa's errand waits for the flight and the paperwork; First Flight is Mara's next offer.
  expect(client.command("quest_accept", { questId: "REPORT_TO_ROSA" })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(player.c.containers.flat().some(stack => stack?.itemId === "BAYWARD_PULSE_GUN" || stack?.itemId === "COPPER_SHUNT")).toBe(false);
  const plating = player.c.containers.flat().find(stack => stack?.itemId === "RIVETED_PLATING")!;
  expect(plating).toBeDefined();
  expect(client.command("equip", { instanceId: plating.instanceId, slot: "PLATING" }).status).toBe("APPLIED");
});

test("any number of captains punch the bag at once, each counting only their own hits", async () => {
  const zone = await yard();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  taken(ada);
  taken(bo);
  for (const [client, turn] of [[ada, -0.4], [bo, 0.4], [cy, 0]] as const) { const { at, yaw } = spot(1.3, turn); standAt(h, client, at, yaw); }
  const progress = (client: ScriptedClient) => zone.players.get(client.id)!.c.quests.get("YARD_SPARRING")?.SPAR ?? 0;
  // Cy has no quest: their punches land and count for nobody.
  for (const client of [ada, bo, cy]) expect(client.command("cast", { abilityId: "PUNCH", targetId: BAG_ID }).status).toBe("APPLIED");
  expect([progress(ada), progress(bo)]).toEqual([1, 1]);
  expect(zone.players.get(cy.id)!.c.quests.has("YARD_SPARRING")).toBe(false);
  h.advance(NEXT_PUNCH_MS);
  expect(ada.command("cast", { abilityId: "PUNCH", targetId: BAG_ID }).status).toBe("APPLIED");
  h.advance(NEXT_PUNCH_MS);
  expect(ada.command("cast", { abilityId: "PUNCH", targetId: BAG_ID }).status).toBe("APPLIED");
  expect([progress(ada), progress(bo)]).toEqual([3, 1]);
});
