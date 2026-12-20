// The opening tutorial on screen: the goal line (what to do now, in the HUD's stack over the footer), an arrow at the
// screen's edge toward where it is done while that is off screen, and the cues (beats.ts) of the one beat on screen, or
// between beats the goal's own, each in a group of its own. Keys stand where they act, beside a thing in the world as
// its nameplate stands over it, on the captain or the ship; rings on controls and pulses on markers the game already
// draws. Nothing takes input or covers the game; the player does the thing and the beat ends. Beats done, and how long
// each lesson and journey step has stood on screen, are kept per character in this browser; the tutorial ends with its
// final beat.
import "./tutorial.css";
import { arcadeGame } from "../../shared/arcade";
import { CONTENT, UNARMED_WEAPON, type CabinLayout } from "../../shared/content";
import { decorItem, placementsWithRole, placementWorld, type ShipInterior } from "../../shared/interior";
import { mainPad, padAt } from "../../shared/pads";
import { PAD_REACH, REACH } from "../../shared/reach";
import { combatRadius, facingTarget, inAbilityRange } from "../../shared/rules";
import { yawQuat, type CharacterView, type Entity, type ServerEvents, type Vec3 } from "../../shared/protocol";
import { isRecord } from "../../shared/protocol/envelope";
import { cabinOf, helmInReach } from "../../shared/space";
import { zoneGeometry } from "../../shared/world";
import { nearestCabinTarget } from "../cabin-target";
import { keyHint, UNBOUND, type Action } from "../input/bindings";
import { touchMode } from "../input/touch-mode";
import { h, screenRect, setData, setHidden, setStyle, setText } from "../hud/dom";
import { inReach } from "../hud/interaction";
import type { ObjectiveMarker } from "../hud/objectives";
import { markElement } from "../hud/marks";
import type { SceneId } from "../scenes/context";
import type { HelmReadout } from "../space";
import type { ViewCamera } from "../view/context";
import { clip, EDGE_INSET, edgeGuide, objectiveLift, type EdgeGuide } from "../view/markers";
import { FINAL_BEAT, isThing, touchCues, touchGoal, tutorialGoal, tutorialStep, type Anchor, type Beat, type ChipKey, type Cues, type Goal, type KeyCue, type MouseKind, type Place, type Thing, type TutorialView } from "./beats";

export interface TutorialHost {
  character(): CharacterView | null;
  selfId(): string | null;
  scene(): SceneId | null;
  zone(): string | null;
  aboardOwn(): boolean;
  /** The captain's feet on the ground or aboard. */
  position(): Readonly<Vec3>;
  /** The captain's facing, radians about +y (0 faces +z). */
  heading(): number;
  /** The server's clock as this client reckons it, ms: when an enemy's wind-up strikes. */
  serverNow(): number;
  /** An actor's rendered feet; false leaves `out` unchanged. */
  feet(id: string, out: Vec3): boolean;
  /** Where the game marks a thing (its nameplate's anchor, an interactable's face); false when it is not drawn here. */
  top(id: string, out: Vec3): boolean;
  entity(id: string): Entity | undefined;
  entities(): Iterable<Entity>;
  target(): string | null;
  inCombat(): boolean;
  helm(): HelmReadout | null;
  /** The objective gems the ground draws. */
  markers(): readonly ObjectiveMarker[];
  /** The own ship's rendered world position at the helm; false elsewhere. */
  ship(out: Vec3): boolean;
  /** A world point in viewport CSS px with the camera last drawn; false off screen or behind. */
  project(position: Readonly<Vec3>, out: { x: number; y: number }): boolean;
  /** The camera the last frame drew on foot or aboard; null at the helm, whose markers keep to the screen's edge. */
  camera(): ViewCamera | null;
  swapCamera(): boolean;
  /** Mouselook is on (steering or suspended): at the helm the mouse steers and W/S throttle, A/D roll. */
  mouselook(): boolean;
  /** What a cover does to the cues (visibility.ts tutorialCover): gone, held as drawn without judging, or none. */
  cover(): "HIDE" | "HOLD" | null;
}

export interface Tutorial {
  /** A bound action pressed or released, as the game routes it. */
  pressed(action: Action, down: boolean): void;
  /** Every server message; the tutorial reads the ship's layout from them. */
  message(op: string, d: unknown): void;
  /** Per animation frame. */
  frame(now: number): void;
  /** Session end: nothing is shown until the next character's state arrives. */
  reset(): void;
}

/** Beats done for one character, and the ms each lesson and journey step has stood on screen, kept in this browser. */
const storeKey = (characterId: string) => `frontier.tutorial.${characterId}`;
const OVER = "OVER";
/** The goal's own cues on screen, between beats, kept beside the beats' as one more group. */
const GOAL = "GOAL";
/** How often the beats are judged; cues follow their anchors every frame. */
const EVALUATE_MS = 120;
/**
 * One timing for every beat: one that lingers stays `linger` ms once done, alone. Cues and the goal line come and go
 * without animation. `patience`: the longest a lesson, or a step of the journey, stands on screen not followed (summed
 * over its showings and sessions), so a captain who leaves the tutorial's path is never left with it on screen. The
 * time stood is kept every `keep` ms of it, so a reload loses less than that.
 */
const TIMING = { linger: 5000, patience: 180_000, keep: 5000 } as const;
/** Where Mara's interact prompt can name her: the opening rings it within this reach. */
const MARA_REACH = REACH.talk.metres;
const LOOT_REACH = 15;
/** A drone this near is in sight down the Recovery Deck: the goal turns from the way there to the fight. */
const DRONE_REACH = 25;
/** Screen px per metre for the captain's sideways offsets, at interface scale 1. */
const SIDE_PX = 75;
/**
 * A cue beside a thing: the thing's half width as a share of its height on screen, and the gap from its side to the cue,
 * interface px. Within `room` interface px of the viewport's right edge, cues take the thing's left.
 */
const BESIDE = { width: 0.2, gap: 14, room: 220 } as const;
/** Radians within which the game's own edge chevron already points the goal's way, seen from the screen's centre: it pulses instead of a second arrow. */
const SAME_WAY = 0.35;

interface Kept { done: Set<string>; stood: Map<string, number> }
function load(characterId: string): Kept {
  const kept: Kept = { done: new Set(), stood: new Map() };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storeKey(characterId)) ?? "null");
    if (!isRecord(stored)) return kept;
    if (Array.isArray(stored.done)) for (const id of stored.done) if (typeof id === "string") kept.done.add(id);
    if (isRecord(stored.stood)) for (const [id, ms] of Object.entries(stored.stood))
      if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) kept.stood.set(id, ms);
  } catch { /* Unreadable: the tutorial starts over, and beats whose moment passed complete from the journey again. */ }
  return kept;
}
function save(characterId: string, { done, stood }: Kept) {
  // A blocked store costs only the memory: beats whose moment passed complete from the journey again.
  try { localStorage.setItem(storeKey(characterId), JSON.stringify({ done: [...done], stood: Object.fromEntries(stood) })); } catch { /* not kept */ }
}
const visible = (element: Element | null): element is HTMLElement => !!element && (element as HTMLElement).checkVisibility();
/** Each control's nearest list that scrolls it (null: none), found once: reading its ancestors' overflow restyles the page. */
const scrollers = new WeakMap<Element, Element | null>();
function scrollerOf(element: Element): Element | null {
  let found = scrollers.get(element);
  if (found !== undefined) return found;
  found = null;
  for (let parent = element.parentElement; parent && !found; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") found = parent;
  }
  scrollers.set(element, found);
  return found;
}
/** Not scrolled out of the nearest list that scrolls it. */
function scrolledIn(element: Element): boolean {
  const list = scrollerOf(element);
  if (!list) return true;
  const frame = screenRect(list), box = screenRect(element);
  return box.bottom > frame.top && box.top < frame.bottom;
}
/**
 * Under a window it is no part of: the bags' button with the character sheet open over the button row. A ring or cue
 * there would mark that window's face, not the control.
 */
function covered(element: HTMLElement): boolean {
  const box = screenRect(element), over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest("[data-window]");
  return !!over && !over.contains(element);
}
/** A HUD control on screen: drawn, in view in its list, and under no window. */
const inView = (element: Element | null): element is HTMLElement => visible(element) && scrolledIn(element) && !covered(element);
const shown = (selector: string) => visible(document.querySelector(selector));
/**
 * The control `selector` names, as it can be pointed at now: played by touch the menu buttons and a scene's own actions
 * wait in a menu (input/touch.ts), and while that is closed its opener stands for them.
 */
function control(selector: string): Element | null {
  const element = document.querySelector(selector);
  return element && !visible(element) && element.closest('[data-hud-slot="touch-menu"]') ? document.querySelector("#touch-menu-button") : element;
}
const distance2 = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** The interface scale as settings.ts sets it inline on the root: read without computing the page's style. */
const uiScale = () => parseFloat(document.documentElement.style.getPropertyValue("--ui-scale")) || 1;
/** A key cue's width, measured once at its scale and wording: placing it beside a thing then lays nothing out. */
const cueWidths = new WeakMap<HTMLElement, { scale: number; text: string; width: number }>();
function cueWidth(cue: HTMLElement, scale: number): number {
  const text = cue.textContent ?? "", known = cueWidths.get(cue);
  if (known && known.scale === scale && known.text === text) return known.width;
  setHidden(cue, false);
  const width = cue.offsetWidth;
  if (width > 0) cueWidths.set(cue, { scale, text, width });
  return width;
}

/** A mouse button lit, inset from the casing and the seam so two lit at once still read as two buttons; and the drag's arrow under the mouse. */
const LEFT = '<path class="lit" d="M-18 -10 L-18 -15 Q-18 -28 -5 -28 L-5 -10 Z"/>', RIGHT = '<path class="lit" d="M18 -10 L18 -15 Q18 -28 5 -28 L5 -10 Z"/>';
const DRAG = '<path class="drag" d="M-42 20 L42 20 M32 12 L42 20 L32 28 M-32 12 L-42 20 L-32 28"/>';
/** A gesture's glyph: a mouse with its button or wheel lit, or a finger's own (one tapping, held, dragging; two pinching) with no mouse round it. */
export const MOUSE_PATHS: Record<MouseKind, string> = {
  left: LEFT, right: RIGHT, both: LEFT + RIGHT,
  wheel: '<rect class="lit" x="-4" y="-24" width="8" height="14" rx="4"/><path class="lit" d="M0 -46 L-7 -37 L7 -37 Z M0 14 L-7 5 L7 5 Z"/>',
  "left-drag": LEFT + DRAG,
  "right-drag": RIGHT + DRAG,
  tap: '<circle class="body" cx="0" cy="-4" r="15"/><circle class="drag" cx="0" cy="-4" r="26"/>',
  hold: '<circle class="body" cx="0" cy="-4" r="15"/><path class="drag" d="M0 -31 A27 27 0 1 1 -27 -4"/>',
  drag: '<circle class="body" cx="0" cy="-10" r="15"/>' + DRAG,
  pinch: '<circle class="body" cx="-26" cy="-4" r="13"/><circle class="body" cx="26" cy="-4" r="13"/><path class="drag" d="M-7 -4 L7 -4 M1 -10 L7 -4 L1 2 M-1 -10 L-7 -4 L-1 2"/>',
};
const FINGERS: ReadonlySet<MouseKind> = new Set(["tap", "hold", "drag", "pinch"]);
/** Whether `kind` is a finger's gesture, drawn with no mouse round it. */
export const fingerGesture = (kind: MouseKind) => FINGERS.has(kind);
export const mouseSvg = (kind: MouseKind) => `<svg viewBox="-46 -48 92 82">${FINGERS.has(kind) ? ""
  : '<rect class="body" x="-22" y="-32" width="44" height="64" rx="22"/><path class="seam" d="M-22 -6 L22 -6 M0 -32 L0 -6"/>'}${MOUSE_PATHS[kind]}</svg>`;
/**
 * A beat on screen (or the goal's cues, `GOAL`): when it came up and when it was first seen done (0: not yet), and its
 * cues, drawn in two groups by depth: pulses on world markers under those markers; keys and rings over everything.
 */
interface Showing {
  id: string;
  shownAt: number;
  doneAt: number;
  group: HTMLElement | null;
  under: HTMLElement | null;
  key: string;
  cues: Cues;
  keys: HTMLElement[];
  rings: HTMLElement[];
  pulses: HTMLElement[];
  /** Controls these cues have brought into view once already. */
  scrolled: Set<string>;
}
/** A pulse on something in the world (a thing, the pad, a nameplate's mark, a helm marker): it stands under the game's own markers. */
const inWorld = (pulse: Anchor | { selector: string }) => !("selector" in pulse) || /^\.(nameplate|sh-marker)\b/.test(pulse.selector);
/** A room placed beyond the helm: the ship editor's lesson is placing one, whichever it is. */
const beyondHelm = (interior: ShipInterior) => interior.rooms.some(room => room.placement && CONTENT.rooms[room.design]?.role !== "HELM");
export function createTutorial(host: TutorialHost): Tutorial {
  const layer = h("div.tutorial-layer", { hidden: true });
  /** Pulses on world markers: under the nameplates and markers they ring (#world-markers, the helm's .sh-markers). */
  const under = h("div.tutorial-layer.tutorial-under", { hidden: true });
  const pointer = h("i", null, markElement("pointer"));
  const arrow = h("div.tutorial-arrow", { hidden: true }, pointer);
  /** The game's own edge chevron pointing the goal's way, made louder. */
  const arrowPulse = h("div.tutorial-pulse", { hidden: true });
  layer.append(arrow);
  under.append(arrowPulse);
  const worldMarkers = document.getElementById("world-markers");
  if (worldMarkers) worldMarkers.before(under);
  else document.body.prepend(under);
  // The HUD layout takes the goal line into its stack over the footer (hud/layout.ts).
  const goalKeys = h("span.caps"), goalText = h("span", { "data-hug-lines": "" });
  const goalLine = h("div.tutorial-goal", { hidden: true }, goalKeys, goalText);
  document.body.append(layer, goalLine);

  let characterId: string | null = null;
  let done = new Set<string>();
  /** Beats on screen, and the goal's cues, by id. */
  const screen = new Map<string, Showing>();
  /**
   * The beat on screen, taught or lingering done: what its keys pressed count from. A beat lingering keeps its count,
   * since one done by a press would otherwise be undone at once and leave.
   */
  let shownId: string | null = null;
  let goal: Goal | null = null;
  /** The goal line as drawn (its keys and words), so it is rebuilt and flashed only when it changes. */
  let goalKey = "";
  /** A cover hid the cues: they stay hidden through any hold until the game is uncovered and judged afresh. */
  let hidden = true;
  /** The character the beats were last judged on: a different one is judged at once, not at the next interval. */
  let judged: CharacterView | null = null;
  let evaluatedAt = -Infinity;
  /** When the beats were last judged, for the time each beat and journey step stands on screen (`stood`, ms by id). */
  let lookedAt = 0;
  let stood = new Map<string, number>();
  const pressed = new Set<Action>();
  /** Bound actions down now: a cap drawn for one starts lit. */
  const held = new Set<Action>();
  let roomPlaced: boolean | null = null;
  /** The cabin the captain is aboard (its helm, for the helm's reach and the way to it); null off any ship. */
  let cabin: CabinLayout | null = null;
  /** That cabin's rooms and pieces (its arcade cabinet); null off any ship. */
  let interior: ShipInterior | null = null;
  /** Today's tries left at the arcade, as its game last answered; null until it has. */
  let arcadeTries: number | null = null;
  /** The arcade's game has been open this session (`arcadePlayed`), and its wheel turned (`arcadeSpun`). */
  let arcadePlayed = false, arcadeSpun = false;
  const point = { x: 0, y: 0 }, foot = { x: 0, y: 0 }, world: Vec3 = [0, 0, 0], projected: Vec3 = [0, 0, 0], here: Vec3 = [0, 0, 0];
  const spot: EdgeGuide = { x: 0, y: 0, angle: 0, dx: 0, dy: 0 };
  /**
   * On Strays, the drone whose lunge first wound up at the captain (and whether the captain has been seen in its fight
   * since), until it is down or the fight is over (`lungeOver`).
   */
  let lunger: { id: string; fought: boolean } | null = null;
  let lungeOver = false;
  /** A take from a body or a loot window landed in the bags on Strays (`item_received` from LOOT): the loot lesson is learned. */
  let looted = false;

  /** The wheel has no release: its cue stays lit this long after the last notch. */
  let wheelLit = 0;
  /** Every cue (keycap, mouse) and goal-line key matching `selector`, lit or not: the press shows on what taught it. */
  function light(selector: string, on: boolean) {
    for (const element of document.querySelectorAll(`:is(.tutorial-layer, .tutorial-goal) ${selector}`)) element.toggleAttribute("data-held", on);
  }
  // Esc is no bound action, and the mouse's buttons and wheel none either: they light from the page's own events.
  const MOUSE_BUTTON: Record<number, string> = { 0: '[data-mouse="left-drag"]', 2: '[data-mouse="right-drag"]' };
  for (const [type, on] of [["keydown", true], ["keyup", false]] as const) {
    window.addEventListener(type, event => { if (event.key === "Escape" && !event.repeat) light('kbd[data-literal="Esc"]', on); }, true);
  }
  // A finger on the view lights the finger's own glyph: one is a drag, two or more a pinch. The stick and the pad light
  // their rings' controls themselves.
  const viewFingers = new Set<number>();
  const lightFingers = () => {
    light('.tutorial-mouse[data-mouse="drag"]', viewFingers.size === 1);
    light('.tutorial-mouse[data-mouse="pinch"]', viewFingers.size > 1);
  };
  // A window that loses focus hears no releases: nothing it held stays lit.
  const releaseAll = () => { held.clear(); light("kbd[data-action]", false); viewFingers.clear(); lightFingers(); };
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", releaseAll);
  const pointerPress = (event: PointerEvent, on: boolean) => {
    if (event.pointerType !== "touch") {
      const button = MOUSE_BUTTON[event.button];
      if (button) light(`.tutorial-mouse${button}`, on);
      return;
    }
    if (on && event.target instanceof HTMLCanvasElement) viewFingers.add(event.pointerId);
    else if (on || !viewFingers.delete(event.pointerId)) return;
    lightFingers();
  };
  window.addEventListener("pointerdown", event => pointerPress(event, true), true);
  window.addEventListener("pointerup", event => pointerPress(event, false), true);
  window.addEventListener("pointercancel", event => pointerPress(event, false), true);
  window.addEventListener("wheel", () => {
    light('.tutorial-mouse[data-mouse="wheel"]', true);
    clearTimeout(wheelLit);
    wheelLit = window.setTimeout(() => light('.tutorial-mouse[data-mouse="wheel"]', false), 180);
  }, { capture: true, passive: true });
  /** A key as a cap: its live binding, lit while held; or a push of the touch stick, by its way. */
  function chip(key: ChipKey): HTMLElement {
    if (typeof key === "string") return h("kbd", { "data-action": key, "data-held": held.has(key) ? "" : null }, keyHint(key) === UNBOUND ? "Unbound" : keyHint(key));
    return "stick" in key ? h("kbd.tutorial-stick", null, key.stick) : h("kbd", { "data-literal": key.text }, key.text);
  }

  function complete(id: string) {
    done.add(id);
    if (id === FINAL_BEAT) done.add(OVER);
    if (characterId) save(characterId, { done, stood });
  }
  /** A beat leaves the screen: its cues go at once. */
  function remove(showing: Showing) {
    screen.delete(showing.id);
    showing.group?.remove();
    showing.under?.remove();
  }
  /**
   * The goal line as the moment wants it. A goal with a place goes once the captain is within its reach (`arrived`),
   * judged every frame by the same rule as the game's own prompt there, which (or, as it opens, its window) takes over.
   */
  function drawLine() {
    const want = goal?.text && !arrived(goal.where) ? JSON.stringify([goal.keys ?? [], goal.text]) : "";
    if (want === goalKey) return;
    goalKey = want;
    setHidden(goalLine, !want);
    if (!want || !goal?.text) return;
    goalKeys.replaceChildren(...(goal.keys ?? []).map(chip));
    setText(goalText, goal.text);
  }
  function clear() {
    for (const showing of [...screen.values()]) remove(showing);
    goal = null;
    goalKey = "";
    setHidden(goalLine, true);
    setHidden(arrow, true);
    setHidden(arrowPulse, true);
    setHidden(layer, true);
    setHidden(under, true);
  }
  function entry(id: string, now: number): Showing {
    let showing = screen.get(id);
    if (!showing) screen.set(id, showing = { id, shownAt: now, doneAt: 0, group: null, under: null, key: "", cues: {}, keys: [], rings: [], pulses: [], scrolled: new Set() });
    return showing;
  }
  /** A beat done still has its linger on screen, from when it was first seen done. */
  function stays(beat: Beat, now: number): boolean {
    const showing = entry(beat.id, now);
    showing.doneAt ||= now;
    return !!beat.linger && now - showing.doneAt < TIMING.linger;
  }

  /** The entity an anchor names, or null. */
  function anchorEntity(anchor: Anchor | Place): Entity | null {
    if (!isThing(anchor)) return null;
    if (anchor.at === "target") { const id = host.target(); return id ? host.entity(id) ?? null : null; }
    const at = host.position();
    let best: Entity | null = null, bestDistance = Infinity;
    for (const entity of host.entities()) {
      const match = anchor.at === "npc" ? entity.npcId === anchor.id : anchor.at === "training" ? entity.trainingId === anchor.id
        : anchor.at === "object" ? entity.objectId === anchor.id : anchor.at === "enemy" ? entity.enemyId === anchor.id && !entity.defeated
          : entity.kind === "CORPSE" && !!(entity.tag?.loot || entity.tag?.quest);
      if (!match) continue;
      const distance = distance2(entity.motion.position, at);
      if (distance < bestDistance) { best = entity; bestDistance = distance; }
    }
    return best;
  }
  /** A thing's rendered feet into `world`; false when it is not here. */
  function thingFeet(anchor: Thing): boolean {
    const entity = anchorEntity(anchor);
    if (!entity) return false;
    if (!host.feet(entity.id, world)) { world[0] = entity.motion.position[0]; world[1] = entity.motion.position[1]; world[2] = entity.motion.position[2]; }
    return true;
  }
  /** Where the game marks a thing (its plate, an interactable's face) into `world`; false when it is not drawn here. */
  function thingTop(anchor: Thing): boolean {
    const entity = anchorEntity(anchor);
    return !!entity && host.top(entity.id, world);
  }
  /** The zone's transporter pad, `lift` metres over it, into `world`; false off the ground. */
  function padPoint(lift: number): boolean {
    const zone = host.zone(), content = zone ? CONTENT.zones[zone] : undefined;
    if (!content) return false;
    const pad = mainPad(content).position;
    world[0] = pad[0]; world[1] = pad[1] + lift; world[2] = pad[2];
    return true;
  }
  /**
   * The top of the cabin's `role` fixture (its arcade cabinet, the first placed; its helm) into `world`: where its pulse
   * stands and the edge arrow aims. False off the ship or with none placed.
   */
  function fixtureTop(role: "ARCADE" | "HELM"): boolean {
    const placement = host.scene() === "INTERIOR" && interior ? placementsWithRole(interior, role)[0] : undefined;
    const at = placement && placementWorld(interior!, placement), item = placement && decorItem(placement.item);
    if (!at || !item) return false;
    world[0] = at.position[0]; world[1] = at.position[1] + item.height; world[2] = at.position[2];
    return true;
  }
  /**
   * The captain stands within reach of `where`, by the rule its prompt shows by: a person, thing or body's
   * (`inReach`), the zone pad's (`padAt`), the helm's (`helmInReach`) or a cabinet's (`nearestCabinTarget`), the client's side of each.
   */
  function arrived(where: Place | undefined): boolean {
    if (!where) return false;
    const at = host.position();
    here[0] = at[0]; here[1] = at[1]; here[2] = at[2];
    if (where.at === "helm") return host.scene() === "INTERIOR" && !!cabin && helmInReach(cabin, here, "CLIENT");
    if (where.at === "cabinet") return host.scene() === "INTERIOR" && !!interior && nearestCabinTarget(interior, here, false, [])?.kind === "ARCADE";
    if (where.at === "pad") {
      const zone = host.scene() === "ZONE" ? host.zone() : null, content = zone ? CONTENT.zones[zone] : undefined;
      return !!content && !!padAt(content.pads, here, PAD_REACH.CLIENT);
    }
    if (where.at !== "npc" && where.at !== "object" && where.at !== "loot") return false;
    const target = anchorEntity(where);
    return !!target && inReach(target, here, host.zone());
  }
  /** The interact prompt names the thing at `anchor`: its F works on that thing. */
  function prompted(anchor: Anchor): boolean {
    const prompt = document.querySelector<HTMLElement>(".interact-prompt"), id = prompt?.dataset.entity;
    return visible(prompt) && !!id && id === anchorEntity(anchor)?.id;
  }
  /**
   * Where a thing's cue stands, viewport px: `cue` beside it, half way up from its feet to its mark and out from its side
   * by the same gap however near or far it is (as its nameplate stands over its head); with no cue, on its mark (a pulse).
   */
  function placeThing(anchor: Thing & { dx?: number; dy?: number; far?: boolean }, scale: number, cue: HTMLElement | null): boolean {
    if (!thingFeet(anchor) || !host.project(world, foot)) return false;
    if (!thingTop(anchor) || !host.project(world, point)) return false;
    if (!cue) {
      point.x += (anchor.dx ?? 0) * scale;
      point.y += (anchor.dy ?? 0) * scale;
      return true;
    }
    const half = Math.max(0, foot.y - point.y) * BESIDE.width;
    const out = half + (BESIDE.gap + (anchor.dx ?? 0)) * scale + cueWidth(cue, scale) / 2;
    // The thing's right, unless that is off the screen; `far` takes the other.
    const right = foot.x + half + BESIDE.room * scale <= innerWidth;
    point.x = foot.x + (right !== !!anchor.far ? out : -out);
    point.y = (foot.y + point.y) / 2 + (anchor.dy ?? 0) * scale;
    return true;
  }
  /** Where an anchor stands on screen now, viewport px; false when it cannot be placed. `cue`: the key cue placed beside a thing. */
  function resolve(anchor: Anchor, scale: number, cue: HTMLElement | null = null): boolean {
    if (isThing(anchor)) return placeThing(anchor, scale, cue);
    if (anchor.at === "ui") {
      const element = control(anchor.selector);
      if (!inView(element)) return false;
      // Words for a control waiting in the touch menu stand over its opener, whose sides the stick and the bar take.
      const side = element.matches("#touch-menu-button") ? "above" : anchor.side;
      const box = screenRect(element), gap = (anchor.gap ?? 40) * scale, across = side === "left" || side === "right";
      // Outside the window the control is in: from that window's edge, by the cue's own near edge.
      const clear = anchor.clear ? element.closest(anchor.clear) : null, frame = clear ? screenRect(clear) : box;
      const half = anchor.clear && cue ? (across ? cueWidth(cue, scale) : cue.offsetHeight) / 2 : 0;
      point.x = side === "right" ? frame.right + gap + half : side === "left" ? frame.left - gap - half : box.left + box.width / 2;
      point.y = side === "above" ? frame.top - gap - half : side === "below" ? frame.bottom + gap + half : box.top + box.height / 2;
      return true;
    }
    if (anchor.at === "ship") {
      if (!host.ship(world) || !host.project(world, point)) return false;
      point.x += anchor.x * scale;
      point.y += anchor.y * scale;
      return true;
    }
    if (anchor.at === "captain") {
      const feet = host.position(), heading = host.heading(), forward = anchor.forward ?? 0;
      world[0] = feet[0] + Math.sin(heading) * forward; world[1] = feet[1] + (anchor.up ?? 0); world[2] = feet[2] + Math.cos(heading) * forward;
      if (!host.project(world, point)) return false;
      point.x += ((anchor.right ?? 0) * SIDE_PX + (anchor.dx ?? 0)) * scale;
      point.y += (anchor.dy ?? 0) * scale;
      return true;
    }
    if (anchor.at === "cabinet" || anchor.at === "helm") return fixtureTop(anchor.at === "cabinet" ? "ARCADE" : "HELM") && host.project(world, point);
    if (!padPoint(anchor.lift) || !host.project(world, point)) return false;
    point.x += (anchor.dx ?? 0) * scale;
    point.y += (anchor.dy ?? 0) * scale;
    return true;
  }
  /**
   * The arrow at the screen's edge toward where the goal is done, while that is off screen; where the game's own chevron
   * already points that way, it pulses instead.
   */
  function placeArrow(scale: number) {
    // A conversation holds the screen: the way on can wait until it closes.
    const where = shown(".dialog-panel") ? undefined : goal?.where, camera = host.camera();
    // Aimed at its mark, where the game's own markers stand, so the two agree on a bearing.
    const found = !!where && !!camera && (isThing(where) ? thingTop(where) || thingFeet(where) : where.at === "pad" ? padPoint(where.lift)
      : fixtureTop(where.at === "cabinet" ? "ARCADE" : "HELM"));
    const onScreen = found && host.project(world, point) && point.x >= 0 && point.x <= innerWidth && point.y >= 0 && point.y <= innerHeight;
    if (!found || onScreen) {
      setHidden(arrow, true);
      setHidden(arrowPulse, true);
      return;
    }
    edgeGuide(camera!, world, clip(camera!.viewProj, world, projected), innerWidth, innerHeight, EDGE_INSET * scale, spot);
    const cx = innerWidth / 2, cy = innerHeight / 2, bearing = Math.atan2(spot.y - cy, spot.x - cx);
    let same: DOMRect | null = null;
    for (const chevron of document.querySelectorAll<HTMLElement>(".world-marker-chevron:not([hidden]) i")) {
      const box = screenRect(chevron);
      const turn = Math.atan2(box.top + box.height / 2 - cy, box.left + box.width / 2 - cx) - bearing;
      if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < SAME_WAY) same = box;
    }
    setHidden(arrow, !!same);
    setHidden(arrowPulse, !same);
    if (same) setStyle(arrowPulse, "translate", `${same.left + same.width / 2}px ${same.top + same.height / 2}px`);
    else {
      setStyle(arrow, "translate", `${spot.x}px ${spot.y}px`);
      setStyle(pointer, "rotate", `${spot.angle}rad`);
    }
  }

  /** A key cue's contents, into `element` when one stands for it already: the element keeps its place and its bob. */
  function keyElement(cue: KeyCue, element: HTMLElement = h("div.tutorial-key")): HTMLElement {
    const caps = (cue.keys ?? []).map(chip);
    const mouse = cue.mouse ? h("span.tutorial-mouse", { "data-mouse": cue.mouse }) : null;
    if (mouse) mouse.innerHTML = mouseSvg(cue.mouse!);
    element.classList.toggle("dim", !!cue.dim);
    // Outside a window, its arrow stands beside its words on the window's side.
    setData(element, "side", cue.at.at === "ui" && cue.at.clear ? cue.at.side : null);
    element.replaceChildren(...[
      cue.arrow ? h("span.arrow", null, cue.arrow) : null,
      caps.length ? h("span.caps", null, ...caps) : null, mouse,
      cue.label ? h("small", null, cue.label) : null,
    ].filter(part => part !== null));
    return element;
  }
  /**
   * `children` as `parent`'s, in order, moving none already in place: a cue taken out and put back would restart its
   * animation and stand at the layer's corner until placed.
   */
  function settle(parent: HTMLElement, children: readonly HTMLElement[]) {
    const wanted = new Set<Element>(children);
    for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
    children.forEach((child, index) => {
      const at = parent.children[index] ?? null;
      if (at !== child) parent.insertBefore(child, at);
    });
  }
  /**
   * The cues as they now read. A beat's cues that change as it stands (Mouselook's keys, a window opening) keep their
   * elements by position, so a relabelled key stays where it stood instead of jumping as it is drawn anew.
   */
  function draw(showing: Showing, cues: Cues) {
    const key = JSON.stringify(cues);
    if (showing.key === key) return;
    if (!showing.group) {
      showing.group = h("div.tutorial-group");
      showing.under = h("div.tutorial-group");
      layer.append(showing.group);
      under.append(showing.under);
    }
    showing.keys = (cues.keys ?? []).map((cue, index) => keyElement(cue, showing.keys[index]));
    showing.rings = (cues.rings ?? []).map((_, index) => showing.rings[index] ?? h("div.tutorial-ring"));
    showing.pulses = (cues.pulses ?? []).map((_, index) => showing.pulses[index] ?? h("div.tutorial-pulse"));
    const pulses = cues.pulses ?? [];
    settle(showing.group, [...showing.rings, ...showing.keys, ...showing.pulses.filter((_, index) => !inWorld(pulses[index]!))]);
    settle(showing.under!, showing.pulses.filter((_, index) => inWorld(pulses[index]!)));
    showing.key = key;
    showing.cues = cues;
    showing.scrolled.clear();
  }
  /**
   * Every cue follows its anchor; a cue with no place this frame hides, as do a thing's keys while the prompt names
   * something else. A marker already pulsed by an earlier beat pulses once.
   */
  function place(showing: Showing, scale: number, pulsed: Set<string>) {
    const { cues } = showing;
    const offered = !cues.promptFor || prompted(cues.promptFor);
    // A control the cues name that its list has scrolled away (as they arrive, or as the window opens a list above it)
    // comes into view once; scrolled away again, its cues hide.
    for (const selector of [...(cues.keys ?? []).flatMap(cue => cue.at.at === "ui" ? [cue.at.selector] : []), ...cues.rings ?? []]) {
      const element = control(selector);
      if (showing.scrolled.has(selector) || !visible(element) || scrolledIn(element)) continue;
      showing.scrolled.add(selector);
      element.scrollIntoView({ block: "nearest" });
    }
    (cues.keys ?? []).forEach((cue, index) => {
      const element = showing.keys[index]!;
      const placed = offered && resolve(cue.at, scale, element);
      setHidden(element, !placed);
      if (placed) setStyle(element, "translate", `${point.x}px ${point.y}px`);
    });
    (cues.rings ?? []).forEach((selector, index) => {
      const ring = showing.rings[index]!, target = control(selector);
      const shownRing = offered && inView(target);
      setHidden(ring, !shownRing);
      if (!shownRing) return;
      const box = screenRect(target), pad = 4 * scale;
      setStyle(ring, "translate", `${box.left - pad}px ${box.top - pad}px`);
      setStyle(ring, "width", `${box.width + pad * 2}px`);
      setStyle(ring, "height", `${box.height + pad * 2}px`);
    });
    (cues.pulses ?? []).forEach((pulse, index) => {
      const element = showing.pulses[index]!, key = JSON.stringify(pulse);
      let placed = false;
      if (!pulsed.has(key)) {
        // A thing with its nameplate up pulses on the plate, the marker the game already draws for it; else on its
        // objective gem, from the gem's own marker; else where the game marks it.
        const thing = !("selector" in pulse) && isThing(pulse) ? pulse : null;
        const plate = thing ? document.querySelector(`.nameplate[data-actor="${anchorEntity(thing)?.id}"]`) : null;
        const target = "selector" in pulse ? control(pulse.selector) : plate;
        const seen = visible(target);
        const gem = !seen && thing && "id" in thing ? host.markers().find(marker => marker.kind === "OBJECTIVE" && marker.targetIds.includes(thing.id)) : undefined;
        if (seen) { const box = screenRect(target); point.x = box.left + box.width / 2; point.y = box.top + box.height / 2; placed = true; }
        else if (gem) {
          world[0] = gem.position[0]; world[1] = gem.position[1] + objectiveLift(gem); world[2] = gem.position[2];
          placed = host.project(world, point);
        } else if (!("selector" in pulse)) placed = resolve(pulse, scale);
      }
      setHidden(element, !placed);
      if (!placed) return;
      pulsed.add(key);
      setStyle(element, "translate", `${point.x}px ${point.y}px`);
    });
  }
  function view(character: CharacterView): TutorialView {
    const scene = host.scene(), zone = host.zone(), position = host.position();
    let nearMara = false, nearBag = false, facingBag = false, loot = false, nearDrone = false;
    const onStrays = character.quests.some(quest => quest.questId === "STRAYS" && !quest.ready);
    const facing = yawQuat(host.heading());
    for (const entity of host.entities()) {
      const distance = distance2(entity.motion.position, position);
      if (entity.npcId === "MARA_ELLIS" && distance <= MARA_REACH) nearMara = true;
      else if (entity.trainingId === "YARD_TRAINING_BAG") {
        // A punch's reach and facing as the server judges them, so "Punch the bag" shows exactly when the fist reaches it.
        nearBag = inAbilityRange({ position }, entity.motion, UNARMED_WEAPON.range, combatRadius(entity), scene === "ZONE" && zone ? zoneGeometry(zone).world : null);
        facingBag = facingTarget(position, facing, entity.motion.position);
      } else if (entity.kind === "CORPSE" && (entity.tag?.loot || entity.tag?.quest) && distance <= LOOT_REACH) loot = true;
      else if (entity.enemyId === "MAINTENANCE_DRONE" && !entity.defeated) {
        if (distance <= DRONE_REACH) nearDrone = true;
        // A wind-up already past its strike when first seen (its end not yet arrived) is not followed: nothing of it was seen.
        const cast = entity.cast;
        if (!lunger && !lungeOver && onStrays && cast?.shape && cast.targetId === characterId && cast.endAt > host.serverNow())
          lunger = { id: entity.id, fought: false };
      }
    }
    if (lunger) {
      // The fight is over once the captain has been seen in it and is out of it: the lunge's arrival can come before the combat flag.
      const drone = host.entity(lunger.id), fighting = host.inCombat();
      lunger.fought ||= fighting;
      if (!drone || drone.defeated || lunger.fought && !fighting) { lunger = null; lungeOver = true; }
    }
    const target = host.target(), targeted = target ? host.entity(target) : undefined;
    const catalog = document.querySelector<HTMLElement>(".build-catalog");
    const dialog = document.querySelector<HTMLElement>(".dialog-panel");
    const answer = visible(dialog) ? dialog.querySelector(".dialog-actions button.primary")?.textContent : undefined;
    const stage = document.querySelector<HTMLElement>(".arcade-stage"), playing = visible(stage), turning = playing && stage.hasAttribute("data-busy");
    arcadePlayed ||= playing;
    arcadeSpun ||= turning;
    const machine = interior ? placementsWithRole(interior, "ARCADE")[0] : undefined, cabinetItem = machine ? CONTENT.items[machine.item] : undefined;
    const game = cabinetItem?.kind === "DECOR" && cabinetItem.game ? arcadeGame(cabinetItem.game) : undefined;
    return {
      character, scene, zone,
      aboardOwn: host.aboardOwn(),
      onPad: arrived({ at: "pad", lift: 0 }),
      nearMara,
      bags: shown(".bags-panel"),
      lootOpen: shown(".loot-panel"),
      characterPanel: shown(".character-panel"),
      // A finger has no hover: the stat it tapped is the one whose tip stands (hud/tooltip.ts marks its source).
      statRead: shown(".character-panel .character-plate:is(:hover, [data-tooltip-source])"),
      building: visible(catalog),
      catalogTab: visible(catalog) ? catalog!.dataset.tab ?? null : null,
      dialog: !visible(dialog) ? null : answer === "Accept" ? "ACCEPT" : answer === "Complete" ? "COMPLETE" : "OTHER",
      dialogQuest: visible(dialog) ? dialog.querySelector<HTMLElement>(".quest-name")?.dataset.questId ?? null : null,
      nearHelm: arrived({ at: "helm" }),
      helm: scene === "HELM" ? host.helm() : null,
      nearBag,
      facingBag,
      inCombat: host.inCombat(),
      nearDrone,
      fighting: host.inCombat() && targeted?.enemyId && !targeted.defeated ? targeted.enemyId : null,
      lunge: lungeOver ? "OVER" : lunger ? "UP" : "NONE",
      loot,
      looted,
      roomPlaced,
      arcade: {
        cabinet: game?.name ?? null,
        near: arrived({ at: "cabinet" }),
        open: playing,
        busy: turning,
        spent: playing ? stage.hasAttribute("data-spent") : arcadeTries === 0,
        played: arcadePlayed,
        spun: arcadeSpun,
      },
      pressed,
      swapCamera: host.swapCamera(),
      mouselook: host.mouselook(),
      touch: touchMode(),
    };
  }
  /** Adds `since` to what `id` (a beat, or a journey step) has stood on screen; true once that passes the tutorial's patience. */
  function outstayed(id: string, since: number): boolean {
    const before = stood.get(id) ?? 0, total = before + since;
    if (before >= TIMING.patience) return true;
    stood.set(id, total);
    if (characterId && Math.floor(total / TIMING.keep) !== Math.floor(before / TIMING.keep)) save(characterId, { done, stood });
    return total >= TIMING.patience;
  }

  function evaluate(now: number) {
    const character = host.character(), selfId = host.selfId();
    if (selfId !== characterId) {
      if (characterId) save(characterId, { done, stood });
      characterId = selfId;
      ({ done, stood } = selfId ? load(selfId) : { done: new Set<string>(), stood: new Map<string, number>() });
      // A character whose last lesson was done before the tutorial ended there is past it.
      if (done.has(FINAL_BEAT)) done.add(OVER);
      shownId = null;
      lunger = null;
      lungeOver = false;
      looted = false;
      arcadeTries = null;
      arcadePlayed = arcadeSpun = false;
      clear();
    }
    if (!character || !characterId || done.has(OVER)) return clear();
    const state = view(character);
    // Time on screen since the last look, held short of a long gap (a hidden tab, a covered screen) that showed nothing.
    const since = Math.min(now - lookedAt, 1000);
    lookedAt = now;
    const finished = new Set<string>();
    for (const [id, showing] of screen) if (showing.doneAt) finished.add(id);
    const step = tutorialStep(state, done, { showing: new Set(screen.keys()), finished, stays: beat => stays(beat, now), outstayed: id => outstayed(id, since) });
    for (const id of step.passed) complete(id);
    for (const beat of step.completed) complete(beat.id);
    if (done.has(OVER)) return clear();
    // A beat coming on screen counts its keys from now.
    if ((step.shown[0]?.id ?? null) !== shownId) {
      shownId = step.shown[0]?.id ?? null;
      pressed.clear();
    }
    goal = tutorialGoal(state, step, id => outstayed(id, since));
    // Played by touch, the keys the beat and the goal name are shown as a finger's controls (beats.ts touchCues): the
    // goal's rings stand with whatever cues are up.
    const fingered = state.touch && goal ? touchGoal(goal) : null;
    if (fingered) goal = fingered.goal;
    const read = (cues: Cues) => state.touch ? touchCues(cues) : cues;
    // Between beats the goal's own cues show: the button a conversation waits on, a pulse where the goal is done.
    const groups = step.shown.map(beat => ({ id: beat.id, cues: read(beat.cues(state)) }));
    if (!groups.length && goal?.cues) groups.push({ id: GOAL, cues: goal.cues });
    if (fingered?.rings.length) {
      const group = groups[0] ?? { id: GOAL, cues: {} };
      if (!groups.length) groups.push(group);
      group.cues = { ...group.cues, rings: [...new Set([...group.cues.rings ?? [], ...fingered.rings])] };
    }
    // What is no longer shown, done or its moment gone, goes.
    const kept = new Set(groups.map(group => group.id));
    for (const showing of [...screen.values()]) if (!kept.has(showing.id)) remove(showing);
    for (const group of groups) draw(entry(group.id, now), group.cues);
  }

  return {
    pressed(action, down) {
      if (down) { pressed.add(action); held.add(action); } else held.delete(action);
      light(`kbd[data-action="${action}"]`, down);
    },
    message(op, d) {
      if (op === "ship_customization") roomPlaced = beyondHelm((d as ServerEvents["ship_customization"]).ship.interior);
      else if (op === "session_ready") {
        const { space, player } = d as ServerEvents["session_ready"];
        interior = space?.interior ?? null;
        cabin = interior ? cabinOf(interior) : null;
        if (space && space.ship.ownerId === player.id) roomPlaced = beyondHelm(space.interior);
      } else if (op === "ship_refit") {
        const refit = (d as ServerEvents["ship_refit"]).interior;
        interior = refit;
        cabin = cabinOf(refit);
        if (host.aboardOwn()) roomPlaced = beyondHelm(refit);
      }
      else if (op === "command_result" && isRecord(d) && isRecord(d.arcade) && typeof d.arcade.triesLeft === "number") arcadeTries = d.arcade.triesLeft;
      else if (op === "item_received" && (d as ServerEvents["item_received"]).source === "LOOT")
        looted ||= !!host.character()?.quests.some(quest => quest.questId === "STRAYS" && !quest.ready);
    },
    frame(now) {
      const cover = host.cover();
      if (cover === "HIDE" || cover === "HOLD" && hidden) {
        hidden = true;
        setHidden(layer, true);
        setHidden(under, true);
        setHidden(goalLine, true);
        goalKey = "";
        return;
      }
      // Held, what was judged last stays drawn, following its anchors, until the black covers it.
      if (!cover) {
        hidden = false;
        const character = host.character();
        if (character !== judged || now - evaluatedAt >= EVALUATE_MS) {
          judged = character;
          evaluatedAt = now;
          evaluate(now);
        }
        drawLine();
      }
      // Nothing taught and nowhere to point (a finished tutorial): nothing to place, and nothing read off the page.
      if (!screen.size && !goal?.where) {
        setHidden(arrow, true);
        setHidden(arrowPulse, true);
        setHidden(layer, true);
        setHidden(under, true);
        return;
      }
      const scale = uiScale(), pulsed = new Set<string>();
      placeArrow(scale);
      const drawn = [...screen.values()].filter(showing => showing.group);
      setHidden(layer, !drawn.length && arrow.hasAttribute("hidden"));
      setHidden(under, !drawn.length && arrowPulse.hasAttribute("hidden"));
      for (const showing of drawn) place(showing, scale, pulsed);
    },
    reset() {
      if (characterId) save(characterId, { done, stood });
      characterId = null;
      releaseAll();
      done = new Set();
      roomPlaced = null;
      cabin = null;
      interior = null;
      arcadeTries = null;
      arcadePlayed = arcadeSpun = false;
      shownId = null;
      lunger = null;
      lungeOver = false;
      looted = false;
      stood = new Map();
      clear();
    },
  };
}
