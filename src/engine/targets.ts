// Core frame targets stay at internal resolution. Optional pass targets follow the active passes;
// a disabled input binds a single texel, never an unused full-resolution allocation.

/**
 * The lit frame (`hdr`): the lighting pass writes it as storage, the forward pass blends glass, sprites and particles
 * into it, the temporal pass reads it. Its alpha is the share of each pixel no effect covers (forward.ts), 0.5 where a changing
 * light lights it (lighting.ts); the temporal pass takes either for something moving on its own.
 */
export const HDR_FORMAT: GPUTextureFormat = "rgba16float";

export const TARGET_AO = 1;
export const TARGET_INDIRECT = 2;
export const TARGET_HISTORY = 8;
export const TARGET_RESOLVE = 16;
const ALL_TARGETS = TARGET_AO | TARGET_INDIRECT | TARGET_HISTORY | TARGET_RESOLVE;

export type Targets = {
  width: number; height: number; outWidth: number; outHeight: number;
  features: number;
  /** Compact array layers, -1 for disabled passes; reflected light follows indirect. */
  layers: { ao: number; indirect: number };
  vis: GPUTexture; depth: GPUTexture;
  /** Losslessly packed color/normal and material/motion/baked texels (gbuffer.ts). */
  gbuffer: GPUTexture;
  /** Only enabled gathered outputs, compacted into a shared sampled array. */
  gathered: GPUTexture;
  hdr: GPUTexture;
  history: [GPUTexture, GPUTexture];
  /** Each history's emitter memory (temporal.ts EMITTER), sized and replaced with it. */
  emitters: [GPUTexture, GPUTexture];
};

export function createTargets(device: GPUDevice, width: number, height: number, outWidth: number, outHeight: number, features = ALL_TARGETS): Targets {
  const { RENDER_ATTACHMENT: R, TEXTURE_BINDING: T, STORAGE_BINDING: S } = GPUTextureUsage;
  const make = (label: string, format: GPUTextureFormat, usage: number, size: [number, number] | [number, number, number] = [width, height]) =>
    device.createTexture({ label, size, format, usage });
  const layers = gatheredLayers(features);
  const gatheredSize = gatheredExtent(width, height, features);
  return {
    width, height, outWidth, outHeight, features, layers,
    vis: make("visibility", "r32uint", R | T),
    depth: make("depth", "depth32float", R | T),
    gbuffer: make("g buffer", "rgba32uint", S | T, [width, height, 2]),
    gathered: make("gathered light", "rgba16float", S | T, gatheredSize),
    hdr: make("hdr", HDR_FORMAT, S | T | R),
    history: [make("history a", "rgba16float", S | T, features & TARGET_RESOLVE ? [outWidth, outHeight] : [1, 1]), make("history b", "rgba16float", S | T, features & TARGET_HISTORY ? [outWidth, outHeight] : [1, 1])],
    emitters: [make("emitters a", "r32uint", S | T, features & TARGET_RESOLVE ? [outWidth, outHeight] : [1, 1]), make("emitters b", "r32uint", S | T, features & TARGET_HISTORY ? [outWidth, outHeight] : [1, 1])],
  };
}

function gatheredLayers(features: number): Targets["layers"] {
  const ao = features & TARGET_AO ? 0 : -1;
  return { ao, indirect: features & TARGET_INDIRECT ? (ao >= 0 ? 1 : 0) : -1 };
}

function gatheredExtent(width: number, height: number, features: number): [number, number, number] {
  const layers = (features & TARGET_AO ? 1 : 0) + (features & TARGET_INDIRECT ? 2 : 0);
  return layers ? [Math.ceil(width / 2), Math.ceil(height / 2), layers] : [1, 1, 1];
}

/** Replaces only the optional allocations whose enabled passes changed. */
export function configureTargets(device: GPUDevice, targets: Targets, features: number): boolean {
  const changed = targets.features ^ features;
  if (!changed) return false;
  const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
  const make = (label: string, size: [number, number] | [number, number, number], format: GPUTextureFormat = "rgba16float") =>
    device.createTexture({ label, size, format, usage });
  if (changed & (TARGET_AO | TARGET_INDIRECT)) {
    targets.gathered.destroy();
    targets.gathered = make("gathered light", gatheredExtent(targets.width, targets.height, features));
    targets.layers = gatheredLayers(features);
  }
  if (changed & TARGET_RESOLVE) {
    const size: [number, number] = features & TARGET_RESOLVE ? [targets.outWidth, targets.outHeight] : [1, 1];
    targets.history[0].destroy();
    targets.history[0] = make("history a", size);
    targets.emitters[0].destroy();
    targets.emitters[0] = make("emitters a", size, "r32uint");
  }
  if (changed & TARGET_HISTORY) {
    const size: [number, number] = features & TARGET_HISTORY ? [targets.outWidth, targets.outHeight] : [1, 1];
    targets.history[1].destroy();
    targets.history[1] = make("history b", size);
    targets.emitters[1].destroy();
    targets.emitters[1] = make("emitters b", size, "r32uint");
  }
  targets.features = features;
  return true;
}

export function destroyTargets(t: Targets): void {
  for (const texture of [t.vis, t.depth, t.gbuffer, t.gathered, t.hdr, ...t.history, ...t.emitters]) {
    texture.destroy();
  }
}
