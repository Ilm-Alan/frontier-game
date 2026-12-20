// A small render-space → station-local transform follows the floating origin; transport textures never move.
import { mat4, type Mat4 } from "./math";
import type { Placement, Vec3d } from "./space";
import { wgsl } from "./shader";

/** Subtract in float64 before storing the small translation in float32. Scale is always one for stationary bakes. */
export function spaceBakeMatrix(out: Mat4, at: Placement, origin: Vec3d): Mat4 {
  if (at.scale !== undefined && at.scale !== 1) throw new Error("space bake placement must have scale 1");
  mat4.compose(out, [0, 0, 0], at.rotation, [1, 1, 1]);
  const x = origin[0] - at.position[0], y = origin[1] - at.position[1], z = origin[2] - at.position[2];
  // Transpose the pure rotation, then rotate the float64 translation before rounding it.
  const a = out[1]!, b = out[2]!, c = out[6]!;
  out[1] = out[4]!; out[2] = out[8]!; out[6] = out[9]!;
  out[4] = a; out[8] = b; out[9] = c;
  out[12] = out[0]! * x + out[4]! * y + out[8]! * z;
  out[13] = out[1]! * x + out[5]! * y + out[9]! * z;
  out[14] = out[2]! * x + out[6]! * y + out[10]! * z;
  return out;
}

/** Bound only by the painted exterior expression tree, never the room/cabin shader. */
export const spaceBakeModule = wgsl("space bake frame", /* wgsl */ `
struct SpaceBake { toLocal: mat4x4f, params: vec4u }
@group(3) @binding(14) var<uniform> spaceBake: SpaceBake;
fn spaceBakePoint(P: vec3f) -> vec3f { return (spaceBake.toLocal * vec4f(P, 1.0)).xyz; }
fn spaceBakeDirection(D: vec3f) -> vec3f { return (spaceBake.toLocal * vec4f(D, 0.0)).xyz; }
fn spaceBakeWorldDirection(D: vec3f) -> vec3f {
  return transpose(mat3x3f(spaceBake.toLocal[0].xyz, spaceBake.toLocal[1].xyz, spaceBake.toLocal[2].xyz)) * D;
}
`);
