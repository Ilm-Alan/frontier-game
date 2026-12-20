// A zone's transporter pads: where a beam-down lands, where a player beams up from, and where a
// defeated player returns. A pad is unlocked by reaching it; the zone's main pad is unlocked from the start.
import type { Vec3 } from "./protocol";
import type { Zone, ZonePad } from "./content/types";

/** Whether `at` stands within `reach` metres of a pad's `position` across the floor, at its height. */
export function padReaches(pad: Readonly<Vec3>, at: Readonly<Vec3>, reach: number): boolean {
  return Math.hypot(at[0] - pad[0], at[2] - pad[2]) <= reach && Math.abs(at[1] - pad[1]) < 1;
}

/** The pad within `reach` metres (a side's `PAD_REACH`, shared/reach.ts): reaching it also unlocks it. */
export function padAt(pads: readonly ZonePad[], at: Readonly<Vec3>, reach: number): ZonePad | null {
  return pads.find(pad => padReaches(pad.position, at, reach)) ?? null;
}

/** The zone's main pad: where a new character arrives, unlocked from the start. */
export function mainPad(zone: Zone): ZonePad {
  return zone.pads.find(pad => pad.main)!;
}

/** The zone's pads a character holds: the main pad, and every other they have reached (`reached`, by id). */
export function unlockedPads(zone: Zone, reached: ReadonlySet<string> | readonly string[]): ZonePad[] {
  return zone.pads.filter(pad => pad.main || ("has" in reached ? reached.has(pad.id) : reached.includes(pad.id)));
}
