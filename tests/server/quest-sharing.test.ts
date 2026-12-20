import { afterAll, afterEach, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { countItem } from "../../src/shared/loadout";
import { distance } from "../../src/shared/rules";
import { LOCAL_RANGE } from "../../src/shared/protocol/entities";
import type { QuestShareResult } from "../../src/shared/protocol/zone";
import { accept } from "../../src/server/character/quests";
import type { Character } from "../../src/server/character/character";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { npcAt, shardOf, standAt, zone } from "../harness/zone";

// One booted game serves the file: each test brings its own captains and disconnects them afterwards.
let h: Harness, visitors = 0;
const roster: ScriptedClient[] = [];
afterAll(() => h?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});

/** A giver's quest with cargo and earlier quests to have done first. */
const shared = CONTENT.questList.find(quest => !quest.starter && quest.giver && quest.cargo?.length && quest.prerequisites.length)!;
/** A quest begun from a found item. */
const found = CONTENT.questList.find(quest => quest.starter)!;

/** Captains in one party, the first its leader, standing together where they arrived. */
async function party(...bases: string[]) {
  h ??= await startGame();
  const clients: ScriptedClient[] = [];
  for (const base of bases) {
    const client = await h.newPlayer(captain(base, visitors++));
    roster.push(client);
    clients.push(client);
  }
  for (const member of clients.slice(1)) {
    expect(clients[0]!.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  const shard = shardOf(h);
  return { clients, characters: clients.map(client => shard.players.get(client.id)!.c) };
}
/** Ready for `questId`: its earlier quests done. */
function eligible(c: Character, questId: string) {
  for (const id of CONTENT.quests[questId]!.prerequisites) c.completed.add(id);
}
function underway(c: Character, questId: string) {
  eligible(c, questId);
  accept(c, questId);
}
/** What the sharer heard for each party member, by name. */
function results(sharer: ScriptedClient, questId: string): Record<string, QuestShareResult> {
  const heard: Record<string, QuestShareResult> = {};
  for (const r of sharer.all("quest_share_result")) if (r.questId === questId) heard[r.name] = r.result;
  return heard;
}
const offer = (client: ScriptedClient) => client.all("quest_shared").at(-1)?.share ?? null;

test("a party member near enough is offered the quest; accepting takes it with its cargo, and the sharer hears", async () => {
  const { clients: [ada, bo], characters: [a, b] } = await party("Ada", "Bo");
  underway(a!, shared.id);
  eligible(b!, shared.id);
  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  expect(results(ada!, shared.id)).toEqual({ [bo!.name]: "SHARING" });
  const share = offer(bo!)!;
  expect(share).toMatchObject({ questId: shared.id, fromId: ada!.id, fromName: ada!.name });

  // Accept is refused in a fight, and the offer stays to be taken after it.
  const p = shardOf(h).players.get(bo!.id)!;
  p.combat.inCombat = true;
  expect(bo!.command("quest_share_accept", { shareId: share.shareId })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  p.combat.inCombat = false;
  expect(offer(bo!)).toEqual(share);

  expect(bo!.command("quest_share_accept", { shareId: share.shareId }).status).toBe("APPLIED");
  expect(b!.quests.has(shared.id)).toBe(true);
  for (const { item, quantity } of shared.cargo!) expect(countItem(b!, item)).toBe(quantity);
  expect(bo!.all("character_update").some(update => update.quests?.some(q => q.questId === shared.id))).toBe(true);
  expect(offer(bo!)).toBeNull();
  expect(results(ada!, shared.id)).toEqual({ [bo!.name]: "ACCEPTED" });
  // The party frame counts it: Ada's shows Bo's quests underway.
  expect(ada!.all("party_sync").at(-1)!.members.find(member => member.id === bo!.id)!.quests).toContain(shared.id);
  // A taken offer is gone: accepting again is refused, and the window's closing decline is no error.
  expect(bo!.command("quest_share_accept", { shareId: share.shareId })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(bo!.command("quest_share_decline", { shareId: share.shareId }).status).toBe("APPLIED");
});

test("declining tells the sharer; an unanswered offer lapses after a minute without a word to them", async () => {
  const { clients: [ada, bo], characters: [a, b] } = await party("Ada", "Bo");
  underway(a!, shared.id);
  eligible(b!, shared.id);
  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  expect(bo!.command("quest_share_decline", { shareId: offer(bo!)!.shareId }).status).toBe("APPLIED");
  expect(offer(bo!)).toBeNull();
  expect(results(ada!, shared.id)).toEqual({ [bo!.name]: "DECLINED" });
  expect(b!.quests.has(shared.id)).toBe(false);

  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  const lapsing = offer(bo!)!;
  const heard = ada!.all("quest_share_result").length;
  h.jump(lapsing.expiresAt - h.now());
  expect(offer(bo!)).toBeNull();
  expect(ada!.all("quest_share_result")).toHaveLength(heard);
  expect(bo!.command("quest_share_accept", { shareId: lapsing.shareId })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
});

test("each member is judged on their own log and place: done, underway, not yet open, or too far", async () => {
  const { clients: [ada, done, onIt, early, far], characters: [a, cDone, cOnIt] } = await party("Ada", "Di", "Ed", "Flo", "Gus");
  underway(a!, shared.id);
  cDone!.completed.add(shared.id);
  underway(cOnIt!, shared.id);
  // Gus stands beyond the ground's presence range.
  const here = shardOf(h).players.get(ada!.id)!.entity.motion.position;
  const away = zone.npcs.map(npc => npcAt(npc.npc)).reduce((best, at) => distance(at, here) > distance(best, here) ? at : best);
  expect(distance(away, here)).toBeGreaterThan(LOCAL_RANGE.ground);
  standAt(h, far!, away);
  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  expect(results(ada!, shared.id)).toEqual({
    [done!.name]: "DONE", [onIt!.name]: "ON_QUEST", [early!.name]: "INELIGIBLE", [far!.name]: "TOO_FAR",
  });
  for (const client of [done!, onIt!, early!, far!]) expect(offer(client)).toBeNull();
});

test("a member busy with a trade, or still holding an offer, is not offered another", async () => {
  const { clients: [ada, offered, trading, other], characters: [a, ...rest] } = await party("Ada", "Hal", "Ivy", "Jo");
  underway(a!, shared.id);
  for (const c of rest) eligible(c, shared.id);
  expect(other!.command("trade_invite", { targetId: trading!.id }).status).toBe("APPLIED");
  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  expect(results(ada!, shared.id)).toEqual({ [offered!.name]: "SHARING", [trading!.name]: "BUSY", [other!.name]: "BUSY" });
  const first = offer(offered!)!;
  expect(ada!.command("quest_share", { questId: shared.id }).status).toBe("APPLIED");
  expect(results(ada!, shared.id)[offered!.name]).toBe("BUSY");
  expect(offer(offered!)).toEqual(first);
  for (const client of [trading!, other!]) expect(offer(client)).toBeNull();
});

test("sharing needs a party, and a quest begun from a found item is never shared", async () => {
  const { clients: [solo], characters: [c] } = await party("Kay");
  underway(c!, shared.id);
  expect(solo!.command("quest_share", { questId: shared.id })).toMatchObject({ status: "REJECTED", reason: "NOT_IN_PARTY" });

  const { clients: [ada, bo], characters: [a, b] } = await party("Lu", "Mo");
  eligible(a!, found.id);
  a!.quests.set(found.id, {});
  eligible(b!, found.id);
  expect(ada!.command("quest_share", { questId: found.id })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  // Nor one the sharer hasn't taken.
  expect(ada!.command("quest_share", { questId: shared.id })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(offer(bo!)).toBeNull();
});
