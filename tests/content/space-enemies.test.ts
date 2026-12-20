import { expect, test } from "bun:test";
import { CONTENT, SHIP_STOCK } from "../../src/shared/content";
import { expectedUpgrades } from "../../content/upgrades";
import { flightStats } from "../../src/shared/flight";

/** The top speed a captain of `level` is expected to fly. */
const expectedSpeed = (level: number) => flightStats({ radius: 0, keel: 0 }, expectedUpgrades(level)).maxSpeed;

test("a space enemy's speed is its hull role's share of the speed its level expects; its turn rate is its role's alone", () => {
  const { SCOUT_DRONE: drone, PIRATE_CUTTER: cutter, SHADOW_CUTTER: shadow } = CONTENT.spaceEnemies;
  // One share (scout drones' and cutters') at three levels: the same share of each level's expected speed, to the metre.
  for (const enemy of [drone!, cutter!, shadow!])
    expect(Math.abs(enemy.speed - expectedSpeed(enemy.level) * drone!.speed / expectedSpeed(drone!.level))).toBeLessThanOrEqual(1);
  // A level with a faster expected ship fields faster enemies of the role, turning no faster.
  expect(expectedSpeed(shadow!.level)).toBeGreaterThan(SHIP_STOCK.flight.maxSpeed);
  expect(shadow!.speed).toBeGreaterThan(cutter!.speed);
  expect(shadow!.turn).toBe(cutter!.turn);
  // Every enemy keeps its role's pace against the ship of its level, slower heavies to quicker raiders.
  for (const enemy of Object.values(CONTENT.spaceEnemies)) {
    const share = enemy.speed / expectedSpeed(enemy.level);
    expect(share).toBeGreaterThan(0.5);
    expect(share).toBeLessThan(1.2);
  }
});
