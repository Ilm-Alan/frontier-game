import { expect, test } from "bun:test";
import { emitterLights, Occluders } from "../../build/core/lights";
import { IDENTITY } from "../../build/core/mesh";
import { beamPattern } from "../../src/engine/lamp-beam";
import { FIXTURES, LUMEN, type FixtureKind } from "../../src/shared/fixtures";

/** A lamp's face: a 20 cm square in the floor's plane. */
const FACE = {
  positions: new Float32Array([-0.1, 0, -0.1, 0.1, 0, -0.1, 0.1, 0, 0.1, -0.1, 0, 0.1]),
  normals: new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
};
/** Its mounting: a ceiling two centimetres over it, so its light leaves downward. */
const CEILING = new Occluders(new Float32Array([-1, 0.02, -1, 1, 0.02, -1, 1, 0.02, 1, -1, 0.02, -1, 1, 0.02, 1, -1, 0.02, 1]));

/** A pattern's light over a cone's solid angle (the cone's own, to a constant). */
function across(cone: number, pattern: (c: number) => number): number {
  let sum = 0;
  for (let i = 0; i < 4000; i++) sum += pattern(1 - ((i + 0.5) / 4000) * (1 - cone)) / 4000;
  return sum;
}

test("a beam's focus gathers a lamp's light to its axis and never adds to it", () => {
  for (const kind of ["HIGH_BAY_SPOT", "BENCH_PENDANT", "READING_LAMP"] satisfies FixtureKind[]) {
    const beam = FIXTURES[kind].beam;
    const [light] = emitterLights(FACE, { kind }, IDENTITY, CEILING);
    expect(light!.normal[1]).toBe(-1);
    expect(light!.focus).toBe(beam.focus);
    const cone = light!.cone!, wrap = light!.wrap;
    // What the lamp's face sends through its cone, unfocused: its kind's lumens.
    const face = FIXTURES[kind].lumens * LUMEN * across(cone, c => Math.max(0, Math.min(1, (c + wrap) / (1 + wrap))) * beamPattern(c, cone, 0));
    expect(light!.power * across(cone, c => beamPattern(c, cone, beam.focus)) / face).toBeCloseTo(1, 3);
    // Brighter along the axis than the face alone, dimmer toward the rim.
    expect(light!.power).toBeGreaterThan(FIXTURES[kind].lumens * LUMEN);
    const rim = 1 - 0.6 * (1 - cone);
    expect(light!.power * beamPattern(rim, cone, beam.focus)).toBeLessThan(FIXTURES[kind].lumens * LUMEN * beamPattern(rim, cone, 0));
  }
});

test("a beam is whole along its axis, gone at its rim and even without a focus", () => {
  const cone = Math.cos((30 * Math.PI) / 180);
  expect(beamPattern(1, cone, 0.5)).toBe(1);
  expect(beamPattern(cone, cone, 0.5)).toBe(0);
  expect(beamPattern(Math.cos((10 * Math.PI) / 180), cone, 0)).toBe(1);
  expect(beamPattern(Math.cos((10 * Math.PI) / 180), cone, 1)).toBeLessThan(1);
});
