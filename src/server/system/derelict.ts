// Unoccupied derelicts stay frozen and dark while their loot floats round them.
import { REMAINS } from "../../shared/remains";

/**
 * A derelict's expiry (`until`, server ms) and its scattered loot tag (`remains`). Player ships always
 * last REMAINS.ms, even after towing; NPC wrecks may expire sooner once their loot is gone.
 */
export interface Derelict { until: number; remains: string; emptied: boolean }

/** An NPC derelict fallen at `now`, its loot (if any) scattered under tag `remains`. */
export const derelict = (now: number, remains: string, loot: boolean): Derelict =>
  ({ until: now + (loot ? REMAINS.ms : REMAINS.emptiedMs), remains, emptied: !loot });

/** Its loot all gone: it goes REMAINS.emptiedMs after (sooner if its time was already nearer); whether that changed it. */
export function emptied(d: Derelict, now: number): boolean {
  if (d.emptied) return false;
  d.emptied = true;
  const until = Math.min(d.until, now + REMAINS.emptiedMs);
  if (until === d.until) return false;
  d.until = until;
  return true;
}
