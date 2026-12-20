import { describe, expect, test } from "bun:test";
import type { CharacterView, QuestProgress, Stack } from "../../src/shared/protocol";
import { BEATS, FINAL_BEAT, touchCues, touchGoal, tutorialGoal, tutorialStep, type Beat, type Goal, type TutorialView } from "../../src/client/tutorial/beats";

const stack = (itemId: string): Stack => ({ instanceId: itemId, itemId, count: 1 });
type Quests = Record<string, "ACTIVE" | "READY" | "DONE" | Record<string, number>>;
function character(quests: Quests, items: { slots?: string[]; plating?: boolean; weapon?: boolean } = {}): CharacterView {
  const active: QuestProgress[] = [];
  const completedQuestIds: string[] = [];
  for (const [questId, state] of Object.entries(quests)) {
    if (state === "DONE") completedQuestIds.push(questId);
    else active.push({ questId, ready: state === "READY",
      objectives: typeof state === "object" ? Object.entries(state).map(([id, current]) => ({ id, current, required: 99 })) : [] });
  }
  return {
    slots: (items.slots ?? []).map(stack), equipment: items.plating ? { PLATING: stack("RIVETED_PLATING") } : {},
    weapon: items.weapon ? stack("BAYWARD_PULSE_GUN") : null, quests: active, completedQuestIds,
  } as unknown as CharacterView;
}
function view(c: CharacterView, overrides: Partial<TutorialView> = {}): TutorialView {
  return {
    character: c, scene: "ZONE", zone: "ELLIS_YARD", aboardOwn: false, onPad: false, nearMara: false, bags: false, lootOpen: false, characterPanel: false, statRead: false,
    building: false, catalogTab: null, dialog: null, dialogQuest: null, nearHelm: false, helm: null, nearBag: false, facingBag: false,
    inCombat: false, nearDrone: false, fighting: null, lunge: "NONE", loot: false, looted: false, roomPlaced: false,
    arcade: { cabinet: null, near: false, open: false, busy: false, spent: false, played: false, spun: false }, pressed: new Set(), swapCamera: false,
    mouselook: false, touch: false, ...overrides,
  };
}
/** The screen as a moment long past any linger leaves it: nothing done stays. */
const PAST = { showing: new Set<string>(), finished: new Set<string>(), stays: () => false, outstayed: () => false };
/**
 * Plays `moments` in order as the tutorial does, each lasting past any linger: a beat done completes and the moment is
 * judged again. `shown`: the beats taught, in order; `goals`: the goal each moment ends on.
 */
function play(moments: TutorialView[], done = new Set<string>(), outstayed: (id: string) => boolean = () => false) {
  const shown: string[] = [], goals: (Goal | null)[] = [];
  let showing = new Set<string>();
  for (const moment of moments) {
    for (;;) {
      const step = tutorialStep(moment, done, { ...PAST, showing, outstayed });
      for (const id of step.passed) done.add(id);
      for (const beat of step.completed) done.add(beat.id);
      showing = new Set(step.shown.map(beat => beat.id));
      if (step.current && shown.at(-1) !== step.current.id) shown.push(step.current.id);
      if (!step.completed.length) { goals.push(tutorialGoal(moment, step, outstayed)); break; }
    }
  }
  return { shown, done, goals };
}
const helm = (quickWarp: "READY" | null = null, dock: { station: string; stopped: boolean } | null = null, warping = false) =>
  ({ speed: 40, quickWarp, warping, dock });
/** At the helm in the yard's dock, not yet moving: as the transporter leaves a captain. */
const docked = { speed: 0, quickWarp: null, warping: false, dock: { station: "ELLIS", stopped: true } };
const base = { YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "DONE" } as const;
const atHelmOf = (c: CharacterView, extra: Partial<TutorialView> = {}) => view(c, { scene: "HELM", zone: null, aboardOwn: true, helm: helm(), ...extra });
/** The starter cabinet aboard, its game not yet opened. */
const cabinet = { cabinet: "Rock Cracker", near: false, open: false, busy: false, spent: false, played: false, spun: false };
/** Before the cabin's lessons: everything up to the registry. */
const beforeCabin = new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "PUT_AWAY", "BOARD", "THROTTLE", "STEER", "ROLL", "REGISTRY"]);

describe("the opening tutorial", () => {
  test("a new captain is taught one thing at a time, from Mara to the first loot, with a goal at every moment", () => {
    const none = character({});
    const sparring = character({ YARD_SPARRING: "ACTIVE" });
    const sparred = character({ YARD_SPARRING: "READY" });
    const plated = character({ YARD_SPARRING: "DONE" }, { slots: ["RIVETED_PLATING"] });
    const worn = character({ YARD_SPARRING: "DONE" }, { plating: true });
    const flight = (rings: number) => character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: rings } }, { plating: true });
    const flown = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "READY" }, { plating: true });
    const landed = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE" }, { plating: true });
    const paperwork = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "ACTIVE" }, { plating: true });
    const signed = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE" }, { plating: true });
    // Mara's errand has nothing to do but get to Faraday: the server reports it ready as soon as it is taken.
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const armed = character(base, { plating: true, slots: ["BAYWARD_PULSE_GUN"] });
    const strays = (down: number) => character({ ...base, STRAYS: { STRAYS_DOWN: down } }, { plating: true, weapon: true });
    const looted = character({ ...base, STRAYS: { STRAYS_DOWN: 1 } }, { plating: true, weapon: true, slots: ["FUSE_CLIP"] });
    const faraday = { zone: "FARADAY_STATION" };
    const cabin = { scene: "INTERIOR", zone: null, aboardOwn: true } as const;
    const offer = { dialog: "ACCEPT", dialogQuest: "YOUR_SHIP" } as const;
    const moments = [
      view(none), view(none, { pressed: new Set(["moveForward"]) }), view(none, { nearMara: true }), view(none, { dialog: "ACCEPT", dialogQuest: "YARD_SPARRING" }),
      view(sparring), view(sparring, { nearBag: true }), view(sparred), view(sparred, { dialog: "COMPLETE", dialogQuest: "YARD_SPARRING" }),
      // Mara's conversation moves straight on to First Flight: the sheet and bags opened, the plating worn with its stats in view, a stat read and the windows closed before it is taken.
      ...[{}, { bags: true }, { bags: true, characterPanel: true }].map(open => view(plated, { ...offer, ...open })),
      ...[{ bags: true, characterPanel: true }, { bags: true, characterPanel: true, statRead: true }, {}].map(open => view(worn, { ...offer, ...open })),
      view(flight(0)), atHelmOf(flight(0)), atHelmOf(flight(0), { pressed: new Set(["flightThrottleUp"]) }),
      atHelmOf(flight(2)), atHelmOf(flight(4)), atHelmOf(flight(6)),
      atHelmOf(flown), atHelmOf(flown, { helm: helm(null, { station: "ELLIS_YARD", stopped: true }) }), view(flown),
      view(landed), view(paperwork), view(signed), view(errand),
      // Beamed up for Faraday, at the helm in the yard's dock: stand up, walk to the Rock Cracker, spin it once and leave it;
      // then build mode, Rooms, the Lounge pressed and joined, build mode left, back to the helm.
      atHelmOf(errand, { helm: docked, arcade: cabinet }), ...[
        { arcade: cabinet }, { arcade: { ...cabinet, near: true } }, { arcade: { ...cabinet, near: true, open: true, played: true } },
        { arcade: { ...cabinet, near: true, open: true, busy: true, played: true, spun: true } },
        { arcade: { ...cabinet, near: true, open: true, played: true, spun: true } }, { arcade: { ...cabinet, near: true, played: true, spun: true } },
        { building: true, catalogTab: "ALL" }, { building: true, catalogTab: "ROOMS" },
        { building: true, catalogTab: "ROOMS", roomPlaced: true }, { roomPlaced: true }].map(state => view(errand, { ...cabin, ...state })),
      atHelmOf(errand, { roomPlaced: true, helm: docked }), atHelmOf(errand, { roomPlaced: true, helm: helm(null, null, true) }),
      view(errand, faraday), view(armed, faraday), view(armed, { ...faraday, bags: true }), view(strays(0), faraday),
      view(strays(0), { ...faraday, fighting: "MAINTENANCE_DRONE" }), view(strays(0), { ...faraday, fighting: "MAINTENANCE_DRONE", lunge: "UP" }),
      view(strays(1), { ...faraday, lunge: "OVER" }),
      view(strays(1), { ...faraday, loot: true }), view(looted, { ...faraday, looted: true }),
    ];
    const { shown, done, goals } = play(moments);
    expect(shown).toEqual(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "PUT_AWAY", "BOARD", "THROTTLE", "STEER", "ROLL",
      "REGISTRY", "ARCADE", "LOUNGE", "WARP", "WEAPON", "DODGE", "LOOT"]);
    expect(done.has(FINAL_BEAT)).toBe(true);
    expect(goals.flatMap((goal, index) => goal ? [] : [index])).toEqual([]);
    // First Flight's Accept is ringed only once the equip lessons are done and their windows closed.
    // With the windows open the plating's lesson, and the stat's, stand at their windows: the goal line is empty.
    const offered = moments.flatMap((moment, index) => moment.dialogQuest === "YOUR_SHIP" ? [goals[index]?.text ?? goals[index]?.cues?.rings?.[0] ?? null] : []);
    expect(offered).toEqual(["Open your character sheet and bags", "Open your character sheet", null,
      null, "Close your character sheet and bags", ".dialog-panel .dialog-actions button.primary"]);
    const opening = moments.findIndex(moment => moment.dialogQuest === "YOUR_SHIP");
    expect([goals[opening]?.keys, goals[opening + 1]?.keys]).toEqual([["character", "bag"], ["character"]]);
    // Aboard for Faraday: the helm left, the walk to the cabinet (its prompt, then the game, say the rest), build mode,
    // Rooms, the Lounge, build mode left, then the helm.
    const aboard = moments.flatMap((moment, index) => moment.character === errand && moment.aboardOwn ? [goals[index]?.text] : []);
    expect(aboard.slice(0, 11)).toEqual(["Stand up", "Walk to the Rock Cracker", undefined, undefined, undefined, undefined,
      "Customize your ship", "Open Rooms", "Pick the Lounge", "Done", "Walk to the helm"]);
  });

  test("the goal is the next move: walking up to whoever or whatever is next, then the key that does it", () => {
    const goalOf = (moment: TutorialView) => tutorialGoal(moment, tutorialStep(moment, new Set(), PAST));
    const before = new Set(["CONTROLS"]);
    const sparring = character({ YARD_SPARRING: "ACTIVE" });
    const punch = (extra: Partial<TutorialView>) => {
      const moment = view(sparring, extra);
      return tutorialGoal(moment, tutorialStep(moment, before, PAST));
    };
    // Out of reach the goal leads there; in reach and facing, it names the key.
    expect([punch({})?.where, punch({})?.keys]).toEqual([expect.objectContaining({ at: "training" }), undefined]);
    expect(punch({ nearBag: true, facingBag: true })?.keys).toEqual(["ability1"]);
    // Before her first job, Mara is walked to: the goal leads to her, and her own prompt takes over in reach.
    expect(goalOf(view(character({})))?.where).toMatchObject({ at: "npc", id: "MARA_ELLIS" });
    // A stop is one key; on the pad, at the helm in reach, and stopped in dock, the place's own prompt is ringed with no
    // words, as is a conversation's button.
    const errand = character({ ...base, REPORT_TO_ROSA: "READY" });
    const goalAt = (moment: TutorialView) => tutorialGoal(moment, tutorialStep(moment, new Set(BEATS.map(beat => beat.id)), PAST));
    expect(goalAt(atHelmOf(errand, { helm: helm(null, { station: "FARADAY", stopped: false }) }))?.keys).toEqual(["flightThrottleDown"]);
    for (const there of [
      view(errand, { onPad: true }), view(errand, { scene: "INTERIOR", zone: null, aboardOwn: true, nearHelm: true }),
      atHelmOf(errand, { helm: helm(null, { station: "FARADAY", stopped: true }) }),
    ]) {
      const at = goalAt(there);
      expect([at?.text, at?.cues?.rings?.length]).toEqual([undefined, 1]);
    }
    const accepting = goalAt(view(character({}), { dialog: "ACCEPT", dialogQuest: "YARD_SPARRING" }));
    expect([accepting?.text, accepting?.cues?.rings?.length]).toEqual([undefined, 1]);
  });

  test("the goal leads to whoever takes a job back, by way of the pad and the helm when they are elsewhere", () => {
    const where = (goal: Goal | null) => goal?.where ?? null;
    const goalOf = (moment: TutorialView) => tutorialGoal(moment, tutorialStep(moment, new Set(BEATS.map(beat => beat.id)), PAST));
    expect(where(goalOf(view(character({ YARD_SPARRING: "READY" }))))).toMatchObject({ at: "npc", id: "MARA_ELLIS" });
    const errand = character({ ...base, REPORT_TO_ROSA: "READY" });
    expect(where(goalOf(view(errand)))).toMatchObject({ at: "pad" });
    const flying = goalOf(atHelmOf(errand)), docked = goalOf(atHelmOf(errand, { helm: helm(null, { station: "FARADAY", stopped: true }) }));
    expect([where(flying), where(docked), flying?.text === docked?.text]).toEqual([null, null, false]);
    expect(where(goalOf(view(errand, { zone: "FARADAY_STATION" })))).toMatchObject({ at: "npc", id: "ROSA_ELLIS" });
  });

  test("the camera and walking lessons stay up, however the captain moves, until Mara's conversation opens", () => {
    const newCaptain = character({});
    const moved = tutorialStep(view(newCaptain, { pressed: new Set(["moveForward", "turnLeft"]), nearMara: true }), new Set(), PAST);
    const talking = tutorialStep(view(newCaptain, { dialog: "ACCEPT", dialogQuest: "YARD_SPARRING" }), new Set(), PAST);
    expect([moved.current?.id, talking.completed.map(beat => beat.id)]).toEqual(["CONTROLS", ["CONTROLS"]]);
  });

  test("a captain who leaves the path is never left with a lesson or goal: past its patience each goes, the lesson for good", () => {
    const idle = view(character({}));
    const left = tutorialStep(idle, new Set(), { ...PAST, outstayed: id => id === "CONTROLS" });
    expect([left.shown, left.completed.map(beat => beat.id)]).toEqual([[], ["CONTROLS"]]);
    // At every stage, a lesson or goal that outstays leaves nothing on screen.
    const plated = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "ACTIVE" }, { slots: ["RIVETED_PLATING"] });
    const { shown, goals } = play([
      idle, view(character({ YARD_SPARRING: "ACTIVE" }), { nearBag: true, facingBag: true }), view(plated), view(plated, { bags: true }),
      atHelmOf(character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: 0 } }, { plating: true })),
      view(character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE" }, { plating: true })),
      atHelmOf(character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true })),
      view(character(base, { plating: true, slots: ["BAYWARD_PULSE_GUN"] }), { zone: "FARADAY_STATION" }),
    ], new Set(), () => true);
    expect([shown, goals.filter(goal => goal !== null)]).toEqual([[], []]);
  });

  test("an ignored step goes however the way there is put, and the journey's next step has its own patience", () => {
    const all = new Set(BEATS.map(beat => beat.id)), spent = new Set<string>();
    const goalOf = (moment: TutorialView, outstayed: (id: string) => boolean) => tutorialGoal(moment, tutorialStep(moment, all, PAST), outstayed);
    const skipper = character({});
    expect(goalOf(atHelmOf(skipper), id => !!spent.add(id))).toBeNull();
    for (const elsewhere of [view(skipper, { zone: "FARADAY_STATION" }), view(skipper, { scene: "INTERIOR", zone: null, aboardOwn: true }), view(skipper)])
      expect(goalOf(elsewhere, id => spent.has(id))).toBeNull();
    expect(goalOf(view(character({ YARD_SPARRING: "ACTIVE" })), id => spent.has(id))?.text).toBe("Walk to the training bag");
    // A flight to Faraday that outlasts the patience still says to brake on reaching the station.
    const errand = character({ ...base, REPORT_TO_ROSA: "READY" });
    expect(goalOf(atHelmOf(errand), id => !!spent.add(id))).toBeNull();
    const arriving = goalOf(atHelmOf(errand, { helm: helm(null, { station: "FARADAY", stopped: false }) }), id => spent.has(id));
    expect(arriving?.keys).toEqual(["flightThrottleDown"]);
  });

  test("a captain past the opening's levels is past the tutorial: every beat passes, the last with it", () => {
    const at = (level: number) => tutorialStep(view({ ...character({}), level }), new Set(), PAST);
    expect(at(2).current?.id).toBe("CONTROLS");
    expect([at(3).shown, at(3).passed]).toEqual([[], BEATS.map(beat => beat.id)]);
    expect(at(3).passed).toContain(FINAL_BEAT);
  });

  test("only the journey's own jobs ask to be accepted: an optional offer leaves the goal on the next step", () => {
    const met = character(base, { plating: true, weapon: true });
    const at = (dialogQuest: string) => {
      const moment = view(met, { zone: "FARADAY_STATION", dialog: "ACCEPT", dialogQuest });
      return tutorialGoal(moment, tutorialStep(moment, new Set(BEATS.map(beat => beat.id)), PAST));
    };
    expect(at("SET_ASIDE")?.where).toMatchObject({ at: "npc", id: "ROSA_ELLIS" });
    const offered = at("STRAYS");
    expect([offered?.where, offered?.cues?.rings?.length]).toEqual([undefined, 1]);
  });

  test("a conversation holds the floor, but wearing the plating is taught over any: talking to Mara again never puts the way to the pad first", () => {
    const before = new Set(["CONTROLS", "PUNCH"]);
    const sparring = view(character({ YARD_SPARRING: "ACTIVE" }), { dialog: "OTHER", nearBag: true, facingBag: true });
    const during = tutorialStep(sparring, new Set(["CONTROLS"]), { ...PAST, showing: new Set(["PUNCH"]) });
    expect([during.current, during.shown, during.completed, !!tutorialGoal(sparring, during)]).toEqual([null, [], [], true]);
    const plated = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "ACTIVE" }, { slots: ["RIVETED_PLATING"] });
    const talking = view(plated, { dialog: "OTHER" }), step = tutorialStep(talking, before, PAST);
    expect([step.current?.id, tutorialGoal(talking, step)?.text]).toEqual(["WEAR_PLATING", "Open your character sheet and bags"]);
  });

  test("a done beat that lingers holds the screen alone while the next waits; a clear act already done ends unseen", () => {
    const worn = character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: 0 } }, { plating: true });
    const before = new Set(["CONTROLS", "PUNCH", "WEAR_PLATING"]);
    const timeLeft = { showing: new Set(["CHARACTER"]), finished: new Set<string>(), stays: (beat: Beat) => !!beat.linger, outstayed: () => false };
    const lingering = tutorialStep(view(worn, { characterPanel: true, statRead: true }), before, timeLeft);
    expect([lingering.shown.map(beat => beat.id), lingering.current]).toEqual([["CHARACTER"], null]);
    const up = tutorialStep(view(worn), before, { ...timeLeft, finished: new Set(["CHARACTER"]), stays: () => false });
    expect([up.completed.map(beat => beat.id), up.current?.id]).toEqual([["CHARACTER"], "BOARD"]);
    // Moving off the stat it pointed at ends it at once, time left or not: the next step comes on, not the first again.
    const closed = tutorialStep(view(worn), before, { ...timeLeft, finished: new Set(["CHARACTER"]) });
    expect([closed.completed.map(beat => beat.id), closed.current?.id]).toEqual([["CHARACTER"], "BOARD"]);
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const placed = tutorialStep(view(errand, { scene: "INTERIOR", zone: null, aboardOwn: true, roomPlaced: true }), new Set([...before, "CHARACTER", "BOARD", "THROTTLE", "STEER", "ROLL", "REGISTRY"]),
      { ...timeLeft, showing: new Set(["LOUNGE"]) });
    expect([placed.shown, placed.completed.map(beat => beat.id)]).toEqual([[], ["LOUNGE"]]);
  });

  test("beamed up with a side lesson still open, the flight's own lessons come first; it waits for the ground", () => {
    const unworn = character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: 0 } }, { slots: ["RIVETED_PLATING"] });
    const before = new Set(["CONTROLS", "PUNCH"]);
    expect(tutorialStep(atHelmOf(unworn), before, PAST).current?.id).toBe("THROTTLE");
    expect(tutorialStep(view(unworn), before, PAST).current?.id).toBe("WEAR_PLATING");
  });

  test("First Flight: the throttle lasts the straight run to the first ring, steering the turns to the fourth, roll to the sixth", () => {
    const flight = (rings: number) => character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: rings } }, { plating: true });
    const before = new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "PUT_AWAY", "BOARD"]);
    // Speeding up does not end the throttle's lesson: it stands the whole run to the first ring, unless left there past its patience.
    const flying = atHelmOf(flight(0), { pressed: new Set(["flightThrottleUp"]), helm: { ...helm(), speed: 150 } });
    expect(tutorialStep(flying, before, PAST).current?.id).toBe("THROTTLE");
    expect(tutorialStep(flying, before, { ...PAST, outstayed: id => id === "THROTTLE" }).completed.map(beat => beat.id)).toEqual(["THROTTLE"]);
    const through = tutorialStep(atHelmOf(flight(1)), before, { ...PAST, showing: new Set(["THROTTLE"]) });
    expect([through.completed.map(beat => beat.id), through.current?.id]).toEqual([["THROTTLE"], "STEER"]);
    const taught = [0, 1, 2, 3, 4, 5, 6].map(rings => play([atHelmOf(flight(rings))], new Set(before)).shown.join());
    expect(taught).toEqual(["THROTTLE", "STEER", "STEER", "STEER", "ROLL", "ROLL", ""]);
  });

  test("every beat whose moment has passed goes, done or not", () => {
    // A pilot who never rolls: once the rings are flown, Roll is gone and the journey's way home stands alone.
    const flown = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "READY" }, { plating: true });
    const { shown, done } = play([atHelmOf(flown)],
      new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "BOARD", "THROTTLE", "STEER"]));
    expect(shown).toEqual([]);
    expect(done.has("ROLL")).toBe(true);
    // A captain who flies off without the Lounge: out of the yard's dock at speed passes it, and Warp shows.
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const skipped = play([atHelmOf(errand, { roomPlaced: false })],
      new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "BOARD", "THROTTLE", "STEER", "ROLL", "REGISTRY"]));
    expect(skipped.shown).toEqual(["WARP"]);
    // A captain already at a drone's body in Faraday skips everything before the loot lesson.
    const along = character({ ...base, STRAYS: { STRAYS_DOWN: 1 } }, { plating: true, weapon: true });
    expect(tutorialStep(view(along, { zone: "FARADAY_STATION", loot: true }), new Set(), PAST).current?.id).toBe("LOOT");
  });

  test("Warp is offered once: flying to Faraday without it passes it for good", () => {
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const before = new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "BOARD", "THROTTLE", "STEER", "ROLL", "REGISTRY", "LOUNGE"]);
    // Where Quick Warp would be refused, the way to Faraday stands under the lesson.
    const refused = atHelmOf(errand, { roomPlaced: true });
    const step = tutorialStep(refused, before, PAST);
    expect([step.current?.id, tutorialGoal(refused, step)?.text]).toEqual(["WARP", "Fly to Faraday Station"]);
    const { shown, done } = play([
      atHelmOf(errand, { roomPlaced: true }),
      atHelmOf(errand, { helm: helm(null, { station: "FARADAY", stopped: false }), roomPlaced: true }),
    ], before);
    expect(shown).toEqual(["WARP"]);
    expect(done.has("WARP")).toBe(true);
    expect(tutorialStep(atHelmOf(errand, { roomPlaced: true }), done, PAST).current).toBeNull();
  });

  test("the Lounge lesson: its cues ring the catalog's Rooms tab, then the Lounge, then nothing once it is joined; arriving standing skips Stand up; it never blocks the journey", () => {
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const before = new Set(["CONTROLS", "PUNCH", "WEAR_PLATING", "CHARACTER", "BOARD", "THROTTLE", "STEER", "ROLL", "REGISTRY"]);
    const cabin = { scene: "INTERIOR", zone: null, aboardOwn: true, building: true, catalogTab: "ALL" } as const;
    const cuesOf = (moment: TutorialView) => tutorialStep(moment, before, PAST).current?.cues(moment).rings;
    expect([cuesOf(view(errand, cabin)), cuesOf(view(errand, { ...cabin, catalogTab: "ROOMS" })), cuesOf(view(errand, { ...cabin, catalogTab: "ROOMS", roomPlaced: true }))])
      .toEqual([['.build-catalog [data-catalog-tab="ROOMS"]'], ['.build-catalog [data-catalog-room="LOUNGE"]'], undefined]);
    // Arrived standing in the cabin, the first move is build mode.
    const standing = view(errand, { scene: "INTERIOR", zone: null, aboardOwn: true });
    expect(tutorialGoal(standing, tutorialStep(standing, before, PAST))?.text).toBe("Customize your ship");
    // Patience counts each step afresh: two minutes on each of its steps keeps it up; a step not followed past it ends it.
    const stood = new Map<string, number>();
    const minutes = (n: number) => (id: string) => { stood.set(id, (stood.get(id) ?? 0) + n); return stood.get(id)! >= 3; };
    const steps = [atHelmOf(errand, { helm: docked }), standing, view(errand, cabin), view(errand, { ...cabin, catalogTab: "ROOMS" })];
    expect(steps.map(moment => tutorialStep(moment, before, { ...PAST, showing: new Set(["LOUNGE"]), outstayed: minutes(2) }).current?.id))
      .toEqual(["LOUNGE", "LOUNGE", "LOUNGE", "LOUNGE"]);
    const left = tutorialStep(standing, before, { ...PAST, showing: new Set(["LOUNGE"]), outstayed: minutes(2) });
    expect([left.completed.map(beat => beat.id), tutorialGoal(standing, left)?.text]).toEqual([["LOUNGE"], "Walk to the helm"]);
    // Not yet on Mara's errand (aboard for anything else), it waits.
    const signed = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE" }, { plating: true });
    expect(tutorialStep(view(signed, { scene: "INTERIOR", zone: null, aboardOwn: true }), before, PAST).current).toBeNull();
  });

  test("the Rock Cracker lesson: its prompt, Spin until the wheel first turns, then nothing; leaving ends it; skipped where it has no moment", () => {
    const errand = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE", REPORT_TO_ROSA: "READY" }, { plating: true });
    const at = (arcade: Partial<TutorialView["arcade"]>, extra: Partial<TutorialView> = {}) =>
      view(errand, { scene: "INTERIOR", zone: null, aboardOwn: true, arcade: { ...cabinet, ...arcade }, ...extra });
    const ringsOf = (moment: TutorialView) => {
      const step = tutorialStep(moment, beforeCabin, PAST);
      return [step.current?.id, step.current?.cues(moment).rings];
    };
    expect([ringsOf(at({})), ringsOf(at({ near: true })), ringsOf(at({ open: true, played: true })),
      ringsOf(at({ open: true, busy: true, played: true, spun: true })), ringsOf(at({ open: true, played: true, spun: true }))]).toEqual([
      ["ARCADE", undefined], ["ARCADE", [".cabin-prompt"]], ["ARCADE", [".arcade-stage .arcade-spin"]], ["ARCADE", undefined],
      ["ARCADE", undefined]]);
    // Closed with tries still in hand, it is done: the next lesson comes on and the game is never asked for again.
    const early = play([at({ open: true, played: true }), at({ played: true }), at({ near: true, played: true })], new Set(beforeCabin));
    expect([early.shown, early.done.has("ARCADE"), early.goals.at(-1)?.text]).toEqual([["ARCADE", "LOUNGE"], true, "Customize your ship"]);
    // Build mode taken first, today's tries already spent, no cabinet aboard: it passes unseen and the Lounge is taught.
    for (const skipped of [at({}, { building: true, catalogTab: "ALL" }), at({ spent: true }), at({ cabinet: null })]) {
      const step = tutorialStep(skipped, beforeCabin, PAST);
      expect([step.passed, step.current?.id]).toEqual([["ARCADE"], "LOUNGE"]);
    }
    // Not yet on Mara's errand, it waits, whatever the cabin holds.
    const signed = character({ YARD_SPARRING: "DONE", YOUR_SHIP: "DONE", PAPERWORK: "DONE" }, { plating: true });
    expect(tutorialStep(view(signed, { scene: "INTERIOR", zone: null, aboardOwn: true, arcade: cabinet }), beforeCabin, PAST).current).toBeNull();
  });

  test("Dodge stands through a drone fight: watch until the first lunge, then dodge with the keys until that drone is down", () => {
    const before = new Set(BEATS.slice(0, BEATS.findIndex(beat => beat.id === "DODGE")).map(beat => beat.id));
    const strays = character({ ...base, STRAYS: { STRAYS_DOWN: 0 } }, { plating: true, weapon: true });
    const at = (extra: Partial<TutorialView>) => view(strays, { zone: "FARADAY_STATION", ...extra });
    const keysOf = (moment: TutorialView) => tutorialStep(moment, before, PAST).current?.cues(moment).keys?.flatMap(cue => cue.keys ?? []);
    expect(tutorialStep(at({ nearDrone: true }), before, PAST).current).toBeNull();
    const fight = at({ inCombat: true, fighting: "MAINTENANCE_DRONE" });
    expect([tutorialStep(fight, before, PAST).current?.id, keysOf(fight)]).toEqual(["DODGE", undefined]);
    expect(keysOf({ ...fight, lunge: "UP" })).toEqual(["strafeLeft", "strafeRight"]);
    // A lunge aimed at the captain teaches with no drone selected, and stays up, keys and all, until that drone is down.
    const lunged = at({ inCombat: true, lunge: "UP" });
    expect([tutorialStep(lunged, before, PAST).current?.id, keysOf(lunged)]).toEqual(["DODGE", ["strafeLeft", "strafeRight"]]);
    const fought = play([fight, { ...fight, lunge: "UP" }, at({ lunge: "UP" }), at({ lunge: "OVER" })], new Set(before));
    expect([fought.shown, fought.goals.slice(0, 3).map(goal => goal?.text), fought.done.has("DODGE")])
      .toEqual([["DODGE"], ["Watch for its lunge", "Dodge the lunge", "Dodge the lunge"], true]);
    // A drone down before it lunged leaves the lesson for the next fight.
    expect(play([fight, at({})], new Set(before)).done.has("DODGE")).toBe(false);
    const cleared = character({ ...base, STRAYS: "READY" }, { plating: true, weapon: true });
    expect(tutorialStep(view(cleared, { zone: "FARADAY_STATION", fighting: "MAINTENANCE_DRONE" }), before, PAST).passed).toContain("DODGE");
  });

  test("the loot lesson ends with a take, not with walking away from the body", () => {
    const before = new Set(BEATS.filter(beat => beat.id !== FINAL_BEAT).map(beat => beat.id));
    const strays = character({ ...base, STRAYS: { STRAYS_DOWN: 1 } }, { plating: true, weapon: true });
    const at = (extra: Partial<TutorialView>) => view(strays, { zone: "FARADAY_STATION", ...extra });
    const left = play([at({ loot: true }), at({}), at({ loot: true })], new Set(before));
    expect([left.shown, left.done.has(FINAL_BEAT)]).toEqual([["LOOT"], false]);
    expect(play([at({ loot: true }), at({ looted: true })], new Set(before)).done.has(FINAL_BEAT)).toBe(true);
  });

  test("the drone attack is named before the first drone only, not again at the next one", () => {
    const all = new Set(BEATS.map(beat => beat.id));
    const goalAt = (down: number) => {
      const moment = view(character({ ...base, STRAYS: { STRAYS_DOWN: down } }, { plating: true, weapon: true }), { zone: "FARADAY_STATION", nearDrone: true });
      return tutorialGoal(moment, tutorialStep(moment, all, PAST));
    };
    expect([goalAt(0)?.keys, goalAt(1)?.text]).toEqual([["ability2"], undefined]);
  });

  test("played by touch, a lesson shows a finger's controls: the stick's pushes, the pad's buttons ringed, and nothing a finger cannot do", () => {
    const beat = (id: string) => BEATS.find(beat => beat.id === id)!;
    const flight = (rings: number) => atHelmOf(character({ YARD_SPARRING: "DONE", YOUR_SHIP: { RINGS: rings } }, { plating: true }), { touch: true });
    // The throttle: Speed is ringed with its words beside the pad; Brake, for later, is the button next to it and has no cue.
    const throttle = touchCues(beat("THROTTLE").cues(flight(0)));
    expect(throttle.rings).toContain('[data-touch-action="flightThrottleUp"]');
    expect(throttle.rings).not.toContain('[data-touch-action="flightThrottleDown"]');
    expect(throttle.keys!.map(cue => [cue.keys, cue.label])).toEqual([[undefined, "Hold to speed up"]]);
    // Steering: the stick's four pushes round the ship, each saying what the nose does; Mouselook has no finger.
    expect(touchCues(beat("STEER").cues(flight(1))).keys!.map(cue => [cue.keys, cue.label])).toEqual([
      [[{ stick: "▲" }], "Nose down"], [[{ stick: "▼" }], "Nose up"], [[{ stick: "◀" }], "Turn left"], [[{ stick: "▶" }], "Turn right"],
    ]);
    // Roll: both of the pad's roll buttons are ringed and share the one word beside the pad.
    const roll = touchCues(beat("ROLL").cues(flight(4)));
    expect(roll.rings).toEqual(['[data-touch-action="flightRollLeft"]', '[data-touch-action="flightRollRight"]']);
    expect(roll.keys!.map(cue => [cue.keys, cue.label])).toEqual([[undefined, "Roll"]]);
    // The goal line keeps a stick's pushes and rings what a button does, with no cap of its own.
    expect(touchGoal({ keys: ["turnLeft", "turnRight"], text: "Turn to face the bag" }).goal.keys).toEqual([{ stick: "◀" }, { stick: "▶" }]);
    expect(touchGoal({ keys: ["flightLeaveHelm"], text: "Stand up" })).toEqual({ goal: { text: "Stand up" }, rings: ['[data-touch-action="flightLeaveHelm"]'] });
    expect(touchGoal({ keys: ["character", "bag"], text: "Open your character sheet and bags" }).rings).toEqual(['#buttons [data-button="character"]', '#buttons [data-button="bags"]']);
    // The first lesson names the stick, a drag and a pinch, and no key or mouse.
    const first = beat("CONTROLS").cues(view(character({}), { touch: true }));
    expect(first.keys!.map(cue => cue.mouse ?? cue.label)).toEqual(["drag", "pinch", "Move"]);
    expect(first.rings).toEqual(["#touch-stick"]);
  });
});
