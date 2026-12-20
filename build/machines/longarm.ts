// Longarm: the picker the surveyor posts a bounty on, alone at the boulder field's south end. A Trail Picker's body a
// third again its size, with the crest the yard gave its lead crane, gone to bare iron, and the one beacon among the
// pickers that still burns. It moves and fights on the hoist's clips, keyed to its own scale.
import { FACE, HOIST_CONTACTS, hoistClips, HOOK } from "./old-hoist";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { pickerParts } from "./trail-picker";

const SCALE = 1.4;

export const rig = "CRANE";
export const scale = SCALE;
export const contacts = HOIST_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => pickerParts(kit, true),
  anchors: {
    muzzle: { bone: "Tool", at: HOOK },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => hoistClips(kit, "longarm", SCALE);
