import { CONTENT, type Item, type Quest } from "../src/shared/content";

export const STARTER_ITEM = "FIXTURE_QUEST_STARTER";
const STARTER_QUEST = "FIXTURE_ITEM_QUEST";
/** The enemies the fixture quest's found offer drops from: the first ordinary ground enemy and the first space enemy. */
export const STARTER_GROUND_ENEMY = Object.values(CONTENT.enemies).find(enemy => enemy.rank === "NORMAL")!.id;
export const STARTER_SPACE_ENEMY = Object.values(CONTENT.spaceEnemies)[0]!.id;
export function installQuestStarter() {
  const items = CONTENT.items as Record<string, Item>, quests = CONTENT.quests as Record<string, Quest>, list = CONTENT.questList as Quest[];
  const turnIn = Object.values(CONTENT.npcs).find(npc => !npc.vendor)!.id;
  const quest: Quest = { id: STARTER_QUEST, name: "Found orders", level: 1, starter: { item: STARTER_ITEM, enemies: [STARTER_GROUND_ENEMY, STARTER_SPACE_ENEMY] }, turnIn, optional: true, prerequisites: [], objectives: [], rewards: { xp: 0, credits: 0 }, text: { offer: "Deliver these orders.", complete: "Thank you." } };
  items[STARTER_ITEM] = { id: STARTER_ITEM, name: "Found orders", kind: "QUEST", icon: Object.values(CONTENT.items).find(item => item.kind === "QUEST")!.icon };
  quests[quest.id] = quest;
  list.push(quest);
  return { quest, restore: () => { delete items[STARTER_ITEM]; delete quests[quest.id]; list.splice(list.indexOf(quest), 1); } };
}
