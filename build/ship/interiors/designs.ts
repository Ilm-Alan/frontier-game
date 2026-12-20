// The authored finish and shell dressing of the rooms extracted from the old hull homes (a design's `source`): each set
// is one house's paint and the dressing built into its walls (coves, sconces, curtains, panels, pilasters), shared by
// the designs it finished. Their furniture and loose dressing are decor items (content/items/furniture.ts, drawn by
// ./items.ts). Designs without a `source` take their kit's finish instead (./styles.ts).
import { SURFACES } from "../parts";
import type { HomeDressing, HomeFinish } from "../interior";

/** A set of authored rooms' look: its finish and its shell dressing, in the old home's own frame (packs.ts translates it per design). */
export interface AuthoredSet { finish: HomeFinish; dress: HomeDressing }

/** The loft's finishes (its proto2 paint-overs): white, chrome, black-and-white checks, racing-red stripes and seats. */
const VOYAGER_FINISH: HomeFinish = {
  floor: { recipe: "floor-chequer" },
  wall: SURFACES.cream,
  ceiling: SURFACES.cream,
  trim: { swatch: "chrome" },
  stripes: { bands: [[0.95, 1.07], [1.13, 1.25]], paint: { swatch: "crimson", value: [0.35, 0.8] } },
  wood: { swatch: "chalk", value: [0.6, 0.95] },
  cabinet: { swatch: "chalk", value: [0.55, 0.9] },
  top: { swatch: "graphite", value: [0.1, 0.45] },
  upholstery: { swatch: "crimson", value: [0.2, 0.7] },
  linen: { swatch: "chalk", value: [0.8, 1] },
  throw: { swatch: "crimson", value: [0.15, 0.55] },
  drapes: { swatch: "crimson", value: [0.1, 0.5] },
  metal: { swatch: "chrome" },
  planter: { swatch: "graphite", value: [0.2, 0.5] },
};

const VOYAGER_DRESS: HomeDressing = {
  sconces: [
    { room: "LOFT", side: "STARBOARD", at: -3.25 }, { room: "LOFT", side: "STARBOARD", at: -0.95 },
  ],
};

/** The garden home's finishes (its proto2 paint-overs): sage and cream, wood boards, terracotta, brass. */
const PIONEER_FINISH: HomeFinish = {
  floor: SURFACES.oak,
  wall: SURFACES.sage,
  ceiling: SURFACES.cream,
  trim: { swatch: "cream", value: [0.6, 1] },
  wood: { swatch: "wood", value: [0.35, 0.8] },
  cabinet: { swatch: "sage", value: [0.5, 0.95] },
  top: { swatch: "cream", value: [0.75, 1] },
  upholstery: { swatch: "terracotta", value: [0.35, 0.85] },
  linen: { swatch: "cream", value: [0.8, 1] },
  throw: { swatch: "terracotta", value: [0.5, 0.95] },
  drapes: { swatch: "terracotta", value: [0.3, 0.7] },
  metal: { swatch: "brass" },
  planter: { swatch: "terracotta", value: [0.3, 0.8] },
};

const PIONEER_DRESS: HomeDressing = {
  sconces: [
    { room: "CONSERVATORY", side: "STARBOARD", at: -4.3 },
    { room: "LIVING", side: "FORE", at: -2.45 }, { room: "LIVING", side: "FORE", at: 2.45 },
    { room: "GALLEY", side: "PORT", at: 5.55 }, { room: "GALLEY", side: "PORT", at: 8.05 },
  ],
  pilasters: ["CONSERVATORY"],
  curtains: [
    { room: "LIVING", side: "STARBOARD", at: 2 },
    { room: "BEDROOM", side: "STARBOARD", at: -10.6 },
    { room: "GALLEY", side: "PORT", at: 6.8, foot: 0.95, only: "TO" },
  ],
};

/** The house's finishes (its proto2 paint-overs): dark wood panelling and beams, cream, deep red, brass. */
const PATHFINDER_FINISH: HomeFinish = {
  floor: SURFACES.walnut,
  wall: SURFACES.cream,
  ceiling: SURFACES.cream,
  trim: { swatch: "wood", value: [0.1, 0.45] },
  wainscot: { height: 1.05, paint: { recipe: "panel-walnut" } },
  beams: { swatch: "wood", value: [0.1, 0.45] },
  wood: { swatch: "wood", value: [0.15, 0.6] },
  cabinet: { swatch: "wood", value: [0.15, 0.55] },
  top: { swatch: "wood", value: [0.35, 0.75] },
  upholstery: { swatch: "terracotta", value: [0.1, 0.55] },
  linen: { swatch: "cream", value: [0.8, 1] },
  throw: { swatch: "crimson", value: [0.3, 0.75] },
  drapes: { swatch: "crimson", value: [0.2, 0.6] },
  metal: { swatch: "brass" },
  planter: { swatch: "terracotta", value: [0.15, 0.55] },
};

const PATHFINDER_DRESS: HomeDressing = {
  coves: ["SALOON", "DINING", "QUARTERS"],
  sconces: [
    { room: "SALOON", side: "AFT", at: -1.6 }, { room: "SALOON", side: "AFT", at: 1.6 },
    { room: "DINING", side: "STARBOARD", at: -4.4 }, { room: "DINING", side: "STARBOARD", at: -2.6 },
    { room: "QUARTERS", side: "AFT", at: -2.3 }, { room: "QUARTERS", side: "AFT", at: 2.3 },
    { room: "CONSERVATORY", side: "AFT", at: -1.6 }, { room: "CONSERVATORY", side: "AFT", at: 1.6 },
  ],
  panels: (["QUARTERS", "CONSERVATORY", "DINING", "SALOON"] as const).map(room => ({ room, style: "FRAMES" as const })),
  curtains: [{ room: "SALOON", side: "STARBOARD", at: 4 }, { room: "QUARTERS", side: "STARBOARD", at: -14.2 }],
};
/**
 * The authored sets by the hull whose home a design was extracted from (`RoomSource.source.hull`): a set's rooms keep
 * the finish they were authored in, whichever hull the ship wears now.
 */
export const AUTHORED: Readonly<Record<string, AuthoredSet>> = {
  VOYAGER: { finish: VOYAGER_FINISH, dress: VOYAGER_DRESS },
  PIONEER: { finish: PIONEER_FINISH, dress: PIONEER_DRESS },
  PATHFINDER: { finish: PATHFINDER_FINISH, dress: PATHFINDER_DRESS },
};
