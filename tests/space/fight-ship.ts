// A ship as the space enemies see it, for tests that tick them directly: a starter hull wherever a test puts it, its
// nose along its velocity (or +z at rest) and its throttle holding its speed.
import type { FightShip } from "../../src/server/system/enemies";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { flightStats, length, lookRotation, restingState, type Vec3 } from "../../src/shared/flight";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);

export function fightShip(id: string, position: Vec3, radius: number, level = 1, velocity: Vec3 = [0, 0, 0]): FightShip {
  return {
    id, from: position, position, velocity, radius, level, targetable: true, stats: STATS,
    get state() {
      const speed = length(this.velocity), state = restingState(this.position, speed > 0 ? lookRotation(this.velocity) : [0, 0, 0, 1]);
      state.velocity = [...this.velocity];
      state.throttle = Math.min(1, speed / STATS.maxSpeed);
      return state;
    },
  };
}
