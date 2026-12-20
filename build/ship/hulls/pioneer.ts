// The Pioneer (PIONEER, tier 3): long-legged and patient. A 24.7 m hull, a long beak of a nose and a long
// teardrop canopy, a glass garden dome on the crown amidships (what the chase camera looks down on), long straight
// wings low on the hull with chrome tip tanks, and a triple tail: a tailplane with an end fin at each tip and a tall
// dorsal fin between them over twin bells.
import type { Vec2 } from "../../core/types";
import type { HullDesign } from "../parts";
import { HULL_SOURCES } from "../catalog";

export const PIONEER: HullDesign = {
  id: "PIONEER",
  variants: HULL_SOURCES.PIONEER.variants,
  hull: [
    [-12.0, 0.8, -0.55, 0.95], [-10.8, 1.25, -0.92, 1.42], [-9.4, 1.66, -1.2, 1.8], [-8.0, 1.92, -1.38, 2.0],
    [-6.6, 2.04, -1.45, 2.08], [-1.0, 2.08, -1.47, 2.1], [2.8, 2.02, -1.44, 2.02], [4.5, 1.86, -1.34, 1.78],
    [6.3, 1.56, -1.14, 1.34], [8.1, 1.16, -0.88, 0.82], [9.6, 0.72, -0.58, 0.36], [10.6, 0.32, -0.34, 0.06],
  ],
  canopy: [[3.05, 0.5, 1.2, 1.98], [3.8, 1.1, 1.0, 2.44], [4.7, 1.22, 0.85, 2.5], [5.7, 1.06, 0.62, 2.16], [6.7, 0.66, 0.38, 1.58], [7.5, 0.22, 0.24, 1.12]],
  frame: { hoops: [3.85, 4.65, 5.45], low: 0.5, ridge: 1.3, high: 3.0, half: 2.4 },
  domes: [{
    stations: [[-4.45, 0.4, 1.75, 2.05], [-3.9, 1.05, 1.5, 2.66], [-2.75, 1.26, 1.4, 2.86], [-1.6, 1.05, 1.5, 2.66], [-1.05, 0.4, 1.75, 2.05]],
    hoops: [-3.6, -2.75, -1.9],
  }],
  bands: [[-10.3, -10.18], [-6.72, -6.6], [2.34, 2.46], [7.8, 7.9]],
  stripe: { back: -11.6, front: 2.6, point: 3.1, floor: 0.9 },
  flash: [-10.1, 10.2],
  crown: { lamp: 2.0, antenna: 0 },
  break: { y: -1.0, sweep: 3.0, rise: 0.11, spear: 0.05 },
  nose: { y: -0.14, profile: [[0, 10.45], [0.3, 10.45], [0.27, 10.8], [0.19, 11.2], [0.08, 11.55], [0, 11.65]] },
  // Paired tapered engine fairings grow out of the aft quarters, bridged by the tailplane; two distinct exhausts.
  bells: [],
  nacelles: [-1.15, 1.15].map(x => ({
    spinner: [[0, -7.85], [0.18, -7.95], [0.32, -8.2], [0, -8.2]] as Vec2[],
    pod: [[0, -8.05], [0.3, -8.05], [0.5, -8.55], [0.66, -9.3], [0.7, -10.1], [0.7, -11.5], [0.65, -12.0], [0.5, -12.35], [0, -12.35]] as Vec2[],
    band: [-10.65, -10.15] as const,
    rings: [[-9.4, -9.3], [-12.05, -11.95]] as const,
    bell: { at: [x, 0.05] as const, collar: [], throat: [0.41, -12.28] as Vec2, lip: [0.65, -13.25] as Vec2, wall: 0.05, glow: -12.44 },
  })),
  fins: [
    // The tall dorsal fin over the bells.
    { at: [0, 1.2], angle: 0, pod: false, chords: [{ r: 0.5, lead: -7.6, trail: -11.4, thick: 0.34 }, { r: 1.6, lead: -9.6, trail: -11.9, thick: 0.22 }, { r: 2.6, lead: -10.9, trail: -12.2, thick: 0.12 }] },
    // The tailplane, and an end fin at each of its tips.
    ...[-1, 1].flatMap(s => [
      { at: [0, 0.75] as const, angle: s * 90, pod: false, chords: [{ r: 0.6, lead: -9.0, trail: -11.6, thick: 0.26 }, { r: 3.3, lead: -10.6, trail: -11.9, thick: 0.12 }] },
      { at: [s * 3.3, -0.2] as const, angle: 0, pod: false, chords: [{ r: 0, lead: -10.3, trail: -11.95, thick: 0.14 }, { r: 1.0, lead: -10.55, trail: -11.95, thick: 0.13 }, { r: 2.0, lead: -11.1, trail: -12.05, thick: 0.08 }] },
    ]),
    // Chrome tip tanks on the wings.
    ...[-1, 1].map(s => ({ at: [s * 6.0, -0.22] as const, angle: s * 90, pod: true, chords: [{ r: 0, lead: -2.2, trail: -4.3, thick: 0.1 }, { r: 0.12, lead: -2.25, trail: -4.3, thick: 0.08 }] })),
  ],
  wing: [{ x: 1.9, y: -0.62, lead: 0.6, trail: -4.6, thick: 0.44 }, { x: 4.0, y: -0.42, lead: -1.1, trail: -4.45, thick: 0.28 }, { x: 6.0, y: -0.22, lead: -2.25, trail: -4.3, thick: 0.14 }],
  skids: { x: 1.15, y: [-1.5, -1.3], z: [-6.5, 5.0] },
  // Aft and over the dinette, starboard only: the hatch and the galley are opposite.
  windows: [
    { z: -5.4, y: 0.55, r: 0.3, side: 1 }, { z: -3.4, y: 0.55, r: 0.3 }, { z: -2.2, y: 0.55, r: 0.3 },
    { z: 0.6, y: 0.55, r: 0.3, side: 1 }, { z: 1.8, y: 0.55, r: 0.3, side: 1 }, { z: 3.0, y: 0.55, r: 0.3 },
  ],
  hatch: { z: [-5.9, -4.96], bottom: -0.83, head: 1.0 },
  span: [-3.0, 4.0],
  keel: [-14, 12.5],
  scale: 1.25,
  roundel: { z: 4.0, y: 0.2 },
};
