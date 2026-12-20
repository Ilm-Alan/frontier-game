// Browser-only fixture: real mark producers and DOM/CSS, no WebGL or screenshot capture.
import { CONTENT, type Npc, type Quest } from "../../src/shared/content";
import type { CharacterView, QuestProgress } from "../../src/shared/protocol";
import { conversationPages, npcTopics, questComplete } from "../../src/shared/quests";
import { completedBefore, QUEST_SHAPES } from "./quest-shapes";
import { objectiveMarkers } from "../../src/client/hud/objectives";
import { DialogPanel, QuestLog, QuestTracker, questLines, withQuestAccepted, withQuestCompleted } from "../../src/client/hud/quests";
import { Confirm } from "../../src/client/hud/chrome";
import { abandonQuestion } from "../../src/client/hud/bags";
import { createLabels } from "../../src/client/view/labels";
import { OVERHEAD, type ViewCamera, type ViewContext } from "../../src/client/view/context";
import { PERSON_STANDING_HEIGHT } from "../../src/shared/person";
import { npcEntityId } from "../../src/shared/protocol/entities";
import { createMap } from "../../src/client/ui/map";
import { zonePlaces } from "../../src/shared/discovery";
import { questGuides } from "../../src/client/space/quest-client";
import { mountHud, type HudHost } from "../../src/client/hud";
import { setQuestWatched } from "../../src/client/hud/quest-watch";
import { clip, createMarkers } from "../../src/client/view/markers";
import "../../src/client/style.css";
import "../../src/client/hud/hud.css";

// These mutations are confined to this browser bundle, never production content exports.
const fixtureContent = CONTENT as unknown as { quests: Record<string, Quest>; questList: Quest[]; npcs: Record<string, Npc> };

function pickDialogQuest(panel: DialogPanel, questId: string) {
  if (panel.root.querySelector<HTMLElement>(".quest-name")?.dataset.questId === questId) return;
  panel.root.querySelector<HTMLButtonElement>(".dialog-back")?.click();
  const entry = panel.root.querySelector<HTMLButtonElement>(`.menu-entry[data-quest-id="${questId}"]`);
  if (!entry) throw new Error(`Quest not reachable: ${questId}`);
  entry.click();
}

/** What the page shows beside what each contract expects of it, compared by the test so a failure names both. */
type Contracts = Record<string, { actual: unknown; expected: unknown }>;
function contracts() {
  const seen: Contracts = {};
  return { seen, check(contract: string, actual: unknown, expected: unknown) { seen[contract] = { actual, expected }; } };
}

function mountMarks(questId: string, done: Record<string, number>, offer: boolean) {
  document.body.replaceChildren();
  const quest = CONTENT.quests[questId]!;
  const progress: QuestProgress = {
    questId, ready: questComplete(questId, done),
    objectives: quest.objectives.map((objective) => ({ id: objective.id, current: done[objective.id] ?? 0, required: objective.count })),
  };
  // Everything the captain has done to reach this quest, so no earlier offer from the same contact outranks it.
  const character = { id: "quest-marks-fixture", quests: offer ? [] : [progress], completedQuestIds: completedBefore(questId),
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] } } as unknown as CharacterView;
  const contact = offer ? quest.giver! : quest.turnIn;
  const marks = objectiveMarkers(character, CONTENT.npcs[contact]!.zone).filter((marker) => marker.kind === "CONTACT" && marker.targetIds.includes(contact));
  const world = document.createElement("div");
  document.body.append(world);
  const labels = createLabels({
    camera: () => ({ eye: [0, 2, 0], target: [0, 2, 10] }),
    project(point, out) { out.x = innerWidth / 2; out.y = innerHeight / 2 - point[1] * 24; return true; },
  } as ViewContext, {
    anchor(_id, _name, out) { out[0] = 0; out[1] = 2; out[2] = 10; return true; },
    yaw: () => 0, presence: () => 1, body: () => false,
  }, world);
  labels.setObjectives(marks);
  labels.sync([{ id: npcEntityId(contact), name: CONTENT.npcs[contact]!.name, kind: "NPC", npcId: contact }], {
    position: [0, 0, 0], visible: true, localId: null, localLevel: 1, selectedId: null,
    now: performance.now(), serverNow: 0, occluders: { along: () => [] }, departing: [],
  });
  const surfaces: Record<string, { glyph: string; color: string; opacity: string }> = {};
  /** A contact's drawn mark in `place`: the glyph it stands for by its name, its colour its body's tone. */
  const readMark = (name: string, place: Element | null) => {
    const mark = place?.querySelector(".emblem");
    if (!place || !mark) throw new Error(`Missing ${name} mark for ${questId}`);
    const style = getComputedStyle(mark), probe = document.createElement("i");
    probe.style.color = style.getPropertyValue("--mark-body").trim() || style.getPropertyValue("--tone").trim();
    document.body.append(probe);
    surfaces[name] = {
      glyph: mark.matches(".emblem-offer") ? "!" : mark.matches(".emblem-report") ? "?" : "",
      color: getComputedStyle(probe).color, opacity: getComputedStyle(place).opacity,
    };
    probe.remove();
  };
  readMark("world", world.querySelector(".world-marker-contact"));
  const controls = document.createElement("div");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  controls.append(svg);
  document.body.append(controls);
  // The contact's zone with every place found: the map draws marks only where a captain has been.
  const map = createMap(svg, controls), zone = CONTENT.npcs[contact]!.zone;
  map.setZone(zone);
  map.discoveries(zonePlaces(zone).map((place) => place.key));
  map.update([0, 0, 0], 0, marks);
  readMark("map", svg.querySelector(".map-marker-contact"));
  const log = new QuestLog({ accept() { return 0; }, complete() { return 0; }, abandon() {}, share() {}, hover() {}, detail() {}, refuse() {}, say() {}, shop() {}, closeDialog() {}, closeLog() {} });
  document.body.append(log.root);
  log.setOpen(true);
  log.update(character);
  // Only ready work wears a log mark (every row keeps its empty column), its colour the row's: the glyph it stands for is its mark's name.
  const logMark = log.root.querySelector(".log-mark:has(.emblem)");
  if (logMark) {
    const style = getComputedStyle(logMark);
    surfaces.log = { glyph: logMark.querySelector(".emblem-report") ? "?" : "", color: style.color, opacity: style.opacity };
  }
  return { questId, surfaces, ready: progress.ready, contactState: marks[0]?.contactState,
    lines: questLines(progress), guide: questGuides(character)[0] ?? null,
  };
}

Object.assign(window, { questMarkFixture: (questId: string, done: Record<string, number>, offer = false) => mountMarks(questId, done, offer) });

/** `work`: the contact is someone a quest under way sends the captain to (to talk to, to get something from), not its giver. */
function questContactFixture(work = false) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  document.body.append(root);
  const target = (quest: Quest) => quest.objectives[0]?.place.kind === "GROUND" ? quest.objectives[0].place.target : undefined;
  const standing = (npcId: string) => !!CONTENT.npcs[npcId] && !CONTENT.zones[CONTENT.npcs[npcId]!.zone]!.npcs.find(npc => npc.npc === npcId)?.seat;
  // An adventure points to none of its work, so the person is on guided work; they stand, as the anchor below does.
  const single = work ? CONTENT.questList.find(quest => quest.tag !== "ADVENTURE" && standing(target(quest) ?? ""))! : QUEST_SHAPES.single;
  const npcId = work ? target(single)! : single.giver!, questId = single.id, objectiveId = single.objectives[0]!.id, zone = CONTENT.npcs[npcId]!.zone;
  const placement = CONTENT.zones[zone]!.npcs.find(npc => npc.npc === npcId)!;
  const [x, y, z] = placement.position;
  const actor = { id: npcEntityId(npcId), name: CONTENT.npcs[npcId]!.name, kind: "NPC", npcId } as const;
  // One camera for the plate and the distance marker: 72 px to the metre, the contact's feet at mid height.
  const viewProj = new Float32Array(16);
  viewProj[0] = 1 / 50; viewProj[5] = 144 / innerHeight; viewProj[12] = -x / 50; viewProj[13] = -y * viewProj[5]; viewProj[15] = 1;
  const camera: ViewCamera = { eye: [x, y + 2, z + 3], target: [x, y + 2, z], viewProj, fovY: 1 };
  // `after`: ms since the last step (a second and a half by default: every out-of-sight hold is over). `edge`: a wall
  // across the view whose near edge stands that many metres to the contact's side, covering everything beyond it.
  let options: { range?: number; wall?: boolean; edge?: number; after?: number; offscreen?: boolean; drawn?: boolean; visible?: boolean; selected?: boolean; ready?: boolean; offer?: boolean } = {};
  let clock = 0;
  const clipped: [number, number, number] = [0, 0, 0];
  const labels = createLabels({
    camera: () => camera,
    project(point, out) {
      clip(viewProj, point, clipped);
      out.x = (clipped[0] / clipped[2] + 1) * innerWidth / 2;
      out.y = (1 - clipped[1] / clipped[2]) * innerHeight / 2;
      return true;
    },
  } as ViewContext, {
    anchor(_id, _name, out) { out[0] = x; out[1] = y + PERSON_STANDING_HEIGHT + OVERHEAD.crown; out[2] = z; return options.drawn !== false; },
    yaw: () => 0, presence: () => 1,
    body(_id, out) { out.base[0] = x; out.base[1] = y; out.base[2] = z; out.height = 1.86; out.radius = 0.36; return true; },
  }, root);
  const navigation = createMarkers(root);
  const step = (next: typeof options = {}) => {
    options = next;
    clock += options.after ?? 1500;
    const cover = options.wall ? x - 5 : options.edge !== undefined ? x + options.edge : null;
    const ready = options.ready !== false;
    const progress = work ? [{ questId, ready: false, objectives: single.objectives.map(objective => ({ id: objective.id, current: 0, required: objective.count })) }]
      : options.offer ? [] : [{ questId, ready, objectives: [{ id: objectiveId, current: ready ? 1 : 0, required: 1 }] }];
    const marks = objectiveMarkers({ id: "quest-fixture", quests: progress, completedQuestIds: completedBefore(questId) }, zone)
      .filter(marker => work ? marker.kind === "OBJECTIVE" && marker.npc === npcId : marker.id === npcId);
    labels.setObjectives(marks);
    navigation.set(marks);
    viewProj[12] = -x / 50 + (options.offscreen ? 3 : 0);
    const position: [number, number, number] = [x, y, z + (options.range ?? 3)];
    const shown = labels.sync([actor], {
      position, visible: options.visible !== false, localId: null, localLevel: 1,
      selectedId: options.selected ? actor.id : null, now: clock, serverNow: 0,
      occluders: { along: () => cover === null ? [] : [{ id: "wall", center: [cover + 5, y + 2, z + 1.5], size: [10, 10, 0.5], kind: "WALL" }] }, departing: [],
    });
    navigation.update(position, camera, options.visible !== false, shown, options.selected ? actor.id : null);
    const mark = root.querySelector<HTMLElement>(".nameplate .world-marker-contact");
    const name = root.querySelector<HTMLElement>(".nameplate-name");
    const markRect = mark?.getBoundingClientRect(), nameRect = name?.getBoundingClientRect();
    // The quest mark on screen, whoever draws it: the plate's, or the distance marker's standing in for it.
    const drawn = (mark?.checkVisibility() ? mark : root.querySelector<HTMLElement>(".world-marker-area:not([hidden]) .emblem"))?.getBoundingClientRect();
    return {
      state: marks[0]?.contactState,
      mark: drawn ? { x: drawn.left + drawn.width / 2, y: drawn.top + drawn.height / 2, size: drawn.height } : null,
      anchored: !!mark && mark.checkVisibility() && !!markRect && markRect.left >= 0 && markRect.right <= innerWidth
        && markRect.top >= 0 && markRect.bottom <= innerHeight,
      glyph: mark?.querySelector(".emblem-offer") ? "!" : mark?.querySelector(".emblem-report") ? "?" : mark?.querySelector(".emblem-objective") ? "◆" : "",
      width: markRect?.width ?? 0,
      opacity: Number(root.querySelector<HTMLElement>(".nameplate")?.style.opacity || 1),
      gap: markRect && nameRect ? nameRect.top - markRect.bottom : null,
      centreOffset: markRect && nameRect ? markRect.left + markRect.width / 2 - nameRect.left - nameRect.width / 2 : null,
      distance: root.querySelector(".world-marker-area > span")?.textContent ?? null,
      navigation: [...root.querySelectorAll<HTMLElement>(".world-marker-area")].some(marker => !marker.hidden),
      edge: [...root.querySelectorAll<HTMLElement>(".world-marker-chevron")].some(marker => !marker.hidden),
    };
  };
  return step;
}
Object.assign(window, { questContactFixture });

function questReadingFixture() {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.className = "ground-hud";
  root.dataset.shown = "";
  document.body.append(root);
  let accepted = 0, completed = 0, closed = 0, seq = 0;
  const { seen, check } = contracts();
  setQuestWatched("quest-reading-fixture", "OPEN_THE_HOUSING", true);
  const refused: string[] = [];
  const shared: string[] = [];
  const handlers = { accept() { accepted++; return ++seq; }, complete() { completed++; return ++seq; }, abandon() {}, share(questId: string) { shared.push(questId); },
    hover() {}, detail() {}, refuse(reason: string) { refused.push(reason); }, say() {}, shop() {}, closeDialog() { closed++; }, closeLog() {} };
  const quests = ["PAPERWORK", "YOUR_SHIP", "MAGPIE", "OPEN_THE_HOUSING"].map(questId => ({
    questId, ready: questId === "MAGPIE",
    objectives: CONTENT.quests[questId]!.objectives.map(objective => ({ id: objective.id, current: 0, required: objective.count })),
  }));
  const character = { id: "quest-reading-fixture", name: "Quest reading fixture", quests, completedQuestIds: [],
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] } } as unknown as CharacterView;
  const log = new QuestLog(handlers);
  root.append(log.root);
  log.setOpen(true);
  log.update(character);
  // Rows hold no actions; the foot's Track (and a shift-click on a row) tracks the selected quest without moving the
  // selection or losing keyboard focus.
  const selectedRow = () => log.root.querySelector<HTMLElement>('.log-row[aria-current="true"]')!;
  const foot = log.root.querySelector<HTMLElement>(".panel-foot")!;
  const track = foot.querySelector<HTMLButtonElement>("[data-watch]")!, share = foot.querySelector<HTMLButtonElement>("[data-share]")!;
  const rowActions = log.root.querySelectorAll(".log-row [data-watch], .log-row [data-abandon], .log-row [data-share]").length;
  const footActions = [...foot.querySelectorAll("button")].map(button => button.textContent);
  check("watchedBefore", { track: track.textContent, watched: selectedRow().dataset.watched }, { track: "Untrack", watched: "true" });
  const selectedBefore = selectedRow().dataset.questId;
  track.focus();
  track.click();
  check("unwatchSaved", { track: track.textContent, watched: selectedRow().dataset.watched, selected: selectedRow().dataset.questId,
    otherWatched: !!log.root.querySelector(".log-row[data-watched=true]"), focused: document.activeElement === track },
    { track: "Track", watched: "false", selected: selectedBefore, otherWatched: true, focused: true });
  selectedRow().querySelector<HTMLButtonElement>(".log-row-select")!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
  check("rewatched", { track: track.textContent, watched: selectedRow().dataset.watched, selected: selectedRow().dataset.questId },
    { track: "Untrack", watched: "true", selected: selectedBefore });
  // Share has no one to offer to alone; a party member on a quest counts on its row, and Share offers the selected quest.
  const soloShare = share.disabled;
  log.setParty([{ name: "Ember", quests: [selectedBefore!] }]);
  const partyCount = selectedRow().querySelector(".log-party")?.textContent ?? null;
  const otherCounts = log.root.querySelectorAll(".log-party").length;
  share.click();
  check("partyShare", { disabled: share.disabled, shared }, { disabled: false, shared: [selectedBefore] });
  log.setParty([]);
  const select = selectedRow().querySelector<HTMLButtonElement>(".log-row-select")!;
  select.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  const quiet = { boxShadow: "none", backgroundColor: "rgba(0, 0, 0, 0)", translate: "none" };
  const styleOf = (element: HTMLElement) => {
    const { boxShadow, backgroundColor, translate } = getComputedStyle(element);
    return { boxShadow, backgroundColor, translate };
  };
  check("trackingQuiet", styleOf(select), quiet);
  select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  check("trackingQuietActive", styleOf(select), quiet);
  check("cleanLog", { count: !!log.root.querySelector(".panel-head .count-label"), hints: !!log.root.querySelector(".log-row [data-hint]") },
    { count: false, hints: false });
  const tracker = new QuestTracker();
  root.append(tracker.root);
  tracker.update(character);
  const visibleQuests = [...tracker.root.querySelectorAll<HTMLElement>(".tracked")].filter(row => !row.hidden).length;
  const smallTracker = new QuestTracker();
  const smallHost = document.createElement("div");
  smallHost.style.cssText = "height:110px;width:340px";
  root.append(smallHost);
  smallHost.append(smallTracker.root);
  smallTracker.update(character);
  const trackerBox = smallTracker.root.getBoundingClientRect();
  const cramped = {
    visibleQuests: [...smallTracker.root.querySelectorAll<HTMLElement>(".tracked")].filter(row => row.checkVisibility({ checkVisibilityCSS: true })).length,
    exceedsHost: trackerBox.height > smallHost.clientHeight,
    allWithinTracker: [...smallTracker.root.children].every(row => row.getBoundingClientRect().bottom <= trackerBox.bottom),
  };
  const dialog = new DialogPanel(handlers);
  root.append(dialog.root);
  dialog.update({ talk: "offer", npcId: "QUARTERMASTER", step: { kind: "CONVERSATION" } },
    { ...character, quests: [], completedQuestIds: [...CONTENT.quests.MAGPIE!.prerequisites] });
  pickDialogQuest(dialog, "MAGPIE");
  dialog.act();
  dialog.commandResult({ ack: seq, status: "APPLIED" });
  dialog.update({ talk: "turn-in", npcId: "QUARTERMASTER", step: { kind: "CONVERSATION" } }, character);
  pickDialogQuest(dialog, "MAGPIE");
  dialog.act();
  // Clicked, the waiting Complete says the same as F did.
  dialog.root.querySelector<HTMLButtonElement>(".panel-foot button.primary")!.click();
  check("blockedBeforeChoice", completed, 0);
  dialog.root.querySelector<HTMLElement>('.choice')!.click();
  dialog.act();
  dialog.commandResult({ ack: seq, status: "APPLIED" });
  // Someone with nothing for this captain closes their greeting with the header X; F does nothing there.
  const idle = Object.keys(CONTENT.npcs).find(npcId => !conversationPages(npcId, character).length && !npcTopics(npcId, character).length)!;
  dialog.update({ talk: "fixture", npcId: idle, step: { kind: "CONVERSATION" } }, character);
  dialog.act();
  dialog.root.querySelector<HTMLButtonElement>(".panel-head .close")!.click();
  // A party member's shared offer speaks as them, with Decline beside Accept: F accepts it, Decline closes it.
  const shareOf = (talk: string) => ({ talk, share: { shareId: talk, questId: "STRAYS", fromId: "ember", fromName: "Ember", expiresAt: 0 }, step: { kind: "SHARED" as const, questId: "STRAYS" } });
  const ready = { ...character, quests: [], completedQuestIds: [...CONTENT.quests.STRAYS!.prerequisites] };
  dialog.update(shareOf("share-1"), ready);
  const sharedOffer = { speaker: dialog.root.querySelector(".panel-head h2")?.textContent ?? null, quest: dialog.root.querySelector(".quest-title")?.textContent ?? null,
    buttons: [...dialog.root.querySelectorAll(".panel-foot button")].map(button => button.textContent) };
  dialog.act();
  dialog.update(shareOf("share-2"), ready);
  dialog.root.querySelector<HTMLButtonElement>(".panel-foot button.pill")!.click();
  const order = [...log.root.querySelectorAll(".log-row-title")].map(element => element.textContent);
  const trackerOrder = [...tracker.root.querySelectorAll(".tracked strong")].map(element => element.textContent);
  // Acceptance order oldest first; a rail with room for five whole quests shows the newest five, Your Ship and Paperwork in overflow.
  const priority = new QuestTracker(), priorityIds = ["PAPERWORK", "YOUR_SHIP", "MAGPIE", "OPEN_THE_HOUSING", "BALLAST", "SHEARS", "STRAYS"];
  root.append(priority.root);
  const priorityProgress = (questId: string, current = 0) => ({ questId, ready: false,
    objectives: [{ id: CONTENT.quests[questId]!.objectives[0]!.id, current, required: CONTENT.quests[questId]!.objectives[0]!.count }] });
  let priorityQuests = priorityIds.map(id => priorityProgress(id));
  const priorityNames = () => [...priority.root.querySelectorAll(".tracked strong")].map(element => element.textContent);
  const named = (...ids: string[]) => ids.map(id => CONTENT.quests[id]!.name);
  const advance = (questId: string) => {
    priorityQuests = priorityQuests.map(entry => entry.questId === questId ? priorityProgress(questId, entry.objectives[0]!.current + 1) : entry);
    priority.update({ ...character, quests: priorityQuests });
  };
  priority.update({ ...character, quests: priorityQuests });
  const unbounded = priorityNames().length;
  // The layout's word (hud/layout.ts): room that ends a pixel short of the sixth quest's foot.
  const sixth = priority.root.querySelectorAll(".tracked")[5]!.getBoundingClientRect();
  priority.root.dispatchEvent(new CustomEvent("hudroomchange", { detail: sixth.bottom - priority.root.getBoundingClientRect().top - 1 }));
  check("roomyRailShowsAll", unbounded, 7);
  check("newestFirst", priorityNames(), named("STRAYS", "SHEARS", "BALLAST", "OPEN_THE_HOUSING", "MAGPIE"));
  advance("BALLAST");
  check("visibleUpdateStays", priorityNames(), named("STRAYS", "SHEARS", "BALLAST", "OPEN_THE_HOUSING", "MAGPIE"));
  advance("PAPERWORK");
  check("overflowUpdatePromoted", priorityNames(), named("PAPERWORK", "STRAYS", "SHEARS", "BALLAST", "OPEN_THE_HOUSING"));
  priorityQuests = [...priorityQuests, priorityProgress("ROCK_HOUNDS")];
  priority.update({ ...character, quests: priorityQuests });
  check("newestPickup", priorityNames(), named("ROCK_HOUNDS", "PAPERWORK", "STRAYS", "SHEARS", "BALLAST"));
  return { order, trackerOrder, rows: log.root.querySelectorAll(".log-row").length, rowActions, footActions, soloShare, partyCount, otherCounts,
    sharedOffer, visibleQuests, cramped, accepted, completed, closed, refused, contracts: seen };
}
Object.assign(window, { questReadingFixture });

/** Rewards read the same on an offer, a turn-in and in the log; the log shows only the current step. */
function questRewardFixture() {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.className = "ground-hud";
  root.dataset.shown = "";
  document.body.append(root);
  let hovered: string | null = null;
  const confirm = new Confirm();
  root.append(confirm.root);
  const handlers = { accept() { return 0; }, complete() { return 0; }, refuse() {}, say() {}, shop() {}, closeDialog() {}, closeLog() {}, share() {},
    abandon: (questId: string) => confirm.ask(abandonQuestion(questId, null), "Abandon", () => {}),
    hover: (_: HTMLElement | null, stack: { itemId: string } | null) => { if (stack) hovered = stack.itemId; },
    detail() {} };
  const rewards = (panel: Element) => ({
    earnings: [...panel.querySelectorAll<HTMLElement>(".earnings > *")].map((element) => `${element.querySelector(".value-figure")?.textContent} ${element.dataset.unit}`),
    choose: panel.querySelector(".choose")?.textContent ?? null,
    rows: [...panel.querySelectorAll<HTMLElement>(".reward")].map((row) => ({
      name: row.querySelector(".name")?.textContent, tone: row.querySelector<HTMLElement>(".name")?.dataset.tone ?? null,
      line: row.querySelector(".reward-line")?.textContent ?? null, icon: !!row.querySelector(":scope > .slot"),
      coin: !!row.querySelector(":scope > .slot.credit-tile svg"), choice: !!row.closest(".quest-reward-group") })),
  });
  const twoColumns = (panel: Element) => {
    const [a, b] = [...panel.querySelectorAll(".quest-reward-group .reward")].map(row => row.getBoundingClientRect());
    return !!a && !!b && a.width > 0 && b.width > 0 && Math.abs(a.top - b.top) < 1 && b.left >= a.right;
  };
  const choiceQuest = CONTENT.quests.CLEAR_THE_GARDEN_LINES!, magpie = CONTENT.quests.MAGPIE!, reactor = CONTENT.quests.HEART_OF_THE_STATION!;
  // The reactor's first step (Old Hoist and the pumps) is done; Magpie has one of its independent combat goals done.
  const progressOf = (questId: string, done: readonly string[]) => ({ questId, ready: false,
    objectives: CONTENT.quests[questId]!.objectives.map((objective) => ({ id: objective.id, current: done.includes(objective.id) ? objective.count : 0, required: objective.count })) });
  const character = { id: "quest-reward-fixture", name: "Quest reward fixture", quests: [progressOf(magpie.id, []), progressOf(choiceQuest.id, []),
    progressOf(reactor.id, ["HOIST_DOWN", "PUMP_NW", "PUMP_NE", "PUMP_SW", "PUMP_SE"])],
    completedQuestIds: [], unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] } } as unknown as CharacterView;
  const dialog = new DialogPanel(handlers);
  dialog.root.style.width = "440px";
  root.append(dialog.root);
  const objectives = () => ({
    lines: [...dialog.root.querySelectorAll(".quest-step")].map(step => ({ text: step.textContent, done: step.classList.contains("done") })),
    action: dialog.root.querySelector(".panel-foot .primary")?.textContent ?? null,
  });
  dialog.update({ talk: "magpie-offer", npcId: magpie.giver!, step: { kind: "CONVERSATION" } },
    { ...character, quests: [], completedQuestIds: [...magpie.prerequisites] });
  pickDialogQuest(dialog, magpie.id);
  const magpieOffer = objectives();
  dialog.update({ talk: "magpie-active", npcId: magpie.giver!, step: { kind: "CONVERSATION" } },
    { ...character, quests: [progressOf(magpie.id, [])] });
  pickDialogQuest(dialog, magpie.id);
  const magpieActive = objectives();
  dialog.update({ talk: "reactor-offer", npcId: reactor.giver!, step: { kind: "CONVERSATION" } },
    { ...character, quests: [], completedQuestIds: [...reactor.prerequisites] });
  pickDialogQuest(dialog, reactor.id);
  const reactorOffer = objectives();
  dialog.update({ talk: "offer", npcId: choiceQuest.giver!, step: { kind: "CONVERSATION" } },
    { ...character, quests: [], completedQuestIds: [...choiceQuest.prerequisites] });
  pickDialogQuest(dialog, choiceQuest.id);
  const offer = rewards(dialog.root), offerColumns = twoColumns(dialog.root);
  dialog.root.querySelector(".reward-list .reward")!.dispatchEvent(new MouseEvent("mouseenter"));
  const offerHover = hovered;
  dialog.update({ talk: "turn-in", npcId: choiceQuest.turnIn, step: { kind: "CONVERSATION" } },
    { ...character, quests: [{ ...progressOf(choiceQuest.id, []), ready: true }] });
  pickDialogQuest(dialog, choiceQuest.id);
  const turnIn = { ...rewards(dialog.root), radios: dialog.root.querySelectorAll('.reward.choice').length };
  const bow = CONTENT.quests.BEYOND_THE_BOW!;
  dialog.update({ talk: "credits", npcId: bow.turnIn, step: { kind: "CONVERSATION" } },
    { ...character, quests: [{ ...progressOf(bow.id, []), ready: true }] });
  pickDialogQuest(dialog, bow.id);
  const credits = rewards(dialog.root);
  const log = new QuestLog(handlers);
  log.root.style.width = "440px";
  root.append(log.root);
  log.setOpen(true);
  log.update(character);
  const reading = (questId: string) => {
    log.root.querySelector<HTMLButtonElement>(`.log-row-select[data-quest-id="${questId}"]`)!.click();
    const size = (selector: string) => parseFloat(getComputedStyle(log.root.querySelector(selector) ?? log.root).fontSize);
    return { ...rewards(log.root),
      past: [...log.root.querySelectorAll(".quest-step.past")].map((step) => step.textContent),
      steps: [...log.root.querySelectorAll(".quest-step:not(.past)")].map((step) => ({ text: step.textContent, done: step.classList.contains("done") })),
      pastSmaller: size(".quest-step.past") < size(".quest-step:not(.past)") };
  };
  const logged = reading(choiceQuest.id), loggedColumns = twoColumns(log.root), loggedSteps = reading(reactor.id), loggedMany = reading(magpie.id);
  // Abandon asks at once, centred, even as the log rebuilds the button that asked.
  const abandonButton = log.root.querySelector<HTMLButtonElement>(".panel-foot [data-abandon]")!;
  const abandonPlain = !abandonButton.classList.contains("danger");
  abandonButton.click();
  log.update({ ...character, name: "Quest reward fixture, rebuilt" });
  confirm.update();
  const box = confirm.root.getBoundingClientRect();
  const abandon = { open: confirm.open, plain: abandonPlain, danger: !!confirm.root.querySelector("button.danger"), text: confirm.root.querySelector(".confirm-subject")?.textContent,
    dx: Math.abs(box.left + box.width / 2 - innerWidth / 2), dy: Math.abs(box.top + box.height / 2 - innerHeight / 2) };
  return { offer, offerColumns, offerHover, turnIn, credits, logged, loggedColumns, loggedSteps, loggedMany,
    magpieOffer, magpieActive, reactorOffer, abandon };
}
Object.assign(window, { questRewardFixture });

/** Explicit authoritative updates exercise the real browser, never a simulated quest reducer. */
function questSelectionFixture() {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.className = "ground-hud";
  document.body.append(root);
  const { seen, check } = contracts();
  const contact = "QUARTERMASTER", base = CONTENT.quests.MAGPIE!;
  const ids = ["READY_A", "READY_B", "OFFER_A", "OFFER_B", "PROGRESS_A", "PROGRESS_B", "OTHER_RECIPIENT", "LOCKED"].map(id => `SELECTION_${id}`);
  const authored: Quest[] = ids.map((id, index) => ({ ...base, id, name: id, giver: index === 5 ? "ROSA_ELLIS" : contact,
    turnIn: index === 6 ? "ROSA_ELLIS" : contact, prerequisites: index === 7 ? ["SELECTION_NEVER"] : [],
    objectives: index === 3 ? [] : base.objectives }));
  for (const quest of authored) {
    fixtureContent.quests[quest.id] = quest;
    const old = CONTENT.questList.findIndex(entry => entry.id === quest.id);
    if (old < 0) fixtureContent.questList.push(quest); else fixtureContent.questList[old] = quest;
  }
  const [a, b, c, d, e, f, other] = ids as [string, string, string, string, string, string, string, string];
  const progress = (id: string, ready = false): QuestProgress => ({ questId: id, ready,
    objectives: CONTENT.quests[id]!.objectives.map(objective => ({ id: objective.id, current: ready ? objective.count : 0, required: objective.count })) });
  const initial = { id: "selection-fixture", name: "Selection fixture", level: 6, credits: 0, bags: [null, null, null, null],
    slots: Array.from({ length: 16 }, () => null),
    quests: [progress(a, true), progress(b, true), progress(e), progress(f), progress(other, true)],
    completedQuestIds: CONTENT.questList.filter(quest => !ids.includes(quest.id)).map(quest => quest.id),
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] } } as unknown as CharacterView;
  let character = initial, talk = "selection-1", seq = 0;
  const commands: { ack: number; questId: string; choice: number | null }[] = [], refusals: string[] = [];
  // The HUD's guess at each press: laid over the character as the press is sent, taken off by a refusal, and a press
  // the shared rules refuse is refused at once and not sent.
  const before = new Map<number, CharacterView>();
  const press = (questId: string, choice: number | null, guess: (character: CharacterView) => CharacterView | string) => {
    const guessed = guess(character);
    if (typeof guessed === "string") {
      refusals.push(guessed);
      return 0;
    }
    const ack = ++seq;
    commands.push({ ack, questId, choice });
    before.set(ack, character);
    character = guessed;
    update();
    return ack;
  };
  const panel = new DialogPanel({
    accept: questId => press(questId, null, current => withQuestAccepted(current, questId)),
    complete: (questId, choice) => press(questId, choice, current => withQuestCompleted(current, questId, choice)),
    abandon() {}, share() {}, hover() {}, detail() {}, refuse(reason) { refusals.push(reason); },
    say() {}, shop() {}, closeDialog() { panel.update(null, character); }, closeLog() {},
  });
  root.append(panel.root);
  const update = () => panel.update({ talk, npcId: contact, step: { kind: "CONVERSATION" } }, character);
  const selected = () => panel.root.querySelector<HTMLElement>(".quest-name")?.dataset.questId ?? null;
  const pick = (id: string) => pickDialogQuest(panel, id);
  const choice = () => panel.root.querySelector<HTMLElement>('.choice')!.click();
  const chosen = () => !!panel.root.querySelector('[aria-checked="true"]');
  const settle = (ack = seq, rejected = false) => {
    const guessed = rejected ? before.get(ack) : undefined;
    if (guessed) { character = guessed; update(); }
    panel.commandResult({ ack, status: rejected ? "REJECTED" : "APPLIED", ...(rejected ? { reason: "QUEST_UNAVAILABLE" as const } : {}) });
  };
  update();
  const has = (selector: string) => !!panel.root.querySelector(selector);
  const listed = () => [...panel.root.querySelectorAll<HTMLElement>(".menu-entry[data-quest-id]")].map(entry => entry.dataset.questId!);
  const active = (id: string) => character.quests.some(entry => entry.questId === id);
  // A person with work to hand in or take opens on the first of it, hand-ins before offers, with Back to their menu.
  check("opensOnFirstWork", { selected: selected(), back: has(".panel-foot > .dialog-back"), greeting: has(".npc-greeting:not([hidden])") },
    { selected: a, back: true, greeting: false });
  panel.root.querySelector<HTMLButtonElement>(".dialog-back")!.click();
  // The menu lists each quest with its mark, ready first, then offers, then work underway.
  check("backToMenu", { selected: selected(), listed: listed(), marks: [...panel.root.querySelectorAll<HTMLElement>(".menu-entry")].map(entry => entry.dataset.entry) },
    { selected: null, listed: [a, b, c, d, e, f, other], marks: ["TURN_IN", "TURN_IN", "OFFER", "OFFER", "PROGRESS", "PROGRESS", "PROGRESS"] });
  check("menuHasNoFoot", has(".panel-foot"), false);
  pick(a);
  const sections = panel.root.querySelector<HTMLElement>(".quest-sections")!;
  sections.style.maxHeight = "64px";
  sections.scrollTop = 20;
  const stalePrimary = panel.root.querySelector<HTMLButtonElement>(".primary")!;
  pick(b);
  check("selectionResetsReading", { selected: selected(), scrollTop: sections.scrollTop }, { selected: b, scrollTop: 0 });
  stalePrimary.click();
  check("stalePrimaryRefused", commands.length, 0);
  sections.style.removeProperty("max-height");
  pick(a);
  panel.act();
  panel.root.querySelector<HTMLButtonElement>(".primary")!.click();
  check("choiceRefusal", { commands: commands.length, refusals: refusals.length }, { commands: 0, refusals: 2 });
  choice();
  update();
  check("sameTalkChoice", { selected: selected(), chosen: chosen() }, { selected: a, chosen: true });
  character = { ...character, level: 7 };
  update();
  check("unrelatedChoice", { selected: selected(), chosen: chosen() }, { selected: a, chosen: true });
  // Complete answers at the press: the quest is handed in on the character and the panel is on the next hand-in at once,
  // where the second press answers nothing, its reward not yet chosen.
  panel.act(); panel.act();
  check("pressedOnce", { sent: commands.map(command => command.questId), selected: selected() }, { sent: [a], selected: b });
  check("guessedAtPress", { active: active(a), completed: character.completedQuestIds.includes(a) }, { active: false, completed: true });
  settle(seq + 10);
  check("unrelatedAckIgnored", { selected: selected(), commands: commands.length }, { selected: b, commands: 1 });
  // A refusal takes the guess off and puts the player back on that quest with the reward they chose.
  settle(seq, true);
  check("refusalReturns", { selected: selected(), chosen: chosen(), active: active(a) }, { selected: a, chosen: true, active: true });
  pick(c); panel.act();
  const acceptedAck = seq;
  check("acceptContinuesAtPress", { hidden: panel.root.hidden, selected: selected(), accepted: active(c) }, { hidden: false, selected: a, accepted: true });
  settle(acceptedAck);
  check("acceptHoldsAfterConfirmation", { hidden: panel.root.hidden, selected: selected() }, { hidden: false, selected: a });
  pick(d); panel.act(); settle(seq);
  check("immediateReadyContinues", { hidden: panel.root.hidden, selected: selected(), ready: character.quests.some(entry => entry.questId === d && entry.ready) },
    { hidden: false, selected: a, ready: true });
  // A selection made after the press belongs to the player, not to the refusal.
  character = initial; talk = "selection-2"; update();
  pick(c); panel.act(); const inFlight = seq; pick(b); choice();
  settle(inFlight, true);
  check("refusalKeepsOtherRow", { hidden: panel.root.hidden, selected: selected(), chosen: chosen() }, { hidden: false, selected: b, chosen: true });
  pick(e);
  check("progressReadOnly", { primary: has(".primary"), back: has(".panel-foot > .dialog-back") }, { primary: false, back: true });
  character = { ...character, quests: character.quests.map(entry => entry.questId === e ? progress(e, true) : entry) };
  update();
  check("readyKeepsProgressId", { selected: selected(), chosen: chosen(), primary: has(".primary") }, { selected: e, chosen: false, primary: true });
  pick(other); panel.act();
  check("wrongRecipient", { primary: has(".primary"), namesRecipient: panel.root.querySelector(".npc-quest-detail")!.textContent!.includes(CONTENT.npcs.ROSA_ELLIS!.name) },
    { primary: false, namesRecipient: true });
  // A quest the person no longer lists, handed in or abandoned elsewhere, goes back to the menu.
  pick(b); choice();
  character = { ...character, quests: character.quests.filter(entry => entry.questId !== b), completedQuestIds: [...character.completedQuestIds, b] };
  update();
  check("completedFallback", { selected: selected(), chosen: chosen() }, { selected: null, chosen: false });
  pick(f);
  character = { ...character, quests: character.quests.filter(entry => entry.questId !== f) };
  update();
  check("abandonedFallback", selected(), null);
  pick(a); choice(); panel.act(); const oldAck = seq;
  panel.update(null, character);
  talk = "selection-3"; update();
  const landedOn = selected();
  panel.commandResult({ ack: oldAck, status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  check("oldConversationRefusalIgnored", selected(), landedOn);
  character = initial; update(); pick(b); choice(); panel.update(null, character); update();
  check("reopenSameIdentityResets", { selected: selected(), chosen: chosen() }, { selected: a, chosen: false });
  // New ready work must not steal an existing valid offer/progress selection.
  character = { ...initial, quests: initial.quests.filter(entry => entry.questId !== b), completedQuestIds: [...initial.completedQuestIds, b] };
  update();
  pick(c); character = { ...character, quests: [...character.quests, progress(b, true)], completedQuestIds: character.completedQuestIds.filter(id => id !== b) }; update();
  check("newReadyDoesNotSteal", selected(), c);
  panel.update({ talk: "missing-character", npcId: contact, step: { kind: "CONVERSATION" } }, null);
  const beforeMissingCharacter = commands.length; panel.act();
  check("missingCharacterIgnoresInteraction", commands.length, beforeMissingCharacter);
  character = { ...initial, quests: [], completedQuestIds: CONTENT.questList.map(quest => quest.id) };
  talk = "empty"; update(); panel.act();
  check("empty", { selected: selected(), actions: has(".primary, .panel-foot"), greeting: panel.root.querySelector(".npc-greeting:not([hidden])")?.textContent },
    { selected: null, actions: false, greeting: CONTENT.npcs[contact]!.greeting });
  // One quest and nothing to say: the conversation opens on it, with no Back.
  character = { ...initial, quests: [], completedQuestIds: CONTENT.questList.filter(quest => quest.id !== c).map(quest => quest.id) };
  talk = "single"; update();
  check("singleOffer", { selected: selected(), primary: has(".panel-foot > .primary"), back: has(".dialog-back") }, { selected: c, primary: true, back: false });
  character = { ...character, quests: [progress(c)] }; update();
  check("singleProgressHasNoFoot", { selected: selected(), foot: has(".panel-foot") }, { selected: c, foot: false });
  character = { ...character, quests: [progress(c, true)] }; update();
  check("readyRestoresFooter", { selected: selected(), primary: has(".panel-foot > .primary") }, { selected: c, primary: true });
  character = { ...character, quests: [progress(c), progress(e)],
    completedQuestIds: character.completedQuestIds.filter(id => id !== e) }; update();
  check("secondQuestBringsBack", { selected: selected(), back: has(".panel-foot > .dialog-back"), primary: has(".primary") },
    { selected: c, back: true, primary: false });
  for (const kind of ["OFFER", "TURN_IN"] as const) for (const remaining of ["none", "offer", "turnin", "progress", "wrong-recipient", ...kind === "TURN_IN" ? ["followup", "followup-among"] : []]) {
    const target = kind === "OFFER" ? c : a, followup = remaining.startsWith("followup");
    const candidate = remaining === "offer" ? d : remaining === "turnin" ? b : remaining === "progress" ? e
      : remaining === "wrong-recipient" ? other : followup ? ids[7]! : null;
    const among = remaining === "followup-among" ? d : null;
    if (followup) fixtureContent.quests[candidate!] = { ...authored[7]!, prerequisites: [target] };
    character = { ...initial,
      quests: [...kind === "TURN_IN" ? [progress(target, true)] : [],
        ...remaining === "turnin" || remaining === "progress" || remaining === "wrong-recipient" ? [progress(candidate!, remaining !== "progress")] : []],
      completedQuestIds: CONTENT.questList.filter(quest => ![target, candidate, among].includes(quest.id)).map(quest => quest.id) };
    talk = `continue-${kind}-${remaining}`; update(); pick(target);
    if (kind === "TURN_IN") choice();
    panel.act();
    const key = `${kind}-${remaining}`;

    const left = [target, candidate, among].filter((id): id is string => !!id && (id !== target || kind === "OFFER")).sort();
    const expected = !left.length || kind === "OFFER" && left.length === 1 ? null
      : followup || remaining === "offer" || remaining === "turnin" || left.length === 1 ? { selected: candidate, listed: [] } : { selected: null, listed: left };
    const shown = () => panel.root.hidden ? null : { selected: selected(), listed: listed().sort() };
    check(`remainingWork-${key}`, shown(), expected);
    settle(seq);
    check(`confirmationChangesNothing-${key}`, shown(), expected);
    if (followup) fixtureContent.quests[candidate!] = authored[7]!;
  }
  // Someone with nothing for this captain greets them, with no quest actions.
  const idle = Object.keys(CONTENT.npcs).find(npcId => !conversationPages(npcId, character).length && !npcTopics(npcId, character).length)!;
  panel.update({ talk: "greeting", npcId: idle, step: { kind: "CONVERSATION" } }, character);
  const beforeGreeting = commands.length; panel.act();
  check("greeting", { actions: has(".menu-entry, .primary, .panel-foot"), commands: commands.length }, { actions: false, commands: beforeGreeting });
  return seen;
}
Object.assign(window, { questSelectionFixture });

/** Full HUD ownership: acknowledgment routing, explicit close and late-message rejection. */
function questHudFixture() {
  document.body.replaceChildren();
  const root = document.createElement("div");
  document.body.append(root);
  const commands: { seq: number; op: string; d: unknown }[] = [], cues: string[] = [];
  let sequence = 0;
  const host: HudHost = {
    send(op, d) { commands.push({ seq: ++sequence, op, d }); return sequence; },
    offline: () => false,
    now: () => 1000, selfId: () => "fixture", entity: () => undefined, entities: () => [], seen: () => null,
    position: () => [0, 0, 0], heading: () => 0, cameraYaw: () => 0, groundAt: () => null, reticle: () => {}, ray: () => null, pieceOn: () => null, decorate: () => {}, prefetchDecor() {}, floatAnchor: () => false,
    moving: () => false,
    notice() {}, feedback() {}, cue(name) { cues.push(name); }, focus() {}, targetChanged() {}, panelShown() {}, unitMenu() {}, travel() { return 0; }, prepareTravel() {}, logoutRunning() {}, logoutReady() {},
    chip: () => null,
  };
  const hud = mountHud(root, host, { interactOnTarget: false, autoLoot: false, centredFrames: false });
  const quest = CONTENT.quests.MAGPIE!;
  const character: CharacterView = {
    id: "fixture", name: "HUD quest fixture", level: 6, xp: 0, xpToNext: 100, credits: 0,
    bags: [null, null, null, null], slots: Array.from({ length: 16 }, () => null),
    equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
      COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null }, weapon: null,
    quests: [{ questId: quest.id, ready: true, objectives: quest.objectives.map(objective => ({ id: objective.id, current: objective.count, required: objective.count })) }],
    completedQuestIds: CONTENT.questList.filter(entry => entry.id !== quest.id).map(entry => entry.id),
    buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: "ship-fixture",
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
  };
  hud.message("session_ready", { player: { id: "fixture", name: character.name }, zone: { zoneId: "FARADAY_STATION", character, combat: null } });
  hud.show("ZONE");
  const dialog = document.querySelector<HTMLElement>(".dialog-panel")!;
  const { seen, check } = contracts();
  const has = (selector: string) => !!dialog.querySelector(selector);
  const heard = (cue: string) => cues.filter(name => name === cue).length;
  const done = () => hud.character()!.completedQuestIds.includes(quest.id);
  hud.message("dialog_open", { talk: "hud-first", npcId: quest.turnIn, step: { kind: "CONVERSATION" } });
  dialog.querySelector<HTMLElement>('.choice')!.click();
  hud.action("interact", true, true); hud.action("interact", true, true);
  const completions = () => commands.filter(command => command.op === "quest_complete");
  const ack = completions().at(-1)!.seq;
  check("hudGuard", completions().length, 1);
  // Complete answers at the press: handed in, closed and heard before the server says a word.
  check("hudPressAnswers", { hidden: dialog.hidden, done: done(), active: hud.character()!.quests.length, heard: heard("quest_complete"), pressed: hud.pressedQuest(quest.id) },
    { hidden: true, done: true, active: 0, heard: 1, pressed: true });
  // The server's refresh of the conversation comes before its result and stays closed.
  hud.message("dialog_open", { talk: "hud-first", npcId: quest.turnIn, step: { kind: "CONVERSATION" } });
  check("lateRefreshClosed", dialog.hidden, true);
  hud.message("command_result", { ack, status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  check("hudRefusalRestores", { hidden: dialog.hidden, primary: has(".primary"), chosen: has('[aria-checked="true"]'), denied: cues.includes("ui_deny"),
    active: hud.character()!.quests.length, pressed: hud.pressedQuest(quest.id) },
    { hidden: false, primary: true, chosen: true, denied: true, active: 1, pressed: false });
  hud.action("interact", true);
  const retryAck = completions().at(-1)!.seq;
  check("hudRetry", { completions: completions().length, hidden: dialog.hidden }, { completions: 2, hidden: true });
  hud.message("character_update", { quests: [], completedQuestIds: [...character.completedQuestIds, quest.id] });
  hud.message("command_result", { ack: retryAck, status: "APPLIED" });
  check("hudAppliedStaysClosed", { hidden: dialog.hidden, done: done(), pressed: hud.pressedQuest(quest.id) }, { hidden: true, done: true, pressed: false });
  hud.message("dialog_open", { talk: "hud-second", npcId: quest.turnIn, step: { kind: "CONVERSATION" } });
  check("hudExhaustedContactGreets", { actions: has(".quest-name, .primary, .quest-next"), greeting: dialog.querySelector(".npc-greeting:not([hidden])")?.textContent },
    { actions: false, greeting: CONTENT.npcs[quest.turnIn]!.greeting });
  hud.layers.find(layer => layer.open())?.back();
  check("explicitClose", { hidden: dialog.hidden, last: commands.at(-1)?.op }, { hidden: true, last: "talk_end" });
  // A refresh of an open conversation keeps the reward the player chose.
  hud.message("character_update", { quests: character.quests, completedQuestIds: character.completedQuestIds });
  hud.message("dialog_open", { talk: "hud-third", npcId: quest.turnIn, step: { kind: "CONVERSATION" } });
  dialog.querySelector<HTMLElement>('.choice')!.click();
  hud.message("dialog_open", { talk: "hud-third", npcId: quest.turnIn, step: { kind: "CONVERSATION" } });
  check("hudRefreshKeepsChoice", has('[aria-checked="true"]'), true);
  hud.layers.find(layer => layer.open())?.back();
  for (const completing of [false, true]) for (const refused of [false, true]) {
    const key = `${completing ? "complete" : "accept"}-${refused ? "refused" : "applied"}`, talk = `hud-${key}`;
    const npcId = completing ? quest.turnIn : quest.giver!;
    const nextState = completing
      ? { quests: [], completedQuestIds: [...character.completedQuestIds, quest.id] }
      : { quests: character.quests.map(progress => ({ ...progress, ready: false })), completedQuestIds: character.completedQuestIds };
    hud.message("character_update", { quests: completing ? character.quests : [], completedQuestIds: character.completedQuestIds });
    hud.message("dialog_open", { talk, npcId, step: { kind: "CONVERSATION" } });
    if (completing) dialog.querySelector<HTMLElement>('.choice')!.click();
    const cue = completing ? "quest_complete" : "quest_accept", cuesBefore = heard(cue);
    dialog.querySelector<HTMLButtonElement>(".primary")!.click();
    const pressed = commands.filter(command => command.op === "quest_accept" || command.op === "quest_complete").at(-1)!.seq;
    const state = hud.character()!;

    check(`pressAnswers-${key}`, { hidden: dialog.hidden, last: commands.at(-1)?.op, taken: completing ? state.completedQuestIds.includes(quest.id) : state.quests.some(entry => entry.questId === quest.id), heard: heard(cue) },
      { hidden: true, last: "talk_end", taken: true, heard: cuesBefore + 1 });
    if (refused) {
      hud.message("command_result", { ack: pressed, status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
      const restored = hud.character()!;
      check(`refusalRestores-${key}`, { hidden: dialog.hidden, primary: has(".primary"),
        taken: completing ? restored.completedQuestIds.includes(quest.id) : restored.quests.some(entry => entry.questId === quest.id) },
        { hidden: false, primary: true, taken: false });
    } else {
      hud.message("character_update", nextState);
      hud.message("command_result", { ack: pressed, status: "APPLIED" });
      check(`confirmationStaysClosed-${key}`, dialog.hidden, true);
      hud.message("dialog_open", { talk, npcId, step: { kind: "CONVERSATION" } });
      check(`lateRefreshStaysClosed-${key}`, dialog.hidden, true);
    }
  }
  return seen;
}
Object.assign(window, { questHudFixture });

function guidanceRolesFixture() {
  document.body.replaceChildren();
  const world = document.createElement("div");
  document.body.append(world);
  const position: [number, number, number] = [0, 0, 10];
  const objective = { id: "work", label: "Work", kind: "OBJECTIVE" as const, position, targetIds: [], tracked: false };
  const ping = { id: "ping", fromId: "friend", fromName: "Friend", zoneId: CONTENT.npcs.ROSA_ELLIS!.zone,
    position, durationMs: 5000, expiresAt: 5000 };
  const markers = createMarkers(world);
  markers.set([objective]);
  markers.pings([ping]);
  const map = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  map.classList.add("map-view");
  document.body.append(map);
  const groundMap = createMap(map, document.createElement("div"));
  groundMap.setZone(ping.zoneId);
  groundMap.update([0, 0, 0], 0, [objective]);
  groundMap.pings([ping]);
  const labels = createLabels({
    camera: () => ({ eye: [0, 2, 0], target: [0, 2, 10] }),
    project(point, out) { out.x = 100; out.y = 100 - point[1] * 24; return true; },
  } as ViewContext, {
    anchor(_id, _name, out) { out[0] = 0; out[1] = 2; out[2] = 10; return true; },
    yaw: () => 0, presence: () => 1, body: () => false,
  }, world);
  labels.sync([{ id: "elite", name: "Elite enemy", kind: "ENEMY", rank: "ELITE" }], {
    position: [0, 0, 0], visible: true, localId: null, localLevel: 1, selectedId: null,
    now: performance.now(), serverNow: 0, occluders: { along: () => [] }, departing: [],
  });
  const read = (root: ParentNode, selector: string) => {
    const svg = root.querySelector<SVGSVGElement>(`${selector} .emblem`)!;
    if (!svg) throw new Error(`Missing ${selector} guidance mark`);
    return {
      drawing: [...svg.querySelectorAll("path")].map(path => [path.getAttribute("d"),
        path.getAttribute("fill") === "none" ? "open" : "filled", path.getAttribute("stroke-width") ?? "0"].join(":")).join("|"),
      paints: [...svg.querySelectorAll("path")].map(path => {
        const style = getComputedStyle(path);
        return `${style.fill}/${style.stroke}`;
      }),
    };
  };
  return {
    quest: read(world, ".world-marker-area:not(.world-marker-ping)"),
    worldPing: read(world, ".world-marker-ping"),
    mapPing: read(map, ".map-ping"),
    elite: read(world, ".plate-rank"),
  };
}
Object.assign(window, { guidanceRolesFixture });
