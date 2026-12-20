import { expect, test } from "bun:test";
import { CABIN_SUN, cabinSun } from "../../src/client/view/sky";

const DEGREES = Math.PI / 180;
/** The way to a sun `elevation` degrees off the deck (under it when negative), on a bearing off the bow. */
const toSun = (elevation: number, bearing = 0.7): [number, number, number] =>
  [Math.sin(bearing) * Math.cos(elevation * DEGREES), Math.sin(elevation * DEGREES), Math.cos(bearing) * Math.cos(elevation * DEGREES)];

test("a cabin's sun never lies flatter than its least angle, so no shadow runs past about twice its caster's height", () => {
  const out: [number, number, number] = [0, 0, 0];
  for (const elevation of [-80, -40, -10, -1, 1, 5, 20, 40, 80]) {
    cabinSun(toSun(elevation), out);
    const lit = Math.asin(out[1]) / DEGREES;
    expect(Math.hypot(...out)).toBeCloseTo(1, 9);
    // It keeps its bearing and its side of the deck; only its height over the deck changes.
    expect(Math.atan2(out[0], out[2])).toBeCloseTo(0.7, 9);
    expect(Math.sign(lit)).toBe(Math.sign(elevation));
    expect(Math.abs(lit)).toBeCloseTo(Math.max(Math.abs(elevation), CABIN_SUN.least), 9);
    expect(1 / Math.tan(Math.abs(lit) * DEGREES)).toBeLessThan(2.2);
  }
});

test("a cabin's sun keeps all its light until it is nearly level, and crosses the deck's plane dark", () => {
  const out: [number, number, number] = [0, 0, 0];
  expect(cabinSun(toSun(40), out)).toBe(1);
  expect(cabinSun(toSun(CABIN_SUN.graze), out)).toBeCloseTo(1, 9);
  expect(cabinSun(toSun(-CABIN_SUN.graze), out)).toBeCloseTo(1, 9);
  const grazing = cabinSun(toSun(CABIN_SUN.graze / 2), out);
  expect(grazing).toBeGreaterThan(0);
  expect(grazing).toBeLessThan(1);
  expect(cabinSun(toSun(0), out)).toBe(0);
});
