// The player's one shadow setting is detail; coverage is fixed (shadows.ts SUN_COVERAGE). It is independent of rendering resolution and the scene's authored lighting.
export type ShadowDetail = "LOW" | "HIGH";
export const SHADOW_DETAILS: readonly ShadowDetail[] = ["LOW", "HIGH"];
export interface ShadowSettings { shadowDetail: ShadowDetail }
export const DEFAULT_SHADOW_SETTINGS: Readonly<ShadowSettings> = { shadowDetail: "HIGH" };

/**
 * Diagnostic switches for the frame's optional passes. Full-screen GTAO is off: capsule and moving-prop contact
 * shading stand alone. Visibility, materials, lighting, temporal resolve and presentation always run.
 */
export const PASSES = [
  "movingShadows", "figureShadows", "probes", "localLights", "lampShadows", "occlusion", "sky", "capsules",
  "particles", "forward", "bloom",
] as const;
export type PassId = (typeof PASSES)[number];

/** The moving casters' sun maps: each one's size and its filter. */
interface MovingShadows { size: number; filter: "pcss" | "pcf" }

/** Initial atlas capacity and fixed per-owner detail. Capacity pressure never changes tile resolution. */
export interface FigureShadowSettings { atlas: number; largest: number }

/** Player shadow settings resolved to GPU detail. */
export interface Quality {
  shadowDetail: ShadowDetail;
  movingShadows: MovingShadows;
  figureShadows: FigureShadowSettings;
  /** Fixed live-face resolution; atlas capacity grows independently of detail. */
  lampShadows: { size: number };
}

const HIGH_FIGURES: FigureShadowSettings = { atlas: 4096, largest: 512 };
const LOW_FIGURES: FigureShadowSettings = { atlas: 1024, largest: 256 };
const HIGH_LAMPS = { size: 512 };
const LOW_LAMPS = { size: 256 };

export function qualityOf({ shadowDetail }: ShadowSettings): Quality {
  const high = shadowDetail === "HIGH";
  return {
    shadowDetail,
    movingShadows: { size: high ? 2048 : 1024, filter: high ? "pcss" : "pcf" },
    figureShadows: high ? HIGH_FIGURES : LOW_FIGURES,
    lampShadows: high ? HIGH_LAMPS : LOW_LAMPS,
  };
}

export function isShadowDetail(value: unknown): value is ShadowDetail {
  return value === "LOW" || value === "HIGH";
}

/**
 * Occlusion culling needs something to cull. Static occlusion belongs to the bake, while capsules and moving-prop
 * contacts supply the missing dynamic shading.
 * Cabins retain their bake and probes while participating in the same live-light and shadow policy as rooms.
 */
export function framePasses(enabled: Readonly<Record<PassId, boolean>>, refCount: number,
  out: Record<PassId, boolean>): Record<PassId, boolean> {
  for (const pass of PASSES) out[pass] = enabled[pass];
  out.occlusion = enabled.occlusion && refCount > 0;
  return out;
}
