import { afterEach, expect, test } from "bun:test";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { landShots, shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

async function skirmish() {
  h = await startGame();
  const zone = shardOf(h), ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  ada.dev("zone.equip", { itemId: "LONGCOIL_BOLT_PISTOL" });
  ada.dev("zone.god", { on: true });
  for (const client of [ada, bo]) standAt(h, client, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev("scenario", "WELDING_DRONE", 3, [-2, 0, -30], 0, h.now());
  bot.entity.shields!.max = bot.entity.shields!.value = 1_000_000;
  const cast = (abilityId: string) => ada.command("cast", { abilityId, targetId: bot.entity.id });
  return { zone, ada, bo, bot, cast };
}
const reconnect = async (name: string, ...closing: { close(): void }[]) => {
  const { identity } = await h.login(`player_${name.toLowerCase()}`);
  for (const client of closing) client.close();
  h.advance(100);
  return h.connect(identity);
};

test("a dropped captain keeps threat, tap and their running charge, and reconnects to that same fight", async () => {
  const { zone, ada, bo, bot, cast } = await skirmish();
  expect(cast("FIRE").status).toBe("APPLIED");
  h.advance(1600);
  expect(cast("CHARGED_SHOT").status).toBe("APPLIED");
  h.advance(500);
  const p = zone.players.get(ada.id)!;
  const hitsBy = () => bo.all("combat_hit").filter(hit => hit.sourceId === ada.id).length, dealt = hitsBy();
  ada.close();
  h.advance(100);
  expect(zone.players.get(ada.id)).toBe(p);
  expect(bot.threat.has(ada.id)).toBe(true);
  expect(bot.owner).toBe(ada.id);
  expect(bot.entity.tapped).toBe(true);
  h.advance(3000);
  expect(hitsBy()).toBeGreaterThan(dealt);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(zone.players.get(ada.id)).toBe(p);
  expect(back.take("session_ready").zone!.combat).toMatchObject({ inCombat: true, defeated: false });
});

test("a dropped captain's party keeps the tap while a partner still fights, and the party survives the reconnect", async () => {
  const { zone, ada, bo, bot, cast } = await skirmish();
  const cy = await h.newPlayer("Cy");
  expect(ada.command("party_invite", { targetId: bo.id }).status).toBe("APPLIED");
  expect(bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(cast("FIRE").status).toBe("APPLIED");
  // Her shot lands and taps the enemy; her partner's claim comes after.
  landShots(h);
  zone.encounters.claim(bot, bo.id, h.now(), 5);
  const back = await reconnect("Ada", ada);
  expect(bot.owner).toBe(ada.id);
  expect(bot.entity.tapped).toBe(true);
  const party = back.take("party_sync");
  expect(party.members.map(member => member.id)).toEqual([ada.id, bo.id]);
  expect(party.leaderId).toBe(ada.id);
  h.advance(200);
  expect(bo.view.get(bot.entity.id)?.tag).toMatchObject({ xp: true });
  // The last of the party to go frees it for a stranger.
  zone.encounters.forget(bo.id);
  zone.encounters.forget(ada.id);
  zone.encounters.claim(bot, cy.id, h.now(), 1);
  expect(bot.owner).toBe(cy.id);
});

test("reconnecting while defeated never duplicates the salvage on the body, and the body is still theirs to loot", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), zone = shardOf(h), c = zone.players.get(ada.id)!.c;
  addItems(c, [{ item: "IRON_ORE", quantity: 4 }]);
  standAt(h, ada, [-2, 0, -25]);
  ada.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!;
  expect(countItem(c, "IRON_ORE")).toBe(0);
  const back = await reconnect("Ada", ada);
  const reloaded = zone.players.get(ada.id)!.c;
  expect(countItem(reloaded, "IRON_ORE")).toBe(0);
  expect(zone.characters.load(ada.id).containers.flat().some(stack => stack?.itemId === "IRON_ORE")).toBe(false);
  const session = back.take("session_ready");
  expect(session.zone!.combat.defeated).toBe(true);
  expect(session.zone!.combat.shields.value).toBe(0);
  expect(session.player.motion.position).toEqual(body.entity.motion.position);
  expect(zone.bodies.get(body.entity.id)).toBe(body);
  expect(back.command("respawn", {}).status).toBe("APPLIED");
  standAt(h, back, [...body.entity.motion.position]);
  expect(back.command("loot_take", { sourceId: body.entity.id }).status).toBe("APPLIED");
  expect(countItem(reloaded, "IRON_ORE")).toBe(4);
  expect(back.command("loot_take", { sourceId: body.entity.id }).status).toBe("REJECTED");
  expect(countItem(reloaded, "IRON_ORE")).toBe(4);
});
