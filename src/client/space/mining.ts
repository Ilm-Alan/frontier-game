// The helm's pure mining helpers: ore hues and floating pickup shapes.
// The shard decides every hit; space/index.ts flies its bolts and mining-fx.ts draws.
import { CONTENT } from "../../shared/content";
import type { Vec3 } from "../../shared/flight";
import type { CargoLook } from "../../shared/haul";

/** Each ore's hue (linear RGB, about unit brightness): its fragments' tint and glow, a seam rock's veins. */
const ORE_HUES: Readonly<Record<string, Vec3>> = {
  IRON_ORE: [1, 0.42, 0.22], COBALT_ORE: [0.3, 0.55, 1.2], NICKEL_ORE: [0.75, 0.85, 0.9], STARGLASS: [0.55, 0.95, 1.2],
  TITANIUM_ORE: [0.7, 0.68, 0.85], IRIDIUM_ORE: [0.9, 0.9, 1.15], PLATINUM_ORE: [1, 0.95, 0.8], PALLADIUM_ORE: [1.15, 1, 0.75],
};
export const oreHue = (itemId: string): Vec3 => ORE_HUES[itemId] ?? [1, 0.8, 0.55];

/**
 * Cargo-shaped pickups: ore returns null for the mineral cluster renderer; other finds use compact freight loads.
 * The renderer gives identifiable loose hardware (plates and capacitors) its own models instead of these loads.
 * Decor, blueprints and gear use padded instrument cases.
 */
export function pickupLoad(itemId: string): CargoLook | null {
  const item = CONTENT.items[itemId];
  if (!item) return null;
  if (item.kind !== "SALVAGE") return "CASES";
  return item.category === "ORE" ? null : "CRATES";
}
