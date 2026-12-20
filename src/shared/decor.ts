import type { DecorItem } from "./content/types";

/** Resting cushion surfaces above the preset's floor (m), shared by its mesh and a sleeping pet. */
export const BED_HEIGHT = { basket: 0.07408, box: 0.046 } as const;

/** The icon cue a piece's painting is shipped as: every piece has its own, painted from its own model. */
export const decorIcon = (item: Pick<DecorItem, "id">): string => `item.${item.id.toLowerCase().replaceAll("_", "-")}`;
