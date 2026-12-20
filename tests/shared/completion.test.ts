import { expect, test } from "bun:test";
import { CONTENT, STARTER_HULL, type Item } from "../../src/shared/content";
import { buildCompletionSummary, unlockSource } from "../../src/shared/completion";
import { unlockOfItem } from "../../src/shared/unlocks";
import { findPool } from "../../src/shared/work";
import { ARCADE_GAMES, arcadePrizes } from "../../content/arcade";
import type { CompletionSummary } from "../../src/shared/protocol/completion";
import { WORLD_MUSIC_TRACKS } from "../../src/shared/music";

const items = Object.values(CONTENT.items);
const shelved = new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendor.stock));
const of = (item: Item) => unlockSource(unlockOfItem(item.id)!.kind, unlockOfItem(item.id)!.id);
const zoneOfVendor = (itemId: string) => {
  const vendor = Object.values(CONTENT.vendors).find(vendor => vendor.stock.includes(itemId))!;
  const npc = Object.values(CONTENT.npcs).find(npc => npc.vendor === vendor.id)!;
  return `${npc.job}, ${CONTENT.zones[npc.zone]!.name}`;
};

test("a shelved option says which merchant and where", () => {
  for (const kind of ["HULL", "BLUEPRINT", "ROOM_BLUEPRINT", "DECOR", "MOOD"] as const) {
    const item = items.find(item => item.kind === kind && shelved.has(item.id))!;
    expect(of(item)?.text).toBe(zoneOfVendor(item.id));
  }
});

test("a quest's unlock says quest reward and where it is turned in", () => {
  const quest = CONTENT.questList.find(quest => quest.rewards.unlocks?.length)!;
  const unlock = quest.rewards.unlocks![0]!;
  expect(unlockSource(unlock.kind, unlock.id)).toEqual({
    text: `Quest reward, ${CONTENT.zones[CONTENT.npcs[quest.turnIn]!.zone]!.name}`, level: quest.level,
  });
});

test("arcade prizes, a room's furniture and space finds say so", () => {
  for (const prize of Object.values(ARCADE_GAMES).flatMap(arcadePrizes))
    if (prize.kind === "ITEM") expect(of(CONTENT.items[prize.item]!)?.text).toBe("Arcade prize");
  const room = Object.values(CONTENT.rooms).find(room => room.styles[0]!.placements.length)!;
  const piece = room.styles[0]!.placements.map(p => CONTENT.items[p.item]!).find(item => item.kind === "DECOR" && item.price === undefined && !item.role)!;
  expect(unlockSource("DECOR", piece.id)?.text).toBe(`Unlocked with ${room.name}`);
  const find = CONTENT.items[findPool(Infinity)[0]!]!;
  expect(find.kind === "BLUEPRINT" && of(find)).toEqual({ text: `Found in space, level ${find.kind === "BLUEPRINT" && find.priceLevel}`, level: expect.any(Number) });
});

test("only what every captain starts with has no source", () => {
  expect(unlockSource("HULL", STARTER_HULL)).toBeNull();
  const none = new Set<string>();
  const book = buildCompletionSummary({ level: 1, completedQuests: none, activeQuests: none, discoveries: none, music: none,
    unlocks: { HULL: new Set([STARTER_HULL]), UPGRADE: none, ROOM: none, DECOR: none, MOOD: none }, records: new Map(), earnedAt: new Map() });
  for (const category of ["ships", "upgrades", "pets", "races", "music", "quests", "places"] as const) {
    const collection = book[category];
    for (const entry of "groups" in collection ? collection.groups.flatMap(group => group.entries) : collection.entries)
      if (!entry.earned) expect(entry.source, `${category} ${entry.id}`).toBeString();
  }
});

test("a missing quest is nameless until accepted, then named", () => {
  const later = CONTENT.questList.find(quest => quest.prerequisites.length)!;
  const none = new Set<string>();
  const facts = { level: 1, completedQuests: none, activeQuests: none, discoveries: none, music: none,
    unlocks: { HULL: none, UPGRADE: none, ROOM: none, DECOR: none, MOOD: none }, records: new Map(), earnedAt: new Map() };
  const rows = (book: CompletionSummary) => book.quests.groups.flatMap(group => group.entries);
  const fresh = rows(buildCompletionSummary(facts));
  expect(fresh.every(entry => entry.name === null && entry.source === "Quest")).toBe(true);
  const accepted = rows(buildCompletionSummary({ ...facts, activeQuests: new Set([later.id]) }));
  expect(accepted.find(entry => entry.id === later.id)).toMatchObject({ name: later.name, earned: false });
});

test("a track heard still says where it was heard", () => {
  const none = new Set<string>(), heard = WORLD_MUSIC_TRACKS[0]!;
  const facts = { level: 1, completedQuests: none, activeQuests: none, discoveries: none, music: none,
    unlocks: { HULL: none, UPGRADE: none, ROOM: none, DECOR: none, MOOD: none }, records: new Map(), earnedAt: new Map() };
  const missing = buildCompletionSummary(facts).music.entries[0]!;
  const earned = buildCompletionSummary({ ...facts, music: new Set([heard]) }).music.entries.find(entry => entry.id === heard)!;
  expect(earned.earned).toBe(true);
  expect(earned.source).toBe(missing.source!);
});

test("the lighting moods are a collection: Warm is every captain's, each other says where it comes from", () => {
  const none = new Set<string>();
  const facts = { level: 1, completedQuests: none, activeQuests: none, discoveries: none, music: none,
    unlocks: { HULL: none, UPGRADE: none, ROOM: none, DECOR: none, MOOD: none }, records: new Map(), earnedAt: new Map() };
  const lighting = (book: CompletionSummary) => book.interiors.groups.find(group => group.id === "lighting")!;
  const fresh = lighting(buildCompletionSummary(facts));
  expect(fresh.entries.map(entry => [entry.id, entry.name, entry.earned])).toEqual([["WARM", "Warm", true], ["COOL", "Cool", false], ["DIM", "Dim", false], ["VIVID", "Vivid", false]]);
  expect(unlockSource("MOOD", "WARM")).toBeNull();
  expect(fresh.entries.find(entry => entry.id === "COOL")!.source).toBe(zoneOfVendor("MOOD_COOL"));
  expect(fresh.entries.find(entry => entry.id === "VIVID")!.source).toBe(zoneOfVendor("MOOD_VIVID"));
  expect(fresh.entries.find(entry => entry.id === "DIM")!.source).toBe("Found in space");
  const learned = lighting(buildCompletionSummary({ ...facts, unlocks: { ...facts.unlocks, MOOD: new Set(["DIM"]) } }));
  expect([learned.done, learned.total]).toEqual([2, 4]);
});
