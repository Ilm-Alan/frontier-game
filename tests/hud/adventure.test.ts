import { afterEach, expect, test } from "bun:test";
import { eligibleObjectiveMarkers, objectiveMarkers } from "../../src/client/hud/objectives";
import { offers, worldTip } from "../../src/client/hud/interaction";
import { CONTENT, type QuestReply } from "../../src/shared/content";
import { motionAt, type QuestProgress } from "../../src/shared/protocol";
import { conversationPages, lookAt, npcTopics, openingPage, shopOnly } from "../../src/shared/quests";
import { questRoute } from "../../src/shared/quest-guidance";
import { setQuestWatched } from "../../src/client/hud/quest-watch";
import { questLines } from "../../src/client/hud/quests";

// An adventure with a thing to see before it, and more for that thing to show once a step of it is met.
const adventure = CONTENT.questList.find(quest => quest.tag === "ADVENTURE" && quest.looks?.some(look => look.before
  && quest.looks!.some(other => other.target === look.target && other.after !== undefined)))!;
const later = adventure.looks!.find(look => look.after !== undefined && adventure.looks!.some(other => other.before && other.target === look.target))!;
const start = adventure.looks!.find(look => look.before && look.target === later.target)!;
const zoneId = Object.values(CONTENT.zones).find(zone => zone.interactables.some(({ id }) => id === start.target))!.id;
const progress = (done: Record<string, number> = {}, ready = false): QuestProgress => ({
  questId: adventure.id, ready, objectives: adventure.objectives.map(o => ({ id: o.id, current: done[o.id] ?? 0, required: o.count })),
});
const captain = (quest: QuestProgress) => ({ id: "adventurer", quests: [quest], completedQuestIds: [...adventure.prerequisites] });
afterEach(() => setQuestWatched("adventurer", adventure.id, false));

test("an adventure's things show what the captain knows, as often as they look, sparkling all the while and never once it is done", () => {
  const fresh = { id: "adventurer", quests: [], completedQuestIds: [...adventure.prerequisites] };
  const thing = { id: "thing", kind: "OBJECT" as const, name: "Thing", motion: motionAt([0, 0, 0]), asOf: 0, objectId: start.target };
  expect(lookAt(start.target, fresh)?.look.id).toBe(start.id);
  const eligible = eligibleObjectiveMarkers(fresh, zoneId);
  expect(offers(thing, eligible)).toBe(true);
  // It names nothing of the quest on hover: the look says what there is to see.
  expect(worldTip(thing, eligible, []).lines).toEqual([]);
  // Taken, it shows its underway look if it has one, else what it showed, until the captain learns more there.
  expect(lookAt(start.target, captain(progress()))?.look.id).toBe(adventure.looks!.find(look => look.underway && look.target === start.target)?.id ?? start.id);
  const underway = adventure.looks!.find(look => look.underway);
  if (underway) expect(lookAt(underway.target, captain(progress()))?.look.id).toBe(underway.id);
  const after = typeof later.after === "string" ? [later.after] : later.after!;
  const learned = captain(progress(Object.fromEntries(after.map(id => [id, 1]))));
  expect(lookAt(later.target, learned)?.look.id).toBe(later.id);
  expect(offers(thing, eligibleObjectiveMarkers(learned, zoneId))).toBe(true);
  const done = { ...learned, quests: [], completedQuestIds: [...learned.completedQuestIds, adventure.id] };
  expect(lookAt(later.target, done)).toBeNull();
  expect(offers(thing, eligibleObjectiveMarkers(done, zoneId))).toBe(false);
});

test("an adventure guides to its giver and turn-in alone", () => {
  setQuestWatched("adventurer", adventure.id, true);
  const underway = captain(progress());
  expect(questRoute(underway.quests[0]!, { scene: "ZONE", zoneId })).toBeNull();
  expect(objectiveMarkers(underway, zoneId).filter(marker => marker.kind === "OBJECTIVE")).toEqual([]);
  const ready = captain(progress(Object.fromEntries(adventure.objectives.map(o => [o.id, o.count])), true));
  expect(questRoute(ready.quests[0]!, { scene: "ZONE", zoneId })?.objective).toBeNull();
  expect(objectiveMarkers(ready, zoneId).find(marker => marker.id === adventure.turnIn)).toMatchObject({ contactState: "READY" });
});

test("an adventure is offered after a person's ordinary quests", () => {
  const giver = adventure.giver!, ordinary = CONTENT.questList.find(quest => quest.giver === giver && !quest.tag)!;
  const offered = { quests: [], completedQuestIds: [...ordinary.prerequisites] };
  const offerIds = conversationPages(giver, offered).flatMap(page => page.kind === "OFFER" ? [page.questId] : []);
  expect(offerIds.indexOf(ordinary.id)).toBeLessThan(offerIds.indexOf(adventure.id));
});

test("a hidden step's note stays off the tracker until it is found or someone tells of it", () => {
  const quest = CONTENT.questList.find(candidate => candidate.objectives.some(o => o.hidden && o.revealedBy))!;
  const hidden = quest.objectives.find(o => o.hidden && o.revealedBy)!;
  const by = typeof hidden.revealedBy === "string" ? [hidden.revealedBy] : hidden.revealedBy!;
  const lines = (done: string[]) => questLines({ questId: quest.id, ready: false,
    objectives: quest.objectives.map(o => ({ id: o.id, current: done.includes(o.id) ? o.count : 0, required: o.count })) }).map(line => line.text);
  expect(lines([])).not.toContain(hidden.label);
  // Found first: the step is done, so nothing about it is left to show.
  expect(lines([hidden.id])).not.toContain(hidden.label);
  // Told of it by every step that reveals it (and what those wait on), its note shows while it is still to find.
  const told = [...new Set([...by, ...quest.objectives.filter(o => by.includes(o.id)).flatMap(o => o.after === undefined ? [] : typeof o.after === "string" ? [o.after] : o.after)])];
  expect(lines(told)).toContain(hidden.label);
});

/** `check`, run while some quest other than `except` is ready to hand in to `npcId`; it is given that quest's progress. */
function withHandIn(npcId: string, except: string, check: (ready: QuestProgress) => void) {
  const other = CONTENT.questList.find(quest => quest.id !== except)!, mutable = other as { turnIn: string }, turnIn = other.turnIn;
  mutable.turnIn = npcId;
  try {
    check({ questId: other.id, ready: true, objectives: other.objectives.map(o => ({ id: o.id, current: o.count, required: o.count })) });
  } finally { mutable.turnIn = turnIn; }
}

/** The TALK steps `quest` places in its topics' branches. */
const branched = (quest: (typeof CONTENT.questList)[number]): string[] => {
  const walk = (replies: readonly QuestReply[] | undefined): string[] => (replies ?? []).flatMap(reply => "step" in reply ? [reply.step] : walk(reply.then));
  return (quest.topics ?? []).flatMap(topic => walk(topic.then));
};

test("what a captain can say follows what they have learned: a step once revealed, a topic once its step is met, an epilogue once done", () => {
  // A TALK step on a person's top lines, one that waits on an earlier step where any does.
  const talks = CONTENT.questList.flatMap(quest => quest.objectives.filter(o => o.kind === "TALK" && !branched(quest).includes(o.id)).map(o => ({ quest, o })));
  const talk = talks.find(({ o }) => o.after) ?? talks[0]!;
  const before = { quests: [{ questId: talk.quest.id, ready: false, objectives: talk.quest.objectives.map(o => ({ id: o.id, current: 0, required: o.count })) }],
    completedQuestIds: [] };
  if (talk.o.after) expect(npcTopics(talk.o.target, before).some(topic => topic.id === talk.o.id)).toBe(false);
  const learned = { ...before, quests: [{ ...before.quests[0]!, objectives: before.quests[0]!.objectives.map(o => o.id === talk.o.id ? o : { ...o, current: o.required }) }] };
  expect(npcTopics(talk.o.target, learned).find(topic => topic.id === talk.o.id)).toMatchObject({ step: true, ask: talk.o.ask });
  // Said, it is gone from their lines.
  const said = { ...learned, quests: [{ ...learned.quests[0]!, objectives: learned.quests[0]!.objectives.map(o => ({ ...o, current: o.required })) }] };
  expect(npcTopics(talk.o.target, said).some(topic => topic.id === talk.o.id)).toBe(false);
  // With a line waiting to be said, the person's conversation opens on its menu, whatever there is to hand in to them;
  // once it is said, on the hand-in.
  expect(openingPage(talk.o.target, learned)).toBeNull();
  withHandIn(talk.o.target, talk.quest.id, ready => {
    expect(openingPage(talk.o.target, { ...learned, quests: [...learned.quests, ready] })).toBeNull();
    expect(openingPage(talk.o.target, { ...said, quests: [...said.quests, ready] })).toEqual({ questId: ready.questId, kind: "TURN_IN" });
  });
  const epilogue = talk.quest.topics?.find(topic => topic.done);
  if (epilogue) {
    expect(npcTopics(epilogue.npc, before).some(topic => topic.id === epilogue.id)).toBe(false);
    expect(npcTopics(epilogue.npc, { quests: [], completedQuestIds: [talk.quest.id] }).some(topic => topic.id === epilogue.id)).toBe(true);
  }
});

test("a step placed in a branch is said there and not among the top lines, behind the lines that lead to it", () => {
  type Line = Extract<QuestReply, { ask: string }>;
  const isLine = (reply: QuestReply): reply is Line => !("step" in reply);
  const stepIn = (reply: QuestReply): string | undefined => "step" in reply ? reply.step : undefined;
  // A topic whose branch holds a line that leads on to a step.
  const leadsOn = (reply: QuestReply) => isLine(reply) && !!reply.then?.some(deep => stepIn(deep) !== undefined);
  const quest = CONTENT.questList.find(candidate => candidate.topics?.some(topic => topic.then?.some(leadsOn)))!;
  const topic = quest.topics!.find(candidate => candidate.then?.some(leadsOn))!;
  const middle = topic.then!.filter(isLine).find(leadsOn)!;
  const stepId = middle.then!.map(stepIn).find(id => id !== undefined)!;
  const captain = { quests: [{ questId: quest.id, ready: false, objectives: quest.objectives.map(o => ({ id: o.id, current: o.id === stepId ? 0 : o.count, required: o.count })) }],
    completedQuestIds: [] };
  const top = npcTopics(topic.npc, captain);
  expect(top.some(line => line.id === stepId)).toBe(false);
  const opened = top.find(line => line.id === topic.id)!;
  const next = opened.then!.find(line => line.ask === middle.ask)!;
  expect(next.then!.find(line => line.id === stepId)).toMatchObject({ step: true });
  // Said, the step is gone from its branch.
  const said = { ...captain, quests: [{ ...captain.quests[0]!, objectives: captain.quests[0]!.objectives.map(o => ({ ...o, current: o.required })) }] };
  const after = npcTopics(topic.npc, said).find(line => line.id === topic.id)!.then?.find(line => line.ask === middle.ask);
  expect(after?.then?.some(line => line.id === stepId) ?? false).toBe(false);
  // Waiting down its branch, the step keeps the conversation opening on the menu that leads to it.
  withHandIn(topic.npc, quest.id, ready => {
    expect(openingPage(topic.npc, { ...captain, quests: [...captain.quests, ready] })).toBeNull();
    expect(openingPage(topic.npc, { ...said, quests: [...said.quests, ready] })).toEqual({ questId: ready.questId, kind: "TURN_IN" });
  });
});

test("a shopkeeper with nothing else for a captain opens their shop straight away; with a quest, they open on it and the menu lists it before the shop", () => {
  const merchant = Object.values(CONTENT.npcs).find(npc => npc.vendor && !CONTENT.questList.some(quest => quest.giver === npc.id || quest.turnIn === npc.id
    || quest.topics?.some(topic => topic.npc === npc.id) || quest.objectives.some(o => o.target === npc.id)))!;
  expect(shopOnly(merchant.id, { quests: [], completedQuestIds: [] })).toBe(true);
  const quest = adventure as { turnIn: string }, turnIn = quest.turnIn;
  quest.turnIn = merchant.id;
  try {
    const ready = captain(progress(Object.fromEntries(adventure.objectives.map(o => [o.id, o.count])), true));
    expect(conversationPages(merchant.id, ready)).toEqual([{ questId: adventure.id, kind: "TURN_IN" }, { kind: "SHOP", vendorId: merchant.vendor! }]);
    expect(openingPage(merchant.id, ready)).toEqual({ questId: adventure.id, kind: "TURN_IN" });
    expect(shopOnly(merchant.id, ready)).toBe(false);
  } finally { quest.turnIn = turnIn; }
});
