import { nameplateChildren, nameplateClass, plateBar } from "./plate";
import type { ActionId, CharacterView, CombatView, CompletionSummary, Entity, EventId, SpaceSession, Stack, Unlocks, Vec3, ServerEvents } from "../../shared/protocol";
import { BAR_ROW, CONTENT, STARTER_HELM, STARTER_HULL, STARTER_ROOM, UPGRADE_KINDS, type UpgradeKind } from "../../shared/content";
import type { MusicTrack } from "../../shared/audio-content";
import type { Quest } from "../../shared/content";
import { buildCompletionSummary } from "../../shared/completion";
import { EQUIPMENT_SLOTS, MOD_SOCKETS } from "../../shared/gear";
import { characterEquipmentCombat, characterEquipmentFixture } from "./gallery-character";
import { resolveKit, resourceDef } from "../../shared/abilities";
import { buyPrice, vendorStock } from "../../shared/vendors";
import { characterStats } from "../../shared/rules";
import { SOL } from "../../shared/space";
import { attachmentOptions, cabinDoorways, starterInterior, transformDeck, type ShipInterior } from "../../shared/interior";
import { activeUpgrades, upgradeLine } from "../../shared/ship-upgrades";
import { capacityOf } from "../../shared/ship-stats";
import { SOL_RACES } from "../../shared/race";
import type { ArcadeView } from "../../shared/arcade";
import { digSeed } from "../../shared/paydirt";
import { WORLD_MUSIC_TRACKS } from "../../shared/music";
import { loadPaintedArt } from "./art";
import { applyUiScale, defaultSettings } from "../input/settings";
import { holdTouchMode } from "../input/touch-mode";
import { mountTouchControls } from "../input/touch";
import { mountHud, type Hud, type HudHost } from "./index";
import { SAVED_BAR_PREFIX } from "./bar";
import { BAR_COLUMNS } from "./bar-slot";
import { cancelCarry, dropCarried, lift } from "./carry";
import { forgetCharacterUi } from "../character-ui-memory";
import { objectiveUpdates } from "./quests";
import "../style.css";
import shellSource from "../index.html" with { type: "text" };
import { createChat } from "../ui/chat";
import { createNotices } from "../ui/notices";
import { applyHudLayout, XP_COLOURS } from "../input/settings";
import { GALLERY_LINES, galleryAboard, galleryHelm, galleryHelmFrame, LOST_SALVAGE } from "./gallery-helm";
import { galleryShell } from "./gallery-shell";
import { layoutHudNow } from "./layout";
import { fillMarks } from "./marks";
import { defaultBindings, rebind, refreshKeyHints, setBindings, type Action } from "../input/bindings";
import { createMarkers } from "../view/markers";
import { createMap } from "../ui/map";
import { createMapWindow } from "../ui/map-window";
import { zonePlaces } from "../../shared/discovery";
import type { ObjectiveMarker } from "./objectives";
import { createSettingsPanel } from "../input/settings-panel";
import { preventMenuKeyboard } from "../input/keys";
import { routeMenu, type MenuAction } from "../input/menus";
import { createFeedback } from "../ui/feedback";
import type { FeedbackDiagnostics } from "../../shared/feedback";
import { getTooltip } from "./tooltip";
import { worldTip } from "./interaction";
import { createAuth } from "../ui/auth";
import type { CreationPreview } from "../view/menu";
import { createLabels } from "../view/labels";
import type { ViewContext } from "../view/context";

const NOW = 1_000_000;
const SELF = "player-1";
const params = new URLSearchParams(location.search);
const panel = params.get("panel") ?? "overview";

const stack = (itemId: string, count = 1, n = 0): Stack => ({ instanceId: `${itemId}-${n}`, itemId, count });
const meter = (value: number, max: number, regenPerSecond = 0) => ({ value, max, regenPerSecond, asOf: NOW });
const motion = (position: Vec3) => ({
  position, velocity: [0, 0, 0] as Vec3, orientation: [0, 0, 0, 1] as [number, number, number, number],
  acceleration: [0, 0, 0] as Vec3, angularVelocity: [0, 0, 0] as Vec3, locomotion: "GROUNDED" as const,
});

function character(overrides: Partial<CharacterView> = {}): CharacterView {
  const slots: (Stack | null)[] = Array.from({ length: 16 + 6 + 4 + 4 }, () => null);
  const put: [number, Stack][] = [
    [0, stack("SHIELD_JOLT", 3)], [1, stack("QUICKWIRE_TONIC", 2)], [2, stack("BULKHEAD_TONIC", 1)],
    [3, stack("WARDEN_SIDEARM")], [4, stack("SURVEYOR_STABILISER")], [5, stack("BLUEPRINT_CRUISE_ENGINE")],
    [6, stack("FUSE_CLIP", 5)], [7, stack("BRAKE_SHOE", 4)], [8, stack("SPRAY_NOZZLE", 3)], [9, stack("CUTTER_CONTACTS", 5)],
    [10, stack("CLOCKWORK_MUSIC_BOX")], [11, stack("SHEARS_CAB_PLATE")], [12, stack("HYDRAULIC_RAM", 2)],
    [13, stack("HULL_NIGHT_RUNNER_WAYFARER")], [16, stack("WELD_TIP", 5)], [17, stack("ARC_CELL", 4)], [18, stack("BLADE_SEGMENT", 2)],
    [14, stack("ORDER_CHIP", 4)], [15, stack("BALLAST_CELL")],
    [19, stack("FARADAY_BREAKFAST", 4)], [20, stack("SHIPS_BISCUIT", 5)], [21, stack("TYCHO_PLUM", 2)], [22, stack("GANTRY_PIE", 3)],
    [23, stack("FOCUS_JOLT", 5)], [24, stack("DOCKSIDE_SMOKE", 2)], [25, stack("BITTER_ORANGE")], [26, stack("LAMPLIGHTER_TONIC")], [27, stack("SLEDGE_TONIC", 2)],
  ];
  for (const [index, item] of put) slots[index] = item;
  return {
    id: "gallery-captain", name: "Adelinde", level: 6, xp: 1830, xpToNext: 3100, credits: 1284,
    bags: [stack("CARGO_DUFFEL"), stack("SURVEY_SATCHEL"), stack("SURVEY_SATCHEL", 1, 1), null],
    slots,
    equipment: {
      MATRIX: null, PLATING: stack("SURVEYOR_PLATING"), DAMPENER: null, CONDUIT: null,
      STABILISER: null, RELAY: null, OPTICS: stack("DEEP_SURVEY_OPTICS"),
      COOLANT: null, CAPACITOR: null, REACTOR: stack("SHIELDED_REACTOR"), SERVOS: null,
      GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null,
    },
    weapon: stack("PROTOTYPE_PLASMA_SMG"),
    quests: [
      { questId: "CLEAR_THE_GARDEN_LINES", objectives: [{ id: "SPRAYERS_DOWN", current: 4, required: 4 }, { id: "VALVE_WEST", current: 1, required: 1 }, { id: "VALVE_SOUTH", current: 0, required: 1 }, { id: "VALVE_EAST", current: 0, required: 1 }], ready: false },
      { questId: "OPEN_THE_HOUSING", objectives: [{ id: "CUTTERS_DOWN", current: 4, required: 4 }, { id: "HOUSING", current: 1, required: 1 }, { id: "DESK", current: 0, required: 1 }], ready: false },
      { questId: "LOCKOUT", objectives: [{ id: "WEST", current: 1, required: 1 }, { id: "EAST", current: 1, required: 1 }], ready: true },
    ],
    completedQuestIds: ["YOUR_SHIP", "MAGPIE"],
    buyback: [],
    discoveries: [], padIds: [], cooldowns: {}, shipId: "ship-1",
    buffs: [
      { itemId: "QUICKWIRE_TONIC", startAt: NOW - 4000, endsAt: NOW + 16_000 },
      { itemId: "FARADAY_BREAKFAST", startAt: NOW - 600_000, endsAt: NOW + 1_200_000 },
      { itemId: "TYCHO_PLUM", startAt: NOW - 120_000, endsAt: NOW + 1_680_000 },
    ],
    unlocks: { HULL: [STARTER_HULL], ROOM: ["BRIDGE", "LOUNGE"], UPGRADE: ["CRUISE_ENGINE", "BOOST_THRUSTERS", "BRAKING_JETS"], DECOR: ["DECOR_FERN"], MOOD: [] },
    music: { unlocked: ["music_station_piano", "music_helm_drift"] },
    ...overrides,
  };
}

/** The largest inventory: four Expedition Packs, 72 slots, most of them stacked. */
function fullInventory(): CharacterView {
  const kinds = Object.values(CONTENT.items).filter(item => item.kind !== "BAG" && item.kind !== "DECOR").map(item => item.id);
  return character({ credits: 12_480, bags: [stack("EXPEDITION_PACK"), stack("EXPEDITION_PACK", 1, 1), stack("EXPEDITION_PACK", 1, 2), stack("EXPEDITION_PACK", 1, 3)],
    slots: Array.from({ length: 16 + 4 * 14 }, (_, index) => index % 9 === 8 ? null : stack(kinds[index % kinds.length]!, 1 + index % 7, index)) });
}

/** Every room design in the library, helms included. */
const ALL_ROOMS = Object.keys(CONTENT.rooms);

function galleryInterior(): ShipInterior { return galleryChain([STARTER_ROOM]); }
/** The gallery cabin with a jukebox by the helm playing `track`. */
function jukeboxInterior(track: MusicTrack): ShipInterior {
  const interior = galleryInterior();
  return { ...interior, music: track, placements: [...interior.placements, { id: "jukebox", item: "DECOR_JUKEBOX", room: STARTER_HELM, at: [2.5, 4.75], turn: 0 }] };
}

/** The starter helm with `designs` each joined at the first doorway that takes it, in order. */
function galleryChain(designs: readonly string[]): ShipInterior {
  let interior = starterInterior();
  for (const design of designs) {
    if (!interior.rooms.some(room => room.design === design)) interior = { ...interior, rooms: [...interior.rooms, { design, placement: null }] };
    const fit = ([0, 1, 2, 3] as const).flatMap(turn => attachmentOptions(interior, design, turn))[0];
    if (fit) interior = { ...interior, rooms: interior.rooms.map(room => room.design === design ? { ...room, placement: fit.placement } : room) };
  }
  return interior;
}

/** Tiers learned of each ladder in the `ship` fixture: some climbed, some stock, Loot at its top. */
const GALLERY_SHIP_TIERS: Readonly<Partial<Record<UpgradeKind, number>>> = { DAMAGE: 2, FIRE_RATE: 1, SHIELDS: 1, SPEED: 3, ACCEL: 2, BRAKES: 1, WARP: 1, SCOOP: 2, CABIN: 1 };
/** Hulls owned in the `ship` fixture: some of each model, the rest still to find. */
const GALLERY_SHIP_HULLS = ["MAIDEN_WAYFARER", "RUST_BUCKET_WAYFARER", "KINGFISHER", "BRASS_TIDE_VOYAGER", "POSTMASTER", "ORCHARD_PIONEER", "SURVEY_PIONEER", "AURORA_PATHFINDER"];
/** The Ship window open aboard: some tiers learned across the ladders, some hulls owned. */
function galleryShip() {
  const unlocks: Unlocks = { HULL: GALLERY_SHIP_HULLS, ROOM: ["BRIDGE", "LOUNGE"], DECOR: [], MOOD: [],
    UPGRADE: UPGRADE_KINDS.flatMap(kind => upgradeLine(kind).slice(0, GALLERY_SHIP_TIERS[kind] ?? 0).map(upgrade => upgrade.id)) };
  const captain = character({ unlocks });
  setShellScene("INTERIOR");
  aboard(captain);
  const upgrades = activeUpgrades(new Set(unlocks.UPGRADE));
  hud.message("ship_customization", { ship: { shipId: "ship-1", hullId: "ORCHARD_PIONEER", upgrades, capacity: capacityOf(upgrades), interior: galleryInterior() } });
  hud.action("ship", true);
}

function combat(overrides: Partial<CombatView> = {}): CombatView {
  return {
    shields: meter(842, 1210), meters: { FOCUS: meter(64, 100), SURGE: meter(3, 5, 0) }, inCombat: true, defeated: false, haste: 0.04,
    cycle: { startAt: NOW - 400, endsAt: NOW + 600 },
    cooldowns: { POWER_BURST: { startAt: NOW - 2000, endsAt: NOW + 4000 }, OVERCLOCK: { startAt: NOW - 30_000, endsAt: NOW + 52_000 } },
    cast: null, queued: null,
    auto: { abilityId: "PULSE_ROUNDS", targetId: "enemy-1", remaining: 0, asOf: NOW },
    statuses: [
      { id: "OVERCLOCK", abilityId: "OVERCLOCK", sourceId: SELF, startAt: NOW - 3000, endsAt: NOW + 5200 },
      { id: "TONIC", abilityId: "QUICKWIRE_TONIC", sourceId: SELF, startAt: NOW - 4000, endsAt: NOW + 16_000 },
      { id: "FOOD", abilityId: "FARADAY_BREAKFAST", sourceId: SELF, startAt: NOW - 600_000, endsAt: NOW + 1_200_000 },
      { id: "FOOD", abilityId: "TYCHO_PLUM", sourceId: SELF, startAt: NOW - 120_000, endsAt: NOW + 1_680_000 },
    ],
    bar: resolveKit("PROTOTYPE_PLASMA_SMG").abilities.map(({ id }) => id),
    ...overrides,
  };
}

const entities = new Map<string, Entity>();
const put = (entity: Entity) => {
  if (entity.kind === "NPC" && !entity.shields) {
    const shields = characterStats(1, null, []).maxShields;
    entity.shields = meter(shields, shields);
  }
  return entities.set(entity.id, entity);
};
put({ id: SELF, kind: "PLAYER", name: "Adelinde", level: 4, motion: motion([0, 0, 0]), asOf: NOW });
put({
  id: "enemy-1", kind: "ENEMY", name: "Industrial Cutter", level: 5, motion: motion([1.5, 0, -6]), asOf: NOW, enemyId: "INDUSTRIAL_CUTTER",
  hostile: true, shields: meter(1460, 2300), state: "ACTIVE", inCombat: true,
  cast: { actionId: 1 as ActionId, abilityId: "SWEEP", targetId: SELF, startAt: NOW - 900, endAt: NOW + 700, mobile: false },
  statuses: [
    { id: "DISORIENTED", abilityId: "BLINDING_BURST", sourceId: SELF, startAt: NOW - 1000, endsAt: NOW + 3000 },
    { id: "BURNING", abilityId: "INCENDIARY_ROUNDS", sourceId: SELF, startAt: NOW - 2000, endsAt: NOW + 6000, ticks: 3 },
  ],
});
put({ id: "npc-mara", kind: "NPC", name: "Mara Ellis", motion: motion([-2, 0, -2]), asOf: NOW, npcId: "MARA_ELLIS" });
put({ id: "npc-qm", kind: "NPC", name: "Quartermaster", motion: motion([-2.5, 0, 1]), asOf: NOW, npcId: "QUARTERMASTER" });
put({ id: "npc-adam", kind: "NPC", name: "Adam Sol", motion: motion([-3, 0, 0]), asOf: NOW, npcId: "ADAM_SOL" });
put({ id: "npc-dot", kind: "NPC", name: "Dot Calloway", motion: motion([-2, 0, 1]), asOf: NOW, npcId: "DOT_CALLOWAY" });
put({ id: "wreck-1", kind: "CORPSE", name: "Maintenance Drone", level: 2, motion: motion([2, 0, -2]), asOf: NOW, enemyId: "MAINTENANCE_DRONE", tag: { loot: true, xp: true, quest: false } });
/** The ground's rank fixture (`ranks`), against the gallery captain's level 6: name, enemy, level and rank, one of each. */
const GROUND_RANKED = [["Industrial Cutter", "INDUSTRIAL_CUTTER", 3, undefined], ["Shears", "SHEARS", 6, "PRIME"],
  ["Heavy Loader", "HEAVY_LOADER", 9, "ELITE"], ["Welding Drone", "WELDING_DRONE", 7, "BOSS"]] as const;

const sent: { op: string; d: unknown }[] = [];
let seq = 0;
/** Where the captain stands (their predicted feet): a fixture may move them to a doorway. */
let galleryAt: Vec3 = [0, 0, 0];
const host: HudHost = {
  send(op, d) {
    sent.push({ op, d });
    return ++seq;
  },
  offline: () => false,
  now: () => NOW,
  selfId: () => SELF,
  entity: (id) => entities.get(id),
  entities: () => entities.values(),
  seen: () => null,
  position: () => galleryAt,
  moving: () => false,
  // As if a nameplate stood 2.1 m over the feet, by the gallery's own projection.
  floatAnchor(id, out) {
    const position = entities.get(id)?.motion.position;
    if (!position) return false;
    out.x = innerWidth / 2 + position[0] * 70;
    out.y = innerHeight * 0.62 - (position[1] + 2.1) * 70 + position[2] * 22;
    return true;
  },
  groundAt: () => null,
  reticle: () => {},
  ray: () => null,
  pieceOn: () => null,
  decorate: () => {},
  prefetchDecor: () => {},
  heading: () => Math.PI,
  cameraYaw: () => 0,
  notice: (text) => chat.system(text),
  feedback: (text) => notices.feedback(text),
  cue: () => {},
  chip: () => null,
  focus: () => {},
  targetChanged: () => {},
  panelShown: () => {},
  unitMenu: () => {},
  travel: () => 0,
  prepareTravel: () => {},
  logoutRunning: () => {},
  logoutReady: () => {},
};

document.documentElement.style.cssText = "height:100%;margin:0";
document.body.style.cssText = `margin:0;height:100%;overflow:hidden;background:${params.get("bg")
  ? `var(--page) url(${JSON.stringify(params.get("bg"))}) center/cover`
  : "radial-gradient(ellipse at 50% 30%, var(--hover) 0%, var(--panel-raised) 38%, var(--page) 78%), var(--page)"}`;
const root = document.createElement("div");
root.id = "hud";
root.style.cssText = "position:absolute;inset:0;zoom:var(--ui-scale, 1)";
applyUiScale();
addEventListener("resize", applyUiScale);
window.addEventListener("keydown", preventMenuKeyboard);
document.body.append(root);

// The gameplay shell participates in fixtures: isolated panels cannot expose comms collisions.
// Bun's HTMLBundle ambient type does not account for the explicit text loader used above.
const shellHtml = shellSource as unknown as string;
const shellDocument = new DOMParser().parseFromString(shellHtml, "text/html");
const shell = shellDocument.getElementById("shell")!;
shell.hidden = false;
document.body.append(shell);
shell.dataset.scene = params.get("scene") === "helm" ? "HELM" : "ZONE";
fillMarks(shell);
// ?touch draws the HUD as a game played by touch has it (input/touch.ts): the stick and the pad of the staged scene,
// thumb room and tap-sized tiles; &touch-menu with its menu open. ?safe=top,right,bottom,left stands the HUD inside a
// display's cut-outs, in px of the screen.
if (params.has("touch")) holdTouchMode();
const galleryTouch = mountTouchControls(shell, { press() {} });
galleryTouch.scene(params.get("scene") === "helm" ? "HELM" : params.get("scene") === "interior" ? "INTERIOR" : "ZONE");
document.documentElement.toggleAttribute("data-touch-menu", params.has("touch") && params.has("touch-menu"));
for (const [index, side] of ["top", "right", "bottom", "left"].entries()) {
  const inset = Number(params.get("safe")?.split(",")[index]);
  if (inset) document.documentElement.style.setProperty(`--safe-${side}`, `calc(${inset}px / var(--ui-scale, 1))`);
}
const noticeRoot = shellDocument.getElementById("notice")!;
document.body.append(noticeRoot);
const notices = createNotices(noticeRoot);
let chatLines = Number(params.get("chat-lines") ?? 5);
const xpColour = XP_COLOURS.find(colour => colour === params.get("xp-colour")) ?? "STARLIGHT";
applyHudLayout({ hideButtons: params.has("buttons-hidden"), chatLines, clearChat: params.has("chat-clear"), xpColour });
const chat = createChat({
  send: () => ++seq, inParty: () => true, selfId: () => SELF, warn: () => {}, release: () => {}, command: () => false,
  lines: () => chatLines, setLines: (lines) => { chatLines = lines; document.documentElement.style.setProperty("--chat-lines", String(lines)); },
});
shell.querySelector("#chat-slot")!.append(chat.element);
refreshKeyHints(shell);
// Lines on every channel, as the gateway relays them, so fixtures show each channel's colour, and an emote among them.
const GALLERY_CHAT = [["LOCAL", "Adelinde"], ["PARTY", "Bo"], ["GLOBAL", "Coravel"]] as const;
for (let i = 0; i < (panel.startsWith("fit-") ? 24 : 8); i++) {
  const [channel, fromName] = GALLERY_CHAT[i % GALLERY_CHAT.length]!;
  chat.receive({ channel, fromId: `gallery-${fromName}`, fromName, message: panel.startsWith("fit-")
    ? `Meet at the Arrivals transporter after collecting the supplies from the Gantry Works quartermaster. Message ${i + 1}.`
    : "Meet at the Arrivals transporter. Ready when you are." });
}
if (!panel.startsWith("fit-")) chat.receive({ channel: "LOCAL", fromId: "gallery-Adelinde", fromName: "Adelinde", message: "Adelinde waves at Bo.", emote: true });
if (params.has("chat-focused")) chat.focus();
// Front-door fixtures use the shipped shell and form builders, without a server or a 3D preview.
const authRoot = shellDocument.getElementById("auth")!;
document.body.append(authRoot);
fillMarks(authRoot);
const galleryAuth = createAuth(authRoot, { preview: Promise.withResolvers<CreationPreview>().promise, signedIn() {}, async useAnotherAccount() { return null; } });

const settings = defaultSettings();
settings.centredFrames = params.has("centred");
const hud: Hud = mountHud(root, host, settings);
hud.show("ZONE");
// The map window (M), opened by "fit-map" over the busiest HUD: a window draws over everything else. It draws all of
// Faraday found; "map-discovery" a captain's first steps, with work beyond in places not yet found.
const galleryMapWindow = createMapWindow(() => toggleGalleryMap(false));
const galleryMapPanel = galleryMapWindow.frame.root;
document.querySelector("#chat-slot")!.after(galleryMapPanel);
const galleryMap = createMap(galleryMapWindow.svg, galleryMapPanel, position => hud.ping(position));
galleryMap.setZone("FARADAY_STATION");
const FARADAY_PLACES = zonePlaces("FARADAY_STATION");
const middleOf = (id: string): Vec3 => {
  const floor = FARADAY_PLACES.find(place => place.id === id)!.floor;
  return [(floor.minX + floor.maxX) / 2, 0, (floor.minZ + floor.maxZ) / 2];
};
const FIRST_STEPS = ["ARRIVALS", "TRANSFER_PASSAGE", "GARDEN_TERRACE"];
const WORK_BEYOND: ObjectiveMarker[] = [
  { id: "OPEN_THE_HOUSING:DESK", label: "Check the fabrication status desk", position: middleOf("REACTOR_HEART"), kind: "OBJECTIVE", targetIds: [], tracked: true },
  { id: "HEDDA_LARK", label: "Strays", position: middleOf("OBSERVATION"), kind: "CONTACT", contactState: "INCOMPLETE", targetIds: ["HEDDA_LARK"], npc: "HEDDA_LARK", tracked: false },
  { id: "IKO_BRANDT", label: "Iko Brandt", position: middleOf("CARGO_SPINE"), kind: "CONTACT", contactState: "OFFER", targetIds: ["IKO_BRANDT"], npc: "IKO_BRANDT", tracked: false },
];
// The real feedback dialog; a blank canvas stands in for the 3D view, so its screenshot is simply absent.
const galleryFeedback = createFeedback(shell, { canvas: () => document.createElement("canvas"), diagnostics: async () => ({}) as FeedbackDiagnostics, closed() {} });
const gallerySettings = createSettingsPanel(shell, settings, () => {}, () => {});
const shellPanels = galleryShell(shell, hud, { settings: () => gallerySettings.show(), feedback: () => galleryFeedback.show() });
function setShellScene(scene: "ZONE" | "INTERIOR" | "HELM") {
  shell.dataset.scene = scene;
  galleryTouch.scene(scene);
}
const rowButton = (id: string) => document.querySelector<HTMLButtonElement>(`[data-button="${id}"]`)!;
function toggleGalleryMap(open = galleryMapPanel.hidden) {
  galleryMapPanel.hidden = !open;
  rowButton("map").setAttribute("aria-pressed", String(open));
  if (open) galleryMap.open();
}
const menuRouting = {
  toggle(action: MenuAction) {
    if (action === "social") shellPanels.social.toggle();
    else if (action === "map") toggleGalleryMap();
    else hud.toggle(action === "bag" ? "bags" : action);
  },
};
for (const [button, action] of [
  ["character", "character"], ["ship", "ship"], ["bags", "bag"], ["log", "questLog"], ["progress", "progress"], ["map", "map"], ["social", "social"],
] as const) rowButton(button).onclick = () => { routeMenu(action, true, false, menuRouting); };
const galleryTooltip = getTooltip();
let stagedCharacter: CharacterView | null = null;
const showCharacter = (c: CharacterView) => {
  stagedCharacter = c;
  hud.message("character", c);
};
const session = (c: CharacterView, k: CombatView) => {
  stagedCharacter = c;
  galleryTooltip.hide();
  hud.message("session_ready", {
    build: "gallery", serverTime: NOW, shard: { kind: "ZONE", id: "FARADAY_STATION" }, scene: "ZONE", frameId: "zone",
    player: entities.get(SELF)!, movement: { contextId: "c", entityId: SELF, frameId: "zone", motion: motion([0, 0, 0]), asOf: NOW }, dev: false,
    zone: { zoneId: "FARADAY_STATION", character: c, combat: k },
  });
  // Drawn at once, so the panels have their size before anything hovers them.
  hud.frame(performance.now());
};
/** Aboard your own ship (or `ownerId`'s, a guest), walking her cabin: the system shard's session (only what the HUD reads), then the character. */
let boarded = false;
const aboard = (c: CharacterView, interior = galleryInterior(), ownerId = SELF) => {
  boarded = true;
  hud.message("session_ready", {
    build: "gallery", serverTime: NOW, shard: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, scene: "INTERIOR", frameId: "cabin:ship-1",
    player: entities.get(SELF)!, movement: { contextId: "c", entityId: SELF, frameId: "cabin:ship-1", motion: motion([0, 0, 0]), asOf: NOW }, dev: false,
    space: { systemId: SOL.id, ship: { id: "ship-1", name: "Wayfarer", hull: STARTER_HULL, ownerId, ownerName: "Adelinde", cargo: null }, interior,
      state: { shipId: "ship-1", state: { position: [...SOL.stations.find(station => station.zone === "FARADAY_STATION")!.position],
        velocity: [0, 0, 0], throttle: 0 }, flightPath: null, derelict: null, inCombat: false } } as unknown as SpaceSession,
  });
  showCharacter(c);
  hud.show("INTERIOR");
  hud.frame(performance.now());
};
/** A captain's standing at the cabin's game, as the shard answers it: one try spent today, new ones in five hours. */
const GALLERY_ARCADE: ArcadeView = { game: "ROCK_CRACKER", triesLeft: 2, resetsAt: NOW + 5 * 3_600_000 + 12 * 60_000 };
/** The same at Pay Dirt, a game of skill: one fixed day's ground, a best score already on the board. */
const GALLERY_PAY_DIRT: ArcadeView = { game: "PAY_DIRT", triesLeft: 2, resetsAt: NOW + 5 * 3_600_000 + 12 * 60_000, skill: { seed: digSeed("PAY_DIRT", 20_000), salt: 0, best: 12_340 } };
/**
 * Pay Dirt opened and a prize run started, then played with `keys`: each a key held for so many of the game's ticks,
 * a frame to the tick, as a hand at the cabinet would hold them. Returns the time the last frame was drawn at.
 */
function payDirtRun(keys: readonly (readonly [code: string | null, ticks: number])[]): number {
  aboard(character());
  hud.openArcade("PAY_DIRT");
  hud.message("command_result", { ack: seq, status: "APPLIED", arcade: GALLERY_PAY_DIRT });
  let at = performance.now();
  hud.frame(at);
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
  hud.message("command_result", { ack: seq, status: "APPLIED", arcade: { ...GALLERY_PAY_DIRT, triesLeft: 1 }, prize: true });
  for (const [code, ticks] of keys) {
    if (code) window.dispatchEvent(new KeyboardEvent("keydown", { code }));
    for (let tick = 0; tick < ticks; tick++) hud.frame(at += 1000 / 60);
    if (code) window.dispatchEvent(new KeyboardEvent("keyup", { code }));
  }
  return at;
}
/** Pay Dirt opened with no run on, its attract mode `seconds` into its round where the gallery's clock stops. */
function payDirtAttract(seconds: number) {
  aboard(character());
  hud.openArcade("PAY_DIRT");
  hud.message("command_result", { ack: seq, status: "APPLIED", arcade: GALLERY_PAY_DIRT });
  hud.frame(started + 250 - seconds * 1000);
}
/** Build mode on, standing at deck point (x, z), the catalog on `tab` and Owned, whatever an earlier fixture left it on. */
function buildAt(x: number, z: number, tab: string) {
  galleryAt = [x, 0, z];
  hud.action("buildMode", true);
  $<HTMLButtonElement>(`.build-catalog [data-catalog-tab="${tab}"]`).click();
  $<HTMLButtonElement>('.build-catalog [data-catalog-switch="OWNED"]').click();
}
/**
 * Aboard your own cabin in build mode with two pieces in three of every kind owned (a collection half made), the
 * catalog back on its first view (Furniture, Owned, no search) whatever an earlier fixture left it on.
 */
function buildCatalog() {
  const decor = Object.values(CONTENT.items).filter(item => item.kind === "DECOR").map(item => item.id).filter((_, index) => index % 3 !== 0);
  aboard(character({ unlocks: { HULL: [STARTER_HULL], ROOM: ["BRIDGE", "LOUNGE", "GALLEY"], UPGRADE: [], DECOR: decor, MOOD: ["COOL"] } }));
  hud.action("buildMode", true);
  const search = document.querySelector<HTMLInputElement>(".build-catalog .catalog-search")!;
  search.value = "";
  search.dispatchEvent(new Event("input"));
  document.querySelector<HTMLButtonElement>('.build-catalog [data-catalog-switch="OWNED"]')!.click();
  document.querySelector<HTMLButtonElement>('.build-catalog [data-catalog-tab="FURNITURE"]')!.click();
}
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const hover = (selector: string) => { layoutHudNow(); $(selector).dispatchEvent(new MouseEvent("mouseenter")); };
/** Hovers row 1's `n`th bar tile (row 2 precedes it in the DOM). */
const hoverTile = (n: number | string) => hover(`.tiles[data-row="0"] .tile:nth-child(${n})`);
const calm = (overrides: Partial<CombatView> = {}) => combat({ inCombat: false, cooldowns: {}, statuses: [], auto: { abilityId: "PULSE_ROUNDS", targetId: null, remaining: 0, asOf: NOW }, cycle: { startAt: 0, endsAt: 0 }, ...overrides });

// Gallery-only expedition dossier: real contact briefings and item rewards combined into long sections.
// Register synthetic content in both indexes so the real contact list can discover it.
function registerQuest(quest: Quest): Quest {
  Object.assign(CONTENT.quests, { [quest.id]: quest });
  const list = CONTENT.questList as Quest[], index = list.findIndex(entry => entry.id === quest.id);
  if (index < 0) list.push(quest);
  else list[index] = quest;
  return quest;
}
const GALLERY_LONG_QUEST = "GALLERY_LONG_QUEST";
const briefingQuests = Object.values(CONTENT.quests).slice(0, 24);
const expedition = CONTENT.quests.BEYOND_THE_BOW!;
registerQuest({
  ...expedition, id: GALLERY_LONG_QUEST, name: "The Beyond the Bow expedition dossier", prerequisites: [],
  rewards: { ...expedition.rewards,
    items: Object.values(CONTENT.items).filter(item => item.kind === "PART").slice(0, 15).map(({ id }) => ({ item: id, quantity: 1 })) },
  text: {
    offer: [
      expedition.text.offer,
      "Before setting out beyond the bow, review the station's expedition dossier. These contact briefings collect the work still waiting along the route: the people to report to, machinery to inspect, supplies to recover and the preparations that make the next departure possible. Keep the complete dossier aboard so that no handover or unfinished task is lost between stops.",
      ...briefingQuests.map(quest => `${quest.name}\n\n${quest.text.offer}`),
    ].join("\n\n"),
    complete: expedition.text.complete,
  },
});
/** The long dossier, the briefings and every tagged quest, so the log shows its rows' tag marks. */
const SCROLL_QUESTS: CharacterView["quests"] = [CONTENT.quests[GALLERY_LONG_QUEST]!, ...briefingQuests,
  ...CONTENT.questList.filter(quest => quest.tag && !briefingQuests.includes(quest))].map((quest) => ({
  questId: quest.id, ready: false, searched: [],
  objectives: quest.objectives.map(objective => ({ id: objective.id, current: 0, required: objective.count })),
}));
const SCROLL_DESTINATIONS = Array.from({ length: 30 }, (_, i) => ({
  kind: "SHIP" as const, id: `gallery-ship-${i}`, name: `${["Bartholomeus", "Coravel", "Devereaux", "Emberly", "Finnegan"][i % 5]}'s Ship`,
  hull: Object.keys(CONTENT.ships)[i % Object.keys(CONTENT.ships).length]!,
}));
/** Each staged conversation is a new one: the HUD drops panels of a conversation already closed. */
let talks = 0;
const newTalk = () => `gallery-${++talks}`;

function prerequisitesOf(questId: string): string[] {
  const completed = new Set<string>();
  const visit = (id: string) => {
    for (const prerequisite of CONTENT.quests[id]!.prerequisites) {
      if (completed.has(prerequisite)) continue;
      completed.add(prerequisite);
      visit(prerequisite);
    }
  };
  visit(questId);
  return [...completed];
}

/** Open the real conversation, then pick its quest from the menu as a player does; never inject a detail payload. */
function openConversation(npcId: string, questId?: string) {
  put({ id: `contact-${npcId}`, kind: "NPC", name: CONTENT.npcs[npcId]!.name,
    npcId, motion: motion([-2, 0, -2]), asOf: NOW });
  hud.message("dialog_open", { talk: newTalk(), npcId, step: { kind: "CONVERSATION" } });
  if (questId && document.querySelector<HTMLElement>(".dialog-panel .quest-name")?.dataset.questId !== questId) {
    // The conversation may have opened on another of their quests: Back to the menu first.
    document.querySelector<HTMLButtonElement>(".dialog-panel .dialog-back")?.click();
    const entry = document.querySelector<HTMLButtonElement>(`.dialog-panel .menu-entry[data-quest-id="${questId}"]`);
    if (!entry) throw new Error(`Gallery quest ${questId} is not available at ${npcId}`);
    entry.click();
  }
}

function openOffer(questId: string) {
  const quest = CONTENT.quests[questId]!;
  const captain = character({ quests: [], completedQuestIds: prerequisitesOf(questId) });
  if (quest.starter) {
    captain.slots[0] = stack(quest.starter.item);
    session(captain, calm());
    hud.toggle("bags");
    document.querySelector<HTMLElement>('.bags-panel .bag-grid [data-index="0"]')!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  } else if (quest.giver) {
    session(captain, calm());
    openConversation(quest.giver, questId);
  }
}

function openTurnIn(questId: string, level = character().level) {
  const quest = CONTENT.quests[questId]!;
  session(character({ level, quests: [questProgress(quest, true)], completedQuestIds: prerequisitesOf(questId) }), calm());
  openConversation(quest.turnIn, questId);
}

function questProgress(quest: Quest, ready: boolean): CharacterView["quests"][number] {
  return { questId: quest.id, ready,
    objectives: quest.objectives.map(objective => ({ id: objective.id, current: ready ? objective.count : 0, required: objective.count })) };
}

const CONTACT_QUEST_IDS = [
  "GALLERY_READY_CHOICE", "GALLERY_READY_REPORT", "GALLERY_AVAILABLE_FIRST",
  "GALLERY_AVAILABLE_SECOND", "GALLERY_PROGRESS_FIRST", "GALLERY_PROGRESS_SECOND",
] as const;
function contactQuests() {
  const source = CONTENT.quests.LOCKOUT!, choice = CONTENT.quests.YOUR_SHIP!;
  const names = [
    "An engineer's choice of replacement reactors", "Return the completed stores report",
    "Supplies for the next departure", "A second independent repair assignment",
    "Lock out the charging bays", "Inspect the remaining receiving equipment",
  ];
  // The two offers wear the two tags, Adventure and Group.
  const tags = { 2: "ADVENTURE", 3: "GROUP" } as const;
  const quests = CONTACT_QUEST_IDS.map((id, index) => registerQuest({
    ...source, id, name: names[index]!, giver: "QUARTERMASTER", turnIn: "QUARTERMASTER", prerequisites: [],
    rewards: index === 0 ? choice.rewards : source.rewards, tag: tags[index as keyof typeof tags],
  }));
  session(character({ quests: [questProgress(quests[0]!, true), questProgress(quests[1]!, true),
    questProgress(quests[4]!, false), questProgress(quests[5]!, false)],
    completedQuestIds: CONTENT.questList.filter(quest => !CONTACT_QUEST_IDS.some(id => id === quest.id)).map(quest => quest.id) }), calm());
  openConversation("QUARTERMASTER");
}

/** `npcId`'s greeting with nothing to hand over. */
function greet(npcId: string) {
  session(character(), calm());
  put({ id: `contact-${npcId}`, kind: "NPC", name: CONTENT.npcs[npcId]!.name,
    npcId, motion: motion([-2, 0, -2]), asOf: NOW });
  hud.message("dialog_open", { talk: newTalk(), npcId, step: { kind: "CONVERSATION" } });
}

/** Real content through the book's own builder, fictional earned facts for the gallery only: a level 4 captain part way. */
function completionSummary(): CompletionSummary {
  const half = <T>(list: readonly T[]) => list.slice(0, Math.ceil(list.length / 2));
  const zones = Object.values(CONTENT.zones);
  const earnedAt = new Map<string, number>();
  const summary = buildCompletionSummary({
    level: 4,
    completedQuests: new Set(half(CONTENT.questList).map(quest => quest.id)),
    activeQuests: new Set([CONTENT.questList[Math.ceil(CONTENT.questList.length / 2)]!.id]),
    discoveries: new Set([...zones.slice(0, 2).flatMap(zone => zone.areas.map(area => `ZONE:${zone.id}:${area.id}`)),
      ...half([...SOL.waypoints.keys()]).map(id => `SYSTEM:${SOL.id}:${id}`)]),
    unlocks: {
      HULL: new Set(half(Object.keys(CONTENT.ships))), UPGRADE: new Set(half(Object.keys(CONTENT.upgrades))),
      ROOM: new Set(Object.keys(CONTENT.rooms).slice(0, 4)),
      DECOR: new Set(Object.values(CONTENT.items).filter(item => item.kind === "DECOR").slice(0, 10).map(item => item.id)),
      MOOD: new Set(["COOL"]),
    },
    music: new Set(WORLD_MUSIC_TRACKS.slice(0, 2)),
    records: new Map([...SOL_RACES.keys()].slice(0, 2).map(id => [id, 41_200])),
    earnedAt,
  });
  for (const category of ["pets", "interiors", "music", "ships", "upgrades"] as const) {
    const collection = summary[category];
    const entry = ("groups" in collection ? collection.groups.flatMap(group => group.entries) : collection.entries).find(entry => entry.earned);
    if (!entry) continue;
    entry.earnedAt = Date.UTC(2026, 9, 26 - summary.recent.length);
    summary.recent.push({ category, entry });
  }
  return summary;
}

/** A 0-based ground bar slot's tile, in its row of BAR_COLUMNS counted from the bottom. */
function barTile(slot: number) {
  const row = document.querySelector<HTMLElement>(`.bottom-centre .hud-bar .tiles[data-row="${Math.floor(slot / BAR_COLUMNS)}"]`)!;
  return row.children[slot % BAR_COLUMNS] as HTMLElement;
}
const bagSlot = (index: number) => document.querySelector<HTMLElement>(`.bags-panel .bag-grid [data-index="${index}"]`);
/** One whole carry through the real path: a bar tile or an inventory slot lifted, then let go on `target`. */
function barDrag(source: HTMLElement, target: HTMLElement) {
  lift(source);
  dropCarried(target);
}
/**
 * The player's own bar through the real carry (carry.ts, bar.ts): ability 2 into the first unbound slot (11), then Second
 * Wind (its type on cooldown) and Quickwire No. 3 from the bags onto slots 7 and 8. The Tonic is then used up: its slot
 * stays, dimmed at 0.
 */
function arrangeBarByHand() {
  barDrag(barTile(1), barTile(BAR_ROW));
  // A hand carries from open bags; they close again after unless they were already open.
  const shut = $<HTMLElement>(".bags-panel").hidden;
  if (shut) hud.action("bag", true);
  barDrag(bagSlot(0)!, barTile(6));
  barDrag(bagSlot(1)!, barTile(7));
  if (shut) hud.action("bag", true);
  const c = character();
  c.slots[1] = null;
  c.cooldowns = { JOLT: { startAt: NOW - 20_000, endsAt: NOW + 40_000 } };
  showCharacter(c);
}

const STATES: Record<string, () => void> = {
  "quest-feedback"() {
    const before = character();
    before.quests.push({ questId: "CROSSED_WIRES", objectives: [{ id: "CHIPS", current: 2, required: 4 }], ready: false });
    const after = character({ quests: before.quests.map(progress => ({
      ...progress, ready: progress.objectives.every(objective => objective.current + 1 >= objective.required),
      objectives: progress.objectives.map(objective => ({ ...objective, current: Math.min(objective.current + 1, objective.required) })),
    })) });
    session(after, calm());
    for (const update of objectiveUpdates(before.quests, after.quests)) notices.objective(update);
  },
  "quest-complete"() {
    session(character({ quests: [] }), calm());
    notices.questComplete("LOCKOUT");
  },
  "target-mara"() {
    session(character(), calm());
    hud.click("npc-mara", "INTERACT", false);
  },
  "questlog-empty"() {
    session(character({ quests: [] }), calm());
    hud.action("questLog", true);
  },
  "windows-lru"() {
    session(character(), calm());
    hud.action("character", true);
    hud.action("bag", true);
    layoutHudNow();
    document.querySelector(".character-panel")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    hud.action("questLog", true);
  },
  settings() {
    session(character(), calm());
    gallerySettings.show();
    const tab = params.get("settings-tab");
    if (tab) document.querySelector<HTMLButtonElement>(`#settings-tab-${tab}`)?.click();
  },
  corpse() {
    session(character(), calm());
    hud.select("wreck-1");
  },
  /** In a fight with the SMG: Focus, Surge, sweeps, buffs, the target winding up, numbers in the air. */
  overview() {
    session(character(), combat({ meters: { FOCUS: meter(12, 100), SURGE: meter(3, 5, 0) } }));
    hud.click("enemy-1", "TARGET", false);
    hud.message("combat_hit", { eventId: 3 as EventId, sourceId: SELF, targetId: "enemy-1", abilityId: "POWER_BURST", amount: 412, crit: true, shields: meter(1460, 2300), defeated: false, interrupted: false });
    hud.message("combat_hit", { eventId: 4 as EventId, sourceId: SELF, targetId: "enemy-1", abilityId: "PULSE_ROUNDS", amount: 96, crit: false, shields: meter(1460, 2300), defeated: false, interrupted: false });
    hud.message("combat_hit", { eventId: 5 as EventId, sourceId: "enemy-1", targetId: SELF, abilityId: "SWEEP", amount: 133, crit: false, shields: meter(842, 1210), defeated: false, interrupted: false });
    hud.message("item_received", { itemId: "CUTTER_CONTACTS", count: 2, source: "LOOT" });
    hud.message("item_received", { itemId: "CLOCKWORK_MUSIC_BOX", count: 1, source: "LOOT" });
    hud.action("ability2", true);
  },
  /** The overview after the player arranged the bar by hand (`arrangeBarByHand`). */
  "bar-arranged"() {
    STATES.overview!();
    arrangeBarByHand();
  },
  /** Second Wind lifted from the open bags: every bar slot shows, the empty ones as drop targets, the icon over its slot. */
  "bar-dragging"() {
    STATES.overview!();
    hud.action("bag", true);
    lift(bagSlot(0)!);
  },
  /** The Warden mid-charge: the cast bar, an Off-Cycle notch, a cooldown count; an ability's tooltip. */
  pistol() {
    const c = character({ weapon: stack("WARDEN_SIDEARM") });
    session(c, combat({
      meters: {}, auto: null, statuses: [],
      bar: resolveKit("WARDEN_SIDEARM").abilities.map(({ id }) => id),
      cast: { actionId: 2 as ActionId, abilityId: "CHARGED_SHOT", targetId: "enemy-1", startAt: NOW - 1200, endAt: NOW + 800, mobile: false },
      cooldowns: { DISRUPTOR_ROUND: { startAt: NOW - 3000, endsAt: NOW + 9000 } },
    }));
    hud.click("enemy-1", "TARGET", false);
    hoverTile(2);
  },
  /** A new character: the origin's starter set and Bayward pulse gun, the talk prompt, quest givers. */
  start() {
    session(character({
      level: 1, xp: 40, xpToNext: 900, weapon: stack("BAYWARD_PULSE_GUN"), quests: [], completedQuestIds: ["YOUR_SHIP"],
      equipment: {
        MATRIX: stack("ROCKETEER_MATRIX"), PLATING: stack("ROCKETEER_PLATING"), DAMPENER: stack("ROCKETEER_DAMPENER"), CONDUIT: stack("ROCKETEER_CONDUIT"),
        STABILISER: stack("ROCKETEER_STABILISER"), RELAY: null, OPTICS: null,
        COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null, MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null,
      },
    }),
      calm({ meters: { FOCUS: meter(100, 100, 10) }, bar: resolveKit("BAYWARD_PULSE_GUN").abilities.map(({ id }) => id), shields: meter(220, 220) }));
    hoverTile(1);
  },
  /**
 * One ability's tooltip with its damage: `?weapon=<item id>&tile=<bar position>&level=<n>&mods=<mod ids>` (default the
 * Bayward's Power Burst at level 1); `mods` sockets comma-separated mods from MOD_1, so the tip shows their changes.
 */
  ability() {
    const weapon = params.get("weapon") ?? "BAYWARD_PULSE_GUN";
    const c = character({ level: Number(params.get("level") ?? 1), weapon: stack(weapon) });
    (params.get("mods")?.split(",") ?? []).forEach((id, index) => { c.equipment[MOD_SOCKETS[index]!] = stack(id); });
    const kit = resolveKit(weapon);
    session(c, calm({ meters: Object.fromEntries(kit.uses.map(id => { const def = resourceDef(id); return [id, meter(def.start === "FULL" ? def.max : 0, def.max, def.regen.outOfCombat)]; })), auto: null, bar: kit.abilities.map(({ id }) => id) }));
    hoverTile(params.get("tile") ?? 2);
  },
  bags() {
    session(character(), calm());
    hud.action("bag", true);
    hover(".bag-grid .slot");
  },
  /** Approved A3: four pack sockets, 50 continuous slots and 24 mixed stacks. */
  "inventory-a3"() {
    const c = character({ credits: 3486, bags: [stack("EXPEDITION_PACK"), stack("EXPEDITION_PACK", 1, 1), stack("CARGO_DUFFEL"), null] });
    c.slots = Array.from({ length: 50 }, () => null);
    const items: [string, number][] = [
      ["SHIELD_JOLT", 5], ["FOCUS_JOLT", 4], ["QUICKWIRE_TONIC", 3], ["BULKHEAD_TONIC", 2],
      ["WARDEN_SIDEARM", 1], ["SURVEYOR_STABILISER", 1], ["FARADAY_BREAKFAST", 2], ["SHIPS_BISCUIT", 5],
      ["TYCHO_PLUM", 3], ["BLUEPRINT_CRUISE_ENGINE", 1], ["ORDER_CHIP", 4], ["BALLAST_CELL", 2],
      ["IRON_ORE", 18], ["ARC_CELL", 5], ["CLOCKWORK_MUSIC_BOX", 1], ["WELD_TIP", 3],
      ["CUTTER_CONTACTS", 5], ["HYDRAULIC_RAM", 3], ["SHEARS_CAB_PLATE", 1], ["HULL_NIGHT_RUNNER_WAYFARER", 1],
      ["BLADE_SEGMENT", 4], ["SPRAY_NOZZLE", 2], ["BRAKE_SHOE", 1], ["COPPER_SHUNT", 1],
    ];
    items.forEach(([id, count], index) => { c.slots[index] = stack(id, count); });
    session(c, calm());
    hud.action("bag", true);
    hover('.bag-grid [data-index="11"]');
  },
  /** Every slot of the largest inventory open. */
  "inventory-full"() {
    session(fullInventory(), calm());
    hud.action("bag", true);
  },
  /** A cabinet's game aboard, played fullscreen: two of today's three spins left, the lever ready. */
  arcade() {
    aboard(character());
    hud.openArcade("ROCK_CRACKER");
    hud.message("command_result", { ack: seq, status: "APPLIED", arcade: GALLERY_ARCADE });
  },
  /** The same game once a spin has stopped and its rock burst: the Geode Lamp it held, and the last spin left. */
  "arcade-prize"() {
    aboard(character());
    hud.openArcade("ROCK_CRACKER");
    hud.message("command_result", { ack: seq, status: "APPLIED", arcade: GALLERY_ARCADE });
    const at = performance.now();
    hud.frame(at);
    document.querySelector<HTMLButtonElement>(".arcade-spin")!.click();
    // The shard pays on the press: the prize's receipt comes ahead of the answer, and chat holds it until the rock bursts.
    hud.message("item_received", { itemId: "DECOR_GEODE_LAMP", count: 1, source: "ARCADE" });
    hud.message("command_result", { ack: seq, status: "APPLIED", arcade: { ...GALLERY_ARCADE, triesLeft: 1 },
      outcome: { kind: "ITEM", itemId: "DECOR_GEODE_LAMP", prize: 3 } });
    // The spin's steps, each on a later frame: up to speed, stopped, drilled open, its prize named.
    for (const seconds of [1, 12, 14, 16]) hud.frame(at + seconds * 1000);
  },
  /** Pay Dirt at its cabinet before a run: its attract mode's title page and prize table, two tries in hand. */
  paydirt() {
    aboard(character());
    hud.openArcade("PAY_DIRT");
    hud.message("command_result", { ack: seq, status: "APPLIED", arcade: GALLERY_PAY_DIRT });
  },
  /** The attract mode's later pages, each held where the gallery's clock stops: how to play, the diggers, the demo dig. */
  "paydirt-howto"() { payDirtAttract(11); },
  "paydirt-diggers"() { payDirtAttract(19); },
  "paydirt-demo"() { payDirtAttract(33); },
  /** A prize run a few seconds in: down the lander's shaft, west along the dust, and the cable on the first mole. */
  "paydirt-run"() {
    payDirtRun([[null, 92], ["ArrowDown", 48], ["ArrowLeft", 125], [null, 2], ["Space", 33]]);
  },
  /** The run over, three suits lost to the pocket under the shaft, and the shard's answer in: its score, its tier and what it won. */
  "paydirt-over"() {
    const at = payDirtRun([[null, 92], ["ArrowDown", 1200]]);
    hud.message("command_result", { ack: seq, status: "APPLIED", score: 0, outcome: { kind: "CREDITS", credits: 24, prize: 0, tier: 0 },
      arcade: { ...GALLERY_PAY_DIRT, triesLeft: 1 } });
    for (const seconds of [0.5, 2, 3]) hud.frame(at + seconds * 1000);
  },
  /** The same captain inventory aboard, with an inventory stack hovered. */
  "bags-aboard"() {
    aboard(character());
    hud.action("bag", true);
    hover(".bag-grid .slot:nth-child(4)");
  },
  "bags-aboard-dropped"() {
    const c = character();
    c.slots = c.slots.map(slot => slot && CONTENT.items[slot.itemId]?.kind === "SALVAGE" ? null : slot);
    aboard(c);
    hud.action("bag", true);
    hud.message("ship_destroyed", { items: LOST_SALVAGE });
    hud.message("ship_state", { derelict: NOW + 300_000 });
  },
  /** A log-out countdown with seven seconds to run, on foot or (`?scene=helm`) at the helm. */
  "logging-out"() {
    session(character(), calm());
    hud.message("logout", { endsAt: NOW + 10_000 });
    hud.message("logout", { endsAt: NOW + 7000 });
  },
  weapon() {
    session(character(), calm());
    hud.action("bag", true);
    hover('.bag-grid [data-index="3"]');
  },
  /** Any live item's bag tooltip, including mods: `?panel=item&item=FEED_RECUPERATOR`. */
  item() {
    const c = character();
    c.slots[3] = stack(params.get("item") ?? "FEED_RECUPERATOR");
    session(c, calm());
    hud.action("bag", true);
    hover('.bag-grid [data-index="3"]');
  },
  /** A four-ability weapon's full kit above the bags: `?panel=tooltip-tall` at 1024×576. */
  "tooltip-tall"() {
    const c = character();
    c.slots[3] = stack("PROTOTYPE_PLASMA_SMG");
    session(c, calm());
    hud.action("bag", true);
    hover('.bag-grid [data-index="3"]');
  },
  /** World tooltips share the item's and ability's content-sized surface, without their art. */
  "tooltip-npc"() {
    session(character(), calm());
    galleryTooltip.world(worldTip(entities.get("npc-mara")!, [], []));
  },
  "tooltip-player"() {
    session(character(), calm());
    galleryTooltip.world(worldTip(entities.get(SELF)!, [], []));
  },
  /**
   * Ranks on foot: a Normal, a Prime, an elite and a boss on their nameplates (view/labels.ts, as the game draws them),
   * the elite and the boss wearing their stars and the boss targeted with its tooltip.
   */
  ranks() {
    for (const [i, [name, enemyId, level, rank]] of GROUND_RANKED.entries()) put({ id: `ranked-${i}`, kind: "ENEMY", name, level,
      motion: motion([(i - 1.5) * 4, 0, 10]), asOf: NOW, enemyId, hostile: true, shields: meter(100 - i * 12, 100), state: "ACTIVE", rank });
    session(character(), calm());
    hud.select("ranked-3");
    galleryTooltip.world(worldTip(entities.get("ranked-3")!, [], []));
    document.getElementById("gallery-plates")?.remove();
    const layer = document.createElement("div");
    layer.id = "gallery-plates";
    // The game's own layer (#world-markers, style.css): under the HUD and never the pointer's.
    layer.style.cssText = "position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: var(--z-markers);";
    document.body.append(layer);
    const labels = createLabels({
      camera: () => ({ eye: [0, 2, 0], target: [0, 2, 10] }),
      project(point, out) { out.x = innerWidth / 2 + point[0] * innerWidth * .035; out.y = innerHeight * .42; return true; },
    } as ViewContext, {
      anchor(id, _name, out) {
        const at = entities.get(id)?.motion.position;
        if (!at) return false;
        out[0] = at[0]; out[1] = 2; out[2] = at[2];
        return true;
      },
      yaw: () => 0, presence: () => 1, body: () => false,
    }, layer);
    labels.sync(GROUND_RANKED.map((_, i) => entities.get(`ranked-${i}`)!), {
      position: [0, 0, 0], visible: true, localId: SELF, localLevel: 6, selectedId: "ranked-3",
      now: performance.now(), serverNow: NOW, occluders: { along: () => [] }, departing: [],
    });
  },
  /** Faraday Stores with headed wares and a universal salvage sale action. */
  vendor() {
    session(character({ credits: 20 }), calm());
    hud.message("vendor_open", {
      talk: newTalk(), vendorId: "QUARTERMASTER", npcId: "FARADAY_STORES_KEEPER",
      stock: vendorStock("QUARTERMASTER").map(itemId => ({ itemId, price: buyPrice("QUARTERMASTER", itemId)! })),
    });
    hover(".offer-row");
  },
  outfitter() {
    session(character(), calm());
    hud.message("vendor_open", {
      talk: newTalk(), vendorId: "OUTFITTER", npcId: "DOT_CALLOWAY",
      stock: vendorStock("OUTFITTER").map(itemId => ({ itemId, price: buyPrice("OUTFITTER", itemId)! })),
    });
    hover(".offer-row");
  },
  shipwright() {
    session(character(), calm());
    hud.message("vendor_open", {
      talk: newTalk(), vendorId: "FARADAY_SHIPWRIGHTS", npcId: "FARADAY_SHIPWRIGHT",
      stock: vendorStock("FARADAY_SHIPWRIGHTS").map(itemId => ({ itemId, price: buyPrice("FARADAY_SHIPWRIGHTS", itemId)! })),
    });
  },
  /** Recent sales, turned to with the shop's Buyback, including a long blueprint name. */
  buyback() {
    session(character({ buyback: [
      { entryId: "long-sale", itemId: "BLUEPRINT_HIGH_THRUST_JETS", count: 1, price: 420 },
      { entryId: "part-sale", itemId: "SURVEYOR_STABILISER", count: 1, price: 40 },
      { entryId: "tonic-sale", itemId: "QUICKWIRE_TONIC", count: 3, price: 6 },
    ] }), calm());
    hud.message("vendor_open", { talk: newTalk(), vendorId: "QUARTERMASTER", npcId: "FARADAY_STORES_KEEPER",
      stock: CONTENT.vendors.QUARTERMASTER!.stock.map(itemId => ({ itemId, price: buyPrice("QUARTERMASTER", itemId)! })) });
    $<HTMLButtonElement>(".vendor-panel .buyback-toggle").click();
    hover(".recent-sales .offer-row");
  },
  /** An inventory stack carried out of the windows and let go over the world: the destroy question, centred, at once. */
  destroy() {
    session(character(), calm());
    hud.action("bag", true);
    lift($<HTMLElement>('.bag-grid [data-index="3"]'));
    dropCarried(document.body);
  },
  loot() {
    session(character(), calm());
    const itemIds = character().slots.flatMap(item => item ? [item.itemId] : []);
    hud.message("loot_window", { sourceId: "wreck-1", name: "Maintenance Drone",
      items: Array.from({ length: 30 }, (_, i) => i === 1 ? null : stack(itemIds[i % itemIds.length]!, i % 3 + 1, i)) });
    hover(".loot-row");
  },
  /** Adam Sol (or `?npc=`), who keeps no wares, with nothing to hand over. */
  dialog() {
    greet(params.get("npc") ?? "ADAM_SOL");
  },
  /** What a captain sees working an adventure's thing before taking it: Juno's dug tree bed, or `?look=` another look. */
  look() {
    session(character({ quests: [], completedQuestIds: [] }), calm());
    const id = params.get("look") ?? "BED", quest = CONTENT.questList.find(quest => quest.looks?.some(look => look.id === id))!;
    hud.message("look", { objectId: quest.looks!.find(look => look.id === id)!.target, questId: quest.id, id });
  },
  "npc-quests"() {
    contactQuests();
  },
  "npc-quests-empty"() {
    session(character({ quests: [], completedQuestIds: CONTENT.questList.map(quest => quest.id) }), calm());
    openConversation(params.get("npc") ?? "ADAM_SOL");
  },
  "npc-quests-single"() {
    session(character({ level: 1, quests: [], completedQuestIds: CONTENT.questList.filter(quest => quest.id !== "YOUR_SHIP").map(quest => quest.id) }), calm());
    openConversation("MARA_ELLIS");
  },
  /** Talk at Tam with Henrietta's unpaid drinks underway: the drinks to ask about, said once. */
  "npc-dialogue"() {
    const slate = CONTENT.quests.ON_THE_SLATE!;
    session(character({ level: 5, quests: [questProgress(slate, false)], completedQuestIds: prerequisitesOf(slate.id) }), calm());
    openConversation("SUNDOWN_RIGGER");
    document.querySelector<HTMLElement>(".dialog-panel .topic")?.click();
  },
  /** A first turn-in met: talking to Mara opens the turn-in first, XP and credits its whole reward. */
  "quest-ready"() {
    openTurnIn("PAPERWORK", 1);
  },
  offer() {
    openOffer(params.get("quest") ?? "OPEN_THE_HOUSING");
  },
  "offer-long"() {
    openOffer(GALLERY_LONG_QUEST);
  },
  /** A choice before it can be made (Your Ship's two Reactors): each option a full row with its key line. */
  "offer-choice"() {
    openOffer("YOUR_SHIP");
  },
  /** Tobias's quest briefing, selected from his real contact list. */
  stores() {
    openOffer("LOCKOUT");
  },
  complete() {
    openTurnIn("LOCKOUT");
  },
  /** The log on a quest in progress, `?quest=` another (scrolled to its row). */
  questlog() {
    const active = character().quests;
    session(character({ quests: [...SCROLL_QUESTS.filter(quest => !active.some(progress => progress.questId === quest.questId)), ...active] }), calm());
    hud.action("questLog", true);
    const row = `.questlog-panel .log-row-select[data-quest-id="${params.get("quest") ?? "OPEN_THE_HOUSING"}"]`;
    $<HTMLButtonElement>(row).click();
    // The click rebuilds the list, and the window lays out on the next frame: the row is found then to scroll to it.
    requestAnimationFrame(() => $<HTMLButtonElement>(row).scrollIntoView({ block: "nearest" }));
  },

  "questlog-ready"() {
    const base = character();
    session(character({ quests: [...base.quests,
      { questId: "NIGHT_GARDENER", objectives: [{ id: "GARDEN", current: 1, required: 1 }], ready: true },
      { questId: "THREE_SHORT_ONE_LONG", objectives: [{ id: "TEO", current: 1, required: 1 }, { id: "GIDEON", current: 0, required: 1 }, { id: "LAMP", current: 0, required: 1 }], ready: false },
    ] }), calm());
    hud.action("questLog", true);
    $<HTMLButtonElement>('.questlog-panel .log-row-select[data-quest-id="LOCKOUT"]').click();
  },
  completion() {
    session(character(), calm());
    hud.action("progress", true);
    hud.message("completion", completionSummary());
  },
  "completion-empty"() {
    session(character(), calm());
    hud.action("progress", true);
    const none = new Set<string>();
    hud.message("completion", buildCompletionSummary({ level: 1, completedQuests: none, activeQuests: none, discoveries: none,
      unlocks: { HULL: none, UPGRADE: none, ROOM: none, DECOR: none, MOOD: none }, music: none, records: new Map(), earnedAt: new Map() }));
  },
  "completion-ships"() {
    STATES.completion!();
    $<HTMLButtonElement>('.completion-panel [data-category="ships"]').click();
  },
  "completion-ships-missing"() {
    STATES["completion-ships"]!();
    $<HTMLButtonElement>(".completion-panel .completion-missing").click();
  },
  "completion-quests-missing"() {
    STATES.completion!();
    $<HTMLButtonElement>('.completion-panel [data-category="quests"]').click();
    $<HTMLButtonElement>(".completion-panel .completion-missing").click();
  },
  "completion-interiors"() {
    STATES.completion!();
    $<HTMLButtonElement>('.completion-panel [data-category="interiors"]').click();
    $<HTMLElement>(".completion-panel .completion-body").scrollTop = 1400;
  },
  "completion-music"() {
    STATES.completion!();
    $<HTMLButtonElement>('.completion-panel [data-category="music"]').click();
  },
  /** On a pad: painted ship banners, named only by their owner. */
  transporter() {
    session(character(), calm());
    hud.toggle("transporter");
    hud.message("navigation", { blocked: null, destinations: [
      { kind: "SHIP", id: "gallery-own", name: "Your Ship", hull: STARTER_HULL },
      { kind: "SHIP", id: "gallery-friend", name: "Bo's Ship", hull: "ORCHARD_PIONEER" },
      { kind: "SHIP", id: "gallery-friend-2", name: "Ada's Ship", hull: STARTER_HULL }] });
    hover(".destination-tile");
  },
  /** Aboard, docked: every playable pad below as its painted place, as if all were held. */
  "transporter-pads"() {
    session(character(), calm());
    hud.toggle("transporter");
    hud.message("navigation", { blocked: null, destinations: Object.values(CONTENT.zones)
      .flatMap(zone => zone.pads.map(pad => ({ kind: "PAD" as const, id: pad.id, zoneId: zone.id, name: pad.name }))) });
  },
  /** The equipment fixture's character window at `?level=` (6), hovering `?slot=` (MOD_1, its active ability mod, by default). */
  character() {
    const c = characterEquipmentFixture(character({ level: Number(params.get("level") ?? 6) }));
    session(c, characterEquipmentCombat(c, calm()));
    hud.action("character", true);
    hover(`.gear-slot[data-slot="${params.get("slot") ?? "MOD_1"}"]`);
  },
  /** Unarmed and bare at `?level=` (6): the level's base alone, Power 100%. */
  "character-empty"() {
    const c = character({ weapon: null, level: Number(params.get("level") ?? 6) });
    for (const slot of EQUIPMENT_SLOTS) c.equipment[slot] = null;
    session(c, characterEquipmentCombat(c, calm()));
    hud.action("character", true);
  },
  "character-preview"() {
    const c = characterEquipmentFixture(character());
    session(c, characterEquipmentCombat(c, calm()));
    hud.action("character", true);
    hud.action("bag", true);
    hover('.bags-panel [data-index="3"]');
  },
  /** The Ship window: some tiers learned across the ladders, every hull owned; `?kind=` hovers a ladder tile (SPEED). */
  ship() {
    galleryShip();
    hover(`.ship-slot[data-kind="${params.get("kind") ?? "SPEED"}"]`);
  },
  /** A bag item lifted with the character window open: the sockets it would equip into light, the rest stay dark. */
  "equip-dragging"() {
    const c = characterEquipmentFixture(character());
    c.slots[3] = stack(params.get("item") ?? "FIELD_CAPACITOR");
    session(c, characterEquipmentCombat(c, calm()));
    hud.action("character", true);
    hud.action("bag", true);
    lift($('.bags-panel [data-index="3"]'));
  },
  /**
 * A level-6 captain with Hoist Servos (level 12) in the bags: its tooltip's "Level 12" in red, the Servos
 * socket outlined red, and the refusal the server gives when it is equipped anyway.
 */
  "equip-over-level"() {
    const c = characterEquipmentFixture(character());
    c.slots[3] = stack("HOIST_SERVOS");
    session(c, characterEquipmentCombat(c, calm()));
    hud.action("character", true);
    hud.action("bag", true);
    $('.bags-panel [data-index="3"]').dispatchEvent(new MouseEvent("contextmenu", { cancelable: true }));
    hud.message("command_result", { ack: seq, status: "REJECTED", reason: "LEVEL_TOO_LOW" });
    hover('.bags-panel [data-index="3"]');
  },
  panels() {
    session(character(), calm());
    hud.action("character", true);
    hud.action("bag", true);
  },
  /**
   * Build mode in your own cabin: the catalog in the action bar's place after some use (pieces picked in four other
   * categories fill the recently used row), Furniture open, its second piece on the pointer and, over the catalog, the
   * keys that act on it.
   */
  "build-catalog"() {
    buildCatalog();
    for (const category of ["PLANTS", "LIGHTING", "WALL", "PROPS"]) {
      $<HTMLButtonElement>(`.build-catalog [data-catalog-tab="${category}"]`).click();
      for (const tile of [...document.querySelectorAll<HTMLButtonElement>(".build-catalog .catalog-grid .tile[data-decor]")].slice(0, 2)) tile.click();
    }
    $<HTMLButtonElement>('.build-catalog [data-catalog-tab="FURNITURE"]').click();
    document.querySelectorAll<HTMLButtonElement>(".build-catalog .catalog-grid .tile[data-decor]")[1]!.click();
  },
  /** A new captain in build mode: only the starter cabin's pieces, nothing picked yet; Furniture open. */
  "build-catalog-new"() {
    aboard(character({ unlocks: { HULL: [STARTER_HULL], ROOM: [STARTER_ROOM], UPGRADE: [], DECOR: [], MOOD: [] } }));
    hud.action("buildMode", true);
    $<HTMLButtonElement>('.build-catalog [data-catalog-tab="FURNITURE"]').click();
  },
  /** The catalog with All: what the captain lacks greyed, one hovered says where it comes from. */
  "build-catalog-all"() {
    buildCatalog();
    $<HTMLButtonElement>('.build-catalog [data-catalog-switch="ALL"]').click();
    hover(".build-catalog .catalog-grid .tile[data-unowned]");
  },
  /** The search tab: the box in the subcategories' place, a search across every category. */
  "build-catalog-search"() {
    buildCatalog();
    $<HTMLButtonElement>(".build-catalog [data-catalog-find]").click();
    const search = $<HTMLInputElement>(".build-catalog .catalog-search");
    search.value = "lamp";
    search.dispatchEvent(new Event("input"));
  },
  /** Lamps' Hanging subcategory, an owned piece hovered. */
  "build-catalog-lamps"() {
    buildCatalog();
    $<HTMLButtonElement>('.build-catalog [data-catalog-tab="LIGHTING"]').click();
    $<HTMLButtonElement>('.build-catalog [data-catalog-sub="HANGING"]').click();
    hover(".build-catalog .catalog-grid .tile[data-decor]");
  },
  /** The interact key at your cabin's jukebox: Area music and the tracks you have collected, the one playing in gold. */
  "jukebox"() {
    aboard(character({ music: { unlocked: ["music_station_piano", "music_helm_drift", "music_cabin_felt"] } }), jukeboxInterior("music_helm_drift"));
    hud.openJukebox();
  },
  /** A guest at a host's jukebox: only what it plays, no choice. */
  "jukebox-guest"() {
    aboard(character({ music: { unlocked: ["music_station_piano"] } }), jukeboxInterior("music_helm_drift"), "captain-bo");
    hud.openJukebox();
  },
  /**
   * Rooms: every room owned, the helm rooms first, the Lounge in the cabin marked, the rest in the library to pick; beside
   * the tab's name the rooms placed against the cabin's capacity, its tooltip saying what raises it.
   */
  "build-rooms"() {
    aboard(character({ unlocks: { HULL: [STARTER_HULL], ROOM: [...ALL_ROOMS], UPGRADE: ["CABIN_EXTENSION", "CABIN_WING"], DECOR: [], MOOD: [] } }), galleryInterior());
    buildAt(0, 0, "ROOMS");
    hover(".build-catalog .catalog-count");
  },
  /** A room from the library pressed: joined at once and chosen, Turn room and Remove room in the head row. */
  "build-rooms-joined"() {
    STATES["build-rooms"]!();
    [...document.querySelectorAll<HTMLButtonElement>(".build-catalog .tile[data-catalog-room]:not([data-placed]):not([data-refused]):not([data-unowned])")]
      .find(tile => CONTENT.rooms[tile.dataset.catalogRoom!]?.role !== "HELM")!.click();
  },
  /** A room in the cabin chosen: Turn room and Remove room, Remove refused (a room beyond is reached only through it) with its tooltip saying what to do. */
  "build-rooms-chosen"() {
    const owned = Object.keys(CONTENT.rooms).filter(design => CONTENT.rooms[design]!.role !== "HELM" && design !== STARTER_ROOM);
    const interior = owned.map(design => galleryChain([STARTER_ROOM, design])).find(each => cabinDoorways(each).some(doorway => doorway.room === STARTER_ROOM && doorway.joined))!;
    aboard(character({ unlocks: { HULL: [STARTER_HULL], ROOM: [...ALL_ROOMS], UPGRADE: ["CABIN_EXTENSION", "CABIN_WING"], DECOR: [], MOOD: [] } }), interior);
    buildAt(0, 0, "ROOMS");
    $<HTMLButtonElement>(`.build-catalog [data-catalog-room="${STARTER_ROOM}"]`).click();
    hover(".build-catalog [data-remove-room]");
  },
  /** Styles of the room the captain stands in (the Lounge) with All: Default checked, one lacking pieces greyed and hovered with what it lacks, Empty last. */
  "build-styles"() {
    const interior = galleryInterior(), lounge = interior.rooms.find(room => room.design === STARTER_ROOM)!.placement!, [x0, z0, x1, z1] = CONTENT.rooms[STARTER_ROOM]!.box;
    aboard(character({ unlocks: { HULL: [STARTER_HULL], ROOM: ["BRIDGE", STARTER_ROOM], UPGRADE: [], DECOR: [], MOOD: [] } }), interior);
    buildAt(...transformDeck([(x0 + x1) / 2, (z0 + z1) / 2], lounge), "STYLES");
    $<HTMLButtonElement>('.build-catalog [data-catalog-switch="ALL"]').click();
    hover(".build-catalog [data-style][data-refused]");
  },
  /** Lighting with All: the moods with their swatches, Warm checked, Cool learned, the rest greyed, one hovered saying where it comes from. */
  "build-lighting"() {
    buildCatalog();
    $<HTMLButtonElement>('.build-catalog [data-catalog-tab="MOODS"]').click();
    $<HTMLButtonElement>('.build-catalog [data-catalog-switch="ALL"]').click();
    hover(".build-catalog [data-mood][data-refused]");
  },
  defeat() {
    session(character(), combat({ shields: meter(0, 1210), defeated: true, inCombat: false, cast: null, auto: null, statuses: [] }));
  },
  /** Fallen outside an instance: the one-line recap of what the bags' salvage lost was worth. */
  "defeat-dropped"() {
    session(character(), combat({ shields: meter(0, 1210), defeated: true, inCombat: false, cast: null, auto: null, statuses: [] }));
    entities.get(SELF)!.corpseExpiresAt = NOW + 300_000;
    hud.message("salvage_dropped", { items: LOST_SALVAGE });
  },
  lowshields() {
    session(character(), combat({ shields: meter(210, 1210) }));
    hud.click("enemy-1", "TARGET", false);
  },
  confirm() {
    session(character(), calm());
    hud.action("bag", true);
    hud.action("questLog", true);
    $<HTMLButtonElement>(".questlog-panel .panel-foot [data-abandon]").click();
  },
  /** A party member's quest offered: the conversation window speaks as them, with Decline and Accept. */
  "quest-shared"() {
    const held = character();
    session(held, calm());
    const quest = CONTENT.questList.find(({ id, starter }) => !starter && !held.quests.some(progress => progress.questId === id))!;
    hud.message("quest_shared", { share: { shareId: "gallery-share", questId: quest.id, fromId: "member-1", fromName: "Bartholomeus", expiresAt: NOW + 60_000 } });
  },
  /** The log in a party: each row counts the members on its quest, and Share is live. */
  "quest-log-party"() {
    const held = character();
    session(held, calm());
    const quests = held.quests.map(progress => progress.questId);
    hud.message("party_sync", { partyId: "gallery-party", leaderId: SELF, invitations: [], members: [
      { id: SELF, name: held.name, level: held.level, online: true, shard: null, quests },
      { id: "member-1", name: "Bartholomeus", level: 4, online: true, shard: null, quests: quests.slice(0, 2) },
      { id: "member-2", name: "Coravel", level: 4, online: true, shard: null, quests: quests.slice(0, 1) },
    ] });
    hud.action("questLog", true);
  },
  /** Fit-gate states deliberately combine real, populated surfaces rather than empty panel frames. */
  "fit-docks"() {
    session(character(), calm());
    for (const action of ["character", "bag", "questLog", "progress"] as const) hud.action(action, true);
    hud.message("completion", completionSummary());
  },
};
STATES["helm-transporter"] = () => session(character(), calm());
STATES["offer-rewards"] = () => openOffer("YOUR_SHIP");
STATES["fit-npc-quests"] = contactQuests;

// Load both variable families before measurements and the paintings before a fixture draws.
await Promise.all([document.fonts.load("400 14px \"Sofia Sans\""), document.fonts.load("600 14px \"Sofia Sans\""), document.fonts.load("700 14px \"Sofia Sans\""), document.fonts.load("600 16px Oxanium"), loadPaintedArt()]);
const started = performance.now();
let disposeHelm: (() => void) | undefined;
function renderFixture(name: string, scene: boolean | "ZONE" | "INTERIOR" | "HELM") {
  // Every fixture starts from each kit's own order, nothing carried; "bar-arranged" carries its changes in.
  cancelCarry();
  for (const key of Object.keys(localStorage)) if (key.startsWith(`${SAVED_BAR_PREFIX}${SELF}.`)) localStorage.removeItem(key);
  // Remembered tabs, zooms and camera would carry one fixture's choices into the next; hud.show(null) below rereads them.
  forgetCharacterUi(SELF);
  gallerySettings.close();
  galleryFeedback.close();
  document.querySelector<HTMLElement>(".ship-loss")!.hidden = true;
  const helm = scene === true || scene === "HELM" || name === "fit-ship-lost" || name.startsWith("helm-") || name.startsWith("starmap-");
  const interior = scene === "INTERIOR";
  const fit = name.startsWith("fit-");
  disposeHelm?.();
  disposeHelm = undefined;
  document.querySelector("#gallery-world-markers")?.remove();
  hud.message("trade_state", { trade: null });
  for (let i = 0; i < 12; i++) {
    const layer = hud.layers.find(layer => layer.open());
    if (layer) layer.back();
    else if (!hud.stopActivity()) break;
  }
  // Remove the contact-only clones from both indexes before every fixture, once the last fixture's windows have
  // closed: a conversation still open on them redraws as it goes back.
  const quests = CONTENT.quests as Record<string, Quest>, list = CONTENT.questList as Quest[];
  for (const id of CONTACT_QUEST_IDS) {
    delete quests[id];
    const index = list.findIndex(quest => quest.id === id);
    if (index >= 0) list.splice(index, 1);
  }
  hud.show(null);
  shellPanels.social.toggle(false);
  shellPanels.menu.toggle(false);
  galleryAuth.hide();
  root.hidden = false;
  shell.hidden = false;
  const pingFixture = name === "map-pings" || name === "map-pings-full";
  const mapped = name === "fit-map" || name === "map-discovery" || name === "map-pings-full";
  toggleGalleryMap(mapped);
  const found = name === "map-discovery" ? FIRST_STEPS : FARADAY_PLACES.map(place => place.key);
  galleryMap.discoveries(found);
  if (mapped) galleryMap.update([-2, 0, -5.5], 0, name === "map-discovery" ? WORK_BEYOND : []);
  shellPanels.invitation(name === "invitation" || name === "fit-stress");
  shellPanels.tradeInvitation(name === "fit-trade-invitation");
  shellPanels.friendRequest(name === "friend-request");
  notices.clear();
  if (name === "notices" || fit || name === "helm-race" || name === "helm-race-briefing") {
    chat.system(GALLERY_LINES.UNLOCKED);
    notices.discovery("Faraday Station");
    notices.objective({ questId: "CROSSED_WIRES", id: "CROSSED_WIRES:CHIPS", feedback: "Order Chips", current: 2, required: 4 });
  }
  // A turn-in, a sale and a wingmate's find, as the server announces them, so the fixture shows each receipt.
  if (name === "notices") {
    const { xp, credits, items = [] } = CONTENT.quests.LOCKOUT!.rewards;
    for (const [op, d] of [
      ["quest_completed", { questId: "LOCKOUT", unlocks: [], items: items.map(({ item, quantity }) => ({ itemId: item, count: quantity })), credits, xp }],
      ["sold", { items: [{ itemId: "FUSE_CLIP", count: 4 }, { itemId: "BRAKE_SHOE", count: 3 }], credits: 84 }],
      ["party_loot", { id: "gallery-Bo", name: "Bo", itemId: "THE_FIREFLY", count: 1 }],
    ] as const) hud.message(op, d);
  }
  setShellScene(helm ? "HELM" : interior ? "INTERIOR" : "ZONE");
  hud.show("ZONE");
  boarded = false;
  const state = STATES[name === "full-party" ? "questlog" : name === "fit-inventory" ? "inventory-a3" : name === "fit-inventory-full" ? "inventory-full" : name];
  if (state) state();
  else if (fit) session(character(), calm());
  else STATES.overview!();
  if (fit) {
    // A real local refusal and received-item feed; the scene's panels remain intact.
    hud.message("combat", { meters: { FOCUS: meter(0, 100) } });
    hud.action("ability2", true);
    hud.message("item_received", { itemId: "CLOCKWORK_MUSIC_BOX", count: 1, source: "LOOT" });
    hud.message("item_received", { itemId: "CUTTER_CONTACTS", count: 22, source: "LOOT" });
  }
  // A state that boarded (build mode, say) stands as it left the cabin.
  if (interior && !boarded) {
    aboard(name === "fit-inventory-full" ? fullInventory() : character());
    if (name === "fit-docks") {
      hud.action("progress", true);
      hud.message("completion", completionSummary());
    }
  }
  if (name === "fit-transporter" && !helm) {
    hud.toggle("transporter");
    hud.message("navigation", { blocked: null, destinations: SCROLL_DESTINATIONS });
  }
  // The longest greeting: its window holds it whole (tests/hud/fit.ts).
  if (name === "fit-dialog" || name === "fit-dialog-log")
    greet(Object.values(CONTENT.npcs).reduce((a, b) => (b.greeting?.length ?? 0) > (a.greeting?.length ?? 0) ? b : a).id);
  // Talking to someone, then opening the log: the two windows stand side by side.
  if (name === "fit-dialog-log") hud.action("questLog", true);
  if (name === "fit-offer") STATES["offer-rewards"]!();
  if (name === "fit-offer-long" || name === "fit-offer-many") {
    openOffer(name === "fit-offer-long" ? GALLERY_LONG_QUEST : "MAGPIE");
  }
  if (name === "fit-bar") arrangeBarByHand();
  // Still held: the bar shows its empty slots while Second Wind is carried.
  if (name === "fit-bar-dragging") lift(bagSlot(0)!);
  if (name === "fit-loot") STATES.loot!();
  if (name === "fit-vendor") {
    session(character({ level: 1, credits: 20,
      buyback: [{ entryId: "long-sale", itemId: "BLUEPRINT_HIGH_THRUST_JETS", count: 1, price: 420 }] }), calm());
    hud.message("vendor_open", { talk: newTalk(), vendorId: "OUTFITTER", npcId: "DOT_CALLOWAY",
      stock: vendorStock("OUTFITTER").map(itemId => ({ itemId, price: buyPrice("OUTFITTER", itemId)! })) });
  }
  if (!helm && (name === "fit-trade" || name === "fit-trade-other" || name === "fit-markers")) {
    const ada = { id: SELF, name: "Adelinde", items: [stack("WARDEN_SIDEARM"), stack("BLUEPRINT_CRUISE_ENGINE"), stack("SHIELD_JOLT", 3), stack("QUICKWIRE_TONIC", 2), stack("BULKHEAD_TONIC"), stack("HULL_NIGHT_RUNNER_WAYFARER")], credits: 1284, accepted: false };
    const cora = { id: "guest-2", name: "Coravel", items: [stack("HULL_NIGHT_RUNNER_WAYFARER"), stack("SURVEYOR_STABILISER"), stack("BLUEPRINT_CRUISE_ENGINE"), stack("SHIELD_JOLT", 3), stack("QUICKWIRE_TONIC", 2), stack("BULKHEAD_TONIC")], credits: 528, accepted: true };
    hud.message("trade_state", { trade: { id: "gallery-trade", yours: name === "fit-trade-other" ? cora : ada, theirs: name === "fit-trade-other" ? ada : cora } });
  }
  if (helm) disposeHelm = galleryHelm(hud, name === "fit-race" ? "helm-fit-race" : fit ? "helm-fit" : name, () => settings.centredFrames,
    galleryTooltip.bind(), notices, text => chat.system(text), name === "fit-transporter" || name.startsWith("helm-transporter"));
  else if (shell.dataset.scene === "INTERIOR") disposeHelm = galleryAboard(settings.centredFrames);
  // Menus open over the staged scene; the newest window is theirs.
  if (name === "friends" || name === "friends-empty") {
    if (name === "friends-empty") shellPanels.empty();
    shellPanels.social.toggle(true);
  }
  if (name === "friends-add") {
    shellPanels.social.toggle(true);
    $<HTMLButtonElement>(".social-add").click();
  }
  if (name === "friend-menu") {
    shellPanels.social.toggle(true);
    const row = $<HTMLElement>('.friends-list li[data-online]');
    const at = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.left + 80, clientY: at.top + 12 }));
  }
  if (name === "player-menu") shellPanels.party.menu("guest-3", "Finnegan", { x: 520, y: 320 });
  if (name === "menu") shellPanels.menu.toggle(true);
  if (name === "fit-menu-social") { shellPanels.menu.toggle(true); shellPanels.social.toggle(true); }
  if (name === "fit-questlog") {
    showCharacter(character({ quests: SCROLL_QUESTS }));
    hud.action("questLog", true);
    $<HTMLButtonElement>(`.questlog-panel .log-row-select[data-quest-id="${GALLERY_LONG_QUEST}"]`).click();
  }
  if (name === "fit-progress" || name === "fit-progress-places") {
    hud.action("progress", true);
    hud.message("completion", completionSummary());
    if (name === "fit-progress-places") $<HTMLButtonElement>('.completion-panel [data-category="places"]').click();
    hud.action("bag", true);
  }
  if (name === "fit-decor") STATES["build-catalog"]!();
  if (name === "fit-build-rooms") STATES["build-rooms-chosen"]!();
  if (name === "fit-build-styles") STATES["build-styles"]!();
  if (name === "fit-defeat") {
    hud.message("combat", { shields: meter(0, 1210), defeated: true, inCombat: false, cast: null, auto: null });
    hud.message("salvage_dropped", { items: LOST_SALVAGE });
    entities.get(SELF)!.corpseExpiresAt = NOW + 300_000;
  }
  if (name === "fit-ship-lost") {
    hud.message("ship_destroyed", { items: LOST_SALVAGE });
    hud.message("ship_state", { derelict: NOW + 300_000 });
  }
  if (name === "fit-settings" || name.startsWith("settings-")) {
    gallerySettings.show();
    $<HTMLButtonElement>(`#settings-tab-${name.startsWith("settings-") ? name.slice(9) : "controls"}`).click();
  }
  if (name === "fit-feedback") {
    galleryFeedback.show();
    const draft = $<HTMLTextAreaElement>("#feedback-text");
    draft.value = "The station window kept its shop on screen. ".repeat(40);
    draft.dispatchEvent(new Event("input"));
  }
  if (name === "fit-character" || name === "fit-character-empty") {
    const c = characterEquipmentFixture(character());
    if (name === "fit-character-empty") {
      c.level = 1;
      c.weapon = null;
      for (const slot of EQUIPMENT_SLOTS) c.equipment[slot] = null;
    }
    showCharacter(c);
    hud.message("combat", characterEquipmentCombat(c, calm()));
    hud.action("character", true);
    hud.action("bag", true);
  }
  if (name === "front-door" || name === "sign-in" || name === "registration" || name === "creation") {
    root.hidden = true;
    shell.hidden = true;
    galleryAuth.show();
    if (name !== "sign-in") {
      $<HTMLButtonElement>("#auth-back").click();
      if (name !== "front-door") $<HTMLButtonElement>("#auth-new").click();
      if (name === "creation") {
        // This read-only gallery stages the card; real registration checks availability against the account service.
        $<HTMLElement>("#credentials").hidden = true;
        $<HTMLElement>("#creation").hidden = false;
      }
    }
  }
  // Smoke shots can simulate a short shared rail at desktop resolution without inventing extra finite data.
  const room = Number(params.get("room"));
  if (room > 0) {
    for (const panel of document.querySelectorAll<HTMLElement>(".dialog-panel, .questlog-panel, .transporter-panel, .vendor-panel, .loot-panel, #social-panel"))
      panel.style.maxHeight = `min(${room}px, var(--hud-dock-room, ${room}px))`;
  }
  hud.frame(started + 250);
  if (pingFixture) {
    for (const [id, fromName, position] of [["own", "Adelinde", [-2, 0, -5.5]], ["party", "Coravel", [4, 0, -9]]] as const) {
      hud.message("map_ping", {
        id, fromId: id === "own" ? SELF : "guest-2", fromName, zoneId: "FARADAY_STATION",
        position: [...position], durationMs: 5000, expiresAt: host.now() + 5000,
      });
    }
  }
  galleryMap.pings(hud.pings());
  layoutHudNow();
  layoutHudNow();
  if ((name === "fit-markers" || pingFixture) && !helm) {
    const layer = document.createElement("div");
    layer.id = "gallery-world-markers";
    // The game's own layer (#world-markers, style.css): under the HUD and never the pointer's.
    layer.style.cssText = "position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: var(--z-markers);";
    document.body.append(layer);
    const markers = createMarkers(layer);
    markers.set(name === "fit-markers" ? [{ id: "covered-guide", label: "Trade objective", position: [20, 0, 0], kind: "OBJECTIVE", targetIds: [], tracked: true }] : []);
    markers.pings(pingFixture ? hud.pings() : []);
    const viewProj = new Float32Array(16);
    if (pingFixture) {
      viewProj[0] = 0.04;
      viewProj[9] = -0.04;
      viewProj[15] = 1;
    } else viewProj[0] = viewProj[5] = viewProj[10] = viewProj[15] = 1;
    markers.update([0, 0, 0], { eye: [0, 0, 0], target: [0, 0, -1], viewProj, fovY: 1 }, true);
  }
}
Object.assign(window, { frontierGallery: {
  fixtures: [...Object.keys(STATES), "full-party", "friends", "friends-empty", "friends-add", "friend-menu", "friend-request", "player-menu", "menu", "invitation", "notices", "helm-notices", "helm-race", "helm-race-briefing", "helm-destroyed", "helm-throttle-cut", "helm-ability-tip",
    "helm-warp-unready", "helm-warp-ready", "helm-no-action", "helm-transport-priority", "helm-flight-priority", "helm-ranks",
    "starmap-empty", "starmap-discovered", "starmap-charted", "starmap-course", "starmap-body-course",
    "map-pings", "map-pings-full",
    "fit-trade-other", "fit-dialog", "fit-dialog-log", "fit-offer", "fit-offer-long", "fit-offer-many", "fit-vendor", "fit-loot", "fit-transporter",
    "fit-stress", "fit-trade-invitation", "fit-trade", "fit-menu-social", "fit-race", "fit-markers", "fit-character", "fit-character-empty", "fit-inventory", "fit-inventory-full", "fit-questlog", "fit-progress", "fit-progress-places", "fit-map", "map-discovery",
    "fit-decor", "fit-build-rooms", "fit-build-styles", "fit-defeat", "fit-ship-lost", "fit-settings", "settings-controls", "settings-graphics", "settings-audio",
    "front-door", "sign-in", "registration", "creation", "fit-feedback", "fit-station", "fit-bar", "fit-bar-dragging"],
  render: renderFixture,
  // What the page's next frame would do, done now: the HUD's frame, its layout pass and the open map's fit.
  settle() { hud.frame(started + 250); layoutHudNow(); galleryMap.fit(); galleryHelmFrame(); },
  commands: sent,
  /** A ground nameplate drawn as view/labels.ts draws one (hud/plate.ts), in its layer and with its shields bar, for the parity test. */
  plate() {
    const look = { tone: "neutral", star: null, selected: false, name: "Welder Drone", tag: "" };
    const plate = document.createElement("span");
    plate.className = nameplateClass(look);
    plate.dataset.galleryPlate = "";
    plate.append(...nameplateChildren(look, null));
    plate.append(plateBar("span.nameplate-shields", "nameplate-fill").bar);
    const layer = document.createElement("div");
    layer.className = "nameplate-layer";
    layer.append(plate);
    document.body.append(layer);
  },
  /** Explicit server responses for recordings; sending a mutation never fabricates an authoritative response. */
  message(op: string, d: unknown) {
    if (op === "character_update") {
      const update = d as ServerEvents["character_update"];
      if (update.quests && stagedCharacter) for (const objective of objectiveUpdates(stagedCharacter.quests, update.quests)) notices.objective(objective);
      if (stagedCharacter) stagedCharacter = { ...stagedCharacter, ...update };
    }
    if (op === "quest_completed") {
      notices.questComplete((d as ServerEvents["quest_completed"]).questId);
    }
    if (op === "character") stagedCharacter = d as CharacterView;
    hud.message(op, d);
    if (op === "entity_update") {
      const update = d as ServerEvents["entity_update"], entity = entities.get(update.id);
      if (entity) Object.assign(entity, update);
    }
    hud.frame(started + 250);
    layoutHudNow();
  },
  get character() { return stagedCharacter; },
  get sequence() { return seq; },
  get talk() { return talks ? `gallery-${talks}` : null; },
  /** What the open cabinet game's stage would draw (hud/arcade.ts), or null. */
  get arcade() { return hud.arcadeShow(); },
  /** Esc's step back out of an open layer: a window, a confirm or the game window's own. */
  back() { hud.layers.find(layer => layer.open())?.back(); hud.frame(started + 250); layoutHudNow(); },
  action(action: Action, shift = false, down = true) { hud.action(action, down, shift); layoutHudNow(); },
  /** Settings › Keybinds: `action`'s primary key set to `code` over the defaults (null: the defaults back). */
  bind(action: Action, code: string | null) { setBindings(code ? rebind(defaultBindings(), action, 0, code).bindings : defaultBindings()); layoutHudNow(); },
  /** World-use recordings use the same fixed right-click action as the real scene. */
  click(id: string, shift = false) { hud.click(id, "INTERACT", shift); layoutHudNow(); },
  /** The captain targets an entity (a frame or the world clicked), as `hud.select` does. */
  select(id: string) { hud.select(id); layoutHudNow(); },
  /** Recording-only setting changes are in-memory, never persisted to the player's preferences. */
  autoLoot(on?: boolean) { if (on !== undefined) settings.autoLoot = on; return settings.autoLoot; },
  /** The captain takes up another weapon, its kit on the bar, without leaving the fixture (the bar's per-weapon test). */
  equip(itemId: string) {
    showCharacter(character({ weapon: stack(itemId) }));
    hud.message("combat", { bar: resolveKit(itemId).abilities.map(({ id }) => id) });
    hud.frame(started + 250);
    layoutHudNow();
  },
  configure(hideButtons: boolean, centred: boolean, focused: boolean, lines = 4) {
    applyUiScale();
    chatLines = lines;
    applyHudLayout({ hideButtons, chatLines, clearChat: params.has("chat-clear"), xpColour });
    settings.centredFrames = centred;
    if (focused) chat.focus(); else $<HTMLInputElement>("#chat-input").blur();
    return Number(document.documentElement.style.getPropertyValue("--ui-scale"));
  },
} });
if (panel === "index") {
  document.body.innerHTML = `<ul style="font:16px var(--font);color:var(--text);padding:40px">${Object.keys(STATES)
    .map((name) => `<li><a style="color:var(--ochre)" href="?panel=${name}">${name}</a></li>`).join("")}</ul>`;
} else {
  try {
    renderFixture(panel, params.get("scene") === "helm" ? "HELM" : params.get("scene") === "interior" ? "INTERIOR" : "ZONE");
  } catch (error) {
    // A broken state shows its error on the page, where a shot sees it.
    const box = document.createElement("pre");
    box.style.cssText = "position:fixed;left:20px;bottom:20px;z-index:99;max-width:60%;padding:12px;background:var(--panel-solid);color:var(--hostile);font:12px var(--font);white-space:pre-wrap";
    box.textContent = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
    document.body.append(box);
  }
}

// A shot freezes the UI's clock a moment after the state was set (combat text mid-rise); `?live` lets it run.
const live = params.get("live") !== null;
const draw = () => hud.frame(live ? performance.now() : started + 250);
const repeat = () => { draw(); requestAnimationFrame(repeat); };
requestAnimationFrame(() => requestAnimationFrame(() => {
  if (live) repeat(); else draw();
  window.frontierReady = true;
}));
