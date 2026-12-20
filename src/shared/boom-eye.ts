// Pose-determined camera obstruction against rendered scenery, never a width or corner test.
// The centre sightline and the eye's path along the boom stay clear without turning the view.
import { boomCamera, boomRay, OPEN_SPACE, PERSON_NEAR, restingBoom, type Boom, type CameraBound, type CameraPose, type CameraSpace } from "./camera";
import type { Vec3 } from "./protocol";
import { terrainHeight, type Terrain } from "./terrain";
import { CAMERA } from "./rules";

/** Search inward from the requested distance, refining the first clear interval to a millimetre. */
const STEP = { along: 0.05, exact: 1e-3 } as const;
// One millimetre along the boom keeps the point off a coincident surface after millimetre refinement.
// This is a numerical boundary margin, not near-plane, lens-width or body clearance.
const CLEARANCE = STEP.exact;

/** Whether `p` stands inside `bound` (its cut corners kept out). */
function inBound({ lo, hi, chamfer, bowRadius = 0 }: CameraBound, p: Readonly<Vec3>, verticalClearance = 0): boolean {
  if (p[0] < lo[0] || p[0] > hi[0] || p[1] < lo[1] + verticalClearance || p[1] > hi[1] - verticalClearance || p[2] < lo[2] || p[2] > hi[2]) return false;
  if (bowRadius && p[2] > hi[2] - bowRadius) {
    const dx = Math.max(lo[0] + bowRadius - p[0], p[0] - (hi[0] - bowRadius), 0), dz = p[2] - (hi[2] - bowRadius);
    if (dx * dx + dz * dz > bowRadius * bowRadius) return false;
  }
  for (let corner = 0; corner < 4 && chamfer > 0; corner++) {
    const sx = corner & 1 ? -1 : 1, sz = corner & 2 ? -1 : 1;
    if (sx * (p[0] - (corner & 1 ? hi[0] : lo[0])) + sz * (p[2] - (corner & 2 ? hi[2] : lo[2])) < chamfer) return false;
  }
  return true;
}
/** Whether `p` stands inside one of `bounds`: in the walked world. */
export function inWorld(bounds: readonly CameraBound[], p: Readonly<Vec3>): boolean {
  for (const bound of bounds) if (inBound(bound, p)) return true;
  return false;
}

const probe: Vec3 = [0, 0, 0];
function eyeIn(face: Readonly<Vec3>, ray: Readonly<Vec3>, reach: number, bounds: readonly CameraBound[]): boolean {
  for (let axis = 0; axis < 3; axis++) probe[axis] = face[axis]! + ray[axis]! * reach;
  // Floors and ceilings are single-sided planes at these bounds. Keep the eye one near-clip distance
  // from them in their normal (vertical) direction, not along a possibly grazing boom. No lateral padding.
  for (const bound of bounds) if (inBound(bound, probe, PERSON_NEAR)) return true;
  return false;
}

/** The boom's reach to the world's edge along unit `ray` from `face` for a chosen boom of `length` (boomReach). */
function edgeReach(face: Readonly<Vec3>, ray: Readonly<Vec3>, length: number, bounds: readonly CameraBound[]): number {
  if (!bounds.length || !inWorld(bounds, face)) return length;
  const limit = length + CLEARANCE;
  for (let clear = 0; clear < limit;) {
    let out = Math.min(limit, clear + STEP.along);
    if (eyeIn(face, ray, out, bounds)) {
      clear = out;
      continue;
    }
    while (out - clear > STEP.exact) {
      const middle = (clear + out) / 2;
      if (eyeIn(face, ray, middle, bounds)) clear = middle;
      else out = middle;
    }
    return Math.max(0, Math.min(length, clear - CLEARANCE));
  }
  return length;
}

const eye: Vec3 = [0, 0, 0], centre: Vec3 = [0, 0, 0];
const sight: Vec3 = [0, 0, 0];

/**
 * Metres the eye keeps over open ground, at its own spot and that far to each side of it: the near plane's corners
 * stand a hand's breadth off the eye, and a bank beside the eye is as close as the ground under it. Without it the
 * boom seats the eye a millimetre off a hillside and the view cuts through the hill.
 */
const GROUND_CLEAR = 0.2;
const BESIDE = [[0, 0], [GROUND_CLEAR, 0], [-GROUND_CLEAR, 0], [0, GROUND_CLEAR], [0, -GROUND_CLEAR]] as const;
function grounded(at: Readonly<Vec3>, ground: Terrain): boolean {
  for (const [dx, dz] of BESIDE) if (at[1] - terrainHeight(ground, at[0] + dx, at[2] + dz) < GROUND_CLEAR) return true;
  return false;
}

function blocked(face: Readonly<Vec3>, ray: Readonly<Vec3>, reach: number, space: CameraSpace): boolean {
  const obstruction = space.obstruction;
  for (let axis = 0; axis < 3; axis++) {
    eye[axis] = face[axis]! + ray[axis]! * reach;
    centre[axis] = eye[axis]! + sight[axis]! * reach;
  }
  if (space.ground && grounded(eye, space.ground)) return true;
  // The point's boom path prevents seating the eye inside or beyond a closed object even when
  // the screen-centre ray passes over it. Neither segment tests any lateral clearance.
  return !!obstruction && (obstruction.blocked(eye, centre) || obstruction.blocked(face, eye));
}

/**
 * The ray tracks the actual screen centre, not the head below it. Its far end lies at the pivot's view depth,
 * so objects beyond the player do not pull in the camera. Its endpoint scales with reach along the same boom.
 */
function boomReach(face: Readonly<Vec3>, ray: Readonly<Vec3>, length: number, yaw: number, pitch: number, space: CameraSpace): number {
  const reach = edgeReach(face, ray, length, space.bounds);
  if (reach <= 0) return 0;
  const sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw), sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
  const fx = sinYaw * cosPitch, fy = sinPitch, fz = cosYaw * cosPitch;
  const depth = -(ray[0] * fx + ray[1] * fy + ray[2] * fz);
  sight[0] = depth * fx;
  sight[1] = depth * fy;
  sight[2] = depth * fz;
  if (!blocked(face, ray, reach, space)) return reach;
  for (let covered = reach; covered > 0;) {
    let clear = Math.max(0, covered - STEP.along);
    if (blocked(face, ray, clear, space)) { covered = clear; continue; }
    while (covered - clear > STEP.exact) {
      const middle = (clear + covered) / 2;
      if (blocked(face, ray, middle, space)) covered = middle;
      else clear = middle;
    }
    const inset = Math.max(0, clear - CLEARANCE);
    if (blocked(face, ray, inset, space)) { covered = inset; continue; }
    return inset;
  }
  return 0;
}

const faceScratch: Vec3 = [0, 0, 0], rayScratch: Vec3 = [0, 0, 0];
/** Same pose, view and zoom always produce the same eye; only the boom distance changes. */
export function sweptCamera(player: Readonly<Vec3>, yaw: number, pitchDegrees: number, boom: number, aspect: number, space: CameraSpace = OPEN_SPACE,
  out: CameraPose & Boom = { eye: [0, 0, 0], target: [0, 0, 0], fovY: 0, elevation: 0, reach: 0, pitch: 0 }): CameraPose & Boom {
  restingBoom(pitchDegrees, boom, aspect, out);
  faceScratch[0] = player[0];
  faceScratch[1] = player[1] + CAMERA.pivotHeight;
  faceScratch[2] = player[2];
  out.reach = boomReach(faceScratch, boomRay(yaw, out.elevation, rayScratch), boom, yaw, pitchDegrees * Math.PI / 180, space);
  boomCamera(player, yaw, out, aspect, out);
  return out;
}
