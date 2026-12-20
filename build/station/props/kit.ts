// What the station's prop builders share: the builder type, a slot's placement and frame, and the chalk and ring pieces.
import type { Manifold } from "manifold-3d";
import { manifold } from "../../core/manifold";
import { compose, transform, type AnchorSpec, type MeshData, type Part } from "../../core/mesh";
import type { AnchorExtras, Quat, Vec3 } from "../../core/types";
import type { PropSlot } from "../../../src/shared/world";
import { PAINTS } from "../../core/paint";
import { yawQuat } from "../../core/primitives";
import type { RoomContext } from "../room";

export type PropBuilder = (slot: PropSlot, ctx: RoomContext) => Part[];

export const place = (slot: PropSlot, mesh: MeshData) => transform(mesh, compose(slot.at, yawQuat(slot.yaw)));

/** A point in the slot's own frame (x along its footprint width, z along its depth, y up), in the world. */
export function world(slot: PropSlot, [x, y, z]: Vec3): Vec3 {
  const c = Math.cos(slot.yaw), s = Math.sin(slot.yaw);
  return [slot.at[0] + c * x + s * z, slot.at[1] + y, slot.at[2] - s * x + c * z];
}
/**
 * The worked prop's moving part (its interactable's, content `onProp`): `children`, drawn in a frame at `pivot` in
 * the slot's frame and turned as the slot, which the client moves through `motion` while the prop is worked. A worked
 * prop answers its work with this, or with a screen of its own.
 */
export function workPart(slot: PropSlot, ctx: RoomContext, pivot: Vec3, motion: Omit<Extract<AnchorExtras, { anchor: "work" }>, "anchor">, children: Part[]): void {
  ctx.anchors.push({ name: `${slot.id}-work`, position: world(slot, pivot), rotation: yawQuat(slot.yaw), extras: { anchor: "work", ...motion }, children } satisfies AnchorSpec);
}
/** The slot's yaw, then a tilt back by `pitch` radians about its x: a face on local +z turns up toward +y. */
export function facingQuat(yaw: number, pitch = 0): Quat {
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(-pitch / 2), Math.cos(-pitch / 2)];
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
export const cylinder = (height: number, radius: number, segments: number) => manifold().Manifold.cylinder(height, radius, radius, segments, true);
/** Chalk shells and parts hung or stacked: one lighter chalk so props read against the walls. */
export const CHALK = PAINTS.chalk;

// ---- Arrivals' hall fittings ---------------------------------------------------------------------------------------

/** A flat chalk ring `outer`–`inner` round, `proud` deep, its back on the plane z = 0, facing +z: the station's mark. */
export function chalkRing(outer: number, inner: number, proud: number): Manifold {
  const { Manifold } = manifold();
  return Manifold.cylinder(proud, outer, outer, 32).subtract(Manifold.cylinder(proud + 0.02, inner, inner, 32).translate(0, 0, -0.01));
}
