import { CONTENT, type Item, type Quest } from "../../src/shared/content";
import type { CharacterView, CombatView, QuestProgress } from "../../src/shared/protocol";
import { EQUIPMENT_SLOTS } from "../../src/shared/gear";
import { BAR_SLOTS } from "../../src/shared/content";
import { npcQuestEntries } from "../../src/shared/quests";
import { mountHud, type HudHost } from "../../src/client/hud";
import { objectiveMarkers } from "../../src/client/hud/objectives";
import { layoutHudNow } from "../../src/client/hud/layout";
import { itemTip } from "../../src/client/hud/tooltip";
import { SAVED_BAR_PREFIX } from "../../src/client/hud/bar";
import "../../src/client/style.css";

const item: Item = { id: "FIXTURE_STARTER", name: "Recovered flight log", kind: "QUEST", icon: "item.quest" };
const quest: Quest = {
  id: "FIXTURE_FOUND_QUEST", name: "A signal worth following", level: 1,
  starter: { item: item.id, enemies: ["SCOUT_DRONE"] }, turnIn: "ROSA_ELLIS", prerequisites: ["YOUR_SHIP"],
  objectives: [{ id: "REPORT", kind: "GET", target: item.id, place: { kind: "GROUND", zone: "FARADAY_STATION", target: "ROSA_ELLIS" }, count: 1, label: "Bring the flight log to Rosa Ellis" }],
  rewards: { xp: 50, credits: 25 }, text: { offer: "The damaged flight log still holds a clear signal. Rosa Ellis may know who sent it.", complete: "You found their signal." },
};
const content = CONTENT as unknown as { quests: Record<string, Quest>; questList: Quest[]; items: Record<string, Item> };
content.items[item.id] = item;
content.quests[quest.id] = quest;
content.questList.push(quest);
const progress: QuestProgress = { questId: quest.id, ready: true, objectives: [{ id: "REPORT", current: 1, required: 1 }] };

function mountStarter(scene: "ZONE" | "INTERIOR" | "HELM" = "ZONE", state = "available") {
  document.body.replaceChildren();
  const root = document.createElement("div");
  document.body.append(root);
  const commands: { ack: number; op: string; d: unknown }[] = [], feedback: string[] = [], cues: string[] = [];
  let sequence = 0;
  const host: HudHost = {
    // The Progress book's own query, asked at entry, is no part of a quest offer.
    send(op, d) { if (op !== "completion_open") commands.push({ ack: ++sequence, op, d }); return sequence; },
    offline: () => false,
    now: () => 1000, selfId: () => "starter-fixture", entity: () => undefined, entities: () => [], seen: () => null,
    position: () => [0, 0, 0], heading: () => 0, cameraYaw: () => 0, groundAt: () => null, reticle: () => {}, ray: () => null, pieceOn: () => null, decorate: () => {}, prefetchDecor() {}, floatAnchor: () => false,
    moving: () => false,
    notice() {}, feedback(text) { feedback.push(text); }, cue(name) { cues.push(name); }, focus() {}, targetChanged() {}, panelShown() {}, unitMenu() {},
    chip: () => null,
    travel() { return 0; }, prepareTravel() {}, logoutRunning() {}, logoutReady() {},
  };
  const character: CharacterView = {
    id: "starter-fixture", name: "Starter offer fixture", level: 1, xp: 0, xpToNext: 100, credits: 0,
    bags: [null, null, null, null], slots: [{ instanceId: "found-log", itemId: item.id, count: 1 }, ...Array.from({ length: 15 }, () => null)],
    equipment: Object.fromEntries(EQUIPMENT_SLOTS.map(slot => [slot, null])) as CharacterView["equipment"], weapon: null,
    quests: state === "active" ? [progress] : [],
    completedQuestIds: state === "prerequisite" ? [] : state === "done" ? ["YOUR_SHIP", quest.id] : ["YOUR_SHIP"],
    buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: "ship-fixture",
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
  };
  localStorage.setItem(`${SAVED_BAR_PREFIX}starter-fixture.FISTS`, JSON.stringify(Array.from({ length: BAR_SLOTS }, (_, index) => index === 0 ? { kind: "ITEM", id: item.id } : null)));
  const hud = mountHud(root, host, { interactOnTarget: false, autoLoot: false, centredFrames: false });
  const combat: CombatView = {
    shields: { value: 100, max: 100, regenPerSecond: 0, asOf: 1000 }, meters: {},
    inCombat: false, defeated: false, haste: 0,
    cycle: { startAt: 0, endsAt: 0 }, cooldowns: {}, cast: null, queued: null, auto: null, statuses: [], bar: [],
  };
  hud.message("session_ready", { player: { id: "starter-fixture", name: character.name }, zone: { zoneId: "FARADAY_STATION", character, combat } });
  if (scene !== "ZONE") {
    hud.message("shard_changed", {});
    hud.message("character", character);
  }
  hud.show(scene);
  hud.toggle("bags");
  const panel = document.querySelector<HTMLElement>(".dialog-panel")!;
  const use = () => document.querySelector<HTMLElement>('.bags-panel .bag-grid [data-index="0"]')!
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const read = () => {
    layoutHudNow();
    const accept = panel.querySelector<HTMLButtonElement>(".primary");
    return { open: !panel.hidden, visible: panel.checkVisibility(),
      sections: [...panel.querySelectorAll(".quest-section-title")].map(el => el.textContent),
      itemIcon: !!panel.querySelector(".item-offer-icon .stand-in"), npcPortrait: !!panel.querySelector(".monogram"),
      accept: accept?.textContent, disabled: accept?.disabled,
      logged: hud.character()?.quests.some(entry => entry.questId === quest.id) ?? false,
      held: hud.character()?.slots.some(stack => stack?.itemId === item.id) ?? false,
      commands: [...commands], feedback: [...feedback], cues: [...cues] };
  };
  return {
    use, read,
    accept() { panel.querySelector<HTMLButtonElement>(".primary")?.click(); },
    bar() { document.querySelector<HTMLButtonElement>(".hud-bar .tile.item")!.click(); },
    ack(rejected = false) {
      const command = [...commands].reverse().find(entry => entry.op === "quest_accept")!;
      hud.message("command_result", rejected ? { ack: command.ack, status: "REJECTED", reason: "QUEST_UNAVAILABLE" } : { ack: command.ack, status: "APPLIED" });
    },
    active() { hud.message("character_update", { quests: [progress], slots: Array.from({ length: 16 }, () => null) }); },
    frame() { hud.frame(1000); },
    /** What the ground HUD shows now: the bar, XP bar, objective tracker and player frame. */
    look() {
      layoutHudNow();
      const shown = (selector: string) => document.querySelector<HTMLElement>(selector)!.checkVisibility({ checkVisibilityCSS: true });
      return { bar: shown(".ground-hud .hud-bar:not(.space-bar)"), xp: shown(".ground-hud .xp-bar"), tracker: shown(".quest-tracker"), frame: shown(".ground-hud .player-frame:not(.fh-defense)") };
    },
    /** The server moves the captain off the zone: its `shard_changed`, then the new place's `session_ready`, before the scene changes. */
    leave(stage: "shard" | "session") {
      hud.message("shard_changed", {});
      if (stage === "session") hud.message("session_ready", { player: { id: "starter-fixture", name: character.name } });
      hud.frame(1000);
    },
    close() { panel.querySelector<HTMLButtonElement>(".close")?.click(); },
    escape() { hud.layers.find(layer => layer.open())?.back(); },
    windows() { hud.toggle("character"); hud.toggle("questLog"); },
    tips() {
      return [character, { ...character, quests: [progress] }, { ...character, completedQuestIds: ["YOUR_SHIP", quest.id] }]
        .map(owner => itemTip(item.id, { owner }).lines.map(line => line.text));
    },
    offers() {
      const availableCharacter = { ...character, quests: [], completedQuestIds: CONTENT.questList.filter(entry => entry.id !== quest.id).map(entry => entry.id) };
      return { entries: npcQuestEntries(quest.turnIn, availableCharacter).filter(entry => entry.questId === quest.id),
        marks: objectiveMarkers(availableCharacter, "FARADAY_STATION") };
    },
  };
}
Object.assign(window, { mountStarter });
