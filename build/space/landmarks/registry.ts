// Asset-only generators, checked against the shared runtime landmark IDs.
import { landmark as splitBooster } from "./split-booster";
import { landmark as greenhouseTug } from "./greenhouse-tug";
import { BOOSTER_DEBRIS_LANDMARKS } from "./booster-debris";
import { landmark as spoilStacks } from "./spoil-stacks";
import { landmark as crackedHopper } from "./cracked-hopper";
import { landmark as deadTelescope } from "./dead-telescope";
import { landmark as engineSockets } from "./engine-sockets";
import { landmark as satelliteSnare } from "./satellite-snare";
import { landmark as giantsBerth } from "./giants-berth";
import { landmark as lifeboatRing } from "./lifeboat-ring";
import { landmark as waterCanister } from "./water-canister";
import { landmark as berthServiceDrone } from "./berth-service-drone";
import { landmark as transferIce } from "./transfer-ice";
import { landmark as outerMarker } from "./outer-marker";
import { landmark as tranquilityBeacon } from "./tranquility-beacon";
import type { LandmarkDefinition } from "./types";
import type { LandmarkId } from "../../../src/shared/landmarks";

export const LANDMARK_GENERATORS = {
  "split-booster": splitBooster,
  "greenhouse-tug": greenhouseTug,
  ...BOOSTER_DEBRIS_LANDMARKS,
  "spoil-stacks": spoilStacks,
  "cracked-hopper": crackedHopper,
  "dead-telescope": deadTelescope,
  "engine-sockets": engineSockets,
  "satellite-snare": satelliteSnare,
  "giants-berth": giantsBerth,
  "lifeboat-ring": lifeboatRing,
  "water-canister": waterCanister,
  "berth-service-drone": berthServiceDrone,
  "transfer-ice": transferIce,
  "outer-marker": outerMarker,
  "tranquility-beacon": tranquilityBeacon,
} satisfies Record<LandmarkId, LandmarkDefinition>;
