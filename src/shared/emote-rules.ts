// When a captain may emote: one set of rules, asked by the shard that decides and by the client that shows the pose
// at the press, so a refusal never differs between the two. Reasons are the shared refusal words.
import { incapacitated } from "./abilities";
import type { Motion } from "./protocol/entities";

/** The least time between one captain's emotes: the same pace as map pings, so the chat line cannot be flooded. */
export const EMOTE_COOLDOWN_MS = 750;
/** Ground speed (m/s) under which a captain is standing still. */
export const EMOTE_STILL = 0.3;

/** What a zone asks of a captain's combat clock before an emote. */
type Fighter = NonNullable<Parameters<typeof incapacitated>[0]> & { defeated: boolean; inCombat: boolean; cast: unknown; queued: unknown };

/**
 * Why a captain on foot in a zone may not emote now, or null. `engaged`: an encounter holds them in a fight;
 * `channelling`: they are working something (a chest, an interactable).
 */
export function zoneEmoteRefusal(combat: Fighter, engaged: boolean, channelling: boolean, now: number): string | null {
  return combat.defeated ? "DEFEATED" : combat.inCombat || engaged ? "IN_COMBAT"
    : combat.cast || combat.queued || channelling ? "BUSY"
    : incapacitated(combat, now) ? "INCAPACITATED" : null;
}

/** Why a captain may not emote in a ship's cabin: only a cabin has a body to move, and not while the ship is in a fight. */
export function cabinEmoteRefusal(aboard: boolean, shipInCombat: boolean): string | null {
  return !aboard ? "WRONG_SCENE" : shipInCombat ? "IN_COMBAT" : null;
}

/** Why a captain in `motion` may not start an emote at `now`, with the last one's cooldown running to `readyAt`, or null. */
export function emoteMotionRefusal(motion: Pick<Motion, "locomotion" | "velocity">, now: number, readyAt: number): string | null {
  if (now < readyAt) return "RATE_LIMITED";
  return motion.locomotion === "AIRBORNE" || Math.hypot(motion.velocity[0], motion.velocity[2]) > EMOTE_STILL ? "NOT_STILL" : null;
}
