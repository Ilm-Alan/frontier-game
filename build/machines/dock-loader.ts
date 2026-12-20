// The Dock Loader: Gantry Works' own freight walker on the receiving floor, the Heavy Loader's lighter cousin. The same
// body on the WALKER rig at 1.15× instead of 1.25×, its arms, carriage and fork in the Works' terracotta in place of the
// heavy-lift ring's ochre: the same family, plainly the Works' livery. It moves and fights on the loader's clips, keyed
// to its own scale; it has the shove and the slam, never the charge. Much smaller and the loader's strides step faster
// than legs read at the shared enemy paces.
import { FACE, FORK_TIPS, LOADER_CONTACTS, loaderClips, loaderParts } from "./heavy-loader";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";

const SCALE = 1.15;

export const rig = "WALKER";
export const scale = SCALE;
export const contacts = LOADER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => loaderParts(kit, "terracotta"),
  anchors: {
    muzzle: { bone: "Tool", at: FORK_TIPS },
    head: { bone: "Cab", at: FACE },
  },
});
export const clips: MachineClipsOf = kit => loaderClips(kit, "dock-loader", SCALE);
