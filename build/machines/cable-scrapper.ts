// Cable Scrapper: the cable drone gone feral in the trenches round Tycho's Landing, rust red with its reel on its back
// (build/machines/stray-scrapper.ts). It moves and fights on the drone's clips.
import { CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import { DRONE_CONTACTS, droneClips, HEAD_ANCHOR } from "./maintenance-drone";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";
import { strayParts } from "./stray-scrapper";

export const rig = "CART";
export const scale = 1.1;
export const contacts = DRONE_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => strayParts(kit, "cable"),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
export const clips: MachineClipsOf = kit => droneClips(kit);
