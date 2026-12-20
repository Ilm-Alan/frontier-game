import { resolveKit } from "../src/shared/abilities";
import { CONTENT, type Item, type WeaponItem } from "../src/shared/content";

const itemId = "TEST_FULL_LAUNCHER";
const abilities = [
  "EXPLOSIVE_ROCKET", "CRYO_ROCKET", "HEAVY_WARHEAD", "CRYO_BURST", "PHASE_SHIFT",
  "STASIS", "UPKEEP", "ISOLATION_FIELD", "HOT_LAUNCH", "OVERDRIVE",
];

export interface LauncherFixture {
  itemId: string;
  cleanup(): void;
}

/** Keep unavailable launcher mechanics independent of progression weapon kits. */
export function installLauncherFixture(): LauncherFixture {
  const items = CONTENT.items as Record<string, Item>;
  const previous = items[itemId];
  const base = CONTENT.items.TYCHO_ROCKET_LAUNCHER as WeaponItem;
  items[itemId] = { ...base, id: itemId, abilities };
  return { itemId, cleanup() {
    if (previous) items[itemId] = previous;
    else delete items[itemId];
  } };
}

export function launcherKit() {
  const fixture = installLauncherFixture();
  try {
    return resolveKit(fixture.itemId);
  } finally {
    fixture.cleanup();
  }
}
