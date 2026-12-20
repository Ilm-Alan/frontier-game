import { mountHud, type HudHost } from "../../src/client/hud";
import { SAVED_BAR_PREFIX } from "../../src/client/hud/bar";
import { BAR_SLOTS } from "../../src/shared/content";
import { kitUses, resolveKit } from "../../src/shared/abilities";
import type { CharacterView, CombatView, Entity } from "../../src/shared/protocol";
import { installLauncherFixture, type LauncherFixture } from "../launcher-fixture";

const stationary = (x: number, z: number): Entity["motion"] => ({
  position: [x, 0, z], velocity: [0, 0, 0], orientation: [0, 0, 0, 1],
  acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
});

let launcherFixture: LauncherFixture | undefined;
function groundLauncherFixture(firstAbility?: string) {
  launcherFixture ??= installLauncherFixture();
  return groundAutoFixture(5, launcherFixture.itemId, firstAbility);
}
function cleanupLauncherFixture() {
  launcherFixture?.cleanup();
  launcherFixture = undefined;
}

function groundAutoFixture(distance = 5, weaponId = "BAYWARD_PULSE_GUN", firstAbility?: string) {
  const root = document.querySelector<HTMLElement>("#hud")!;
  const kit = resolveKit(weaponId);
  const auto = kit.abilities.find(ability => ability.kind === "AUTO");
  const self: Entity = { id: "captain", name: "Captain", kind: "PLAYER", motion: stationary(0, 0), asOf: 1000 };
  const enemies: Entity[] = ["enemy-a", "enemy-b", "enemy-c"].map((id, index): Entity => ({
    id, name: id, kind: "ENEMY", motion: stationary(index, -distance), asOf: 1000,
  }));
  const entities = new Map([self, ...enemies].map(entity => [entity.id, entity]));
  /** What the press tests read: every command but `completion_open`, the Progress book's own query; sequence numbers count the others only. */
  const commands: { seq: number; op: string; d: unknown }[] = [];
  let moving = false;
  /** What the screen last drew of an enemy (the host's `seen`), set by a test; absent until drawn. */
  const drawn = new Map<string, { at: number; motion: Entity["motion"] }>();
  const host: HudHost = {
    send(op, d) {
      const seq = commands.length + 1;
      if (op !== "completion_open") commands.push({ seq, op, d });
      return seq;
    },
    offline: () => false,
    now: () => 1000, selfId: () => self.id, entity: id => entities.get(id), entities: () => [...entities.values()],
    seen: id => drawn.get(id) ?? null,
    position: () => [0, 0, 0], heading: () => Math.PI, cameraYaw: () => 0, groundAt: () => null, reticle: () => {}, ray: () => null, pieceOn: () => null, decorate: () => {}, prefetchDecor() {}, floatAnchor: () => false,
    moving: () => moving,
    movementDirection: () => [-1, 0, 0],
    notice() {}, feedback() {}, cue() {}, focus() {}, targetChanged() {}, panelShown() {}, unitMenu() {}, travel() { return 0; }, prepareTravel() {}, logoutRunning() {}, logoutReady() {},
    chip: () => null,
  };
  const character: CharacterView = {
    id: self.id, name: "Captain", level: 6, xp: 0, xpToNext: 100, credits: 0,
    bags: [null, null, null, null], slots: Array.from({ length: 16 }, () => null),
    equipment: { MATRIX: null, PLATING: null, DAMPENER: null, CONDUIT: null, STABILISER: null, RELAY: null, OPTICS: null,
      COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null },
    weapon: { instanceId: "weapon", itemId: weaponId, count: 1 },
    quests: [], completedQuestIds: [], buyback: [], discoveries: [], padIds: [], cooldowns: {}, buffs: [], shipId: "ship-fixture",
    unlocks: { HULL: [], ROOM: [], UPGRADE: [], DECOR: [], MOOD: [] }, music: { unlocked: [] },
  };
  const combat: CombatView = {
    shields: { value: 100, max: 100, regenPerSecond: 0, asOf: 1000 },
    meters: kitUses(kit, "ENERGY") ? { ENERGY: { value: 1000, max: 1000, regenPerSecond: 5, asOf: 1000 } } : {},
    inCombat: false, defeated: false, haste: 0,
    cycle: { startAt: 0, endsAt: 0 }, cooldowns: {}, cast: null, queued: null, statuses: [],
    auto: auto ? { abilityId: auto.id, targetId: null, remaining: 0, asOf: 1000 } : null,
    bar: auto ? [auto.id, ...kit.abilities.filter(ability => ability.id !== auto.id).map(ability => ability.id)] : kit.abilities.map(ability => ability.id),
  };
  if (firstAbility) localStorage.setItem(`${SAVED_BAR_PREFIX}${self.id}.${weaponId}`,
    JSON.stringify(Array.from({ length: BAR_SLOTS }, (_, index) => index === 0 ? { kind: "ABILITY", id: firstAbility } : null)));
  const settings = { interactOnTarget: false, autoLoot: false, centredFrames: false };
  const hud = mountHud(root, host, settings);
  hud.message("session_ready", { player: self, zone: { zoneId: "ELLIS_YARD", character, combat } });
  hud.show("ZONE");
  hud.frame(performance.now());
  return {
    hud, commands, entities, settings, drawn,
    move(on: boolean) { moving = on; },
    press(abilityId: string) {
      hud.action(`ability${combat.bar.indexOf(abilityId) + 1}` as Parameters<typeof hud.action>[0], true);
    },
    update(change: Partial<CombatView>) { hud.message("combat", change); hud.frame(performance.now()); },
    start() { hud.action("ability1", true); },
    button() { return document.querySelector<HTMLButtonElement>(".tile[data-auto]")!; },
    // The test controls server timing independently of outbound intent; send never mutates HUD state.
    publish(targetId: string | null) { hud.message("combat", { auto: { ...combat.auto!, targetId } }); },
    ack(seq: number) { hud.message("command_result", { ack: seq, status: "APPLIED" }); },
  };
}

Object.assign(window, { groundAutoFixture, groundLauncherFixture, cleanupLauncherFixture });
