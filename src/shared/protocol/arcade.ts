// The cabin arcade's ops, played at a cabinet in reach aboard any ship (shared/arcade.ts). SPACE_COMMANDS includes
// ARCADE_COMMANDS. All answer in their `command_result`: the window opens on `arcade_open`'s answer, and a try's
// prize arrives with `arcade_play`'s (a game of chance) or `arcade_finish`'s (a game of skill), the bags and credits in
// the character update before it.
import type { ArcadeOutcome, ArcadeView } from "../arcade";
import { validKeys } from "../paydirt";
import type { Commands } from "./envelope";
import { finite, id, shape } from "./envelope";

export const ARCADE_COMMANDS: Commands = {
  arcade_open: (d) => shape(d, ["game"]) && id(d.game),
  arcade_play: (d) => shape(d, ["game"]) && id(d.game),
  arcade_start: (d) => shape(d, ["game"]) && id(d.game),
  arcade_finish: (d) => shape(d, ["game", "seed", "keys"]) && id(d.game) && finite(d.seed, 2 ** 31) && Number.isInteger(d.seed) && validKeys(d.keys),
};

/** `arcade_open`'s answer. */
export type ArcadeOpened = { arcade: ArcadeView };
/** `arcade_play`'s answer: what the cracked rock held, and the standing after it. */
export type ArcadePlayed = { arcade: ArcadeView; outcome: ArcadeOutcome };
/**
 * `arcade_start`'s answer: the standing as the run begins, and whether it is a prize run (a try spent) or, the day's
 * tries gone, a run for the score alone.
 */
export type ArcadeStarted = { arcade: ArcadeView; prize: boolean };
/**
 * `arcade_finish`'s answer: the score the shard played the keys back to, and what it won (null for a run with no try
 * behind it, played for the score alone).
 */
export type ArcadeFinished = { arcade: ArcadeView; score: number; outcome: ArcadeOutcome | null };

declare module "./entities" {
  interface ClientCommands {
    /** The captain's standing at `game` from a cabinet in reach that plays it. */
    arcade_open: { game: string };
    /**
     * One try at `game`, a game of chance: refused with NO_TRIES once the day's are spent, and with BAGS_FULL before
     * spending one when the bags have no free slot for an item prize.
     */
    arcade_play: { game: string };
    /**
     * Begins a run at `game`, a game of skill: a prize run while a try is left, which it spends (refused with BAGS_FULL
     * as `arcade_play` is), else a run for the score alone. A prize run left unfinished is given up.
     */
    arcade_start: { game: string };
    /**
     * A run at a game of skill ended: the seed it was played from and its keys (shared/paydirt.ts PayDirtKeys), which
     * the shard plays back for the score. It pays if the run begun was a prize run, and keeps the best score.
     */
    arcade_finish: { game: string; seed: number; keys: { ticks: number; changes: number[] } };
  }
}
