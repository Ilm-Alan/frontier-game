import { expect, test } from "bun:test";
import type { Camera, Lighting } from "../../src/engine/lighting";
import { adaptSkyExposure, SkyEye } from "../../src/engine/sky-exposure";
import type { SkyBody, SkyView } from "../../src/engine/space";

const camera: Camera = { eye: [0, 0, 0], target: [0, 0, 1], up: [0, 1, 0], fovY: 1, near: 0.1 };
const sky = (sun: [number, number, number], ...bodies: SkyBody[]): SkyView =>
  ({ sunDirection: sun, sunAngularRadius: 0.0047, behindSun: 0, bodies, axes: { x: [1, 0, 0], y: [0, 1, 0] } });
/** A body straight ahead at 10 of `radius`, lit from `toSun` (from its centre). */
const body = (radius: number, toSun: [number, number, number]): SkyBody =>
  ({ kind: "EARTH", center: [0, 0, 10], radius, north: [0, 1, 0], prime: [1, 0, 0], toSun });
const BEHIND: [number, number, number] = [0, 0, -1];

test("steps of any size reach the same level: the frame rate never changes the eye", () => {
  let fine = 1;
  for (let frame = 0; frame < 120; frame++) fine = adaptSkyExposure(fine, 0.3, 1 / 60);
  expect(fine).toBeCloseTo(adaptSkyExposure(1, 0.3, 2), 12);
});

const space = (view: SkyView) => ({ sky: view, adaptation: { masses: [] } }) as unknown as Lighting;
const bright = sky(BEHIND, body(9, [0, 0, -1])), dark = sky(BEHIND);

test("a cut, or a clock that runs backward, takes the view's own light", () => {
  const eye = new SkyEye();
  eye.see(space(bright), camera, 16 / 9, 1000);
  eye.cut();
  expect(eye.see(space(dark), camera, 16 / 9, 1001).gain).toBe(1);
  eye.see(space(bright), camera, 16 / 9, 2000);
  expect(eye.see(space(dark), camera, 16 / 9, 0).gain).toBe(1);
});

