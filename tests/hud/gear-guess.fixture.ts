import { mountHud, type HudHost } from "../../src/client/hud";
import { carrySource, dropCarried, lift } from "../../src/client/hud/carry";
import { resolveKit } from "../../src/shared/abilities";
import type { CharacterView, CombatView, Entity, Stack } from "../../src/shared/protocol";

const still = (x: number, z: number): Entity["motion"] => ({
  position: [x, 0, z], velocity: [0, 0, 0], orientation: [0, 0, 0, 1],
  acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
});
const stack = (instanceId: string, itemId: string, count = 1): Stack => ({ instanceId, itemId, count });

/** A captain with a weapon in hand, a spare weapon and two ore stacks in the bags, and a wreck beside them; `offline`, nothing sends. */
function gearFixture(full = false, offline = false) {
  const kit = resolveKit("WARDEN_SIDEARM");
  const root = document.querySelector<HTMLElement>("#hud")!;
  const self: Entity = { id: "captain", name: "Captain", kind: "PLAYER", motion: still(0, 0), asOf: 1000 };
  const wreck: Entity = { id: "wreck-1", name: "Wreck", kind: "CORPSE", motion: still(0, -1.5), asOf: 1000, tag: { loot: true, xp: false, quest: false } };
  const entities = new Map([self, wreck].map(entity => [entity.id, entity]));
  /** What the tests read: every command but `completion_open`, the Progress book's query; sequence numbers count the others only. */
  const commands: { seq: number; op: string; d: unknown }[] = [];
  /** Every command the HUD tried to send, sent or not. */
  const attempted: string[] = [];
  const cues: string[] = [], feedback: string[] = [], menus: string[] = [];
  const host: HudHost = {
    send(op, d) {
      attempted.push(op);
      if (offline) return 0;
      const seq = commands.length + 1;
      if (op !== "completion_open") commands.push({ seq, op, d });
      return seq;
    },
    offline: () => offline,
    now: () => 1000, selfId: () => self.id, entity: id => entities.get(id), entities: () => [...entities.values()], seen: () => null,
    position: () => [0, 0, 0], moving: () => false, heading: () => Math.PI, cameraYaw: () => 0, groundAt: () => null, reticle: () => {}, ray: () => null, pieceOn: () => null, decorate: () => {}, prefetchDecor() {}, floatAnchor: () => false,
    cue(name) { cues.push(name); },
    chip: () => null,
    feedback(text) { feedback.push(text); },
    notice() {}, focus() {}, targetChanged() {}, panelShown() {}, unitMenu(id) { menus.push(id); }, travel() { return 0; },
    prepareTravel() {}, logoutRunning() {}, logoutReady() {},
  };
  const slots: (Stack | null)[] = Array.from({ length: 16 }, () => null);
  slots[0] = stack("spare", "BAYWARD_PULSE_GUN");
  slots[1] = stack("ore-a", "IRON_ORE", 3);
  slots[2] = stack("ore-b", "IRON_ORE", 2);
  if (full) for (let at = 3; at < slots.length; at++) slots[at] = stack(`full-${at}`, "BAYWARD_PULSE_GUN");
  const character: CharacterView = {
    id: self.id, name: "Captain", level: 20, xp: 0, xpToNext: 100, credits: 0,
    bags: [null, null, null, null], slots,
    equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
      COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null },
    weapon: stack("held", "WARDEN_SIDEARM"),
    quests: [], completedQuestIds: [], buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: "ship-fixture",
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
  };
  const combat: CombatView = {
    shields: { value: 100, max: 100, regenPerSecond: 0, asOf: 1000 }, meters: {},
    inCombat: false, defeated: false, haste: 0,
    cycle: { startAt: 0, endsAt: 0 }, cooldowns: {}, cast: null, queued: null, statuses: [],
    auto: kit.auto ? { abilityId: kit.auto.id, targetId: null, remaining: 0, asOf: 1000 } : null, bar: kit.abilities.map(({ id }) => id),
  };
  const settings = { interactOnTarget: false, autoLoot: false, centredFrames: false };
  const hud = mountHud(root, host, settings);
  hud.message("session_ready", { player: self, zone: { zoneId: "ELLIS_YARD", character, combat } });
  hud.show("ZONE");
  hud.toggle("bags");
  hud.toggle("character");
  hud.frame(performance.now());
  // Opening the panels above is heard and asks for nothing the cases count; they count only what their own presses do.
  cues.length = 0;
  attempted.length = 0;
  return {
    hud, commands, attempted, cues, feedback, settings, menus,
    /** The stack in bag slot `from` let go on bag slot `to`, by the pointer's own path. */
    drop(from: number, to: number) {
      const source = document.createElement("div");
      carrySource(source, { lift: () => ({ kind: "SLOT", index: from, stack: hud.character()!.slots[from]! }), away: () => {} });
      lift(source);
      dropCarried(document.querySelector(`.bags-panel [data-index="${to}"]`));
    },
    ack(seq: number, status: "APPLIED" | "REJECTED" = "APPLIED", reason?: string) {
      hud.message("command_result", { ack: seq, status, ...(reason ? { reason } : {}) });
    },
    /** What the player sees of the bags: each slot's item and count. */
    bags() { return hud.character()!.slots.map(slot => slot && `${slot.itemId}×${slot.count}`); },
    /** The abilities on the bar, by name. */
    bar() { return [...document.querySelectorAll<HTMLElement>(".tile.ability")].map(tile => tile.dataset.name); },
    lootRows() { return [...document.querySelectorAll<HTMLElement>(".loot-row")].map(row => row.dataset.index); },
    lootShown() { return !document.querySelector<HTMLElement>(".loot-panel")!.hidden; },
  };
}

Object.assign(window, { gearFixture });
