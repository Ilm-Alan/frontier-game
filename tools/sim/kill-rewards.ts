import { CONTENT } from "../../src/shared/content";
import { expectedDps } from "../../content/space-enemies";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { expectedLoot } from "../../src/shared/loot";
import { killXpRate, powerAt, POWER_GROWTH, ttkTargetSeconds } from "../../src/shared/power";
import { INCOME, intrinsicKillXp, xpToNext } from "../../src/shared/rules";
import { findValue, patrolCycle } from "./economy";
import { expectedFit } from "./expected";
import { spaceFights } from "./space-flight";
import { sellPrice } from "../../src/shared/vendors";

// Historical authored ship rewards retained only for the designer's before/after comparison; an enemy added since has none.
const PREVIOUS_SPACE_XP: Readonly<Record<string, number>> = {
  SCOUT_DRONE: 155, COLOSSUS: 186, PIRATE_CUTTER: 169, BRIGHTLINE_DRONE: 166,
  BRIGHTLINE_CUTTER: 176, SHADOW_RAIDER: 192, SHADOW_CUTTER: 216, PIRATE_MARAUDER: 336,
};

/** Ordinary ground projection, not a claim that unauthored levels have enemies or loot tables. */
export function killGapRow(playerLevel: number, gap: number) {
  const enemyLevel = playerLevel + gap;
  if (enemyLevel < 1) return null;
  const onLevelSeconds = ttkTargetSeconds(enemyLevel);
  const fightSeconds = onLevelSeconds * powerAt(enemyLevel) / powerAt(playerLevel);
  const cycleSeconds = fightSeconds;
  const killsPerHour = 3600 / cycleSeconds;
  const credits = (growth: number) => INCOME.level1 / INCOME.killsPerHour * (1 + growth) ** (enemyLevel - 1) * killsPerHour;
  return { playerLevel, gap, enemyLevel, fightSeconds, cycleSeconds,
    oldXpPerHour: 1.2 * (42 + 5 * enemyLevel) * killsPerHour * (gap <= -6 ? 0 : 1),
    newXpPerHour: intrinsicKillXp(enemyLevel, onLevelSeconds, 1) * killsPerHour,
    credits5: credits(0.05), credits10: credits(0.10), credits15: credits(0.15) };
}

export function killRewardsReport(): string[] {
  const lines = ["Intrinsic kill reward comparison (designer model, not a playtest)",
    "XP = round(7 * powerAt(enemy level) * enemy Shields / on-level reference DPS). No recipient bonus, penalty or XP cutoff. Grey still marks targets six or more levels below, for display only.",
    "Rates by gap use actual fight time only: no walk, loot, travel or dock allowance. XP/hour = r(E) * T(E) / (T(E) * power(E) / power(P)) = r(E) * power(P) / power(E), so it is flat across gaps exactly when XP/combat-second grows as fast as power (10% per level), as it does now.",
    "Ground projection: ordinary target TTK at enemy level, captain DPS ratio 1.1^gap. Previous XP approximates ordinary authored rows as 1.2*(42+5*E), with its six-level cutoff.",
    "Credits are unchanged: projected intrinsic loot 600/120 cr at L1, growing 5%, 10% or 15% per enemy level. No level-gap credit factors. Unauthored levels, including above cap, are projections. Below L1 is unavailable.",
    "captain gap enemy fight_s cycle_s old_XP/h new_XP/h cr/h_5% cr/h_10% cr/h_15%"];
  for (const level of [3, 10, 18]) for (let gap = -5; gap <= 5; gap++) {
    const row = killGapRow(level, gap);
    if (!row) { lines.push(`L${level} ${gap} unavailable (below L1)`); continue; }
    lines.push(`L${level} ${gap >= 0 ? "+" : ""}${gap} L${row.enemyLevel} ${row.fightSeconds.toFixed(2)} ${row.cycleSeconds.toFixed(2)} ` +
      [row.oldXpPerHour, row.newXpPerHour, row.credits5, row.credits10, row.credits15].map(Math.round).join(" "));
  }
  lines.push("", "XP to next (rules.ts xpToNext) is a cost, not an XP rate. Quest XP is authored only through L5, so neither implies a continuing 10% kill-rate growth or a time target by itself. No thresholds or quests changed.",
    "Kill-only minutes to next with the new ordinary rate and fight time alone (no quests, travel, handling or recovery):");
  for (const level of [3, 10, 18]) {
    const row = killGapRow(level, 0)!;
    lines.push(`L${level}: ${((xpToNext(level)! / row.newXpPerHour) * 60).toFixed(1)} min, ${killXpRate(level).toFixed(2)} XP/combat-second, rate growth ${((POWER_GROWTH - 1) * 100).toFixed(0)}%/level`);
  }
  lines.push("", "Authored space patrol XP/hour before -> after, fought straight: the fit expected at the enemy's level, flown at speed against its real flight (tools/sim/space-flight.ts), travel to the next kill and solo availability from patrolCycle; no selling or trips home. Same combat and cycle in both columns.");
  for (const enemy of Object.values(CONTENT.spaceEnemies)) {
    const fightSeconds = spaceFights(enemy, expectedFit(enemy.level), "PURSUE").seconds;
    const loot = expectedLoot(enemy.loot, enemy.level);
    const sites = SOL_SPAWNS.filter(spawn => spawn.enemyId === enemy.id).map(spawn => ({ spawn, ...patrolCycle(spawn, fightSeconds, loot, enemy.blueprintChance, enemy.level) }));
    if (!sites.length) continue;
    const site = sites.reduce((best, next) => next.cycleSeconds < best.cycleSeconds ? next : best), cycleSeconds = site.cycleSeconds - site.dockSeconds;
    const previous = PREVIOUS_SPACE_XP[enemy.id], newRate = enemy.xp * 3600 / cycleSeconds;
    const change = previous === undefined ? `new, ${Math.round(newRate)} XP/h`
      : `${Math.round(previous * 3600 / cycleSeconds)} -> ${Math.round(newRate)} XP/h (${(100 * (enemy.xp / previous - 1)).toFixed(1)}%)`;
    lines.push(`${enemy.id} L${enemy.level}: ${change}, fight ${fightSeconds.toFixed(2)} s, cycle ${cycleSeconds.toFixed(2)} s, ${site.spawn.id}${enemy.rank === "BOSS" ? " (boss)" : ""}`);
  }
  lines.push("", "Space gap projection: nearest authored hull to each captain level, holding its on-level seconds of the expected ship's fire (its Shields over `expectedDps`) fixed while projecting enemy power. Fight time is that fire; rates use fight time only.",
    "Previous ship XP is the selected hull's old authored XP projected with the old linear ordinary basis. Credit columns project actual loot/blueprint EV from its L1-equivalent value at 5%, 10% and 15%. These are comparison scenarios, not reward changes.",
    "captain gap enemy fight_s cycle_s old_XP/h new_XP/h cr/h_5% cr/h_10% cr/h_15%");
  for (const playerLevel of [3, 10, 18]) {
    const enemy = Object.values(CONTENT.spaceEnemies).filter(candidate => Object.hasOwn(PREVIOUS_SPACE_XP, candidate.id)).reduce((best, next) =>
      Math.abs(next.level - playerLevel) < Math.abs(best.level - playerLevel) ? next : best);
    const loot = expectedLoot(enemy.loot, enemy.level);
    const fireSeconds = enemy.defense.shields / expectedDps(enemy.level);
    const levelOneLoot = (Object.entries(loot).reduce((sum, [id, count]) => sum + count * (sellPrice(id) ?? 0), 0) +
      enemy.blueprintChance * findValue(enemy.level)) / 1.05 ** (enemy.level - 1);
    lines.push(`Reference for L${playerLevel}: ${enemy.id} L${enemy.level}, ${fireSeconds.toFixed(2)} seconds of the expected ship's fire`);
    for (let gap = -5; gap <= 5; gap++) {
      const enemyLevel = playerLevel + gap;
      if (enemyLevel < 1) { lines.push(`L${playerLevel} ${gap} unavailable (below L1)`); continue; }
      const fightSeconds = fireSeconds * powerAt(enemyLevel) / powerAt(playerLevel);
      const cycleSeconds = fightSeconds;
      const killsPerHour = 3600 / cycleSeconds;
      const oldXp = PREVIOUS_SPACE_XP[enemy.id]! * (42 + 5 * enemyLevel) / (42 + 5 * enemy.level);
      const newXp = intrinsicKillXp(enemyLevel, fireSeconds, 1);
      lines.push(`L${playerLevel} ${gap >= 0 ? "+" : ""}${gap} L${enemyLevel} ${fightSeconds.toFixed(2)} ${cycleSeconds.toFixed(2)} ` +
        [oldXp * killsPerHour, newXp * killsPerHour,
          ...[0.05, 0.10, 0.15].map(growth => levelOneLoot * (1 + growth) ** (enemyLevel - 1) * killsPerHour)].map(Math.round).join(" "));
    }
  }
  return lines;
}
