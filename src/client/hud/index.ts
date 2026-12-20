// The ground HUD (DOM and CSS over the canvas), mounted by ClientShell into `#hud`. It folds
// the zone's private state from every server message (`message`), takes the ground actions the input layer routes to
// it (`action`, `click`), owns the target, and sends zone commands through the host. Nothing here draws the world: the
// view reads `target` and `markers`.
import { copyTable, say, template, type Said } from "../../shared/copy";
import { xpFloat } from "../../shared/format";
import "./hud.css";
import { mountHudLayout } from "./layout";
import { syncWindows, windowLayers } from "./windows";
import type { CueId } from "../../../build/audio/recipes";
import { CONTENT } from "../../shared/content";
import { laidAt } from "../../shared/combat/areas";
import type { Telegraph } from "../../shared/protocol/zone";
import { MAP_PING_COOLDOWN_MS, yawQuat, type ActionId, type Cast, type CharacterView, type CombatView, type CommandResult, type Destination, type Entity, type Meter, type Motion, type QuestShareResult, type ServerEvents, type ShipCustomizationView, type ShipStateEvent, type SpaceSession, type Stack, type Status, type Vec3 } from "../../shared/protocol";
import { padAt } from "../../shared/pads";
import { interactionDistance, PAD_REACH, REACH } from "../../shared/reach";
import { SOL } from "../../shared/space";
import { capacityOf } from "../../shared/ship-stats";
import { activeUpgrades } from "../../shared/ship-upgrades";
import { WORLD_ID, zoneGeometry } from "../../shared/world";
import { WORK_SECONDS, distance } from "../../shared/rules";
import { movesCaster } from "../../shared/combat/effects";
import { abilityRange, abilityStart, afterChargeSkipped, afterCost, raises, resolveKit, resourceAt, toggledStatus, type KitAbility } from "../../shared/abilities";
import { actionRefusal, judgePress, trainingProp } from "../../shared/press";
import { liveRefitRefusal, ownedDecor, ownedMoods } from "../../shared/ship-refit";
import { vendorBuys } from "../../shared/vendors";
import { equip as equipGear, gearBlocked, moveSlot, unequip as unequipGear, type Loadout } from "../../shared/loadout";
import { consumable, type RunningFood } from "../../shared/consumables";
import { buffEffect } from "../../shared/item-use";
import { available, questStartedBy, shopOnly, workVerb } from "../../shared/quests";
import { bound, keyHint, onBindingsChange, refreshKeyHints, type Action } from "../input/bindings";
import type { Settings } from "../input/settings";
import type { EscLayer } from "../input/escape";
import { USE_CUES } from "../beats";
import { hitLanding } from "../shots";
import { SelfShields } from "../landings";
import { artVersion, loadPaintedArt } from "./art";
import { AbilityBar, familyOf } from "./bar";
import { BagsPanel, abandonQuestion, destroyQuestion, salvageSale } from "./bags";
import { conversationHidesPrompt } from "../visibility";
import { CharacterPanel } from "./character";
import { CompletionPanel } from "./completion";
import { nowhere, TransporterPanel } from "./transporter";
import { ArcadePanel, type ArcadeHost } from "./arcade";
import { PayDirtPanel } from "./paydirt";
import { arcadeGame } from "../../shared/arcade";
import type { ArcadeShow } from "../space/arcade-stage";
import { actOf } from "./act";
import { CHROME_TEXT, Confirm, DefeatPanel, InteractPrompt, LogoutCountdown, ShipLossPanel, XpBar } from "./chrome";
import { CombatText, GUNS_STACK, stackKey } from "./combat-text";
import { h, setData, zoomToFit } from "./dom";
import { clickAct, frameClicks, interactionPrompt, nearestInteractable, padEntity, worldTip, worldUse, type ClickRole, type WorldContext } from "./interaction";
import { LootPanel, lootAfter, lootGiven } from "./loot";
import { buffEnded, itemUsed, rearmed, replayLoadout, withWhatFits, type UsedItem } from "./gear";
import { bought, boughtBack, sold } from "./shopping";
import { eligibleObjectiveMarkers, nearestPlace, objectiveMarkers, type ObjectiveMarker } from "./objectives";
import { DialogPanel, QuestLog, QuestTracker, withItemDestroyed, withQuestAbandoned, withQuestAccepted, withQuestCompleted, withQuestTalked } from "./quests";
import { CLIENT_REFUSALS, QUIET_REASONS, refusalText, type RefusedAct } from "../../shared/refusals";
import { VendorPanel } from "./vendor";
import { JukeboxPanel, type JukeboxView } from "./jukebox";
import { cabinMusic } from "../../shared/jukebox";
import { ShipPanel } from "./ship";
import { TradePanel } from "./trade";
import { apply, emptyHud, overlay, type DialogWindow, type Guess, type HudData, type Part } from "./state";
import { attackable, nextTarget, targetable } from "./targeting";
import { cursorFor, type GameCursor } from "../ui/cursors";
import { createMapPings } from "../ui/map-pings";
import { abilityTip, blueprintRequirement, getTooltip, type Tip } from "./tooltip";
import { CastBar, PlayerFrame, ScreenFeel, TargetFrame, castName } from "./units";
import { HUD_TIP, windowItemTip, type ItemTipExtra, type ItemWindow } from "./item-tips";
import { createReceipts } from "./receipts";
import { BuildCatalog, type CatalogRoom } from "./build-catalog";
import { BuildKeyLine } from "./build-keys";
import { Decorator, roomAt, type DecorShown, type Ray } from "./decorate";

const HUD_FEEDBACK = copyTable("hud feedback", "feedback", { REQUIRES: template((name: string) => `Requires ${name}`, ["Order Chip"]) });
const HUD_CHAT = copyTable("hud chat lines", "chat", {
  TRADE_COMPLETED: template((name: string) => `Trade completed with ${name}.`, ["Sam"]),
});

const SHARE_CHAT = copyTable("quest sharing chat lines", "chat", {
  SHARING: template((name: string, quest: string) => `Sharing ${quest} with ${name}.`, ["Ember", "Strays"]),
  ON_QUEST: template((name: string, quest: string) => `${name} is already on ${quest}.`, ["Ember", "Strays"]),
  DONE: template((name: string, quest: string) => `${name} has completed ${quest}.`, ["Ember", "Strays"]),
  INELIGIBLE: template((name: string, quest: string) => `${name} is not eligible for ${quest}.`, ["Ember", "Strays"]),
  LOG_FULL: template((name: string, _quest: string) => `${name}'s quest log is full.`, ["Ember", "Strays"]),
  BUSY: template((name: string, _quest: string) => `${name} is busy.`, ["Ember", "Strays"]),
  TOO_FAR: template((name: string, _quest: string) => `${name} is too far away to share with.`, ["Ember", "Strays"]),
  ACCEPTED: template((name: string, quest: string) => `${name} accepted ${quest}.`, ["Ember", "Strays"]),
  DECLINED: template((name: string, quest: string) => `${name} declined ${quest}.`, ["Ember", "Strays"]),
} satisfies Record<QuestShareResult, unknown>);
const HUD_CONTROL = copyTable("hud prompts", "control", { BEAM_TO: template((place: string) => `Beam to ${place}`, ["Sol Station"]) });
/** An external interaction/reference panel sharing the HUD's two window places. */
export interface DockedPanel {
  /** Its `hidden` changed: reconcile window membership and refresh measurements. */
  fit(): void;
  /** The HUD's tooltip for what the pointer is over in it, or none. */
  hover(element: HTMLElement | null, tip: Tip | null): void;
  dispose(): void;
}

export type { ObjectiveMarker } from "./objectives";
/** The HUD's own panels: on their keys and their buttons in the shell's row, and the transporter on a pad's interact. */
type HudPanel = "character" | "ship" | "bags" | "questLog" | "progress" | "transporter";
const PANEL_KEYS: Partial<Record<string, HudPanel>> = { character: "character", ship: "ship", bag: "bags", questLog: "questLog", progress: "progress" };

/** What the HUD is given by the client shell. */
export interface HudHost {
  /** Sends a zone command; returns its `seq` (0 when it could not be sent). */
  send(op: string, d: unknown): number;
  /** Only the connection is lost (no transfer or load): world clicks only target, and a command not sent says why. */
  offline(): boolean;
  /** Server clock, ms. */
  now(): number;
  selfId(): string | null;
  entity(id: string): Entity | undefined;
  entities(): Iterable<Entity>;
  /** Where and when (server ms) the screen last drew a replicated entity, or null if it has not: what a press at it judges. */
  seen(id: string): { at: number; motion: Motion } | null;
  /** The local player's predicted feet position. */
  position(): Vec3;
  /** Whether the predicted player is translating or airborne. Turning alone is stationary. */
  moving(): boolean;
  /** The local player's predicted heading (radians about +y, 0 faces +z). */
  heading(): number;
  /** The camera's heading: the view looks along (−sin yaw, −cos yaw). */
  cameraYaw(): number;
  /** Where the pointer (the screen's centre in Mouselook) meets the floor at `height`; null looking at the sky: what a ground-targeted ability is placed on. */
  groundAt(height: number): Vec3 | null;
  /** The ground being placed on, drawn as the ability will lay it (null ends it). */
  reticle(shape: Telegraph | null): void;
  /** The pointer's ray into the scene drawn, null when it has none: what a decor piece is aimed with. */
  ray(): Ray | null;
  /** In build mode, the placed piece `ray` is visibly on (by the triangles drawn; a pet by its body), by placement id; null on none. */
  pieceOn(ray: Ray): string | null;
  /** In build mode: the pieces, ghosts, shown room and doorways the cabin draws (null: its own as the server has them). */
  decorate(shown: DecorShown | null): void;
  /** In build mode, the decor bar's open tab: its pieces' models fetched ahead, so the first pick is on the pointer at once. */
  prefetchDecor(items: readonly string[]): void;
  /**
   * Where combat text over the entity stands, viewport CSS px: the top centre of its nameplate as drawn this frame,
   * or over it (its head, its ship) when it wears none; false when it is off screen or gone.
   */
  floatAnchor(id: string, out: { x: number; y: number }): boolean;
  /** Retained informational messages in chat. */
  notice(text: Said<"chat"> | HTMLElement): void;
  /** Immediate refusals in the shared objective/refusal Feedback surface. */
  feedback(text: Said<"feedback">): void;
  /** A UI sound for the HUD's own acts (panels, targets, refusals, trades, equips); the server's events (quests,
 * levels, loot) are heard by audio.ts itself. */
  cue(name: CueId, detail?: Record<string, unknown>): void;
  /** The effects bus, for a cabinet's own sound chip (audio.ts `chip`). */
  chip(): { context: AudioContext; out: AudioNode } | null;
  /** Gives the keyboard back to the game. */
  focus(): void;
  /** Held movement intent, independent of rooted velocity; absent means forward. */
  movementDirection?(): Vec3 | undefined;
  targetChanged(id: string | null): void;
  /** A panel opened or closed (on its key or its button): the shell's button row shows it pressed. */
  panelShown(id: HudPanel, open: boolean): void;
  /** A player's menu (invite, lead, remove, hand over gear) at a viewport point: a click on them or their frame with the orbiting button, or a right-click on the target frame. */
  unitMenu(id: string, name: string, at: { x: number; y: number }): void;
  /** Beams to a listed place, or (null) requests the pad key's destination list (ground may beam to the only ship); returns its request sequence, or 0 if unsent. */
  travel(destination: Destination | null): number;
  /** Prepares one intentionally hovered, focused or selected destination without travelling. */
  prepareTravel(destination: Destination): void;
  /** The log-out countdown began or ended (the menu's button reads Log out or Cancel logout). */
  logoutRunning(running: boolean): void;
  /** The countdown ran out, or Log out was pressed offline: ends the session as the menu's Log out once did. */
  logoutReady(): void;
}

export interface Hud {
  /** Every server message, session_ready included; the HUD ignores what it does not hold. */
  message(op: string, d: unknown): void;
  /** A bound ground action; Shift inverts Auto loot for this interaction only. True when the HUD consumed it. */
  action(action: Action, down: boolean, shift?: boolean): boolean;
  /**
 * A click on the world (a press let go without a drag): the picked entity (or none), the fixed button role
 * (interaction.ts clickAct), Shift, and where (viewport px).
 */
  click(id: string | null, role: ClickRole, shift: boolean, at?: { x: number; y: number }): void;
  /** Esc's first step in build mode while something is held: puts it back. False when nothing is. */
  dropDecor(): boolean;
  /** Build mode is on in the captain's own cabin. */
  building(): boolean;
  target(): string | null;
  /**
 * The pointer over `id` in the world (or over nothing): its tooltip shows at once in a stable area clear of the right rail, and
 * the cursor it gets is returned: its role, dim beyond the reach that role needs (interaction.ts worldUse).
 */
  hover(id: string | null): GameCursor;
  /** Opens or closes a panel, as its key does (its button in the shell's row). */
  toggle(panel: HudPanel): void;
  /** The interact key on a transporter pad (aboard, the cabin's): asks the server, which beams to the only place offered or answers with the list to open; open, beams on. */
  transport(): void;
  /** Ends build mode (leaving the cabin, taking the helm). */
  endBuilding(): void;
  /**
   * The menu's Log out: starts the server's countdown, or, while one runs, cancels it. Nothing changes until the server
   * answers. Offline there is no countdown: the session ends at once.
   */
  logoutToggle(): void;
  /** A refusal in shared Feedback in every scene, heard as a refusal (`why` names it for the audio log). */
  warn(text: Said<"feedback">, why?: string): void;
  /** Targets an entity in view (a party frame clicked). */
  select(id: string): void;
  /** The NPC whose conversation or wares are open (its entity id), for the camera to frame; else null. */
  talkingTo(): string | null;
  markers(): readonly ObjectiveMarker[];
  eligibleObjectives(): readonly ObjectiveMarker[];
  /** Place an own ping, echoed by the server and shared with the party. */
  ping(position: Vec3): void;
  pings(): readonly ServerEvents["map_ping"][];
  /** Movement input is frozen (defeated). */
  immobile(): boolean;
  inCombat(): boolean;
  /** The player's combat clock as they see it (the server's, with the guesses at commands still on their way); null off the ground. */
  combat(): CombatView | null;
  /** The character as the player sees it: the server's, with the guesses at commands still on their way. */
  character(): CharacterView | null;
  /** Whether a quest's Accept or Complete was pressed and the server has not answered it yet (its sound already played). */
  pressedQuest(questId: string): boolean;
  /** Whether a take from a loot window or a body was pressed and the server has not answered it yet (its sound already played). */
  pressedLoot(): boolean;
  /** Whether an item use was pressed and the server has not answered it yet (its sound already played). */
  pressedUse(): boolean;
  /** Per animation frame. */
  frame(now: number): void;
  /**
   * What Esc backs out of (input/escape.ts): every window, each by its own frame (hud/windows.ts), and what is no
   * window: a confirm, a cabinet game, build mode.
   */
  readonly layers: readonly EscLayer[];
  /** Esc with nothing open: cancels a logout, else your cast, else clears your target. False when there was none. */
  stopActivity(): boolean;
  /** The interact key on a defeat screen (Respawn on foot, Tow home aboard a disabled ship): presses its button. True when it did. False too while the cabin has something else for it (`claimInteract`). */
  recover(): boolean;
  /** Aboard, whether the cabin has something in reach for the interact key (the helm, the pad, a pet): Tow home then leaves the key to it and drops its hint. */
  claimInteract(claimed: boolean): void;
  /** On a zone's floor, whether the HUD has the interact key spoken for whatever stands in reach: a defeat to rise from, loot to take, a conversation to answer, the transporter's list open. */
  holdsInteract(): boolean;
  /** Aboard, whether the captain is in reach of the cabin's transporter pad: the HUD keeps where it goes current for the key. */
  padReach(inReach: boolean): void;
  /** Opens the game of `game`'s cabinet, the one the captain is at (the cabin's interact prompt, guests too), fullscreen. */
  openArcade(game: string): void;
  /** Aboard, the game of the cabinet in the captain's reach, or null: walking away from the one playing closes its game. */
  arcadeReach(game: string | null): void;

  openJukebox(): void;
  /** Aboard, whether a jukebox is in the captain's reach: walking away closes its window. */
  jukeboxReach(inReach: boolean): void;
  /** What the open game's stage draws this frame (space/arcade-stage.ts), or null when none is played or it is played on a screen of its own. */
  arcadeShow(): ArcadeShow | null;
  /** Whether a cabinet's game is open: it then takes every key but Esc and chat. */
  arcadeOpen(): boolean;
  /**
 * The scene shown (null: no session): action bars and frames on foot; shared panels, Loot and world XP in every scene.
 */
  show(scene: "ZONE" | "INTERIOR" | "HELM" | null): void;
  /** Lays a window built outside the HUD out in its window row. Already-laid-out panels keep their owner. */
  dockPanel(root: HTMLElement): DockedPanel;
}

type Pending = { act: RefusedAct; abilityId?: string; itemId?: string; spends?: boolean; heard?: boolean };
const ITEM_ACTS: Partial<Record<string, RefusedAct>> = {
  equip: "EQUIP", unequip: "EQUIP", item_use: "USE", loot_take: "LOOT", interact: "LOOT",
  vendor_buy: "VENDOR", vendor_sell: "VENDOR", vendor_buyback: "VENDOR",
  quest_accept: "QUEST", quest_complete: "QUEST", quest_abandon: "QUEST",
  quest_share: "QUEST", quest_share_accept: "QUEST", quest_share_decline: "QUEST",
  exterior_apply: "REFIT", interior_apply: "REFIT",
  logout_start: "LOGOUT",
};
/** The trades that spend credits, heard as a purchase; the vendor's others (a sale) are credits coming in. */
const SPENDS: Partial<Record<string, true>> = { vendor_buy: true, vendor_buyback: true };
/** Commands the HUD sends on its own, not at a press: offline they go unsent without a word. */
const AMBIENT_OPS: Partial<Record<string, true>> = { completion_open: true, ship_customize: true, talk_end: true, navigation: true, quest_share_decline: true };
/** Why a running auto or a charge ended, when the player did not end it: worth saying. */
const ACTION_END_TEXT: Partial<Record<string, true>> = { OUT_OF_RANGE: true, NO_LINE_OF_SIGHT: true, NOT_FACING: true };
/** The quest presses whose answer moves a conversation on (and an accepted one into chat). */
type QuestPress = "quest_accept" | "quest_complete" | "quest_share_accept";

/**
 * `settings` is the live object Settings writes into (main.ts), read where it is used: Interact on target at each NPC
 * click, Auto loot at each wreck clicked, the centred frame every frame.
 */
export function mountHud(root: HTMLElement, host: HudHost, settings: Readonly<Pick<Settings, "interactOnTarget" | "autoLoot" | "centredFrames">>): Hud {
  void loadPaintedArt();
  /** The server's state and the windows the HUD itself opened or closed: what `apply` folds into. */
  const truth: HudData = emptyHud();
  /** What the player sees and acts on: `truth` with the guesses at commands still on their way laid over it. */
  const data: HudData = emptyHud();
  const guesses = new Map<number, Guess>();
  /** Shows a guess at what command `seq` does until its result (nothing if it was not sent). */
  function guess(seq: number, next: Guess) {
    if (!seq) return;
    guesses.set(seq, next);
    overlay(data, truth, guesses.values());
    redraw(next.parts);
  }
  /** A window the HUD opens or closes itself, kept under the guesses. */
  function setWindow<K extends "loot" | "dialog" | "vendor">(window: K, value: HudData[K]) {
    truth[window] = value;
    overlay(data, truth, guesses.values());
  }
  let equippedKit = resolveKit(null);
  const hint = (action: string) => keyHint(action as Action);
  let target: string | null = null;
  let scene: "ZONE" | "INTERIOR" | "HELM" | null = "ZONE";
  /**
   * Shown whole on foot from the first session until the scene itself changes: `shard_changed` and the next
   * `session_ready` clear the zone's data while a beam out still plays, before the cover is down, so the ground HUD
   * follows the scene, not that data. Aboard and at the helm its panels show once the character's view is in.
   */
  const shown = () => scene === "ZONE" ? !!data.selfId : scene !== null && !!data.character;
  let markers: ObjectiveMarker[] = [];
  let eligibleObjectives: ObjectiveMarker[] = [];
  const mapPings = createMapPings();
  /** The character's running Tonics and food as status chips: the player frame's buffs where no fight runs (aboard). */
  let restingStatuses: Status[] = [];
  let restingBuffs: CharacterView["buffs"] | null = null;
  /** Loot commands pressed and not yet answered: the take's sound already played at the press, so the items landing are not heard again. */
  const lootPresses = new Set<number>();
  /** Item uses pressed and not yet answered: the use's sound already played at the press, so the server's is not heard again. */
  const usePresses = new Set<number>();
  /** The conversation the player last closed: a panel of it still on its way is dropped. */
  let endedTalk: string | null = null;
  /** What your last fall outside an instance dropped, shown on the defeat panel until you are back on your feet. */
  let dropped: ServerEvents["salvage_dropped"] | null = null;
  const pending = new Map<number, Pending>();
  /** Latest local intent wins until its acknowledgement, including a clear before the start reply arrives. */
  let autoRequest: { seq: number; on: boolean } | null = null;
  /** The channel a work node or chest will start, shown from the press until the interact command's result (the server's own is on the self entity). */
  let workGuess: { seq: number; label: string; startAt: number; endAt: number } | null = null;
  const struckAt = new Map<string, number>();
  let lastPingAt = -Infinity;

  const tooltip = getTooltip();
  const confirm = new Confirm();
  const screenFeel = new ScreenFeel();
  const selfShields = new SelfShields();
  const playerFrame = new PlayerFrame(cancelBuff);
  const targetFrame = new TargetFrame();
  // A player in the target frame: right-click it for their menu (invite and the rest), as on them in the world.
  targetFrame.root.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const aimed = target ? host.entity(target) : undefined;
    if (aimed?.kind === "PLAYER") host.unitMenu(aimed.id, aimed.name, { x: event.clientX, y: event.clientY });
  });
  // Your own frame and its centred form use the world's fixed player clicks: left targets, right opens the menu.
  for (const frame of [playerFrame.root, playerFrame.compact]) frameClicks(frame, (act, at) => {
    const self = selfEntity();
    if (!self) return;
    if (act === "SELECT") select(self.id);
    else host.unitMenu(self.id, self.name, at);
  });
  const castBar = new CastBar();
  const xpBar = new XpBar();
  const tracker = new QuestTracker();
  const combatText = new CombatText({ anchor: (id, out) => host.floatAnchor(id, out) });

  const send = (op: string, d: unknown, pend?: Pending) => {
    const seq = host.send(op, d);
    if (seq) pending.set(seq, pend ?? { act: ITEM_ACTS[op] ?? "OTHER", spends: !!SPENDS[op] });
    else if (!AMBIENT_OPS[op] && host.offline()) warn(CLIENT_REFUSALS.RECONNECTING);
    return seq;
  };
  const requestAuto = (on: boolean, targetId: string | null, abilityId = data.combat?.auto?.abilityId) => {
    const seq = send("auto", { on, targetId }, { act: "CAST", abilityId });
    if (!seq) return;
    autoRequest = { seq, on };
    // The server points the auto at its target or stops it, and keeps its countdown either way.
    if (data.combat?.auto && (!on || targetId)) guess(seq, { parts: ["combat"], apply(view) {
      const auto = view.combat?.auto;
      if (view.combat && auto) view.combat = { ...view.combat, auto: { ...auto, targetId: on ? targetId : null } };
    } });
  };
  /** Refusals share Feedback with objective progress and retain their denial sound. */
  const warn = (text: Said<"feedback">, why: string = text) => {
    host.cue("ui_deny", { why });
    host.feedback(text);
  };
  const refuse = (reason: string, act: RefusedAct, abilityId?: string, itemId?: string) => {
    if (abilityId !== undefined) bar.deny(abilityId);
    if (QUIET_REASONS[reason]) host.cue("ui_deny", { why: reason });
    else {
      // A blueprint learned out of order names the one it needs first.
      const needs = reason === "TIER_LOCKED" && itemId && data.character ? blueprintRequirement(itemId, data.character.unlocks) : null;
      warn(needs ? say(HUD_FEEDBACK, "REQUIRES", needs.name) : refusalText(reason, act), reason);
    }
  };
  const select = (id: string | null) => {
    const next = id ? host.entity(id) : undefined;
    if (next?.kind === "OBJECT" || next?.kind === "CHEST" || next?.kind === "PAD") return;
    if (id === target) return;
    target = id;
    host.targetChanged(id);
    // Auto starts only by attacking: selecting anything else, or nothing, stops a running one. Offline the stop can't
    // be sent, and a target picked meanwhile is the player's own business.
    if (data.zoneId && !host.offline() && (autoRequest?.on ?? !!data.combat?.auto?.targetId)) requestAuto(false, null);
  };

  // ---------------------------------------------------------------------------------------------- tooltips
  let comparingItems = false;
  let hoveredItem: { element: HTMLElement; refresh: () => void } | null = null;
  const hoverItem = (window: ItemWindow) => {
    const hover = tooltip.bind();
    let current: { element: HTMLElement; stack: Stack; extra: ItemTipExtra } | null = null;
    const refresh = () => {
      if (!current) return;
      const { element, stack, extra } = current;
      const { tip, comparisons } = windowItemTip(window, stack, { character: data.character, foods: runningFoods(), comparing: comparingItems }, extra);
      hover(element, tip, comparisons);
    };
    return (element: HTMLElement | null, stack: Stack | null, extra: ItemTipExtra = {}) => {
      current = element && stack ? { element, stack, extra } : null;
      if (current) {
        hoveredItem = { element: current.element, refresh };
        refresh();
      } else {
        if (hoveredItem?.refresh === refresh) hoveredItem = null;
        hover(null, null);
      }
    };
  };
  const barItemTip = hoverItem("bar"), bagItemTip = hoverItem("bags"), characterItemTip = hoverItem("character"),
    lootItemTip = hoverItem("loot"), questItemTip = hoverItem("quest"), vendorItemTip = hoverItem("vendor"), tradeItemTip = hoverItem("trade");
  const characterTip = tooltip.bind();
  let hoveredBag: { element: HTMLElement; stack: Stack } | null = null;
  const showBagTip = () => {
    if (!hoveredBag) {
      character.compare(null);
      return bagItemTip(null, null);
    }
    const { element, stack } = hoveredBag;
    character.compare(data.vendor ? null : stack);
    bagItemTip(element, stack);
  };
  const compareItems = (shift: boolean) => {
    if (comparingItems === shift) return;
    comparingItems = shift;
    if (hoveredItem && tooltip.showing === hoveredItem.element) hoveredItem.refresh();
  };
  window.addEventListener("keydown", event => compareItems(event.shiftKey));
  window.addEventListener("keyup", event => compareItems(event.shiftKey));
  // Repainting an icon can synthesize pointerover with stale modifiers; only keys/blur release Shift.
  document.addEventListener("pointerover", event => { if (event.shiftKey) compareItems(true); });
  window.addEventListener("blur", () => compareItems(false));
  /** The ability hovered on the bar: its tip follows character level and equipment changes. */
  let hoveredAbility: { element: HTMLElement; abilityId: string } | null = null;
  const showAbilityTip = () => {
    const c = data.character;
    if (!hoveredAbility) return;
    const tip = c ? abilityTip(hoveredAbility.abilityId, c.weapon?.itemId ?? null, { level: c.level,
      equipment: Object.values(c.equipment).flatMap(worn => worn ? [worn.itemId] : []), combat: data.combat ?? undefined, now: host.now() }) : null;
    if (tip) tooltip.show(hoveredAbility.element, tip);
    else tooltip.hide(hoveredAbility.element);
  };
  // ---------------------------------------------------------------------------------------------- panels
  const bar = new AbilityBar({
    press: (abilityId, intended) => press(abilityId, intended),
    useItem: (stack) => activateItem(stack),
    hoverAbility: (element, abilityId) => {
      const previous = hoveredAbility?.element;
      hoveredAbility = element && abilityId ? { element, abilityId } : null;
      if (hoveredAbility) showAbilityTip();
      else if (previous) tooltip.hide(previous);
    },
    hoverItem: (element, stack) => barItemTip(element, stack),
  }, hint);

  const activeCompanions = new Set<"vendor" | "trade">();
  let autoOpenedBags = false;
  function companionBags(companion: "vendor" | "trade", open: boolean) {
    if (activeCompanions.has(companion) === open) return;
    if (open) {
      activeCompanions.add(companion);
      if (!bags.open) {
        togglePanel("bags", true);
        autoOpenedBags = true;
      }
    } else {
      activeCompanions.delete(companion);
      if (!activeCompanions.size && autoOpenedBags) {
        autoOpenedBags = false;
        togglePanel("bags", false);
      }
    }
  }
  const bags = new BagsPanel({
    hover: (element, stack) => {
      hoveredBag = element && stack ? { element, stack } : null;
      showBagTip();
    },
    activate: (index, stack) => useItem(index, stack),
    move: (from, to) => moveGear("item_move", { from, to }, loadout => moveSlot(loadout, from, to)),
    equipBag: (index, slotId) => {
      const stack = data.character?.slots[index];
      if (stack) moveGear("equip", { instanceId: stack.instanceId, slot: slotId }, loadout => equipGear(loadout, stack.instanceId, slotId));
    },
    unequipBag: (slot, to) => moveGear("unequip", to === undefined ? { slot } : { slot, to }, loadout => unequipGear(loadout, slot, to)),
    discard: stack => confirm.ask(destroyQuestion(stack, data.character?.quests.map(({ questId }) => questId) ?? []), "Destroy", () => {
      const seq = send("item_destroy", { instanceId: stack.instanceId });
      guess(seq, { parts: ["character"], apply: view => { if (view.character) view.character = withItemDestroyed(view.character, stack.instanceId); } });
    }),
    close: () => togglePanel("bags", false),
  }, hint("bag"));

  const character = new CharacterPanel({
    hover: (element, stack, over) => {
      if (!element) { characterTip(null, null); return characterItemTip(null, null); }
      if (!stack) return characterTip(element, { art: null, title: element.dataset.slotName ?? "Equipment",
        tone: "common", lines: [{ text: HUD_TIP.EMPTY_SOCKET, tone: "muted" }] });
      characterItemTip(element, stack, over ? { over } : {});
    },
    detail: tooltip.bind(),
    equip: (index, slot) => {
      const stack = data.character?.slots[index];
      if (stack) moveGear("equip", { instanceId: stack.instanceId, slot }, loadout => equipGear(loadout, stack.instanceId, slot));
    },
    unequip: slot => moveGear("unequip", { slot }, loadout => unequipGear(loadout, slot)),
    close: () => togglePanel("character", false),
  });

  const loot = new LootPanel({
    take: takeLoot,
    hover: lootItemTip,
    close: () => closeWindow("loot"),
  });
  /**
   * What taking stack `index` of `sourceId`'s window (all of it when null) shows in `view`: what the bags hold of it
   * gone from the window and in the bags where the server's own placing puts it, the rest still in its row. False, and
   * `view` untouched, when there is nothing to take or the bags hold none of it: the server refuses then.
   */
  function lootTaken(view: HudData, sourceId: string, index: number | null): boolean {
    const given = lootGiven(view.loot, sourceId, index);
    if (!given.length) return false;
    const fit = view.character ? withWhatFits(view.character, given) : null;
    if (fit && !fit.placed.some(Boolean)) return false;
    if (fit) view.character = fit.character;
    view.loot = lootAfter(view.loot, sourceId, index, fit?.placed);
    return true;
  }
  /**
   * Takes stack `index` of a loot window (all of it when null): what the bags hold of it goes at the press with the
   * take's sound and shows in the bags, and the server's answer settles it. A refusal brings the rows back.
   */
  function takeLoot(sourceId: string, index: number | null) {
    const seq = send("loot_take", index === null ? { sourceId } : { sourceId, index });
    if (!seq || !lootTaken({ ...data }, sourceId, index)) return;
    lootPresses.add(seq);
    guess(seq, { parts: ["loot", "character"], apply: view => { lootTaken(view, sourceId, index); } });
    host.cue("loot_take", { why: sourceId });
  }
  /**
   * Sends a bag or gear move and shows its outcome from the press, replayed by the shared rules on a copy of the
   * character (and, for gear, the kit it arms). A move the rules refuse shows nothing: the server refuses it and says
   * why. Gear can't change in a fight or under a cast or channel: that is refused here, with the server's reason, and
   * not sent. Putting gear on or taking it off is heard at the press, once.
   */
  function moveGear(op: "item_move" | "equip" | "unequip", d: Record<string, unknown>, move: (loadout: Loadout) => void) {
    const worn = op !== "item_move";
    const blocked = worn && data.combat ? gearBlocked(data.combat, !!selfEntity()?.channel) : null;
    if (blocked) return refuse(blocked, "EQUIP");
    const pend: Pending | undefined = worn ? { act: "EQUIP" } : undefined;
    const seq = send(op, d, pend), view = data.character;
    if (!seq || !view || !replayLoadout(view, move)) return;
    guess(seq, { parts: worn ? ["character", "combat"] : ["character"], apply: next => {
      const before = next.character, after = before && replayLoadout(before, move);
      if (!before || !after) return;
      next.character = after;
      if (next.combat) next.combat = rearmed(before, after, next.combat, host.now(), op === "equip");
    } });
    if (pend) {
      pend.heard = true;
      host.cue("equip");
    }
  }

  /** Quest buttons pressed and not yet answered: what each asked, the quest it guessed, and the conversation its press closed. */
  const questPresses = new Map<number, { op: QuestPress; questId: string; closed: DialogWindow | null }>();
  /**
   * Accept and Complete answer at the press: the sound, the quest log and the conversation move on now, and a refusal
   * puts the conversation back (the `command_result` handler below). A press the server would refuse by rule (a fight,
   * the contact out of reach, the shared quest and bag rules) is refused here with its reason and not sent. `npcId` is
   * the contact the server measures reach to: none for a found offer's item or a party member's shared offer, which work anywhere.
   */
  function pressQuest(op: QuestPress, body: Record<string, unknown>, questId: string, cue: CueId,
    taken: (character: CharacterView, questId: string) => CharacterView | string, npcId: string | undefined) {
    const open = data.dialog, was = data.character;
    const contact = npcId ? [...host.entities()].find(entity => entity.npcId === npcId) : undefined;
    const outcome = was && (data.combat?.inCombat ? "IN_COMBAT"
      : contact && distance(host.position(), contact.motion.position) > REACH.talk.metres ? "TOO_FAR" : taken(was, questId));
    if (typeof outcome === "string") {
      refuse(outcome, "QUEST");
      return 0;
    }
    const seq = send(op, body);
    if (!seq) return 0;
    const press = { op, questId, closed: null as DialogWindow | null };
    if (outcome) {
      questPresses.set(seq, press);
      host.cue(cue, { why: questId });
    }
    guess(seq, {
      parts: ["character", "dialog"],
      apply(view) {
        const next = view.character && taken(view.character, questId);
        if (next && typeof next !== "string") view.character = next;
      },
    });
    if (open && !data.dialog) press.closed = open;
    return seq;
  }
  // Mutations refresh authoritative character state without replacing the local selection.
  const questHandlers = {
    accept: (questId: string) => {
      const quest = CONTENT.quests[questId], share = data.dialog && "share" in data.dialog ? data.dialog.share : undefined;
      // A party member's offer is taken by its share, as its giver would give it.
      if (share?.questId === questId)
        return pressQuest("quest_share_accept", { shareId: share.shareId }, questId, "quest_accept", withQuestAccepted, undefined);
      return pressQuest("quest_accept", { questId }, questId, "quest_accept", withQuestAccepted, quest?.starter ? undefined : quest?.giver);
    },
    complete: (questId: string, choice: number | null) => pressQuest("quest_complete", { questId, choice }, questId, "quest_complete",
      (character, id) => withQuestCompleted(character, id, choice), CONTENT.quests[questId]?.turnIn),
    // Abandoning is silent: on the confirm the quest leaves the log, tracker and markers, and a refusal brings it back.
    abandon: (questId: string) => confirm.ask(abandonQuestion(questId, data.character ?? null), "Abandon", () => {
      guess(send("quest_abandon", { questId }), {
        parts: ["character"],
        apply(view) { if (view.character) view.character = withQuestAbandoned(view.character, questId); },
      });
    }),
    // The shard answers each party member in chat (`quest_share_result`).
    share: (questId: string) => void send("quest_share", { questId }),
    hover: questItemTip,
    detail: tooltip.bind(),
    /** A turn-in the HUD judges it can't send (Complete with no reward picked): the server's own refusal, said the same way. */
    refuse: (reason: string) => refuse(reason, "QUEST"),
    // Saying a step counts it on the press; a refusal takes the guess back.
    say: (questId: string, objectiveId: string) => guess(send("quest_talk", { questId, objectiveId }), {
      parts: ["character"],
      apply(view) { if (view.character) view.character = withQuestTalked(view.character, questId, objectiveId); },
    }),
    // The shop opens in the conversation's place, cashing in the salvage carried as a shop opened straight away does.
    shop: () => void send("talk_shop", {}, data.character && salvageSale(data.character.slots).items > 0 ? { act: "VENDOR" } : undefined),
    closeDialog: () => closeWindow("dialog"),
    closeLog: () => togglePanel("questLog", false),
    watchChanged: () => {
      if (!data.character) return;
      markers = objectiveMarkers(data.character, data.zoneId, host.position());
      tracker.update(data.character);
    },
  };
  const dialog = new DialogPanel(questHandlers);
  const questLog = new QuestLog(questHandlers);
  const completion = new CompletionPanel(() => togglePanel("progress", false));
  const transporter = new TransporterPanel(destination => host.travel(destination), () => togglePanel("transporter", false),
    destination => host.prepareTravel(destination), () => host.selfId());
  /** The transporter asks again for where you are now this often, ms (you step off the pad, a friend docks). */
  let transporterAskedAt = -Infinity;
  /** The pad key's request, until the server answers: it beamed (nothing more), refused, or sent the list to open. */
  let transportAsk = 0;
  const arcadeHost: ArcadeHost = {
    send: (op, d) => {
      const seq = host.send(op, d);
      if (!seq && host.offline()) warn(CLIENT_REFUSALS.RECONNECTING);
      return seq;
    },
    now: () => host.now(),
    warn: text => warn(text),
    cue: name => host.cue(name),
    bagsFree: () => !!data.character?.slots.includes(null),
    hover: (element, itemId) => lootItemTip(element, itemId ? { instanceId: `arcade-${itemId}`, itemId, count: 1 } : null),
    // Played fullscreen: the other surfaces stand hidden in their places until it closes (arcade.css), and chat wears
    // the open game's own look (arcade.css, paydirt.css).
    shown: game => {
      if (game) document.documentElement.dataset.arcade = game; else delete document.documentElement.dataset.arcade;
      tooltip.hide();
      if (!game) host.focus();
    },
    receipt: (op, d) => receipts.message(op, d),
  };
  // A game of chance is its wheel in space; a game of skill is played on its cabinet's own screen.
  const arcade = new ArcadePanel(arcadeHost), payDirt = new PayDirtPanel({ ...arcadeHost, chip: () => host.chip() });
  /** The last list the server gave for the pad the captain stands on (dropped on stepping off or a new session). */
  let padList: ServerEvents["navigation"] | null = null;
  /** The cabin's say that the captain is in reach of its pad. */
  let cabinPad = false;
  /**
   * Sends a vendor trade and shows it from the press: the character as the shared vendor rules would leave it (credits,
   * bags, buyback), and its sound once. A press those rules refuse is refused here, with their reason, and sends nothing;
   * where the bags can't be replayed there is no guess, and the sound waits for the server.
   */
  function shop(op: "vendor_buy" | "vendor_sell" | "vendor_buyback", d: Record<string, unknown>, spends: boolean,
    outcome: (character: CharacterView) => CharacterView | null) {
    const view = data.character;
    if (!view) return;
    let next: CharacterView | null;
    try {
      next = outcome(view);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "INVALID", "VENDOR");
    }
    const seq = send(op, d, { act: "VENDOR", spends, heard: !!next });
    if (!seq || !next) return;
    guess(seq, {
      parts: ["character"],
      apply: current => {
        if (!current.character) return;
        try {
          current.character = outcome(current.character) ?? current.character;
        } catch {
          // What the guess sits on has moved: the server's answer follows.
        }
      },
    });
    host.cue(spends ? "purchase" : "vendor_coin");
  }
  const vendor = new VendorPanel({
    buy: (vendorId, itemId, count) => shop("vendor_buy", { vendorId, itemId, count }, true, character => bought(character, vendorId, itemId, count)),
    buyback: (vendorId, entryId) => shop("vendor_buyback", { vendorId, entryId }, true, character => boughtBack(character, entryId)),
    hover: (element, stack, price, stacks) => vendorItemTip(element, stack, { price, stacks }),
    close: () => closeWindow("vendor"),
    back: () => void send("talk_menu", {}),
  });
  /** Aboard: the session's ship (where it began, before any `ship_refit`) and its live state, for what a refit may do now. */
  let shipSession: SpaceSession | null = null;
  let shipState: ShipStateEvent | null = null;
  /** The latest view the server sent of each ship: the hull it flies, for the Ship window. */
  const shipViews = new Map<string, ShipCustomizationView>();
  /** Why the captain's ship can't be refitted now (a fight, a derelict, not aboard), or null. */
  function refitBlocked(): string | null {
    if (scene === null) return "NOT_ABOARD";
    if (scene === "ZONE") return data.combat ? actionRefusal(data.combat, host.now()) ?? gearBlocked(data.combat, !!selfEntity()?.channel) : null;
    const state = shipState;
    if (state && state.shipId === data.character?.shipId) return liveRefitRefusal(state);
    return null;
  }
  function customize(op: string, payload: Record<string, unknown>) {
    const blocked = refitBlocked();
    if (blocked) { setBuilding(false); warn(refusalText(blocked)); return; }
    return send(op, payload);
  }
  // ---------------------------------------------------------------------------------------------- build mode
  /** Aboard: the ship's cabin as the server last said (the session's, then `ship_refit`), and whose it is. */
  let cabinShip: { shipId: string; ownerId: string; interior: SpaceSession["interior"] } | null = null;
  const decorator = new Decorator({
    send: (op, payload) => customize(op, payload) ?? 0,
    feedback: text => warn(text),
    notice: text => { host.cue("ui_deny", { why: text }); host.notice(text); },
    ray: () => host.ray(),
    pieceOn: ray => host.pieceOn(ray),
    stand: () => deckPosition(),
    show: shown => host.decorate(shown),
  });
  const catalog = new BuildCatalog({
    pick: itemId => { decorator.pick(itemId); syncDecor(); },
    putAway: () => { if (decorator.putAway()) syncDecor(); },
    pickRoom: design => { decorator.pickRoom(design); syncDecor(); },
    previewRoom: design => decorator.previewRoom(design),
    turnRoom: design => { decorator.turnRoom(design); syncDecor(); },
    removeRoom: design => { decorator.removeRoom(design); syncDecor(); },
    furnish: (room, style) => { decorator.furnish(room, style); syncDecor(); },
    mood: mood => { decorator.setMood(mood); syncDecor(); },
    hover: tooltip.bind(),
    self: () => host.selfId(),
  });
  const buildKeys = new BuildKeyLine();
  /** The room the captain stands in for the catalog's Styles: the last one stood in while on a threshold between two. */
  let standingIn: string | null = null;
  /** The room the captain stands in now, else the last one while it is still placed. */
  function roomHere(interior: SpaceSession["interior"]): string | null {
    const here = deckPosition(), room = roomAt(interior, here[0], here[1])?.design;
    return room ?? (interior.rooms.some(each => each.design === standingIn && each.placement) ? standingIn : null);
  }
  /**
   * Every room as the catalog's Rooms shows it: those in the cabin first, then the library, helm rooms before the rest
   * and by name within each; what the rules refuse of each, as what to do.
   */
  function catalogRooms(c: CharacterView, interior: SpaceSession["interior"]): CatalogRoom[] {
    const owned = new Set(c.unlocks.ROOM), placed = new Set(interior.rooms.flatMap(room => room.placement ? [room.design] : []));
    return Object.values(CONTENT.rooms)
      .sort((a, b) => Number(placed.has(b.id)) - Number(placed.has(a.id)) || Number(b.role === "HELM") - Number(a.role === "HELM") || a.name.localeCompare(b.name))
      .map(({ id: design, role }) => {
        const inCabin = placed.has(design), mine = owned.has(design) || inCabin, movable = inCabin && role !== "HELM";
        return { design, owned: mine, placed: inCabin, refusal: mine && !inCabin ? decorator.roomRefusal(design) : null,
          turn: movable ? decorator.turnRefusal(design) : null, remove: movable ? decorator.removalRefusal(design) : null };
      });
  }
  // ---------------------------------------------------------------------------------------------- jukebox
  const jukebox = new JukeboxPanel({
    choose: trackId => { customize("interior_music", { trackId }); },
    close: () => closeJukebox(),
  });

  function jukeboxView(): JukeboxView | null {
    if (!cabinShip) return null;
    return { playing: cabinMusic(cabinShip.interior), tracks: cabinShip.ownerId === host.selfId() ? data.character?.music.unlocked ?? [] : null };
  }
  function closeJukebox() {
    if (!jukebox.open) return;
    jukebox.update(null);
    host.cue("ui_close");
    host.focus();
  }
  function openJukebox() {
    const view = jukeboxView();
    if (!view) return;
    const opening = !jukebox.open;
    jukebox.update(view);
    if (opening) { fitDock(); host.cue("ui_open"); }
  }
  /** The captain's deck point aboard (their predicted feet). */
  function deckPosition(): [number, number] {
    const at = host.position();
    return [at[0], at[2]];
  }
  /** Build mode on or off: only the owner aboard their own cabin, never in a fight or on a destroyed ship (a guest's key does nothing). */
  function setBuilding(on: boolean) {
    if (on) {
      if (scene !== "INTERIOR" || !decorator.mayBuild) return;
      const blocked = refitBlocked();
      if (blocked) { warn(refusalText(blocked)); return; }
    }
    if (!on && !decorator.active) return;
    decorator.setBuilding(on);
    tooltip.hide();
    syncDecor();
  }
  /**
   * The decorator follows the cabin aboard and the captain's unlocks; in build mode the build catalog stands in the action
   * bar's place.
   */
  function syncDecor() {
    const c = data.character, aboard = scene === "INTERIOR" && cabinShip && c ? cabinShip : null;
    const owns = aboard && c ? ownedDecor(c.unlocks) : null;
    decorator.setCabin(aboard && c && owns ? {
      shipId: aboard.shipId, interior: aboard.interior, owner: aboard.ownerId === host.selfId(),
      capacity: capacityOf(activeUpgrades(new Set(c.unlocks.UPGRADE))), owns, rooms: new Set(c.unlocks.ROOM), moods: ownedMoods(c.unlocks),
    } : null);
    if (decorator.active && refitBlocked()) decorator.setBuilding(false);
    const shown = decorator.active;
    catalog.show(shown);

    const interior = decorator.interior();
    if (decorator.mayBuild && owns && c && interior) {
      standingIn = shown ? roomHere(interior) : null;
      catalog.update({
        owns, interior, capacity: capacityOf(activeUpgrades(new Set(c.unlocks.UPGRADE))), held: decorator.holding,
        rooms: shown ? catalogRooms(c, interior) : [],
        styles: { room: standingIn, choices: standingIn ? decorator.stylesFor(standingIn) : [], current: standingIn ? decorator.styleOf(standingIn) : null },
        moods: { current: interior.lighting.mood, owned: ownedMoods(c.unlocks) },
      });
    }
    host.prefetchDecor(decorator.mayBuild ? catalog.openItems : []);
    buildKeys.update(decorator.keys);
    if (shipPanel.open) shipPanel.showDecorate();
  }

  function decorClick(button: 0 | 2, shift: boolean): boolean {
    if (scene !== "INTERIOR" || !decorator.active || host.offline()) return false;
    let taken = button === 0 ? decorator.click(shift) : decorator.remove();
    if (!taken && button === 0 && decorator.chooseDoorway()) {
      catalog.choose("ROOMS");
      taken = true;
    }
    if (taken) syncDecor();
    return taken;
  }
  // In capture, so a key build mode takes (R, Delete, Ctrl+Z) is never also autorun or the browser's.
  window.addEventListener("keydown", event => {
    if (!decorator.active || event.repeat) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"))) return;
    const undo = (event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyZ";
    const taken = undo ? decorator.undoLast()
      : event.ctrlKey || event.metaKey || event.altKey ? false
      : bound("decorRotate", event.code) ? decorator.rotate(false)
      : bound("decorRotateFine", event.code) ? decorator.rotate(true)
      : bound("decorRemove", event.code) && decorator.remove();
    if (!taken) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    syncDecor();
  }, true);
  /** The painted ship the captain flies, from the last view of their ship (else the ship the session began aboard). */
  function flownHull(character: CharacterView): string | null {
    const session = shipSession;
    return shipViews.get(character.shipId)?.hullId ?? (session?.ship.id === character.shipId ? session.ship.hull : null);
  }
  const shipPanel = new ShipPanel({
    flyHull: hullId => customize("exterior_apply", { hullId }),
    hover: tooltip.bind(),
    close: () => togglePanel("ship", false),
    building: () => ({ may: scene === "INTERIOR" && decorator.mayBuild, on: decorator.active }),
    // Turned on, the Ship window gives the cabin back to its captain; turned off, it stays as it is.
    decorate: () => { if (!decorator.active) togglePanel("ship", false); setBuilding(!decorator.active); },
  });
  const trade = new TradePanel({
    send: (op, d) => send(op, d),
    hover: tradeItemTip,
    warn: (text) => warn(text),
    changed: open => {
      companionBags("trade", open);
      fitDock();
    },
  });
  bags.root.addEventListener("click", event => {
    if (!trade.open || !(event.target instanceof Element)) return;
    const slot = event.target.closest<HTMLElement>("[data-index]");
    if (!slot) return;
    const stack = data.character?.slots[Number(slot.dataset.index)];
    if (stack) trade.add(stack);
  });

  const prompt = new InteractPrompt("interact", event => interact(event.shiftKey), hint("interact"));
  const defeat = new DefeatPanel(() => requestRecovery("respawn"), hint("interact"));
  const shipLoss = new ShipLossPanel(() => requestRecovery("space_respawn"), hint("interact"));
  /** The log-out countdown the server began: its end and whole length (server ms), null when none runs. */
  let logout: { endsAt: number; span: number } | null = null;
  const requestLogout = (start: boolean) => {
    // Offline the server already holds the character as a dropped connection, so no countdown is needed.
    if (start && host.offline()) return host.logoutReady();
    if (!send(start ? "logout_start" : "logout_cancel", {})) warn(CLIENT_REFUSALS.NOT_SENT);
  };
  const logoutCountdown = new LogoutCountdown(() => requestLogout(false));
  function setLogout(endsAt: number | null) {
    const next = endsAt === null ? null : { endsAt, span: Math.max(logout?.span ?? 0, endsAt - host.now(), 1) };
    const changed = (logout === null) !== (next === null);
    logout = next;
    if (changed) host.logoutRunning(next !== null);
  }
  const recoveryRequests = { respawn: 0, space_respawn: 0 };
  function setRecoveryPending(op: keyof typeof recoveryRequests, seq: number) {
    recoveryRequests[op] = seq;
    (op === "respawn" ? defeat : shipLoss).setPending(seq !== 0);
  }
  function requestRecovery(op: keyof typeof recoveryRequests) {
    if (recoveryRequests[op]) return;
    setRecoveryPending(op, -1);
    let seq = 0;
    try {
      // The ship-loss panel's one button: the owner tows the wreck home, a guest leaves it (the shard takes the guest home on a derelict).
      seq = send(op === "space_respawn" && guest() ? "ship_leave" : op, {});
    } finally {
      setRecoveryPending(op, seq);
    }
  }
  /** Your ship's derelict time (`ship_state.derelict`): when it is towed home, null while it flies. */
  let derelictUntil: number | null = null;
  /** Whose ship you are aboard (`session_ready`): its owner alone may tow it home. */
  let shipOwnerId: string | null = null;
  /** The scene's say that the interact key has something else to do here (`claimInteract`). */
  let interactClaimed = false;
  /** A guest aboard a derelict cannot tow it: the button leaves the ship instead. */
  const guest = () => shipOwnerId !== null && shipOwnerId !== host.selfId();
  // The shared layout stands every window but the inventory in its window row, overlapping when needed;
  // inventory keeps the bottom-right corner.
  const dockFrames = [dialog.frame, loot.frame, questLog.frame, vendor.frame, jukebox.frame, character.frame, shipPanel.frame, bags.frame,
    completion.frame, transporter.frame, trade.frame];
  const dock = h("div.panel-dock", null, ...dockFrames.map(frame => frame.root));
  const frames = h("div.top-left", null, playerFrame.root);
  // These groups retain scene ownership; the shared CSS grid places their independent surfaces.
  const hud = h("div.ground-hud", null,
    screenFeel.root,
    combatText.root,
    h("div.hud-middle", null, dock),
    h("div.hud-tracker-rail", null, tracker.root),
    frames,
    h("div.top-centre", null, targetFrame.root, playerFrame.compact, logoutCountdown.root),
    h("div.above-footer", null, shipLoss.root, defeat.root, prompt.root, buildKeys.root, castBar.root),
    h("div.bottom-centre", null, bar.root),
    h("div.decor-dock", null, catalog.root),
    xpBar.root,
    confirm.root,
  );
  root.append(hud, arcade.root, payDirt.root);
  onBindingsChange(() => refreshKeyHints(hud));

  // ---------------------------------------------------------------------------------------------- panel state
  const panels = { bags, character, ship: shipPanel, questLog, progress: completion, transporter } as const;
  function togglePanel(id: HudPanel, open = !panels[id].open) {
    if (panels[id].open === open) return;
    if (id === "bags") autoOpenedBags = false;
    panels[id].setOpen(open);
    if (id === "progress" && open) {
      // The book fills at the press from the character held; the server's summary replaces it.
      if (data.character) completion.preview(data.character, data.zoneId ? `ZONE:${data.zoneId}` : `SYSTEM:${SOL.id}`);
      send("completion_open", {});
    }
    host.panelShown(id, open);
    host.cue(open ? "ui_open" : "ui_close");
    tooltip.hide();
    if (open && id === "character" && data.character)
      character.update(data.character);
    if (open && id === "ship" && data.character) {
      shipPanel.update(data.character, flownHull(data.character));
      // The window opens on the captain's own numbers; the painted ship flown comes with the first view of the ship.
      if (!shipViews.has(data.character.shipId)) send("ship_customize", {});
    }
    fitDock();
    if (!open) host.focus();
  }
  function closeWindow(window: "loot" | "dialog" | "vendor") {
    const open = data[window];
    if (!open) return;
    // Closing a conversation's panel ends the conversation: nothing more of it opens.
    if ("talk" in open && open.npcId) {
      endedTalk = open.talk;
      send("talk_end", {});
    }

    if ("share" in open && open.share && ![...questPresses.values()].some(press => press.op === "quest_share_accept" && press.questId === open.share.questId))
      send("quest_share_decline", { shareId: open.share.shareId });
    setWindow(window, null);
    const source = tooltip.showing;
    const closedRoot = window === "loot" ? loot.root : window === "dialog" ? dialog.root : vendor.root;
    redraw([window]);
    if (source && closedRoot.contains(source)) tooltip.hide(source);
    host.cue("ui_close");
    host.focus();
  }
  // What Esc backs out of that is no window; each window is its own frame's layer (windows.ts).
  const confirmLayer: EscLayer = { open: () => confirm.open, back: () => confirm.close() };
  const arcadeLayer: EscLayer = { open: () => arcade.open, back: () => arcade.close() };
  const payDirtLayer: EscLayer = { open: () => payDirt.open, back: () => payDirt.close() };
  const buildLayer: EscLayer = { open: () => decorator.active, back: () => setBuilding(false) };
  /** `layers`, listed again only when the windows' own list changes: Esc looks at it every frame. */
  let layered: readonly EscLayer[] = [], layeredWindows: readonly EscLayer[] | null = null;
  function fitDock() {
    // The windows' rule first, so what it shuts is gone before anything is measured.
    syncWindows();
    // The boards are fixed arrangements: where its reach under the window row or the row's width cannot hold one, the
    // whole window scales down as a game's would, never reflowing its tiles and words.
    for (const panel of [character.root, shipPanel.root]) {
      if (panel.hidden || !panel.parentElement) continue;
      // The Ship window keeps to the row above the menu buttons; the character board may reach over Comms.
      const reach = parseFloat(getComputedStyle(panel).getPropertyValue(panel === shipPanel.root ? "--hud-window-room" : "--hud-window-reach"));
      zoomToFit(panel, panel.closest<HTMLElement>("[data-hud-slot]")?.clientWidth ?? Infinity, Number.isFinite(reach) ? reach : Infinity);
    }
  }
  const layout = new ResizeObserver(fitDock);
  layout.observe(dock);
  for (const { root } of dockFrames) layout.observe(root);
  mountHudLayout(() => { fitDock(); tooltip.place(); }, () => settings.centredFrames);

  const buyer = () => data.vendor?.vendorId;
  function useItem(_index: number, stack: Stack) {
    const vendorId = buyer();
    if (!vendorId && trade.open) return trade.add(stack);
    const item = CONTENT.items[stack.itemId];
    if (!item) return;
    if (vendorId) {
      if (vendorBuys(vendorId, item.id)) shop("vendor_sell", { vendorId, instanceId: stack.instanceId }, false, character => sold(character, vendorId, stack.instanceId));
      return;
    }
    switch (item.kind) {
      case "WEAPON": case "PART": case "MOD": case "BAG":
        moveGear("equip", { instanceId: stack.instanceId }, loadout => equipGear(loadout, stack.instanceId));
        break;
      case "QUEST": case "CONSUMABLE": case "HULL": case "BLUEPRINT": case "ROOM_BLUEPRINT": case "DECOR": case "MOOD":
        activateItem(stack);
        break;
      default:
    }
  }
  /** The food and drink running on the captain, on foot or aboard. */
  function runningFoods(): RunningFood[] {
    const now = host.now();
    return (data.character?.buffs ?? []).filter(({ itemId, endsAt }) => endsAt > now && consumable(itemId)?.effect.kind === "FOOD");
  }
  /** The bags and the bar's consumables use the same command and refusal path, never a vendor/trade action from the bar. */
  function activateItem(stack: Stack) {
    const item = CONTENT.items[stack.itemId];
    if (!item) return;
    if (item.kind === "QUEST") {
      const quest = questStartedBy(item.id), character = data.character;
      if (!quest) return;
      if (!character || !available(quest.id, new Set(character.completedQuestIds), new Set(character.quests.map(entry => entry.questId)))) {
        refuse("QUEST_UNAVAILABLE", "QUEST");
        return;
      }
      if (data.dialog?.step.kind === "ITEM" && data.dialog.step.questId === quest.id) return;
      closeWindow("dialog");
      closeWindow("vendor");
      setWindow("dialog", { talk: crypto.randomUUID(), itemId: item.id, step: { kind: "ITEM", questId: quest.id } });
      redraw(["dialog"]);
      host.cue("ui_open");
      return;
    }
    // Judged by the shared rules (shared/item-use.ts) on the character as it stands: a refusal says why and sends nothing.
    const view = data.character, at = host.now(), aboard = scene !== "ZONE", channelling = !!selfEntity()?.channel;
    let outcome: UsedItem | null = null;
    try {
      outcome = view && itemUsed(view, data.combat, stack.instanceId, at, aboard, channelling);
    } catch (error) {
      refuse(error instanceof Error ? error.message : "INVALID", "USE", undefined, item.id);
      return;
    }
    const seq = send("item_use", { instanceId: stack.instanceId }, { act: "USE", itemId: item.id });
    if (!seq || !outcome) return;
    usePresses.add(seq);
    guess(seq, {
      parts: ["character", "combat"],
      apply: next => {
        if (!next.character) return;
        try {
          const after = itemUsed(next.character, next.combat, stack.instanceId, at, aboard, channelling);
          if (after) Object.assign(next, after);
        } catch {
          // What the guess sits on has moved: the server's answer follows.
        }
      },
    });
    const effect = consumable(item.id)?.effect;
    if (effect) host.cue(USE_CUES[effect.kind]);
  }
  /** A buff chip right-clicked off your frame: a Tonic, food or drink (on foot or aboard), or an ability's buff. */
  function cancelBuff(status: Status) {
    const at = host.now(), aboard = scene !== "ZONE";
    if (status.id !== "TONIC" && status.id !== "FOOD" && status.id !== "BOON") {
      guess(send("buff_cancel", { status: status.id }), { parts: ["combat"], apply(view) {
        if (view.combat) view.combat = { ...view.combat, statuses: view.combat.statuses.filter(({ id }) => id !== status.id) };
      } });
      return;
    }
    const itemId = status.abilityId!;
    guess(send("buff_cancel", { itemId }), { parts: ["character", "combat"], apply(next) {
      if (next.character) Object.assign(next, buffEnded(next.character, next.combat, itemId, at, aboard));
    } });
  }

  // ---------------------------------------------------------------------------------------------- combat
  const selfEntity = () => {
    const id = host.selfId();
    return id ? host.entity(id) : undefined;
  };
  /** The farthest the bar's hostile abilities reach with the kit as modded: Tab's reach and the attack's. */
  const attackRange = () => {
    const bar = data.combat?.bar ?? [];
    let reach = 0;
    for (const ability of equippedKit.abilities)
      if (ability.hostile && bar.includes(ability.id)) reach = Math.max(reach, abilityRange(equippedKit, ability));
    return reach || equippedKit.range;
  };
  const targeter = (now: number, range = attackRange()) => ({
    selfId: host.selfId() ?? "", position: host.position(), cameraYaw: host.cameraYaw(),
    range, now, struckAt, zoneId: data.zoneId ?? WORLD_ID,
  });

  /** The ground-targeted ability being placed: its key was pressed and its shape follows the pointer until a click or its key confirms it (a right-click or Esc cancels). */
  let placing: { abilityId: string } | null = null;
  /** Where the pointer stands on the floor, and the ground an ability lays there with the point brought within the kit's reach (the server brings it as well). */
  function placeAt(ability: KitAbility): { point: Vec3; shape: Telegraph } | null {
    const position = host.position(), at = host.groundAt(position[1]);
    if (!at || !ability.area) return null;
    const laid = laidAt(ability.area, position, at, abilityRange(equippedKit, ability), host.heading());
    return { point: laid.origin, shape: laid as Telegraph };
  }
  function stopPlacing() {
    if (!placing) return;
    placing = null;
    host.reticle(null);
  }
  /** An ability key, or a click's press (`intended`: the enemy it was on, which the press aims at as its own acquisition would). */
  function press(abilityId: string, intended?: Entity) {
    const combat = data.combat, now = host.now();
    if (!combat || !data.zoneId || scene !== "ZONE") return;
    const ability = combat.bar.includes(abilityId) ? equippedKit.abilities.find(({ id }) => id === abilityId) : undefined;
    if (!ability) return;
    if (combat.defeated) return refuse("DEFEATED", "CAST", abilityId);
    const toggled = toggledStatus(combat, ability, now);
    if (toggled) {
      // Pressed while up, a toggled buff (Isolation Field) ends instead of casting.
      guess(send("cast", { abilityId, targetId: null }, { act: "CAST", abilityId }), { parts: ["combat"], apply(view) {
        if (view.combat) view.combat = { ...view.combat, statuses: view.combat.statuses.filter(({ id }) => id !== toggled) };
      } });
      bar.pressed(abilityId);
      return;
    }
    const stopped = actionRefusal(combat, now);
    if (stopped) return refuse(stopped, "CAST", abilityId);
    let aim = ability.hostile ? intended && attackable(intended) ? intended : target ? host.entity(target) : undefined : undefined;
    if (ability.friendly || ability.either) {
      // A friendly ability takes the captain targeted (a party member, another captain or yourself), else yourself; a raise
      // takes only a fallen captain; an ability for either side takes the enemy targeted as it stands.
      // A body stands for its captain: a raise aimed at it reaches them.
      const picked = intended ?? (target ? host.entity(target) : undefined), self = host.selfId();
      const chosen = picked?.bodyOf ? host.entity(picked.bodyOf) ?? picked : picked;
      if (ability.either && chosen && attackable(chosen)) aim = chosen;
      else if (raises(ability)) aim = chosen?.kind === "PLAYER" && chosen.defeated ? chosen : undefined;
      else aim = chosen?.kind === "PLAYER" && !chosen.defeated ? chosen : self ? host.entity(self) : undefined;
    }
    if (ability.hostile) {
      // A hostile ability with no enemy targeted takes the first Tab would pick within its reach.
      if (!aim || !attackable(aim)) aim = targetable(host.entities(), targeter(now, abilityRange(equippedKit, ability)))[0];
      if (aim) select(aim.id);
    }
    const position = host.position(), zoneId = data.zoneId;
    // A ground-targeted ability's key starts placing it; its key again (or a click) casts it where the reticle stands.
    const confirming = ability.placed && placing?.abilityId === abilityId, placed = confirming ? placeAt(ability) : null;
    stopPlacing();
    // A press at an enemy is judged where this screen drew it, and the command says when that was (rewind.ts).
    const seen = aim && host.seen(aim.id);
    const verdict = judgePress({
      ability, kit: equippedKit, combat, now, moving: host.moving(), ground: ability.placed ? confirming ? placed?.point ?? null : position : null,
      held: resource => combat.meters[resource] ? resourceAt(combat.meters[resource]!, now) : undefined,
      sight: zoneGeometry(zoneId).world.index, floors: zoneGeometry(zoneId).world,
      aim: () => aim ? {
        caster: { position, orientation: yawQuat(host.heading()) },
        target: { position: (seen?.motion ?? aim.motion).position, kind: aim.kind, enemyId: aim.enemyId, through: trainingProp(zoneId, aim.trainingId),
          controlImmunities: aim.enemyId ? CONTENT.enemies[aim.enemyId]?.controlImmunities : undefined, statuses: aim.statuses,
          ...(aim.id === host.selfId() ? { self: true as const } : {}) },
      } : "NO_TARGET",
    });
    if ("refused" in verdict) return refuse(verdict.refused, "CAST", abilityId);
    // Nothing refused it: placing begins; nothing is sent until it is confirmed.
    if (ability.placed && !confirming) {
      placing = { abilityId };
      return;
    }
    if (ability.kind === "AUTO") requestAuto(true, aim?.id ?? null, abilityId);
    else {
      const seq = send("cast", { abilityId, targetId: aim?.id ?? null,
        ...(movesCaster(ability) ? { direction: host.movementDirection?.() } : {}),
        ...(placed ? { point: placed.point } : {}),
        ...(seen ? { seenAt: seen.at } : {}) }, { act: "CAST", abilityId });
      guess(seq, pressGuess(ability, seq, aim?.id, now, combat, "queued" in verdict ? verdict.queued : now));
    }
    bar.pressed(abilityId);
  }

  /**
   * What the server sets going for a press of `ability` at `now`, by the shared rules it runs (shared/abilities.ts): the
   * charge or channel, the Cycle, and the cooldown and costs that land as it begins; or the press it holds a moment for.
   * Fixed at the press from what the player sees then; the press's result ends it.
   */
  function pressGuess(ability: KitAbility, seq: number, targetId: string | undefined, now: number, combat: CombatView, startAt: number): Guess {
    const held = startAt > now;
    const start = abilityStart(equippedKit.cycleMs, ability, combat, startAt);
    const channel = !held && start.channelMs !== null;
    const cast: Cast = {
      actionId: -seq as ActionId, abilityId: ability.id, ...(targetId ? { targetId } : {}), startAt, endAt: held ? startAt + start.charge : start.endAt,
      mobile: !start.charge && !channel, ...(channel ? { channel: true } : {}),
    };
    const lands = !held && start.resolves;
    const cooldown = lands && ability.cooldownMs ? { startAt, endsAt: startAt + ability.cooldownMs } : null;
    const meters: Record<string, Meter> = {};
    if (lands) for (const cost of ability.costs) {
      const meter = combat.meters[cost.resource];
      if (meter) meters[cost.resource] = { ...meter, value: afterCost(ability, cost, resourceAt(meter, startAt), combat, startAt), asOf: startAt };
    }
    const endsChannel = !!combat.cast?.channel;
    return { parts: ["combat"], apply(view) {
      const c = view.combat;
      if (!c) return;
      view.combat = { ...c,
        ...(endsChannel ? { cast: null } : {}),
        ...(held ? { queued: cast } : {
          ...(start.cycleEndsAt !== null ? { cycle: { startAt, endsAt: start.cycleEndsAt } } : {}),
          ...(start.charge || channel ? { cast } : {}),
          ...(cooldown ? { cooldowns: { ...c.cooldowns, [ability.id]: cooldown } } : {}),
          ...(Object.keys(meters).length ? { meters: { ...c.meters, ...meters } } : {}),
          ...(start.skipped ? { statuses: afterChargeSkipped(c.statuses) } : {}),
        }),
      };
    } };
  }

  function tab() {
    select(nextTarget(targetable(host.entities(), targeter(host.now())), target));
  }

  // ---------------------------------------------------------------------------------------------- interaction
  /** Where the player stands, what their kit reaches and what their quests want: what every world thing is judged against. */
  const worldContext = (): WorldContext => ({ position: host.position(), zoneId: data.zoneId ?? null, range: attackRange(), markers: eligibleObjectives, character: data.character ?? null });
  /** What the interact key works here: the nearest thing whose prompt shows from here (interaction.ts worldUse). */
  function interactable(): { entity: Entity; label: string } | null {
    const context = worldContext();
    return nearestInteractable(host.entities(), context.position, host.heading(), (entity) => worldUse(entity, context).prompt);
  }
  /** Where the player stands on a transporter pad: the interact key opens the transporter. */
  function onPad(): boolean {
    const zone = CONTENT.zones[data.zoneId ?? ""];
    return !!zone && !!padAt(zone.pads, host.position(), PAD_REACH.CLIENT);
  }
  function askTransporter(now: number) {
    transporterAskedAt = now;
    send("navigation", {});
  }

  function leaveTalkFor(npcId?: string) {
    if (data.dialog && data.dialog.npcId !== npcId) closeWindow("dialog");
    if (data.vendor && data.vendor.npcId !== npcId) closeWindow("vendor");
  }
  function useWorld(entity: Entity, shift: boolean) {
    leaveTalkFor(entity.npcId);
    const takeAll = settings.autoLoot !== shift && (entity.kind === "CORPSE" || entity.kind === "CHEST");
    const selling = entity.npcId && data.character && shopOnly(entity.npcId, data.character)
      && salvageSale(data.character.slots).items > 0;
    const ack = send("interact", takeAll ? { entityId: entity.id, takeAll: true } : { entityId: entity.id }, selling ? { act: "VENDOR" } : undefined);
    // A body gives up what it holds as the press lands: the window never opens, and the take is heard now. A chest
    // opens first, over its own timed channel, and takes when the server finishes it.
    if (takeAll && ack && entity.kind === "CORPSE") {
      lootPresses.add(ack);
      guess(ack, { parts: ["loot"], apply: view => { view.loot = lootAfter(view.loot, entity.id, null); } });
      host.cue("loot_take", { why: entity.id });
    }
    guessWork(ack, entity);
  }
  /** The channel bar's word for what the self entity (or the press that is starting it) works. */
  const channelLabel = (kind: string, objectId: string) => {
    if (kind === "CHEST") return "Opening";
    const verb = CONTENT.zones[data.zoneId ?? ""]?.interactables.find(({ id }) => id === objectId)?.verb ?? "Working";
    return data.character ? workVerb(objectId, verb, data.character) : verb;
  };
  /**
   * A work node, or a chest not yet opened, starts the player's own channel on the server (shard.ts work, openChest) and
   * stops their auto: shown from the press, in reach and with nothing else under way, as the server would.
   */
  function guessWork(ack: number, entity: Entity) {
    const combat = data.combat;
    const opens = entity.kind === "CHEST" && !entity.opened;
    if (!ack || !combat || (entity.kind !== "OBJECT" && !opens) || combat.cast || combat.queued || selfEntity()?.channel || workGuess) return;
    if (!worldUse(entity, worldContext()).near) return;
    const startAt = host.now();
    workGuess = { seq: ack, label: channelLabel(entity.kind === "CHEST" ? "CHEST" : "INTERACT", entity.objectId ?? entity.chestId ?? ""),
      startAt, endAt: startAt + WORK_SECONDS * 1000 };
    if (combat.auto?.targetId) guess(ack, { parts: ["combat"], apply(view) {
      const auto = view.combat?.auto;
      if (view.combat && auto) view.combat = { ...view.combat, auto: { ...auto, targetId: null } };
    } });
  }
  /** Whether the captain stands in reach of a transporter pad, in a zone or aboard (the cabin says so: `padReach`). */
  function atPad(): boolean {
    return scene === "ZONE" ? !data.combat?.defeated && onPad() : scene === "INTERIOR" && cabinPad;
  }
  /**
 * The interact key asks for destinations when shut (on the ground authority may beam to the only ship).
 * Aboard, a single place is explicitly selected as soon as the list arrives; several open the window.
 * Open, the key beams to the last used place still listed, otherwise the first.
 */
  function transport() {
    if (transporter.open) return transporter.tiles.beam(warn);
    if (transportAsk) return;
    // The pad's places are already known (they are asked while the captain stands at the pad): one is beamed to at once,
    // several open the window on the held list, which then follows the server's.
    const known = atPad() ? padList : null;
    if (known && !known.blocked && known.destinations.length === 1) {
      transporter.tiles.update(known);
      transporter.tiles.beam(warn);
      return;
    }
    if (known && !known.blocked && known.destinations.length > 1) {
      togglePanel("transporter", true);
      transporter.update(known);
      transporterAskedAt = performance.now();
      return;
    }
    transportAsk = host.travel(null);
  }
  /** The server's answer to the pad key: a list of places opens the window, one with nowhere to go says why (a beam or a refusal is the shell's). */
  function transportAnswered(result: CommandResult) {
    if (!transportAsk || result.ack !== transportAsk) return;
    transportAsk = 0;
    const list = result.navigation as ServerEvents["navigation"] | undefined;
    if (!list) return;
    const none = nowhere(list);
    if (none) return warn(none);
    if (!list.blocked && list.destinations.length === 1) {
      transporter.tiles.update(list);
      transporter.tiles.beam(warn);
      return;
    }
    togglePanel("transporter", true);
    transporter.update(list);
    transporterAskedAt = performance.now();
  }
  /** The interact key opens and goes on, never closes (Escape or walking out of reach does):. */
  function interact(shift = false) {
    if (data.combat?.defeated) return;
    if (data.loot) {
      takeLoot(data.loot.sourceId, null);
      return;
    }
    if (transporter.open) return transport();
    const found = interactable();
    // Talking through the key or its prompt targets the contact just as clicking them does, including when F goes
    // on with an already-open conversation after another target was selected.
    if (found?.entity.kind === "NPC") select(found.entity.id);
    // At the one you talk to, or with nothing else to work, the interact key is the panel's Accept or Complete.
    if (data.dialog && (found ? found.entity.npcId === data.dialog.npcId : !onPad())) return dialog.act();
    // Their wares are a conversation's last panel: at them, nothing more to go on to.
    if (data.vendor && found?.entity.npcId === data.vendor.npcId) return;
    if (found) return useWorld(found.entity, shift);
    if (onPad()) {
      leaveTalkFor();
      transport();
    }
  }

  // ---------------------------------------------------------------------------------------------- drawing
  function redraw(parts: readonly Part[]) {
    const has = (part: Part) => parts.includes(part);
    if (has("session")) {
      setData(hud, "zone", data.zoneId ? "" : null);
      if (!data.zoneId) {
        select(null);
        combatText.clear();
      }
    }
    const c = data.character;
    if ((has("character") || has("session")) && c) {
      const held = c.weapon, item = held ? CONTENT.items[held.itemId] : undefined;
      equippedKit = resolveKit(held?.itemId ?? null);
      setData(bar.root, "family", item?.kind === "WEAPON" ? familyOf(item.type) : null);
      xpBar.update(c.level, c.xp, c.xpToNext);
      if (c.buffs !== restingBuffs) {
        restingBuffs = c.buffs;
        restingStatuses = c.buffs.flatMap(({ itemId, startAt, endsAt }) => {
          const effect = buffEffect(itemId);
          return effect ? [{ id: effect.kind, abilityId: itemId, sourceId: data.selfId ?? "", startAt, endsAt }] : [];
        });
      }
      bags.update(c);
      bar.setInventory(c.slots, c.cooldowns);
      trade.inventory(c);
      if (character.open) character.update(c);
      if (shipPanel.open) shipPanel.update(c, flownHull(c));
      questLog.update(c);
      markers = objectiveMarkers(c, data.zoneId, host.position());
      eligibleObjectives = eligibleObjectiveMarkers(c, data.zoneId);
      tracker.update(c);
      if (hoveredAbility && tooltip.showing === hoveredAbility.element) showAbilityTip();
    }
    // The weapon in hand and its kit may arrive apart: either redraws the bar.
    if ((has("combat") || has("character")) && data.combat && c) {
      const held = c.weapon, item = held ? CONTENT.items[held.itemId] : undefined;
      bar.setKit(host.selfId(), held?.itemId ?? null, data.combat.bar, familyOf(item?.kind === "WEAPON" ? item.type : ""));
      if (hoveredAbility && tooltip.showing === hoveredAbility.element) showAbilityTip();
    }
    if (has("loot") || has("character")) loot.update(data.loot);
    if (has("dialog") || has("character")) dialog.update(data.dialog, c);
    if (has("character")) syncDecor();
    if (has("vendor") || has("character")) {
      vendor.update(data.vendor, c);
      companionBags("vendor", !!data.vendor);
      if (hoveredBag && tooltip.showing === hoveredBag.element) showBagTip();
      else if (hoveredItem && tooltip.showing === hoveredItem.element) hoveredItem.refresh();
    }
    if ((["loot", "dialog", "vendor", "character"] as const).some(part => has(part))) fitDock();
  }

  /**
   * Closes a window whose NPC, wreck or worked thing the player walked out of reach of, the reach its every action needs
   * (the server checks the same reach on every command): a window never stays open on what it can no longer do.
   */
  let reachCheckedAt = 0;
  /** The painting manifest drawn with: a newer one redraws every panel with its paintings. */
  let drawnArt = artVersion();
  function checkReach(now: number) {
    if (now - reachCheckedAt < 250) return;
    reachCheckedAt = now;
    const position = host.position();
    const npcGone = (npcId: string) => {
      for (const entity of host.entities())
        if (entity.npcId === npcId) return distance(position, entity.motion.position) > REACH.talk.metres;
      return true;
    };
    if (data.dialog?.npcId && npcGone(data.dialog.npcId)) closeWindow("dialog");
    if (data.dialog?.step.kind === "LOOK") {
      const objectId = data.dialog.step.objectId, thing = CONTENT.zones[data.zoneId ?? ""]?.interactables.find(({ id }) => id === objectId);
      if (!thing || interactionDistance(position, thing) > REACH.work.metres) closeWindow("dialog");
    }
    if (data.vendor && npcGone(data.vendor.npcId)) closeWindow("vendor");
    if (data.loot) {
      const wreck = host.entity(data.loot.sourceId);
      if (!wreck || distance(position, wreck.motion.position) > REACH.loot.metres) closeWindow("loot");
    }
  }

  // ---------------------------------------------------------------------------------------------- events
  const receipts = createReceipts(line => host.notice(line));
  function event(op: string, d: unknown, now: number) {
    const self = host.selfId();
    if (!arcade.holds(op, d) && !payDirt.holds(op, d)) receipts.message(op, d);
    switch (op) {
      case "trade_state": {
        const state = d as ServerEvents["trade_state"];
        trade.update(state.trade);
        if (state.reason) host.feedback(state.reason);
        if (state.completedWith) host.notice(say(HUD_CHAT, "TRADE_COMPLETED", state.completedWith));
        break;
      }
      case "party_sync":
        questLog.setParty((d as ServerEvents["party_sync"]).members.filter(member => member.id !== self && member.online));
        break;
      case "quest_shared":
        if ((d as ServerEvents["quest_shared"]).share) host.cue("ui_open");
        break;
      case "quest_share_result": {
        const { name, questId, result } = d as ServerEvents["quest_share_result"];
        host.notice(say(SHARE_CHAT, result, name, CONTENT.quests[questId]?.name ?? questId));
        break;
      }
      case "command_result": {
        const result = d as CommandResult;
        const press = questPresses.get(result.ack);
        questPresses.delete(result.ack);
        // An accept the shard took goes in chat, as a turn-in does with its rewards.
        if (result.status === "APPLIED" && (press?.op === "quest_accept" || press?.op === "quest_share_accept")) receipts.accepted(press.questId);
        // A refused press that closed the conversation brings it back, unless another window has opened since.
        if (result.status === "REJECTED" && press?.closed && !data.dialog && !data.vendor) {
          if (endedTalk === press.closed.talk) endedTalk = null;
          setWindow("dialog", press.closed);
          redraw(["dialog"]);
        }
        dialog.commandResult(result);
        decorator.commandResult(result);
        shipPanel.commandResult(result);
        arcade.commandResult(result);
        payDirt.commandResult(result);
        const asked = pending.get(result.ack);
        pending.delete(result.ack);
        if (result.ack === autoRequest?.seq) autoRequest = null;
        if (result.ack === workGuess?.seq) workGuess = null;
        if (result.status === "REJECTED") {
          if (result.ack === recoveryRequests.respawn) setRecoveryPending("respawn", 0);
          if (result.ack === recoveryRequests.space_respawn) setRecoveryPending("space_respawn", 0);
        }
        lootPresses.delete(result.ack);
        usePresses.delete(result.ack);
        if (result.status === "REJECTED" && asked) refuse(String(result.reason ?? "INVALID"), asked.act, asked.abilityId, asked.itemId);
        else if (result.status !== "REJECTED" && asked?.act === "VENDOR" && !asked.heard) host.cue(asked.spends ? "purchase" : "vendor_coin");
        else if (result.status !== "REJECTED" && (asked?.act === "EQUIP" || asked?.act === "REFIT") && !asked.heard) host.cue("equip");
        break;
      }
      case "combat_hit": {
        const hit = d as ServerEvents["combat_hit"];
        // The number shows as the blow is struck (src/client/shots.ts `hitLanding`; a shot's flight was the server's), as
        // the struck shield and the target's Shields do. A blow that defeats the captain shows on their frame at once.
        const real = performance.now();
        const landsIn = 1000 * hitLanding(hit, host.entity(hit.sourceId)), lands = real + landsIn;
        // The number is the hit as it landed: whole, so it is what the target's frame lost. A killing blow's is its overkill too.
        // A Barrier that took the whole hit says so in a number's place.
        if (hit.amount <= 0 && hit.absorbed && (hit.targetId === self || hit.sourceId === self)) combatText.show(hit.targetId, "Absorbed", "absorb", lands);
        if (hit.targetId === self) {
          struckAt.set(hit.sourceId, now);
          if (!hit.defeated) selfShields.struck(hit, real, landsIn);
          if (hit.amount > 0) {
            combatText.number(hit.targetId, hit.amount, "taken", stackKey(hit.sourceId, hit.abilityId), lands);
            if (data.combat) screenFeel.hit(hit.amount, hit.shields.value, hit.shields.max, landsIn);
          }
        } else if (hit.sourceId === self) {
          if (hit.amount > 0) combatText.number(hit.targetId, hit.amount, hit.crit ? "crit" : "dealt", stackKey(hit.sourceId, hit.abilityId), lands);
          if (hit.interrupted) combatText.show(hit.targetId, "Interrupted", "interrupt", lands);
          // A hit on an enemy with nothing targeted targets it.
          if (!target) select(hit.targetId);
        }
        break;
      }
      case "combat_heal": {
        const heal = d as ServerEvents["combat_heal"];
        combatText.number(heal.targetId, heal.amount, "heal", stackKey(heal.sourceId, heal.abilityId), performance.now());
        break;
      }
      // Space hits float as the ground's do: what your ship's guns deal over the enemy, what it takes over your ship.
      // The server sends each to the crew as its shot lands; your guns' rapid hits on one enemy add up as a fast auto's
      // do. A hit taken names no shooter, so each floats alone. Crew in the cabin see their own floats, never the helm's.
      case "enemy_hit": {
        const hit = d as ServerEvents["enemy_hit"];
        if (scene === "HELM" && hit.damage > 0) combatText.number(hit.id, hit.damage, "dealt", GUNS_STACK ? "guns" : null, performance.now());
        break;
      }
      case "ship_hit": {
        const hit = d as ServerEvents["ship_hit"];
        if (scene === "HELM" && self && hit.damage > 0) combatText.number(self, hit.damage, "taken", null, performance.now());
        break;
      }
      case "entity_update": {

        const update = d as ServerEvents["entity_update"], before = host.entity(update.id);
        if (update.state === "EVADING" && before?.kind === "ENEMY" && before.state !== "EVADING" && before.hostile)
          combatText.show(update.id, "Evaded", "evade", performance.now());
        break;
      }
      case "action_end": {
        const end = d as ServerEvents["action_end"];
        if (end.sourceId === self && end.outcome === "CANCELLED" && end.reason && ACTION_END_TEXT[end.reason])
          warn(refusalText(end.reason, "CAST"), end.reason);
        break;
      }
      case "xp_gain": {
        // XP floats only for what happened where you are, a kill or a pickup; a turn-in or a race shows it on its chat
        // line (receipts.ts, race-client.ts).
        const gain = d as ServerEvents["xp_gain"];
        if (!self || scene === null) break;
        const real = performance.now();
        if (gain.source === "PICKUP") combatText.pickupXp(self, gain.amount, now, real);
        else if (gain.source === "KILL") combatText.show(self, xpFloat(gain.amount), "xp", real);
        break;
      }
      case "player_placed":
        // Back on your feet at the respawn point: the fight you fell in is behind you, and so is its target.
        if ((d as ServerEvents["player_placed"]).reason === "RESPAWN") {
          setRecoveryPending("respawn", 0);
          select(null);
          dropped = null;
        }
        break;
      case "salvage_dropped":
        dropped = d as ServerEvents["salvage_dropped"];
        break;
      case "ship_destroyed":
        shipLoss.show(d as ServerEvents["ship_destroyed"]);
        break;
      case "ship_state": {
        const until = (d as ServerEvents["ship_state"]).derelict;
        // Towed home: the fight the ship was lost in is behind you, and so is its target.
        if (derelictUntil !== null && until === null) select(null);
        derelictUntil = until;
        if (derelictUntil === null) setRecoveryPending("space_respawn", 0);
        break;
      }
      case "entity_leave": {
        const { id } = d as ServerEvents["entity_leave"];
        struckAt.delete(id);
        if (id === target) select(null);
        break;
      }
      case "session_ready": case "shard_changed":
        setRecoveryPending("respawn", 0);
        setRecoveryPending("space_respawn", 0);
        pending.clear();
        autoRequest = null;
        workGuess = null;
        trade.update(null);
        dropped = null;
        derelictUntil = op === "session_ready" ? (d as ServerEvents["session_ready"]).space?.state?.derelict ?? null : null;
        if (op === "session_ready") shipOwnerId = (d as ServerEvents["session_ready"]).space?.ship.ownerId ?? null;
        struckAt.clear();
        combatText.clear();
        select(null);
        break;
      default:
    }
  }

  return {
    message(op, d) {
      if (op === "logout" || op === "logout_ready") {
        const endsAt = op === "logout" ? (d as ServerEvents["logout"]).endsAt : null;
        setLogout(endsAt);
        // Leaving the world ends the vendor's and the conversation's windows (closing a conversation sends talk_end).
        if (op === "logout_ready" || endsAt !== null) for (const window of ["dialog", "vendor"] as const) closeWindow(window);
        if (op === "logout_ready") host.logoutReady();
      } else if (op === "session_ready" || op === "shard_changed" || op === "disconnect") setLogout(null);
      transporter.message(op, d);
      if (op === "session_ready" || op === "shard_changed" || op === "disconnect") shipPanel.resetSession();
      if (op === "session_ready") {
        const characterId = (d as ServerEvents["session_ready"]).player.id;
        completion.setCharacter(characterId);
        shipSession = (d as ServerEvents["session_ready"]).space ?? null;
        shipState = shipSession?.state ?? null;
      } else if (op === "shard_changed" || op === "disconnect") {
        shipSession = null;
        shipState = null;
        // Disconnection drops pending rewards; a renewed session starts fresh.
        if (op === "disconnect") {
          setRecoveryPending("respawn", 0);
          setRecoveryPending("space_respawn", 0);
          autoRequest = null;
          workGuess = null;
          combatText.clear();
        }
      } else if (op === "ship_state") shipState = d as ShipStateEvent;
      if (op === "session_ready") {
        const space = (d as ServerEvents["session_ready"]).space;
        cabinShip = space ? { shipId: space.ship.id, ownerId: space.ship.ownerId, interior: space.interior } : null;
      } else if (op === "shard_changed" || op === "disconnect") cabinShip = null;
      else if (op === "ship_refit" && cabinShip?.shipId === (d as ServerEvents["ship_refit"]).shipId) cabinShip = { ...cabinShip, interior: (d as ServerEvents["ship_refit"]).interior };
      if (op === "session_ready" || op === "shard_changed" || op === "disconnect" || op === "ship_refit" || op === "command_result") syncDecor();

      if (jukebox.open && (op === "session_ready" || op === "shard_changed" || op === "disconnect" || op === "ship_refit" || op === "character" || op === "character_update")) {
        const view = jukeboxView();
        if (view) jukebox.update(view); else closeJukebox();
      }
      if (op === "ship_customization") {
        const ship = (d as ServerEvents["ship_customization"]).ship;
        shipViews.set(ship.shipId, ship);
        if (shipPanel.open && data.character) shipPanel.update(data.character, flownHull(data.character));
      }
      if (op === "map_ping") {
        const ping = d as ServerEvents["map_ping"];
        if (scene === "ZONE" && ping.zoneId === data.zoneId) mapPings.receive(ping, performance.now());
        return;
      }
      if (op === "session_ready" || op === "shard_changed" || op === "player_placed") mapPings.clear();
      // A panel of a conversation the player has closed stays closed.
      if ((op === "dialog_open" || op === "vendor_open") && (d as ServerEvents["dialog_open"]).talk === endedTalk) return;
      // An open-and-take-all that left items says why, as a manual take would.
      if (op === "loot_window" && (d as ServerEvents["loot_window"]).refused) refuse((d as ServerEvents["loot_window"]).refused!, "LOOT");
      const parts = apply(truth, op, d);
      // A command's result ends its guess: the state it changed came just before it.
      const ended = op === "command_result" ? guesses.get((d as CommandResult).ack) : undefined;
      if (ended) guesses.delete((d as CommandResult).ack);
      if (op === "session_ready" || op === "shard_changed" || op === "disconnect") {
        for (const dropped of guesses.values()) parts.push(...dropped.parts);
        guesses.clear();
        questPresses.clear();
        lootPresses.clear();
        usePresses.clear();
      }
      if (ended) parts.push(...ended.parts);
      if (parts.length) overlay(data, truth, guesses.values());
      if (parts.includes("combat") && data.combat && !data.combat.defeated && recoveryRequests.respawn) setRecoveryPending("respawn", 0);
      if (parts.length) redraw([...new Set(parts)]);
      event(op, d, host.now());
      if (op === "ship_state") syncDecor();
      if (op === "look") host.cue("ui_open");
      if (op === "completion") completion.update(d as ServerEvents["completion"]);
      // Progress is asked for at entry and follows newly earned quests, discoveries, unlocks, music and race records, open
      // or not: it opens on the server's book, never filling in what the character held can't tell.
      if (op === "session_ready" || (op === "character_update" ? ["completedQuestIds", "discoveries", "unlocks", "music"].some(key => key in (d as object))
        : op === "race_done" && (d as ServerEvents["race_done"]).byName === null)) send("completion_open", {});
      // Stepped off the pad (the server's own reach), the transporter closes, as a conversation does walking away; left
      // with nowhere to go (the ship it listed gone), it closes saying so.
      if (op === "navigation") padList = d as ServerEvents["navigation"];
      const none = op === "navigation" && transporter.open ? nowhere(d as ServerEvents["navigation"]) : null;
      if (op === "navigation" && transporter.open && ((d as ServerEvents["navigation"]).blocked === "NOT_ON_PAD" || none)) {
        togglePanel("transporter", false);
        if (none && (d as ServerEvents["navigation"]).blocked !== "NOT_ON_PAD") warn(none);
      } else if (op === "navigation") transporter.update(d as ServerEvents["navigation"]);
      if (op === "command_result") transportAnswered(d as CommandResult);
      if (op === "shard_changed" || op === "session_ready") {
        padList = null;
        togglePanel("progress", false);
        togglePanel("transporter", false);
      }
    },
    openArcade: game => { if (data.character) (arcadeGame(game)?.skill ? payDirt : arcade).openGame(game); },
    arcadeReach: game => { arcade.reach(game); payDirt.reach(game); },
    openJukebox,
    jukeboxReach: inReach => { if (!inReach) closeJukebox(); },
    arcadeShow: () => arcade.show(),
    arcadeOpen: () => arcade.open || payDirt.open,
    logoutToggle: () => requestLogout(logout === null),
    action(action, down, shift = false) {
      if (!down || confirm.open) return false;
      // The panels open everywhere (at the helm and aboard too); the rest is the zone's.
      const panel = PANEL_KEYS[action];
      if (panel) {
        if (!data.character) return false;
        togglePanel(panel);
        return true;
      }
      // Build mode: X turns it on and off in your own cabin, and 1–0 pick the catalog's recently used row.
      if (scene === "INTERIOR" && action === "buildMode") { setBuilding(!decorator.active); return true; }
      if (scene === "INTERIOR" && decorator.active) {
        const tile = /^ability(\d+)$/.exec(action), index = tile ? Number(tile[1]) - 1 : -1;
        if (index >= 0 && index < 10) { catalog.pickSlot(index); return true; }
      }
      if (scene !== "ZONE" || !data.zoneId) return false;
      const slot = /^ability(\d+)$/.exec(action);
      if (slot) {
        // A conversation's menu numbers its choices by these keys: they say a choice there, not cast.
        if (data.dialog && dialog.choose(Number(slot[1]) - 1)) return true;
        bar.pressSlot(Number(slot[1]) - 1);
        return true;
      }
      switch (action) {
        case "targetNext": tab(); return true;
        // Beside a cabinet on the zone's floor the key is the scene's, which opens its game (`claimInteract`).
        case "interact": if (interactClaimed) return false; interact(shift); return true;
        default: return false;
      }
    },
    click(id, role, shift, at) {
      // Placing an ability: a left click casts it where the reticle stands, a right click cancels.
      if (placing) return role === "TARGET" ? press(placing.abilityId) : stopPlacing();
      // Aboard there is no target frame and the cabin shard takes no target: a right-click on a person opens their menu, all a click does here.
      if (scene === "INTERIOR") {
        // Decorating, a click is the decor's: placing what is held, picking up or removing a piece; a person's menu still opens on them.
        const person = id ? host.entity(id) : undefined, menu = role === "INTERACT" && at && person?.kind === "PLAYER";
        if (!menu && decorClick(role === "INTERACT" ? 2 : 0, shift)) return;
        // A captain seated at the helm is a stand-in for the one flying: the menu is theirs.
        if (menu) host.unitMenu(person.seatOf ?? person.id, person.name, at);
        return;
      }
      if (scene !== "ZONE" || !data.zoneId) return;
      const entity = id ? host.entity(id) ?? padEntity(id, data.zoneId) : undefined;
      const act = clickAct(entity?.kind ?? null, role, settings.interactOnTarget);
      if (act === "NONE") return;
      // Offline a click targets, or opens a player's menu; one that would work the world says it waits on the reconnection.
      const offline = host.offline();
      // A pad is stood on, not targeted: a click on it in reach works it as the interact key does there.
      if (entity?.kind === "PAD") {
        if (act !== "USE" || !worldUse(entity, worldContext()).near) return;
        if (offline) warn(CLIENT_REFUSALS.RECONNECTING);
        else interact();
        return;
      }
      // An attack is the first ability's key, aimed at the enemy clicked: the key's own path selects it.
      if (act === "ATTACK" && !offline) return bar.pressSlot(0, entity);
      select(entity?.id ?? null);
      if (!entity) return;
      switch (act) {
        case "MENU":
          if (at) host.unitMenu(entity.id, entity.name, at);
          return;
        case "ATTACK":
          warn(CLIENT_REFUSALS.RECONNECTING);
          return;
        case "USE":
          // A looted wreck or a machine no quest needs has nothing to use.
          if (worldUse(entity, worldContext()).role === "default") return;
          if (offline) warn(CLIENT_REFUSALS.RECONNECTING);
          else useWorld(entity, shift);
          return;
        default:
      }
    },
    target: () => target,
    hover(id) {
      const entity = id && scene === "ZONE" ? host.entity(id) ?? padEntity(id, data.zoneId) : undefined;
      if (!entity) {
        tooltip.hideWorld();
        return "default";
      }
      tooltip.world(worldTip(entity, eligibleObjectives, data.character?.quests ?? []));
      return cursorFor(worldUse(entity, worldContext()));
    },
    toggle(panel) {
      if (data.character) togglePanel(panel);
    },
    transport() {
      if (data.character) transport();
    },
    warn: (text, why) => warn(text, why),
    select: (id) => {
      if (host.entity(id)) select(id);
    },
    talkingTo: () => {
      const npcId = data.dialog?.npcId ?? data.vendor?.npcId;
      if (!npcId) return null;
      for (const entity of host.entities()) if (entity.npcId === npcId) return entity.id;
      return null;
    },
    markers: () => markers,
    eligibleObjectives: () => eligibleObjectives,
    ping(position) {
      const now = performance.now();
      if (scene !== "ZONE" || !data.zoneId || now - lastPingAt < MAP_PING_COOLDOWN_MS) return;
      if (host.send("map_ping", { zoneId: data.zoneId, position })) lastPingAt = now;
      else if (host.offline()) warn(CLIENT_REFUSALS.RECONNECTING);
    },
    pings: () => mapPings.read(performance.now()),
    immobile: () => !!data.combat?.defeated,
    inCombat: () => !!data.combat?.inCombat,
    combat: () => data.combat,
    character: () => data.character,
    pressedQuest: questId => [...questPresses.values()].some(press => press.questId === questId),
    pressedLoot: () => lootPresses.size > 0,
    pressedUse: () => usePresses.size > 0,
    frame(now) {
      // `now` is the animation frame's clock (performance.now): the UI's own fades run on it, the game on the server's.
      const serverNow = host.now(), real = now;
      const onFoot = scene === "ZONE" && !!data.zoneId;
      if (placing) {
        const ability = equippedKit.abilities.find(({ id }) => id === placing!.abilityId);
        if (!ability || !onFoot || !data.combat || actionRefusal(data.combat, serverNow)) stopPlacing();
        else host.reticle(placeAt(ability)?.shape ?? null);
      }
      if (drawnArt !== artVersion()) {
        drawnArt = artVersion();
        redraw(["character", "combat", "loot", "dialog", "vendor"]);
      }
      setData(hud, "shown", shown() ? "" : null);
      confirm.update();
      combatText.update(real);
      // Standing on a pad, where it goes is asked at once and then as the open window asks, so the pad key can answer on the press.
      const standing = atPad();
      if (!standing) {
        padList = null;
        if (!transporter.open) transporterAskedAt = -Infinity;
      }
      if ((transporter.open || standing) && now - transporterAskedAt >= 1000) askTransporter(now);
      const c = data.character, combat = data.combat;
      // The frame and the screen's edge keep what a blow still in the air has not taken yet; a defeat shows at once.
      const kept = combat && !combat.defeated ? selfShields.shown(combat.shields, real) : combat?.shields;
      const framed = combat && kept !== combat.shields ? { ...combat, shields: kept! } : combat;
      if (scene === "ZONE" && framed) playerFrame.update(c?.name ?? "", c?.level ?? 1, framed, serverNow, settings.centredFrames);
      else if (scene === "INTERIOR") playerFrame.aboard(restingStatuses, serverNow, settings.centredFrames);
      bags.tick(serverNow);
      arcade.tick(now);
      payDirt.tick(now);
      shipLoss.update(scene === "HELM" || scene === "INTERIOR" ? derelictUntil : null, guest() ? CHROME_TEXT.LEAVE_SHIP : CHROME_TEXT.TOW_HOME, !interactClaimed);
      logoutCountdown.update(logout, serverNow);
      screenFeel.update(onFoot && framed && !framed.defeated ? resourceAt(framed.shields, serverNow) : 0, combat?.shields.max ?? 0);
      if (scene === "INTERIOR" && decorator.active) {
        decorator.frame();
        buildKeys.update(decorator.keys);
        // The catalog's Styles follow the captain from room to room.
        const interior = decorator.interior();
        if (interior && roomHere(interior) !== standingIn) syncDecor();
      }
      if (!onFoot) return;
      // A mark standing for several places stands on the one nearest the captain: rebuilt only when that one changes.
      const here = host.position();
      if (c && markers.some(marker => marker.places && nearestPlace(marker.places, here) !== marker.position)) markers = objectiveMarkers(c, data.zoneId, here);
      // A target that has gone, or an enemy killed (its body may stay as a wreck), is let go.
      const held = target ? host.entity(target) : undefined;
      if (target && (!held || held.kind === "CORPSE" || (held.kind === "ENEMY" && held.defeated))) select(null);
      const aimed = target ? held : undefined;
      if (combat) bar.update(combat, serverNow, equippedKit, host.position(), aimed, zoneGeometry(data.zoneId ?? WORLD_ID).world);
      targetFrame.update(aimed, c?.level ?? 1, serverNow, host.selfId());
      const channel = selfEntity()?.channel;
      const working = workGuess ?? (channel ? { label: channelLabel(channel.kind, channel.objectId), startAt: channel.startAt, endAt: channel.endAt } : null);
      castBar.update(combat?.cast
        ? { label: castName(combat.cast.abilityId), startAt: combat.cast.startAt, endAt: combat.cast.endAt, kind: combat.cast.channel ? "CHANNEL" : "CAST" }
        : working ? { label: working.label, startAt: working.startAt, endAt: working.endAt, kind: "CHANNEL" }
          : null, serverNow);
      defeat.update(!!combat?.defeated, dropped);
      const busy = combat?.defeated || working || data.loot;
      const found = busy ? null : interactable(), talking = data.dialog?.npcId ?? data.vendor?.npcId;
      // A conversation hides only the prompt to talk to the same person again: facing them, F answers their panel. An
      // open transporter's prompt is its beam, which F goes on to.
      const beam = transporter.open ? transporter.tiles.preferred : null;
      const interactShown = transporter.open ? beam && { label: say(HUD_CONTROL, "BEAM_TO", beam.name), unavailable: false }
        : conversationHidesPrompt(!!busy, talking, found?.entity.npcId) || (scene === "ZONE" && interactClaimed) ? null
        : interactionPrompt(found, onPad(), !!combat?.inCombat);
      // Played by touch the prompt wears the act's picture: the cursor's over what it works, else the transporter's.
      const act = !transporter.open && found ? actOf(worldUse(found.entity, worldContext()).role) : "transporter";
      prompt.update(interactShown ? { ...interactShown, act } : null, !transporter.open && interactShown && found ? found.entity.id : null);
      checkReach(now);
    },
    get layers() {
      const windows = windowLayers();
      if (windows !== layeredWindows) {
        layeredWindows = windows;
        layered = [confirmLayer, arcadeLayer, payDirtLayer, ...windows, buildLayer];
      }
      return layered;
    },
    dropDecor() {
      const dropped = decorator.cancel();
      if (dropped) syncDecor();
      return dropped;
    },
    building: () => decorator.active,
    endBuilding: () => setBuilding(false),
    stopActivity() {
      tooltip.hide();
      if (placing) return stopPlacing(), true;
      if (logout) return requestLogout(false), true;
      if (data.combat?.cast) return send("cancel", {}), true;
      if (target) return select(null), true;
      return false;
    },
    recover() {
      if (confirm.open) return false;
      const op = scene === "ZONE" && data.zoneId ? data.combat?.defeated ? "respawn" : null
        : (scene === "HELM" || scene === "INTERIOR") && derelictUntil !== null && !interactClaimed ? "space_respawn" : null;
      if (!op) return false;
      requestRecovery(op);
      return true;
    },
    padReach(inReach) {
      cabinPad = inReach;
    },
    claimInteract(claimed) {
      interactClaimed = claimed;
    },
    holdsInteract: () => !!data.combat?.defeated || !!data.loot || !!data.dialog || transporter.open,
    show(next) {
      if (scene !== next) {
        combatText.clear();
        stopPlacing();
      }
      scene = next;
      // A game at a zone's own cabinet stays through a fresh snapshot of the same floor (a tab shown again, a socket
      // rejoined): leaving the cabinet's reach is what closes it there (`arcadeReach`).
      if (next !== "INTERIOR") closeJukebox();
      if (next !== "INTERIOR" && next !== "ZONE") { arcade.close(next === null); payDirt.close(next === null); }
      if (next === null) {
        completion.setCharacter(null);
        // Signed out: no window of the last session stays open for the next (bags, character, quests, Progress, the
        // transporter's list, a conversation, a shop, loot), and none plays its closing cue.
        for (const id of Object.keys(panels) as HudPanel[]) if (panels[id].open) {
          panels[id].setOpen(false);
          host.panelShown(id, false);
        }
        autoOpenedBags = false;
        for (const window of ["dialog", "vendor", "loot"] as const) setWindow(window, null);
        redraw(["dialog", "vendor", "loot"]);
        completion.update(null);
        setLogout(null);
      }
      syncDecor();
      if (next !== "ZONE") mapPings.clear();
      setData(hud, "scene", next?.toLowerCase() ?? null);
      setData(hud, "shown", shown() ? "" : null);
      tooltip.hide();
      fitDock();
    },
    dockPanel(panelRoot) {
      if (!panelRoot.hasAttribute("data-hud-region")) dock.append(panelRoot);
      layout.observe(panelRoot);
      fitDock();
      return {
        fit: fitDock,
        hover: tooltip.bind(),
        dispose() {
          layout.unobserve(panelRoot);
          panelRoot.remove();
          const source = tooltip.showing;
          if (source && panelRoot.contains(source)) tooltip.hide(source);
          fitDock();
        },
      };
    },
  };
}
