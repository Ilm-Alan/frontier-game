// Quest availability, objective credit and authored reward choices. Rewards live in content, not a travel model.
import { CONTENT, type Objective, type Quest, type QuestActivity, type QuestLook, type QuestReply, type QuestTopic, type UnlockKind, type ZoneWorldChange } from "./content";
import type { Vec3 as SpaceVec3 } from "./flight";
import type { Mineable } from "./mining";
import type { CharacterView } from "./protocol";
import { courseGates } from "./race";
import { SOL } from "./space";
import { QUEST_LOG_LIMIT } from "./rules";
import { itemOfUnlock } from "./unlocks";
import { itemPrice } from "./vendors";

function questOf(questId: string): Quest {
  const quest = CONTENT.quests[questId];
  if (!quest) throw new RangeError(`unknown quest ${questId}`);
  return quest;
}
/** Whether a player may take `questId`: prerequisites met, not underway, and not completed. */
export function available(questId: string, completed: ReadonlySet<string>, active: ReadonlySet<string>): boolean {
  const quest = questOf(questId);
  return !completed.has(questId) && !active.has(questId) && quest.prerequisites.every((id) => completed.has(id));
}
/** Every quest a player may take now, in path order (the HUD's "!" markers). */
export function availableQuests(completed: ReadonlySet<string>, active: ReadonlySet<string>): string[] {
  return CONTENT.questList.filter(({ id, giver }) => giver !== undefined && available(id, completed, active)).map(({ id }) => id);
}

/** The quest a found item begins, if any. */
export function questStartedBy(itemId: string): Quest | undefined {
  return CONTENT.questList.find(quest => quest.starter?.item === itemId);
}

/** Whether an available quest still wants its found starter item. */
export function starterWanted(questId: string, completed: ReadonlySet<string>, active: ReadonlySet<string>, carried: number): boolean {
  return carried === 0 && !!questOf(questId).starter && available(questId, completed, active);
}

export function shareable(questId: string): boolean {
  return !questOf(questId).starter;
}
/**
 * Why a captain can't be offered a shared `questId` (null: they can): done already, underway already, earlier quests
 * not done, or a full log. The server judges each party member by it; Accept judges again.
 */
export function shareRefusal(questId: string, completed: ReadonlySet<string>, active: ReadonlySet<string>): "DONE" | "ON_QUEST" | "INELIGIBLE" | "LOG_FULL" | null {
  if (completed.has(questId)) return "DONE";
  if (active.has(questId)) return "ON_QUEST";
  if (!available(questId, completed, active)) return "INELIGIBLE";
  return active.size >= QUEST_LOG_LIMIT ? "LOG_FULL" : null;
}

export interface NpcQuestEntry {
  questId: string;
  kind: "TURN_IN" | "OFFER" | "PROGRESS";
}
type QuestCharacter = Pick<CharacterView, "quests" | "completedQuestIds">;

const OFFER_RANK = { GROUP: 1, ADVENTURE: 2 } as const;
/** All work at this contact, actionable first; offers ordinary, Group, then Adventure, each in authored order. */
export function npcQuestEntries(npcId: string, character: QuestCharacter): NpcQuestEntry[] {
  const active = new Map(character.quests.map(progress => [progress.questId, progress]));
  const activeIds = new Set(active.keys()), completed = new Set(character.completedQuestIds);
  const turnIns: NpcQuestEntry[] = [], offers: NpcQuestEntry[] = [], progress: NpcQuestEntry[] = [];
  for (const quest of CONTENT.questList) {
    if (completed.has(quest.id)) continue;
    const current = active.get(quest.id);
    if (current?.ready && quest.turnIn === npcId) turnIns.push({ questId: quest.id, kind: "TURN_IN" });
    else if (quest.giver === npcId && available(quest.id, completed, activeIds)) offers.push({ questId: quest.id, kind: "OFFER" });
    else if (current && (quest.giver === npcId || quest.turnIn === npcId)) progress.push({ questId: quest.id, kind: "PROGRESS" });
  }
  const rank = ({ questId }: NpcQuestEntry) => { const tag = questOf(questId).tag; return tag ? OFFER_RANK[tag] : 0; };
  return [...turnIns, ...offers.sort((a, b) => rank(a) - rank(b)), ...progress];
}

export interface Topic { questId: string; id: string; ask: string; line: string; step: boolean; then?: Topic[] }
const progressMet = (progress: CharacterView["quests"][number], id: string) =>
  progress.objectives.some(state => state.id === id && state.current >= state.required);
const afterMet = (progress: CharacterView["quests"][number], after: string | readonly string[] | undefined) =>
  after === undefined || (typeof after === "string" ? [after] : after).every(id => progressMet(progress, id));
/** Any of `until` met: a hint the captain no longer needs. */
const untilMet = (progress: CharacterView["quests"][number], until: string | readonly string[] | undefined) =>
  until !== undefined && (typeof until === "string" ? [until] : until).some(id => progressMet(progress, id));
/** The TALK steps `quest` places in its topics' branches, said there and not on the person's top lines. */
function placedSteps(quest: Quest): Set<string> {
  const placed = new Set<string>();
  const walk = (replies: readonly QuestReply[] | undefined) => {
    for (const reply of replies ?? []) if ("step" in reply) placed.add(reply.step); else walk(reply.then);
  };
  for (const topic of quest.topics ?? []) walk(topic.then);
  return placed;
}
/** A branch's follow-ups the captain can say now (all of them once the quest is turned in), each with its own. */
function branch(quest: Quest, replies: readonly QuestReply[], progress: CharacterView["quests"][number] | undefined, parent: string): Topic[] {
  return replies.flatMap((reply, index): Topic[] => {
    if ("step" in reply) {
      const o = quest.objectives.find(objective => objective.id === reply.step);
      return o && progress && afterMet(progress, o.after) && !progressMet(progress, o.id)
        ? [{ questId: quest.id, id: o.id, ask: o.ask!, line: o.line!, step: true }] : [];
    }
    if (progress && (!afterMet(progress, reply.after) || untilMet(progress, reply.until))) return [];
    const id = `${parent}/${index}`;
    return [{ questId: quest.id, id, ask: reply.ask, line: reply.line, step: false, ...followUps(quest, reply.then, progress, id) }];
  });
}
/** A line's branch, or nothing when none of its follow-ups is left to say: it then reads as a plain line. */
function followUps(quest: Quest, replies: readonly QuestReply[] | undefined, progress: CharacterView["quests"][number] | undefined, parent: string): { then?: Topic[] } {
  const then = replies ? branch(quest, replies, progress, parent) : [];
  return then.length ? { then } : {};
}
const topicOf = (quest: Quest, t: QuestTopic, progress: CharacterView["quests"][number] | undefined): Topic =>
  ({ questId: quest.id, id: t.id, ask: t.ask, line: t.line, step: false, ...followUps(quest, t.then, progress, t.id) });
/**
 * What the captain can say to `npcId` now, in quest order: each quest underway's TALK steps to them that no branch
 * holds and are not yet said, and its topics with them, once every objective each comes `after` is met and, for a
 * topic, until any of its `until` objectives is; and the topics a quest turned in leaves for good.
 */
export function npcTopics(npcId: string, character: QuestCharacter): Topic[] {
  const topics: Topic[] = [], completed = new Set(character.completedQuestIds);
  for (const quest of CONTENT.questList) {
    const progress = character.quests.find(entry => entry.questId === quest.id);
    if (progress) {
      const placed = placedSteps(quest);
      for (const o of quest.objectives) if (o.kind === "TALK" && o.target === npcId && !placed.has(o.id) && afterMet(progress, o.after) && !progressMet(progress, o.id))
        topics.push({ questId: quest.id, id: o.id, ask: o.ask!, line: o.line!, step: true });
      for (const t of quest.topics ?? []) if (t.npc === npcId && !t.done && afterMet(progress, t.after) && !untilMet(progress, t.until))
        topics.push(topicOf(quest, t, progress));
    } else if (completed.has(quest.id)) {
      for (const t of quest.topics ?? []) if (t.npc === npcId && t.done) topics.push(topicOf(quest, t, undefined));
    }
  }
  return topics;
}

/**
 * What `target` (a zone interactable) shows the captain now, by what they know: before a quest they could take, its
 * `before` look; while it is underway, the last of its looks whose `after` is met, else its `underway` look, else its
 * `before` look; of a quest turned in, nothing (types.ts QuestLook).
 */
export function lookAt(target: string, character: QuestCharacter): { quest: Quest; look: QuestLook } | null {
  const completed = new Set(character.completedQuestIds), active = new Set(character.quests.map(({ questId }) => questId));
  for (const quest of CONTENT.questList) {
    if (!quest.looks || completed.has(quest.id)) continue;
    const progress = character.quests.find(entry => entry.questId === quest.id);
    if (!progress && !available(quest.id, completed, active)) continue;
    const here = quest.looks.filter(look => look.target === target);
    const learned = progress && (here.filter(look => look.after !== undefined && afterMet(progress, look.after)).at(-1)
      ?? here.find(look => look.underway));
    const look = learned || here.find(look => look.before);
    if (look) return { quest, look };
  }
  return null;
}

export type ConversationPage = NpcQuestEntry | { kind: "SHOP"; vendorId: string };
/** Everything `npcId` offers the captain past talk, in menu order: quests to hand in, to take, underway, then their shop. */
export function conversationPages(npcId: string, character: QuestCharacter): ConversationPage[] {
  const vendor = CONTENT.npcs[npcId]?.vendor;
  return [...npcQuestEntries(npcId, character), ...vendor ? [{ kind: "SHOP" as const, vendorId: vendor }] : []];
}
/** A quest's line still to be said among `topics`, or down a branch of them. */
const stepWaiting = (topics: readonly Topic[]): boolean => topics.some(topic => topic.step || !!topic.then && stepWaiting(topic.then));

export function openingPage(npcId: string, character: QuestCharacter): ConversationPage | null {
  const pages = conversationPages(npcId, character), topics = npcTopics(npcId, character);
  if (stepWaiting(topics)) return null;
  return pages.find(page => page.kind === "TURN_IN" || page.kind === "OFFER") ?? (pages.length === 1 && !topics.length ? pages[0]! : null);
}
/** A person who offers this captain their shop alone opens it straight away. */
export const shopOnly = (npcId: string, character: QuestCharacter) => openingPage(npcId, character)?.kind === "SHOP";
/**
 * The active quests destroying `itemId` abandons: those whose giver handed it over as
 * cargo. The server abandons them; the destroy question names them.
 */
export function abandonedByDestroying(itemId: string, active: Iterable<string>): string[] {
  return [...active].filter((id) => CONTENT.quests[id]?.cargo?.some(({ item }) => item === itemId));
}
/**
 * The GET objectives of quest `questId` that an item's destruction pulls back: those for `itemId` that counted more than
 * the `carried` units left (`done` reads an objective's count), each with the count it falls back to.
 */
export function refound(questId: string, itemId: string, done: (objectiveId: string) => number, carried: number): { id: string; count: number }[] {
  return (CONTENT.quests[questId]?.objectives ?? [])
    .filter(objective => objective.kind === "GET" && objective.target === itemId && done(objective.id) > carried)
    .map(({ id }) => ({ id, count: carried }));
}
/**
 * What abandoning `questId` takes from the captain, with `others` the quests still active after it: its cargo up to
 * the quantity handed over, and every quest item it asks for that no other active quest still wants (`quantity` null:
 * all carried). The server takes them; the abandon question names them.
 */
export function takenByAbandoning(questId: string, others: Iterable<string>): { item: string; quantity: number | null }[] {
  const quest = CONTENT.quests[questId];
  if (!quest) return [];
  const stillWanted = new Set([...others].flatMap(id => (CONTENT.quests[id]?.objectives ?? [])
    .filter(({ kind }) => kind === "GET").map(({ target }) => target)));
  return [
    ...quest.objectives.filter(objective => objective.kind === "GET" && !stillWanted.has(objective.target))
      .map(({ target }) => ({ item: target, quantity: null })),
    ...(quest.cargo ?? []).map(({ item, quantity }) => ({ item, quantity })),
  ];
}
/**
 * How many of quest item `itemId` its shelf sells the captain now: what an open objective buying it there still wants
 * beyond the `carried` ones. A shelf shows a quest item only to a captain it would sell one to.
 */
export function toBuy(itemId: string, quests: CharacterView["quests"], carried: number): number {
  let need = 0;
  for (const progress of quests) {
    const quest = CONTENT.quests[progress.questId];
    if (!quest) continue;
    const counts = Object.fromEntries(progress.objectives.map(({ id, current }) => [id, current]));
    for (const objective of quest.objectives)
      if (objective.kind === "GET" && objective.target === itemId && objective.source?.kind === "VENDOR" && objectiveOpen(quest, objective, counts))
        need = Math.max(need, objective.count - carried);
  }
  return need;
}
/**
 * A shard reports what happened and where; acquisition events may omit a place because GET accepts every source.
 */
export interface QuestEvent { kind: Objective["kind"]; target: string; place?: Objective["place"]; activity?: QuestActivity; gate?: number; count?: number }
/**
 * Matching universal action and target, with ordered destinations counting only their next place.
 * A named ground enemy also counts for its family's DEFEAT objectives.
 */
export function objectiveCounts(objective: Objective, event: QuestEvent, done = 0): boolean {
  if (objective.kind !== event.kind || objective.activity !== event.activity) return false;
  if (objective.sequence) return objective.sequence[done] === event.target;
  if (objective.kind !== "GET" && event.place && (event.place.kind !== objective.place.kind
    || (event.place.kind === "GROUND" && objective.place.kind === "GROUND" && event.place.zone !== objective.place.zone))) return false;
  if (objective.target === event.target) return true;
  if (objective.kind !== "DEFEAT") return false;
  return CONTENT.enemies[event.target]?.family === objective.target;
}
/** Whether shutting down `enemyId` serves `objective`: the enemy (or its family) to defeat, or one its item drops from. */
export function wantsEnemy(objective: Objective, enemyId: string): boolean {
  const enemies = objective.kind === "GET" && objective.source?.kind === "DROP" ? objective.source.enemies
    : objective.kind === "DEFEAT" ? [objective.target] : [];
  return enemies.includes(enemyId) || enemies.includes(CONTENT.enemies[enemyId]?.family ?? "");
}
/**
 * Whether breaking `rock` serves `objective`: a quest item its rocks give (`source` ROCK) where the objective's place
 * gathers from the rock's field.
 */
export function wantsRock(objective: Objective, rock: Pick<Mineable, "ore" | "sourceId">): boolean {
  const source = objective.kind === "GET" ? objective.source : undefined;
  return source?.kind === "ROCK" && source.ore === rock.ore && objective.place.kind === "SPACE" && !!SOL.waypoints.get(objective.place.target)?.activities
    .some(activity => activity.kind === "GATHERING" && "fieldId" in activity && activity.fieldId === rock.sourceId);
}
/** Whether an objective is met in space, at the helm. */
export const inSpace = (objective: Objective) => objective.place.kind === "SPACE";
function objectiveMet(quest: Quest, objectiveId: string, progress: Readonly<Record<string, number>>): boolean {
  for (const objective of quest.objectives) {
    if (objective.id === objectiveId) return (progress[objectiveId] ?? 0) >= objective.count;
  }
  return false;
}
/** Whether an objective may count yet: every objective it comes `after` is met. */
export function objectiveOpen(quest: Quest, objective: Objective, progress: Readonly<Record<string, number>>): boolean {
  if (!objective.after) return true;
  if (typeof objective.after === "string") return objectiveMet(quest, objective.after, progress);
  for (const before of objective.after) if (!objectiveMet(quest, before, progress)) return false;
  return true;
}
/** Every objective met. */
export function questComplete(questId: string, progress: Readonly<Record<string, number>>): boolean {
  return questOf(questId).objectives.every(({ id, count }) => (progress[id] ?? 0) >= count);
}
/** The interactables a captain has done a quest's work on: a USE objective met, in a quest underway or one completed. */
export function doneObjects(character: Pick<CharacterView, "quests" | "completedQuestIds">): Set<string> {
  const done = new Set<string>();
  for (const questId of character.completedQuestIds)
    for (const objective of CONTENT.quests[questId]?.objectives ?? []) if (objective.kind === "USE") done.add(objective.target);
  for (const progress of character.quests)
    for (const objective of CONTENT.quests[progress.questId]?.objectives ?? []) {
      const state = progress.objectives.find(({ id }) => id === objective.id);
      if (objective.kind === "USE" && state && state.current >= state.required) done.add(objective.target);
    }
  return done;
}
/** The channel bar's word for working thing `objectId`: an open USE step's own `verb`, else the thing's (`thingVerb`). */
export function workVerb(objectId: string, thingVerb: string, character: Pick<CharacterView, "quests">): string {
  for (const entry of character.quests) {
    const quest = CONTENT.quests[entry.questId];
    if (!quest) continue;
    const progress = Object.fromEntries(entry.objectives.map(({ id, current }) => [id, current]));
    const step = quest.objectives.find(objective => objective.kind === "USE" && objective.target === objectId && objective.verb
      && (progress[objective.id] ?? 0) < objective.count && objectiveOpen(quest, objective, progress));
    if (step) return step.verb!;
  }
  return thingVerb;
}
/**
 * Whether `change` shows for this captain: once its quest is turned in, or with `after`, once those steps are met
 * while it is underway. Abandoning the quest drops its progress, and the change with it.
 */
export function worldChangeShown(change: ZoneWorldChange, character: Pick<CharacterView, "quests" | "completedQuestIds">): boolean {
  if (character.completedQuestIds.includes(change.quest)) return true;
  const progress = change.after === undefined ? undefined : character.quests.find(({ questId }) => questId === change.quest);
  if (!progress) return false;
  const steps = typeof change.after === "string" ? [change.after] : change.after!;
  return steps.every(id => progress.objectives.some(step => step.id === id && step.current >= step.required));
}
/** A turn-in's choose-one options: inventory items, permanent unlocks, then optional credits. */
export type RewardOption = { item: string } | { unlock: { kind: UnlockKind; id: string } } | { credits: number };
export function rewardOptions(questId: string): RewardOption[] {
  const { choice, choiceUnlocks, choiceCredits } = questOf(questId).rewards;
  return [...(choice ?? []).map((item) => ({ item })), ...(choiceUnlocks ?? []).map(unlock => ({ unlock })),
    ...(choiceCredits ? [{ credits: choiceCredits }] : [])];
}
/** Whether `choice` may be taken at turn-in: one of the quest's options by index, or none when it offers none. */
export function validChoice(questId: string, choice: number | null): boolean {
  const options = rewardOptions(questId);
  return options.length ? choice !== null && Number.isInteger(choice) && choice >= 0 && choice < options.length : choice === null;
}

/** What handing a quest in takes and gives, apart from its fixed credits and XP (which the quest's `rewards` state). */
export interface TurnIn {
  /** Quest items the objectives collected, taken back at turn-in. */
  collected: Objective[];
  /** Items for the bags: the fixed rewards and the chosen one. */
  items: { item: string; quantity: number }[];
  /** Credits beyond the fixed ones: a chosen credit option. */
  credits: number;
  unlocks: { kind: UnlockKind; id: string }[];
  /** Stocked ship upgrades already unlocked, refunded at full shelf price. */
  refunded: { kind: UnlockKind; id: string; credits: number }[];
}
/**
 * Credits refunded for a quest unlock the captain already holds: stocked ship upgrades refund their full shelf price;
 * quest-exclusive unlocks pay nothing extra.
 */
export function unlockRefund(option: { kind: UnlockKind; id: string }, unlocks?: Readonly<Record<UnlockKind, ReadonlySet<string>>>): number {
  if (option.kind !== "UPGRADE" || !unlocks?.UPGRADE.has(option.id)) return 0;
  const item = itemOfUnlock("UPGRADE", option.id);
  return item ? (itemPrice(item.id) ?? 0) : 0;
}
/**
 * The turn-in's outcome for reward `choice`. Throws CHOICE_REQUIRED or INVALID when the choice is not one the quest
 * offers; the server and the client's guess both apply this.
 */
export function turnInOf(questId: string, choice: number | null, unlocks?: Readonly<Record<UnlockKind, ReadonlySet<string>>>): TurnIn {
  const quest = questOf(questId), options = rewardOptions(questId);
  if (choice === null && options.length) throw new Error("CHOICE_REQUIRED");
  if (!validChoice(questId, choice)) throw new Error("INVALID");
  const collected = quest.objectives.filter(({ kind }) => kind === "GET");
  const picked = choice === null ? null : options[choice]!;
  const credits = picked && "credits" in picked ? picked.credits : 0;
  const offered: { kind: UnlockKind; id: string }[] = [...quest.rewards.unlocks ?? []];
  if (picked && "unlock" in picked) offered.push(picked.unlock);
  const granted: { kind: UnlockKind; id: string }[] = [];
  const refunded: { kind: UnlockKind; id: string; credits: number }[] = [];
  for (const option of offered) {
    if (unlocks?.[option.kind].has(option.id)) {
      const amount = unlockRefund(option, unlocks);
      if (amount > 0) refunded.push({ ...option, credits: amount });
    } else granted.push(option);
  }
  const items = [...(quest.rewards.items ?? []), ...(picked && "item" in picked ? [{ item: picked.item, quantity: 1 }] : [])];
  return { collected, items, credits, unlocks: granted, refunded };
}

/**
 * Where in Sol a space objective is met: its canonical waypoint, an ordered GO's next gate, or a RACE's activation beacon.
 */
export function spaceAnchor(objective: Objective, done = 0): SpaceVec3 | null {
  if (!inSpace(objective)) return null;
  if (objective.activity === "RACE") {
    for (const waypoint of SOL.waypoints.values()) for (const activity of waypoint.activities)
      if (activity.kind === "RACE" && activity.raceId === objective.place.target) return activity.position;
    return null;
  }
  if (objective.sequence) {
    const gates = courseGates(objective.place.target);
    return gates?.[Math.min(done, gates.length - 1)]?.position ?? null;
  }
  return SOL.waypoints.get(objective.place.target)?.position ?? null;
}
