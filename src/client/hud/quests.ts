// NPC quest dialogs, the quest log, and the tracker.
import { CONTENT, type Quest, type UnlockKind } from "../../shared/content";
import type { CharacterView, CommandResult, QuestProgress, Stack } from "../../shared/protocol";
import { abandonedByDestroying, available, conversationPages, npcTopics, openingPage, questComplete, refound, rewardOptions, shareable, takenByAbandoning, turnInOf, type ConversationPage, type NpcQuestEntry, type Topic } from "../../shared/quests";
import { countItem, takeStack } from "../../shared/loadout";
import { QUEST_LOG_LIMIT } from "../../shared/rules";
import { artVersion } from "./art";
import { fillSlot } from "./bags";
import { replayLoadout, withItems, withoutItem } from "./gear";
import { h, rectIn, setHidden, setText } from "./dom";
import type { DialogWindow } from "./state";
import { inspectable, itemKind, itemTone, type Tip, unlockTip } from "./tooltip";
import { markElement, markSvg, type MarkName } from "./marks";
import { symbolFor } from "./symbols";
import { value } from "./value";
import { objectiveProgressMet, objectiveProgressOpen } from "../../shared/quest-guidance";
import { objectiveFeedback } from "../../shared/objective-feedback";
import { isQuestWatched, setQuestWatched, watchedQuests } from "./quest-watch";
import { conversationFrame, type Speaker } from "./conversation";
import { levelTone } from "./units";
import { windowFrame, type WindowFrame } from "./window-frame";
import { itemOfUnlock, unlockName } from "../../shared/unlocks";
import { copyTable, say, template } from "../../shared/copy";
import { QUEST_GUIDANCE } from "../../shared/quest-guidance";
import { ABILITY_ACTIONS, keyHint, UNBOUND } from "../input/bindings";

const QUEST_TEXT = copyTable("quest log", "control", {
  CHOOSE_ONE: "Choose one",
  /** An empty log's one line. */
  NONE: "No quests currently.",
  LEVEL: template((level: number) => `Level ${level}`, [5]),
  ABANDON: "Abandon",
  SHARE: "Share",
  TRACK: "Track",
  UNTRACK: "Untrack",

  PARTY_COUNT: template((count: number) => `[${count}]`, [2]),
  PARTY_ON: "Party members on this quest",
  /** A quest's tag, its mark's tooltip: the tag's name and what it asks. */
  ADVENTURE: "Adventure",
  ADVENTURE_TIP: "Find its steps by asking people and looking around",
  GROUP: "Group",
  GROUP_TIP: "Best done with a party",

  BROWSE: "Let me see what you have.",
  /** A quest page's way back to the person's menu. */
  BACK: "Back",
});

/** A tag's mark: an adventure's magnifying glass, and for a Group quest the party's own mark. */
const TAG_MARK = { ADVENTURE: "adventure", GROUP: "social" } as const satisfies Record<NonNullable<Quest["tag"]>, MarkName>;

function questLevel(quest: Quest, captainLevel: number, handlers: Pick<QuestHandlers, "detail">, bare = false) {
  const level = h("span.quest-level.level", { "data-tone": levelTone(captainLevel, quest.level) },
    bare ? h("span.quest-level-number", null, String(quest.level)) : say(QUEST_TEXT, "LEVEL", quest.level));
  if (!quest.tag) return level;
  const mark = h("span.quest-tag", { role: "img", "aria-label": QUEST_TEXT[quest.tag] }, markElement(TAG_MARK[quest.tag]));
  const tip: Tip = { art: null, title: QUEST_TEXT[quest.tag], tone: "common", lines: [{ text: QUEST_TEXT[`${quest.tag}_TIP`] }] };
  inspectable(mark, () => handlers.detail(mark, tip), () => handlers.detail(null, null));
  level.prepend(mark);
  return level;
}
/** A quest's heading in a conversation: its name, and at the row's end its tag and level. */
function setQuestHeading(title: HTMLElement, quest: Quest, captainLevel: number, handlers: Pick<QuestHandlers, "detail">) {
  title.replaceChildren(h("span.quest-title", null, quest.name), questLevel(quest, captainLevel, handlers));
}

export interface ObjectiveUpdate {
  questId: string;
  id: string;
  feedback: string;
  current: number;
  required: number;
}

/**
 * Live increases only: restored quests, newly accepted work, unchanged counts and reversals are silent. An adventure's
 * discovery reports as it is found, though its step has already left the tracker by then (`openSteps`).
 */
export function objectiveUpdates(before: readonly QuestProgress[], after: readonly QuestProgress[]): ObjectiveUpdate[] {
  const updates: ObjectiveUpdate[] = [];
  for (const progress of after) {
    const was = before.find(previous => previous.questId === progress.questId);
    const quest = CONTENT.quests[progress.questId];
    if (!was || !quest) continue;
    for (const step of openSteps(quest, progress)) {
      for (const group of objectiveGroups(step.objectives)) {
        if (group.some(objective => !was.objectives.some(state => state.id === objective.id))) continue;
        const line = objectiveGroupLine(group, progress), old = objectiveGroupLine(group, was);
        if (line.current <= old.current) continue;
        updates.push({ questId: quest.id, id: `${quest.id}:${group[0]!.id}`, feedback: objectiveFeedback(group[0]!), current: line.current, required: line.required });
      }
    }
    for (const objective of quest.objectives) {
      if (!objective.hidden || !was.objectives.some(state => state.id === objective.id)) continue;
      if (!objectiveProgressMet(progress, objective.id) || objectiveProgressMet(was, objective.id)) continue;
      updates.push({ questId: quest.id, id: `${quest.id}:${objective.id}`, feedback: objectiveFeedback(objective), current: objective.count, required: objective.count });
    }
  }
  return updates;
}

function samePrerequisites(left: Quest["objectives"][number]["after"], right: Quest["objectives"][number]["after"]): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (typeof left === "string") return typeof right !== "string" && right.length === 1 && right[0] === left;
  if (typeof right === "string") return left.length === 1 && left[0] === right;
  if (left.length !== right.length) return false;
  for (const id of left) if (!right.includes(id)) return false;
  return true;
}

/** Matching objectives in the same phase share a display count but retain separate saved identities. */
function objectiveGroups(objectives: Quest["objectives"]): Quest["objectives"][] {
  const groups: Quest["objectives"][number][][] = [];
  for (const objective of objectives) {
    const group = groups.find(([first]) => first!.label === objective.label && objectiveFeedback(first!) === objectiveFeedback(objective) &&
      first!.kind === objective.kind && samePrerequisites(first!.after, objective.after));
    if (group) group.push(objective);
    else groups.push([objective]);
  }
  return groups;
}

function objectiveGroupLine(objectives: Quest["objectives"], progress: QuestProgress | undefined) {
  let current = 0, required = 0;
  for (const objective of objectives) {
    const state = progress?.objectives.find(state => state.id === objective.id);
    const count = state?.required ?? objective.count;
    current += Math.min(state?.current ?? 0, count);
    required += count;
  }
  const label = objectives[0]!.label;
  return { text: required > 1 ? `${label}: ${current}/${required}` : label, done: current >= required, current, required };
}

/**
 * Return unlocked steps in authored order, including completed steps. Objectives with the same `after`
 * form a step; all prerequisites must be met to unlock it, and all its objectives must be met to finish it. A hidden
 * step shows only once revealed and while still unfound; found, the journal keeps it (types.ts Objective `hidden`).
 */
function openSteps(quest: Quest, progress: QuestProgress | undefined): { objectives: Quest["objectives"]; done: boolean }[] {
  const steps: { objectives: Quest["objectives"][number][]; done: boolean }[] = [];
  for (const objective of quest.objectives) {
    if (progress ? !objectiveProgressOpen(progress, objective) : objective.after?.length) continue;
    if (objective.hidden && (!progress || objectiveProgressMet(progress, objective.id) || objective.revealedBy === undefined
      || !(typeof objective.revealedBy === "string" ? [objective.revealedBy] : objective.revealedBy).every(id => objectiveProgressMet(progress, id)))) continue;
    // A revealed discovery is a step of its own, never sharing one with work it is unordered against.
    let step: typeof steps[number] | undefined;
    if (!objective.hidden) for (const candidate of steps) {
      if (!candidate.objectives[0]!.hidden && samePrerequisites(candidate.objectives[0]!.after, objective.after)) { step = candidate; break; }
    }
    const done = progress ? objectiveProgressMet(progress, objective.id) : false;
    if (step) { step.objectives.push(objective); step.done &&= done; }
    else steps.push({ objectives: [objective], done });
  }
  return steps;
}

/**
 * Show objectives from unlocked, incomplete steps, retaining completed objectives within each step.
 * Once ready, show the turn-in NPC instead. Travel guidance uses markers, not tracker lines.
 */
export function questLines(progress: QuestProgress): { text: string; done: boolean }[] {
  const quest = CONTENT.quests[progress.questId];
  if (!quest) return [];
  if (progress.ready) {
    const who = CONTENT.npcs[quest.turnIn]?.name ?? "the quest contact";
    return [{ text: say(QUEST_GUIDANCE, "TURN_IN", quest.giver === quest.turnIn, who), done: false }];
  }
  return openSteps(quest, progress).filter((step) => !step.done)
    .flatMap((step) => objectiveGroups(step.objectives).map(group => {
      const { text, done } = objectiveGroupLine(group, progress);
      return { text, done };
    }));
}

/**
 * The character with `questId` accepted as the server accepts it: no work done yet (ready only if the quest asks for
 * none), a found offer's item spent and the giver's cargo in the bags. The server's refusal reason when the shared rules
 * refuse it: QUEST_UNAVAILABLE (not offered, or no starter item), QUEST_LOG_FULL, BAGS_FULL.
 */
export function withQuestAccepted(character: CharacterView, questId: string): CharacterView | string {
  const quest = CONTENT.quests[questId];
  if (!quest || !available(questId, new Set(character.completedQuestIds), new Set(character.quests.map(progress => progress.questId)))) return "QUEST_UNAVAILABLE";
  if (quest.starter && countItem({ containers: [character.slots] }, quest.starter.item) < 1) return "QUEST_UNAVAILABLE";
  if (character.quests.length >= QUEST_LOG_LIMIT) return "QUEST_LOG_FULL";
  let next = character;
  if (quest.starter) next = withoutItem(next, quest.starter.item, 1);
  if (quest.cargo) {
    const given = withItems(next, quest.cargo);
    if (given === "BAGS_FULL") return given;
    next = given ?? next;
  }
  const objectives = quest.objectives.map(({ id, count }) => ({ id, current: 0, required: count }));
  return { ...next, quests: [...next.quests, { questId, objectives, ready: objectives.every(({ current, required }) => current >= required) }] };
}

function unlockSets(character: Pick<CharacterView, "unlocks">): Record<UnlockKind, Set<string>> {
  return {
    HULL: new Set(character.unlocks.HULL),
    UPGRADE: new Set(character.unlocks.UPGRADE),
    ROOM: new Set(character.unlocks.ROOM),
    DECOR: new Set(character.unlocks.DECOR),
    MOOD: new Set(character.unlocks.MOOD),
  };
}

/**
 * The character with `questId` handed in as the server hands it in (shared `turnInOf`): out of the log and among the
 * completed, its quest items and cargo taken, the reward items in the bags and the credits paid. XP, level and permanent
 * unlocks are the server's to give. The server's refusal reason when the shared rules refuse it: QUEST_UNAVAILABLE (not
 * underway), OBJECTIVE_INCOMPLETE, CHOICE_REQUIRED or INVALID (the reward choice), BAGS_FULL (the rewards don't fit).
 */
export function withQuestCompleted(character: CharacterView, questId: string, choice: number | null): CharacterView | string {
  const quest = CONTENT.quests[questId], progress = character.quests.find(entry => entry.questId === questId);
  if (!quest || !progress) return "QUEST_UNAVAILABLE";
  if (!progress.ready) return "OBJECTIVE_INCOMPLETE";
  let turnedIn;
  try {
    turnedIn = turnInOf(questId, choice, unlockSets(character));
  } catch (error) {
    return error instanceof Error ? error.message : "INVALID";
  }
  const held = (next: CharacterView, item: string) => countItem({ containers: [next.slots] }, item);
  const { collected, items, credits, refunded } = turnedIn;
  if (collected.some(({ target, count }) => held(character, target) < count)) return "OBJECTIVE_INCOMPLETE";
  let next = character;
  // Hand-ins free their slots before the rewards are placed.
  for (const { target, count } of collected) next = withoutItem(next, target, count);
  for (const { item, quantity } of quest.cargo ?? []) next = withoutItem(next, item, Math.min(quantity, held(next, item)));
  const given = items.length ? withItems(next, items) : next;
  if (given === "BAGS_FULL") return given;
  next = given ?? next;
  const refundCredits = refunded.reduce((sum, entry) => sum + entry.credits, 0);
  return {
    ...next,
    credits: next.credits + quest.rewards.credits + credits + refundCredits,
    quests: next.quests.filter(entry => entry.questId !== questId),
    completedQuestIds: next.completedQuestIds.includes(questId) ? next.completedQuestIds : [...next.completedQuestIds, questId],
  };
}

/** The character with `questId` abandoned as the server does: out of the log, its cargo and items only it wanted taken from the bags. */
export function withQuestAbandoned(character: CharacterView, questId: string): CharacterView {
  if (!character.quests.some(progress => progress.questId === questId)) return character;
  const quests = character.quests.filter(progress => progress.questId !== questId);
  let next: CharacterView = { ...character, quests };
  for (const { item, quantity } of takenByAbandoning(questId, quests.map(progress => progress.questId)))
    next = withoutItem(next, item, Math.min(quantity ?? Infinity, countItem({ containers: [next.slots] }, item)));
  return next;
}

/**
 * The character with bag stack `instanceId` destroyed as the server does (shared `takeStack`): the stack gone, and for a
 * quest item the quests whose giver handed it over abandoned and the objectives that counted it pulled back to what is
 * still carried (shared `refound`). Unchanged when the stack is not there.
 */
export function withItemDestroyed(character: CharacterView, instanceId: string): CharacterView {
  let itemId = "";
  const taken = replayLoadout(character, loadout => { itemId = takeStack(loadout, instanceId).itemId; });
  if (!taken) return character;
  if (CONTENT.items[itemId]?.kind !== "QUEST") return taken;
  let next = taken;
  for (const questId of abandonedByDestroying(itemId, next.quests.map(progress => progress.questId))) next = withQuestAbandoned(next, questId);
  const carried = countItem({ containers: [next.slots] }, itemId);
  return { ...next, quests: next.quests.map(progress => {
    const counts = (id: string) => progress.objectives.find(objective => objective.id === id)?.current ?? 0;
    const pulled = refound(progress.questId, itemId, counts, carried);
    if (!pulled.length) return progress;
    const objectives = progress.objectives.map(objective => pulled.find(({ id }) => id === objective.id) ? { ...objective, current: carried } : objective);
    return { ...progress, objectives, ready: questComplete(progress.questId, Object.fromEntries(objectives.map(({ id, current }) => [id, current]))) };
  }) };
}

/** The character with TALK step `objectiveId` of `questId` said, as the server counts it (`talked`): met, once. */
export function withQuestTalked(character: CharacterView, questId: string, objectiveId: string): CharacterView {
  return { ...character, quests: character.quests.map(progress => {
    if (progress.questId !== questId) return progress;
    const objectives = progress.objectives.map(state => state.id === objectiveId ? { ...state, current: state.required } : state);
    return { ...progress, objectives, ready: objectives.every(({ current, required }) => current >= required) };
  }) };
}

interface QuestHandlers {
  accept(questId: string): number;
  complete(questId: string, choice: number | null): number;
  abandon(questId: string): void;
  /** Offers the quest to the party members near (the server answers each in chat). */
  share(questId: string): void;
  hover(element: HTMLElement | null, stack: Stack | null): void;
  /** Show a non-item reward tooltip on `element`; null hides it. */
  detail(element: HTMLElement | null, tip: Tip | null): void;
  /** Report a locally detected missing reward choice through the server-refusal UI. */
  refuse(reason: "CHOICE_REQUIRED"): void;
  /** Says a quest's TALK step to the person the conversation is with. */
  say(questId: string, objectiveId: string): void;
  /** Opens the shop of the person the conversation is with, in its place. */
  shop(): void;
  closeDialog(): void;
  closeLog(): void;
  watchChanged?(): void;
}

/**
 * Item row with an icon, rarity-coloured name and optional type line.
 */
export function itemRow(tag: string, icon: HTMLElement | null, name: string | HTMLElement, tone: string | null, line?: string): HTMLElement {
  return h(tag, null, icon,
    h("span.reward-text", null, h("span.name", tone ? { "data-tone": tone } : null, name), line ? h("span.reward-line", null, line) : null));
}

/**
 * Shared reward display for offers, turn-ins and the log: XP and credits as text, other rewards
 * as item rows, including fixed rewards and choices. Full tooltips appear on hover or focus.
 */
function rewardsSection(quest: Quest, handlers: Pick<QuestHandlers, "hover" | "detail">,
  choice: { selected: number | null; choose?: (index: number) => void },
  character: Pick<CharacterView, "level">): QuestSection {
  const row = (icon: HTMLElement, name: string | HTMLElement, tone: string | null, line: string, show: (element: HTMLElement | null) => void) => {
    const element = itemRow("div.reward", icon, name, tone, line);
    inspectable(element, () => show(element), () => show(null));
    return element;
  };
  const item = (itemId: string, count: number) => {
    const stack: Stack = { instanceId: itemId, itemId, count };
    const definition = CONTENT.items[itemId];
    const icon = h("span.slot");
    fillSlot(icon, stack, definition);
    const name = definition?.name ?? itemId;
    return row(icon, name, definition ? itemTone(definition) : null, itemKind(itemId),
      (element) => handlers.hover(element, element && stack));
  };
  const permanent = (option: { kind: UnlockKind; id: string }) => {
    const definition = itemOfUnlock(option.kind, option.id), name = unlockName(option.kind, option.id);
    const fullTip = unlockTip(option.kind, option.id, character.level);
    const icon = h("span.slot");
    if (definition) fillSlot(icon, { instanceId: definition.id, itemId: definition.id, count: 1 }, definition);
    const kind = option.kind === "HULL" ? CONTENT.ships[option.id]?.modelName ?? "Ship"
      : option.kind === "UPGRADE" || option.kind === "ROOM" || option.kind === "MOOD" ? (definition ? itemKind(definition.id) : option.kind)
      : definition?.kind === "DECOR" && definition.pet ? "Pet" : "Decor";
    const tip: Tip = option.kind === "UPGRADE" || option.kind === "ROOM" ? fullTip
      : { art: definition ? { kind: "item", id: definition.id } : null, title: name,
          tone: definition ? itemTone(definition) : "common",
          lines: option.kind === "HULL" ? fullTip.lines : [] };
    return row(icon, name, definition ? itemTone(definition) : null, kind,
      (element) => handlers.detail(element, element && tip));
  };
  const creditsRow = (credits: number) => {
    const coin = h("span.slot.credit-tile");
    coin.innerHTML = markSvg("credits");
    return row(coin, value(credits, "CREDITS"), null, "Credits",
      () => handlers.detail(null, null));
  };
  const fixed = [...(quest.rewards.items ?? []).map(reward => item(reward.item, reward.quantity)),
    ...(quest.rewards.unlocks ?? []).map(permanent)];
  const choices = rewardOptions(quest.id).map((option, index) => {
    let element: HTMLElement;
    if ("item" in option) element = item(option.item, 1);
    else if ("unlock" in option) element = permanent(option.unlock);
    else element = creditsRow(option.credits);
    if (choice.choose) {
      element.classList.add("choice");
      element.setAttribute("aria-checked", String(choice.selected === index));
      element.addEventListener("click", () => choice.choose!(index));
    }
    return element;
  });
  const { xp, credits } = quest.rewards;
  return { label: "Rewards", entries: [
    ...(xp || credits ? [h("div.earnings", null, xp ? value(xp, "XP") : null, credits ? value(credits, "CREDITS") : null)] : []),
    ...(fixed.length ? [h("div.reward-list", null, ...fixed)] : []),
    ...(choices.length ? [h("div.quest-reward-group", null,
      h("p.choose", null, QUEST_TEXT.CHOOSE_ONE),
      h("div.reward-list", null, ...choices))] : [])] };
}

interface QuestSection {
  label: string;
  entries: HTMLElement[];
}

/** Display headings, objectives and rewards in one scrollable view without tabs. */
class QuestSections {
  readonly root = h("div.quest-sections.quest-section-content", { "data-scroll": "" });

  set(sections: QuestSection[], reset = false) {
    const scrollTop = reset ? 0 : this.root.scrollTop;
    this.root.replaceChildren(...sections.filter(section => section.entries.length).map(section => h("section.quest-section", null,
      section.label ? h("h4.quest-section-title", null, section.label) : null, ...section.entries)));
    this.root.scrollTop = scrollTop;
  }
}

function storySection(text: string, label: string): QuestSection {
  return { label, entries: [h("p.speech", null, text)] };
}

/**
 * Finished steps stay dimmed beneath the briefing, followed by the current objectives and counts,
 * or the return destination when ready. Later steps are not yet listed.
 */
function progressSection(quest: Quest, progress: QuestProgress | undefined): QuestSection {
  const steps = openSteps(quest, progress);
  return { label: "Objectives", entries: [
    ...steps.filter(step => step.done).flatMap(step => objectiveGroups(step.objectives))
      .map(group => h("p.quest-step.past", null, objectiveGroupLine(group, progress).text)),
    ...(progress ? questLines(progress) : steps.flatMap(step => objectiveGroups(step.objectives))
      .map(group => objectiveGroupLine(group, undefined)))
      .map(line => h(`p.quest-step${line.done ? ".done" : ""}`, null, line.text))] };
}

function journalSection(quest: Quest, progress: QuestProgress): QuestSection {
  const met = quest.objectives.filter(objective => objectiveProgressMet(progress, objective.id));
  return { label: "Journal", entries: [
    ...met.map(objective => h("p.speech", null, objective.learned ?? objective.label)),
    ...questLines(progress).filter(line => !line.done).map(line => h("p.quest-step", null, line.text)),
  ] };
}

/** Two pages are the same page: the same kind, and for a quest the same quest; the menu (null) is itself. */
const samePage = (a: ConversationPage | null, b: ConversationPage | null) => a === null || b === null ? a === b
  : a.kind === b.kind && ("questId" in a ? a.questId : null) === ("questId" in b ? b.questId : null);
/** The mark a quest's menu entry wears, as its giver's over their head: to take, to report, or grey while underway. */
const ENTRY_MARK = { OFFER: "OFFER", TURN_IN: "READY", PROGRESS: "INCOMPLETE" } as const;

/** A thing's name, wherever it stands. */
const thingName = (objectId: string) => Object.values(CONTENT.zones).flatMap(zone => zone.interactables).find(({ id }) => id === objectId)?.name ?? "";
/** What a quest's look, or its USE step, shows at its thing. */
function lookLine(questId: string, id: string): string {
  const quest = CONTENT.quests[questId];
  return quest?.looks?.find(look => look.id === id)?.line ?? quest?.objectives.find(objective => objective.id === id)?.line ?? "";
}

export class DialogPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly speaker: Speaker;
  private readonly body = h("div.dialog-body");
  private readonly detail = h("div.npc-quest-detail");
  private readonly footer = h("footer.panel-foot.dialog-actions");
  private readonly questTitle = h("h3.quest-name", { "data-work": "QUEST" });
  private readonly sections = new QuestSections();
  private dialog: DialogWindow | null = null;
  private character: CharacterView | null = null;
  private pages: ConversationPage[] = [];
  /** The page shown: a quest, or in a person's conversation null for their menu. */
  private selected: ConversationPage | null = null;
  private choice: number | null = null;
  /** What the captain last said here: its answer stands in the speaker's line. */
  private said: Topic | null = null;
  /** The branch open on the menu: the ids of the lines said down into it (shared/quests.ts Topic `then`). */
  private path: string[] = [];
  /** What each numbered choice on the menu does, in order: the ability keys say the first nine (`choose`). */
  private choices: (() => void)[] = [];
  /**
   * The press in flight: kept to put the player back on that quest if the server refuses it. `landed` is the page the
   * press left the window on (null the menu), or undefined when it closed the window.
   */
  private sent: { ack: number; talk: string; npcId: string | undefined; entry: NpcQuestEntry; choice: number | null; landed: ConversationPage | null | undefined } | null = null;
  /** The quest being answered while its guess is laid over the character; the dialog advances once that shows. */
  private answered: NpcQuestEntry | null = null;
  private resetDetail = true;
  private shown = "";

  constructor(private readonly handlers: QuestHandlers) {
    const { frame, speaker } = conversationFrame({
      name: "dialog-panel", title: "Conversation", place: "row", dock: "large", close: () => handlers.closeDialog(), speaks: true, body: [this.body], foot: this.footer,
      // A quest's page or a branch backs out to the person's menu first; from the menu the conversation closes.
      back: () => { if (!this.back()) handlers.closeDialog(); },
    });
    this.frame = frame;
    this.root = frame.root;
    this.speaker = speaker!;
  }

  update(dialog: DialogWindow | null, character: CharacterView | null) {
    const fresh = !this.dialog || !dialog || dialog.talk !== this.dialog.talk || dialog.npcId !== this.dialog.npcId;
    if (fresh) {
      this.selected = null;
      this.choice = null;
      this.said = null;
      this.path = [];
      this.resetDetail = true;
      this.shown = "";
      this.handlers.hover(null, null);
      this.handlers.detail(null, null);
    }
    this.dialog = dialog;
    this.character = character;
    setHidden(this.root, !dialog || !character);
    this.pages = dialog && character
      ? dialog.step.kind === "ITEM" || dialog.step.kind === "SHARED" ? [{ questId: dialog.step.questId, kind: "OFFER" }]
        : dialog.step.kind === "CONVERSATION" ? conversationPages(dialog.npcId!, character) : []
      : [];
    if (dialog && character) {
      // A conversation opens on the first quest to answer, on the one thing offered, or on its menu (`openingPage`); a
      // quest page stays on its quest as it turns ready, and goes back to the menu once the person no longer lists it.
      const selected = this.selected;
      if (dialog.step.kind !== "CONVERSATION") this.select(this.pages[0] ?? null);
      else if (fresh) {
        // A shop the person offers alone opens in place of the conversation (server); should the two disagree, the menu.
        const opening = openingPage(dialog.npcId!, character);
        this.select(opening?.kind === "SHOP" ? null : opening);
      } else if (selected) this.select((selected.kind === "SHOP" ? undefined
        : this.pages.find(page => "questId" in page && page.questId === selected.questId)) ?? null);
    }
    if (this.advance()) return;
    this.render();
  }

  private select(page: ConversationPage | null) {
    if (samePage(page, this.selected)) return;
    this.selected = page;
    this.choice = null;
    this.resetDetail = true;
    this.handlers.hover(null, null);
    this.handlers.detail(null, null);
  }

  /**
   * Whether there is somewhere to go back to: up out of a branch on the menu, or from a quest page to the menu unless
   * the one thing the person offers is what the conversation opened on.
   */
  private get backable(): boolean {
    const dialog = this.dialog, character = this.character;
    if (!dialog || !character || dialog.step.kind !== "CONVERSATION") return false;
    if (!this.selected) return this.path.length > 0;
    return this.pages.length + npcTopics(dialog.npcId!, character).length > 1;
  }

  /** Up one level, as its Back button and Esc do: out of a branch, or from a quest to the menu; false with nowhere to go. */
  back(): boolean {
    if (!this.backable) return false;
    if (!this.selected) {
      this.path.pop();
      this.said = this.branch(this.dialog!.npcId!, this.character!).node;
    } else this.select(null);
    this.render();
    return true;
  }

  /** The branch open on the menu and the lines it offers; a line no longer offered closes the branch there. */
  private branch(npcId: string, character: CharacterView): { node: Topic | null; lines: Topic[] } {
    let lines = npcTopics(npcId, character), node: Topic | null = null, depth = 0;
    for (const id of this.path) {
      const next = lines.find(topic => topic.id === id && topic.then);
      if (!next) break;
      node = next;
      lines = next.then!;
      depth++;
    }
    this.path.length = depth;
    return { node, lines };
  }

  /**
   * A refused press returns to the quest it answered, with its reward choice, unless the player has moved on since;
   * the guess has already come off the character.
   */
  commandResult(result: CommandResult): void {
    const sent = this.sent, dialog = this.dialog;
    if (!sent || sent.ack !== result.ack) return;
    this.sent = null;
    if (result.status !== "REJECTED" || !dialog || sent.talk !== dialog.talk || sent.npcId !== dialog.npcId) return;
    if (sent.landed !== undefined && !samePage(this.selected, sent.landed)) return;
    const page = this.pages.find(candidate => samePage(candidate, sent.entry));
    if (!page) return;
    this.select(page);
    this.choice = sent.choice;
    this.render();
  }

  private advance(): boolean {
    const answered = this.answered, character = this.character, dialog = this.dialog;
    if (!answered || !character || !dialog) return false;
    const completed = character.completedQuestIds.includes(answered.questId);
    if (!completed && !(answered.kind === "OFFER" && character.quests.some(quest => quest.questId === answered.questId))) return false;
    this.answered = null;
    const opening = dialog.step.kind === "CONVERSATION" ? openingPage(dialog.npcId!, character) : null;
    if (dialog.step.kind !== "CONVERSATION" || !this.pages.length && !npcTopics(dialog.npcId!, character).length
      || opening?.kind === "PROGRESS" && opening.questId === answered.questId) {
      this.handlers.closeDialog();
      return true;
    }
    const next = completed ? this.pages.find(page => page.kind === "OFFER" && CONTENT.quests[page.questId]!.prerequisites.includes(answered.questId)) : undefined;
    this.select(next ?? (opening?.kind === "SHOP" ? null : opening));
    return false;
  }

  /** Both click and interact recheck the captured selection before sending any mutation. */
  private submit(questId: string, kind: NpcQuestEntry["kind"]) {
    const dialog = this.dialog, selected = this.selected;
    if (!dialog || !this.character || !selected || !("questId" in selected) || selected.questId !== questId || selected.kind !== kind) return;
    if (kind === "PROGRESS") return;
    if (kind === "TURN_IN" && rewardOptions(questId).length && this.choice === null) {
      this.handlers.refuse("CHOICE_REQUIRED");
      return;
    }
    // The handler lays its guess over the character at once, which redraws this panel before it returns.
    const choice = this.choice;
    this.answered = selected;
    const ack = kind === "OFFER" ? this.handlers.accept(questId) : this.handlers.complete(questId, choice);
    this.answered = null;
    if (ack > 0) this.sent = { ack, talk: dialog.talk, npcId: dialog.npcId, entry: selected, choice, landed: this.dialog ? this.selected : undefined };
  }

  private say(topic: Topic) {
    this.said = topic;
    if (topic.then) this.path.push(topic.id);
    else this.path = [];
    if (topic.step) this.handlers.say(topic.questId, topic.id);
    this.render();
  }

  /** The interact key works the quest shown: its Accept or Complete. */
  act() {
    const selected = this.selected;
    if (selected && "questId" in selected) this.submit(selected.questId, selected.kind);
  }

  private menu(npcId: string, character: CharacterView): HTMLElement {
    const { lines } = this.branch(npcId, character), said = this.said;
    this.choices = [];
    const numbered = (act: () => void) => {
      const index = this.choices.push(act) - 1, key = index < 9 ? keyHint(ABILITY_ACTIONS[index]!) : UNBOUND;
      return key === UNBOUND ? null : h("span.choice-key", null, `${key}.`);
    };
    // What was last said reads over the answer, beside the portrait (Speaker), not among the choices.
    const topics = lines.filter(topic => !(said && topic.questId === said.questId && topic.id === said.id)).map(topic => {
      const act = () => this.say(topic);
      return h("button.topic", { type: "button", onclick: act }, numbered(act), topic.ask);
    });
    const entries = this.path.length ? [] : this.pages.map(page => {
      if (page.kind === "SHOP") {
        const act = () => this.handlers.shop();
        return h("button.topic.menu-entry", { type: "button", "data-entry": "SHOP", onclick: act },
          numbered(act), h("span.menu-mark", null, markElement("credits")), h("span.quest-title", null, QUEST_TEXT.BROWSE));
      }
      const quest = CONTENT.quests[page.questId]!, act = () => { this.select(page); this.render(); };
      return h("button.topic.menu-entry", { type: "button", "data-entry": page.kind, "data-quest-id": quest.id, onclick: act },
        numbered(act), h("span.menu-mark", null, markElement(symbolFor("quest", ENTRY_MARK[page.kind]).mark)), h("span.quest-title", null, quest.name),
        questLevel(quest, character.level, this.handlers));
    });
    return h("div.topic-list.conversation-menu", { "data-scroll": "" }, ...topics, ...entries);
  }

  /** The ability key numbered `index` on the menu says that choice; false when the menu isn't showing or has none there. */
  choose(index: number): boolean {
    const dialog = this.dialog;
    if (!dialog || dialog.step.kind !== "CONVERSATION" || this.selected || this.root.hidden) return false;
    const act = this.choices[index];
    if (!act) return false;
    act();
    return true;
  }

  private render() {
    const dialog = this.dialog, character = this.character;
    if (!dialog || !character) return;
    const key = JSON.stringify([artVersion(), dialog, this.selected, this.choice, this.said, this.path, character.level, character.quests,
      character.completedQuestIds, character.unlocks.UPGRADE, character.unlocks.DECOR]);
    if (key === this.shown) return;
    this.shown = key;
    this.handlers.hover(null, null);
    this.handlers.detail(null, null);
    const conversation = dialog.step.kind === "CONVERSATION", selected = this.selected, onMenu = conversation && !selected;
    if ("itemId" in dialog && dialog.itemId) this.speaker.item(dialog.itemId);
    else if ("share" in dialog && dialog.share) this.speaker.captain(dialog.share.fromName);
    else if (dialog.step.kind === "LOOK") this.speaker.thing(dialog.step.objectId, thingName(dialog.step.objectId));
    // A person's quest is theirs by the window's name: their portrait and greeting stand over the menu alone.
    else if (onMenu) this.speaker.update(dialog.npcId!);
    else this.speaker.page(dialog.npcId!);
    if (onMenu && this.said) this.speaker.speak(this.said.line, this.said.ask);
    // A thing worked shows what the captain sees there as the window's body.
    const seen = dialog.step.kind === "LOOK" ? h("p.look-line", null, lookLine(dialog.step.questId, dialog.step.id)) : null;
    setHidden(this.body, !selected && !seen && !onMenu);
    this.footer.remove();
    this.footer.replaceChildren();
    if (!conversation && this.pages.some(page => page.kind === "OFFER"))
      this.footer.append(h("button.pill", { type: "button", onclick: () => this.handlers.closeDialog() }, "Decline"));
    if (this.backable) this.footer.append(h("button.pill.dialog-back", { type: "button", onclick: () => this.back() }, QUEST_TEXT.BACK));
    if (onMenu) {
      this.detail.replaceChildren(this.menu(dialog.npcId!, character));
    } else if (!selected || selected.kind === "SHOP") {
      this.detail.replaceChildren();
    } else {
      const quest = CONTENT.quests[selected.questId]!, kind = selected.kind;
      const choose = kind === "TURN_IN" && rewardOptions(quest.id).length
        ? (index: number) => { this.choice = index; this.render(); } : undefined;
      const progress = character.quests.find(entry => entry.questId === quest.id);
      // An adventure's offer lists no steps, since the captain learns them as they go; underway, it shows the journal.
      const steps = kind === "TURN_IN" ? null
        : quest.tag !== "ADVENTURE" ? progressSection(quest, kind === "OFFER" ? undefined : progress)
        : kind === "PROGRESS" && progress ? journalSection(quest, progress) : null;
      const sections = [
        storySection(kind === "TURN_IN" ? quest.text.complete : quest.text.offer, kind === "TURN_IN" ? "Completion" : "Briefing"),
        ...(steps ? [steps] : []),
        rewardsSection(quest, this.handlers, { selected: this.choice, choose }, character),
      ];
      this.sections.set(sections, this.resetDetail);
      this.questTitle.dataset.questId = quest.id;
      setQuestHeading(this.questTitle, quest, character.level, this.handlers);
      this.detail.replaceChildren(this.questTitle, this.sections.root);
      // A quest underway offers nothing to press: its grey mark on the menu says it is underway, so its foot is Back alone.
      if (kind !== "PROGRESS") this.footer.append(h("button.btn.primary", { type: "button",
        "aria-disabled": String(!!choose && this.choice === null),
        onclick: () => this.submit(quest.id, kind) }, kind === "OFFER" ? "Accept" : "Complete"));
    }
    if (this.footer.childElementCount) this.speaker.main.append(this.footer);
    this.body.replaceChildren(...seen ? [seen] : [], this.detail);
    this.resetDetail = false;
  }
}

/** The journal is alphabetical; tracker order belongs to the live tracker. */
const questName = (progress: QuestProgress) => CONTENT.quests[progress.questId]?.name ?? progress.questId;
function journalQuests(quests: readonly QuestProgress[]): QuestProgress[] {
  return [...quests].sort((a, b) => questName(a).localeCompare(questName(b), "en", { sensitivity: "base" }) || a.questId.localeCompare(b.questId));
}

/** A party member the log counts on a quest: another captain online, and the quests they have underway. */
export interface LogPartyMember { name: string; quests: readonly string[] }

export class QuestLog {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly list = h("nav.log-list", { "data-scroll": "" });
  private readonly well = h("div.log-well", null, this.list);
  private readonly detail = h("div.log-detail");
  private readonly sections = new QuestSections();
  private readonly abandon = h("button.pill", { type: "button", "data-abandon": "", onclick: () => this.selected && this.handlers.abandon(this.selected) }, QUEST_TEXT.ABANDON);
  private readonly share = h("button.btn", { type: "button", "data-share": "", onclick: () => this.selected && this.handlers.share(this.selected) }, QUEST_TEXT.SHARE);
  private readonly track = h("button.btn", { type: "button", "data-watch": "", onclick: () => this.selected && this.toggleWatch(this.selected) });
  private sectionQuest: string | null = null;
  private selected: string | null = null;
  private shown = "";
  private character: CharacterView | null = null;
  private party: readonly LogPartyMember[] = [];

  constructor(private readonly handlers: QuestHandlers) {
    this.frame = windowFrame({ name: "questlog-panel", title: "Quests", place: "row", dock: "large", close: () => handlers.closeLog(),
      body: [h("div.log-body", null, this.well, this.detail)], foot: [this.abandon, this.share, this.track] });
    this.root = this.frame.root;
  }
  get open() {
    return !this.root.hidden;
  }
  setOpen(open: boolean) {
    setHidden(this.root, !open);
    this.shown = "";
    if (open && this.character) this.update(this.character);
  }
  /** The other party members online (none when solo): the rows' counts and whether Share has anyone to offer to. */
  setParty(party: readonly LogPartyMember[]) {
    this.party = party;
    if (this.character) this.update(this.character);
  }
  private toggleWatch(questId: string) {
    const character = this.character;
    if (!character) return;
    setQuestWatched(character.id, questId, !isQuestWatched(character.id, questId));
    this.update(character);
    this.handlers.watchChanged?.();
  }
  update(character: CharacterView) {
    this.character = character;
    if (this.root.hidden) return;
    const quests = journalQuests(character.quests);
    if (!quests.some(q => q.questId === this.selected)) this.selected = quests[0]?.questId ?? null;
    const key = JSON.stringify([artVersion(), character.id, character.level, quests, character.unlocks.UPGRADE, character.unlocks.DECOR, this.selected,
      quests.map(q => isQuestWatched(character.id, q.questId)), this.party]);
    if (key === this.shown) return;
    this.shown = key;
    this.handlers.hover(null, null);
    this.handlers.detail(null, null);
    // An empty log has nothing to detail: its well holds only the line saying so.
    setHidden(this.detail, !quests.length);
    const rows: HTMLElement[] = [];
    for (const progress of quests) {
      const quest = CONTENT.quests[progress.questId];
      if (!quest) continue;
      const on = this.party.filter(member => member.quests.includes(quest.id)).map(member => member.name);
      const count = on.length ? h("span.log-party", null, say(QUEST_TEXT, "PARTY_COUNT", on.length)) : null;
      const level = questLevel(quest, character.level, this.handlers, true);

      if (progress.ready) level.lastElementChild!.before(h("span.log-mark", null, markElement(symbolFor("quest", "READY").mark)));
      if (count) inspectable(count, () => this.handlers.detail(count, { art: null, title: QUEST_TEXT.PARTY_ON, tone: "common",
        lines: on.map(name => ({ text: name })) }), () => this.handlers.detail(null, null));
      rows.push(h("div.log-row", { "data-quest-id": quest.id,
        "data-watched": String(isQuestWatched(character.id, quest.id)), "aria-current": String(quest.id === this.selected) },
      h("button.log-row-button.log-row-select", { type: "button", "data-quest-id": quest.id,
        onclick: (event: MouseEvent) => {
          this.selected = quest.id;
          if (event.shiftKey) this.toggleWatch(quest.id);
          else this.update(character);
        } },
      h("span.log-row-title", null, quest.name), count, level)));
    }
    // Rebuilding keeps keyboard focus on the row that had it.
    const active = document.activeElement as HTMLElement | null;
    const focused = active && this.list.contains(active) ? active.closest<HTMLElement>("[data-quest-id]")?.dataset.questId : undefined;
    const listScroll = this.list.scrollTop;
    this.list.replaceChildren(...rows.length ? rows : [h("p.empty", null, QUEST_TEXT.NONE)]);
    this.list.scrollTop = listScroll;
    if (focused) this.list.querySelector<HTMLElement>(`.log-row-select[data-quest-id="${focused}"]`)?.focus({ preventScroll: true });
    const progress = quests.find(q => q.questId === this.selected);
    const quest = progress ? CONTENT.quests[progress.questId] : undefined;
    this.abandon.disabled = this.track.disabled = !quest;
    this.share.disabled = !quest || !this.party.length || !shareable(quest.id);
    setText(this.track, quest && isQuestWatched(character.id, quest.id) ? QUEST_TEXT.UNTRACK : QUEST_TEXT.TRACK);
    if (!progress || !quest) {
      this.sectionQuest = null;
      this.detail.replaceChildren();
      return;
    }
    if (this.sectionQuest !== quest.id) this.list.querySelector('.log-row[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    // The selected row is the pane's title: it names the quest and its level, so the pane starts at the objectives.
    // An adventure keeps a journal of what the captain has learned, however they came to it, above its giver's briefing.
    this.sections.set([quest.tag === "ADVENTURE" ? journalSection(quest, progress) : progressSection(quest, progress),
      storySection(quest.text.offer, "Briefing"), rewardsSection(quest, this.handlers, { selected: null }, character)], this.sectionQuest !== quest.id);
    this.sectionQuest = quest.id;
    this.detail.replaceChildren(this.sections.root);
  }
}

/**
 * Every watched quest stays watched and guided; the tracker draws as many whole quests as its rail has room for, never
 * fewer than one, and counts the rest under them. The layout says how tall it may stand (`hudroomchange`,
 * hud/layout.ts); windows that open over the rail do not shrink it. Tried: a fixed five, which left most of a desktop's
 * rail empty under "+1 more quest".
 */
export class QuestTracker {
  readonly root = h("section.quest-tracker", { hidden: true });
  private shown = "";
  private characterId: string | null = null;
  private order: string[] = [];
  private previous = new Map<string, string>();
  private ordered: readonly QuestProgress[] = [];
  private room = Infinity;
  /** The quests drawn now. */
  private drawn = 0;

  constructor() {
    // The layout says the room again whenever the tracker stands taller than it (drawn while it was not on screen to be
    // measured): then it gives up a quest at a time, and at one quest stands as it is.
    this.root.addEventListener("hudroomchange", event => {
      const room = (event as CustomEvent<number>).detail;
      if (room !== this.room) {
        this.room = room;
        this.draw();
      } else if (this.drawn > 1 && rectIn(this.root).height > room) this.draw(this.drawn - 1);
    });
  }

  update(character: CharacterView) {
    const quests = watchedQuests(character), byId = new Map(quests.map(progress => [progress.questId, progress]));
    // The first draw follows saved acceptance order (newest first). Later, new pickups and changed overflow quests rise;
    // visible work stays put. Newest acceptance wins among simultaneous promotions.
    if (this.characterId !== character.id) {
      this.characterId = character.id;
      this.order = [];
      this.previous.clear();
    }
    const first = !this.order.length && !this.previous.size, visible = new Set(this.order.slice(0, this.drawn)), promoted: string[] = [];
    if (!first) for (const progress of quests) {
      const previous = this.previous.get(progress.questId);
      if (previous === undefined || previous !== JSON.stringify(progress) && !visible.has(progress.questId)) promoted.unshift(progress.questId);
    }
    this.order = [...promoted, ...this.order, ...quests.map(progress => progress.questId).reverse()]
      .filter((id, index, ids) => byId.has(id) && ids.indexOf(id) === index);
    const ordered = this.order.map(id => byId.get(id)!);
    this.previous = new Map(quests.map(progress => [progress.questId, JSON.stringify(progress)]));
    const key = JSON.stringify(ordered);
    if (key === this.shown) return;
    this.shown = key;
    this.ordered = ordered;
    setHidden(this.root, !quests.length);
    this.draw();
  }

  /** Draws at most `most` quests, fewer where they stand taller than the room. */
  private draw(most = Infinity) {
    const { ordered } = this;
    for (let drawn = Math.min(most, ordered.length); ; drawn--) {
      const rows = ordered.slice(0, drawn).map((progress) => h(`div.tracked${progress.ready ? ".ready" : ""}`, { "data-work": "QUEST" },
        h("div.tracker-heading", null,
          h("strong", null, CONTENT.quests[progress.questId]?.name ?? progress.questId),
          progress.ready ? h("span.tracker-ready", null, "Ready") : null),
        h("ul", null, ...questLines(progress)
          .map(line => h(`li${line.done ? ".done" : ""}`, null, line.text)))));
      const more = ordered.length - drawn;
      this.root.replaceChildren(...rows, ...more > 0 ? [h("p.tracker-more", null, `+${more} more quest${more === 1 ? "" : "s"}`)] : []);
      this.drawn = drawn;
      if (drawn <= 1 || !Number.isFinite(this.room) || rectIn(this.root).height <= this.room) return;
    }
  }
}
