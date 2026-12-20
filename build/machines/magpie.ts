// Magpie: the strays' ringleader, a named maintenance drone nesting in the Cargo Spine (the opening's quest "Magpie").
// The drone's body at 1.5×, a chrome crest over its bubble and a brass-bright trinket pinched in its gripper: the same
// family, plainly the one in charge. It moves and fights on the drone's clips and adds its burst.
import type { Frame } from "../../src/client/anim/clip";
import { CLAMP_MOUTH } from "../../src/shared/machine-dimensions";
import { DRONE_CONTACTS, DRONE_REST, droneClips, droneParts, HEAD_ANCHOR } from "./maintenance-drone";
import type { MachineClipsOf, MachineGeometryOf } from "./kit/model";

const RIG = "CART";

/** A named drone's burst: it crouches with both claws drawn in over the head, then throws them wide as the round goes off. */
export const BURST_WIND: Frame = { $root: [0, -0.1, 0], Chassis: [0.06, 0, 0], BotTorso: [-0.14, 0, 0], BotHead: [-0.12, 0, 0], "ToolUpper.L": [-1, 0, -0.35], "ToolFore.L": [-0.7, 0, 0], "ToolUpper.R": [-1, 0, 0.35], "ToolFore.R": [-0.7, 0, 0] };
export const BURST: Frame = { $root: [0, 0.05, 0], Chassis: [-0.03, 0, 0], BotTorso: [0.1, 0, 0], "ToolUpper.L": [-0.1, 0, -1.2], "ToolFore.L": [0.1, 0, 0], "ToolUpper.R": [-0.1, 0, 1.2], "ToolFore.R": [0.1, 0, 0] };

export const rig = RIG;
export const scale = 1.5;
export const contacts = DRONE_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => droneParts(kit, "named"),
  anchors: {
    muzzle: { bone: "ToolFore.R", at: CLAMP_MOUTH },
    head: { bone: "BotHead", at: HEAD_ANCHOR },
  },
});
export const clips: MachineClipsOf = kit => {
  const { release, windup } = kit, drone = droneClips(kit);
  return {
    ...drone,
    windups: { ...drone.windups, BURST: windup("magpie/burst", RIG, DRONE_REST, BURST_WIND, BURST) },
    releases: { ...drone.releases, BURST: release("magpie/burst-release", RIG, DRONE_REST, BURST) },
  };
};
