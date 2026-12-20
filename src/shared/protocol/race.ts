// Race's ops: explicit proximity-checked beginning, leaving, and authoritative start, gate, finish and end events.
// SPACE_COMMANDS includes RACE_COMMANDS.
// The courses and the gate math are shared (shared/race.ts) so the client draws the gates and predicts the clock.
import type { Commands } from "./envelope";
import { finite, id, optional, shape } from "./envelope";

export type RaceMedal = "GOLD" | "SILVER" | "BRONZE";
/** Why a race ended unpaid: INTERACTION, left with Interact or for another course; LEFT, beyond RACE.leaveReach of every gate (shared/race.ts). */
export type RaceEndReason = "INTERACTION" | "LEFT" | "FLIGHT_PATH" | "TIMEOUT" | "DESTROYED";
/** The race you are flying: gate 0 and null clock while armed; crossing the first ring starts the clock. */
export interface RaceRun { raceId: string; gate: number; startedAt: number | null }

export const RACE_COMMANDS: Commands = {
  race_begin: (d) => shape(d, ["raceId"]) && id(d.raceId),
  race_leave: (d) => shape(d, []),
};

/** Dev ops (`dev { op: "system.<name>" }`, `--dev` only) and their argument checks. */
export const RACE_DEV_ARGS = {
  race: (a: Record<string, unknown>) => shape(a, ["raceId"], ["gate", "elapsed"]) && id(a.raceId) &&
    optional(a, "gate", (g) => finite(g, 100) && Number.isInteger(g) && (g as number) >= 0) &&
    optional(a, "elapsed", (e) => finite(e, 3_600_000) && (e as number) >= 0),
  best: (a: Record<string, unknown>) => shape(a, ["raceId", "ms"]) && id(a.raceId) &&
    (a.ms === null || (finite(a.ms, 3_600_000) && (a.ms as number) > 0)),
} as const;

declare module "./entities" {
  interface ServerEvents {
    /**
 * The race is armed: `gate` is the next gate; the clock (server ms) starts as you cross gate 0 (null till then), or
 * ran from arming at a later gate (dev op); `best` your best on the course (ms), null before any finish.
     */
    race_armed: { raceId: string; gate: number; startedAt: number | null; best: number | null };
    /** Gate `index` crossed: `at` ms since the start (null for gate 0), `split` ms against your best's time there (null without one). */
    race_gate: { raceId: string; index: number; at: number | null; split: number | null };
    /**
     * A finish in `ms`, sent once it has paid: best/medal, the base credits every completion pays and the once-only medal
     * bonus credits, and the XP actually paid of each (none past the level cap). The finish's chat line says this pay; no
     * other receipt does. `byName` null means you finished; otherwise a nearby wingmate did.
     */
    race_done: { raceId: string; ms: number; best: number; medal: RaceMedal | null; credits: number; xp: number; bonusCredits: number; bonusXp: number; byName: string | null };
    /** The race ended unpaid. */
    race_ended: { raceId: string; reason: RaceEndReason };
  }
  interface ClientCommands {
    /** Ends your race unpaid; nothing when you have none. */
    race_leave: Record<string, never>;
  }
}
