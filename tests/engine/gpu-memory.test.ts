import { expect, test } from "bun:test";
import { trackGpuMemory } from "../../src/engine/memory";

function fakeDevice() {
  const textures: object[] = [];
  const resource = () => ({ destroy() {} });
  const device = {
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
    createBuffer(_descriptor: GPUBufferDescriptor) {
      expect(this).toBe(device);
      return resource();
    },
    createTexture(_descriptor: GPUTextureDescriptor) {
      expect(this).toBe(device);
      const texture = resource();
      textures.push(texture);
      return texture;
    },
    destroy() {},
  } as unknown as GPUDevice;
  return { device, textures };
}

test("unknown formats fail explicitly before native allocation and do not corrupt totals", () => {
  const { device, textures } = fakeDevice();
  const memory = trackGpuMemory(device);
  device.createBuffer({ size: 32, usage: 1 });
  for (const format of ["future-format", "toString", "__proto__"]) {
    expect(() => device.createTexture({ size: [4, 4], format: format as GPUTextureFormat, usage: 1 })).toThrow(/Unknown GPU texture format/);
  }
  expect(textures).toHaveLength(0);
  expect(memory.snapshot()).toEqual({ bytes: 32, peakBytes: 32, bufferBytes: 32, textureBytes: 0, allocations: 1 });
});
