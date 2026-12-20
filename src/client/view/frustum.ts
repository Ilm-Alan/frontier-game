// The last frame's camera as the actors and the crew test against it: its frustum planes (what gets posed) and the
// ray under a pointer (what gets picked). Pure math on the ViewCamera's unjittered view × projection.
import { mat4, type Mat4, type Vec3 } from "../../engine/math";

/**
 * The frustum's planes (a, b, c, d per plane, normals pointing inward), from `viewProj` (column-major, WebGPU clip
 * space, reversed-Z, infinite far): left, right, bottom, top and near. The far plane is at infinity: none.
 */
export function frustumPlanes(viewProj: Readonly<Mat4>, out: Float32Array = new Float32Array(20)): Float32Array {
  // Each plane is the w row plus or minus an axis row (x for left/right, y for bottom/top, z for near: z ≤ w).
  for (let p = 0; p < 5; p++) {
    const axis = p >> 1, sign = p === 0 || p === 2 ? 1 : -1;
    let a = viewProj[3]! + sign * viewProj[axis]!, b = viewProj[7]! + sign * viewProj[4 + axis]!;
    let c = viewProj[11]! + sign * viewProj[8 + axis]!, d = viewProj[15]! + sign * viewProj[12 + axis]!;
    const length = Math.hypot(a, b, c);
    // A camera not drawn yet (a zero matrix) culls nothing.
    if (length > 0) { a /= length; b /= length; c /= length; d /= length; } else { a = b = c = 0; d = 1; }
    const offset = p * 4;
    out[offset] = a; out[offset + 1] = b; out[offset + 2] = c; out[offset + 3] = d;
  }
  return out;
}

/** Whether a sphere reaches inside the frustum. */
export function sphereInFrustum(planes: Readonly<Float32Array>, x: number, y: number, z: number, radius: number): boolean {
  for (let p = 0; p < 20; p += 4)
    if (planes[p]! * x + planes[p + 1]! * y + planes[p + 2]! * z + planes[p + 3]! < -radius) return false;
  return true;
}

/** The ray from `eye` through CSS pixel (x, y) of the viewport: writes its unit direction into `out`; false if degenerate. */
export function pointerRay(viewProj: Readonly<Mat4>, eye: Readonly<Vec3>, x: number, y: number, out: Vec3): boolean {
  const inverse = mat4.invert(mat4.create(), viewProj);
  const nx = (x / innerWidth) * 2 - 1, ny = 1 - (y / innerHeight) * 2;
  // Depth 1 is the near plane (reversed-Z).
  const w = inverse[3]! * nx + inverse[7]! * ny + inverse[11]! + inverse[15]!;
  if (!w) return false;
  const px = (inverse[0]! * nx + inverse[4]! * ny + inverse[8]! + inverse[12]!) / w;
  const py = (inverse[1]! * nx + inverse[5]! * ny + inverse[9]! + inverse[13]!) / w;
  const pz = (inverse[2]! * nx + inverse[6]! * ny + inverse[10]! + inverse[14]!) / w;
  const dx = px - eye[0], dy = py - eye[1], dz = pz - eye[2], length = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(length) || length === 0) return false;
  out[0] = dx / length; out[1] = dy / length; out[2] = dz / length;
  return true;
}
