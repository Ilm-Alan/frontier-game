// The machines' paints: each swatch a finish recipe (src/shared/recipes.ts) in its class ramp, at the
// value span the machines paint it at, plus the hazard hatch and the lens eyes. build/machines paints every machine part
// from this table and the crew's code-drawn props (src/client/view/crew.ts) share it, so a prop reads as a machine.
import type { Paint } from "./look";
import { RECIPES, type RecipeRef } from "./recipes";

export type MachineSwatch = "chalk" | "graphite" | "ochre" | "terracotta" | "crimson" | "sage" | "cyan" | "visor" | "chrome" | "rubber" | "iron" | "brass";
export type MachineLens = "cyan" | "terracotta" | "ochre";
type MachinePaintOf = Paint<RecipeRef> & { family: "actor" };

export const MACHINE_PAINTS: Readonly<Record<MachineSwatch, MachinePaintOf>> = {
  chalk: { family: "actor", recipe: "enamel", tint: "colour", color: "#E6E6E6" },
  graphite: { family: "actor", recipe: "matte", ramp: "graphite", range: [0.06, 0.34] },
  ochre: { family: "actor", recipe: "enamel", ramp: "ochre", range: [0.74, 1] },
  terracotta: { family: "actor", recipe: "enamel", ramp: "terracotta", range: [0.66, 1] },
  cyan: { family: "actor", recipe: "enamel", ramp: "cyan", range: [0.6, 1] },
  visor: { family: "actor", recipe: "dark-glass", ramp: "slate", range: [0.2, 0.62] },
  chrome: { family: "actor", recipe: "chrome" },
  rubber: { family: "actor", recipe: "rough", ramp: "graphite", range: [0, 0.2] },
  iron: { family: "actor", recipe: "metal", ramp: "graphite", range: [0.3, 0.62] },
  brass: { family: "actor", recipe: "brass" },
  crimson: { family: "actor", recipe: "enamel", ramp: "crimson", range: [0.55, 1] },
  // The ramp's lower half: its top is a lime no farm paints a machine.
  sage: { family: "actor", recipe: "enamel", ramp: "sage", range: [0.12, 0.6] },
};
/** The hazard hatch: u metres along x + y + z. */
export const MACHINE_HAZARD: MachinePaintOf = { family: "actor", recipe: "hazard" };
/** The lens eyes in their bezels (disc coordinates, MACHINE_LENS_RIM), glowing in their ramps. */
export const MACHINE_LENSES: Readonly<Record<MachineLens, MachinePaintOf>> = {
  cyan: { family: "actor", recipe: "lens", ramp: "cyan" },
  terracotta: { family: "actor", recipe: "lens", ramp: "terracotta" },
  ochre: { family: "actor", recipe: "lens", ramp: "ochre" },
};
/**
 * A lens part's half extent, in lens units (|uv| = 1 at the glass's rim): the part reaches its bezel's rim, so a lens
 * vertex's disc coordinates are its offset from the part's centre over the half extent, times this.
 */
export const MACHINE_LENS_RIM = RECIPES.lens.bezel;
/** How much of a part's value comes from its height over the whole machine (the rest from how far its face turns up). */
export const MACHINE_HEIGHT_SHARE = 0.6;
