// The Progress book, built from the facts a character has earned: every goal a row, earned or not. A missing goal says
// where it comes from (its zone by the group it stands in), never how to get it, and a place, quest, race or track keeps its name until the captain has it.
// The server reads the facts from its saved rows; the client builds the same book from the character it holds, to show
// it at the press until the server's answer.
import { CONTENT, SHIP_MODELS, type Item, type UnlockKind } from "./content";
import type { CompletionCategory, CompletionEntry, CompletionGroup, CompletionList, CompletionSummary } from "./protocol/completion";
import { MUSIC_TRACKS, PLAYLISTS } from "./audio-content";
import { MUSIC_REGIONS, MUSIC_ZONES, WORLD_MUSIC_TRACKS } from "./music";
import { SOL_RACES } from "./race";
import { SOL, zoneReached } from "./space";
import { MOOD_NAMES, MOODS, roomName } from "./interior";
import { ownedDecor, ownedMoods } from "./ship-refit";
import { itemOfUnlock } from "./unlocks";
import { findPool } from "./work";
import { ARCADE_GAMES, arcadePrizes } from "../../content/arcade";
import { copyTable, say, template } from "./copy";

export interface CompletionFacts {
  /** The character's level: a quest above it is not yet available. */
  level: number;
  completedQuests: ReadonlySet<string>;
  /** Quests accepted and not yet done: named, still missing. */
  activeQuests: ReadonlySet<string>;
  /** Discovery identities in their scope: `ZONE:<zone>:<area>`, `SYSTEM:<system>:<waypoint>`. */
  discoveries: ReadonlySet<string>;
  unlocks: Readonly<Record<UnlockKind, ReadonlySet<string>>>;
  music: ReadonlySet<string>;
  /** Best race time by race id, ms. */
  records: ReadonlyMap<string, number>;
  /** First persisted acquisition by `<category>:<id>`, epoch ms; null or absent when no date is known. */
  earnedAt: ReadonlyMap<string, number | null>;
}

const SOURCE_TEXT = copyTable("progress sources", "tooltip", {
  SHOP: template((job: string, place: string) => `${job}, ${place}`, ["Shipwright", "Lunar Highport"]),
  QUEST_REWARD: template((place: string) => `Quest reward, ${place}`, ["Ellis Yard"]),
  ARCADE: "Arcade prize",
  WITH_ROOM: template((room: string) => `Unlocked with ${room}`, ["Lounge"]),
  FOUND_IN: template((place: string) => `Found in ${place}`, ["Faraday Station"]),
  FOUND_SPACE: "Found in space",
  FOUND_AROUND: template((level: number) => `Found in space, level ${level}`, [7]),
  QUEST: "Quest", PLACE: "Unexplored",
  PLACE_NEAR: template((body: string) => `Unexplored, near ${body}`, ["Luna"]),
  RACE_NEAR: template((body: string) => `Race near ${body}`, ["Earth"]),
  MUSIC_AT: template((place: string) => `Heard at ${place}`, ["Gantry Works"]),
  MUSIC_NEAR: template((body: string) => `Heard near ${body}`, ["Mars"]),
  FURNITURE: template((room: string) => `${room} furniture`, ["Lounge"]),
  ROOMS: "Rooms", LIGHTING: "Lighting", DECORATIONS: "Decorations",
});

/** Where a missing goal comes from, as the book says it, and the level it fits (the book's missing-only order). */
export interface GoalSource { text: string; level: number }

const zoneName = (zone: string) => CONTENT.zones[zone]!.name;
const zoneLevel = (zone: string) => CONTENT.zones[zone]!.levels[0];
const bodyName = (id: string) => SOL.bodies.find(body => body.id === id)!.name;

// Every source an item has, from content: shelves, quest turn-ins, the arcade's prize tables, loot tables (ground
// enemies' and chests' in their zone, space enemies' in space) and the space find pool.
const SHELVES = Object.values(CONTENT.vendors).flatMap(vendor => {
  const npc = Object.values(CONTENT.npcs).find(npc => npc.vendor === vendor.id);
  return npc ? [{ vendor, npc }] : [];
});
const PRIZES = new Set(Object.values(ARCADE_GAMES).flatMap(game => arcadePrizes(game).flatMap(prize => prize.kind === "ITEM" ? [prize.item] : [])));
const FINDS = new Set(findPool(Infinity));
/** Every item a loot table can drop, its nested tables' included. */
function tableItems(tableId: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  const table = CONTENT.loot[tableId];
  if (!table || seen.has(tableId)) return out;
  seen.add(tableId);
  for (const { picks } of table.rolls) for (const pick of picks) {
    if ("item" in pick) out.add(pick.item);
    else if ("table" in pick) for (const item of tableItems(pick.table, seen)) out.add(item);
  }
  return out;
}
/** Where each loot table drops: on the ground in a zone at a level, or in space at a level. */
const DROPS = [
  ...Object.values(CONTENT.zones).flatMap(zone => [
    ...zone.chests.map(chest => ({ table: chest.loot, zone: zone.id, level: chest.level })),
    ...zone.spawns.map(spawn => ({ table: CONTENT.enemies[spawn.enemy]!.loot, zone: zone.id, level: CONTENT.enemies[spawn.enemy]!.levels[0] })),
  ]),
  ...Object.values(CONTENT.spaceEnemies).map(enemy => ({ table: enemy.loot, zone: null, level: enemy.level })),
].map(drop => ({ ...drop, items: tableItems(drop.table) })).sort((a, b) => a.level - b.level);
/** Which room's blueprint first teaches each furnishing (its default style places it). */
const TEACHER = new Map<string, string>();
for (const room of Object.values(CONTENT.rooms)) for (const p of room.styles[0]?.placements ?? []) if (!TEACHER.has(p.item)) TEACHER.set(p.item, room.id);

function itemSource(kind: UnlockKind, id: string, item: Item | null): GoalSource | null {
  if (item) {
    const shelf = SHELVES.find(({ vendor }) => vendor.stock.includes(item.id));
    if (shelf) return {
      text: say(SOURCE_TEXT, "SHOP", shelf.npc.job ?? shelf.npc.name, zoneName(shelf.npc.zone)),
      level: ("priceLevel" in item ? item.priceLevel : undefined) ?? zoneLevel(shelf.npc.zone),
    };
  }
  const quest = CONTENT.questList.find(({ rewards }) =>
    (item && [...rewards.items?.map(reward => reward.item) ?? [], ...rewards.choice ?? []].includes(item.id)) ||
    [...rewards.unlocks ?? [], ...rewards.choiceUnlocks ?? []].some(unlock => unlock.kind === kind && unlock.id === id));
  if (quest) return { text: say(SOURCE_TEXT, "QUEST_REWARD", zoneName(CONTENT.npcs[quest.turnIn]!.zone)), level: quest.level };
  if (item && PRIZES.has(item.id)) return { text: SOURCE_TEXT.ARCADE, level: 1 };
  const teacher = kind === "DECOR" ? TEACHER.get(id) : undefined;
  if (teacher) return { text: say(SOURCE_TEXT, "WITH_ROOM", roomName(teacher)), level: unlockSource("ROOM", teacher)?.level ?? 1 };
  if (item && FINDS.has(item.id) && "priceLevel" in item && item.priceLevel !== undefined)
    return { text: say(SOURCE_TEXT, "FOUND_AROUND", item.priceLevel), level: item.priceLevel };
  const drop = item && DROPS.find(drop => drop.items.has(item.id));
  if (drop) return drop.zone === null ? { text: SOURCE_TEXT.FOUND_SPACE, level: drop.level }
    : { text: say(SOURCE_TEXT, "FOUND_IN", zoneName(drop.zone)), level: drop.level };
  return null;
}
const SOURCES = new Map<string, GoalSource | null>();
/**
 * Where an option comes from, derived from content: a shelf, a quest's reward, the arcade, a room blueprint that
 * teaches it, a find in space or a drop. Null for what no source gives (the starter ship, rooms and fixtures every
 * captain holds from the start, and the free mood).
 */
export function unlockSource(kind: UnlockKind, id: string): GoalSource | null {
  const key = `${kind}:${id}`;
  if (!SOURCES.has(key)) SOURCES.set(key, itemSource(kind, id, itemOfUnlock(kind, id)));
  return SOURCES.get(key)!;
}

/** The first place a track plays: a zone's name, or the body whose region it fills; none for a track no area plays. */
function trackPlace(track: string): GoalSource | null {
  for (const [area, tracks] of Object.entries(PLAYLISTS)) {
    if (area === "MENU" || !(tracks as readonly string[]).includes(track)) continue;
    const zone = Object.keys(MUSIC_ZONES).find(zone => MUSIC_ZONES[zone] === area);
    if (zone) return { text: say(SOURCE_TEXT, "MUSIC_AT", zoneName(zone)), level: zoneLevel(zone) };
    const region = Object.keys(MUSIC_REGIONS).find(region => MUSIC_REGIONS[region] === area);
    const body = region && SOL.bodies.find(body => body.id === region);
    if (body) return { text: say(SOURCE_TEXT, "MUSIC_NEAR", body.name), level: body.level };
  }
  return null;
}

/** A goal: its id and name when held, and what a missing row says. `hidden` keeps its name (and id) off a missing row. */
interface Goal { id: string; name: string; source: GoalSource | null; hidden?: boolean; quest?: { level: number; prerequisites: readonly string[] } }
type Goals = readonly Goal[];
const unlockGoal = (kind: UnlockKind, id: string, name: string): Goal => ({ id, name, source: unlockSource(kind, id) });

// What each category counts, from content once at load: only what a character has earned changes between summaries.
// System content has its own validated registry (space.ts/race.ts), separate from CONTENT.
const ZONE_GOALS = Object.values(CONTENT.zones).filter(zone => zoneReached(SOL, zone.id)).map(zone => ({
  id: zone.id, name: zone.name,
  quests: CONTENT.questList.filter(quest => CONTENT.npcs[quest.giver ?? quest.turnIn]!.zone === zone.id).map((quest): Goal => ({
    id: quest.id, name: quest.name, hidden: true, quest,
    source: { text: SOURCE_TEXT.QUEST, level: quest.level },
  })),
  places: zone.areas.map((area): Goal => ({
    id: `ZONE:${zone.id}:${area.id}`, name: area.name, hidden: true,
    source: { text: SOURCE_TEXT.PLACE, level: zone.levels[0] },
  })),
}));
const SYSTEM_PLACES: Goals = [...SOL.waypoints.values()].map(waypoint => ({
  id: `SYSTEM:${SOL.id}:${waypoint.id}`, name: waypoint.name, hidden: true,
  source: { text: say(SOURCE_TEXT, "PLACE_NEAR", bodyName(SOL.bodyOf.get(waypoint.id)!)), level: waypoint.level },
}));
const SHIP_GOALS = SHIP_MODELS.map(model => ({
  id: model.id, name: model.name,
  goals: Object.values(CONTENT.ships).filter(ship => ship.model === model.id).map(ship => unlockGoal("HULL", ship.id, ship.name)),
}));
const ITEMS = Object.values(CONTENT.items);
const ROOM_GOALS: Goals = Object.values(CONTENT.rooms).map(room => unlockGoal("ROOM", room.id, roomName(room.id)));
/** Every lighting mood, the free one (every captain's, so no source) among them. */
const MOOD_GOALS: Goals = MOODS.map(mood => unlockGoal("MOOD", mood, MOOD_NAMES[mood]));
const DECOR = ITEMS.filter(item => item.kind === "DECOR" && !item.pet);
/** Decorations a room blueprint teaches stand under that room; the rest (shelved, prizes, rewards, finds) together. */
const DECOR_GROUPS = [
  { id: "decorations", name: SOURCE_TEXT.DECORATIONS, goals: DECOR.filter(item => !TEACHER.has(item.id)).map(item => unlockGoal("DECOR", item.id, item.name)) },
  ...Object.values(CONTENT.rooms).map(room => ({
    id: `furniture:${room.id}`, name: say(SOURCE_TEXT, "FURNITURE", roomName(room.id)),
    goals: DECOR.filter(item => TEACHER.get(item.id) === room.id).map(item => unlockGoal("DECOR", item.id, item.name)),
  })),
].filter(group => group.goals.length);
const PET_GOALS: Goals = ITEMS.flatMap(item => item.kind === "DECOR" && item.pet ? [unlockGoal("DECOR", item.id, item.pet.name)] : []);
const UPGRADE_GOALS: Goals = Object.values(CONTENT.upgrades).map(upgrade => unlockGoal("UPGRADE", upgrade.id, upgrade.name));
const RACE_GOALS: Goals = [...SOL_RACES.values()].map(race => ({
  id: race.id, name: race.name, hidden: true,
  source: { text: say(SOURCE_TEXT, "RACE_NEAR", bodyName(SOL.bodyOf.get(race.gates[0]!.at.from)!)), level: race.level },
}));
const MUSIC_GOALS: Goals = WORLD_MUSIC_TRACKS.map(id => ({ id, name: MUSIC_TRACKS[id], hidden: true, source: trackPlace(id) }));

export function buildCompletionSummary(facts: CompletionFacts): CompletionSummary {
  const recent: CompletionSummary["recent"] = [];
  const decor = ownedDecor(facts.unlocks);
  const count = (category: CompletionCategory, goals: Goals, held: ReadonlySet<string>): CompletionList => {
    let hidden = 0;
    const entries = goals.map((goal): CompletionEntry => {
      if (held.has(goal.id)) {
        const entry: CompletionEntry = {
          id: goal.id, name: goal.name, earned: true, earnedAt: facts.earnedAt.get(`${category}:${goal.id}`) ?? null,
          ...(category === "races" ? { bestMs: facts.records.get(goal.id)! } : {}),
          ...(goal.source ? { source: goal.source.text } : {}),
        };
        if (entry.earnedAt !== null) recent.push({ category, entry });
        return entry;
      }
      // A quest is named once accepted.
      const named = !goal.hidden || goal.quest !== undefined && facts.activeQuests.has(goal.id);
      return {
        id: named ? goal.id : `${category}-${hidden++}`, name: named ? goal.name : null, earned: false, earnedAt: null,
        ...(goal.source ? { source: goal.source.text, level: goal.source.level } : {}),
      };
    });
    return { done: entries.filter(entry => entry.earned).length, total: goals.length, entries };
  };
  const grouped = (groups: CompletionGroup[]) => ({
    done: groups.reduce((sum, group) => sum + group.done, 0),
    total: groups.reduce((sum, group) => sum + group.total, 0), groups,
  });
  const quests: CompletionGroup[] = [];
  const places: CompletionGroup[] = [];
  for (const zone of ZONE_GOALS) {
    if (zone.quests.length) quests.push({ id: zone.id, name: zone.name, ...count("quests", zone.quests, facts.completedQuests) });
    if (zone.places.length) places.push({ id: zone.id, name: zone.name, ...count("places", zone.places, facts.discoveries) });
  }
  if (SYSTEM_PLACES.length) places.push({ id: SOL.id, name: SOL.name, ...count("places", SYSTEM_PLACES, facts.discoveries) });
  const summary: CompletionSummary = {
    quests: grouped(quests), places: grouped(places),
    ships: grouped(SHIP_GOALS.map(model => ({ id: model.id, name: model.name, ...count("ships", model.goals, facts.unlocks.HULL) }))),
    interiors: grouped([
      { id: "rooms", name: SOURCE_TEXT.ROOMS, ...count("interiors", ROOM_GOALS, facts.unlocks.ROOM) },
      { id: "lighting", name: SOURCE_TEXT.LIGHTING, ...count("interiors", MOOD_GOALS, ownedMoods(facts.unlocks)) },
      ...DECOR_GROUPS.map(group => ({ id: group.id, name: group.name, ...count("interiors", group.goals, decor) })),
    ]),
    pets: count("pets", PET_GOALS, facts.unlocks.DECOR),
    upgrades: count("upgrades", UPGRADE_GOALS, facts.unlocks.UPGRADE),
    races: count("races", RACE_GOALS, new Set(facts.records.keys())),
    music: count("music", MUSIC_GOALS, facts.music),
    recent,
  };
  recent.sort((a, b) => b.entry.earnedAt! - a.entry.earnedAt! || a.category.localeCompare(b.category) || a.entry.id.localeCompare(b.entry.id));
  return summary;
}
