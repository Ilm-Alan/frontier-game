// The Pathfinder (PATHFINDER, tier 4): a streamliner off a travel poster, the ship you saved for. A 31 m hull, 4 m deep,
// a long glazed bridge over the nose, chrome speed whiskers fanning back from it, picture windows down the lounge, twin
// tail fins raised and canted out like a pathfinder's wings, and inverted-gull wings (down from the belly to a nacelle at
// each knee, up to a chrome-capped tip): from astern a V of fins over a W of wings and three glows.
import type { Vec2 } from "../../core/types";
import type { HullDesign } from "../parts";
import { HULL_SOURCES } from "../catalog";

/** Each wing's nacelle, at the gull wing's knee. */
const nacelle = (x: number) => ({
  spinner: [[0, 0.4], [0.18, 0.36], [0.32, 0.25], [0.42, 0.08], [0, 0.08]] as Vec2[],
  pod: [[0, 0.14], [0.42, 0.14], [0.56, -0.08], [0.66, -0.38], [0.71, -0.78], [0.72, -1.2], [0.72, -6.0], [0.69, -6.45], [0.6, -6.85], [0.5, -7.1], [0, -7.1]] as Vec2[],
  band: [-3.4, -2.8] as const,
  rings: [[0.0, 0.1], [-6.45, -6.33]] as const,
  bell: { at: [x, -1.45] as const, collar: [], throat: [0.42, -7.02] as Vec2, lip: [0.7, -7.95] as Vec2, wall: 0.05, glow: -7.18 },
});

export const PATHFINDER: HullDesign = {
  id: "PATHFINDER",
  variants: HULL_SOURCES.PATHFINDER.variants,
  hull: [
    [-15.0, 0.85, -0.6, 1.0], [-13.6, 1.45, -1.05, 1.6], [-11.8, 2.05, -1.42, 2.15], [-10.0, 2.4, -1.58, 2.4],
    [-8.4, 2.53, -1.62, 2.45], [-1.0, 2.56, -1.63, 2.46], [3.8, 2.5, -1.6, 2.4], [5.8, 2.32, -1.5, 2.16],
    [7.8, 2.0, -1.3, 1.76], [9.8, 1.56, -1.04, 1.22], [11.6, 1.04, -0.72, 0.62], [13.0, 0.52, -0.42, 0.18], [13.8, 0.2, -0.26, 0.0],
  ],
  canopy: [[5.4, 0.6, 1.9, 2.5], [6.3, 1.35, 1.7, 3.0], [7.4, 1.5, 1.45, 3.05], [8.5, 1.3, 1.1, 2.62], [9.6, 0.85, 0.7, 1.9], [10.5, 0.3, 0.4, 1.3]],
  frame: { hoops: [6.4, 7.3, 8.2, 9.1], low: 0.7, ridge: 1.7, high: 3.5, half: 2.6 },
  domes: [],
  bands: [[-13.1, -12.98], [-8.52, -8.4], [3.6, 3.72], [10.6, 10.7]],
  stripe: { back: -14.6, front: 4.8, point: 5.4, floor: 1.2 },
  flash: [-12.9, 13.4],
  crown: { lamp: 4.3, antenna: 2.0 },
  break: { y: -1.05, sweep: 5.0, rise: 0.1, spear: 0.06 },
  nose: { y: -0.2, profile: [[0, 13.7], [0.3, 13.7], [0.27, 14.1], [0.19, 14.55], [0.08, 14.95], [0, 15.05]] },
  bells: [{
    at: [0, 0.3], collar: [[0, -14.7], [1.05, -14.7], [1.1, -14.9], [1.0, -15.15], [0, -15.15]],
    throat: [0.6, -15.08], lip: [1.1, -16.4], wall: 0.06, glow: -15.25,
  }],
  nacelles: [nacelle(-4.3), nacelle(4.3)],
  fins: [
    // Twin tail fins raised and canted out like a pathfinder's wings, swept back, a chrome bullet on each tip.
    ...[-1, 1].map(s => ({
      at: [s * 0.85, 1.95] as const, angle: s * 32, pod: true,
      chords: [
        { r: 0.2, lead: -7.0, trail: -12.9, thick: 0.4 }, { r: 1.7, lead: -9.4, trail: -13.9, thick: 0.28 },
        { r: 3.0, lead: -11.7, trail: -14.6, thick: 0.17 }, { r: 3.8, lead: -13.0, trail: -14.9, thick: 0.1 },
      ],
    })),
    // A chrome bullet capping each wing tip.
    ...[-1, 1].map(s => ({ at: [s * 8.0, 0.1] as const, angle: s * 90, pod: true, chords: [{ r: 0, lead: -4.65, trail: -7.1, thick: 0.1 }, { r: 0.01, lead: -4.65, trail: -7.1, thick: 0.1 }] })),
  ],
  // Inverted gull: down from the belly to the knee (the nacelle), then up to a chrome-capped tip.
  wing: [
    { x: 2.2, y: -0.95, lead: 1.8, trail: -7.1, thick: 0.54 },
    { x: 4.3, y: -1.45, lead: -0.3, trail: -7.0, thick: 0.42 },
    { x: 8.0, y: 0.1, lead: -4.7, trail: -7.1, thick: 0.16 },
  ],
  skids: { x: 1.4, y: [-1.68, -1.46], z: [-8.0, 6.5] },
  windows: [
    { z: -7.5, y: 0.6, r: 0.3, side: 1 }, { z: -6.2, y: 0.6, r: 0.3, side: 1 },
    { z: -4.4, y: 0.6, r: 0.3 }, { z: -2.6, y: 0.6, r: 0.3 },
    // The lounge's picture windows, over the sofa.
    { z: 0.0, y: 0.75, r: 0.38, run: 0.8, side: 1 }, { z: 2.0, y: 0.75, r: 0.38, run: 0.8, side: 1 },
    { z: 4.6, y: 0.6, r: 0.3 },
  ],
  hatch: { z: [-7.3, -6.36], bottom: -0.83, head: 1.0 },
  span: [-3.2, 6.0],
  keel: [-17.5, 15.5],
  scale: 1.2,
  whiskers: { z: [8.6, 12.8], y: [0.45, 0.2, -0.05], stagger: 0.45 },
  roundel: { z: 6.4, y: 0.1 },
};
