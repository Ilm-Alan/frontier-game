// Two-bone IK. A rig's IK (RigIk) is what the animator and the planted feet (plant.ts) run over a pose: the ground IK
// that plants the feet and the support hand on a two-handed weapon. This file holds the shared solve (solveLimb); the
// person's IK is anim/person/ik.ts. Each solve blends over the clip's pose by a weight, and runs when a clip is authored too, so a clip's
// legs and arms are keyed from the same solver the game plays.
import type { Pose } from "./pose";
import { add, aligning, between, conjugate, cross, dot, multiply, rotate, scale, sub, unit, type Quat, type Vec3 } from "./quat";

/** A rig's IK, as the animator runs it (AnimationSet `ik`). */
export interface RigIk {
  /** An ankle rests this high over the floor: where a planted foot lands. */
  readonly ankleHeight: number;
  /** Writes the FK ankle/optional sole turn in actor space; returns the lowest sole clearance above the actor's ground. */
  footFrame(pose: Pose, side: "L" | "R", out: Vec3, turn?: Quat): number;
  /**
   * Plants each foot: the leg solved so its ankle lands on `goals[side]` (the actor's frame), the sole turned to `yaw`
   * (radians off the facing), blended in by `weights[side]`. `preserveBend` is false when authoring unbaked keyed legs.
   */
  plantFeet(pose: Pose, goals: Readonly<Record<"L" | "R", Readonly<Vec3>>>, yaw: Readonly<Record<"L" | "R", number>>,
    weights: Readonly<Record<"L" | "R", number>>, preserveBend?: boolean): void;
  /** The second hand on a two-handed weapon's front grip, by `weight` (the pose's `support` curve). */
  supportHand(pose: Pose, weight: number): void;
}

/** An arm or leg for the two-bone solve: its root in its parent's frame, its middle joint in the upper bone's, its end in the lower's. */
export interface Limb { root: Vec3; joint: Vec3; end: Vec3; upper: number; lower: number }
export const limb = (root: Vec3, joint: Vec3, end: Vec3): Limb => ({ root, joint, end, upper: Math.hypot(...joint), lower: Math.hypot(...end) });

/**
 * The upper and lower bones that put `arm`'s end on `target` (its parent's frame), the middle joint on the circle both
 * bones allow, turned toward `pole`. The upper bone turns so the joint's hinge (its local x) lies across the bend: the
 * lower bone then only pitches, as an elbow or knee does, and never bends sideways. `bend` −1 hinges the other way (a knee).
 */
export function solveLimb(arm: Limb, target: Readonly<Vec3>, pole: Readonly<Vec3>, bend = 1): [upper: Quat, lower: Quat] {
  const reach = sub(target, arm.root), u = unit(reach);
  const d = Math.min(arm.upper + arm.lower - 1e-4, Math.max(Math.abs(arm.upper - arm.lower) + 1e-4, Math.hypot(...reach)));
  const along = (arm.upper ** 2 - arm.lower ** 2 + d * d) / (2 * d), out = Math.sqrt(Math.max(0, arm.upper ** 2 - along ** 2));
  const side = unit(sub(pole, scale(u, dot(pole, u))));
  const joint = add(arm.root, add(scale(u, along), scale(side, out)));
  const end = add(arm.root, scale(u, d));
  const upperDir = unit(sub(joint, arm.root)), lowerDir = unit(sub(end, joint));
  const hinge = scale(unit(cross(lowerDir, upperDir)), bend), restDir = unit(arm.joint);
  const qUpper = aligning(restDir, unit(sub([1, 0, 0], scale(restDir, restDir[0]))), upperDir, unit(sub(hinge, scale(upperDir, dot(hinge, upperDir)))));
  const qLower = multiply(between(unit(rotate(qUpper, arm.end)), lowerDir), qUpper);
  return [qUpper, multiply(conjugate(qUpper), qLower)];
}
