import { expect, test } from "bun:test";
import { createGpu, GpuUnavailable, gpuDeviceDescriptor } from "../../src/engine/gpu";

const GIB = 1024 * 1024 * 1024;
const core = {
  maxTextureDimension2D: 8192, maxTextureArrayLayers: 256,
  maxBufferSize: 4 * GIB, maxStorageBufferBindingSize: 4 * GIB,
  maxStorageBuffersPerShaderStage: 8, maxStorageTexturesPerShaderStage: 4,
  maxComputeInvocationsPerWorkgroup: 256,
};

test("WebGPU hands a small machine or weak adapter to WebGL2 before any device exists, and never constrains capable ones", async () => {
  const saved = { navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"), location: Object.getOwnPropertyDescriptor(globalThis, "location") };
  const attempt = async (limits: object, memory: number | undefined, search = "") => {
    let devices = 0;
    const adapter = { limits, features: new Set(), requestDevice: async () => { devices++; throw new Error("stop after device request"); } };
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { deviceMemory: memory, gpu: { requestAdapter: async () => adapter } } });
    Object.defineProperty(globalThis, "location", { configurable: true, value: { search } });
    const error = await createGpu({} as HTMLCanvasElement).then(() => null, (reason: unknown) => reason as Error);
    expect(error).toBeInstanceOf(GpuUnavailable);
    return { devices, message: error!.message };
  };
  try {
    expect((await attempt(core, 4)).devices).toBe(0);
    expect((await attempt(core, 2)).message).toMatch(/reports 2 GB/);
    expect((await attempt({ ...core, maxStorageBufferBindingSize: 1 << 20 }, 16)).devices).toBe(0);
    // Below the game's buffer floor, on either limit, it plays on WebGL2; at the floor exactly it does not.
    expect((await attempt({ ...core, maxStorageBufferBindingSize: GIB / 2 }, 16)).message).toMatch(/maxStorageBufferBindingSize is 536870912, needs 1073741824/);
    expect((await attempt({ ...core, maxBufferSize: GIB / 2 }, 16)).devices).toBe(0);
    expect((await attempt({ ...core, maxBufferSize: GIB, maxStorageBufferBindingSize: GIB }, 16)).devices).toBe(1);
    expect((await attempt(core, 8)).devices).toBe(1);
    expect((await attempt(core, undefined)).devices).toBe(1);
    expect((await attempt(core, 4, "?gpu=full")).devices).toBe(1);
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("the device is asked for the adapter's own buffer and storage binding sizes, not the defaults", () => {
  const adapter = { limits: { ...core, maxBufferSize: 3 * GIB, maxStorageBufferBindingSize: 2 * GIB }, features: new Set<string>() } as unknown as GPUAdapter;
  expect(gpuDeviceDescriptor(adapter).requiredLimits).toEqual({ maxBufferSize: 3 * GIB, maxStorageBufferBindingSize: 2 * GIB });
});
