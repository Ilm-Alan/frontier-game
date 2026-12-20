// The ship every report flies: a captain of a level is expected to have learned every upgrade tier priced at or below
// it (finds and ability ranks included), each kind at its highest such tier. No cash model decides it.
import { expectedUpgrades } from "../../content/upgrades";
import { STARTER_HULL, type ShipUpgrade } from "../../src/shared/content";
import { activeUpgrades } from "../../src/shared/ship-upgrades";
import { shipStats, shipUtility, upgradesOf } from "../../src/shared/ship-stats";
import type { ActiveUpgrades } from "../../src/shared/protocol/ship";

/** The active upgrades of a captain of `level`. */
export const expectedActive = (level: number): ActiveUpgrades => activeUpgrades(new Set(expectedUpgrades(level).map(upgrade => upgrade.id)));
/** The active upgrades of a captain of `level`, as content. */
export const expectedFit = (level: number): ShipUpgrade[] => upgradesOf(expectedActive(level));
/** The starter hull flown with `fitLevel`'s expected upgrades by an owner of `ownerLevel`, and its work numbers. */
export function expectedShip(fitLevel: number, ownerLevel = fitLevel) {
  const upgrades = expectedActive(fitLevel);
  return { ...shipStats({ hull: STARTER_HULL, upgrades, level: ownerLevel }), utility: shipUtility(upgrades), fit: upgradesOf(upgrades) };
}
