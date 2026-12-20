// The painted pictures on ships' screens. A painting is one image-tool picture
// in assets/paintings (`artName("screen", id)`, at the size the image tool gave it), shipped by build/client/raster.ts. A
// picture is what a screen shows of a painting: all of it, or one of its panels (a painting of several small readouts
// serves a console's row of small screens, one panel each), cropped to fill the screen about its middle; with what code
// draws over it, placed here in the painting's own pixels: the exact marks (a course) and what moves (a scope's sweep).
// A style names the picture each screen role shows (build/ship/interiors/styles.ts `pictures`).

/** A point on a painting, in its source pixels (x right, y down). */
export type PicturePoint = readonly [x: number, y: number];
/** A share of a painting: its left, top, right and bottom as fractions of its width and height. */
export type PictureRegion = readonly [x0: number, y0: number, x1: number, y1: number];

/** Every painting by id: its source's size in pixels. */
export const SCREEN_PAINTINGS = {
  FRONTIER_SENSORS_A: [1619, 971], FRONTIER_SENSORS_B: [1672, 941], FRONTIER_SENSORS_C: [1619, 971],
  FRONTIER_SENSORS_DESK_A: [1448, 1086], FRONTIER_SENSORS_DESK_B: [1254, 1254], FRONTIER_SENSORS_DESK_C: [1268, 1241],
  FRONTIER_REACTOR_A: [1774, 887], FRONTIER_REACTOR_B: [1619, 971], FRONTIER_REACTOR_C: [1672, 941],
  FRONTIER_REACTOR_DESK_A: [1536, 1024], FRONTIER_REACTOR_DESK_B: [1448, 1086], FRONTIER_REACTOR_DESK_C: [1448, 1086],
  FRONTIER_NAV_A: [1536, 1024], FRONTIER_NAV_B: [1536, 1024], FRONTIER_NAV_C: [1536, 1024],
  FRONTIER_HELM_DESK_A: [1448, 1086], FRONTIER_HELM_DESK_B: [1536, 1024], FRONTIER_HELM_DESK_C: [1448, 1086],
  FRONTIER_CHART_A: [1254, 1254], FRONTIER_CHART_B: [1254, 1254], FRONTIER_CHART_C: [1254, 1254],
  FRONTIER_VIEW_A: [1536, 1024], FLEET_VIEW_A: [1536, 1024],
} as const satisfies Record<string, readonly [width: number, height: number]>;
export type ScreenPaintingId = keyof typeof SCREEN_PAINTINGS;

export interface ScreenPicture {
  painting: ScreenPaintingId;
  /** The painting's panels, one to each screen of a row (a console's `k`th screen of this picture shows panel `k`). */
  panels?: readonly PictureRegion[];
  /** Its glow against the other pictures' (1), so a bright painting sits as low as the rest. */
  light?: number;
  /** The painting's glass level (sRGB, 0–1) drawn as black, the rest stretched over it: a washed ground made dark glass. */
  black?: number;
  /**
   * A scope's sweep: the beam turning clockwise about `at` within `radius` once every `seconds`, its afterglow
   * trailing it (client view/screens.ts).
   */
  sweep?: { at: PicturePoint; radius: number; seconds: number };
  /** The course plotted on a chart: a dashed arc from `from` bowed toward `via` (a quadratic's control) to `to`. */
  course?: { from: PicturePoint; via: PicturePoint; to: PicturePoint };
}

/** A painting's quarters, for a 2 × 2 painting of small readouts: top left, top right, bottom left, bottom right. */
const QUARTER: readonly PictureRegion[] = [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
const quarters = (...k: number[]) => k.map(i => QUARTER[i]!);

export const SCREEN_PICTURES: Readonly<Record<string, ScreenPicture>> = {
  // A scope beside a signal trace and its bars; a scope between a signal meter and a tuning dial; a scope beside a band of waveforms.
  FRONTIER_SENSORS_A: { painting: "FRONTIER_SENSORS_A", sweep: { at: [445.5, 453], radius: 326, seconds: 6 } },
  FRONTIER_SENSORS_B: { painting: "FRONTIER_SENSORS_B", sweep: { at: [836, 446.5], radius: 321, seconds: 6 } },
  FRONTIER_SENSORS_C: { painting: "FRONTIER_SENSORS_C", sweep: { at: [1189.5, 466.5], radius: 340, seconds: 6 } },
  // A signal dial, a Lissajous figure, level bars; a pulse scope, a tuning dial, a direction finder; a compass, a trace, level bars.
  FRONTIER_SENSORS_DESK_A: { painting: "FRONTIER_SENSORS_DESK_A", panels: quarters(0, 2, 3) },
  FRONTIER_SENSORS_DESK_B: { painting: "FRONTIER_SENSORS_DESK_B", panels: quarters(0, 1, 2) },
  FRONTIER_SENSORS_DESK_C: { painting: "FRONTIER_SENSORS_DESK_C", panels: quarters(0, 1, 3) },
  // The core, its heat exchangers and the three engines; an atom in its containment between coolant tanks; the engine room in the hull.
  FRONTIER_REACTOR_A: { painting: "FRONTIER_REACTOR_A", light: 0.45 },
  FRONTIER_REACTOR_B: { painting: "FRONTIER_REACTOR_B", light: 0.45 },
  FRONTIER_REACTOR_C: { painting: "FRONTIER_REACTOR_C", light: 0.45 },
  // A temperature dial, the coolant loop, gauge bars; a pressure dial, the core, three gauges; a gauge, level bars, the fuel grid.
  FRONTIER_REACTOR_DESK_A: { painting: "FRONTIER_REACTOR_DESK_A", panels: quarters(0, 2, 1) },
  FRONTIER_REACTOR_DESK_B: { painting: "FRONTIER_REACTOR_DESK_B", panels: quarters(0, 2, 3) },
  FRONTIER_REACTOR_DESK_C: { painting: "FRONTIER_REACTOR_DESK_C", panels: quarters(0, 1, 3) },
  // Sol from above on a polar grid; on a plotting board; in perspective with a red Mars. The course: the third planet out to the fourth.
  FRONTIER_NAV_A: { painting: "FRONTIER_NAV_A", light: 0.65, black: 0.14, course: { from: [954, 304], via: [1124, 457], to: [1044, 680] } },
  FRONTIER_NAV_B: { painting: "FRONTIER_NAV_B", light: 0.65, black: 0.14, course: { from: [873, 563], via: [1150, 420], to: [1040, 222] } },
  FRONTIER_NAV_C: { painting: "FRONTIER_NAV_C", light: 0.65, black: 0.14, course: { from: [960, 345], via: [1140, 470], to: [1018, 598] } },
  // The helm's side screens, from the pilot's left: a heading tape, the attitude ball, thrust bars; a compass, the attitude ball, engine gauges; a heading arc, a reticle, bar gauges.
  FRONTIER_HELM_DESK_A: { painting: "FRONTIER_HELM_DESK_A", panels: quarters(0, 1, 2) },
  FRONTIER_HELM_DESK_B: { painting: "FRONTIER_HELM_DESK_B", panels: quarters(0, 1, 2) },
  FRONTIER_HELM_DESK_C: { painting: "FRONTIER_HELM_DESK_C", panels: quarters(0, 1, 2) },
  // The night sky's constellations on a reticle; a network of nearby stars between two nebulae; a planisphere.
  FRONTIER_CHART_A: { painting: "FRONTIER_CHART_A" },
  FRONTIER_CHART_B: { painting: "FRONTIER_CHART_B" },
  FRONTIER_CHART_C: { painting: "FRONTIER_CHART_C" },
  // The picture a wall viewscreen shows: Earth's limb with the Moon and a station; a ringed gas giant in a nebula.
  FRONTIER_VIEW_A: { painting: "FRONTIER_VIEW_A" },
  FLEET_VIEW_A: { painting: "FLEET_VIEW_A" },
};

/**
 * The layers of the screens sheet the renderers keep for painted pictures (engine `screens`): one page a picture, which
 * every screen showing it reads its own window of, and the sweep's. However many pieces a cabin holds, it shows no
 * more pictures than there are.
 */
export const SCREEN_SHEET_LAYERS = Object.keys(SCREEN_PICTURES).length + 1;
