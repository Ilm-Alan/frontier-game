// Lantern: the claim guard the surveyor posts a bounty on. It left the claim line for the Sentinels' ridge and
// watches the haul trail from there, a third again a guard's size, its lamp seen from the trail below. A Claim
// Guard's body and clips at its own scale.
import { FACE, GUARD_CONTACTS, guardClips, guardParts, MUZZLE } from "./claim-guard";
import type { MachineGeometryOf } from "./kit/model";

export const rig = "HOVER";
export const scale = 1.75;
export const contacts = GUARD_CONTACTS;
export const clips = guardClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => guardParts(kit, false),
  anchors: {
    muzzle: { bone: "Tool", at: MUZZLE },
    head: { bone: "Body", at: FACE },
  },
});
