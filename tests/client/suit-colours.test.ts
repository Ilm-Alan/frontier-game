import { expect, test } from "bun:test";
import { hslOf, isSuitColours, randomColours } from "../../src/shared/suit";

test("a random scheme is always a valid set with dark glass and bright lights", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 300; k++) {
    const colours = randomColours(random);
    expect(isSuitColours(colours)).toBe(true);
    expect(hslOf(colours.visor)[2]).toBeLessThanOrEqual(0.14);
    expect(hslOf(colours.lights)[2]).toBeGreaterThanOrEqual(0.6);
    expect(colours.crest).not.toBe(colours.body);
  }
});
