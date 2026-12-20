import { SHIP_KEEL, SHIP_SPAN, type HullDesign, type Station } from "../parts";
import { HULL_SOURCES } from "../catalog";

/** The hull's sections amidships (z −4.5 … 2.2). */
const CORE: readonly Station[] = [
  [-4.5, 1.72, -1.29, 1.78],
  [-2.5, 1.76, -1.3, 1.8],
  [0.5, 1.76, -1.3, 1.8],
  [2.2, 1.7, -1.27, 1.74],
];
/** The long teardrop canopy over the helm. */
export const TEARDROP: readonly Station[] = [
  [1.45, 0.45, 1.0, 1.7],
  [2.2, 1.0, 0.85, 2.12],
  [3.1, 1.12, 0.7, 2.18],
  [4.1, 0.98, 0.5, 1.86],
  [5.1, 0.6, 0.3, 1.32],
  [5.9, 0.2, 0.2, 0.92],
];

export const WAYFARER: HullDesign = {
  id: "WAYFARER",
  variants: HULL_SOURCES.WAYFARER.variants,
  hull: [
    [-7.4, 1.1, -0.7, 0.95], [-6.2, 1.45, -1.0, 1.35], ...CORE,
    [3.4, 1.62, -1.15, 1.45], [4.8, 1.4, -0.9, 0.95], [6.2, 1.05, -0.62, 0.55], [7.4, 0.6, -0.4, 0.22], [8.2, 0.25, -0.24, 0.02],
  ],
  canopy: TEARDROP,
  frame: { hoops: [2.45, 3.25, 4.0], low: 0.3, ridge: 1.0, high: 2.5, half: 2 },
  domes: [],
  bands: [[-6.2, -6.08], [-4.62, -4.5], [1.32, 1.44], [5.9, 6.0]],
  stripe: { back: -7.2, front: 0.6, point: 1.75, floor: 0.7 },
  flash: [-6.0, 7.8],
  crown: { lamp: 0.7, antenna: -1.2 },
  break: { y: -0.9, sweep: 1.5, rise: 0.11, spear: 0.05 },
  nose: { y: -0.12, profile: [[0, 8.05], [0.28, 8.05], [0.25, 8.35], [0.17, 8.7], [0.07, 8.98], [0, 9.05]] },
  bells: [{
    at: [0, 0.15], collar: [[0, -7.3], [1.0, -7.3], [1.04, -7.45], [0.94, -7.62], [0, -7.62]],
    throat: [0.52, -7.56], lip: [0.86, -8.3], wall: 0.05, glow: -7.7,
  }],
  nacelles: [-3.3, 3.3].map(x => ({
    spinner: [[0, -0.98], [0.2, -1.02], [0.34, -1.12], [0.44, -1.26], [0, -1.26]],
    pod: [[0, -1.2], [0.44, -1.2], [0.6, -1.38], [0.72, -1.62], [0.78, -1.92], [0.8, -2.3], [0.8, -5.9], [0.76, -6.3], [0.66, -6.65], [0.56, -6.85], [0, -6.85]],
    band: [-4.2, -3.7] as const,
    rings: [[-1.36, -1.26], [-6.22, -6.1]] as const,
    bell: { at: [x, -0.25] as const, collar: [], throat: [0.46, -6.78], lip: [0.72, -7.6], wall: 0.05, glow: -6.93 },
  })),
  fins: [
    { at: [0, 0.2], angle: 0, pod: false, chords: [{ r: 0.9, lead: -3.0, trail: -7.2, thick: 0.34 }, { r: 3.4, lead: -6.4, trail: -8.0, thick: 0.12 }] },
    ...[-1, 1].map(s => ({
      at: [s * 5.9, -0.02] as const, angle: s * 14, pod: true,
      chords: [{ r: 0, lead: -4.9, trail: -7.0, thick: 0.18 }, { r: 1.6, lead: -6.4, trail: -7.6, thick: 0.08 }],
    })),
  ],
  wing: [{ x: 1.3, y: -0.3, lead: 1.4, trail: -6.2, thick: 0.42 }, { x: 5.95, y: -0.02, lead: -4.85, trail: -7.0, thick: 0.16 }],
  windows: [-1.55, -0.35, 0.85].map(z => ({ z, y: 0.55, r: 0.3 })),
  hatch: { z: [-3.02, -2.08], bottom: -0.83, head: 1.0 },
  span: SHIP_SPAN,
  keel: SHIP_KEEL,
  scale: 1.2,
  roundel: { z: 2.25, y: 0.2 },
  heart: {
    slots: { x: [0.24, 0.66], z0: -4.4, count: 5, length: 0.24, pitch: 0.38, half: 0.8, floor: 1.2 },
    ports: { z: [-4.25, -3.7], y: 0.42, r: 0.13, bezel: 0.07 },
    stripe: { flank: [-0.62, -0.52], flankTo: 6.0, spine: [0.48, 0.64], crown: [-4.3, 1.3], crownFloor: 1.45, grow: 0.04 },
  },
};
