// Mast Sentry: the relay mast's own watch drone, hung over the crests and paths of the central peak. A Claim Guard's
// body and clips in the old yard's chalk and cyan, its hat a plain cap (build/machines/claim-guard.ts `guardParts`,
// `mast`): Brightline bought its guards from the pattern the yard left behind.
import { FACE, GUARD_CONTACTS, guardClips, guardParts, MUZZLE } from "./claim-guard";
import type { MachineGeometryOf } from "./kit/model";

export const rig = "HOVER";
export const scale = 1.3;
export const contacts = GUARD_CONTACTS;
export const clips = guardClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => guardParts(kit, true),
  anchors: {
    muzzle: { bone: "Tool", at: MUZZLE },
    head: { bone: "Body", at: FACE },
  },
});
