/**
 * The one power curve: ground weapons and enemies, ships and space enemies, and rocks all grow by `POWER_GROWTH` a
 * level, so a level gap means the same at every level (3 levels is about 1.33×).
 */
export const POWER_GROWTH = 1.1;
/** Base captain Shields; all flat Shields budgets share this scale. */
export const LEVEL_ONE_SHIELDS = 80;
/**
 * A level 1 captain's damage for a hit of coefficient 1 before Power: the level base every Power bonus multiplies,
 * and all Fists deal. With an average weapon and the reference gear it keeps the yardstick captain where it was.
 */
export const LEVEL_ONE_DAMAGE = 3;
/** Power at `level` relative to level 1 (1 at level 1, about 6.1 at 20). */
export const powerAt = (level: number) => POWER_GROWTH ** (level - 1);
/** Seconds an ordinary same-level enemy should take to defeat: 8 at level 1, +0.4 a level, at most 30, reached at level 56 (a rank's RANKS `kill` times it). */
export const ttkTargetSeconds = (level: number) => Math.min(30, 8 + 0.4 * (level - 1));
/** Intrinsic XP a second of on-level fighting, anchored to 56 XP over an ordinary level-1 eight-second fight. */
export const killXpRate = (level: number) => 7 * powerAt(level);

export const ordinaryKillXp = (level: number) => Math.round(killXpRate(level) * ttkTargetSeconds(level));
