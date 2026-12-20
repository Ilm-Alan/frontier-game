// Texture refinement is optional residency, not a condition for showing a complete scene.
const constrained = new WeakSet<GPUDevice>();

/** Chrome's coarse RAM report in GiB (capped at 8); absent elsewhere. */
export function reportedMemoryGiB(): number | undefined {
  return typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
}

/** A machine this small spends its memory on the scene, never on refinement or the highest shadow detail by default. */
export const lowMemoryReport = (memory = reportedMemoryGiB()): boolean => memory !== undefined && memory <= 4;

/** Adapter limits describe hardware; device limits can remain at WebGPU defaults even on a capable adapter. */
export function lowMemoryGraphics(maxTextureSize: number, compressed: boolean, memory = reportedMemoryGiB()): boolean {
  return maxTextureSize <= 8192 || !compressed || lowMemoryReport(memory);
}

export function setLowMemoryDevice(device: GPUDevice, low: boolean): void {
  if (low) constrained.add(device);
  else constrained.delete(device);
}

export function lowMemoryDevice(device: GPUDevice): boolean { return constrained.has(device); }
