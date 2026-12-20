import type { Quat, Vec3 } from "../flight";

/** A landmark-local collision surface, shared by browser prediction and server flight. */
export interface LandmarkCollider {
  kind: "BOX" | "ELLIPSOID";
  center: Vec3;
  half: Vec3;
  orientation?: Quat;
}
