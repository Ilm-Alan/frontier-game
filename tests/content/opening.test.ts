import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { enemyStats, levelThreshold } from "../../src/shared/rules";

test("after Mara's jobs a captain reaches level 2 on the third Strays drone", () => {
  const mara = ["YARD_SPARRING", "YOUR_SHIP", "PAPERWORK", "REPORT_TO_ROSA"].reduce((sum, id) => sum + CONTENT.quests[id]!.rewards.xp, 0);
  const drones = [...new Set(CONTENT.zones.FARADAY_STATION!.spawns.filter(spawn => spawn.enemy === "MAINTENANCE_DRONE")
    .flatMap(spawn => spawn.points.map(point => point.level)))].map(level => enemyStats(CONTENT.enemies.MAINTENANCE_DRONE!, level).xp);
  for (const drone of drones)
    expect([mara + 2 * drone < levelThreshold(2), mara + 3 * drone >= levelThreshold(2)]).toEqual([true, true]);
});
