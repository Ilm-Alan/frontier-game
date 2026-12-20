import type { HullItem } from "../../src/shared/content/types";
import { STARTER_HULL } from "../ships";

/**
 * Each painted ship's certificate. A ship costs its model's price (Voyager 1,800, Pioneer 4,500, Pathfinder 11,000 cr;
 * a Wayfarer a step below the Voyager): 2.6, 5.6 and 11.8 hours of income at the level each model is pitched at.
 * The starter and a quest's ship carry no price: no captain ever carries their certificate.
 */
const certificate = (id: string, name: string, price?: number, priceLevel?: number): HullItem =>
  ({ id: `HULL_${id}`, name, icon: `HULL_${id}`, kind: "HULL", hull: id, ...(price === undefined ? {} : { price, priceLevel }) });

export const HULL_ITEMS: readonly HullItem[] = [
  certificate(STARTER_HULL, "Maiden"),
  certificate("NIGHT_RUNNER_WAYFARER", "Night Runner", 1100, 3),
  certificate("KINGFISHER", "Kingfisher", 1200, 3),
  certificate("RUST_BUCKET_WAYFARER", "Rust Bucket", 900, 3),
  certificate("BRASS_TIDE_VOYAGER", "Brass Tide", 1800, 4),
  certificate("GLACIER_VOYAGER", "Glacier", 1800, 4),
  // Beyond the Bow's reward: only ever earned, never sold.
  certificate("POSTMASTER", "Postmaster"),
  certificate("LAMPLIGHTER", "Lamplighter", 4500, 7),
  certificate("ORCHARD_PIONEER", "Orchard", 4500, 7),
  certificate("SURVEY_PIONEER", "Survey", 4500, 7),
  certificate("ADMIRALTY_PATHFINDER", "Admiralty", 11000, 10),
  certificate("BLACK_SWAN", "Black Swan", 11000, 10),
  certificate("AURORA_PATHFINDER", "Aurora", 11000, 10),
];

export default HULL_ITEMS;
