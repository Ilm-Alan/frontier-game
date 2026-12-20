import { expect, test } from "bun:test";
import { FigureShadows } from "../../src/engine/figure-shadows";
import type { Vec3 } from "../../src/engine/math";
import { CameraView } from "../../src/engine/view";
import type { GpuWorld } from "../../src/engine/world";

function gpu() {
  Object.assign(globalThis, { GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2, STORAGE: 4, INDIRECT: 8, COPY_SRC: 16, INDEX: 32 }, GPUTextureUsage: { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 } });
  const writes: { label: string; offset: number; words: Uint32Array }[] = [];
  const queue = { writeBuffer(buffer: { label: string }, offset: number, source: ArrayBuffer | ArrayBufferView, start = 0, count?: number) {
    const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    const unit = source instanceof ArrayBuffer ? 1 : "BYTES_PER_ELEMENT" in source ? Number(source.BYTES_PER_ELEMENT) : 1;
    const copy = bytes.slice(start * unit, count === undefined ? undefined : (start + count) * unit);
    writes.push({ label: buffer.label, offset, words: new Uint32Array(copy.buffer) });
  } } as unknown as GPUQueue;
  const device = { queue,
    limits: { maxTextureDimension2D: 8192, maxStorageBufferBindingSize: 128 * 1024 * 1024, maxBufferSize: 256 * 1024 * 1024 },
    createBuffer: ({ label, size, usage }: GPUBufferDescriptor) => {
      if (usage & GPUBufferUsage.UNIFORM) expect(size).toBeLessThanOrEqual(65536);
      if (usage & GPUBufferUsage.STORAGE) expect(size).toBeLessThanOrEqual(128 * 1024 * 1024);
      return { label, size, usage, destroy() {} };
    },
    createTexture: ({ size }: { size: [number, number] }) => ({ width: size[0], height: size[1], destroy() {} }),
  } as unknown as GPUDevice;
  return { device, queue, writes };
}

const camera = { eye: [0, 1, 4] as Vec3, target: [0, 1, 0] as Vec3, fovY: 0.9, near: 0.1 };

test("concurrent camera views do not clobber each other", () => {
  const one = new CameraView(), two = new CameraView();
  const first = one.write(camera, 800, 600, [640, 480], 3);
  const saved = Array.from(first.viewProj);
  two.write({ ...camera, eye: [4, 3, 2], orthographic: { height: 5, far: 100 } }, 1024, 512, [1024, 512], 9, false);
  expect(Array.from(first.viewProj)).toEqual(saved);
  expect(two.perspective).toBe(false);
  expect(two.jitter).toEqual([0, 0]);
  expect(one.write(camera, 800, 600, [640, 480], 4).forward).toEqual([0, 0, -1]);
});

/** The distinct sun-view centres of the tiles `fit` uploaded last. */
function tileCentres(writes: { label: string; offset: number; words: Uint32Array }[]): Set<string> {
  const header = [...writes].reverse().find(({ label, offset }) => label === "figure tiles" && offset === 0)!.words;
  const floats = new Float32Array(header.buffer), centres = new Set<string>();
  for (let t = 0; t < header[3]!; t++) centres.add(`${floats[20 + t * 12]},${floats[21 + t * 12]}`);
  return centres;
}

test("past the device's largest atlas the farthest figure goes without a shadow tile, and the nearest keep full detail", () => {
  const { device, queue, writes } = gpu(), shadows = new FigureShadows(device);
  const count = 257, figures = new Float32Array(count * 4);
  // Every figure stands at one spot but the farthest, in the middle of the list.
  for (let i = 0; i < count; i++) figures.set(i === 128 ? [30, 1, -60, 1.6] : [0, 1, -10, 1.6], i * 4);
  const world = { figureCount: count, figures, memberCount: 0, refCount: 0, refTriangles: new Uint32Array(0) } as unknown as GpuWorld;
  expect(shadows.fit(queue, world, [0, 1, 0], [0, 1, 0], .001, { atlas: 2048, largest: 512 }, undefined)).toBe(256);
  expect(shadows.atlas.width).toBe(8192);
  expect(tileCentres(writes).size).toBe(1);
});

test("past the u16 tile ids the farthest figure goes without a shadow tile rather than wrap", () => {
  const { device, queue, writes } = gpu(), shadows = new FigureShadows(device);
  const count = 65536, figures = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) figures.set(i === 0 ? [40, 1, -90, 1.6] : [0, 1, -10, 1.6], i * 4);
  const world = { figureCount: count, figures, memberCount: 0, refCount: 0, refTriangles: new Uint32Array(0) } as unknown as GpuWorld;
  expect(shadows.fit(queue, world, [0, 1, 0], [0, 1, 0], .001, { atlas: 1024, largest: 16 }, undefined)).toBe(65535);
  expect(tileCentres(writes).size).toBe(1);
});
