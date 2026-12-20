import type { Enemy } from "../../src/server/system/enemies";
import type { SystemShard } from "../../src/server/system/shard";
import { CONTENT } from "../../src/shared/content";
import { add, type Vec3 } from "../../src/shared/flight";

/** Puts `ship` in a fight with a stationary enemy far out of its guns: the ship is in combat until the fight is forgotten or the enemy loses it. */
export function fightShip(shard: SystemShard, ship: { id: string; state: { position: Vec3 } }): Enemy {
  return shard.enemies.add({ ...CONTENT.spaceEnemies.SCOUT_DRONE!, speed: 0 }, add(ship.state.position, [0, 100_000, 0]), [0, 0, 0, 1], null, ship.id);
}

/** Whether any enemy is fighting `ship`. */
export const inFight = (shard: SystemShard, ship: { id: string }): boolean =>
  [...shard.enemies.enemies.values()].some(enemy => enemy.fight.has(ship.id));
