import { expect, test } from "bun:test";
import { modelRotation, shellPanels } from "../../src/shared/collision-shapes";
import { add, contact, flightPathEntry, rotate, sub, type Vec3 } from "../../src/shared/flight";

test("coarse tilted shell walls stop radial crossings around every facet while leaving the bore and both ends open", () => {
  const center: Vec3 = [40, -17, 63], orientation = modelRotation([23, -18, 37]);
  const panels = shellPanels({ center, orientation, height: 40, bottom: 12, top: 10, thickness: 1.5 });
  const at = (point: Vec3) => add(center, rotate(orientation, point));
  const boreStart = at([0, 0, -30]), boreEnd = at([0, 0, 30]);
  expect(panels.some(panel => flightPathEntry(boreStart, sub(boreEnd, boreStart), 3.1, 1, panel) !== null)).toBe(false);
  for (let i = 0; i < 48; i++) {
    const angle = i * Math.PI / 24;
    for (const z of [-18, 0, 18]) {
      const from = at([16 * Math.cos(angle), 16 * Math.sin(angle), z]), to = at([0, 0, z]);
      expect(panels.some(panel => flightPathEntry(from, sub(to, from), 0.3, 1, panel) !== null), `wall at ${angle}, ${z}`).toBe(true);
      expect(panels.some(panel => contact(to, 3.1, panel)), `bore at ${angle}, ${z}`).toBe(false);
    }
  }
});
