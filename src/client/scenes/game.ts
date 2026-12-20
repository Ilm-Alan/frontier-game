// A signed-in session: the socket, the entities, and the scene manager that mounts ZONE,
// INTERIOR or HELM as the shards say. New places load behind the beam's flash; a continuing ship's regional handoff
// retains its resident scene, camera and uncovered frame. Around the
// scenes: the ground HUD, comms, the party, the zone map, the Friends panel, the menu and the
// dev panels.
import type { Camera } from "../../engine/lighting";
import type { Arrival, CharacterView, Destination, SessionReady } from "../../shared/protocol";
import { AFK_MESSAGE_MAX, motionAt, shardKey, type Motion } from "../../shared/protocol/entities";
import type { FeedbackDiagnostics, FeedbackSession } from "../../shared/feedback";
import { distance, forwardOf } from "../../shared/flight";
import { CONTENT } from "../../shared/content";
import { unlockedPads } from "../../shared/pads";
import type { mountDev } from "../dev";
import { mountHud, type Hud } from "../hud";
import { rememberDestination } from "../hud/transporter";
import { objectiveUpdates } from "../hud/quests";
import { namedTarget } from "../hud/targeting";
import { copyTable, say, template } from "../../shared/copy";
import { CLIENT_REFUSALS, refusalText, REFUSALS, seatRefusal, TRAVEL_TEXT, travelRefusal } from "../../shared/refusals";
import { REACH } from "../../shared/reach";
import { cancelCarry } from "../hud/carry";
import { actionFor, held as keyHeld, onBindingsChange, refreshKeyHints, touchCode, type Action } from "../input/bindings";
import { HeldKeys } from "../input/keys";
import { menuKeyAllowed, routeMenu, type MenuAction } from "../input/menus";
import { bindMouselook } from "../input/mouselook";
import { mountTouchControls } from "../input/touch";
import { EscLayers, type EscLayer } from "../input/escape";
import { applyHudLayout, type Settings } from "../input/settings";
import { saveScreenshot } from "../input/screenshot";
import { Connection, reported, type ServerEvent } from "../net/connection";
import { localLink } from "../net/local";
import { Replica } from "../net/replica";
import { createShipModels } from "../space/ships";
import { createSpaceScene, type SpaceScene } from "../space";
import { createTutorial } from "../tutorial";
import { seatedId } from "../../shared/protocol/space";
import type { FlightPathRide } from "../../shared/flight-path";
import { cabinFrame, cabinOf, SOL, SPACE_FRAME } from "../../shared/space";
import { helmLeaveRefusal, helmTakeRefusal } from "../../shared/helm-press";
import { createChat } from "../ui/chat";
import { createMap } from "../ui/map";
import { createMapWindow, showMapWindow } from "../ui/map-window";
import { createSocialPanel } from "../ui/social";
import { createMenu } from "../ui/menu";
import type { Notices } from "../ui/notices";
import { createParty } from "../ui/party";
import { createEmotes } from "../ui/emotes";
import { cabinEmoteRefusal, zoneEmoteRefusal } from "../../shared/emote-rules";
import { createGround, type GroundView } from "../view/ground";
import { ACTOR_PACKS, SHIP_PACKS, SPACE_PACKS, type View } from "../view/index";
import { loadZoneLight, provideZoneGround, roomPackId, zoneBake, zonePacks } from "../view/station";
import { assetBytes, persistStore, promote, pruneStore } from "../../engine/assets";
import type { Bake } from "../../engine/bake-format";
import { WORLD_ID } from "../../shared/world";
import { ZONE_BAKES } from "../../shared/look";
import { arrivalRooms } from "../../shared/room-residency";
import type { Vec3 } from "../../engine/math";
import { loadBakeParts } from "../../engine/bake-loader";
import { fixture } from "../view/menu";
import { DEFAULT_COLOURS } from "../../shared/suit";
import type { Scene, SceneContext, SceneId } from "./context";
import { createGroundScene, type GroundScene } from "./ground";
import { afterSettled, createTransition, FADE } from "./transition";
import type { LoadingProgress } from "../ui/loading";
import { COVERS, setCover, tutorialCover } from "../visibility";
import { LEVEL_UP, TRANSPORT } from "../beats";

import { cpuTimer } from "../cpu-timing";

/** What the scene says in chat and on the sign-in screen. */
const GAME_CHAT = copyTable("game chat lines", "chat", {
  CONNECTION_LOST: "Connection lost.", COULDNT_CONNECT: "Couldn't connect to the server.", RECONNECTING: "Connection lost. Reconnecting…", RECONNECTED: "Reconnected.",
  LOGOUT_REFUSED: "Couldn't log out.", LOGOUT_UNREACHABLE: "Couldn't reach the server.",
  AFK_OFF: "You are no longer AFK.", AFK_ON: "You are now AFK.",
  AFK_WITH: template((message: string) => `You are now AFK: ${message}`, ["Back soon."]),
  DECLINED: template((name: string) => `${name} declines your invitation.`, ["Ember"]),
});
/** The front door's caption over Reload game, for a place that would not load. */
const GAME_DOOR = copyTable("game door captions", "control", { COULDNT_LOAD: "Couldn't load this area" });
const GAME_FEEDBACK = copyTable("game feedback lines", "feedback", {
  LOGOUT_REFUSED: "Couldn't log out", LOGOUT_UNREACHABLE: "Couldn't reach the server to log out",
});

declare const __FRONTIER_BUILD__: string;
/** What needs the cursor while it shows: every window and dialog (a hidden one, or one a hidden scene holds, is skipped by `checkVisibility`), the party's invite and menu, a cabinet's game, build mode's catalog. */
const CURSOR_SURFACES = ".panel:not(.rc-card, .auth-card), dialog[open], .party-prompt, .party-menu, .arcade-stage, .build-catalog";
declare global {
  interface Window {
    /** Capture hook: a session's scene has drawn two frames (or, without a staged login, the menu has). */
    frontierReady?: boolean;
    /** Capture hook: how many sessions have drawn, so a script can wait for the one after a transfer. */
    frontierSessions?: number;
    /** Capture hook: why the last scene failed to load, ending its session; scripts waiting on a scene stop at once. */
    frontierSceneError?: string;
  }
}

interface GameHost {
  canvas: HTMLCanvasElement;
  view: View;
  settings: Settings;
  notices: Notices;
  /** Save current preferences under the authenticated account, with graphics kept device-local. */
  persistSettings(): void;
  /** The front door again, with either sign-in or a required reload. */
  signedOut(message: string, reloadRequired: boolean): void;
  /** Entering failed before any session (the socket never opened). */
  failed(message: string): void;
  /** The first session snapshot has drawn: the front door can go. */
  entered(): void;
  openSettings(): void;
  /** Settings or feedback is open. */
  settingsOpen(): boolean;
  closeSettings(): void;
  /** The menu's Feedback. */
  openFeedback(): void;
}

export interface Game {
  /** Connect and enter (after the gateway accepted the credentials); `progress`, a loading orbit still on screen, counts the entry on. */
  start(progress?: LoadingProgress): void;
  /** Cancel entry immediately, then revoke the saved session; null on success, a user-facing error otherwise. */
  useAnotherAccount(): Promise<string | null>;
  /** Draws the session's frame; false when there is no session to draw (the menu draws instead). */
  frame(time: number): boolean;
  /**
 * Behind the front door: loads, at prefetch priority, what the character will land in (`shard`, their saved shard
 * from /api/session; null for a new character, who lands at Faraday's Arrivals).
 */
  prefetch(shard: string | null): void;
  /** What a feedback report says about the session (src/shared/feedback.ts): where the player is and looks, and the connection. */
  report(): { session: FeedbackSession | null; connection: FeedbackDiagnostics["connection"] };
}

export function createGame(host: GameHost): Game {
  const { canvas, view, settings, notices } = host;
  const shell = document.getElementById("shell")!;
  const hudRoot = document.getElementById("hud")!;
  const layer = document.getElementById("scene-layer")!;
  const devRoot = document.getElementById("dev-layer")!;
  const transition = createTransition(document.getElementById("transition")!);
  const keys = new HeldKeys();
  const touch = mountTouchControls(shell, { press: touchPress });
  let screenshotPending = false;
  const replica = new Replica();
  let session: SessionReady | null = null;
  /** A helm_take or helm_leave on its way to its result: the placement `undo` that puts back what its press switched, if one was. */
  let helmAhead: { seq: number; undo: ServerEvent | null; warned: boolean } | null = null;
  let sceneId: SceneId | null = null;
  let current: Scene | null = null;
  let shipDisabled = false;
  /** A snapshot is being applied (its resident set loading) or a placement's flash is rising: later messages wait in `held` until it is drawn. */
  let applying = false;
  let resettingGraphics = false;
  let sceneGeneration = 0;
  let applyingTask: Promise<void> = Promise.resolve();
  let recoveredScene: { resolve(): void; reject(error: unknown): void } | null = null;
  let held: ServerEvent[] = [];
  /** The placement whose residents are loading; a snapshot arriving meanwhile supersedes it. */
  let placing: object | null = null;
  /** Also identifies a placement after its queued updates are released, while its first ready frames settle. */
  let placementSerial = 0;
  /** Between `shard_changed` and the next snapshot: commands are not sent and input is still. */
  let transferring = false;
  /** How the player is coming to the next shard (`shard_changed`): its scene shows them arriving that way. */
  let arriving: Arrival["kind"] | null = null;
  /** The same ship and scene are changing regional authority, not loading another place. */
  let continuingRegion = false;
  let online = false;
  /** The beam in flight (up or down), whose refusal is said aloud. */
  let pendingBeam = 0;
  /**
   * The local captain's beam out, begun on the press of a beam (not when the server answers): the command it waits on and
   * when it began (performance.now), so the black lands a whole beam after the press, and the figure stands whole again
   * if the beam is refused.
   */
  let beaming: { seq: number; at: number } | null = null;
  /** The character as its shard last sent it (audio compares quests before and after; the cabin's picker reads its decor unlocks). */
  let character: CharacterView | null = null;
  /** The player's Surge (their `combat`), which sizes the Discharge's blast. */
  let surge = 0;
  let lastFrame = performance.now();
  let devDispose: (() => void) | null = null;
  const sceneListeners = new Set<(scene: SceneId) => void>();
  /** The socket's state, shared with the menu title bar and feedback diagnostics. */
  let link: FeedbackDiagnostics["connection"] = { status: "DISCONNECTED", rttMs: null };
  /** Chat said "Reconnecting…" and has yet to say how it came out. */
  let reconnecting = false;
  /**
   * The connection dropped while the player stood in a mounted scene, so the reconnection's snapshot of that place
   * continues it without a cover: the player keeps moving through the drop and snaps to the server's pose.
   */
  let resumes = false;

  const connection = new Connection({
    message(event) {
      const arrivedAt = connection.clock.now();
      replica.received(event.t, arrivedAt);
      space.received(event.t, arrivedAt);
      receive(event);
    },
    ended: end,
    status(status, rttMs) {
      // Socket replacement resets command sequence numbers, including logout followed by another login.
      if (status !== "CONNECTED") {
        socialAcks.clear();
        party.forgetRequests();
      }
      link = { status, rttMs };
      menu.status(status, rttMs);
    },
    lost(retrying) {
      const wasOnline = online;
      if (wasOnline) resumes = !settling();
      online = false;
      pendingBeam = 0;
      undoBeam();
      emotes.reset();
      sceneGeneration++;
      placing = null;
      applying = false;
      held = [];
      transition.reset();
      notices.pause(false);
      hud.message("disconnect", {});
      space.message("disconnect", {});
      chat.disconnected();
      party.tradeInvite(null);
      hud.message("trade_state", { trade: null });
      menu.visit(null);
      if (!retrying) return end(GAME_CHAT.CONNECTION_LOST);
      if (!session) {
        connection.close();
        transition.reset();
        notices.clear();
        notices.pause(false);
        host.failed(GAME_CHAT.COULDNT_CONNECT);
        return;
      }
      if (wasOnline) {
        reconnecting = true;
        chat.system(GAME_CHAT.RECONNECTING);
      }
    },
  }, __FRONTIER_BUILD__);
  const send = (op: string, d: unknown) => {
    const seq = online && !transferring && !resettingGraphics && !view.recovering ? connection.send(op, d) : 0;
    if (seq && (op === "helm_take" || op === "helm_leave")) placeAhead(op, seq);
    return seq;
  };
  /** A command that could not be sent, said aloud: offline it waits on the reconnection. */
  const unsent = () => hud.warn(online ? CLIENT_REFUSALS.NOT_SENT : CLIENT_REFUSALS.RECONNECTING);
  /** `/afk [message]`: away from the keyboard, or back when already away. */
  function afkCommand(verb: string, message: string): boolean {
    if (verb.toLowerCase() !== "afk") return false;
    const text = message.trim().slice(0, AFK_MESSAGE_MAX);
    if (!send("afk", text ? { message: text } : {})) unsent();
    return true;
  }
  /** What `/target` may pick on foot: anyone or any machine standing, never a body, a chest or a pad. */
  const NAMED_KINDS: Readonly<Record<string, true>> = { ENEMY: true, NPC: true, PLAYER: true, TRAINING: true };
  /** `/target name`, `/tar name`: targets the nearest by that name (hud/targeting.ts `namedTarget`); at the helm, the nearest ship. */
  function targetCommand(verb: string, name: string): boolean {
    if (verb.toLowerCase() !== "target" && verb.toLowerCase() !== "tar") return false;
    if (!name.trim()) return hud.warn(CLIENT_REFUSALS.TARGET_USAGE), true;
    const helm = sceneId === "HELM", from: Vec3 = [0, 0, 0];
    if (helm) space.ownPosition(from);
    else if (groundScene) from.splice(0, 3, ...groundScene.position);
    const candidates = [...replica.entities.values()]
      .filter(e => e.id !== replica.selfId && !e.lingering && (helm ? e.kind === "SHIP" && e.ship?.ownerId !== replica.selfId : NAMED_KINDS[e.kind] && !e.defeated))
      .map(e => ({ id: e.id, name: e.name, position: e.motion.position }));
    const id = namedTarget(candidates, from, name);
    if (!id) hud.warn(CLIENT_REFUSALS.NO_SUCH_TARGET);
    else if (helm) space.select(id);
    else hud.select(id);
    return true;
  }
  /** UI input tells the server the captain is here this often at most, well inside its five quiet minutes before away. */
  const PRESENT_EVERY_MS = 60_000;
  let presentAt = -Infinity;
  /** Any key, click or wheel is the captain at the keyboard, so reading a window or working the editor never reads as away. */
  const present = () => {
    const at = performance.now();
    if (at - presentAt >= PRESENT_EVERY_MS && send("present", {})) presentAt = at;
  };
  for (const type of ["keydown", "pointerdown", "wheel"] as const) window.addEventListener(type, present, { capture: true, passive: true });
  view.hooks.musicHeard = trackId => {
    if (character && !character.music.unlocked.includes(trackId)) send("music_heard", { trackId });
  };
  const now = () => connection.clock.now();

  // ---- the shell around the scenes ----
  const chat = createChat({
    send: (data) => send("chat_send", data),
    inParty: () => !!party.state.partyId,
    selfId: () => replica.selfId,
    warn: (text) => hud.warn(text),
    release: () => canvas.focus(),
    command: (verb, argument) => party.command(verb, argument) || afkCommand(verb, argument) || targetCommand(verb, argument) || emotes.command(verb),
    lines: () => settings.chatLines,
    setLines: (lines) => {
      settings.chatLines = lines;
      applyHudLayout(settings);
      host.persistSettings();
    },
  });
  // The party's and the friends list's own requests: a refusal says why (the gateway's NOT_IN_PARTY, LEADER_ONLY,
  // PARTY_UNAVAILABLE, FRIENDS_FULL…).
  const socialAcks = new Set<number>();
  const socialSend = (op: string, d: unknown) => {
    const ack = send(op, d);
    if (ack) socialAcks.add(ack);
    else unsent();
    return ack;
  };
  const emotes = createEmotes({
    send: (kind, targetId, seat) => socialSend("emote", { kind, targetId, ...(seat ? { seat } : {}) }),
    target: () => hud.target(),
    helm: () => sceneId === "HELM",
    stand: () => {
      const self = replica.selfId ? replica.entities.get(replica.selfId) : undefined, combat = hud.combat();
      if (!groundScene || !self) return null;
      const refusal = sceneId === "INTERIOR" ? cabinEmoteRefusal(true, !!session?.space?.state.inCombat)
        : combat ? zoneEmoteRefusal(combat, false, !!self.channel, now()) : null;
      return { refusal, motion: groundScene.motion, emote: self.emote ?? null };
    },
    now,
    show: (emote) => {
      const self = replica.selfId;
      if (self) ground?.guessEmote(self, emote);
    },
    refuse: (reason) => hud.warn(refusalText(reason), reason),
  });
  const party = createParty({
    send: socialSend,
    selfId: () => replica.selfId,
    guest: (id) => session?.scene === "INTERIOR" && session.space?.ship.ownerId === replica.selfId &&
      id !== replica.selfId && (replica.entities.get(id) ?? replica.entities.get(seatedId(id)))?.kind === "PLAYER",
    shard: () => session?.shard ?? null,
    entity: (id) => replica.entities.get(id),
    position: () => groundScene?.position ?? [0, 0, 0],
    now,
    target: (id) => {
      if (sceneId === "HELM") {
        const ship = [...replica.entities.values()].find((entity) => entity.kind === "SHIP" && !entity.lingering && entity.ship?.ownerId === id);
        if (!ship) return false;
        space.select(ship.id);
      } else {
        if (!replica.entities.has(id)) return false;
        hud.select(id);
      }
      return true;
    },
    refuse: (reason) => hud.warn(refusalText(reason), reason),
    warn: (text) => hud.warn(text),
    say: (text) => chat.system(text),
    whisper: (name) => chat.whisper(name),
    beam: (id) => {
      // From the helm only, to a captain's ship in beam reach; the shard decides again at the beam.
      if (sceneId !== "HELM" || session?.space?.ship.ownerId !== replica.selfId) return null;
      const ships = [...replica.entities.values()].filter(entity => entity.kind === "SHIP" && !entity.lingering);
      const own = ships.find(entity => entity.ship?.ownerId === replica.selfId), theirs = ships.find(entity => entity.ship?.ownerId === id);
      if (!own || !theirs || distance(own.motion.position, theirs.motion.position) > REACH.ship.metres) return null;
      return () => beamToShip(theirs.id);
    },
  });
  setInterval(() => party.tick(), 500);
  shell.querySelector("#chat-slot")!.append(chat.element);
  shell.querySelector("#party-slot")!.append(party.frames);
  shell.append(party.overlay);
  const mapWindow = createMapWindow(() => toggleMap(false));
  const mapPanel = mapWindow.frame.root;
  shell.querySelector("#chat-slot")!.after(mapPanel);
  let lastGroundZone: string | null = null;
  const pingMap = (position: Vec3) => { if (sceneId === "ZONE" && (offline() || !inputBlocked())) hud.ping(position); };
  const maps = createMap(mapWindow.svg, mapPanel, pingMap);
  // The buttons, bottom right (index.html #buttons): each opens what its key does; style.css shows each where it works.
  const buttons = shell.querySelector<HTMLElement>("#buttons")!;
  const rowButton = (id: string) => buttons.querySelector<HTMLButtonElement>(`[data-button="${id}"]`)!;
  const menu = createMenu({
    settings: () => host.openSettings(), feedback: () => host.openFeedback(), logout: () => hud.logoutToggle(),
  }, rowButton("menu"));
  const social = createSocialPanel(party, { changed: () => socialDock.fit() }, rowButton("social"));
  shell.append(menu.element, social.element, social.popup);
  // Mouselook (input/mouselook.ts), on its key: its clicks are the first two ability keys.
  const { mouselook } = bindMouselook(canvas, { refused: () => notices.feedback(CLIENT_REFUSALS.MOUSELOOK) });
  /** The ability each held mouse button went down as. Mouselook stopping is their release: its page hears no mouseup after. */
  const buttonDown = new Map<number, Action>();
  mouselook.onChange(() => {
    canvas.focus();
    // The first two ability tiles wear their mouse button while it steers (hud.css), never while it is suspended.
    document.documentElement.toggleAttribute("data-mouselook", mouselook.on);
    if (mouselook.on) return;
    for (const action of buttonDown.values()) route(action, false, false);
    buttonDown.clear();
  });
  mouselook.onButton((button, down) => {
    if (button !== 0 && button !== 2) return;
    const slot = button === 0 ? 1 : 2;
    const action = down ? (sceneId === "HELM" ? `flightAbility${slot}` : `ability${slot}`) as Action : buttonDown.get(button);
    if (!action) return;
    if (down) buttonDown.set(button, action);
    else buttonDown.delete(button);
    route(action, down, false);
  });
  function refreshVisit() {
    const aboard = session?.space?.ship;
    menu.visit(!transferring && online && session?.scene === "INTERIOR" && aboard && aboard.ownerId !== session.player.id
      ? { ownerName: aboard.ownerName, shipName: aboard.name } : null);
  }
  function toggleMap(open = !!mapPanel.hidden) {
    if (open && !lastGroundZone) return;
    // Taking up the map ends build mode, as a window over the cabin would leave it.
    if (open) hud.endBuilding();
    showMapWindow(mapPanel, open);
    if (open) maps.open();
    rowButton("map").setAttribute("aria-pressed", String(open || space.starMapOpen));
    canvas.focus();
  }
  function closeMaps() {
    if (!mapPanel.hidden) toggleMap(false);
    if (space.starMapOpen) space.cabinStarMap(false, null, []);
  }
  function switchToGroundMap() {
    if (!lastGroundZone || inputBlocked() && !offline()) return;
    space.cabinStarMap(false, null, []);
    toggleMap(true);
  }
  function switchToStarMap() {
    if (inputBlocked() && !offline()) return;
    if (sceneId === "ZONE") {
      const zoneId = session?.frameId;
      if (!zoneId || !SOL.stations.some(station => station.zone === zoneId)) return;
      toggleMap(false);
      space.groundStarMap(zoneId);
    } else if (sceneId === "INTERIOR") {
      toggleMap(false);
      space.cabinStarMap(true, ship, session?.space?.discovered ?? []);
    } else if (sceneId === "HELM") {
      toggleMap(false);
      if (!space.starMapOpen) {
        space.action("map", true, false);
        space.action("map", false, false);
      }
    }
  }
  const starMapButton = mapWindow.starMap;
  starMapButton.onclick = switchToStarMap;
  // A click is a press and its release: nothing is left held.
  const click = (action: Action) => { route(action, true, false); route(action, false, false); };
  rowButton("character").onclick = () => click("character");
  rowButton("ship").onclick = () => click("ship");
  rowButton("bags").onclick = () => click("bag");
  rowButton("log").onclick = () => click("questLog");
  rowButton("progress").onclick = () => click("progress");
  // At the helm and aboard the map is the star map, as its key is.
  rowButton("map").onclick = () => click("map");
  rowButton("social").onclick = () => click("social");
  rowButton("menu").onclick = () => menu.toggle();
  onBindingsChange(() => refreshKeyHints());

  /**
 * A place the shared transporter lists: up from ground, down from a stopped ship near a station.
 * No place (the pad key) requests the list aboard; ground authority may beam to the only ship.
 */
  function travel(destination: Destination | null): number {
    if (pendingBeam || inputBlocked()) return 0;
    if (destination && sceneId === "ZONE" && hud.inCombat()) {
      hud.warn(TRAVEL_TEXT.IN_COMBAT);
      return 0;
    }

    const owner = session?.space?.ship.ownerId === replica.selfId;
    pendingBeam = !destination ? send("transport", {})
      : sceneId === "ZONE" ? send("beam_up", { shipId: destination.id })
      : destination.kind === "SHIP" ? (owner ? send("beam_ship", { shipId: destination.id }) : send("ship_leave", {}))
      : send("beam_down", { padId: destination.id });
    if (!pendingBeam) hud.warn(CLIENT_REFUSALS.NOT_SENT);
    else if (destination) beginBeam(pendingBeam);
    return pendingBeam;
  }
  /**
   * Straight from the helm aboard a ship the player menu offers: the shard leaves the helm and the black covers the move,
   * as any other beam's arrival does (`shard_changed`); a refusal says why (`command_result`).
   */
  function beamToShip(shipId: string) {
    if (pendingBeam || inputBlocked()) return;
    pendingBeam = send("beam_ship", { shipId });
    if (!pendingBeam) hud.warn(CLIENT_REFUSALS.NOT_SENT);
  }
  /** The captain's beam out, from the press of command `seq`: the transporter takes them where they stand. */
  function beginBeam(seq: number) {
    const self = replica.selfId;
    if (!seq || !self || !ground || sceneId === "HELM" || sceneId === null) return;
    ground.beamed(self, true);
    beaming = { seq, at: performance.now() };
  }
  /** A beam begun at the press was refused (or the session ended under it): the captain stands whole again. */
  function undoBeam() {
    if (!beaming) return;
    beaming = null;
    const self = replica.selfId;
    if (self) ground?.beamUndone(self);
  }
  /** The HUD's commands: the ship-loss panel's Leave ship is a beam out too, shown from the press as the transporter's is. */
  function hudSend(op: string, d: unknown): number {
    const seq = send(op, d);
    if (op === "ship_leave" && seq && !pendingBeam) {
      pendingBeam = seq;
      beginBeam(seq);
    }
    return seq;
  }
  function prepareTravel(destination: Destination) {
    if (destination.kind === "SHIP") {
      view.prefetch([...SHIP_PACKS, ...SPACE_PACKS]);
      const aboard = session?.space;
      if (aboard?.ship.id === destination.id) view.prepareCabin(aboard.interior);
      return;
    }
    for (const zone of Object.values(CONTENT.zones)) {
      const pad = zone.pads.find(pad => pad.id === destination.id);
      if (pad) {
        view.prepareArrival(zone.id, pad.position);
        return;
      }
    }
  }
  function prepareRecovery() {
    const zone = session?.zone && CONTENT.zones[session.zone.zoneId], at = groundScene?.position;
    if (!zone || !at || !character) return;
    const pads = unlockedPads(zone, character.padIds);
    const pad = pads.reduce((best, pad) => distance(pad.position, at) < distance(best.position, at) ? pad : best);
    view.prepareArrival(zone.id, pad.position);
  }
  /** The scene itself is changing (a transfer, a load, graphics recovery, the beam's veil): nothing is pressed into it. */
  function settling() {
    return transferring || applying || resettingGraphics || view.recovering || transition.blocking;
  }
  function inputBlocked() {
    return !online || settling();
  }
  /** Only the connection is lost: what stays on this machine (walking, windows, maps, targeting, the camera) goes on; the world waits. */
  function offline() {
    return !online && !settling();
  }

  /** Revokes the session cookie: null once revoked, else whether the server answered. */
  async function revoke(): Promise<"REFUSED" | "UNREACHED" | null> {
    try {
      return (await fetch("/api/logout", { method: "POST" })).ok ? null : "REFUSED";
    } catch {
      return "UNREACHED";
    }
  }
  /**
   * The server's countdown ran out (`logout_ready`): revoke the cookie and end the session. Offline (Log out with the
   * connection lost) it ends at once: the server already holds the character as a dropped connection, and the
   * revocation is best effort (the front door's Use another account revokes again).
   */
  async function logout() {
    if (localLink) {
      const link = localLink;
      connection.close();
      end(await link.stopped.promise ? "" : "Couldn't save your offline game.");
      return;
    }
    if (offline()) {
      end("");
      void revoke();
      return;
    }
    const failure = await revoke();
    if (!failure) end("");
    else hud.warn(failure === "REFUSED" ? GAME_FEEDBACK.LOGOUT_REFUSED : GAME_FEEDBACK.LOGOUT_UNREACHABLE);
  }

  // ---- the HUD ----
  let ground: GroundView | null = null;
  let groundScene: GroundScene | null = null;
  /** The build catalog's pieces last asked for, fetched once the ground scene stands if it did not yet (boarding). */
  let decorPrefetch: readonly string[] = [];
  const hud: Hud = mountHud(hudRoot, {
    send: hudSend,
    offline,
    now,
    selfId: () => sceneId === "HELM" ? session?.player.id ?? null : replica.selfId,
    entity: (id) => replica.entities.get(id),
    entities: () => replica.entities.values(),
    seen: (id) => replica.seen(id),
    position: () => groundScene?.position ?? [0, 0, 0],
    moving: () => groundScene?.moving ?? false,
    floatAnchor: (id, out) => sceneId === "HELM" ? space.floatAnchor(id, out) : !!ground?.floatAnchor(id, out),
    heading: () => groundScene?.facing ?? 0,
    cameraYaw: () => groundScene?.yaw ?? 0,
    groundAt: height => groundScene?.pointerGround(height) ?? null,
    reticle: shape => groundScene?.reticle(shape),
    ray: () => sceneId === "INTERIOR" ? groundScene?.pointerRay() ?? null : null,
    pieceOn: ray => sceneId === "INTERIOR" ? groundScene?.pieceOn(ray) ?? null : null,
    decorate: shown => groundScene?.decorate(shown),
    prefetchDecor: items => { decorPrefetch = items; groundScene?.prefetchDecor(items); },
    notice: (text) => chat.system(text),
    feedback: (text) => notices.feedback(text),
    cue: (name, detail) => view.audio.cue(name, { why: String(detail?.why ?? name) }),
    chip: () => view.audio.chip(),
    focus: () => canvas.focus(),
    movementDirection: () => groundScene?.movementDirection(),
    targetChanged: (id) => ground?.select(id),
    panelShown: (id, open) => {
      if (id !== "transporter") rowButton(id === "questLog" ? "log" : id).setAttribute("aria-pressed", String(open));
    },
    unitMenu: (id, name, at) => party.menu(id, name, at),
    logoutRunning: running => {
      menu.logoutRunning(running);
      if (running) host.closeSettings();
    },
    logoutReady: () => void logout(),
    travel, prepareTravel,
  }, settings);
  const socialDock = hud.dockPanel(social.element);

  // ---- the scenes ----
  let sceneContext: SceneContext = {
    renderer: view.renderer, canvas, layer, settings, mouselook,
    pack: view.ctx.pack,
    send, now,
    audio: view.audio,
    notices,
    system: (text) => chat.system(text),
    warn: (text, why) => hud.warn(text, why),
    size: () => view.size(),
    dockPanel: root => hud.dockPanel(root),
    travel, prepareTravel, inputBlocked, offline,
    movementHeld: action => keyHeld(keys, action),
    unitMenu: (id, name, at) => party.menu(id, name, at),
    inParty: id => party.state.members.some(member => member.id === id),
  };
  const mapActions = {
    groundMap: () => lastGroundZone ? CONTENT.zones[lastGroundZone]?.name ?? null : null,
    switchMap: switchToGroundMap,
    changed(open: boolean) {
      rowButton("map").setAttribute("aria-pressed", String(open || !mapPanel.hidden));
      canvas.focus();
    },
  };
  let space: SpaceScene = createSpaceScene(sceneContext, mapActions);
  /**
   * What Esc backs out of, newest first (input/escape.ts): the HUD's layers, every window among them wherever it was
   * built (hud/windows.ts), and a player's context menu.
   */
  const partyMenuLayer: EscLayer = { open: () => party.menuOpen, back: () => party.closeMenu() };
  let escListed: readonly EscLayer[] = [], escHud: readonly EscLayer[] | null = null;
  const escLayers = new EscLayers(() => {
    // Looked at every frame: listed again only when the HUD's own list changes.
    const layers = hud.layers;
    if (layers !== escHud) {
      escHud = layers;
      escListed = [partyMenuLayer, ...layers];
    }
    return escListed;
  });
  const tutorial = createTutorial({
    character: () => hud.character(),
    selfId: () => session?.player.id ?? null,
    scene: () => sceneId,
    zone: () => session?.zone?.zoneId ?? null,
    aboardOwn: () => (sceneId === "INTERIOR" || sceneId === "HELM") && !!session?.space && session.space.ship.ownerId === session.player.id,
    position: () => groundScene?.position ?? [0, 0, 0],
    heading: () => groundScene?.facing ?? 0,
    serverNow: now,
    feet: (id, out) => sceneId !== "HELM" && !!ground?.feet(id, out),
    top: (id, out) => sceneId !== "HELM" && !!ground?.top(id, out),
    ship: (out) => sceneId === "HELM" && space.ownPosition(out),
    project: (position, out) => sceneId === "HELM" ? space.project(position as Vec3, out) : !!ground?.project(position as Vec3, out),
    camera: () => sceneId === "HELM" ? null : view.ctx.camera(),
    entity: (id) => replica.entities.get(id),
    entities: () => replica.entities.values(),
    target: () => hud.target(),
    inCombat: () => hud.inCombat(),
    helm: () => space.helm,
    markers: () => hud.markers(),
    swapCamera: () => settings.swapCameraControls,
    mouselook: () => mouselook.engaged,
    // A beam under way, a shard's handover or a snapshot loading: the session may already name the next place while the
    // old scene still stands, which the tutorial would read as a captain elsewhere. A region's handover in flight keeps the view.
    cover: () => tutorialCover({ inSession: !!session, shellHidden: shell.hidden === true,
      dark: document.body.hasAttribute(COVERS.worldLoading.attribute) || document.body.hasAttribute(COVERS.loadingCover.attribute),
      faded: !!transition.covered, beaming: beaming !== null, applying, transferring, continuingRegion }),
  });
  /** The interior's ship: where it is in Sol (the sky and ships through the windows), and whose it is (its signs). */
  type CabinShip = { position: readonly [number, number, number]; orientation: [number, number, number, number]; velocity: readonly [number, number, number] };
  let ship: CabinShip | null = null;
  let cabinRide: FlightPathRide | null = null;
  /** Last cabin pose submitted to the renderer, with the clock that evaluated its ride. */
  let drawnCabin: CabinShip | null = null, drawnCabinAt = 0;

  view.recovery = {
    async before() {
      resettingGraphics = true;
      transition.reset();
      sceneGeneration++;
      notices.pause(true);
      clearKeys();
      placing = null;
      await applyingTask.catch(() => {});
      current?.exit();
      space.dispose();
      groundScene?.dispose();
      current = null;
      sceneId = null;
      touch.scene(null);
      ground = null;
      groundScene = null;
      groundLoad = null;
      held = [];
      applying = false;
      devDispose?.();
      devDispose = null;
      layer.replaceChildren();
    },
    async after() {
      sceneContext = { ...sceneContext, renderer: view.renderer, pack: view.ctx.pack };
      space = createSpaceScene(sceneContext, mapActions);
      resettingGraphics = false;
      if (!session && !online) {
        notices.pause(false);
        return;
      }
      const { promise: drawn, resolve, reject } = Promise.withResolvers<void>();
      recoveredScene = { resolve, reject };
      // Snapshot and following interest updates stay on the existing socket and renew movement contexts.
      connection.send("state_request", {});
      await drawn;
    },
  };

  /** The bake prefetched behind the front door (`prefetch`), for its zone, handed to the ground's first load and then let go. */
  let prefetchedBake: { zoneId: string; bake: Promise<Bake | null> } | null = null;
  /** The ground view and its parts, built once: rooms, cabin, people, machines. The first build prewarms every actor. */
  let groundLoad: Promise<GroundView> | null = null;
  /** A new place's cover: regional authority handoffs leave the current frame visible. */
  let blackout: Promise<boolean> = Promise.resolve(true);
  const readiness = {
    get settling() {
      ground?.checkReady();
      return view.renderer.settling;
    },
  };
  /** Keep notice lifetimes and their presentation cues outside the entire veil, including its fade away. */
  function cover(ms: number = FADE.outMs): Promise<boolean> {
    notices.pause(true);
    return transition.cover(ms);
  }
  /** Frames the scene has run so far: the canvas keeps the last scene's picture until the new scene's first frames are drawn. */
  let drawnFrames = 0;
  /** Resolves true once the scene has run two frames since `mark` and the GPU has taken them, so the black lifts onto the new place; false if `stale`. */
  async function drawnAfter(mark: number, stale: () => boolean): Promise<boolean> {
    while (drawnFrames - mark < 2) {
      if (stale()) return false;
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      await promise;
    }
    await view.renderer.finished();
    return !stale();
  }
  /** The transporter is taking the captain on screen: the black waits for it (`coverAfterBeam`). */
  let beamHold = false;
  /** Sessions ended so far: a veil held for a beam is not laid after the front door has taken over. */
  let endings = 0;
  function coverAfterBeam(began: number = performance.now()): Promise<boolean> {
    const ending = endings, { promise, resolve } = Promise.withResolvers<void>();
    beamHold = true;
    setTimeout(resolve, Math.max(0, TRANSPORT.seconds * 1000 - (performance.now() - began)));
    return promise.then(() => {
      beamHold = false;
      return ending === endings ? cover() : false;
    });
  }
  function reveal(ms: number = FADE.inMs): void {
    void transition.reveal(ms).then(clear => {
      if (clear && !transition.covered && !resettingGraphics) notices.pause(false);
    });
  }
  /** Relocations share cancellation, queue and ready-frame boundaries, each behind the veil. */
  function placeBehindCover(event: Extract<ServerEvent, { op: "player_placed" | "ship_state" }>) {
    const generation = sceneGeneration, token = {}, serial = ++placementSerial;
    const snapshot = session;
    const isCurrent = () => online && !resettingGraphics && !transferring && generation === sceneGeneration && serial === placementSerial;
    applying = true;
    placing = token;
    blackout = cover();
    applyingTask = (async () => {
      if (!await blackout || placing !== token || !isCurrent()) return;
      if (event.op === "player_placed") {
        if (event.d.scene === "ZONE") await loadGround(event.d.frameId, event.d.movement.motion.position);
        else {
          giveBackZones();
          if (event.d.scene === "INTERIOR" && snapshot?.space) {
            const built = ground ?? await loadGround(WORLD_ID);
            if (placing !== token) return;
            await built.loadCabin(snapshot.space.interior);
          }
        }
      }
      if (placing !== token || !isCurrent()) return;
      placing = null;
      const mounted = drawnFrames;
      dispatch(event, true);
      release();
      if (!await afterSettled(readiness, () => isCurrent() && !placing)) return;
      if (!await drawnAfter(mounted, () => !isCurrent() || !!placing)) return;
      reveal();
      canvas.focus();
    })();
    void applyingTask.catch(error => {
      if (!isCurrent()) return;
      loadFailed("Relocation loading failed", error);
    });
  }
  /** The packs a zone's ground draws: its station's, its chests, and the ships outside its windows. */
  const groundPacks = (zoneId: string, position?: Readonly<Vec3>) => [...zonePacks(zoneId, arrivalRooms(zoneId, position)), "chest"];
  /** What a cold ground load reads before it builds: every actor's pack and the arrival's station packs. */
  const firstGroundPacks = (zoneId: string, position?: Readonly<Vec3>) => [...ACTOR_PACKS, ...groundPacks(zoneId, position)];
  /**
   * A cold ground load's steps in loading units of about a megabyte: each pack by its published size (a pack's
   * download, decode and upload grow with it), the light bake, building the station and warming every actor's rig.
   * Warm Faraday entry: the 18 MB exterior pack took ~1.1 s, the build ~0.3 s, the warm-up ~0.1 s, the bake beside the packs.
   */
  const GROUND_WORK = { bake: 4, build: 5, prewarm: 2 } as const;
  const packWork = (id: string) => Math.max(1, Math.round((assetBytes(`${id}.pack`) ?? 1e6) / 1e6));
  /** The units `loadGround(zoneId, position, done)` will count: a cold load step by step, a later zone as one task. */
  const groundWork = (zoneId: string, position?: Readonly<Vec3>) => groundLoad ? 1
    : firstGroundPacks(zoneId, position).reduce((sum, id) => sum + packWork(id), 0) + GROUND_WORK.bake + GROUND_WORK.build + GROUND_WORK.prewarm;
  /** The helm and the cabin keep no zone: its rooms and bake go, and returning loads them behind the arrival's black. */
  const giveBackZones = () => ground?.leaveZones(null);
  /**
   * The ground view, with `zoneId`'s station loaded. Only the zone being shown stays when the zone before it is left
   * for another, and the helm and the cabin keep none (`giveBackZones`). A zone comes back from the asset store behind
   * the black of the transfer that returns to it.
   */
  async function loadGround(zoneId: string, position?: Readonly<Vec3>, done?: (weight?: number) => void): Promise<GroundView> {
    const first = !groundLoad;
    groundLoad ??= (async () => {
      // The bake is requested with the packs, not after them: it is the biggest file, and the flash waits on all of it.
      // A prefetch under way becomes NOW: the player now waits on it.
      const prefetched = prefetchedBake?.zoneId === zoneId ? prefetchedBake.bake : null;
      const rooms = arrivalRooms(zoneId, position);
      const bake = (prefetched?.catch(() => loadZoneLight(zoneId, "now", rooms)) ?? loadZoneLight(zoneId, "now", rooms))
        .then(async data => { if (data) await loadBakeParts(data, rooms.map(roomPackId)); done?.(GROUND_WORK.bake); return data; });
      prefetchedBake = null;
      if (ZONE_BAKES[zoneId]) promote(zoneBake(zoneId));
      // Open ground's grid comes in behind the cover with the packs, before the ground view asks its geometry.
      await Promise.all([...firstGroundPacks(zoneId, position).map(id => view.preload([id]).then(() => done?.(packWork(id)))), bake, provideZoneGround(zoneId)]);
      const built = await createGround(view, {
        ships: createShipModels(sceneContext, "WORLD"),
        surge: () => surge,
        exterior: (camera: Camera, dt: number, serverNow: number) => {
          if (ship) space.drawCabin(ship, camera, dt, serverNow);
        },
        stage: (dt: number, serverNow: number) => !!ship && space.drawArcade(ship, hud.arcadeShow(), dt, serverNow),
        bake, zoneId, arrivalPosition: position,
      });
      done?.(GROUND_WORK.build);
      await view.menu.prewarm(prewarmFixtures());
      done?.(GROUND_WORK.prewarm);
      ground = built;
      groundScene = createGroundScene({
        view: built, hud, replica, settings, mouselook, keys, canvas, layer,
        map: maps,
        send, now,
        paused: settling,
        offline,
        leaving: () => transferring || applying,
        character: () => character,
        sit: spot => emotes.sit(spot),
      }, () => sceneId === "INTERIOR" ? "INTERIOR" : "ZONE");
      groundScene.prefetchDecor(decorPrefetch);
      return built;
    })();
    const loading = groundLoad;
    const built = await loading.catch(error => {
      if (groundLoad === loading) groundLoad = null;
      throw error;
    });
    if (!first && !built.hasZone(zoneId)) {
      await blackout;
      built.leaveZones(zoneId);
      await view.preload(groundPacks(zoneId, position));
      await built.loadZone(zoneId, position);
    } else if (!first) await built.loadZone(zoneId, position);
    if (!first) done?.();
    return built;
  }
  /**
 * One of every actor the game can show, so no rig, model or weapon mount is first built mid-play: a player per weapon
 * type (in the default suit colours, holding a weapon of that type), every NPC and every enemy.
 */
  function prewarmFixtures() {
    // A type whose only weapons are dev content (the lightning gun before its quest) still has an actor to warm.
    const weapons = [...Object.values(CONTENT.items), ...CONTENT.dev.items.map(id => CONTENT.items[id]!)].filter((item) => item.kind === "WEAPON");
    const players = Object.values(CONTENT.weaponTypes).map((type, i) => {
      const weapon = weapons.find((item) => item.type === type.id)!;
      return Object.assign(fixture(`prewarm:player-${i}`, "PLAYER"), {
        colours: DEFAULT_COLOURS,
        weapon: { itemId: weapon.id, typeId: type.id },
      });
    });
    const npcs = Object.keys(CONTENT.npcs).map((id) => Object.assign(fixture(`prewarm:npc-${id}`, "NPC"), { npcId: id }));
    const enemies = Object.keys(CONTENT.enemies).map((id) => Object.assign(fixture(`prewarm:enemy-${id}`, "ENEMY"), { enemyId: id }));
    return [...players, ...npcs, ...enemies];
  }

  function sceneOf(id: SceneId): Scene {
    if (id === "HELM") return space;
    if (!groundScene) throw new Error("The ground scene is not loaded");
    return groundScene;
  }

  /** Mounts `next` with `snapshot`, unmounting the scene before it when it changes. */
  function mount(next: SceneId, snapshot: SessionReady, continuing = false) {
    maps.setCharacter(snapshot.player.id);
    social.setCharacter(snapshot.player.id);
    space.setCharacter(snapshot.player.id);
    if (current && sceneId !== next) current.exit();
    if (next === "INTERIOR" || sceneId === "INTERIOR") space.cabin(next === "INTERIOR" ? snapshot : null);
    const changed = sceneId !== next;
    if (changed && (sceneId === "HELM" || next === "HELM")) clearKeys();
    sceneId = next;
    touch.scene(next);
    current = sceneOf(next);
    current.enter(snapshot, continuing);
    if (next !== "ZONE") giveBackZones();
    maps.present(next === "ZONE");
    if (next === "ZONE") {
      lastGroundZone = snapshot.frameId;
      maps.setZone(lastGroundZone);
    }
    starMapButton.disabled = next === "ZONE" && !SOL.stations.some(station => station.zone === snapshot.frameId);
    refreshVisit();
    party.closeMenu();
    party.refresh();
    hudRoot.dataset.scene = shell.dataset.scene = next;
    layer.dataset.scene = next;
    hud.show(next);
    refreshKeyHints(buttons);
    if (!continuing) closeMaps();
    if (changed) for (const listener of sceneListeners) listener(next);
  }

  /** A snapshot: load what its scene draws, then mount it and replay what arrived meanwhile. */
  async function apply(snapshot: SessionReady, continuing = false) {
    const generation = ++sceneGeneration;
    applying = true;
    if (!continuing) {
      // Loading may replace the outgoing scene's residents; keep them intact through the fade.
      if (!await blackout || snapshot !== session || resettingGraphics || generation !== sceneGeneration) return;
      // The helm and the cabin draw no zone: its rooms and bake go before their residents load, so the two never stand together.
      if (snapshot.scene !== "ZONE") giveBackZones();
      const groundTarget = snapshot.scene === "ZONE" ? snapshot.zone!.zoneId : snapshot.scene === "INTERIOR" && !ground ? WORLD_ID : null;
      const groundPosition = snapshot.scene === "ZONE" ? snapshot.player.motion.position : undefined;
      const completed = transition.tasks((groundTarget ? groundWork(groundTarget, groundPosition) : 0)
        + (snapshot.scene === "HELM" ? 3 : snapshot.scene === "INTERIOR" ? 4 : 0));
      if (groundTarget) await loadGround(groundTarget, groundPosition, completed);
      // First entry loads the helm/cabin residents behind the cover; a regional handoff already has them.
      if (snapshot.scene !== "ZONE") {
        const residents: Promise<unknown>[] = [
          view.renderer.loadExterior().then(() => space.prepare()),
          view.preload([...SHIP_PACKS, ...SPACE_PACKS]),
          view.renderer.texturesReady(),
        ];
        if (snapshot.scene === "INTERIOR") residents.push(ground!.loadCabin(snapshot.space?.interior ?? null));
        await Promise.all(residents.map(task => task.then(() => completed())));
      }
    }
    if (snapshot !== session || resettingGraphics || generation !== sceneGeneration) return;
    if (!continuing && snapshot.scene === "ZONE") ground!.lightZone(snapshot.zone!.zoneId);
    ship = snapshot.space?.state ? { position: snapshot.space.state.state.position, orientation: snapshot.space.state.state.orientation, velocity: snapshot.space.state.state.velocity } : null;
    cabinRide = snapshot.space?.state.flightPath ?? null;
    drawnCabin = null;
    if (snapshot.scene !== "HELM") replica.reset(snapshot.player);
    else replica.clear();
    const mounted = drawnFrames;
    mount(snapshot.scene, snapshot, continuing);
    if (snapshot.scene === "INTERIOR") ground?.setShip(ship && { ...ship, name: snapshot.player.name });
    if (snapshot.zone) {
      maps.setZone(snapshot.zone.zoneId);
      maps.pads(snapshot.zone.character.padIds);
      maps.discoveries(snapshot.zone.character.discoveries);
    }
    hud.message("session_ready", snapshot);
    release();
    if (!await afterSettled(readiness, () => !resettingGraphics && !transferring && !placing && generation === sceneGeneration)) return;
    if (!continuing && !await drawnAfter(mounted, () => resettingGraphics || transferring || placing !== null || generation !== sceneGeneration)) return;
    void view.renderer.texturesReady("refine").catch(error => console.error("Earth refinement failed", error));
    if (snapshot.scene === "ZONE") ground?.streamZone();
    // The cues decode only now, behind nothing the player waits on (audio.ts `arrived`); their bytes came in the gaps.
    view.audio.arrived();
    void pruneStore();
    // The transporter shows them arriving (a beam down, or a beam up landing on the cabin's pad), as the flash ebbs. A
    // new captain in a zone with a start point simply stands there.
    const startsStanding = arriving === "NEW" && !!CONTENT.zones[snapshot.zone?.zoneId ?? ""]?.start;
    if ((arriving === "BEAM" || arriving === "RECALL" || arriving === "NEW") && !startsStanding && snapshot.scene !== "HELM" && ground) {
      ground.beamed(snapshot.player.id, false);
      ground.arrive(snapshot.player.id);
    }
    arriving = null;
    // The black lifts on a figure already unformed in the transporter's light, never on the whole one.
    if (!continuing) reveal();
    shell.hidden = false;
    host.entered();
    const params = new URLSearchParams(location.search);
    // The dev panels load only for a dev server opened with ?dev or ?sandbox. Not a static import, and only here behind
    // the define: a release bundle drops the panels and their CSS whole.
    if ((typeof __FRONTIER_DEV__ === "undefined" || __FRONTIER_DEV__) && snapshot.dev && !devDispose && (params.has("dev") || params.has("sandbox")))
      mountDevPanels((await import("../dev")).mountDev);
    window.frontierSessions = (window.frontierSessions ?? 0) + 1;
    window.frontierReady = true;
    recoveredScene?.resolve();
    recoveredScene = null;
    canvas.focus();
  }
  /** The scene is mounted: what arrived meanwhile (the new frame's entities among it) goes to it, in order. */
  function release() {
    applying = false;
    const waiting = held;
    held = [];
    for (const event of waiting) {
      if (applying || transferring) held.push(event);
      else reported(() => dispatch(event));
    }
  }

  function mountDevPanels(mount: typeof mountDev) {
    // Another session's apply may have mounted them while the module loaded.
    if (devDispose) return;
    let next = 0;
    const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
    devRequests = pending;
    devDispose = mount({
      root: devRoot,
      // The HUD layout docks the player frame's column into its grid, outside the HUD root.
      frames: document.querySelector<HTMLElement>(".top-left")!,
      request(op, args = {}) {
        const id = ++next;
        const { promise, resolve, reject } = Promise.withResolvers<unknown>();
        pending.set(id, { resolve, reject });
        if (!send("dev", { id, op, args })) {
          pending.delete(id);
          reject(new Error("OFFLINE"));
        }
        return promise;
      },
      scene: () => sceneId,
      onScene(listener) {
        sceneListeners.add(listener);
        return () => sceneListeners.delete(listener);
      },
      game: {
        ground: () => ground,
        trace: on => groundScene?.devTrace(on) ?? [],
        travel: () => ({
          selfId: session?.player.id ?? null, shipId: session?.space?.ship.id ?? null,
          flightPath: cabinRide, scene: sceneId, at: drawnCabinAt,
          state: sceneId === "INTERIOR" && drawnCabin ? {
            position: [...drawnCabin.position], orientation: [...drawnCabin.orientation], velocity: [...drawnCabin.velocity],
          } : null,
        }),
        markers: () => hud.markers(),
        selfId: () => replica.selfId,
        send: (op, d) => !!send(op, d),
      },
    });
  }
  let devRequests: Map<number, { resolve(value: unknown): void; reject(error: Error): void }> | null = null;

  /**
   * A place threw while it loaded: a file this build's server no longer has, or a defect. What this page holds is no
   * longer known good, and signing in again on it would load the same place into the same state, so only a reload goes on.
   */
  function loadFailed(what: string, error: unknown) {
    console.error(what, error);
    // Capture hook: the cause a driven page reports.
    window.frontierSceneError = error instanceof Error ? error.message : String(error);
    end(GAME_DOOR.COULDNT_LOAD, true);
  }

  /** The session is over (logout, replaced, expired): back to the front door. */
  function end(message: string, reloadRequired = false) {
    // The title needs the cursor; the mode itself is the player's.
    mouselook.suspend(true);
    endings++;
    sceneGeneration++;
    transition.reset();
    blackout = Promise.resolve(true);
    notices.clear();
    notices.pause(false);
    recoveredScene?.resolve();
    recoveredScene = null;
    setCover("recording", false);
    screenshotPending = false;
    // A session worth keeping: ask the browser to keep the downloaded assets (engine/assets.ts).
    persistStore();
    connection.close();
    online = false;
    reconnecting = resumes = false;
    current?.exit();
    space.cabin(null);
    // The front door lights its own frame: no zone's, cabin's or exterior's light field, probes or bake stays on it
    // (they turned the creation person into a room-lit silhouette). Every scene relights on entry.
    view.renderer.placeProbes([], 0);
    lastGroundZone = null;
    space.resetMap();
    maps.present(false);
    maps.setCharacter(null);
    current = null;
    sceneId = null;
    touch.scene(null);
    session = null;
    helmAhead = null;
    pendingBeam = 0;
    undoBeam();
    emotes.reset();
    shipDisabled = false;
    cabinRide = null;
    drawnCabin = null;
    ship = null;
    applying = false;
    transferring = false;
    continuingRegion = false;
    arriving = null;
    placing = null;
    held = [];
    replica.clear();
    chat.clear();
    party.clear();
    social.setCharacter(null);
    menu.visit(null);
    devDispose?.();
    devDispose = null;
    menu.toggle(false);
    toggleMap(false);
    host.closeSettings();
    shell.hidden = true;
    hud.show(null);
    tutorial.reset();
    host.signedOut(message, reloadRequired);
  }

  // ---- messages ----
  function receive(event: ServerEvent) {
    if (reconnecting && event.op === "session_ready") {
      reconnecting = false;
      chat.system(GAME_CHAT.RECONNECTED);
    }
    if (resettingGraphics && event.op !== "disconnect") {
      if (event.op === "session_ready") online = true;
      return;
    }
    // Audio first, so its trace stamps the event as it arrives and it sees the world as it stood before.
    view.audio.event(event.op, event.d, { selfId: replica.selfId, entities: replica.entities, character, pressedQuest: id => hud.pressedQuest(id), pressedLoot: () => hud.pressedLoot(), pressedUse: () => hud.pressedUse() });
    tutorial.message(event.op, event.d);
    if (event.op === "session_ready") {
      character = event.d.zone?.character ?? null;
      surge = event.d.zone?.combat.meters.SURGE?.value ?? 0;
    }
    if (event.op === "character") character = event.d;
    if (event.op === "character_update" && character) {
      // First discoveries have their own celebration; known places stay silent.
      const zone = session?.zone && CONTENT.zones[session.zone.zoneId], before = new Set(character.discoveries);
      if (zone && event.d.discoveries) for (const area of zone.areas) if (event.d.discoveries.includes(area.id) && !before.has(area.id)) {
        notices.discovery(area.name, () => view.audio.cue("discovery", { why: area.id }));
      }
      if (event.d.quests) for (const update of objectiveUpdates(character.quests, event.d.quests))
        notices.objective(update);
      character = { ...character, ...event.d };
    }
    // A new session can change who this captain is and where: the party frames follow.
    if (event.op === "character") party.refresh();
    if (event.op === "combat" && event.d.meters !== undefined) surge = event.d.meters.SURGE?.value ?? 0;
    if (event.op === "combat" && event.d.defeated) prepareRecovery();
    switch (event.op) {
      case "session_ready": {
        const sameFrame = current !== null && sceneId === event.d.scene && session?.frameId === event.d.frameId;
        const continuing = sameFrame && (continuingRegion && session?.space?.ship.id === event.d.space?.ship.id
          || (online || resumes) && !transferring && !placing && !transition.blocking);
        if (!continuing && !transition.covered && !beamHold) blackout = cover();
        continuingRegion = resumes = false;
        session = event.d;
        helmAhead = null;
        pendingBeam = 0;
        undoBeam();
        emotes.reset();
        if (event.d.space) view.prepareCabin(event.d.space.interior);
        shipDisabled = event.d.space?.state.derelict != null;
        cabinRide = event.d.space?.state.flightPath ?? null;
        drawnCabin = null;
        ship = event.d.space ? { position: event.d.space.state.state.position, orientation: event.d.space.state.state.orientation, velocity: event.d.space.state.state.velocity } : null;
        placing = null;
        online = true;
        transferring = false;
        refreshVisit();
        party.closeMenu();
        party.tradeInvite(null);
        notices.clear();
        held = [];
        applyingTask = apply(event.d, continuing);
        const generation = sceneGeneration;
        void applyingTask.catch(error => {
          if (resettingGraphics || generation !== sceneGeneration) return;
          if (recoveredScene) {
            recoveredScene.reject(error);
            recoveredScene = null;
            return;
          }
          loadFailed("Scene loading failed", error);
        });
        return;
      }
      case "shard_changed": {
        // A reconnection logs back in to the shard the character stayed on: no transfer. Its snapshot says whether the place changed.
        if (resumes && event.d.arrival.kind === "LOGIN") return;
        transferring = true;
        pendingBeam = 0;
        emotes.reset();
        menu.visit(null);
        party.closeMenu();
        party.tradeInvite(null);
        // Capture hook: the next shard's scene has not drawn yet.
        window.frontierReady = false;
        const self = replica.selfId;
        arriving = event.d.arrival.kind;
        if (self && event.d.to.kind === "ZONE" && event.d.arrival.kind === "BEAM") {
          rememberDestination(self, { kind: "PAD", zoneId: event.d.to.id, id: event.d.arrival.padId });
        }
        continuingRegion = event.d.arrival.kind === "REGION" && current !== null && !placing
          && session?.space?.ship.id === event.d.arrival.shipId
          && (sceneId === "HELM" && event.d.arrival.helm || sceneId === "INTERIOR" && !event.d.arrival.helm);
        // Transport changes the visible place; regional authority changes keep the live view uncovered. A captain on
        // foot is seen going first: the black comes down as the transporter takes them (beats.ts TRANSPORT).
        const beamedOut = !continuingRegion && !!self && !!ground && sceneId !== "HELM";
        // A beam pressed for is already under way: it is not started again, and the black lands as it ends.
        const begun = beaming?.at;
        if (beamedOut && begun === undefined) ground!.beamed(self!, true);
        else if (!beamedOut) undoBeam();
        beaming = null;
        blackout = continuingRegion ? Promise.resolve(true) : beamedOut ? coverAfterBeam(begun) : cover();
        hud.message(event.op, event.d);
        space.message(event.op, event.d);
        return;
      }
    }
    if (applying || transferring) {
      held.push(event);
      return;
    }
    dispatch(event);
  }

  /**
   * The helm taken or left, shown on the press (command `seq`): the cabin or the helm is switched to where the shard
   * will put the captain (takeHelm, leaveHelm), without waiting for its `player_placed`, which then lands over it. A
   * refusal switches back (`undo`) with the shard's words. A switch the client cannot judge to be allowed is not
   * made; one to a cabin not yet loaded begins its cover and load here and now (placeBehindCover).
   */
  function placeAhead(op: "helm_take" | "helm_leave", seq: number) {
    const here = session, space = here?.space;
    if (!here || !space || applying || transferring || helmAhead) return;
    // A refusal of a switch not made still says why, when its answer comes.
    helmAhead = { seq, undo: null, warned: false };
    const aboard = sceneId === "INTERIOR" && !!groundScene && here.frameId === cabinFrame(space.ship.id);
    const cabin = cabinOf(space.interior);
    type Spot = { scene: "INTERIOR" | "HELM"; frameId: string; motion: Motion };
    let next: Spot, undo: Spot;
    if (op === "helm_take") {
      const refused = helmTakeRefusal({
        position: aboard ? groundScene!.motion.position : null, pilotId: space.state.pilotId, ownerId: space.ship.ownerId,
        captainId: here.player.id, cabin, side: "CLIENT",
      });
      if (refused === "HELM_TAKEN") {
        helmAhead.warned = true;
        hud.warn(REFUSALS.HELM_TAKEN, "HELM_TAKEN");
        return;
      }
      if (refused) return;
      next = { scene: "HELM", frameId: SPACE_FRAME, motion: motionAt([...space.state.state.position]) };
      undo = { scene: "INTERIOR", frameId: here.frameId, motion: structuredClone(groundScene!.motion) };
    } else {
      if (sceneId !== "HELM" || helmLeaveRefusal(space.state.pilotId, here.player.id)) return;
      next = { scene: "INTERIOR", frameId: cabinFrame(space.ship.id), motion: motionAt([...cabin.helm]) };
      undo = { scene: "HELM", frameId: SPACE_FRAME, motion: motionAt([...space.state.state.position]) };
    }
    const placedAt = (to: Spot, reason: string): ServerEvent => ({
      op: "player_placed", t: now(),
      d: {
        scene: to.scene, frameId: to.frameId, reason,
        entity: { ...here.player, motion: to.motion, asOf: now() },
        movement: { contextId: `ahead:${seq}`, entityId: here.player.id, frameId: to.frameId, motion: to.motion, asOf: now() },
      },
    });
    helmAhead.undo = placedAt(undo, op === "helm_take" ? "HELM_LEAVE" : "HELM_TAKE");
    dispatch(placedAt(next, op === "helm_take" ? "HELM_TAKE" : "HELM_LEAVE"));
  }
  function dispatch(event: ServerEvent, concealed = false) {
    switch (event.op) {
      case "player_placed": {
        const placed = event.d;
        if (!concealed && session) {
          const cameraOnly = placed.reason === "HELM_TAKE" || placed.reason === "HELM_LEAVE";
          // Taking or leaving the helm is a camera switch; only a cabin whose models are not resident loads behind the cover.
          if (cameraOnly) {
            const aboard = session.space;
            if (placed.scene === "HELM" || aboard && ground?.hasCabin(aboard.interior)) {
              dispatch(event, true);
              // Local lighting readiness becomes authoritative only after its first submitted frame.
              current?.frame(0, performance.now(), now());
              const generation = sceneGeneration;
              const isCurrent = () => online && !resettingGraphics && !transferring && !placing && generation === sceneGeneration && sceneId === placed.scene;
              if (view.renderer.settling) blackout = cover();
              applyingTask = afterSettled(readiness, isCurrent).then(clear => {
                if (clear) reveal();
              }).catch(error => {
                if (!isCurrent()) return;
                loadFailed("Scene lighting failed", error);
              });
              canvas.focus();
            } else placeBehindCover(event);
            return;
          }
          if (placed.reason === "RESPAWN" || placed.reason === "DEV" || placed.scene !== sceneId || placed.frameId !== session.frameId) {
            placeBehindCover(event);
            return;
          }
        }
        if (placed.scene !== "INTERIOR" || placed.frameId !== session?.frameId) hud.endBuilding();
        if (session) session = { ...session, scene: placed.scene, frameId: placed.frameId, player: placed.entity, movement: placed.movement };
        refreshVisit();
        party.closeMenu();
        if (placed.scene !== sceneId && session) {
          hud.message("player_placed", placed);
          if (placed.scene !== "HELM") replica.reset(placed.entity);
          mount(placed.scene, session);
          if (placed.scene === "INTERIOR") ground?.setShip(ship && { ...ship, name: session.player.name });
          return;
        }
        break;
      }
      case "chat_broadcast":
        chat.receive(event.d);
        break;
      case "command_result":
        chat.result(event.d);
        if (socialAcks.delete(event.d.ack)) {
          // The party says a request's answer in words naming whom it was for; the rest take the shared words.
          const refusal = event.d.status === "REJECTED" ? event.d.reason ?? "INVALID" : null;
          if (!party.result(event.d.ack, refusal) && refusal !== null) hud.warn(refusalText(refusal));
        }
        emotes.result(event.d.ack, event.d.status === "REJECTED");
        if (helmAhead?.seq === event.d.ack) {
          const { undo, warned } = helmAhead;
          helmAhead = null;
          if (event.d.status === "REJECTED") {
            const reason = event.d.reason ?? "INVALID";
            if (!warned) hud.warn(seatRefusal(reason), reason);
            if (undo) {
              if (applying) placeBehindCover(undo as Extract<ServerEvent, { op: "player_placed" }>);
              else dispatch(undo);
            }
          }
        }
        if (event.d.status === "REJECTED" && pendingBeam === event.d.ack) {
          pendingBeam = 0;
          if (beaming?.seq === event.d.ack) undoBeam();
          hud.warn(travelRefusal(event.d.reason));
        } else if (event.d.navigation && pendingBeam === event.d.ack) pendingBeam = 0;
        break;
      case "party_sync":
        party.sync(event.d);
        chat.partyChanged();
        social.refresh();
        break;
      case "trade_invite":
        party.tradeInvite(event.d.invitation);
        break;
      case "friends_sync":
        social.sync(event.d);
        party.friends(event.d);
        break;
      case "mutes_sync":
        party.mutes(event.d.muted);
        break;
      case "afk_state":
        // Away, the next key or click is the captain back at once.
        if (event.d.afk) presentAt = -Infinity;
        chat.system(!event.d.afk ? GAME_CHAT.AFK_OFF : event.d.message ? say(GAME_CHAT, "AFK_WITH", event.d.message) : GAME_CHAT.AFK_ON);
        break;
      case "party_declined":
        chat.system(say(GAME_CHAT, "DECLINED", event.d.name));
        break;
      case "party_vitals":
        party.vitals(event.d.id, event.d.vitals);
        break;
      case "dev_result": {
        const request = devRequests?.get(event.d.id);
        devRequests?.delete(event.d.id);
        if (request) event.d.ok ? request.resolve(event.d.result) : request.reject(new Error(event.d.error ?? "DEV_FAILED"));
        return;
      }
      case "character_update":
        if (event.d.padIds) maps.pads(event.d.padIds);
        // A ship's discoveries are its system's places, never this zone's rooms.
        if (event.d.discoveries && sceneId === "ZONE") maps.discoveries(event.d.discoveries);
        // Updated in place, as ship_state is: a new space object would read as a new session and reseed the space scene.
        if (event.d.discoveries && sceneId !== "ZONE" && session?.space) session.space.discovered = event.d.discoveries;
        break;
      case "ship_state": {
        const recovered = shipDisabled && event.d.derelict === null;
        if (recovered && !concealed) {
          placeBehindCover(event);
          return;
        }
        shipDisabled = event.d.derelict !== null;
        if (session?.space?.ship.id === event.d.shipId) session.space.state = event.d;
        cabinRide = event.d.flightPath;
        ship = { position: event.d.state.position, orientation: event.d.state.orientation, velocity: event.d.state.velocity };
        if (sceneId === "INTERIOR") ground?.setShip({ ...ship, name: session?.player.name ?? null });
        break;
      }
      case "ship_refit": {
        // A hull never touches the cabin: the new hull shows where it is drawn, with no cover.
        const refit = event.d, space = session?.space;
        if (space?.ship.id === refit.shipId) {
          space.ship = { ...space.ship, hull: refit.hull };
          space.interior = refit.interior;
        }
        refreshVisit();
        break;
      }
      case "quest_completed": {
        notices.questComplete(event.d.questId);
        break;
      }
      case "level_up":
        // The world's own burst is shown to everyone near; the headline is the captain's (at the helm too, where the
        // replica holds no self).
        if (event.d.sourceId === session?.player.id) notices.levelUp(event.d.level, LEVEL_UP.peak * 1000);
        break;
    }
    hud.message(event.op, event.d);
    // Cabin occupants and the public system exterior keep independent replication namespaces.
    if (sceneId === "INTERIOR") space.message(event.op, event.d);
    if (current?.message(event.op, event.d)) return;
  }

  // ---- keys ----
  /** What keys and buttons still do with only the connection lost: walking, flying, windows, maps, targeting, Mouselook and photos. */
  const OFFLINE_ACTIONS: Partial<Record<Action, true>> = {
    moveForward: true, moveBack: true, turnLeft: true, turnRight: true, strafeLeft: true, strafeRight: true, jump: true, autorun: true, walk: true,
    flightThrottleUp: true, flightThrottleDown: true, flightPitchUp: true, flightPitchDown: true, flightYawLeft: true, flightYawRight: true,
    flightRollLeft: true, flightRollRight: true,
    character: true, ship: true, bag: true, questLog: true, progress: true, map: true, social: true, targetNext: true, targetSelf: true,
    targetParty1: true, targetParty2: true, targetParty3: true, targetParty4: true, mouselook: true, screenshot: true,
  };
  const menuRouting = {
    toggle(action: MenuAction) {
      switch (action) {
        case "social": social.toggle(); break;
        case "map":
          if (!mapPanel.hidden || space.starMapOpen) closeMaps();
          else if (sceneId === "ZONE") toggleMap(true);
          else switchToStarMap();
          break;
        default: hud.toggle(action === "bag" ? "bags" : action);
      }
    },
  };
  /** Whether something needs the cursor: a window, the map, a dialog, settings, build mode, a defeat or a disabled ship. */
  function cursorNeeded(): boolean {
    if (host.settingsOpen() || space.starMapOpen || shipDisabled || (sceneId === "ZONE" && hud.immobile())) return true;
    for (const surface of document.querySelectorAll<HTMLElement>(CURSOR_SURFACES)) if (surface.checkVisibility()) return true;
    return false;
  }
  /** Mouselook gives way to what needs the cursor and takes the pointer back when it goes. A load or transfer changes nothing. */
  function syncMouselook() {
    if (!settling() && mouselook.engaged) mouselook.suspend(cursorNeeded());
  }
  /** Esc once typing and Mouselook have passed on it (input/escape.ts): back out of the newest open layer, else stop, else the System window. */
  function backOut() {
    if (escLayers.back()) return;
    if (hud.stopActivity() || space.clearTarget()) return;
    menu.toggle(true);
  }
  const keyScene = () => sceneId === "HELM" ? "FLIGHT" : sceneId === "INTERIOR" ? "CABIN" : "ZONE";
  /** The action each held key went down as: a key that changed the scene (F at the helm) is released as that action too. */
  const downAs = new Map<string, Action>();
  window.addEventListener("keydown", (event) => {
    if (!session) return;
    const action = actionFor(event.code, keyScene());
    if (!menuKeyAllowed(event)) return;
    if (event.target instanceof Element && event.target !== canvas) {
      if (event.target instanceof HTMLElement) event.target.blur();
      canvas.focus();
    }
    if (event.code === "Escape") {
      event.preventDefault();
      // The Esc that puts back a carried item or decor piece or ends Mouselook is that and nothing more; the next one is the game's.
      if (!event.repeat && !cancelCarry() && !hud.dropDecor() && !mouselook.escape()) backOut();
      return;
    }
    if (!action) return;
    // A bound key belongs to the game, never the browser's focused button or page navigation.
    event.preventDefault();
    // A cabinet played fullscreen takes every key but Esc and chat: the captain stands at it, every window waits.
    if (hud.arcadeOpen() && action !== "chat" && action !== "chatCommand") return;
    if (!online && !OFFLINE_ACTIONS[action]) {
      if (!event.repeat && offline()) hud.warn(CLIENT_REFUSALS.RECONNECTING);
      return;
    }
    keys.add(event.code);
    if (!event.repeat) downAs.set(event.code, action);
    route(action, true, event.repeat, event.shiftKey);
  });
  window.addEventListener("keyup", (event) => {
    if (!session) return;
    const action = actionFor(event.code, keyScene());
    const was = downAs.get(event.code);
    downAs.delete(event.code);
    // The game hears the release in the scene it lands in; the tutorial lets go of what was pressed.
    if (was && was !== action) tutorial.pressed(was, false);
    if (action) route(action, false, false, event.shiftKey);
  });
  /**
   * A touch control (input/touch.ts) pressed or let go: its action is held and routed as its key would be, under a code
   * of its own, so a key and a thumb never let go of each other's hold.
   */
  function touchPress(action: Action, down: boolean) {
    if (!session) return;
    if (down) {
      if (hud.arcadeOpen() && action !== "chat" && action !== "chatCommand") return;
      if (!online && !OFFLINE_ACTIONS[action]) {
        if (offline()) hud.warn(CLIENT_REFUSALS.RECONNECTING);
        return;
      }
      keys.add(touchCode(action));
    } else keys.delete(touchCode(action));
    route(action, down, false);
  }
  /** Lets go of every held key, and of what the touch controls hold with them. */
  function clearKeys() {
    keys.clear();
    touch.release();
  }
  // Consume pointer activation throughout the veil; keyboard movement resumes as soon as reveal begins.
  for (const type of ["pointerdown", "click", "dblclick"] as const) document.addEventListener(type, event => {
    if (!transition.covered) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  /** A bound action, to whoever takes it: the HUD on foot, then the scene, then the shell. */
  function route(action: Action, down: boolean, repeat: boolean, shift = false): boolean {
    if (down && inputBlocked() && !(offline() && OFFLINE_ACTIONS[action])) return true;
    if (!repeat) tutorial.pressed(action, down);
    if (routeMenu(action, down, repeat, menuRouting)) return true;
    // Held movement is sampled from keys; actions belong to the initial press, not OS key repeat.
    if (down && repeat) return true;
    if (action === "mouselook") {

      if (down && !repeat) {
        mouselook.toggle(() => escLayers.closeAll());
        syncMouselook();
      }
      return true;
    }
    if (action === "screenshot") {
      if (down && !repeat) screenshotPending = true;
      return true;
    }
    if (action === "targetSelf") {
      // At the helm, F1 targets the ship rather than the captain.
      if (down && !repeat && sceneId === "HELM") space.selectSelf();
      else if (down && !repeat && replica.selfId) hud.select(replica.selfId);
      return true;
    }
    // A defeat screen's own key: Respawn on foot, Tow home aboard a disabled ship (before the scene takes F).
    if (action === "interact" && down && hud.recover()) return true;
    const partySlot = /^targetParty([1-4])$/.exec(action);
    if (partySlot) {
      if (down && !repeat) party.select(Number(partySlot[1]) - 1);
      return true;
    }
    if (sceneId === "ZONE" && hud.action(action, down, shift)) return true;
    if (current?.action(action, down, repeat)) return true;
    // Aboard and at the helm the HUD answers its panels' keys.
    if (sceneId !== "ZONE" && hud.action(action, down, shift)) return true;
    if (!down || repeat) return action === "chat" || action === "chatCommand";
    switch (action) {
      case "chat":
        chat.focus();
        return true;
      case "chatCommand":
        chat.slash();
        return true;
      default:
        return false;
    }
  }
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || !event.target.closest("button")) return;
    view.audio.cue("ui_click", { why: "button" });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && session && online) {
      lastFrame = performance.now();
      send("state_request", {});
    }
  });

  return {
    start(progress) {
      notices.clear();
      notices.pause(true);
      if (progress) transition.handOver(progress);
      connection.open();
    },
    async useAnotherAccount() {
      // Account switching must stop the socket and any scene load before waiting for HTTP revocation.
      end("");
      const failure = await revoke();
      return failure && (failure === "REFUSED" ? GAME_CHAT.LOGOUT_REFUSED : GAME_CHAT.LOGOUT_UNREACHABLE);
    },
    report() {
      if (!session) return { session: null, connection: link };
      const onFoot = sceneId !== "HELM" ? groundScene : null;
      const targetId = onFoot ? hud.target() : null, target = targetId ? replica.entities.get(targetId) : undefined;
      const framed = onFoot?.camera ?? null, helm = sceneId === "HELM" ? space.view : null;
      let camera: FeedbackSession["camera"] = null;
      if (framed) {
        const { eye, target: at, fovY } = framed.pose, d = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]], length = Math.hypot(...d) || 1;
        camera = { eye: [...eye], forward: [d[0]! / length, d[1]! / length, d[2]! / length], yaw: framed.yaw, pitch: framed.pitch, fovY };
      } else if (helm) {
        const [x, y, z] = forwardOf(helm.rotation);
        camera = { eye: [...helm.eye], forward: [x!, y!, z!], yaw: null, pitch: null, fovY: null };
      }
      const position = onFoot ? onFoot.position : sceneId === "HELM" ? ship?.position : undefined;
      return {
        connection: link,
        session: {
          characterId: session.player.id, name: session.player.name, level: character?.level ?? session.player.level ?? null,
          shard: shardKey(session.shard), scene: sceneId ?? session.scene, frameId: session.frameId,
          room: sceneId === "ZONE" ? maps.room() : null,
          position: position ? [position[0], position[1], position[2]] : null,
          facing: onFoot ? onFoot.facing : null,
          camera,
          target: target ? { id: target.id, name: target.name, kind: target.kind, position: [...target.motion.position] } : null,
          partySize: Math.max(1, party.state.members.length),
        },
      };
    },
    prefetch(shard) {
      if (shard?.startsWith("SYSTEM:")) return view.prefetch([...SHIP_PACKS, ...SPACE_PACKS]);
      const zoneId = shard?.startsWith("ZONE:") ? shard.slice("ZONE:".length) : WORLD_ID;
      if (!prefetchedBake && !groundLoad) {
        prefetchedBake = { zoneId, bake: loadZoneLight(zoneId, "next", arrivalRooms(zoneId)) };
        // A failed prefetch is fetched again when the ground loads (`loadGround`).
        prefetchedBake.bake.catch(() => {});
      }
      view.prefetch(groundPacks(zoneId));
    },
    frame(time) {
      if (resettingGraphics || view.recovering) return true;
      if (!session || !current) return false;
      // The GPU holds all the frames it takes, so this frame's picture would be skipped and the canvas would keep the last
      // one: nothing moves, labels and markers included, until a frame can be drawn. The next one steps the whole gap.
      if (view.renderer.busy) return true;
      // The shard validates airtime against wall time: a long frame is simulated whole, up to a quarter second.
      const dt = Math.min(0.25, Math.max(0, (time - lastFrame) / 1000));
      lastFrame = time;
      const serverNow = now();
      syncMouselook();
      escLayers.watch();
      if (sceneId === "INTERIOR") {
        const pose = space.cabinPose(dt, serverNow);
        if (pose) {
          ship = pose;
          ground?.setShip({ ...ship, name: session?.player.name ?? null });
        }
      }
      drawnCabin = sceneId === "INTERIOR" ? ship : null;
      drawnCabinAt = serverNow;
      current.frame(dt, time, serverNow);
      drawnFrames++;
      // The ground scene draws the HUD on foot and aboard; at the helm its panels go on answering.
      cpuTimer.set("hud");
      if (sceneId === "HELM") hud.frame(time);
      if (screenshotPending) {
        screenshotPending = false;
        saveScreenshot(canvas, chat.system);
      }
      tutorial.frame(time);
      return true;
    },
  };
}

