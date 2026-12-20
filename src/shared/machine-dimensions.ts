// Rig dimensions and stable working-body envelopes shared by geometry, animation and gameplay. A model's own scale is in its
// model file (build/machines/<enemy>.ts).
import type { Vec3 } from "./protocol";

/** The cart's right claw contact in the unposed, unscaled model. */
export const CLAMP_MOUTH: Vec3 = [0.45, 0.6, 0.78];

/** Horizontal working-body radii in model units, before the model's scale (build/machines/kit/model.ts); never animated tool tips or posed render bounds. */
export const MACHINE_BODY_RADIUS: Readonly<Record<string, number>> = {
  CART: 0.5, HOVER: 0.5, HEAVY: 1.1, WALKER: 0.72, CRANE: 0.69,
};

export const CART_WHEEL = { radius: 0.2, width: 0.15, round: 0.05, x: 0.365, y: 0.207, z: 0.24 } as const;
export const HEAVY_DRUM = { x: 0.65, y: 0.32, radius: 0.3, width: 0.26, treads: 10 } as const;
export const HEAVY_TREAD = { radial: 0.09, along: 0.13, overhang: 0.02, inset: 0.045, round: 0.03 } as const;

// A conservative envelope of the rounded tread blocks through a revolution, before model scale.
// Its radius includes the blocks' corners, not just the drum's nominal radius.
export const HEAVY_SUPPORT = { radius: 0.306, halfWidth: (HEAVY_DRUM.width + HEAVY_TREAD.overhang) / 2 } as const;

export const WALKER_BOOT = { size: [0.36, 0.14, 0.66], round: 0.065, y: 0.07, ahead: 0.06 } as const;
