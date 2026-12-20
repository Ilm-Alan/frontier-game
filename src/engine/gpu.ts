// Device creation stays within core WebGPU limits but for the buffer sizes: the game needs a binding and a buffer of
// DEVICE_BUFFER_FLOOR bytes, and a GPU that offers less plays on WebGL2. Features improve performance, asset size or
// instrumentation, but the same renderer also runs with no optional features.
import { trackGpuMemory, type GpuMemory } from "./memory";
import { lowMemoryGraphics, lowMemoryReport, reportedMemoryGiB, setLowMemoryDevice } from "./resource-tier";

export const REQUIRED_FEATURES: readonly GPUFeatureName[] = [];
export const OPTIONAL_FEATURES: readonly GPUFeatureName[] = [
  "shader-f16", "texture-compression-bc", "timestamp-query",
];

/**
 * The least a device offers per storage binding and per buffer (1 GiB): the ceiling of any one geometry pool, which the
 * build's resident-buffer gate checks and the device is asked for at the adapter's own limits (`gpuDeviceDescriptor`).
 */
export const DEVICE_BUFFER_FLOOR = 1024 * 1024 * 1024;

export type GpuMode = "full" | "decoded" | "baseline" | "baseline-timed";

export interface Gpu {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
  readonly adapter: GPUAdapter;
  readonly canvas: HTMLCanvasElement;
  readonly context: GPUCanvasContext;
  /** The canvas's format: the platform's preferred (`bgra8unorm` on a Mac), which it shows without a conversion. */
  readonly format: GPUTextureFormat;
  /** This device enabled `timestamp-query`: the frame's passes are timed on the GPU. */
  readonly timestamps: boolean;

  readonly memory: GpuMemory;
}

/** The game and the renderer's health page must exercise the same device features and limits. */
export function gpuDeviceDescriptor(adapter: GPUAdapter, mode: GpuMode = "full"): GPUDeviceDescriptor {
  const candidates: readonly GPUFeatureName[] = mode === "baseline" ? []
    : mode === "baseline-timed" ? ["timestamp-query"] : OPTIONAL_FEATURES;
  const { maxBufferSize, maxStorageBufferBindingSize } = adapter.limits;
  return {
    requiredFeatures: candidates.filter(feature => adapter.features.has(feature) && (mode !== "decoded" || feature !== "texture-compression-bc")),
    // The geometry pools are single buffers: the device holds as much as the adapter does, never the 128 and 256 MiB defaults.
    requiredLimits: { maxBufferSize, maxStorageBufferBindingSize },
  };
}

export class GpuUnavailable extends Error {}

/** Reject compatibility adapters before committing the canvas to WebGPU, so automatic WebGL2 remains possible. */
export function gpuLimitProblem(limits: GPUSupportedLimits): string | null {
  const required = {
    maxTextureDimension2D: 8192, maxTextureArrayLayers: 256,
    maxBufferSize: DEVICE_BUFFER_FLOOR, maxStorageBufferBindingSize: DEVICE_BUFFER_FLOOR,
    maxStorageBuffersPerShaderStage: 8, maxStorageTexturesPerShaderStage: 4,
    maxComputeInvocationsPerWorkgroup: 256,
  } as const;
  for (const [key, minimum] of Object.entries(required)) {
    const actual = limits[key as keyof typeof required];
    if (actual < minimum) return `${key} is ${actual}, needs ${minimum}`;
  }
  return null;
}

let gpuTurnTaken: Promise<void> | undefined;
/**
 * Under the repo's Chrome automation (tools/lib/cdp.ts installs `frontierGpuGate`), a page waits for the machine's GPU
 * turn before it creates a device, WebGPU or WebGL2, so automated pages draw one process at a time. A player's browser
 * has no gate and goes straight on.
 */
export function gpuTurn(): Promise<void> {
  const page = globalThis as { frontierGpuGate?: (payload: string) => void; frontierGpuGranted?: () => void };
  if (!page.frontierGpuGate) return Promise.resolve();
  if (!gpuTurnTaken) {
    const { promise, resolve } = Promise.withResolvers<void>();
    page.frontierGpuGranted = resolve;
    page.frontierGpuGate("");
    gpuTurnTaken = promise;
  }
  return gpuTurnTaken;
}

export async function createGpu(canvas: HTMLCanvasElement): Promise<Gpu> {
  if (!navigator.gpu) throw new GpuUnavailable("This browser has no WebGPU.");
  await gpuTurn();
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new GpuUnavailable("WebGPU found no GPU adapter.");
  const problem = gpuLimitProblem(adapter.limits);
  if (problem) throw new GpuUnavailable(`WebGPU limits cannot render Frontier: ${problem}.`);
  const requested = new URLSearchParams(location.search).get("gpu");
  // WebGPU's resident set is about twice WebGL2's (a gigabyte at sign-in, two at the helm): a machine this small plays on WebGL2 unless asked.
  if (requested === null && lowMemoryReport()) throw new GpuUnavailable(`This machine reports ${reportedMemoryGiB()} GB of memory, too little for WebGPU's resident set.`);
  const mode: GpuMode = requested === "baseline" || requested === "baseline-timed" || requested === "decoded" ? requested : "full";
  const device = await adapter.requestDevice(gpuDeviceDescriptor(adapter, mode)).catch((error: unknown) => {
    throw new GpuUnavailable(`WebGPU refused Frontier's device: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  });
  // The adapter's BC, not the device's: the decoded measurement mode withholds BC7 but keeps full maps.
  setLowMemoryDevice(device, lowMemoryGraphics(adapter.limits.maxTextureDimension2D, adapter.features.has("texture-compression-bc")));
  const memory = trackGpuMemory(device);
  const timestamps = device.features.has("timestamp-query");
  device.addEventListener("uncapturederror", event => console.error("[engine]", (event as GPUUncapturedErrorEvent).error.message));

  const release = () => device.destroy();
  window.addEventListener("pagehide", release, { once: true });
  void device.lost.then(() => window.removeEventListener("pagehide", release));
  const context = canvas.getContext("webgpu");
  if (!context) {
    device.destroy();
    throw new GpuUnavailable("The canvas has no WebGPU context.");
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  return { device, queue: device.queue, adapter, canvas, context, format, timestamps, memory };
}

/** Every loss, including destroy, invalidates residents. Defer restoration while the page is leaving. */
export function watchGpuLoss(device: Pick<GPUDevice, "lost">, recover: (info: GPUDeviceLostInfo) => void, lifecycle: EventTarget = window): void {
  let suspended = false, lost: GPUDeviceLostInfo | null = null;
  const hide = () => { suspended = true; };
  const show = () => {
    suspended = false;
    if (lost) restore(lost);
  };
  function restore(info: GPUDeviceLostInfo) {
    lifecycle.removeEventListener("pagehide", hide);
    lifecycle.removeEventListener("pageshow", show);
    recover(info);
  }
  lifecycle.addEventListener("pagehide", hide);
  lifecycle.addEventListener("pageshow", show);
  void device.lost.then(info => {
    lost = info;
    if (!suspended) restore(info);
  });
}
