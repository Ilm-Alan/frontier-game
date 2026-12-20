import { expect, test } from "bun:test";
import { mat4, type Mat4 } from "../../src/engine/math";

function reference(a: Mat4, b: Mat4): Mat4 {
  const result = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++)
    result[c * 4 + row] = a[row]! * b[c * 4]! + a[4 + row]! * b[c * 4 + 1]! + a[8 + row]! * b[c * 4 + 2]! + a[12 + row]! * b[c * 4 + 3]!;
  return result;
}

test("matrix multiplication stays bit exact, including either input and overlapping view aliases", () => {
  let seed = 971;
  const sample = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return seed / 65536; };
  for (let i = 0; i < 200; i++) {
    const a = Float32Array.from({ length: 16 }, sample), b = Float32Array.from({ length: 16 }, sample);
    const expected = reference(a, b);
    expect(mat4.multiply(new Float32Array(16), a, b)).toEqual(expected);
    const aa = a.slice(), bb = b.slice();
    expect(mat4.multiply(aa, aa, b)).toEqual(expected);
    expect(mat4.multiply(bb, a, bb)).toEqual(expected);
    const storage = new Float32Array(17); storage.set(b);
    expect(mat4.multiply(storage.subarray(1), a, storage.subarray(0, 16))).toEqual(expected);
  }
});

