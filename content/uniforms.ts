import type { SuitColours } from "../src/shared/suit";

// Station uniforms: the people who work for a station share its Body and Legs
// (the legs accent too), so where someone works reads at a glance; each wears their own helmet, crest, body accent,
// pads, gloves, boots, pack and lights. Independents (Ellis Shipwrights, Calloway Outfitters, travellers) dress as
// they please.

type Uniform = Pick<SuitColours, "body" | "legs" | "legsAccent">;

/** Faraday's trousers: station navy under every department's tunic. */
const FARADAY_NAVY = "#121A2C";
/**
 * Faraday's staff: a department tunic over station navy trousers striped in the department's colour. Command gold
 * (the stores and docks), engineering red (fabrication, heavy lift, recovery), science blue (the reactor) and garden
 * green (the terrace and its water).
 */
export const FARADAY = {
  COMMAND: { body: "#9C7428", legs: FARADAY_NAVY, legsAccent: "#9C7428" },
  ENGINEERING: { body: "#A3352A", legs: FARADAY_NAVY, legsAccent: "#A3352A" },
  SCIENCE: { body: "#3D6690", legs: FARADAY_NAVY, legsAccent: "#3D6690" },
  GARDEN: { body: "#35562C", legs: FARADAY_NAVY, legsAccent: "#35562C" },
} as const satisfies Record<string, Uniform>;

/** Gantry Works' refinery hands: a heat-proof canvas duster over soot graphite, the dock office's terracotta seams. */
export const GANTRY: Uniform = { body: "#8C7A58", legs: "#2E3034", legsAccent: "#A4532F" };

/** Lunar Highport's listening post: frost white like its water tanks over the harbour office's sage, pine seams. */
export const HIGHPORT: Uniform = { body: "#DDE2DC", legs: "#4E6248", legsAccent: "#2E4636" };

/** Sundown's house livery: the hall's cream over deck-chair terracotta, brass seams. */
export const SUNDOWN: Uniform = { body: "#EFE4CC", legs: "#A4532F", legsAccent: "#B8862E" };
