// The actor skeletons: bone names, parents and rest transforms. The generator binds machine parts to
// these bones and the client poses them by name, so both read this one table. Positions and rotations are relative
// to the parent bone (or the actor root), in metres, +y up and +z forward; quaternions are [x, y, z, w].

import { PERSON_BONES } from "./person";

export type RigKind = "CART" | "HOVER" | "HEAVY" | "WALKER" | "CRANE" | "PERSON";
export interface RigBone {
  name: string;
  parent: string | null;
  position: [number, number, number];
  rotation: [number, number, number, number];
}
/** Parents precede their children. */
export interface RigDefinition { bones: readonly RigBone[] }

const IDENTITY: RigBone["rotation"] = [0, 0, 0, 1];
const bone = (name: string, parent: string | null, position: RigBone["position"], rotation = IDENTITY): RigBone =>
  ({ name, parent, position, rotation });
const SQRT_HALF = Math.SQRT1_2;

export const RIGS: Readonly<Record<RigKind, RigDefinition>> = {
  CART: {
    bones: [
      bone("Chassis", null, [0, 0.31, 0]),
      bone("BotTorso", "Chassis", [0, 0.24, 0]),
      bone("BotHead", "BotTorso", [0, 0.379, 0]),
      bone("ToolUpper.L", "BotTorso", [-0.3, 0.41, 0]),
      bone("ToolFore.L", "ToolUpper.L", [-0.1, -0.25, 0.06]),
      bone("ToolUpper.R", "BotTorso", [0.3, 0.41, 0]),
      bone("ToolFore.R", "ToolUpper.R", [0.1, -0.25, 0.06]),
      bone("WheelFront.L", "Chassis", [-0.365, -0.103, 0.24]),
      bone("WheelRear.L", "Chassis", [-0.365, -0.103, -0.24]),
      bone("WheelFront.R", "Chassis", [0.365, -0.103, 0.24]),
      bone("WheelRear.R", "Chassis", [0.365, -0.103, -0.24]),
    ],
  },
  HOVER: {
    bones: [
      bone("Body", null, [0, 0.76, 0]),
      // The sprayer's head turns about its own centre at (0, 0.97, 0.2) in model axes, a ball seated in its nose
      // (build/machines/sprayer).
      bone("Sensor", "Body", [0, 0.21, 0.2], [0, -SQRT_HALF, -SQRT_HALF, 0]),
      bone("Fan.L", "Body", [0.38, 0.04, 0], [-0.5, -0.5, -0.5, 0.5]),
      bone("Fan.R", "Body", [-0.38, 0.04, 0], [-0.5, 0.5, 0.5, 0.5]),
      // Each leg's hip ball at (±0.13, 0.63, 0.1) and the tool's hinge drum, its axle along x through (0, 0.65, 0.22), in
      // model axes: both swing about x (build/machines/sprayer, welder).
      bone("Arm.L", "Body", [0.13, -0.13, 0.1], [0.807913244, 0.380800247, 0.380800247, 0.23928754]),
      bone("Arm.R", "Body", [-0.13, -0.13, 0.1], [0.807913244, -0.380800247, -0.380800247, 0.23928754]),
      bone("Tool", "Body", [0, -0.11, 0.22], [0.815582752, 0, 0, 0.578640461]),
    ],
  },
  HEAVY: {
    bones: [
      bone("Chassis", null, [0, 0.48, 0]),
      bone("Track.L", "Chassis", [0.6, -0.16, 0], [0, -SQRT_HALF, -SQRT_HALF, 0]),
      bone("Track.R", "Chassis", [-0.6, -0.16, 0], [0, -SQRT_HALF, -SQRT_HALF, 0]),
      bone("Turret", "Chassis", [0, 0.54, 0.03], [0.519462705, 0, 0, 0.854493141]),
      bone("ArmUpper", "Turret", [-0.35, 0.212074727, 0.177550897], [0.415465653, -0.706068993, -0.17217049, 0.547002971]),
      bone("ArmFore", "ArmUpper", [0, 0.3765634, 0], [-0.131131023, 0.709507048, -0.157403603, 0.674261451]),
      bone("ToolHead", "ArmFore", [0, 0.331059128, 0], [0.0378720649, 0, 0, 0.999282598]),
      // The saw axle at (0, 0.64, 1.04) in model axes, so each saw on it spins about its own centre (build/machines/cutter).
      bone("Saw", "ToolHead", [0.5, 0.129101732, -0.01525264], [-0.863209498, 0, 0, 0.504845881]),
      // The hopper's hinge pin across the cab's back at (0, 1.1, −0.345) in model axes, model-aligned: it turns with the
      // turret and swings about x (build/machines/cutter).
      bone("Hopper", "Turret", [0, -0.296082629, -0.243639245], [-0.519462705, 0, 0, 0.854493141]),
    ],
  },
  // The Heavy Loader: two legs under a cab, a fork mast pivoting at the cab's front and the fork carriage on it.
  WALKER: {
    bones: walkerBones([0, 0.1, 0.62], [0, -0.85, 0.24]),
  },
  // Old Hoist: the walker's legs and cab, a crane boom rising from the cab's front and the hook block hanging
  // from the boom head, so the hook swings from where it hangs.
  CRANE: {
    bones: walkerBones([0, 0.15, 0.4], [0, 1.65, 1.1]),
  },
  // The person: the player character, its table in person.ts beside its chains and sockets.
  PERSON: { bones: PERSON_BONES },
};
/**
 * The two-legged rigs: legs from the hips, the cab on them, and its tool's `mast` and `tool` bone offsets. Each leg
 * joint is the centre of its chrome ball (build/machines/loader.ts), the ankle 0.2 m up, above the boot.
 */
function walkerBones(mast: RigBone["position"], tool: RigBone["position"]): RigBone[] {
  return [
    bone("Hips", null, [0, 1.05, 0]),
    ...(["L", "R"] as const).flatMap(side => {
      const x = side === "L" ? 0.5 : -0.5;
      return [
        bone(`Thigh.${side}`, "Hips", [x, -0.05, 0]),
        bone(`Shin.${side}`, `Thigh.${side}`, [0, -0.5, 0.12]),
        bone(`Foot.${side}`, `Shin.${side}`, [0, -0.3, -0.08]),
      ];
    }),
    bone("Cab", "Hips", [0, 0.25, 0]),
    bone("Mast", "Cab", mast),
    bone("Tool", "Mast", tool),
  ];
}
