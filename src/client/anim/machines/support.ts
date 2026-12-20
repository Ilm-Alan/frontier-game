// Baked leg keys plant each source clip, but quaternion blends need their own support: interpolation between
// two grounded poses is not grounded. Two analytic boot envelopes correct only that blend's vertical offset: a boot
// in the floor always lifts the body, and a floating body comes down onto its lower boot except by the share its gait
// floats it on purpose (the `flight` curve).
import { WALKER_BOOT } from "../../../shared/machine-dimensions";
import { RIGS } from "../../../shared/rigs";
import { CURVES } from "../clip";
import type { Pose } from "../pose";
import { multiplyAt } from "../quat";

const FLIGHT = CURVES.indexOf("flight");
export function walkerSupport(rig: "WALKER" | "CRANE", scale: number): (pose: Pose) => void {
  const bones = RIGS[rig].bones;
  const chains = ["L", "R"].map(side => ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`].map(name => {
    const slot = bones.findIndex(bone => bone.name === name);
    return { slot: slot * 4, bone: bones[slot]! };
  }));
  const ankle = chains[0]!.reduce((height, { bone }) => height + bone.position[1], 0);
  const centreY = WALKER_BOOT.y - ankle;
  const coreX = WALKER_BOOT.size[0] / 2 - WALKER_BOOT.round;
  const coreY = WALKER_BOOT.size[1] / 2 - WALKER_BOOT.round;
  const coreZ = WALKER_BOOT.size[2] / 2 - WALKER_BOOT.round;
  const turn = new Float64Array(4);
  return pose => {
    let low = Infinity;
    for (const chain of chains) {
      for (let k = 0; k < 4; k++) turn[k] = pose.rot[pose.root * 4 + k]!;
      let height = pose.move[1]! / scale;
      for (const { slot, bone } of chain) {
        const x = turn[0]!, y = turn[1]!, z = turn[2]!, w = turn[3]!;
        height += 2 * (x * y + w * z) * bone.position[0]
          + (1 - 2 * (x * x + z * z)) * bone.position[1] + 2 * (y * z - w * x) * bone.position[2];
        multiplyAt(turn, 0, turn, 0, bone.rotation, 0);
        multiplyAt(turn, 0, turn, 0, pose.rot, slot);
      }
      const x = turn[0]!, y = turn[1]!, z = turn[2]!, w = turn[3]!;
      const upX = 2 * (x * y + w * z), upY = 1 - 2 * (x * x + z * z), upZ = 2 * (y * z - w * x);
      low = Math.min(low, height + upY * centreY + upZ * WALKER_BOOT.ahead
        - Math.abs(upX) * coreX - Math.abs(upY) * coreY - Math.abs(upZ) * coreZ - WALKER_BOOT.round);
    }
    const flight = Math.min(1, Math.max(0, pose.curve[FLIGHT]!));
    pose.move[1] = pose.move[1]! - (low > 0 ? low * (1 - flight) : low) * scale;
  };
}
