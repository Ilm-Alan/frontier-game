// The frame's anti-aliasing, set by the player's Anti-aliasing setting (TAA or off) and by the look lab (dev only;
//), which switches it live on the running renderer, whole frame or split down the screen into
// two finishes drawn in the same frame. The bloom is a pass switch (`Renderer.enabled.bloom`), the same for both sides.

/**
 * The anti-aliasing: the temporal upscale (`taa`, shipped), FXAA 3.11 over the displayed frame (the look lab's
 * alone), or a plain resolve (`off`: unjittered, each display pixel its nearest samples).
 */
export type Antialias = "taa" | "fxaa" | "off";

/** One finish. */
export interface Finish { aa: Antialias }

/** A split: `b` draws right of `at` (a share of the canvas's width from its left, 0–1), the renderer's `finish` left of it. */
export interface FinishSplit { at: number; b: Finish }

/** The anti-aliasing modes the renderer offers, shipped first. */
export const ANTIALIAS_MODES: readonly Antialias[] = ["taa", "fxaa", "off"];

export const ANTIALIAS_NAMES: Readonly<Record<Antialias, string>> = {
  taa: "TAA", fxaa: "FXAA", off: "Off",
};

/** The frame as the game ships it. */
export function shippedFinish(): Finish {
  return { aa: ANTIALIAS_MODES[0]! };
}
