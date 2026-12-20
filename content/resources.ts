import type { ResourceDef } from "../src/shared/content/types";

/** What a character carries and abilities spend, restore or grant. Order is the HUD's. */
export const RESOURCES: readonly ResourceDef[] = [
  // Focus is small and quick to replenish, regulating attack cadence.
  { id: "FOCUS", name: "Focus", max: 100, regen: { inCombat: 10, outOfCombat: 10 }, start: "FULL", scope: "CHARACTER", shownBy: "ANY", display: "BAR" },

  { id: "ENERGY", name: "Energy", max: 500, perLevel: 50, regen: { inCombat: 5, outOfCombat: 50 }, start: "FULL", scope: "CHARACTER", shownBy: "ANY", display: "BAR" },
  // Surge is granted as attacks fire while the kit has a spender, spent whole by finishers, and lost with the kit or on defeat.
  // Out of combat it loses a whole pip every 2 s, so it carries into a quick next pull but is never banked for an opener.
  { id: "SURGE", name: "Surge", max: 5, regen: { inCombat: 0, outOfCombat: 0 }, drainSeconds: 2, start: "EMPTY", scope: "KIT", shownBy: "COST", display: "PIPS", minimumSpend: 1 },
];

export default RESOURCES;
