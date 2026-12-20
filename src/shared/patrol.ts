// How a space camp lays out its members: each one's territory, the least spacing between territories and the camp's
// size from its count. A leaf of the system's loading (space.ts reads a camp's size as its activity's extent).
import { CONTENT, type SpaceEnemy } from "./content";
import { ENEMY_AGGRO } from "./enemy-aggro";

export const PATROL = {
  /** A patrol point drifts within this of its territory's centre (m). */
  wander: 150,
  /** Slack beyond the call between hostile territories (m): a member turning about its patrol point when it starts a fight. */
  callMargin: 100,
  /** Gap between neutral territories beyond their wander (m). */
  neutralMargin: 200,
  /** A camp's typical gap between neighbouring territories beyond their least spacing (m): neutral ones about five seconds of stock flight apart. */
  gapSlack: 250,
  /** A camp's radius over its typical gap, per cube root of its territories: room to lay each about the gap from its nearest. */
  spread: 0.65,
} as const;

/** What a camp's layout reads: its enemy, its disposition over the enemy's own, and its members, one to a territory. */
export interface Camp { enemyId: string; disposition?: SpaceEnemy["disposition"]; count: number }

/** How far a hostile space enemy starting a fight calls its faction (m): ENEMY_AGGRO's share of the space notice. */
export const SPACE_CALL = ENEMY_AGGRO.assist * ENEMY_AGGRO.space;
/**
 * The least distance between two territories' centres. A territory is where a patrol point wanders (`wander`). Hostile
 * ones stay beyond each other's call (`SPACE_CALL`), so starting a fight with one never calls its neighbours; whether
 * a captain's notice brings two is the captain's flying. Neutral ones never call, and stay `neutralMargin` apart for
 * readable single pulls.
 */
export function territorySpacing(camp: Pick<Camp, "enemyId" | "disposition">): number {
  const enemy = CONTENT.spaceEnemies[camp.enemyId]!, hostile = (camp.disposition ?? enemy.disposition) === "HOSTILE";
  return 2 * PATROL.wander + (hostile ? SPACE_CALL + PATROL.callMargin : PATROL.neutralMargin);
}
/** The gap a camp lays each territory at from its nearest: its least spacing plus `gapSlack`. */
export const campGap = (camp: Pick<Camp, "enemyId" | "disposition">) => territorySpacing(camp) + PATROL.gapSlack;
/**
 * How far from its centre a camp lays its territories: none for a lone one, else room for each at the camp's gap,
 * growing with the cube root of their number as a ball's room does, and never under one gap, since the first sits about
 * the centre and the next a gap from it. Never authored: a camp's count sets its size.
 */
export function spawnRadius(camp: Camp): number {
  return camp.count > 1 ? Math.max(1, PATROL.spread * Math.cbrt(camp.count)) * campGap(camp) : 0;
}
