// Shears: the Fabrication Court's named machine. The cutter's body at 1.35×, a saw on each of two raised
// booms, a brighter eye and a chrome crest along the dome: the same family, plainly the one in charge. It moves and
// fights on the cutter's clips and adds its lunge.
import type { Frame } from "../../src/client/anim/clip";
import type { MachineClips } from "../../src/client/anim/machines/common";
import { CUTTER_CONTACTS, CAB, cutterClips, heavyParts, REST, SAW_MOUTH, SAW_READY, SCREAMING, SPINNING } from "./industrial-cutter";
import type { ClipKit, MachineClipsOf, MachineGeometryOf } from "./kit/model";

const RIG = "HEAVY";

/** Shears' lunge: the boom reared back with the turret square, then thrown forward as the tracks drive in. */
const LUNGE_WIND: Frame = { $root: [0, 0, -0.08], ArmUpper: [0.2, 0, 0], ArmFore: [0.08, 0, 0], ToolHead: [0.4, 0, 0], Chassis: [0.08, 0, 0] };
const LUNGE: Frame = { $root: [0, 0, 0.25], ArmUpper: [-0.1, 0, 0], ArmFore: [-0.05, 0, 0], ToolHead: [-0.35, 0, 0], Chassis: [-0.08, 0, 0] };

export const rig = RIG;
export const scale = 1.35;
export const contacts = CUTTER_CONTACTS;
export const geometry: MachineGeometryOf = kit => ({
  parts: () => heavyParts(kit, { twin: true, crest: true }),
  anchors: {
    muzzle: { bone: "ToolHead", at: SAW_MOUTH },
    head: { bone: "Turret", at: CAB },
  },
});
const built = new WeakMap<ClipKit, MachineClips>();
/** Shears' clips, built once as the cutter's are: the farm's shearer (build/machines/threshing-jack.ts) plays the very same clips. */
export const clips: MachineClipsOf = kit => {
  let made = built.get(kit);
  if (!made) built.set(kit, made = author(kit));
  return made;
};
const author: MachineClipsOf = kit => {
  const { dash, ease, release, TAU, windup } = kit, cutter = cutterClips(kit);
  /**
   * Shears' dash: the boom thrust on and out as the tracks drive, the saw biting and chattering, the nose rocking up as
   * it surges and down as it brakes, the turret shimmying on its ring.
   */
  const lungeDash = dash("shears/lunge-dash", RIG, REST, LUNGE, u => {
    const lurch = Math.sin(Math.PI * u) * (1 - u), settle = ease(u), chatter = Math.sin(6 * Math.PI * u) * (1 - u);
    return {
      Chassis: [0.15 * lurch - 0.08 * settle, 0, 0], Turret: [0, 0.08 * chatter, 0], ArmUpper: [-0.25 * settle, 0, 0],
      ArmFore: [-0.18 * settle, 0, 0], ToolHead: [-0.28 * settle + 0.1 * chatter, 0, 0], Hopper: [0.22 * Math.sin(TAU * u) * (1 - u), 0, 0],
    };
  }, SCREAMING);
  return {
    ...cutter,
    windups: { ...cutter.windups, CUTTER_LUNGE: windup("shears/lunge", RIG, REST, LUNGE_WIND, LUNGE, SPINNING) },
    dashes: { ...cutter.dashes, CUTTER_LUNGE: lungeDash },
    releases: { ...cutter.releases, CUTTER_LUNGE: release("shears/lunge-release", RIG, REST, LUNGE, undefined, { saw: [[0, 1], [1, SAW_READY]] }) },
  };
};
