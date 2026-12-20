// Clear deck aboard a cabin (content/ships.ts `cabin`): the pets, the camera's roam points and reflection probes
// read it. Player locomotion uses shared/space.ts cabinWorld and the common ground solver instead.
// It reads no content, so the station's light field and baker do not depend on content/.
import type { CabinDoor, CabinLayout, CabinRoom } from "./content/types";

/** Walkers keep this far from the walls and the furniture aboard (a body's half width). */
export const CABIN_CLEARANCE = 0.3;
/** Within `room`, `margin` in from its walls including cut or rounded corners. */
export function inRoom({ box: [x0, z0, x1, z1], chamfer, bowRadius = 0 }: CabinRoom, x: number, z: number, margin: number): boolean {
  if (x < x0 + margin || x > x1 - margin || z < z0 + margin || z > z1 - margin) return false;
  if (bowRadius && z > z1 - bowRadius) {
    const dx = Math.max(x0 + bowRadius - x, x - (x1 - bowRadius), 0), dz = z - (z1 - bowRadius);
    if (dx * dx + dz * dz > (bowRadius - margin) ** 2) return false;
  }
  if (!chamfer) return true;
  const cut = chamfer + margin * Math.SQRT2, dx = Math.min(x - x0, x1 - x), dz = Math.min(z - z0, z1 - z);
  return dx + dz >= cut;
}
/** Through `door`'s opening, `margin` in from its jambs, a stride either side of the wall. */
function inDoor({ at: [dx, dz], width, normal }: CabinDoor, x: number, z: number, margin: number): boolean {
  const across = normal === "X" ? Math.abs(z - dz) : Math.abs(x - dx), through = normal === "X" ? Math.abs(x - dx) : Math.abs(z - dz);
  return across <= width / 2 - margin && through <= 0.6;
}
/** Whether a walker stands clear at (x, z): in a room or a doorway, `margin` from the walls and out of the furniture. */
export function cabinWalkable(cabin: CabinLayout, x: number, z: number, margin = CABIN_CLEARANCE): boolean {
  if (!cabin.rooms.some(room => inRoom(room, x, z, margin)) && !cabin.doors.some(door => inDoor(door, x, z, margin))) return false;
  return !cabin.furniture.some(({ box: [x0, z0, x1, z1] }) => x > x0 - margin && x < x1 + margin && z > z0 - margin && z < z1 + margin);
}
