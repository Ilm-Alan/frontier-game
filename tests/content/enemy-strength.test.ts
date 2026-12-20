import { expect, test } from "bun:test";
import { CONTENT, MISSILE_VOLLEY } from "../../src/shared/content";
import { shipAbility, shipGuns } from "../../src/shared/ship-stats";
import { expectedUpgrades } from "../../content/upgrades";
import { ordinaryKillXp } from "../../src/shared/power";
import { RANKS, WEIGHT_SHIELDS } from "../../src/shared/ranks";
import { enemyShieldsBaseline, RIG_WEIGHT } from "../../src/shared/rules";
import { ENEMY_WEIGHTS, expectedDps } from "../../content/space-enemies";

test("every ground enemy's Shields and XP are its rank's at its level, as its rig's weight carries them", () => {
  for (const enemy of Object.values(CONTENT.enemies)) for (const row of enemy.stats) {
    const label = `${enemy.id} L${row.level}`;
    expect(row.shields, label).toBe(Math.round(enemyShieldsBaseline(row.level, enemy.rank) * WEIGHT_SHIELDS[RIG_WEIGHT[enemy.rig]!]));
    expect(row.xp, label).toBe(ordinaryKillXp(row.level) * RANKS[enemy.rank].pay);
  }
});

test("every space enemy has a hull weight and pays its rank's XP at its level", () => {
  for (const enemy of Object.values(CONTENT.spaceEnemies)) {
    expect(ENEMY_WEIGHTS[enemy.model], enemy.id).toBeDefined();
    expect(enemy.xp, enemy.id).toBe(ordinaryKillXp(enemy.level) * RANKS[enemy.rank].pay);
  }
});

test("the expected captain's fire a space enemy's Shields are budgeted on is the ship's own guns and volley at their level", () => {
  for (let level = 1; level <= 20; level++) {
    const fit = expectedUpgrades(level), guns = shipGuns(level, fit), volley = shipAbility(MISSILE_VOLLEY, level, fit);
    const missiles = fit.some(upgrade => upgrade.kind === "MISSILES") && volley.kind === "VOLLEY" ? volley.damage * volley.missiles / volley.cooldown : 0;
    expect(expectedDps(level), `L${level}`).toBeCloseTo(guns.damage / guns.interval + missiles, 6);
  }
});
