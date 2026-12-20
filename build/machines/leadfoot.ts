// Leadfoot: the hauler at the head of the line on the haul trail (Act 2's "The Lead Machine"). An Ore Hauler at
// 1.65×, the named machines' crest along its dome and a brass way bell off its shoulder, which the others followed
// down the trail. It moves and fights on the loader's clips, keyed to its own scale.
import { FACE, FORK_TIPS, LOADER_CONTACTS, loaderClips } from "./heavy-loader";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { haulerParts } from "./ore-hauler";

const SCALE = 1.65;

export const rig = "WALKER";
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => haulerParts(kit, true),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => loaderClips(kit, "leadfoot", SCALE);
