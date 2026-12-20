// Which mark stands for which concept, and in which colour role, on every surface that draws it: the star chart, the helm's
// markers, the ground map and the world's markers. A surface asks here instead of choosing a glyph inline, so one concept
// never wears two symbols. Glyph geometry is hud/marks.ts; this is only the choice.
import type { MarkName } from "./marks";
import { SOL } from "../../shared/space";

/**
 * A colour role names what a mark's colour says, not a colour: `place` is chalk and steel, never gold or red;
 * `quest` is the quest's ochre; `dim` a quest's work not yet to hand in; `object` a physical thing in space, grey whatever
 * its stance; `medal` a race's medals; `ping` a captain's call; `self` you, in your own frame's colour.
 */
export type ColourRole = "place" | "activity" | "quest" | "dim" | "object" | "medal" | "ping" | "unknown" | "course" | "self";

export interface SymbolChoice { mark: MarkName; role: ColourRole }

/** Authored physical identities, never inferred from what activities happen to be available. An orbital structure's is its record's (`mark`, content/systems/sol.ts). */
const PLACE_MARKS: Readonly<Record<string, MarkName>> = {
  EARTH: "earth",
  LUNA: "luna",
  MARS: "mars",
  VENUS: "venus",
  CERES: "ceres",
  SUN: "sun",
  ELLIS_SPLIT_BOOSTER: "booster",
  ELLIS_GREENHOUSE: "greenhouse",
  GANTRY_SPOIL_STACKS: "spoil",
  GANTRY_SPILLED_HOPPER: "hopper",
  KESTREL_TELESCOPE: "telescope",
  KESTREL_ENGINE_SOCKETS: "engineMounts",
  OUTER_SATELLITE_SNARE: "snare",
  OUTER_GIANTS_BERTH: "berth",
  TRANSFER_LIFEBOATS: "lifeboats",
  LUNAR_TUG: "lifeboats",
  LUNAR_LIGHTER: "lifeboats",
  HIGHPORT_TENDER: "lifeboats",
  LUNAR_STASH: "lifeboats",
  TRANSFER_WATER_CANISTER: "waterTrail",
  OUTER_MARKER: "rangefinder",
  TRANQUILITY_BEACON: "lantern",
  GANTRY_ROCKS: "field",
  SLAG_DRIFT: "field",
  HAULERS_SPILL: "wreck",
  THE_SCRAPLINE: "field",
  SPENT_STAGES: "field",
  FROST_VERGE: "field",
  BREAKWATER_ICE: "field",
  KESTREL_WRECK: "wreck",
  LAGRANGE_DRIFT: "field",
  TYCHO_BELT: "field",
  RIM_WRECKAGE: "wreck",
  THE_RIME: "field",
  OCHRE_VEIL: "field",
  THE_BREAKERS: "wreck",
  SCATTERED_FREIGHT: "wreck",
  THE_SCREE: "field",
  PHOBOS_SHOAL: "field",
  CERES_REACH: "field",
  HALCYON_WRECK: "wreck",
  SUN_DIPPER: "wreck",
};

const sym = (mark: MarkName, role: ColourRole): SymbolChoice => ({ mark, role });

/** The concepts, each with its states; a state is a place's id, or one of the listed names. */
export const SYMBOLS = {
  /** A race's start beacon and its medals. */
  race: {
    START: sym("race", "activity"), GOLD: sym("medalGold", "medal"), SILVER: sym("medalSilver", "medal"),
    BRONZE: sym("medalBronze", "medal"), NONE: sym("medalNone", "medal"),
  },
  /** What a place offers to do, where the place itself is not drawn (a marker for a race beacon or a transporter; never a place's own art). */
  activity: {
    GATHERING: sym("gathering", "activity"), COMBAT: sym("combat", "activity"), RACE: sym("race", "activity"), TRANSPORTER: sym("transporter", "activity"),
  },
  /** A quest's work: its objective, a giver with an offer, a giver waiting on work, a giver to report to. */
  quest: {
    OBJECTIVE: sym("objective", "quest"), OFFER: sym("offer", "quest"), INCOMPLETE: sym("report", "dim"), READY: sym("report", "quest"),
  },
  /** What the helm draws for a marker of this kind, when nothing more particular names it. */
  contact: {
    BODY: sym("unknown", "unknown"), WAYPOINT: sym("beacon", "course"), HOSTILE: sym("hostile", "object"), SHIP: sym("ship", "object"),
    RESOURCE: sym("mineral", "object"), GUIDE: sym("objective", "quest"),
  },
  /** A captain's ping, and the arrow that points the way to a course. */
  call: { PING: sym("ping", "ping"), POINTER: sym("pointer", "course") },
  /** You, on the ground map and the star map alike, on foot or at the helm. */
  self: { YOU: sym("you", "self") },
} as const satisfies Record<string, Record<string, SymbolChoice>>;

type Table = typeof SYMBOLS;
export type SymbolConcept = keyof Table | "place";
type StateOf<C extends SymbolConcept> = C extends keyof Table ? keyof Table[C] : string;

/** A quest marker's symbol: a giver by its state, or the work itself (an objective). The ground map, nameplates and world markers all read it. */
export function questMarkSymbol(marker: { kind: string; contactState?: "OFFER" | "INCOMPLETE" | "READY" }): SymbolChoice {
  return symbolFor("quest", marker.kind === "CONTACT" ? marker.contactState! : "OBJECTIVE");
}

/** A place not yet discovered shows only that it is there. */
const UNKNOWN: SymbolChoice = sym("unknown", "unknown");

/**
 * The mark and colour role for `concept` in `state`. A `place`'s state is its id (its own artwork), or "UNKNOWN" until it is
 * found; every other concept lists its states in SYMBOLS.
 */
export function symbolFor<C extends SymbolConcept>(concept: C, state: StateOf<C>): SymbolChoice {
  if (concept === "place") return state === "UNKNOWN" ? UNKNOWN : sym(placeMark(state as string), "place");
  return (SYMBOLS[concept as keyof Table] as Record<string, SymbolChoice>)[state as string]!;
}

/** The chart and helm use this exact identity and artwork at every size. */
export function placeMark(id: string): MarkName {
  return (PLACE_MARKS[id] ?? SOL.structures.find(structure => structure.id === id)?.mark) as MarkName;
}
