// The painted Earth's slow noise, baked: the lattices of the value-noise octaves its paint reads at continent and region
// scale (sky-view.ts earthPaint: region, swell, blotch, dunes, and the patches' broadest layer), each corner's value as
// `valueNoise` hashes it (sky-backdrop.ts skyNoiseModule), packed into one small 3D atlas. A lookup interpolates the
// corners with the noise's own smoothstep weights in one filtered sample, where hashing eight corners costs the sky
// pass a tenth of its time; the finer octaves (the fractal coasts, the patches' finer layers, the ridges) span too many
// cells to bake and stay hashed. The renderer bakes it once at start on the GPU, in integers so that every device
// writes the same bytes (WebGPU: `bakeLattices`; WebGL2: engine-gl/earth.ts `bakeLattice`), and binds it beside Earth's maps.
import { compose, shaderModule, wgsl } from "./shader";
import { skyNoiseModule } from "./sky-backdrop";
import type { Vec3 } from "../shared/flight";

/** The atlas's size in texels (r8unorm: each corner's value in 0–1 to 1/255, far inside every cut the paint makes). */
export const LATTICE_SIZE: Vec3 = [179, 95, 184];

/**
 * One octave's lattice: valueNoise(q, seed) for q = p · scale where p's axes lie within [lo, hi]; its box in the atlas
 * from `offset`, holding the lattice's corners from `min` (a cell's margin past the least reached) on. `swap` stores
 * its y and z axes exchanged, to stand its long axis along the atlas's depth.
 */
export interface Lattice { name: string; scale: Vec3; seed: number; min: Vec3; size: Vec3; offset: Vec3; swap: boolean }

const f32 = Math.fround;
/** fractalNoise's q at octave `o` from `base`: multiplied by 2.03 once an octave, in f32, as the shader does. */
const octave = (base: number, o: number) => { let q = f32(base); for (let k = 0; k < o; k++) q = f32(q * 2.03); return q; };

function lattice(name: string, scale: Vec3, seed: number, lo: Vec3, hi: Vec3, offset: Vec3, swap = false): Lattice {
  const min = scale.map((s, k) => Math.floor(f32(lo[k]! * s)) - 1) as Vec3;
  const size = scale.map((s, k) => Math.floor(f32(hi[k]! * s)) + 2 - min[k]! + 1) as Vec3;
  return { name, scale, seed, min, size, offset, swap };
}

const UNIT: Vec3 = [-1, -1, -1], ONE: Vec3 = [1, 1, 1];
/** The patches read p and p moved by (1.7, 0, 0), (0.31, 0.31, 0.31) and (2.3, 0, 0) (the city lights'). */
const PATCHED: Vec3 = [3.3, 1.31, 1.31];
const uniform = (s: number): Vec3 => [s, s, s];

/** sky-view.ts's baked octaves: `fractalNoise(p · base, octaves, seed)` octave o has seed + o · 1013. */
export const LATTICES: readonly Lattice[] = [
  lattice("BLOTCH2", uniform(octave(11, 2)), 409 + 2 * 1013, UNIT, ONE, [0, 0, 0]),
  lattice("DUNES", [40, 90, 40], 419, UNIT, ONE, [95, 0, 0], true),
  lattice("BLOTCH1", uniform(octave(11, 1)), 409 + 1013, UNIT, ONE, [0, 0, 95]),
  // The patches' broadest layer (scale 11, seed 409) is the blotch's first octave: one lattice over both.
  lattice("BLOTCH0", uniform(11), 409, UNIT, PATCHED, [0, 49, 95]),
  lattice("SWELL1", uniform(octave(7, 1)), 421 + 1013, UNIT, ONE, [49, 0, 95]),
  lattice("REGION2", uniform(octave(3, 2)), 401 + 2 * 1013, UNIT, ONE, [51, 49, 95]),
  lattice("SWELL0", uniform(7), 421, UNIT, ONE, [0, 0, 144]),
  lattice("REGION1", uniform(octave(3, 1)), 401 + 1013, UNIT, ONE, [18, 0, 144]),
  lattice("REGION0", uniform(3), 401, UNIT, ONE, [35, 0, 144]),
];

/**
 * The atlas's byte for the corner keyed `key`: valueNoise's `skyRandom(skyHash(key))`, `f32(hash) / 2^32` in 0–1, times
 * 255 and rounded half up. `f32(hash)` keeps the hash's top 24 bits rounded to even, `a · 2^k`; the byte is then
 * `a · 255 · 2^k / 2^32` rounded, which fits 32 bits at every step.
 */
const BYTE_OF = /* wgsl */ `
fn latticeByte(key: u32) -> u32 {
  let h = skyHash(skyHash(key));
  let k = u32(h >= 16777216u) + u32(h >= 33554432u) + u32(h >= 67108864u) + u32(h >= 134217728u)
    + u32(h >= 268435456u) + u32(h >= 536870912u) + u32(h >= 1073741824u) + u32(h >= 2147483648u);
  var a = h >> k;
  let rest = h & ((1u << k) - 1u);
  let tie = (1u << k) >> 1u;
  if (k > 0u && (rest > tie || (rest == tie && (a & 1u) == 1u))) { a += 1u; }
  return (((a * 255u) >> (31u - k)) + 1u) >> 1u;
}
`;

/**
 * Every lattice's box of the atlas as a test of `at` and, inside it, that corner's `key` (valueNoise's) with `found` set,
 * in order, later over earlier (the boxes are disjoint); the caller declares both. `ivec` is the language's integer
 * 3-vector (WGSL `vec3i`, GLSL `ivec3`). A swapped lattice stores its y and z exchanged.
 */
export function latticeBoxes(ivec: "vec3i" | "ivec3"): string {
  const vector = (v: readonly number[]) => `${ivec}(${v.join(", ")})`;
  return LATTICES.map(l => {
    const [sx, sy, sz] = l.size, extent = l.swap ? [sx, sz, sy] : [sx, sy, sz], local = `(at - ${vector(l.offset)})`;
    return `  if (latticeIn(${local}, ${vector(extent)})) { key = latticeKey(${local}${l.swap ? ".xzy" : ""} + ${vector(l.min)}, ${l.seed}u); found = true; }`;
  }).join("\n");
}

/** A buffer row of the bake's output: at least the atlas's width, and the copy's 256-byte row alignment. */
const ROW_BYTES = Math.ceil(LATTICE_SIZE[0] / 256) * 256;

/**
 * Each invocation writes a word, four texels of a row of the atlas (x fastest, texels past a box or the atlas's edge 0),
 * into a buffer that is copied into the texture: r8unorm cannot be a storage texture.
 */
const latticeBakeModule = wgsl("sky lattice", /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> atlas: array<u32>;
${BYTE_OF}
fn latticeIn(local: vec3i, extent: vec3i) -> bool { return all(local >= vec3i(0)) && all(local < extent); }

fn latticeKey(corner: vec3i, seed: u32) -> u32 {
  let c = bitcast<vec3u>(corner);
  return ((c.x * 73856093u) ^ (c.y * 19349663u)) ^ ((c.z * 83492791u) ^ seed);
}

/** The byte at atlas texel \`at\`: 0 outside every lattice's box. */
fn latticeAtlas(at: vec3i) -> u32 {
  var key = 0u;
  var found = false;
${latticeBoxes("vec3i")}
  if (!found) { return 0u; }
  return latticeByte(key);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  var word = 0u;
  for (var k = 0u; k < 4u; k++) { word |= latticeAtlas(vec3i(vec3u(id.x * 4u + k, id.y, id.z))) << (8u * k); }
  atlas[(id.z * ${LATTICE_SIZE[1]}u + id.y) * ${ROW_BYTES / 4}u + id.x] = word;
}
`, [skyNoiseModule]);

/** The bake's pipeline, compiled with the sky's others. */
export async function latticePipeline(device: GPUDevice): Promise<GPUComputePipeline> {
  return device.createComputePipelineAsync({
    label: "sky lattice", layout: "auto",
    compute: { module: await shaderModule(device, "sky lattice", compose("", [latticeBakeModule])), entryPoint: "main" },
  });
}

/** Fills `texture` (LATTICE_SIZE, r8unorm) with every lattice's corners: one compute dispatch into a buffer, one copy. */
export function bakeLattices(device: GPUDevice, pipeline: GPUComputePipeline, texture: GPUTexture): void {
  const [width, height, depth] = LATTICE_SIZE;
  const buffer = device.createBuffer({ label: "sky lattice", size: ROW_BYTES * height * depth, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const group = device.createBindGroup({ label: "sky lattice", layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] });
  const encoder = device.createCommandEncoder({ label: "sky lattice" });
  const pass = encoder.beginComputePass({ label: "sky lattice" });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(ROW_BYTES / 4 / 64, height, depth);
  pass.end();
  encoder.copyBufferToTexture({ buffer, bytesPerRow: ROW_BYTES, rowsPerImage: height }, { texture }, [width, height, depth]);
  device.queue.submit([encoder.finish()]);
  buffer.destroy();
}

/**
 * Where a lattice's corner index i lands in the atlas, plus the half texel to its centre: a sample at (i + u + at) /
 * LATTICE_SIZE interpolates corners i and i + 1 by u, in the stored axes (the caller exchanges y and z when `swap`).
 */
export const latticeAt = (l: Lattice): Vec3 => {
  const [ox, oy, oz] = l.offset, [mx, my, mz] = l.swap ? [l.min[0], l.min[2], l.min[1]] : l.min;
  return [ox - mx + 0.5, oy - my + 0.5, oz - mz + 0.5];
};
