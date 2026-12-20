// Engine math: plain tuples for values, Float32Array for matrices (column-major, as WGSL reads them).
// Right-handed, +Y up, the camera looks down -Z. Projections are reversed-Z with an infinite far plane:
// depth 1 at the near plane, 0 at infinity, compared with "greater".

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Mat4 = Float32Array;

export const vec3 = {
  add: (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Readonly<Vec3>, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 =>
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  length: (a: Readonly<Vec3>): number => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]),
  normalize(a: Readonly<Vec3>): Vec3 {
    const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  },
  lerp: (a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 =>
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  distance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
    const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
    return Math.sqrt(x * x + y * y + z * z);
  },
};

export const quat = {
  identity: (): Quat => [0, 0, 0, 1],
  axisAngle(axis: Readonly<Vec3>, angle: number): Quat {
    const s = Math.sin(angle / 2);
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
  },
  multiply(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
    return [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ];
  },
  rotate(q: Readonly<Quat>, v: Readonly<Vec3>, out: Vec3 = [0, 0, 0]): Vec3 {
    const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
    const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
    out[0] = vx + w * tx + y * tz - z * ty;
    out[1] = vy + w * ty + z * tx - x * tz;
    out[2] = vz + w * tz + x * ty - y * tx;
    return out;
  },
  slerp(a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat {
    let [bx, by, bz, bw] = b;
    let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let wa: number, wb: number;
    if (cos > 0.9995) { wa = 1 - t; wb = t; } else {
      const theta = Math.acos(cos), sin = Math.sin(theta);
      wa = Math.sin((1 - t) * theta) / sin; wb = Math.sin(t * theta) / sin;
    }
    const q: Quat = [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  },
  /** Yaw about +Y, the convention of `shared/` facings. */
  yaw: (angle: number): Quat => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)],
};

export const mat4 = {
  create: (): Mat4 => mat4.identity(new Float32Array(16)),
  identity(out: Mat4): Mat4 {
    out.fill(0); out[0] = out[5] = out[10] = out[15] = 1;
    return out;
  },
  /** out = a × b (b applied first). `out` may alias either input. */
  multiply(out: Mat4, a: Readonly<Mat4>, b: Readonly<Mat4>): Mat4 {
    // Cache both inputs before writing: even overlapping typed-array views may alias `out`.
    const a00 = a[0]!, a01 = a[1]!, a02 = a[2]!, a03 = a[3]!;
    const a10 = a[4]!, a11 = a[5]!, a12 = a[6]!, a13 = a[7]!;
    const a20 = a[8]!, a21 = a[9]!, a22 = a[10]!, a23 = a[11]!;
    const a30 = a[12]!, a31 = a[13]!, a32 = a[14]!, a33 = a[15]!;
    const b00 = b[0]!, b01 = b[1]!, b02 = b[2]!, b03 = b[3]!;
    const b10 = b[4]!, b11 = b[5]!, b12 = b[6]!, b13 = b[7]!;
    const b20 = b[8]!, b21 = b[9]!, b22 = b[10]!, b23 = b[11]!;
    const b30 = b[12]!, b31 = b[13]!, b32 = b[14]!, b33 = b[15]!;
    out[0] = a00 * b00 + a10 * b01 + a20 * b02 + a30 * b03;
    out[1] = a01 * b00 + a11 * b01 + a21 * b02 + a31 * b03;
    out[2] = a02 * b00 + a12 * b01 + a22 * b02 + a32 * b03;
    out[3] = a03 * b00 + a13 * b01 + a23 * b02 + a33 * b03;
    out[4] = a00 * b10 + a10 * b11 + a20 * b12 + a30 * b13;
    out[5] = a01 * b10 + a11 * b11 + a21 * b12 + a31 * b13;
    out[6] = a02 * b10 + a12 * b11 + a22 * b12 + a32 * b13;
    out[7] = a03 * b10 + a13 * b11 + a23 * b12 + a33 * b13;
    out[8] = a00 * b20 + a10 * b21 + a20 * b22 + a30 * b23;
    out[9] = a01 * b20 + a11 * b21 + a21 * b22 + a31 * b23;
    out[10] = a02 * b20 + a12 * b21 + a22 * b22 + a32 * b23;
    out[11] = a03 * b20 + a13 * b21 + a23 * b22 + a33 * b23;
    out[12] = a00 * b30 + a10 * b31 + a20 * b32 + a30 * b33;
    out[13] = a01 * b30 + a11 * b31 + a21 * b32 + a31 * b33;
    out[14] = a02 * b30 + a12 * b31 + a22 * b32 + a32 * b33;
    out[15] = a03 * b30 + a13 * b31 + a23 * b32 + a33 * b33;
    return out;
  },
  compose(out: Mat4, t: Readonly<Vec3>, q: Readonly<Quat>, s: Readonly<Vec3>): Mat4 {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    out[0] = (1 - (yy + zz)) * s[0]; out[1] = (xy + wz) * s[0]; out[2] = (xz - wy) * s[0]; out[3] = 0;
    out[4] = (xy - wz) * s[1]; out[5] = (1 - (xx + zz)) * s[1]; out[6] = (yz + wx) * s[1]; out[7] = 0;
    out[8] = (xz + wy) * s[2]; out[9] = (yz - wx) * s[2]; out[10] = (1 - (xx + yy)) * s[2]; out[11] = 0;
    out[12] = t[0]; out[13] = t[1]; out[14] = t[2]; out[15] = 1;
    return out;
  },
  invert(out: Mat4, m: Readonly<Mat4>): Mat4 {
    const a0 = m[0]!, a1 = m[1]!, a2 = m[2]!, a3 = m[3]!;
    const a4 = m[4]!, a5 = m[5]!, a6 = m[6]!, a7 = m[7]!;
    const a8 = m[8]!, a9 = m[9]!, a10 = m[10]!, a11 = m[11]!;
    const a12 = m[12]!, a13 = m[13]!, a14 = m[14]!, a15 = m[15]!;
    const b00 = a0 * a5 - a1 * a4, b01 = a0 * a6 - a2 * a4, b02 = a0 * a7 - a3 * a4;
    const b03 = a1 * a6 - a2 * a5, b04 = a1 * a7 - a3 * a5, b05 = a2 * a7 - a3 * a6;
    const b06 = a8 * a13 - a9 * a12, b07 = a8 * a14 - a10 * a12, b08 = a8 * a15 - a11 * a12;
    const b09 = a9 * a14 - a10 * a13, b10 = a9 * a15 - a11 * a13, b11 = a10 * a15 - a11 * a14;
    const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) throw new Error("mat4.invert: singular matrix");
    const d = 1 / det;
    out[0] = (a5 * b11 - a6 * b10 + a7 * b09) * d;
    out[1] = (a2 * b10 - a1 * b11 - a3 * b09) * d;
    out[2] = (a13 * b05 - a14 * b04 + a15 * b03) * d;
    out[3] = (a10 * b04 - a9 * b05 - a11 * b03) * d;
    out[4] = (a6 * b08 - a4 * b11 - a7 * b07) * d;
    out[5] = (a0 * b11 - a2 * b08 + a3 * b07) * d;
    out[6] = (a14 * b02 - a12 * b05 - a15 * b01) * d;
    out[7] = (a8 * b05 - a10 * b02 + a11 * b01) * d;
    out[8] = (a4 * b10 - a5 * b08 + a7 * b06) * d;
    out[9] = (a1 * b08 - a0 * b10 - a3 * b06) * d;
    out[10] = (a12 * b04 - a13 * b02 + a15 * b00) * d;
    out[11] = (a9 * b02 - a8 * b04 - a11 * b00) * d;
    out[12] = (a5 * b07 - a4 * b09 - a6 * b06) * d;
    out[13] = (a0 * b09 - a1 * b07 + a2 * b06) * d;
    out[14] = (a13 * b01 - a12 * b03 - a14 * b00) * d;
    out[15] = (a8 * b03 - a9 * b01 + a10 * b00) * d;
    return out;
  },
  /** View matrix of an eye at `eye` looking at `target`. */
  lookAt(out: Mat4, eye: Readonly<Vec3>, target: Readonly<Vec3>, up?: Readonly<Vec3>): Mat4 {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    const zl = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    const ux = up?.[0] ?? 0, uy = up?.[1] ?? 1, uz = up?.[2] ?? 0;
    let xx = uy * zz - uz * zy, xy = uz * zx - ux * zz, xz = ux * zy - uy * zx;
    let squared = xx * xx + xy * xy + xz * xz;
    if (squared < 1e-12) { xx = -zy; xy = zx; xz = 0; squared = xx * xx + xy * xy; }
    const xl = Math.sqrt(squared) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]); out[15] = 1;
    return out;
  },
  /** Reversed-Z, infinite far: clip z = near, clip w = -view z, so depth = near / distance. */
  perspective(out: Mat4, fovY: number, aspect: number, near: number): Mat4 {
    const f = 1 / Math.tan(fovY / 2);
    out.fill(0);
    out[0] = f / aspect; out[5] = f; out[11] = -1; out[14] = near;
    return out;
  },
  /** Reversed-Z orthographic: depth 1 at `near`, 0 at `far`. */
  orthographic(out: Mat4, left: number, right: number, bottom: number, top: number, near: number, far: number): Mat4 {
    out.fill(0);
    out[0] = 2 / (right - left); out[5] = 2 / (top - bottom);
    out[10] = 1 / (far - near);
    out[12] = -(right + left) / (right - left); out[13] = -(top + bottom) / (top - bottom);
    out[14] = far / (far - near); out[15] = 1;
    return out;
  },
  transformPoint(m: Readonly<Mat4>, p: Readonly<Vec3>): Vec3 {
    const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
    const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
    const z = m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!;
    const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
    return w !== 1 && w !== 0 ? [x / w, y / w, z / w] : [x, y, z];
  },
};

/** Halton (2, 3) sequence, for sub-pixel jitter. */
export function halton(index: number, base: number): number {
  let f = 1, r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); }
  return r;
}
