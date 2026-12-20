// The cabin arcade's games: each is played at a cabinet (a DECOR item with role ARCADE naming the game), a few tries a
// captain a day (shared/arcade.ts ARCADE). A game of chance pays every try one prize from its table, drawn by weight;
// a game of skill is played for a score, and the score picks which of its tables the prize is drawn from.
// Everything a game pays is at the game's own level, as an item is priced at its own, whatever the captain's:
// a credits prize is minutes of income at that level, and an item prize an arcade-only cosmetic priced for it, never
// shelved, dropped or given by a quest (validate.ts). A game's average day, credits and keepsakes at resale together,
// pays ARCADE.bonus times its play length in income at its level (`bun run sim economy` checks the tables against it).

export type ArcadePrize =
  | { kind: "CREDITS"; /** Minutes of income at the game's level (rules.ts incomePerHour). */ minutes: number; weight: number }
  | { kind: "ITEM"; item: string; weight: number };

/** A band of a skill game's scores: a run of at least `score` draws its prize from `prizes`. */
export interface ArcadeTier { name: string; score: number; prizes: readonly ArcadePrize[] }

export interface ArcadeGame {
  id: string;
  name: string;
  /** The cabinet that plays it. */
  cabinet: string;
  /** The level its prizes are pitched at, whatever the captain's. */
  level: number;
  /** About how long a day's tries take to play, in minutes. */
  minutes: number;
  /** A game of chance's one table; a game of skill has none here. */
  prizes: readonly ArcadePrize[];
  /**
   * A game of skill: its tables by score, lowest first, the first from 0. `par` is the tier an ordinary good run
   * reaches: the day's target is held to it, so a poor run pays less than the target and a fine one more.
   */
  skill?: { tiers: readonly ArcadeTier[]; par: number };
}

/** Every prize a game can pay, whichever table holds it. */
export const arcadePrizes = (game: ArcadeGame): readonly ArcadePrize[] => game.skill ? game.skill.tiers.flatMap(tier => tier.prizes) : game.prizes;

export const ARCADE_GAMES: Readonly<Record<string, ArcadeGame>> = {
  ROCK_CRACKER: {
    id: "ROCK_CRACKER",
    name: "Rock Cracker",
    cabinet: "DECOR_ROCK_CRACKER_CABINET",
    level: 1,
    minutes: 2,
    // Weights out of 100: most rocks hold credits, one in five a keepsake, one in a hundred the Jackpot.
    prizes: [
      { kind: "CREDITS", minutes: 2.2, weight: 45 },
      { kind: "CREDITS", minutes: 3.3, weight: 25 },
      { kind: "CREDITS", minutes: 6.6, weight: 9 },
      { kind: "ITEM", item: "DECOR_GEODE_LAMP", weight: 5 },
      { kind: "ITEM", item: "DECOR_METEORITE_SLICE", weight: 5 },
      { kind: "ITEM", item: "DECOR_ROCK_CRACKER_POSTER", weight: 5 },
      { kind: "ITEM", item: "DECOR_ASTEROID_BEANBAG", weight: 5 },
      { kind: "ITEM", item: "HULL_JACKPOT", weight: 1 },
    ],
  },
  // Three suits a run, and a run of a couple of minutes: the first strongbox home is Bronze, three is about Silver,
  // and Gold is a run few make, seven or so. The keepsakes come from Bronze up and oftener the better the run; the
  // Prospector paint only for Gold.
  PAY_DIRT: {
    id: "PAY_DIRT",
    name: "Pay Dirt",
    cabinet: "DECOR_PAY_DIRT_CABINET",
    level: 5,
    minutes: 6,
    prizes: [],
    skill: {
      par: 2,
      tiers: [
        { name: "Dust", score: 0, prizes: [{ kind: "CREDITS", minutes: 2, weight: 100 }] },
        { name: "Bronze", score: 3000, prizes: [
          { kind: "CREDITS", minutes: 4, weight: 60 },
          { kind: "CREDITS", minutes: 7, weight: 28 },
          { kind: "ITEM", item: "DECOR_PAY_DIRT_POSTER", weight: 4 },
          { kind: "ITEM", item: "DECOR_MOLE_PLUSH", weight: 4 },
          { kind: "ITEM", item: "DECOR_PROSPECTORS_LAMP", weight: 2 },
          { kind: "ITEM", item: "DECOR_STRONGBOX", weight: 2 },
        ] },
        { name: "Silver", score: 10000, prizes: [
          { kind: "CREDITS", minutes: 7, weight: 45 },
          { kind: "CREDITS", minutes: 12, weight: 30 },
          { kind: "CREDITS", minutes: 20, weight: 5 },
          { kind: "ITEM", item: "DECOR_PAY_DIRT_POSTER", weight: 5 },
          { kind: "ITEM", item: "DECOR_MOLE_PLUSH", weight: 5 },
          { kind: "ITEM", item: "DECOR_PROSPECTORS_LAMP", weight: 5 },
          { kind: "ITEM", item: "DECOR_STRONGBOX", weight: 5 },
        ] },
        { name: "Gold", score: 30000, prizes: [
          { kind: "CREDITS", minutes: 12, weight: 38 },
          { kind: "CREDITS", minutes: 20, weight: 30 },
          { kind: "ITEM", item: "DECOR_PAY_DIRT_POSTER", weight: 7 },
          { kind: "ITEM", item: "DECOR_MOLE_PLUSH", weight: 7 },
          { kind: "ITEM", item: "DECOR_PROSPECTORS_LAMP", weight: 7 },
          { kind: "ITEM", item: "DECOR_STRONGBOX", weight: 7 },
          { kind: "ITEM", item: "HULL_PROSPECTOR", weight: 4 },
        ] },
      ],
    },
  },
};
