export const ENEMY_AGGRO = {
  /** What an enemy without its own `aggroRange` notices a captain of its level at (m): the scale of every share below. */
  ground: 20,
  space: 600,
  /** The margin past its own notice within which it keeps fighting someone, as a share of its setting's notice. */
  keep: 1,
  disengageSeconds: 10,
  leashMultiplier: 5,
  holdSeconds: 5,
  /** How far its notice moves for each level between it and a captain, and the least and most it reaches: shares of its setting's notice. */
  noticePerLevel: 0.05,
  noticeLeast: 0.25,
  noticeMost: 2.25,
  /** How far it calls its faction when it starts a fight, as a share of its setting's notice. */
  assist: 0.5,
} as const;

export type AggroSetting = "ground" | "space";

/** An enemy's notice of a captain: its own (`base`) moved toward the level gap, a share of its setting's notice a level, within the bounds. */
export function notice(setting: AggroSetting, base: number, enemyLevel: number, captainLevel: number): number {
  const scale = ENEMY_AGGRO[setting], moved = base + (enemyLevel - captainLevel) * ENEMY_AGGRO.noticePerLevel * scale;
  return Math.max(ENEMY_AGGRO.noticeLeast * scale, Math.min(ENEMY_AGGRO.noticeMost * scale, moved));
}
