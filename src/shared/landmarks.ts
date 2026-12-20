import { colliders as splitBooster } from "./landmarks/split-booster";
import { colliders as greenhouseTug } from "./landmarks/greenhouse-tug";
import { colliders as spoilStacks } from "./landmarks/spoil-stacks";
import { colliders as crackedHopper } from "./landmarks/cracked-hopper";
import { colliders as deadTelescope } from "./landmarks/dead-telescope";
import { colliders as engineSockets } from "./landmarks/engine-sockets";
import { colliders as satelliteSnare } from "./landmarks/satellite-snare";
import { colliders as giantsBerth } from "./landmarks/giants-berth";
import { colliders as lifeboatRing } from "./landmarks/lifeboat-ring";
import { colliders as waterCanister } from "./landmarks/water-canister";
import { colliders as outerMarker } from "./landmarks/outer-marker";
import { colliders as tranquilityBeacon } from "./landmarks/tranquility-beacon";
import type { LandmarkCollider } from "./landmarks/types";

/** Runtime landmark IDs and local collision surfaces. Empty entries are non-solid scenery. */
export const LANDMARKS = {
  "split-booster": splitBooster,
  "greenhouse-tug": greenhouseTug,
  "booster-debris-panel": [],
  "booster-debris-shard": [],
  "booster-debris-frame": [],
  "booster-debris-strake": [],
  "booster-debris-bottle": [],
  "spoil-stacks": spoilStacks,
  "cracked-hopper": crackedHopper,
  "dead-telescope": deadTelescope,
  "engine-sockets": engineSockets,
  "satellite-snare": satelliteSnare,
  "giants-berth": giantsBerth,
  "lifeboat-ring": lifeboatRing,
  "water-canister": waterCanister,
  "outer-marker": outerMarker,
  "tranquility-beacon": tranquilityBeacon,
  "berth-service-drone": [],
  "transfer-ice": [],
} satisfies Record<string, LandmarkCollider[]>;
export type LandmarkId = keyof typeof LANDMARKS;
