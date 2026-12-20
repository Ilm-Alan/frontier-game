// Ship upgrades come in ladders of tiers learned in order; a captain's active upgrades are the highest learned tier of
// each ladder. Pure and shared: the server applies them, the client shows them and words the requirement.
import { CONTENT, UPGRADE_KINDS, type ShipUpgrade, type UpgradeKind } from "./content";
import type { ActiveUpgrades } from "./protocol/ship";

const lines = new Map<UpgradeKind, readonly ShipUpgrade[]>();
/** Every tier of `kind`, tier 1 first; content validation keeps the tiers contiguous from 1. */
export function upgradeLine(kind: UpgradeKind): readonly ShipUpgrade[] {
  let line = lines.get(kind);
  if (!line) lines.set(kind, line = Object.values(CONTENT.upgrades).filter(u => u.kind === kind).sort((a, b) => a.tier - b.tier));
  return line;
}

/** The highest learned tier of each kind; a kind with none learned is absent (stock). `unlocked` holds upgrade ids. */
export function activeUpgrades(unlocked: ReadonlySet<string>): ActiveUpgrades {
  const active: ActiveUpgrades = {};
  for (const kind of UPGRADE_KINDS) for (const upgrade of upgradeLine(kind)) if (unlocked.has(upgrade.id)) active[kind] = upgrade.id;
  return active;
}

/** The tier that must be learned first (the one below, of the same kind) when `upgradeId` is out of order, else null. */
export function upgradeRequirement(upgradeId: string, unlocked: ReadonlySet<string>): ShipUpgrade | null {
  const upgrade = CONTENT.upgrades[upgradeId];
  if (!upgrade || upgrade.tier <= 1) return null;
  const before = upgradeLine(upgrade.kind).find(other => other.tier === upgrade.tier - 1);
  return before && !unlocked.has(before.id) ? before : null;
}
