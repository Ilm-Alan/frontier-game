// Space fights for the combat and economy reports: each enemy's real controller flown against the ship a captain of its
// level is expected to fly (tools/sim/expected.ts), on the flight model, by a pilot (tools/sim/space-flight.ts).
import { SHIP_STOCK, type SpaceEnemy } from "../../src/shared/content";
import { ARMOR_FLOOR, armoredHit, shipDefense } from "../../src/shared/ship-stats";
import { powerAt } from "../../src/shared/power";
import { RANKS } from "../../src/shared/ranks";
import { SURVIVAL_TARGETS } from "../../src/shared/rules";
import { expectedFit } from "./expected";
import { spaceFights, type Pilot } from "./space-flight";

/**
 * What one fight costs the ship a captain of the enemy's level is expected to fly, as shares of its Shields, flown by
 * `pilot` (a captain flying sensibly unless named) and averaged over its openings: the enemy's bolts, and its
 * specials that landed before the kill, none dodged, each hit through the ship's ARMOR; one special's hit; and how many
 * specials it starts.
 */
export function spaceIncoming(enemy: SpaceEnemy, pilot: Pilot = "PURSUE") {
  const fit = expectedFit(enemy.level), defense = shipDefense(enemy.level, fit), fight = spaceFights(enemy, fit, pilot);
  const special = armoredHit(Math.max(...enemy.signatures.map(signature => signature.damage)), defense) / defense.shields;
  return { fight, seconds: fight.seconds, bolts: fight.bolts, autos: fight.boltDamage / defense.shields, special,
    specials: fight.specialDamage / defense.shields, warnings: fight.specials, started: fight.casts, defense };
}

/** The damage before ARMOR whose hit after it is `hit`: the inverse of armoredHit. */
const unarmored = (hit: number, armor: number) => Math.min(hit / ARMOR_FLOOR, hit + armor);

export function incomingFit(enemy: SpaceEnemy) {
  const incoming = spaceIncoming(enemy), { kill, damage } = RANKS[enemy.rank];
  if (incoming.started <= 0) throw new RangeError(`${enemy.id}: no special starts before its kill`);
  const target = { bolts: SURVIVAL_TARGETS.autos * kill * damage, special: SURVIVAL_TARGETS.telegraphs * kill * damage / incoming.started };
  const { shields, armor } = incoming.defense, power = powerAt(enemy.level);
  const bolt = unarmored(target.bolts * shields / incoming.bolts, armor), special = unarmored(target.special * shields, armor);
  return { incoming, target,
    dpsShare: bolt / (SHIP_STOCK.guns.damage / SHIP_STOCK.guns.interval * power * enemy.guns.interval * damage),
    shieldShare: special / (SHIP_STOCK.defense.shields * power * damage) };
}
