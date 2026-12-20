// The rank table, apart from rules.ts so content (content/space-enemies.ts) can budget by it while the content loads.
import type { EnemyRank } from "./content/types";
import type { WeightClass } from "./rules";

export const RANKS: Readonly<Record<EnemyRank, { kill: number; damage: number; pay: number; bonus: boolean; respawn: number; crowd: boolean }>> = {
  NORMAL: { kill: 1, damage: 1, pay: 1, bonus: false, respawn: 180, crowd: true },
  PRIME: { kill: 2, damage: 1, pay: 2, bonus: true, respawn: 180, crowd: true },
  ELITE: { kill: 3, damage: 3, pay: 3, bonus: false, respawn: 300, crowd: false },
  BOSS: { kill: 6, damage: 3, pay: 6, bonus: true, respawn: 300, crowd: false },
};

export const WEIGHT_SHIELDS: Readonly<Record<WeightClass, number>> = { LIGHT: 0.95, MEDIUM: 1, HEAVY: 1.05 };
