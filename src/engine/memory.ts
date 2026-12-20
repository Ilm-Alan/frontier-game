import type { ShadowDetail } from "./quality";

/** Own buffer/texture descriptor payload, not physical GPU residency or Chrome's process memory.
 * Excludes canvas/swapchain images, driver alignment, metadata, caches and non-buffer/texture objects.
 * Depth24plus is charged as 32-bit depth; combined depth/stencil formats as 8 bytes per texel.
 */
export interface GpuMemorySnapshot {
  bytes: number;
  peakBytes: number;
  bufferBytes: number;
  textureBytes: number;
  /** Live allocations, including zero-sized buffers. */
  allocations: number;
}

export interface GpuMemory extends Readonly<GpuMemorySnapshot> {
  snapshot(): GpuMemorySnapshot;
}

/**
 * Decimal bytes, deliberately distinct from GiB: what a scene may hold at each shadow detail. The renderer warns when
 * play crosses it (renderer.ts `watchBudget`); the dev look panel shows it.
 */
export const GPU_MEMORY_BUDGET: Readonly<Record<ShadowDetail, number>> = {
  LOW: 1_750_000_000, HIGH: 2_500_000_000,
};

interface Block { width: number; height: number; bytes: number }

const FORMAT_BLOCKS = (() => {
  const blocks: Record<string, Block | undefined> = Object.create(null);
  const add = (names: string, bytes: number, width = 1, height = 1) => {
    const block = { width, height, bytes };
    for (const name of names.split(" ")) blocks[name] = block;
  };
  add("r8unorm r8snorm r8uint r8sint stencil8", 1);
  add("r16uint r16sint r16float r16unorm r16snorm rg8unorm rg8snorm rg8uint rg8sint depth16unorm", 2);
  add("r32uint r32sint r32float rg16uint rg16sint rg16float rg16unorm rg16snorm", 4);
  add("rgba8unorm rgba8unorm-srgb rgba8snorm rgba8uint rgba8sint bgra8unorm bgra8unorm-srgb", 4);
  add("rgb9e5ufloat rgb10a2uint rgb10a2unorm rg11b10ufloat depth24plus depth32float", 4);
  add("rg32uint rg32sint rg32float rgba16uint rgba16sint rgba16float rgba16unorm rgba16snorm", 8);
  add("depth24plus-stencil8 depth32float-stencil8", 8);
  add("rgba32uint rgba32sint rgba32float", 16);
  add("bc1-rgba-unorm bc1-rgba-unorm-srgb bc4-r-unorm bc4-r-snorm", 8, 4, 4);
  add("bc2-rgba-unorm bc2-rgba-unorm-srgb bc3-rgba-unorm bc3-rgba-unorm-srgb", 16, 4, 4);
  add("bc5-rg-unorm bc5-rg-snorm bc6h-rgb-ufloat bc6h-rgb-float bc7-rgba-unorm bc7-rgba-unorm-srgb", 16, 4, 4);
  add("etc2-rgb8unorm etc2-rgb8unorm-srgb etc2-rgb8a1unorm etc2-rgb8a1unorm-srgb eac-r11unorm eac-r11snorm", 8, 4, 4);
  add("etc2-rgba8unorm etc2-rgba8unorm-srgb eac-rg11unorm eac-rg11snorm", 16, 4, 4);
  for (const dimensions of ["4x4", "5x4", "5x5", "6x5", "6x6", "8x5", "8x6", "8x8", "10x5", "10x6", "10x8", "10x10", "12x10", "12x12"]) {
    const [width, height] = dimensions.split("x").map(Number) as [number, number];
    add(`astc-${dimensions}-unorm astc-${dimensions}-unorm-srgb`, 16, width, height);
  }
  return blocks;
})();

function textureBytes(descriptor: GPUTextureDescriptor, size: GPUExtent3DDict): number {
  const block = FORMAT_BLOCKS[descriptor.format];
  if (!block) throw new Error(`Unknown GPU texture format for descriptor payload accounting: ${descriptor.format}`);
  const dimension = descriptor.dimension ?? "2d";
  let width = size.width;
  let height = dimension === "1d" ? 1 : size.height ?? 1;
  let depth = size.depthOrArrayLayers ?? 1;
  let bytes = 0;
  for (let mip = 0; mip < (descriptor.mipLevelCount ?? 1); mip++) {
    bytes += Math.ceil(width / block.width) * Math.ceil(height / block.height) * depth * block.bytes;
    width = Math.max(1, Math.floor(width / 2));
    height = Math.max(1, Math.floor(height / 2));
    // A 2D array (including cube faces) retains every layer at every mip; a volume shrinks in depth.
    if (dimension === "3d") depth = Math.max(1, Math.floor(depth / 2));
  }
  return bytes * (descriptor.sampleCount ?? 1);
}

const tracked = new WeakMap<GPUDevice, GpuMemory>();

/** Install before the first allocation. Returns the native resources, never proxies, and is idempotent.
 * Destroy/loss clears live payload immediately; peakBytes remains the lifetime high-water mark.
 * Allocation/destruction alone updates the ledger: reading getters has no sampling or per-frame work.
 */
export function trackGpuMemory(device: GPUDevice): GpuMemory {
  const existing = tracked.get(device);
  if (existing) return existing;
  let bufferBytes = 0, residentTextureBytes = 0, peakBytes = 0, allocations = 0, live = true;
  const memory: GpuMemory = {
    get bytes() { return bufferBytes + residentTextureBytes; },
    get peakBytes() { return peakBytes; },
    get bufferBytes() { return bufferBytes; },
    get textureBytes() { return residentTextureBytes; },
    get allocations() { return allocations; },
    snapshot() { return { bytes: bufferBytes + residentTextureBytes, peakBytes, bufferBytes, textureBytes: residentTextureBytes, allocations }; },
  };
  function record<T extends GPUBuffer | GPUTexture>(resource: T, bytes: number, texture: boolean): T {
    const destroy = resource.destroy;
    let held = true;
    if (texture) residentTextureBytes += bytes;
    else bufferBytes += bytes;
    allocations++;
    peakBytes = Math.max(peakBytes, bufferBytes + residentTextureBytes);
    resource.destroy = () => {
      destroy.call(resource);
      if (!held) return;
      held = false;
      if (!live) return;
      if (texture) residentTextureBytes -= bytes;
      else bufferBytes -= bytes;
      allocations--;
    };
    return resource;
  }
  const createBuffer = device.createBuffer, createTexture = device.createTexture, destroy = device.destroy;
  device.createBuffer = descriptor => {
    const resource = createBuffer.call(device, descriptor);
    return live ? record(resource, descriptor.size, false) : resource;
  };
  device.createTexture = descriptor => {
    if (!live) return createTexture.call(device, descriptor);
    let size: GPUExtent3DDict;
    // WebIDL accepts arbitrary iterables, although lib.dom currently declares only arrays/dictionaries.
    const inputSize = descriptor.size as GPUExtent3DDict | Iterable<number>;
    if (Symbol.iterator in inputSize) {
      // Keep array descriptors unchanged; materialize other iterables once so generators are not exhausted.
      const extent = Array.isArray(inputSize) ? inputSize : Array.from(inputSize);
      if (extent !== descriptor.size) descriptor = { ...descriptor, size: extent };
      size = { width: extent[0]!, height: extent[1] ?? 1, depthOrArrayLayers: extent[2] ?? 1 };
    } else size = inputSize;
    const bytes = textureBytes(descriptor, size);
    return record(createTexture.call(device, descriptor), bytes, true);
  };
  const reset = () => {
    live = false;
    bufferBytes = residentTextureBytes = allocations = 0;
  };
  device.destroy = () => {
    destroy.call(device);
    reset();
  };
  void device.lost.then(reset);
  tracked.set(device, memory);
  return memory;
}
