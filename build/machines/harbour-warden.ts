// Harbour Warden: the old shipyard's own heavy walker, set to hold the harbour office and still holding it. The Heavy
// Loader's body on the WALKER rig at 1.5×, in the yard's chalk gone grey with its arms, carriage and fork in faded
// cyan. It moves and fights on the loader's clips, keyed to its own scale: the charge, the slam and the shove.
//
// The brief. A yard's loader a generation older than the stations', bigger than a hauler and slower to look at: grey
// where theirs are white, cyan where theirs are terracotta, and every band and joint bare iron. A warden carries
// nothing. In play a captain sees a tall grey walker standing square before a door, its empty fork held low.
import { FACE, FORK_TIPS, LOADER_CONTACTS, loaderClips, loaderParts } from "./heavy-loader";
import type { MachinePart } from "./kit/geometry";
import type { GeometryKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

const SCALE = 1.5;

function parts(kit: GeometryKit): MachinePart[] {
  return loaderParts(kit, "cyan").map(part =>
    part.paint === "chrome" ? { ...part, paint: "iron" } : part.paint === "chalk" ? { ...part, paint: { swatch: "chalk", value: [0.25, 0.6] } } : part);
}

export const rig = "WALKER";
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => parts(kit),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => loaderClips(kit, "harbour-warden", SCALE);
