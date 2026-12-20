// The cabin arcade (shared/arcade.ts): each captain's tries at each game today (table `arcade_days`, CHARACTER_SCHEMA),
// the roll of every try and its prize, paid in the one transaction that spends the try. The shard decides where a
// captain may play (a cabinet in reach, aboard any ship); this decides what a try gives.
//
// A game of chance rolls its prize as the try is spent. A game of skill spends the try as the run starts and pays as it
// ends: the cabinet sends the keys it was played with, the shard plays them back (shared/paydirt.ts) and the score that
// comes out picks the table the prize is rolled from, so nothing a cabinet claims about its own score is believed.
// Every run is begun here first, a prize run or one for the score alone, and none is played back sooner than a hand
// could have played it: a recording costs the shard its ticks, so it is owed the time they took.
import { ARCADE, arcadeCredits, arcadeDay, arcadeGame, arcadeResetAt, arcadeTier, type ArcadeOutcome, type ArcadeView } from "../../shared/arcade";
import type { ArcadeGame, ArcadePrize } from "../../../content/arcade";
import { boxesHome, digSalt, digSeed, PD, playBack, type PayDirtKeys } from "../../shared/paydirt";
import type { ArcadeFinished, ArcadePlayed, ArcadeStarted } from "../../shared/protocol/arcade";
import { random } from "../../shared/random";
import { unlockOfItem, unlockRefusal } from "../../shared/unlocks";
import type { SqlDatabase } from "../persistence/types";
import type { Characters } from "../character";
import { slotsOf, type Character } from "../character/character";

interface ArcadeOptions {
  db: SqlDatabase;
  characters: Characters;
  /** The server clock (ms), which `ArcadeView.resetsAt` is on. */
  now(): number;
  /** Epoch ms: what the UTC day is. */
  wallNow(): number;
}

/** A captain's row at one game: the day of the last try and the tries spent then, the best score, and when the prize run under way began (0: none). */
interface GameRow { day: number; tries: number; best: number; running: number }

/**
 * The prize in try `index` (0 first) of `captain`'s `day` at `game`, from `table`. Seeded, never live dice: the same
 * try always holds the same prize, so a command retried or replayed can't roll again, and nothing the client sends
 * picks it but, in a game of skill, the table its score earned.
 */
export function arcadePrize(game: ArcadeGame, captain: string, day: number, index: number, table: readonly ArcadePrize[] = game.prizes): ArcadePrize {
  const total = table.reduce((sum, prize) => sum + prize.weight, 0);
  let roll = random(`arcade:${game.id}:${captain}:${day}:${index}`)() * total;
  for (const prize of table) if ((roll -= prize.weight) < 0) return prize;
  return table.at(-1)!;
}

/** A run may not end sooner than this share of the time its ticks take to play: a recording made by hand takes that long. */
const RUN_PACE = 0.5;

export class Arcade {
  /** Dev shards only (dev.ts `arcade`): the prize table entry a captain's next try pays. */
  private readonly rigged = new Map<string, number>();
  /** Runs for the score alone under way, by captain and game: when each began (epoch ms). Lost with the shard, as the run's score then is. */
  private readonly free = new Map<string, number>();

  constructor(private readonly options: ArcadeOptions) {}

  /** Dev shards only: `characterId`'s next try pays prize table entry `prize`. */
  rig(characterId: string, prize: number) {
    this.rigged.set(characterId, prize);
  }

  /** `c`'s standing at `gameId` today (INVALID_INPUT for a game that does not exist). */
  view(c: Character, gameId: string): ArcadeView {
    const game = arcadeGame(gameId);
    if (!game) throw new Error("INVALID_INPUT");
    const wall = this.options.wallNow(), day = arcadeDay(wall), row = this.row(c.id, gameId);
    const today = row.day === day;
    return {
      game: gameId,
      triesLeft: ARCADE.triesPerDay - (today ? row.tries : 0),
      resetsAt: this.options.now() + arcadeResetAt(wall) - wall,
      ...(game.skill ? { skill: { seed: digSeed(gameId, day), salt: digSalt(c.id), best: row.best } } : {}),
    };
  }

  /**
   * One try at `gameId`, a game of chance: refused (NO_TRIES) once today's are spent, and (BAGS_FULL) before spending
   * one when the bags hold no free slot, whatever the rock holds, so a refusal never hints at the prize.
   */
  play(c: Character, gameId: string): ArcadePlayed {
    const game = arcadeGame(gameId);
    if (!game || game.skill) throw new Error("INVALID_INPUT");
    const day = arcadeDay(this.options.wallNow()), tries = this.spendable(c, gameId, day);
    const rigged = this.rigged.get(c.id);
    this.rigged.delete(c.id);
    const prize = (rigged === undefined ? undefined : game.prizes[rigged]) ?? arcadePrize(game, c.id, day, tries);
    const outcome = this.outcome(game, prize, game.prizes);
    this.options.characters.transaction([c], ([staged], writer) => {
      this.save(c.id, gameId, { ...this.row(c.id, gameId), day, tries: tries + 1, running: 0 });
      this.pay(staged!, writer, outcome, gameId);
    });
    this.options.characters.flush(c);
    return { arcade: this.view(c, gameId), outcome };
  }

  /**
   * A run at `gameId`, a game of skill, begins. With a try left today it is a prize run, the try spent (BAGS_FULL
   * with no free slot); with none it is a run for the score alone. A prize run left unfinished is given up either way.
   */
  start(c: Character, gameId: string): ArcadeStarted {
    const game = arcadeGame(gameId);
    if (!game?.skill) throw new Error("INVALID_INPUT");
    const wall = this.options.wallNow(), day = arcadeDay(wall), row = this.row(c.id, gameId), tries = row.day === day ? row.tries : 0;
    const prize = tries < ARCADE.triesPerDay;
    if (prize && !slotsOf(c).includes(null)) throw new Error("BAGS_FULL");
    if (prize) {
      this.free.delete(`${c.id}:${gameId}`);
      this.save(c.id, gameId, { ...row, day, tries: tries + 1, running: wall });
    } else {
      this.free.set(`${c.id}:${gameId}`, wall);
      if (row.running) this.save(c.id, gameId, { ...row, running: 0 });
    }
    return { arcade: this.view(c, gameId), prize };
  }

  /**
   * The run begun at `gameId` ended with `keys`, played from `seed`: the shard plays it back for the score. A prize
   * run pays from the table the score reaches; a run for the score alone pays nothing. Either way a better score than
   * the captain's best is kept. Refused (INVALID_INPUT) with no run begun, on another day's seed than the run's, or
   * with a recording longer than could have been played since it began; the run is over and a try spent on it stays spent.
   */
  finish(c: Character, gameId: string, seed: number, keys: PayDirtKeys): ArcadeFinished {
    const game = arcadeGame(gameId);
    if (!game?.skill) throw new Error("INVALID_INPUT");
    const wall = this.options.wallNow(), row = this.row(c.id, gameId), key = `${c.id}:${gameId}`;
    const paying = row.running > 0, began = paying ? row.running : this.free.get(key);
    if (began === undefined) throw new Error("INVALID_INPUT");
    this.free.delete(key);
    if (seed !== digSeed(gameId, paying ? row.day : arcadeDay(began)) || wall - began < keys.ticks / PD.hz * 1000 * RUN_PACE) {
      if (paying) this.save(c.id, gameId, { ...row, running: 0 });
      throw new Error("INVALID_INPUT");
    }
    const run = playBack(seed, keys, digSalt(c.id)), score = run.score, best = Math.max(row.best, score), home = boxesHome(run);
    let outcome: ArcadeOutcome | null = null;
    if (paying) {
      const tier = arcadeTier(game, score), table = game.skill.tiers[tier]!.prizes;
      const rigged = this.rigged.get(c.id);
      this.rigged.delete(c.id);
      // An item prize that goes into the bags needs a slot; with none free the run pays the table's first credits instead of nothing.
      let prize = (rigged === undefined ? undefined : table[rigged]) ?? arcadePrize(game, c.id, row.day, row.tries - 1, table);
      if (prize.kind === "ITEM" && this.bagged(c, prize.item) && !slotsOf(c).includes(null)) prize = table.find(entry => entry.kind === "CREDITS") ?? prize;
      outcome = { ...this.outcome(game, prize, table), tier };
    }
    this.options.characters.transaction([c], ([staged], writer) => {
      this.save(c.id, gameId, { ...row, best, running: 0 });
      if (outcome) this.pay(staged!, writer, outcome, gameId);
      // The game's own goal, for a quest that asks for it: a prize run or not, it was played.
      if (home) writer.event(staged!, { kind: "SCORE", target: gameId }, home);
    });
    if (outcome || home) this.options.characters.flush(c);
    return { arcade: this.view(c, gameId), score, outcome };
  }

  /** The tries `c` has spent at `gameId` on `day`, once it is sure another may be: NO_TRIES with none left, BAGS_FULL with no free slot. */
  private spendable(c: Character, gameId: string, day: number): number {
    const row = this.row(c.id, gameId), tries = row.day === day ? row.tries : 0;
    if (tries >= ARCADE.triesPerDay) throw new Error("NO_TRIES");
    if (!slotsOf(c).includes(null)) throw new Error("BAGS_FULL");
    return tries;
  }

  /** What `prize` of `table` gives: a credits prize pays at the game's level, whatever the captain's. */
  private outcome(game: ArcadeGame, prize: ArcadePrize, table: readonly ArcadePrize[]): ArcadeOutcome {
    const index = table.indexOf(prize);
    return prize.kind === "ITEM" ? { kind: "ITEM", itemId: prize.item, prize: index } : { kind: "CREDITS", credits: arcadeCredits(prize.minutes, game.level), prize: index };
  }

  /** Whether `item`, paid to `c`, goes into the bags (`pay`): it is not learned, or `c` knows it already. */
  private bagged(c: Character, item: string): boolean {
    const option = unlockOfItem(item);
    return !option || unlockRefusal(option.kind, option.id, c.unlocks) !== null;
  }

  /**
   * Pays `outcome`: an item that is learned for good (a ship, a blueprint, a piece, a pet) and not yet known is learned
   * at once; one already known, or not learnable yet, goes into the bags as any other item does.
   */
  private pay(staged: Character, writer: Characters, outcome: ArcadeOutcome, gameId: string) {
    if (outcome.kind === "ITEM") {
      const option = unlockOfItem(outcome.itemId);
      if (!option || !writer.earnUnlock(staged, option.kind, option.id)) writer.give(staged, [{ item: outcome.itemId, quantity: 1 }], "ARCADE");
    } else writer.addCredits(staged, outcome.credits, "ARCADE", gameId);
  }

  /** `characterId`'s row at `gameId`; a game never played is a row of nothing. */
  private row(characterId: string, gameId: string): GameRow {
    return this.options.db.query<GameRow, [string, string]>("SELECT day, tries, best, running FROM arcade_days WHERE character_id = ? AND game_id = ?")
      .get(characterId, gameId) ?? { day: 0, tries: 0, best: 0, running: 0 };
  }

  private save(characterId: string, gameId: string, row: GameRow) {
    this.options.db.query(`INSERT OR REPLACE INTO arcade_days (character_id, game_id, day, tries, best, running) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(characterId, gameId, row.day, row.tries, row.best, row.running);
  }
}
