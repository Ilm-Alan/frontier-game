import { SHIP_SPAN, type Chord, type HullDesign } from "../parts";
import { HULL_SOURCES } from "../catalog";
import { TEARDROP } from "./wayfarer";

/**
 * The sabre fin, root to tip: the leading edge sweeping harder toward the tip, the trailing edge reaching back past the
 * bell's lip.
 */
const SABRE: readonly Chord[] = [0, 0.25, 0.5, 0.75, 1].map(t => ({
  r: 0.6 + 3.9 * t, lead: -4.4 - 5.2 * t ** 1.4, trail: -8.6 - 2.7 * t ** 0.8, thick: 0.42 - 0.34 * t,
}));

export const VOYAGER: HullDesign = {
  id: "VOYAGER",
  variants: HULL_SOURCES.VOYAGER.variants,
  hull: [
    [-8.7, 0.92, -0.76, 1.18], [-7.7, 1.28, -1.05, 1.49], [-6.5, 1.56, -1.23, 1.71], [-5.2, 1.72, -1.29, 1.78],
    [-2.5, 1.76, -1.3, 1.8], [0.5, 1.76, -1.3, 1.8], [2.2, 1.7, -1.27, 1.74],
    [3.4, 1.58, -1.19, 1.55], [4.6, 1.38, -1.06, 1.33], [5.8, 1.08, -0.86, 1.0], [6.9, 0.74, -0.62, 0.64],
    [7.8, 0.42, -0.41, 0.33], [8.4, 0.2, -0.26, 0.13],
  ],
  canopy: TEARDROP,
  frame: { hoops: [2.45, 3.25, 4.0], low: 0.3, ridge: 1.0, high: 2.5, half: 2 },
  domes: [],
  bands: [[-7.4, -7.28], [-5.32, -5.2], [1.32, 1.44], [6.3, 6.4]],
  stripe: { back: -8.5, front: 0.6, point: 1.75, floor: 0.7, gap: 0.15 },
  flash: [-7.2, 8.0],
  crown: { lamp: 0.7, antenna: -1.2 },
  break: { y: -0.9, sweep: 1.5, rise: 0.11, spear: 0.05 },
  nose: { y: -0.03, profile: [[0, 8.3], [0.28, 8.3], [0.26, 8.65], [0.2, 9.1], [0.12, 9.55], [0.05, 9.9], [0, 10.0]] },
  bells: [{
    at: [0, 0.35], collar: [[0, -8.55], [0.96, -8.55], [1.0, -8.7], [0.92, -8.92], [0, -8.92]],
    throat: [0.56, -8.86], lip: [1.1, -10.2], wall: 0.06, glow: -9.0,
  }],
  nacelles: [],
  fins: [50, -50, 130, -130].map(angle => ({ at: [0, 0.35] as const, angle, pod: false, chords: SABRE })),
  wing: [],
  skids: { x: 0.95, y: [-1.3, -1.1], z: [-4.9, 3.7] },
  // The aft porthole is starboard only: the hatch is opposite it.
  windows: [{ z: -3.3, y: 0.55, r: 0.3, side: 1 }, ...[-1.95, -0.65, 0.7].map(z => ({ z, y: 0.55, r: 0.3 }))],
  hatch: { z: [-3.72, -2.78], bottom: -0.83, head: 1.0 },
  span: SHIP_SPAN,
  keel: [-11.5, 10.5],
  scale: 1.15,
  roundel: { z: 2.25, y: 0.2 },
};
