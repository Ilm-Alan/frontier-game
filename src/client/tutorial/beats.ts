// The opening tutorial's beats, in order, from a new captain beside Mara to the first hit on Magpie: each says what is
// taught, when it applies, when the player has done it, when its moment has passed without it, and the cues it puts in
// the world. One beat is on screen at a time. Over it always stands the goal, one line saying what to do now: the beat's
// own, else the journey's (the opening's jobs in order: who to see, the work, and how to get there), with an arrow at
// the screen's edge toward where it is done. Keys stand on screen only where nothing else shows them: moving, looking,
// flying. Where the game shows the key (an interact prompt in reach, a HUD button), that control is ringed and nothing
// more; where it does not, the goal line carries the key. Pure: tutorial/index.ts builds the view from the game and the
// page, keeps the time each beat is on screen, and draws the cues and the goal.
import { STARTER_ROOM } from "../../../content/ships";
import { CONTENT } from "../../shared/content";
import { npcEntityId, type CharacterView } from "../../shared/protocol";
import { SOL, stationById } from "../../shared/space";
import type { Action } from "../input/bindings";
import type { SceneId } from "../scenes/context";
import type { HelmReadout } from "../space";
import { copyTable, say, template } from "../../shared/copy";

/** The goal line and the key chips' labels the tutorial writes. */
const GOALS = copyTable("tutorial goals", "control", {
  WINDOWS: template((verb: string, names: string) => `${verb} your ${names}`, ["Open", "bags"], ["Close", "character sheet and bags"]),
  WALK_TO_PAD: "Walk to the transporter pad", WALK_TO_HELM: "Walk to the helm", HOLD_TO_BRAKE: "Hold to brake",
  FLY_TO: template((place: string) => `Fly to ${place}`, ["Faraday Station"]),
  WALK_TO: template((name: string) => `Walk to ${name}`, ["Mara"]),
  WALK_TO_BAG: "Walk to the training bag", FLY_THROUGH_RING: "Fly through the ring", WALK_TO_REGISTRY: "Walk to the registry",
  ATTACK_DRONE: "Attack a drone", WALK_TO_RECOVERY_DECK: "Walk to the Recovery Deck", OR_CLICK: "Or click",
  LOOK_AROUND: "Look around", WALK_UP: "Walk up", TURN_TO_BAG: "Turn to face the bag", PUNCH_BAG: "Punch the bag",
  WEAR_PLATING: "Right-click to wear", OPEN_SHEET: "Open your character sheet", HOVER_STAT: "Hover over a stat",
  SPEED_UP: "Hold to speed up", KEY_STEER: "Key steer", NOSE_DOWN: "Nose down", NOSE_UP: "Nose up", MOUSE_STEER: "Mouse steer",
  STAND_UP: "Stand up", CUSTOMIZE: "Customize your ship", OPEN_ROOMS: "Open Rooms", PICK_LOUNGE: "Pick the Lounge", DONE: "Done",
  WALK_TO_ARCADE: template((game: string) => `Walk to the ${game}`, ["Rock Cracker"]),
  FULL_SPEED: "Hold for full speed", QUICK_WARP: "Warp toward Faraday", NEW_ABILITIES: "New abilities",
  EQUIP_GUN: "Right-click to equip", OPEN_BAGS: "Open your bags", DODGE_LUNGE: "Dodge the lunge", WATCH_LUNGE: "Watch for its lunge",
  CLICK: "Click", WALK_TO_DRONE: "Walk to the drone",
  // The key chips' words: each key of a pair says its way.
  FORWARD: "Forward", BACK: "Back", TURN_LEFT: "Turn left", TURN_RIGHT: "Turn right", STRAFE_LEFT: "Strafe left",
  STRAFE_RIGHT: "Strafe right", STEER: "Steer", ZOOM: "Zoom", FASTER: "Faster", SLOWER: "Slower", ROLL: "Roll",
  ROLL_LEFT: "Roll left", ROLL_RIGHT: "Roll right",
  // Played by touch (input/touch-mode.ts): the stick, a finger's drag, pinch, tap and hold in the mouse's and keys' places.
  MOVE: "Move", DRAG_TO_LOOK: "Drag to look", PINCH_TO_ZOOM: "Pinch to zoom", TAP: "Tap", TAP_STAT: "Tap a stat",
  HOLD_TO_WEAR: "Hold to wear", HOLD_TO_EQUIP: "Hold to equip",
});

/** What the tutorial reads, gathered once per evaluation. */
export interface TutorialView {
  character: CharacterView;
  scene: SceneId | null;
  zone: string | null;
  /** In one's own ship's cabin or at its helm. */
  aboardOwn: boolean;
  /** Standing on a ground transporter pad. */
  onPad: boolean;
  /** Within a few metres of Mara. */
  nearMara: boolean;
  bags: boolean;
  /** A body's loot window is open. */
  lootOpen: boolean;
  characterPanel: boolean;
  /** The pointer rests on a stat in the character sheet, its tip showing what the stat does. */
  statRead: boolean;
  /** Build mode is on in one's own cabin. */
  building: boolean;
  /** In build mode, the catalog's open tab (SEARCH while searching); null out of build mode. */
  catalogTab: string | null;
  /** A conversation is open: offering a job, taking one back, or neither. */
  dialog: "ACCEPT" | "COMPLETE" | "OTHER" | null;
  /** The quest the open conversation shows, if any. */
  dialogQuest: string | null;
  /** Aboard, within reach of the helm, where its prompt shows (`helmInReach`, the client's side). */
  nearHelm: boolean;
  helm: HelmReadout | null;
  /** Within a punch of the training bag. */
  nearBag: boolean;
  /** The captain's body faces the training bag, as a punch needs. */
  facingBag: boolean;
  /** In combat with anything. */
  inCombat: boolean;
  /** A live maintenance drone is close enough to see and fight. */
  nearDrone: boolean;
  /** The selected target's enemy id, in a fight. */
  fighting: string | null;
  /**
   * The drone fight's lunge: NONE until a maintenance drone's lunge first winds up at the captain; UP from then while
   * that drone fights on; OVER once it is down or the fight is over.
   */
  lunge: "NONE" | "UP" | "OVER";
  /** A body near the player holds loot for them. */
  loot: boolean;
  /** A take from a body or a loot window landed in the bags on Strays. */
  looted: boolean;
  /** The ship's committed interior has a room beyond the helm placed; null until the ship's layout has been seen. */
  roomPlaced: boolean | null;
  /**
   * Aboard: the cabin's arcade cabinet, by its game's name (null: none placed), whether its prompt shows (in reach and
   * nearer than the helm or the pad), and its game: open, the wheel turning (`busy`), today's tries spent (known once
   * the game has answered), and whether this session it has been opened (`played`) and its wheel turned (`spun`).
   */
  arcade: { cabinet: string | null; near: boolean; open: boolean; busy: boolean; spent: boolean; played: boolean; spun: boolean };
  /** Actions pressed since the current beat began. */
  pressed: ReadonlySet<Action>;
  /** Settings › Controls swaps the camera drags: the left drag turns the captain. */
  swapCamera: boolean;
  /** Mouselook is on: at the helm the mouse steers, W and S throttle, A and D roll (space/mouselook.ts `mouselookKeys`). */
  mouselook: boolean;
  /** The game is played by touch (input/touch-mode.ts): a finger's stick, drags and taps stand where keys and the mouse do. */
  touch: boolean;
}

/**
 * A thing in the world: a person, a training target, an interactable, an enemy, a lootable body, the current target.
 * It stands from its feet to where the game marks it (its plate, or an interactable's face): the tutorial's host says where.
 */
export type Thing = { at: "npc"; id: string } | { at: "training"; id: string } | { at: "object"; id: string } | { at: "enemy"; id: string }
  | { at: "loot" } | { at: "target" };
const THINGS: Record<Thing["at"], true> = { npc: true, training: true, object: true, enemy: true, loot: true, target: true };
export const isThing = (anchor: { at: string }): anchor is Thing => Object.hasOwn(THINGS, anchor.at);
/** A place a goal is done: a thing, the zone's transporter pad (`lift` metres over it), the cabin's helm or its arcade cabinet. */
export type Place = Thing | { at: "pad"; lift: number } | { at: "helm" } | { at: "cabinet" };
/**
 * Where a cue stands. Beside a thing: out from its side, half way up, by the same screen gap however near or far it is,
 * as a nameplate stands over a head (`dx` steps further out, `far` takes its other side); a pulse on a thing stands on
 * its top. Over the zone's transporter pad (`lift` metres), on top of the cabin's arcade cabinet or helm, about the
 * captain (metres in their own frame), about the own ship (interface px from its screen point), or beside a HUD
 * control (`over`: on it). `dx`/`dy` nudge it in interface px. A control in
 * a window names the window to stand `clear` of: its cue stands outside that window on its side, level with the
 * control, its near edge `gap` from the window's, its arrow toward it.
 */
export type Anchor = Thing & { dx?: number; dy?: number; far?: boolean }
  | { at: "pad"; lift: number; dx?: number; dy?: number }
  | { at: "cabinet" } | { at: "helm" }
  | { at: "captain"; forward?: number; right?: number; up?: number; dx?: number; dy?: number }
  | { at: "ship"; x: number; y: number }
  | { at: "ui"; selector: string; side: "above" | "right" | "below" | "left" | "over"; gap?: number; clear?: string };
/** A key shown by its live binding, a literal label for what no binding names (Esc), or a push of the touch stick. */
export type ChipKey = Action | { text: string } | { stick: Arrow };
export type Arrow = "▲" | "▼" | "◀" | "▶";
/** A pointer's gesture, drawn as a mouse (a button clicked or dragged, both held, the wheel), or a finger's: one tapping, held, dragging; two pinching. */
export type MouseKind = "left" | "right" | "both" | "left-drag" | "right-drag" | "wheel" | "tap" | "hold" | "drag" | "pinch";
/** One floating cue: keycaps or a mouse, and a label. */
export interface KeyCue {
  at: Anchor;
  keys?: readonly ChipKey[];
  mouse?: MouseKind;
  label?: string;
  /** The related key for later, not the one to press now. */
  dim?: boolean;
  arrow?: "▲" | "▼" | "◀" | "▶";
}
export interface Cues {
  keys?: readonly KeyCue[];
  /** HUD controls ringed (selectors). */
  rings?: readonly string[];
  /** Existing markers made louder: a world spot or a HUD element pulses. */
  pulses?: readonly (Anchor | { selector: string })[];
  /** The keys and rings show only while the interact prompt names the thing at this anchor (its pulses always show). */
  promptFor?: Anchor;
}
/**
 * What to do now: the next thing the player can do this second, as one short line with no final period (as HUD
 * Feedback writes), led by its key when it has one: "Walk to Mara", "[B] Open your bags". The objective window
 * says the task; the goal line says the move. Where something on screen already says it (the interact prompt naming the
 * goal's thing, a conversation's button ringed), there are no words: `text` is left out and only the cues stand.
 */
export interface Goal {
  text?: string;
  /** The keys it is done with, shown before the words. */
  keys?: readonly ChipKey[];
  /**
   * Where it is done: an arrow at the screen's edge points there while it is off screen, and the words go once the
   * captain is within its reach, where its own prompt (or, as it opens, its window) takes over.
   */
  where?: Place;
  /** Its cues while no beat is on screen: the button a conversation waits on, a pulse where it is done. */
  cues?: Cues;
}
export interface Beat {
  id: string;
  active(view: TutorialView): boolean;
  done(view: TutorialView): boolean;
  /** Its moment is over without it (a later step of the journey was reached): it completes unseen. */
  passed?(view: TutorialView): boolean;
  /** Taught over an open conversation, which otherwise holds the floor. */
  overDialog?: true;
  cues(view: TutorialView): Cues;
  /** The goal while it is taught; without one, or where it gives none, the journey's stands. */
  goal?(view: TutorialView): Goal | undefined;
  /**
   * Once done, it stays up alone for the tutorial's linger, the next beat waiting, so what its cues show once done can
   * be read; undone meanwhile (the sheet it showed closed), it goes at once and the next comes on.
   */
  linger?: boolean;
  /** Its step now, for a lesson of several moves: the patience counts each step afresh. */
  step?(view: TutorialView): string;
}

type Stage = "NONE" | "ACTIVE" | "READY" | "DONE";
function stage(character: CharacterView, questId: string): Stage {
  if (character.completedQuestIds.includes(questId)) return "DONE";
  const quest = character.quests.find(quest => quest.questId === questId);
  return !quest ? "NONE" : quest.ready ? "READY" : "ACTIVE";
}
function progress(character: CharacterView, questId: string, objectiveId: string): number {
  return character.quests.find(quest => quest.questId === questId)?.objectives.find(objective => objective.id === objectiveId)?.current ?? 0;
}
const begun = (character: CharacterView, questId: string) => stage(character, questId) !== "NONE";
const finished = (character: CharacterView, questId: string) => stage(character, questId) === "READY" || stage(character, questId) === "DONE";
const slotOf = (character: CharacterView, itemId: string) => character.slots.findIndex(stack => stack?.itemId === itemId);
const atYard = (view: TutorialView) => view.scene === "ZONE" && view.zone === "ELLIS_YARD";
const flyingFirstFlight = (view: TutorialView) => view.scene === "HELM" && !!view.helm && stage(view.character, "YOUR_SHIP") === "ACTIVE";
const toFaraday = (view: TutorialView) => stage(view.character, "REPORT_TO_ROSA") === "DONE" || view.zone === "FARADAY_STATION" || view.helm?.dock?.station === "FARADAY";
/** Mara's errand to Faraday is under way: it has nothing to do but get there, so it is ready as soon as it is taken. */
const onErrand = (view: TutorialView) => stage(view.character, "REPORT_TO_ROSA") === "ACTIVE" || stage(view.character, "REPORT_TO_ROSA") === "READY";
/** Flown off for Faraday (out of the yard's dock at speed, or warping), or already there: the cabin's lessons' moment is over. */
const flownOff = (view: TutorialView) => toFaraday(view) || onErrand(view) && view.scene === "HELM" && !!view.helm && (view.helm.warping || !view.helm.dock && view.helm.speed > 0);

const BUTTON = (id: string) => `#buttons [data-button="${id}"]`;
const TILE = (n: number) => `.hud-bar .tiles[data-row="0"] .tile:nth-child(${n})`;
const PROMPT = ".interact-prompt";
const CABIN_PROMPT = ".cabin-prompt";
const HELM_PROMPT = ".sh-prompts .sh-prompt";
/** The helm's throttle bar under the speed readout: its own width, where the flight block's box runs wider than what it draws. */
const THROTTLE_BAR = ".sh-flight .sh-gauge-track";
/** A quest marker's symbol, or its name where a nameplate wears none (a physical object large enough to see). */
const QUEST_MARKER = ".sh-marker[data-quest] :is(.sh-marker-glyph:not([hidden]), .sh-marker-name)";
const DIALOG_BUTTON = ".dialog-panel .dialog-actions button.primary";
const TAKE_ALL = ".loot-panel button.primary";
/** A person's quest mark on their nameplate. */
const MARK = (npcId: string) => `.nameplate[data-actor="${npcEntityId(npcId)}"] .world-marker-contact`;
const BAG = { at: "training", id: "YARD_TRAINING_BAG" } as const;
const REGISTRY: Thing = { at: "object", id: "HULL_REGISTRY" };
const PAD = { at: "pad", lift: 0.1 } as const;
const HELM = { at: "helm" } as const;
const CABINET = { at: "cabinet" } as const;
const ARCADE_SPIN = ".arcade-stage .arcade-spin";
/** A control already on screen, ringed: its own label, and any key it shows, say the rest. */
const ring = (selector: string): Cues => ({ rings: [selector] });
/**
 * The interact prompt, ringed: it shows its own key and action. Beside a thing, only while the prompt names that thing
 * (near someone else, F is not for it).
 */
const promptOf = (at?: Anchor): Cues => at && isThing(at) ? { rings: [PROMPT], promptFor: at } : ring(PROMPT);

function wearCues(view: TutorialView, itemId: string, label: string): Cues {
  const slot = slotOf(view.character, itemId), item = `.bags-panel .bag-grid [data-index="${slot}"]`;
  if (!view.bags || slot < 0) return ring(BUTTON("bags"));
  return { rings: [item], keys: [{ at: { at: "ui", selector: item, side: "left", clear: ".bags-panel", gap: 14 }, label, arrow: "▶" }] };
}
/** The windows the equip lessons open, each with the key that toggles it, its button and its close button. */
const EQUIP_WINDOWS = [
  { open: (view: TutorialView) => view.characterPanel, key: "character", name: "character sheet", button: BUTTON("character"), close: ".character-panel .panel-head button.close" },
  { open: (view: TutorialView) => view.bags, key: "bag", name: "bags", button: BUTTON("bags"), close: ".bags-panel .panel-head button.close" },
] as const;
/** The equip windows open (or closed) now. */
const equipWindows = (view: TutorialView, open: boolean) => EQUIP_WINDOWS.filter(window => window.open(view) === open);
/** Open or close the windows named, by their keys: one line for both. */
const windowsGoal = (verb: "Open" | "Close", windows: readonly (typeof EQUIP_WINDOWS)[number][]): Goal =>
  ({ keys: windows.map(window => window.key), text: say(GOALS, "WINDOWS", verb, windows.map(window => window.name).join(" and ")) });
/** To the zone's transporter pad, then its prompt. */
const padCues = (view: TutorialView): Cues => view.onPad ? promptOf() : { pulses: [PAD] };
/** A person's first name, as the goal line calls them. */
const firstName = (npcId: string) => CONTENT.npcs[npcId]!.name.split(" ")[0]!;

// ---- The journey: the goal between beats. Keys are taught once as cues; on later trips the goal line carries them.
// In reach of the pad or the helm their prompt says the rest: the goal is its ring alone.
const board = (view: TutorialView): Goal => view.onPad ? { cues: { rings: [PROMPT] } }
  : { text: GOALS.WALK_TO_PAD, where: PAD, cues: { pulses: [PAD] } };
const takeHelm = (view: TutorialView): Goal => view.nearHelm ? { cues: { rings: [CABIN_PROMPT] } }
  : { text: GOALS.WALK_TO_HELM, where: HELM, cues: { pulses: [HELM] } };
/** `there`, once the captain stands in `zone`; until then the way to it: to the pad, the helm, the station, down. */
function inZone(view: TutorialView, zone: string, there: Goal): Goal {
  if (view.scene === "ZONE" && view.zone === zone) return there;
  if (view.scene === "HELM") {
    const dock = view.helm?.dock, place = CONTENT.zones[zone]!.name;
    if (dock && stationById(SOL, dock.station)?.zone === zone) {
      // Stopped, the helm's own prompt shows the transporter's key: it is ringed, with no words.
      return dock.stopped ? { cues: ring(HELM_PROMPT) } : { keys: ["flightThrottleDown"], text: GOALS.HOLD_TO_BRAKE, cues: ring(THROTTLE_BAR) };
    }
    return { text: say(GOALS, "FLY_TO", place), cues: { pulses: [{ selector: QUEST_MARKER }] } };
  }
  return view.scene === "INTERIOR" ? takeHelm(view) : board(view);
}
/** To a person, wherever they are: walking up to them, where their prompt takes over. */
function meet(view: TutorialView, npcId: string): Goal {
  return inZone(view, CONTENT.npcs[npcId]!.zone, { text: say(GOALS, "WALK_TO", firstName(npcId)), where: { at: "npc", id: npcId }, cues: { pulses: [{ selector: MARK(npcId) }] } });
}
/**
 * The jobs the journey guides, in order, each offered and taken back by the people its quest names. `work`: the next
 * move while it is under way. An errand (nothing to do but get there) has no work: it is ready as soon as it is taken.
 * The tutorial ends with the loot lesson on the Strays job: from there the captain knows the loop.
 */
const JOBS: readonly { quest: string; work?(view: TutorialView): Goal }[] = [
  { quest: "YARD_SPARRING", work: view => inZone(view, "ELLIS_YARD", { text: GOALS.WALK_TO_BAG, where: BAG, cues: { pulses: [BAG] } }) },
  // The first ring is named; after it the ring's marker and the flight keys carry the rest.
  { quest: "YOUR_SHIP", work: view => view.scene === "HELM"
    ? { ...progress(view.character, "YOUR_SHIP", "RINGS") < 1 ? { text: GOALS.FLY_THROUGH_RING } : {}, cues: { pulses: [{ selector: QUEST_MARKER }] } }
    : view.scene === "INTERIOR" ? takeHelm(view) : { ...board(view), cues: padCues(view) } },
  { quest: "PAPERWORK", work: view => inZone(view, "ELLIS_YARD", { text: GOALS.WALK_TO_REGISTRY, where: REGISTRY, cues: { pulses: [REGISTRY] } }) },
  { quest: "REPORT_TO_ROSA" },
  // The attack is named before the first drone only: in a fight, or once one is down, the captain knows it.
  { quest: "STRAYS", work: view => inZone(view, "FARADAY_STATION", view.inCombat || progress(view.character, "STRAYS", "STRAYS_DOWN") > 0 ? {}
    : view.nearDrone ? { keys: ["ability2"], text: GOALS.ATTACK_DRONE }
    : { text: GOALS.WALK_TO_RECOVERY_DECK, where: { at: "enemy", id: "MAINTENANCE_DRONE" } }) },
];
/**
 * The journey's goal: an open conversation's button, ringed with no words, when it offers or takes back one of the
 * journey's jobs (an optional one is the captain's own business), else the first job not done; null past the last.
 * `step`: the job and its stage (`YARD_SPARRING:NONE`), the same however the way there is put, except that a station's
 * reach at the helm is a step of its own: a long flight may outlast the patience, and braking there is the move that matters.
 */
function journey(view: TutorialView): { step: string; goal: Goal } | null {
  if ((view.dialog === "ACCEPT" || view.dialog === "COMPLETE") && JOBS.some(job => job.quest === view.dialogQuest)) {
    const quest = view.dialogQuest!;
    return { step: `${quest}:${stage(view.character, quest)}`, goal: { cues: quest !== JOBS[0]!.quest ? { rings: [DIALOG_BUTTON] }
      : { keys: [{ at: { at: "ui", selector: DIALOG_BUTTON, side: "right", gap: 60 }, keys: ["interact"], label: GOALS.OR_CLICK }], rings: [DIALOG_BUTTON] } } };
  }
  for (const job of JOBS) {
    const at = stage(view.character, job.quest), { giver, turnIn } = CONTENT.quests[job.quest]!;
    if (at === "DONE") continue;
    const step = `${job.quest}:${at}${view.scene === "HELM" && view.helm?.dock ? `@${view.helm.dock.station}` : ""}`;
    if (at === "ACTIVE" && job.work) return { step, goal: job.work(view) };
    // Every job of the journey is offered by someone.
    return { step, goal: meet(view, at === "NONE" ? giver! : turnIn) };
  }
  return null;
}

export const BEATS: readonly Beat[] = [
  // ---- Move: Ellis Yard, before Mara's first job. The camera's and the keyboard's lessons stand together until her
  // conversation first opens, however soon the captain moves; in her reach her prompt is ringed too.
  {
    id: "CONTROLS",
    active: view => atYard(view) && !begun(view.character, "YARD_SPARRING"),
    done: view => view.dialog !== null,
    passed: view => begun(view.character, "YARD_SPARRING"),
    // The mouse's cues on the captain's right, as the hand that holds it: the drag that looks, the one that steers
    // (turns the captain with the view), the wheel. The keyboard's on the left, W then A S D under it, spread so each
    // way's words clear Back's. With Mouselook on the mouse turns without a drag and A and D strafe, so the drags go.
    // Over the head stays clear: it is where the way ahead, and whoever stands there, shows. Played by touch,
    // the stick is ringed with its word on it (every side of it is another control's), and a finger's drag and pinch
    // stand either side of the captain's shoulders, clear of the thumbs' row on a tall screen.
    cues: view => ({
      keys: view.touch ? [
        { at: { at: "captain", right: 2.2, up: 2.2 }, mouse: "drag", label: GOALS.DRAG_TO_LOOK },
        { at: { at: "captain", right: -2.2, up: 2.2 }, mouse: "pinch", label: GOALS.PINCH_TO_ZOOM },
        { at: { at: "ui", selector: TOUCH_STICK, side: "over" }, label: GOALS.MOVE },
      ] : [
        ...view.mouselook ? [] : [
          { at: { at: "captain", right: 2.4, up: 1.5 }, mouse: view.swapCamera ? "right-drag" : "left-drag", label: GOALS.LOOK_AROUND },
          { at: { at: "captain", right: 2.4, up: 1.5, dx: 110 }, mouse: view.swapCamera ? "left-drag" : "right-drag", label: GOALS.STEER },
        ] satisfies KeyCue[],
        { at: { at: "captain", right: 2.4, up: 1.5, ...view.mouselook ? {} : { dx: 55, dy: 85 } }, mouse: "wheel", label: GOALS.ZOOM },
        { at: { at: "captain", right: -3, up: 1.5, dy: -64 }, keys: ["moveForward"], label: GOALS.FORWARD },
        { at: { at: "captain", right: -3, up: 1.5, dx: -80 }, keys: ["turnLeft"], label: view.mouselook ? GOALS.STRAFE_LEFT : GOALS.TURN_LEFT },
        { at: { at: "captain", right: -3, up: 1.5 }, keys: ["moveBack"], label: GOALS.BACK, dim: true },
        { at: { at: "captain", right: -3, up: 1.5, dx: 80 }, keys: ["turnRight"], label: view.mouselook ? GOALS.STRAFE_RIGHT : GOALS.TURN_RIGHT },
      ],
      rings: [...view.touch ? [TOUCH_STICK] : [], ...view.nearMara ? [PROMPT] : []],
      pulses: [{ selector: MARK("MARA_ELLIS") }],
    }),
  },
  // ---- Fight: get close, face the bag, hit it
  {
    id: "PUNCH",
    active: view => atYard(view) && stage(view.character, "YARD_SPARRING") === "ACTIVE",
    done: view => finished(view.character, "YARD_SPARRING"),
    passed: view => finished(view.character, "YARD_SPARRING"),
    // A punch takes the bag itself once it is in reach and in front of the captain: walk up to it, turn to it, then hit.
    cues: view => !view.nearBag ? { keys: [{ at: BAG, keys: ["moveForward"], label: GOALS.WALK_UP }], pulses: [BAG] }
      : !view.facingBag ? { pulses: [BAG] } : { rings: [TILE(1)], pulses: [BAG] },
    goal: view => !view.nearBag ? { text: GOALS.WALK_TO_BAG, where: BAG }
      // With Mouselook on, A and D strafe: the mouse turns the captain.
      : !view.facingBag ? { ...view.mouselook ? {} : { keys: ["turnLeft", "turnRight"] }, text: GOALS.TURN_TO_BAG }
        : { keys: ["ability1"], text: GOALS.PUNCH_BAG },
  },
  // ---- Equip: between Mara's first two jobs, before First Flight is taken: open the sheet and bags, wear the plating
  // with its stats in view, read what it raised, put the windows away
  {
    id: "WEAR_PLATING",
    // A side lesson: at the helm the flight's own lessons come first.
    active: view => view.scene !== "HELM" && stage(view.character, "YARD_SPARRING") === "DONE" && slotOf(view.character, "RIVETED_PLATING") >= 0 && !view.character.equipment.PLATING,
    done: view => !!view.character.equipment.PLATING,
    passed: view => !!view.character.equipment.PLATING || finished(view.character, "YOUR_SHIP"),
    // Wearing it comes before the flight, whoever the captain is talking to: over Mara's offer of First Flight her
    // conversation moves straight on to, and over her again once it is taken, where the way to the pad would stand.
    overDialog: true,
    cues: view => {
      const closed = equipWindows(view, false);
      return closed.length ? { rings: closed.map(window => window.button) } : wearCues(view, "RIVETED_PLATING", view.touch ? GOALS.HOLD_TO_WEAR : GOALS.WEAR_PLATING);
    },
    goal: view => {
      const closed = equipWindows(view, false);
      return closed.length ? windowsGoal("Open", closed) : {};
    },
  },
  {
    // A stat the plating raised: its tip says what the stat does, and the plating's socket lights with its share.
    // The sheet was opened to wear it; closed since, it is opened again first.
    id: "CHARACTER",
    active: view => !!view.character.equipment.PLATING && view.scene !== "HELM",
    done: view => view.statRead,
    passed: view => finished(view.character, "YOUR_SHIP"),
    overDialog: true,
    cues: view => {
      if (!view.characterPanel) return ring(BUTTON("character"));
      const plating = CONTENT.items.RIVETED_PLATING;
      const plates = plating?.kind === "PART" ? Object.keys(plating.stats).map(stat => `.character-panel .character-plate[data-stat="${stat}"]`) : [];
      // Read, the rings stay for its linger; the words go.
      return view.statRead || !plates.length ? { rings: plates }
        : { rings: plates, keys: [{ at: { at: "ui", selector: plates.at(-1)!, side: "right", clear: ".character-panel", gap: 14 }, label: view.touch ? GOALS.TAP_STAT : GOALS.HOVER_STAT, arrow: "◀" }] };
    },
    goal: view => !view.characterPanel ? { keys: ["character"], text: GOALS.OPEN_SHEET } : {},
    linger: true,
  },
  {
    id: "PUT_AWAY",
    active: view => !!view.character.equipment.PLATING && view.scene !== "HELM" && EQUIP_WINDOWS.some(window => window.open(view)),
    done: view => !EQUIP_WINDOWS.some(window => window.open(view)),
    passed: view => finished(view.character, "YOUR_SHIP"),
    overDialog: true,
    cues: view => ({ rings: equipWindows(view, true).map(window => window.close) }),
    goal: view => windowsGoal("Close", equipWindows(view, true)),
  },
  // ---- Fly: First Flight (the pad puts the captain straight at the helm)
  {
    id: "BOARD",
    active: view => atYard(view) && stage(view.character, "YOUR_SHIP") === "ACTIVE",
    done: view => view.scene === "INTERIOR" || view.scene === "HELM",
    passed: view => finished(view.character, "YOUR_SHIP"),
    cues: padCues,
  },
  {
    // Flying keys, so they stand beside the bar as the steering keys do: Shift lit, Brake dim for later. Both say hold,
    // as a tap only nudges the throttle. The first ring stands straight off the nose, so speed is all it asks: both keys
    // stay up for the whole run to it, Brake there for the speed it builds, and crossing it hands over to steering for
    // the turn to the next.
    id: "THROTTLE",
    active: flyingFirstFlight,
    done: view => progress(view.character, "YOUR_SHIP", "RINGS") >= 1,
    passed: view => finished(view.character, "YOUR_SHIP"),
    cues: () => ({ ...ring(THROTTLE_BAR), keys: [
      { at: { at: "ui", selector: THROTTLE_BAR, side: "left", gap: 80 }, keys: ["flightThrottleUp"], label: GOALS.SPEED_UP },
      { at: { at: "ui", selector: THROTTLE_BAR, side: "right", gap: 80 }, keys: ["flightThrottleDown"], label: GOALS.HOLD_TO_BRAKE, dim: true },
    ] }),
  },
  {
    // From the first ring the course turns: the controls stand for the second, third and fourth rings, room to try
    // Mouselook as well as the keys; roll takes their place for the fifth and sixth. G (Mouselook) is one of them, and
    // with it on the same keys read as the helm reads them then: the mouse steers, W and S throttle, A and D roll. The
    // keys gather round the nose as the keyboard lays them out: W and S over it, A and D over the wingtips, G under A,
    // clear of the chat.
    id: "STEER",
    active: view => flyingFirstFlight(view) && progress(view.character, "YOUR_SHIP", "RINGS") >= 1,
    done: view => progress(view.character, "YOUR_SHIP", "RINGS") >= 4,
    passed: view => finished(view.character, "YOUR_SHIP"),
    cues: view => ({ keys: view.mouselook ? [
      { at: { at: "ship", x: -75, y: -160 }, keys: ["flightPitchDown"], label: GOALS.FASTER, arrow: "▲" },
      { at: { at: "ship", x: 75, y: -160 }, keys: ["flightPitchUp"], label: GOALS.SLOWER, arrow: "▼", dim: true },
      { at: { at: "ship", x: -230, y: -70 }, keys: ["flightYawLeft"], label: GOALS.ROLL_LEFT, arrow: "◀" },
      { at: { at: "ship", x: 230, y: -70 }, keys: ["flightYawRight"], label: GOALS.ROLL_RIGHT, arrow: "▶" },
      { at: { at: "ship", x: -230, y: 95 }, keys: ["mouselook"], label: GOALS.KEY_STEER },
    ] : [
      { at: { at: "ship", x: -75, y: -160 }, keys: ["flightPitchDown"], label: GOALS.NOSE_DOWN, arrow: "▼" },
      { at: { at: "ship", x: 75, y: -160 }, keys: ["flightPitchUp"], label: GOALS.NOSE_UP, arrow: "▲" },
      { at: { at: "ship", x: -230, y: -70 }, keys: ["flightYawLeft"], label: GOALS.TURN_LEFT, arrow: "◀" },
      { at: { at: "ship", x: 230, y: -70 }, keys: ["flightYawRight"], label: GOALS.TURN_RIGHT, arrow: "▶" },
      { at: { at: "ship", x: -230, y: 95 }, keys: ["mouselook"], label: GOALS.MOUSE_STEER },
    ], pulses: [{ selector: QUEST_MARKER }] }),
  },
  {
    // Each key says its way; by touch the two pad buttons, side by side with their own glyphs, share one word. With
    // Mouselook on, A and D roll as Steering just taught (the roll keys do as ever), so they are the ones shown.
    id: "ROLL",
    active: view => flyingFirstFlight(view) && progress(view.character, "YOUR_SHIP", "RINGS") >= 4,
    done: view => progress(view.character, "YOUR_SHIP", "RINGS") >= 6,
    passed: view => finished(view.character, "YOUR_SHIP"),
    cues: view => ({ keys: [
      { at: { at: "ship", x: -230, y: -70 }, keys: [view.mouselook ? "flightYawLeft" : "flightRollLeft"], label: view.touch ? GOALS.ROLL : GOALS.ROLL_LEFT },
      { at: { at: "ship", x: 230, y: -70 }, keys: [view.mouselook ? "flightYawRight" : "flightRollRight"], label: view.touch ? GOALS.ROLL : GOALS.ROLL_RIGHT },
    ], pulses: [{ selector: QUEST_MARKER }] }),
  },
  // ---- Customize: Paperwork, then (beamed up for Faraday) the cabin's arcade and the starter Lounge joined in build mode before the flight
  {
    id: "REGISTRY",
    active: view => stage(view.character, "PAPERWORK") === "ACTIVE",
    done: view => finished(view.character, "PAPERWORK"),
    passed: view => finished(view.character, "PAPERWORK"),
    cues: () => ({ ...promptOf(REGISTRY), pulses: [REGISTRY] }),
  },
  {
    // Beamed up for Faraday, the transporter puts the captain at the helm facing the bow, with the doorway the Lounge
    // joins by behind them. Stand up, walk to the Rock Cracker every captain is given (in the Bridge's aft corner beside
    // that doorway, so the walk turns the camera to it) and spin it once. The game hides every surface but the
    // tutorial's rings (arcade.css): Spin is ringed until the wheel first turns, then nothing more. Leaving the game,
    // after a spin or before one, ends the lesson: a captain who closes it is never asked to play again.
    id: "ARCADE",
    active: view => onErrand(view) && view.aboardOwn && view.roomPlaced === false && (view.arcade.open || view.arcade.cabinet !== null),
    done: view => view.arcade.played && !view.arcade.open,
    // Flown off, a room already joined, build mode taken first, today's tries spent, or no cabinet aboard: its moment is over.
    passed: view => flownOff(view) || view.roomPlaced === true || onErrand(view) && view.building
      || !view.arcade.open && (view.arcade.spent || onErrand(view) && view.aboardOwn && view.roomPlaced === false && view.arcade.cabinet === null),
    // Walking to it, a pulse stands on its top, as on every place the journey walks to.
    cues: view => view.arcade.open ? view.arcade.spun || view.arcade.spent ? {} : ring(ARCADE_SPIN)
      : view.arcade.near ? ring(CABIN_PROMPT) : view.scene === "INTERIOR" && view.arcade.cabinet ? { pulses: [CABINET] } : {},
    // In reach, the cabinet's prompt (ringed) says the rest; in the game, its own Spin (ringed) does.
    goal: view => view.scene === "HELM" ? { keys: ["flightLeaveHelm"], text: GOALS.STAND_UP }
      : view.arcade.open || view.arcade.near || !view.arcade.cabinet ? {} : { text: say(GOALS, "WALK_TO_ARCADE", view.arcade.cabinet), where: CABINET },
    step: view => view.scene === "HELM" ? "STAND" : !view.arcade.open ? "WALK" : "PLAY",
  },
  {
    // Then build mode, the catalog's Rooms, the Lounge (every new captain owns it) pressed, which joins it at the open
    // doorway, build mode left; Stand up first for a captain still at the helm (no cabinet aboard, or tries spent).
    // Then the journey's "Walk to the helm" takes the flight on.
    id: "LOUNGE",
    active: view => onErrand(view) && view.aboardOwn && view.roomPlaced !== null && (view.roomPlaced === false || view.building),
    done: view => view.roomPlaced === true && !view.building,
    passed: flownOff,
    // The catalog's Rooms tab, then the Lounge's tile, is ringed.
    cues: view => !view.building || view.roomPlaced ? {} : view.catalogTab === "ROOMS" ? ring(`.build-catalog [data-catalog-room="${STARTER_ROOM}"]`)
      : ring(`.build-catalog [data-catalog-tab="ROOMS"]`),
    goal: view => view.scene === "HELM" ? { keys: ["flightLeaveHelm"], text: GOALS.STAND_UP }
      : !view.building ? { keys: ["buildMode"], text: GOALS.CUSTOMIZE }
      : view.roomPlaced ? { keys: ["buildMode"], text: GOALS.DONE }
      : view.catalogTab === "ROOMS" ? { text: GOALS.PICK_LOUNGE } : { text: GOALS.OPEN_ROOMS },
    step: view => view.scene === "HELM" ? "STAND" : !view.building ? "BUILD" : view.roomPlaced ? "DONE" : view.catalogTab === "ROOMS" ? "PICK" : "ROOMS",
  },
  // ---- Travel: to Faraday, by Quick Warp if the captain likes; flying there passes it
  {
    id: "WARP",
    active: view => view.scene === "HELM" && !!view.helm && onErrand(view),
    done: view => !!view.helm?.warping,
    passed: toFaraday,
    cues: view => view.helm?.quickWarp === "SLOW" ? ring(THROTTLE_BAR) : {},
    // Quick Warp has no prompt of its own, so the goal line carries its key. Where it would be refused, the way there stands.
    goal: view => {
      switch (view.helm?.quickWarp) {
        case "SLOW": return { keys: ["flightThrottleUp"], text: GOALS.FULL_SPEED };
        case "READY": return { keys: ["flightQuickWarp"], text: GOALS.QUICK_WARP };
        default: return undefined;
      }
    },
  },
  // ---- Faraday: a weapon, dodging, a body
  {
    id: "WEAPON",
    active: view => view.scene !== "HELM" && stage(view.character, "REPORT_TO_ROSA") === "DONE" && (slotOf(view.character, "BAYWARD_PULSE_GUN") >= 0 || view.character.weapon?.itemId === "BAYWARD_PULSE_GUN"),
    done: view => !!view.character.weapon,
    passed: view => finished(view.character, "STRAYS"),
    cues: view => view.character.weapon ? { rings: [TILE(1), TILE(2)] } : wearCues(view, "BAYWARD_PULSE_GUN", view.touch ? GOALS.HOLD_TO_EQUIP : GOALS.EQUIP_GUN),
    goal: view => view.character.weapon ? { keys: ["ability1", "ability2"], text: GOALS.NEW_ABILITIES } : view.bags ? {}
      : { keys: ["bag"], text: GOALS.OPEN_BAGS },
    linger: true,
  },
  {
    // Up for the whole drone fight: "Watch for its lunge" until the first lunge winds up at the captain, then "Dodge the
    // lunge" with the strafe keys beside the captain until that drone is down. A wind-up is too short to read a line and
    // react, so the lesson never waits on a dodge: it stands the whole fight, and the next lunges are dodged with it up.
    id: "DODGE",
    active: view => stage(view.character, "STRAYS") === "ACTIVE" && (view.fighting === "MAINTENANCE_DRONE" || view.lunge === "UP"),
    done: view => view.lunge === "OVER",
    passed: view => finished(view.character, "STRAYS"),
    cues: view => view.lunge === "UP" ? { keys: [
      { at: { at: "captain", right: -1.5, up: 1.2 }, keys: ["strafeLeft"] },
      { at: { at: "captain", right: 1.5, up: 1.2 }, keys: ["strafeRight"] },
    ] } : {},
    goal: view => view.lunge === "UP" ? { text: GOALS.DODGE_LUNGE } : { text: GOALS.WATCH_LUNGE },
  },
  {
    // The last lesson: once the captain has looted, they know the loop.
    id: "LOOT",
    // Once the fight is over: a body is no lesson while another drone is hitting the captain. Walked away from the body
    // unlooted, it steps aside until the captain is back beside it.
    active: view => view.scene === "ZONE" && stage(view.character, "STRAYS") === "ACTIVE" && view.loot && !view.inCombat,
    done: view => view.looted,
    passed: view => finished(view.character, "STRAYS"),
    // The loot window stands far from the goal line, so its lesson stands at its button: ringed, the word under it.
    cues: view => view.lootOpen ? { ...ring(TAKE_ALL), keys: [{ at: { at: "ui", selector: TAKE_ALL, side: "below", gap: 44 }, label: view.touch ? GOALS.TAP : GOALS.CLICK, arrow: "▲" }] } : promptOf({ at: "loot" }),
    goal: view => view.lootOpen ? {} : { text: GOALS.WALK_TO_DRONE, where: { at: "loot" } },
  },
];

// ---- Played by touch. A beat names what it teaches by its key; a finger has other controls for the same actions, each
// already on screen. So what a key cue or the goal line would show as a cap is shown as the control itself:
// - the pad's button for the action (Speed, Brake, Jump…) is ringed, a cue's label standing beside it;
// - a push of the stick stands where the cap did;
// - a menu button, an ability tile or a prompt, on screen for every player, is ringed with no cap;
// - what has no touch control (Mouselook) is not taught.
const TOUCH_STICK = "#touch-stick";
/** The right thumb's corner: the pad and the ability bar's arc round it (hud/layout.ts). */
const TOUCH_CORNER = '[data-hud-slot="touch-corner"]';
/** A touch control that presses `action`: on the pad, or in the menu beside the stick (input/touch.ts). */
const TOUCH_BUTTON = (action: Action) => `[data-touch-action="${action}"]`;
const STICK_WAYS: Partial<Record<Action, Arrow>> = {
  moveForward: "▲", moveBack: "▼", turnLeft: "◀", turnRight: "▶", strafeLeft: "◀", strafeRight: "▶",
  flightPitchDown: "▲", flightPitchUp: "▼", flightYawLeft: "◀", flightYawRight: "▶",
};
const PAD_ACTIONS: readonly Action[] = ["jump", "buildMode", "flightThrottleUp", "flightThrottleDown", "flightRollLeft", "flightRollRight", "flightQuickWarp", "flightLeaveHelm"];
const ROW_BUTTONS: Partial<Record<Action, string>> = {
  character: "character", bag: "bags", questLog: "log", map: "map", ship: "ship", social: "social", progress: "progress",
};
/** How a finger presses what `key` names: the stick's push, a control to ring, nothing more to show, or no way at all. */
function touchKey(key: ChipKey): { stick: Arrow } | { ring: string } | "SHOWN" | null {
  if (typeof key !== "string") return "SHOWN";
  const way = STICK_WAYS[key], row = ROW_BUTTONS[key], tile = /^ability(\d+)$/.exec(key);
  if (way) return { stick: way };
  if (PAD_ACTIONS.includes(key)) return { ring: TOUCH_BUTTON(key) };
  if (row) return { ring: BUTTON(row) };
  if (tile) return { ring: TILE(Number(tile[1])) };
  return key === "interact" ? "SHOWN" : null;
}
/** `cues` as a game played by touch shows them (above). */
export function touchCues(cues: Cues): Cues {
  const rings = [...cues.rings ?? []], keys: KeyCue[] = [];
  for (const cue of cues.keys ?? []) {
    if (!cue.keys?.length) { keys.push(cue); continue; }
    const ways = cue.keys.map(touchKey);
    // A cue for what a finger cannot do, or for a prompt that is its own button, says nothing.
    if (ways.some(way => way === null || way === "SHOWN")) continue;
    const sticks = ways.flatMap(way => way && typeof way === "object" && "stick" in way ? [way] : []);
    const ringed = ways.flatMap(way => way && typeof way === "object" && "ring" in way ? [way.ring] : []);
    if (sticks.length) keys.push({ at: cue.at, keys: sticks, ...cue.label ? { label: cue.label } : {}, ...cue.dim ? { dim: true } : {} });
    else if (ringed.length && !cue.dim) {
      // The control to press now is ringed, its words outside the right thumb's corner level with it. The key for later
      // (Brake beside Speed up) has its own button beside the ringed one, its glyph saying what it does: it needs no cue.
      // Two controls with one word (the two rolls, side by side) share it.
      for (const ring of ringed) if (!rings.includes(ring)) rings.push(ring);
      const pad = PAD_ACTIONS.some(action => ringed[0] === TOUCH_BUTTON(action));
      if (cue.label && !(pad && keys.some(placed => placed.label === cue.label && placed.at.at === "ui" && placed.at.clear === TOUCH_CORNER))) {
        keys.push({ at: { at: "ui", selector: ringed[0]!, side: "left", clear: pad ? TOUCH_CORNER : undefined, gap: 14 }, label: cue.label });
      }
    }
  }
  return { ...cues, ...keys.length || cues.keys ? { keys } : {}, ...rings.length || cues.rings ? { rings } : {} };
}
/** `goal` as a game played by touch shows it: the stick's pushes stay in its line; what a ring shows is ringed (`rings`). */
export function touchGoal(goal: Goal): { goal: Goal; rings: readonly string[] } {
  const ways = (goal.keys ?? []).map(touchKey);
  const sticks = ways.flatMap(way => way && typeof way === "object" && "stick" in way ? [way] : []);
  const rings = ways.flatMap(way => way && typeof way === "object" && "ring" in way ? [way.ring] : []);
  const { keys: _keys, cues, ...rest } = goal;
  return { goal: { ...rest, ...sticks.length ? { keys: sticks } : {}, ...cues ? { cues: touchCues(cues) } : {} }, rings };
}
/** The beat that ends the tutorial when it is done or its moment has passed. */
export const FINAL_BEAT = "LOOT";
/** A captain at this level is past the opening, which ends about level 2 (shared/rules.ts PROGRESSION.openingXp). */
const OUTGROWN_LEVEL = 3;

/** The screen between evaluations, as tutorial/index.ts keeps it. */
export interface TutorialScreen {
  /** Beats on screen. */
  showing: ReadonlySet<string>;
  /** Beats on screen already seen done: done holds once seen (a key pressed since the beat began is forgotten as the next begins). */
  finished: ReadonlySet<string>;
  /** Whether a beat done still has its linger on screen. */
  stays(beat: Beat): boolean;
  /**
   * Counts the time a beat about to be taught (by id) has stood on screen, summed over its showings; true once that
   * passes the tutorial's patience: a lesson not followed goes for good.
   */
  outstayed(id: string): boolean;
}
export interface TutorialStep {
  /** The beat on screen, if any: the one being taught, or one done lingering while the next waits. */
  shown: readonly Beat[];
  /** The first beat not yet done whose moment it is: the one being taught. */
  current: Beat | null;
  /**
   * Beats that go now for good: done, on screen (it may end with its moment, a body looted or a room applied) or as its
   * moment comes (unseen), or not followed past the tutorial's patience.
   */
  completed: readonly Beat[];
  /** Beats whose moment passed unseen. */
  passed: readonly string[];
}
/**
 * The first beat not yet done whose moment it is, or before it a done beat still lingering, which holds the screen
 * alone; any whose moment has passed complete. A beat on screen ends when done whether its moment lasts or not, and
 * when it outstays the tutorial's patience, so a captain who leaves the path is never left with it. An open
 * conversation holds the floor: nothing is taught over it but a beat it names (`overDialog`), and a beat on screen
 * steps aside until it closes. From `OUTGROWN_LEVEL` every beat's moment has passed, which ends the tutorial.
 */
export function tutorialStep(view: TutorialView, done: ReadonlySet<string>, screen: TutorialScreen): TutorialStep {
  if (view.character.level >= OUTGROWN_LEVEL)
    return { shown: [], current: null, completed: [], passed: BEATS.filter(beat => !done.has(beat.id)).map(beat => beat.id) };
  const shown: Beat[] = [], completed: Beat[] = [], passed: string[] = [];
  let current: Beat | null = null;
  for (const beat of BEATS) {
    if (done.has(beat.id)) continue;
    if (beat.passed?.(view)) { passed.push(beat.id); continue; }
    if (shown.length || !screen.showing.has(beat.id) && !beat.active(view)) continue;
    if (screen.finished.has(beat.id) || beat.done(view))
      (screen.showing.has(beat.id) && beat.done(view) && screen.stays(beat) ? shown : completed).push(beat);
    else if ((!view.dialog || beat.overDialog) && beat.active(view)) {
      if (screen.outstayed(beat.step ? `${beat.id}:${beat.step(view)}` : beat.id)) completed.push(beat);
      else shown.push(current = beat);
    }
  }
  return { shown, current, completed, passed };
}
/**
 * The goal on screen: the beat's own while it is up, else the journey's (null past its last job). Under a beat the
 * beat's patience rules; alone, the journey's goal goes once its step has outstayed its patience, however the way there
 * was put, until the journey reaches the next step.
 */
export function tutorialGoal(view: TutorialView, step: TutorialStep, outstayed: (id: string) => boolean = () => false): Goal | null {
  if (step.shown.length) return step.shown[0]!.goal?.(view) ?? journey(view)?.goal ?? null;
  const next = journey(view);
  return next && !outstayed(`step ${next.step}`) ? next.goal : null;
}
