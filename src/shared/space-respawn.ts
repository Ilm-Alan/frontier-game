import type { Vec3 } from "./flight";
import type { EnemyRank } from "./content/types";
import { respawnRate } from "./rules";

export const SPACE_RESPAWN = {
  /** Crowd reach beyond a mineable or combat spawn's authored area, in metres. */
  radius: 1500,
  /** Re-evaluate running timers about once a second, or sooner when due. */
  evalMs: 1000,
} as const;

/**
 * How fast a dead spawn of `rank` runs its timer with the eligible pilots within its area plus SPACE_RESPAWN.radius
 * (rules.ts `respawnRate`; an elite's or a boss's never speeds up); proximity never blocks replenishment.
 */
export function spaceRespawnRate(at: Vec3, crowd: readonly Vec3[], areaRadius = 0, rank: EnemyRank = "NORMAL"): number {
  const radius = areaRadius + SPACE_RESPAWN.radius, radiusSquared = radius * radius;
  let n = 0;
  for (const position of crowd) {
    const dx = position[0] - at[0], dy = position[1] - at[1], dz = position[2] - at[2];
    if (dx * dx + dy * dy + dz * dz <= radiusSquared) n++;
  }
  return respawnRate(n, rank);
}
