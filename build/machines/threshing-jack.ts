// Threshing Jack: the farm's shearing machine, loose in the lava tube with the herd it was built to shear (Act 1's
// "The Shearer"). The harvester's body at 1.5 times its size with a saw on each of two booms and the named machines'
// crest, its hopper heaped with wool: plainly the harvesters' kin, and the one that never stopped working. It moves
// and fights on the Shears' clips, the cutter's with a lunge.
import { harvesterParts } from "./feral-harvester";
import { CAB, CUTTER_CONTACTS, SAW_MOUTH } from "./industrial-cutter";
import type { MachineGeometryOf } from "./kit/model";
import { clips as shearsClips } from "./shears";

export const rig = "HEAVY";
export const scale = 1.5;
export const contacts = CUTTER_CONTACTS;
export const clips = shearsClips;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => harvesterParts(kit, true),
  anchors: {
    muzzle: { bone: "ToolHead", at: SAW_MOUTH },
    head: { bone: "Turret", at: CAB },
  },
});
