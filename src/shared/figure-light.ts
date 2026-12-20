// The figures' staging lights: in a room or a cabin every person and machine takes, over the
// place's own light, a key and a rim from two catalogue lamps that travel with the camera, as a stage follows its
// players, so a figure reads before the deck and wall behind it from any view. They light figures alone and cast no
// shadow; a body fading (world.ts Instance.cover) keeps its cover's square of them, so one the eye closes on gives way
// without glowing; open space, the helm and the creation portrait (lit by its own studio lamps) take none.
import { FIXTURES, LAMP_COLORS, LUMEN, type FixtureKind } from "./fixtures";
import { linearColor } from "./look";

type Vec3 = [number, number, number];

/**
 * Each lamp: its catalogue kind, how far from the figure it stands (metres: its light there is its lumens over that
 * distance squared) and the way to it from the figure in the camera's axes (x to the view's right, y up, z back toward
 * the eye), a unit vector.
 * - `key`: off the camera's left shoulder and above, a broad soft source: its light wraps `wrap` past the figure's
 *   terminator, and its highlight on lacquer is no tighter than `gloss` (a roughness).
 * - `rim`: behind the figure, above and to the right, opposite the key. It shows where the figure turns from the eye
 *   (1 − N·V to the `edge`), `wrap` past its own terminator, off the paint and, `sheen` of white, off any finish, so a
 *   dark suit's outline lifts off a dark wall as a pale one's does.
 */
export const FIGURE_LIGHT = {
  key: { kind: "FIGURE_KEY" satisfies FixtureKind, distance: 4, toward: unit([-0.5, 0.62, 0.6]), wrap: 0.3, gloss: 0.35 },
  rim: { kind: "FIGURE_RIM" satisfies FixtureKind, distance: 3, toward: unit([0.45, 0.5, -0.74]), wrap: 0.4, edge: 2.5, sheen: 0.2 },
} as const;

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** A staging lamp's light on a figure facing it: its colour, linear, at its lumens over its distance squared (scene light). */
export function figureIrradiance(which: keyof typeof FIGURE_LIGHT): Vec3 {
  const { kind, distance } = FIGURE_LIGHT[which], fixture = FIXTURES[kind];
  const strength = (fixture.lumens * LUMEN) / (distance * distance);
  return linearColor(LAMP_COLORS[fixture.color]).map(c => c * strength) as Vec3;
}

/** The way to staging lamp `which` in the world, from the camera's world axes (`right`, `up`, and `back` toward the eye). */
export function figureToward(which: keyof typeof FIGURE_LIGHT, right: ArrayLike<number>, up: ArrayLike<number>, back: ArrayLike<number>): Vec3 {
  const [x, y, z] = FIGURE_LIGHT[which].toward;
  return [0, 1, 2].map(k => right[k]! * x + up[k]! * y + back[k]! * z) as Vec3;
}
