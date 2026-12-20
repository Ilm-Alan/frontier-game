// Ore Mule: a co-op freight walker left to graze the floor under the Landing when the pump station's work stopped,
// gone feral in herds. The Heavy Loader's body on the WALKER rig at 1.2×, its arms, carriage and fork in graphite
// where the heavy-lift ring's are ochre: a work animal, dusty and dark against the pale floor. It moves and fights on
// the loader's clips, keyed to its own scale; it has the shove and the slam, never the charge.
import { FACE, FORK_TIPS, LOADER_CONTACTS, loaderClips, loaderParts } from "./heavy-loader";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";

const SCALE = 1.2;

export const rig = "WALKER";
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => loaderParts(kit, "graphite"),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => loaderClips(kit, "ore-mule", SCALE);
