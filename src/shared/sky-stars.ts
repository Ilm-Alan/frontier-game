// The stars' drawing (engine/sky-backdrop.ts), in three tiers by magnitude. The Hipparcos catalogue's (src/shared/sky-data.ts
// STARS: V to 8.5) and the faint catalogue's (FAINT_STARS: Gaia, V 8.5 to 11) stand where they are measured, their light
// one function of V (`catalogue`); fainter ones, too many to ship, are the painter's: positions from a uint hash and
// cube-cell indices, kept at the density Gaia measures there (the Galaxy's light, sky-data.ts SKY_FIELDS), no brighter
// than a star of the faint catalogue's limit.
import { FAINT_STARS } from "./sky-data";

/**
 * A catalogue star's peak light: `gain` · (its flux over a V = 0 star's)^`gamma`. Steep enough that the naked-eye stars
 * stand well clear of the faint catalogue's, as in a short exposure at a dark site, where the faintest still read as
 * texture but never as the sky's body.
 */
const CATALOGUE = { gain: 24, gamma: 0.7 } as const;

/**
 * A catalogue star's core is a disc of `power` (the profile exp(−½·(r/ρ)^power), flatter on top and crisper at its edge
 * than a Gaussian): ρ is the render's pixel-wide width (`pixelSigma`) times 1 + `grow` · the share of `span` magnitudes
 * a star stands brighter than V = `from`, so the mid-bright stars read as discs a few pixels across, while stars at the
 * catalogue's limit stay points. The brightest saturate far past their edge, so from V = `mid` to V = `bright` the
 * width eases back to `core.size` widths: a small sharp core a pixel or two across, the glow (`HALO`) carrying their size.
 * A disc reaches 3ρ, within the cells' reach (sky-data.ts STARS.reach).
 */
const DISC = { power: 3, from: 9, span: 6, grow: 1.5, core: { size: 1.2, bright: 1.5, mid: 4.5 } } as const;

/**
 * The brilliant stars' glow, in their tone made richer, growing from nothing at V = `faint` to whole at
 * V = `bright`: a tight exponential `reach` widths wide at `level` of the star's own light, and a wide faint one
 * (`wide`), each a share of the pixel's width.
 */
const HALO = { level: 0.16, reach: 2.4, wide: { level: 0.025, reach: 8 }, faint: 6, bright: 1.5 } as const;

/** Equal-angle cube grids of the faint stars; at most one star in each cell, within its middle `jitter`. */
export const STAR_GRIDS = [208, 147, 311] as const;
export const STARFIELD = {
  quarterPi: 0.78539816,
  gridSeeds: [1, 9, 17],
  jitter: 0.3,
  seam: 0.94,
  /** A star's Gaussian against the render's pixel and the display's: at least a pixel wide, held over its area. */
  pixelSigma: 0.7,
  displaySigma: 0.55,
  /**
   * The painter's stars kept where the Galaxy's light (relative to its brightest) is `glow`: `floor` + `gain` · glow^`power`
   * of each cell, times the clumping; their light `faint` · r^`faintPower` for a uniform r, `faint` that of a star at the
   * faint catalogue's limit, so most sit at the edge of seeing.
   */
  density: { floor: 0.1, gain: 4.0, power: 0.45 },
  /**
   * How clumped the stars are where the sky's measured light (Gaia's own faint sources') at 64 texels a face (`near`
   * mips above the finest) stands over its mean at 16 (`broad`): that ratio between `least` and `most`, to `power`, is a
   * share the painter's stars are kept by and the faint catalogue's light is scaled by, so the sky's real loose groups
   * and emptier patches show, fading out (`fade`, in light over the floor) where the Milky Way's own light takes over.
   */
  clump: { near: 7, broad: 5, least: 0.2, most: 2.5, power: 3, fade: [0.02, 0.08] },
  faint: CATALOGUE.gain * 10 ** (-0.4 * CATALOGUE.gamma * FAINT_STARS.faintest),
  faintPower: 3,
  catalogue: CATALOGUE,
  disc: DISC,
  halo: HALO,
} as const;
