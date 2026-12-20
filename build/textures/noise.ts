// 3D value noise for fields on spheres and solids (bodies.ts, build/space/rocks.ts).
import { rng } from "../core/random";

/** 3D value noise from a seeded lattice, quintic-eased: −1 to 1. Not periodic: for fields on spheres and solids. */
export function valueNoise3(seed: number): (x: number, y: number, z: number) => number {
  const hash = (x: number, y: number, z: number) => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + seed) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = ease(x - xi), v = ease(y - yi), w = ease(z - zi);
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const plane = (k: number) => lerp(
      lerp(hash(xi, yi, zi + k), hash(xi + 1, yi, zi + k), u),
      lerp(hash(xi, yi + 1, zi + k), hash(xi + 1, yi + 1, zi + k), u), v);
    return lerp(plane(0), plane(1), w);
  };
}

/** Fractal 3D noise over `octaves`, `scale` lattice cells per unit at the first: about −1 to 1. */
export function fbm3(seedKey: string, scale: number, octaves: number, gain = 0.5): (p: readonly [number, number, number]) => number {
  const random = rng(seedKey);
  const layers = Array.from({ length: octaves }, () => ({ noise: valueNoise3(Math.floor(random() * 2 ** 31)), offset: [random() * 97, random() * 97, random() * 97] }));
  return ([x, y, z]) => {
    let sum = 0, amplitude = 1, total = 0, s = scale;
    for (const { noise, offset } of layers) {
      sum += noise(x * s + offset[0]!, y * s + offset[1]!, z * s + offset[2]!) * amplitude;
      total += amplitude;
      amplitude *= gain;
      s *= 2.03;
    }
    return sum / total * 1.6;
  };
}

