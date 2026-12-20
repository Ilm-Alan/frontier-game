// Quaternion steps for the animator (clips, blending, IK). Quaternions are [x, y, z, w]; Euler angles are radians in
// the order clips and rigs author in: R = Rx·Ry·Rz, pitch about x (negative swings a limb forward), then y, then z
// (roll, positive toward the character's left, +x). The `…At` forms read and write a Float64Array at an offset, so the
// per-frame pose never allocates.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Euler = readonly [x: number, y: number, z: number];
type Buffer = Float64Array | Float32Array | number[];

/** Euler XYZ (R = Rx·Ry·Rz) as a quaternion, into `out` at `o`. */
export function eulerAt<T extends Buffer>(out: T, o: number, x: number, y: number, z: number): T {
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  out[o] = s1 * c2 * c3 + c1 * s2 * s3;
  out[o + 1] = c1 * s2 * c3 - s1 * c2 * s3;
  out[o + 2] = c1 * c2 * s3 + s1 * s2 * c3;
  out[o + 3] = c1 * c2 * c3 - s1 * s2 * s3;
  return out;
}
export const fromEuler = ([x, y, z]: Euler): Quat => eulerAt([0, 0, 0, 1] as Quat, 0, x, y, z);

/** A quaternion as Euler XYZ (R = Rx·Ry·Rz). */
export function toEuler([x, y, z, w]: Readonly<Quat>): Vec3 {
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y);
  const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - w * x), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (x * x + y * y);
  const pitchY = Math.asin(Math.min(1, Math.max(-1, m13)));
  return Math.abs(m13) < 0.9999999 ? [Math.atan2(-m23, m33), pitchY, Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), pitchY, 0];
}

/** a·b into `out` at `o` (`out` may alias either operand). */
export function multiplyAt<T extends Buffer>(out: T, o: number, a: Readonly<Buffer>, ao: number, b: Readonly<Buffer>, bo: number): T {
  const ax = a[ao]!, ay = a[ao + 1]!, az = a[ao + 2]!, aw = a[ao + 3]!, bx = b[bo]!, by = b[bo + 1]!, bz = b[bo + 2]!, bw = b[bo + 3]!;
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}
export const multiply = (a: Readonly<Quat>, b: Readonly<Quat>): Quat => multiplyAt([0, 0, 0, 1] as Quat, 0, a, 0, b, 0);
export const conjugate = (q: Readonly<Quat>): Quat => [-q[0], -q[1], -q[2], q[3]];

/** In place. A plain square root, not Math.hypot: hypot's overflow guard is several times slower and quaternions never need it. */
export function normalizeAt(q: Buffer, o: number): void {
  const x = q[o]!, y = q[o + 1]!, z = q[o + 2]!, w = q[o + 3]!;
  const n = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  q[o] = x / n; q[o + 1] = y / n; q[o + 2] = z / n; q[o + 3] = w / n;
}

/** `a` toward `b` by `t` along the shorter arc (normalised lerp), into `a`. */
export function nlerpAt(a: Buffer, ao: number, b: Readonly<Buffer>, bo: number, t: number): void {
  const d = a[ao]! * b[bo]! + a[ao + 1]! * b[bo + 1]! + a[ao + 2]! * b[bo + 2]! + a[ao + 3]! * b[bo + 3]!;
  const s = d < 0 ? -t : t;
  for (let k = 0; k < 4; k++) a[ao + k] = a[ao + k]! * (1 - t) + b[bo + k]! * s;
  normalizeAt(a, ao);
}

/** The rotation `q` scaled to `share` of its angle (negative turns it back), into `out` at `o`. */
export function scaleAt(out: Buffer, o: number, q: Readonly<Buffer>, qo: number, share: number): void {
  let x = q[qo]!, y = q[qo + 1]!, z = q[qo + 2]!, w = q[qo + 3]!;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 1; return; }
  const half = Math.atan2(s, w) * share, k = Math.sin(half) / s;
  out[o] = x * k; out[o + 1] = y * k; out[o + 2] = z * k; out[o + 3] = Math.cos(half);
}

/** `v` turned by `q`, into `out` at `o` (either operand may alias the output). */
export function rotateAt<T extends Buffer>(out: T, o: number, q: Readonly<Buffer>, qo: number, v: Readonly<Buffer>, vo = 0): T {
  const x = q[qo]!, y = q[qo + 1]!, z = q[qo + 2]!, w = q[qo + 3]!;
  const vx = v[vo]!, vy = v[vo + 1]!, vz = v[vo + 2]!;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[o] = vx + w * tx + y * tz - z * ty;
  out[o + 1] = vy + w * ty + z * tx - x * tz;
  out[o + 2] = vz + w * tz + x * ty - y * tx;
  return out;
}
/** `v` turned by `q` (at `qo`). */
export const rotate = (q: Readonly<Buffer>, v: Readonly<Vec3>, qo = 0): Vec3 => rotateAt([0, 0, 0] as Vec3, 0, q, qo, v);

export const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Readonly<Vec3>, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Readonly<Vec3>): Vec3 => scale(a, 1 / (Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1));

/** The shortest rotation taking unit `a` onto unit `b`. */
export function between(a: Readonly<Vec3>, b: Readonly<Vec3>): Quat {
  const w = 1 + dot(a, b);
  const q: Quat = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], w];
  const n = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + w * w);
  return n < 1e-9 ? [1, 0, 0, 0] : [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** The rotation taking the orthonormal pair (a1, b1) onto (a2, b2). */
export function aligning(a1: Readonly<Vec3>, b1: Readonly<Vec3>, a2: Readonly<Vec3>, b2: Readonly<Vec3>): Quat {
  const c1 = cross(a1, b1), c2 = cross(a2, b2);
  // R = [a2 b2 c2] · [a1 b1 c1]ᵀ, then its quaternion.
  const m = (r: number, c: number) => a2[r]! * a1[c]! + b2[r]! * b1[c]! + c2[r]! * c1[c]!;
  const trace = m(0, 0) + m(1, 1) + m(2, 2);
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m(2, 1) - m(1, 2)) * s, (m(0, 2) - m(2, 0)) * s, (m(1, 0) - m(0, 1)) * s, 0.25 / s];
  }
  if (m(0, 0) > m(1, 1) && m(0, 0) > m(2, 2)) {
    const s = 2 * Math.sqrt(1 + m(0, 0) - m(1, 1) - m(2, 2));
    return [0.25 * s, (m(0, 1) + m(1, 0)) / s, (m(0, 2) + m(2, 0)) / s, (m(2, 1) - m(1, 2)) / s];
  }
  if (m(1, 1) > m(2, 2)) {
    const s = 2 * Math.sqrt(1 + m(1, 1) - m(0, 0) - m(2, 2));
    return [(m(0, 1) + m(1, 0)) / s, 0.25 * s, (m(1, 2) + m(2, 1)) / s, (m(0, 2) - m(2, 0)) / s];
  }
  const s = 2 * Math.sqrt(1 + m(2, 2) - m(0, 0) - m(1, 1));
  return [(m(0, 2) + m(2, 0)) / s, (m(1, 2) + m(2, 1)) / s, 0.25 * s, (m(1, 0) - m(0, 1)) / s];
}
