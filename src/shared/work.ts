import { CONTENT } from "./content";

const SHELVED = new Set(Object.values(CONTENT.vendors).flatMap(vendor => vendor.stock));
const FINDS = Object.values(CONTENT.items).flatMap(item => item.kind === "BLUEPRINT" && !SHELVED.has(item.id) ? [item] : []);
/**
 * The equal-choice blueprint pool for an authored independent source chance at `level` (a kill's enemy level): every
 * blueprint no shelf sells, priced at or below that level. Empty where no find is that low.
 */
export function findPool(level: number): readonly string[] {
  return FINDS.filter(item => (item.priceLevel ?? Infinity) <= level).map(item => item.id);
}
