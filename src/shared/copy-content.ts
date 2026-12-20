// The copy that content data carries: names, greetings, quest dialogue and objective words. Registered here, not in copy.ts, because
// content reaches the combat tables that register their own copy through copy.ts.
import { CONTENT, type QuestReply } from "./content";
import { registerCopy } from "./copy";
import { ARCADE_GAMES } from "../../content/arcade";

const named = (collection: Readonly<Record<string, { name: string }>>) => Object.values(collection).map(({ name }) => name);
registerCopy("content names", "name", () => [
  ...named(CONTENT.abilities), ...named(CONTENT.weaponTypes), ...named(CONTENT.resources), ...named(CONTENT.items), ...named(CONTENT.makers),
  ...named(CONTENT.enemies), ...named(CONTENT.npcs), ...named(CONTENT.vendors), ...named(CONTENT.ships), ...named(CONTENT.rooms),
  ...named(CONTENT.spaceEnemies), ...named(CONTENT.upgrades), ...named(CONTENT.zones), ...CONTENT.questList.map(({ name }) => name),
]);
registerCopy("arcade games", "name", () => named(ARCADE_GAMES));
registerCopy("npc greetings", "chat", () => Object.values(CONTENT.npcs).map(({ greeting }) => greeting));
// What captains say and hear in a conversation, its branches included, and what they read at a thing they work, are dialogue too.
const replies = (list: readonly QuestReply[] | undefined): string[] => (list ?? []).flatMap(reply => "step" in reply ? [] : [reply.ask, reply.line, ...replies(reply.then)]);
registerCopy("quest dialogue", "chat", () => CONTENT.questList.flatMap(({ text, objectives, topics, looks }) => [...Object.values(text),
  ...objectives.flatMap(({ ask, line }) => [ask, line].filter((said): said is string => !!said)),
  ...(topics ?? []).flatMap(({ ask, line, then }) => [ask, line, ...replies(then)]),
  ...(looks ?? []).map(({ line }) => line)]));
// Authored feedback only: what an objective derives from its target is built from names, which are linted as names.
registerCopy("objective feedback", "feedback", () => CONTENT.questList.flatMap(({ objectives }) => objectives.flatMap(({ feedback }) => feedback ? [feedback] : [])));
registerCopy("objective labels", "control", () => CONTENT.questList.flatMap(({ objectives }) => objectives.map(({ label }) => label)));
