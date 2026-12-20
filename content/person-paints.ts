import type { ModelChannel } from "../src/shared/content/types";

/** Shared builder defaults preserve their painted material values; suit colours remain freely repaintable. */
export const PERSON_PAINTS = {
  suit: { colour: "OXBLOOD" },
  tone: { colour: "CREAM" },
  accent: { colour: "GOLD" },
  leather: { colour: "WORN_LEATHER" },
  leather_dark: { colour: "SOLE_LEATHER" },
  brass: { colour: "POLISHED_BRASS" },
  copper: { colour: "BURNISHED_COPPER" },
  chrome: { colour: "POLISHED_CHROME" },
  bell: { colour: "SOOT_BRASS" },
  rubber: { colour: "RUBBER_GREY" },
  canvas: { colour: "UNDYED_CANVAS" },
  canvas_dark: { colour: "SHADOW_CANVAS" },
  white: { colour: "PALE_GREY" },
  dark: { colour: "RECESS_GREY" },
  visor: { colour: "MIDNIGHT" },
  glow: { colour: "LAMP_WARM" },
  graphite: { colour: "RUBBER_GREY" },
  tape: { colour: "PALE_GREY" },
  signal: { colour: "SIGNAL_VERMILION" },
} as const satisfies Readonly<Record<string, ModelChannel>>;
