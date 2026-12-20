import { afterEach, expect, test } from "bun:test";
import { accept } from "../../src/server/character/quests";
import type { ZoneShard } from "../../src/server/zone/shard";
import { CONTENT } from "../../src/shared/content";
import { CREDIT_RADIUS, enemyStats } from "../../src/shared/rules";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

const DRONE = CONTENT.enemies.MAINTENANCE_DRONE!;
const SCENE: [number, number, number] = [-2, 0, -25];

async function squad(...names: string[]) {
  h = await startGame();
  const zone: ZoneShard = shardOf(h), clients: ScriptedClient[] = [];
  for (const name of names) {
    const client = await h.newPlayer(name);
    standAt(h, client, SCENE, Math.PI);
    const c = zone.players.get(client.id)!.c;
    for (const id of CONTENT.quests.STRAYS!.prerequisites) c.completed.add(id);
    accept(c, "STRAYS");
    clients.push(client);
  }
  const player = (client: ScriptedClient) => zone.players.get(client.id)!;
  const party = (leader: ScriptedClient, ...members: ScriptedClient[]) => {
    for (const member of members) {
      expect(leader.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
      expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
    }
  };
  const drone = () => {
    const bot = zone.encounters.spawnDev(clients[0]!.id, DRONE.id, 1, [-2, 0, -27], 0, h.now());
    bot.entity.shields!.max = bot.entity.shields!.value = 100_000;
    return bot;
  };
  const progress = (client: ScriptedClient) => player(client).c.quests.get("STRAYS")?.STRAYS_DOWN ?? 0;
  return { zone, clients, player, party, drone, progress };
}

test("kill XP goes to the tapper's party alone, whoever lands the blow; quest credit goes to everyone who fought it", async () => {
  const { zone, clients: [ada, bo, cy, dee, ed], player, party, drone, progress } = await squad("Ada", "Bo", "Cy", "Dee", "Ed");
  party(ada!, bo!, dee!, ed!);
  const bot = drone();
  // Bo stands near the kill but out of the drone's reach: shares the XP, never fought.
  standAt(h, bo!, [-2, 0, -45]);
  expect(ada!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.owner).toBe(ada!.id);
  // A stranger strikes the last blow; a partner beyond the credit radius and one who fell mid-fight both fought it.
  expect(cy!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  zone.encounters.claim(bot, dee!.id, h.now(), 1);
  zone.encounters.claim(bot, ed!.id, h.now(), 1);
  ed!.dev("zone.defeat");
  expect(bot.threat.has(ed!.id)).toBe(false);
  expect(bot.owner).toBe(ada!.id);
  h.advance(1600);
  const here = player(dee!).entity.motion.position;
  standAt(h, dee!, [here[0], here[1] + CREDIT_RADIUS + 1, here[2]]);
  const xp = [ada, bo, cy, dee, ed].map(client => player(client!).c.xp);
  bot.entity.shields!.value = 1;
  expect(cy!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  const gained = [ada, bo, cy, dee, ed].map((client, i) => player(client!).c.xp - xp[i]!);
  expect(gained).toEqual([enemyStats(DRONE, 1).xp, enemyStats(DRONE, 1).xp, 0, 0, 0]);
  expect([ada, bo, cy, dee, ed].map(client => progress(client!))).toEqual([1, 0, 1, 0, 0]);
});

test("an enemy's threat on each player is the damage they dealt it", async () => {
  const { clients: [ada, bo], drone } = await squad("Ada", "Bo");
  const bot = drone();
  for (const client of [ada!, bo!]) expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  h.advance(1600);
  expect(ada!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  const hits = (client: ScriptedClient) => client.all("combat_hit").filter(hit => hit.targetId === bot.entity.id && hit.sourceId === client.id);
  const dealt = (client: ScriptedClient) => hits(client).reduce((sum, hit) => sum + hit.amount, 0);
  expect(dealt(ada!)).toBeGreaterThan(dealt(bo!));
  // Threat is each hit before it was rounded to land whole, so it sits within a point a hit of the damage dealt.
  for (const client of [ada!, bo!]) expect(Math.abs(bot.threat.get(client.id)! - dealt(client))).toBeLessThan(hits(client).length);
});
