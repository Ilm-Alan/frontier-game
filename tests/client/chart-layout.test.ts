import { describe, expect, test } from "bun:test";
import { add, dot, scale, type Vec3 } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import {
  CHART_MAX_ZOOM,
  CHART_SIZE,
  clampChartProjection,
  projectPoint,
  SOL_CHART,
  stopTip,
  type ChartProjection,
} from "../../src/client/space/chart";
import { CHART_PLACEMENTS } from "../../src/client/space/chart-placements";

const overview = (): ChartProjection => ({
  center: [100, 200, 300], east: [1, 0, 0], north: [0, 0, -1], normal: [0, 1, 0], metresPerUnit: 10,
});

test("every star-map stop has a placement in its region's composition", () => {
  const structures = new Set(SOL.structures.map(structure => structure.id));
  const missing = [...SOL_CHART.stops.values()]
    .filter(stop => !structures.has(stop.id) && !Object.hasOwn(CHART_PLACEMENTS[stop.region] ?? {}, stop.id))
    .map(stop => `${stop.region}/${stop.id} (client/space/chart-placements.ts)`);
  expect(missing).toEqual([]);
});

test("stop tips show a range for multi-level worlds and places and a single level otherwise", () => {
  expect(stopTip(SOL_CHART.stops.get("LUNA")!, { known: true, metres: 0 }).lines[0]!.text).toBe("Levels 4–9");
  expect(stopTip(SOL_CHART.stops.get("TYCHO_BELT")!, { known: true, metres: 0 }).lines[0]!.text).toBe("Levels 5–7");
  expect(stopTip(SOL_CHART.stops.get("RIM_WRECKAGE")!, { known: true, metres: 0 }).lines[0]!.text).toBe("Levels 7–8");
  expect(stopTip(SOL_CHART.stops.get("OUTER_GIANTS_BERTH")!, { known: true, metres: 0 }).lines[0]!.text).toBe("Level 9");
});

describe("chart viewport bounds", () => {
  test("clamps zoom and both planar pan axes while preserving depth and axes", () => {
    const fit = overview(), projection = { ...fit, center: [100_000, 207, -100_000] as Vec3, metresPerUnit: fit.metresPerUnit / (CHART_MAX_ZOOM * 2) };
    const center = projection.center;
    clampChartProjection(projection, fit);
    expect(fit.metresPerUnit / projection.metresPerUnit).toBe(CHART_MAX_ZOOM);
    expect(projection.center).toBe(center);
    const delta = add(projection.center, scale(fit.center, -1));
    expect(dot(delta, fit.east)).toBeCloseTo((fit.metresPerUnit - projection.metresPerUnit) * CHART_SIZE.width / 2, 8);
    expect(dot(delta, fit.north)).toBeCloseTo((fit.metresPerUnit - projection.metresPerUnit) * CHART_SIZE.height / 2, 8);
    expect(dot(delta, fit.normal)).toBe(7);
    expect(projection.east).toBe(fit.east);
    expect(projection.north).toBe(fit.north);
    expect(projection.normal).toBe(fit.normal);
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const corner = add(add(projection.center, scale(projection.east, x * CHART_SIZE.width * projection.metresPerUnit / 2)),
        scale(projection.north, y * CHART_SIZE.height * projection.metresPerUnit / 2));
      const at = projectPoint(fit, corner);
      expect(at[0]).toBeGreaterThanOrEqual(0);
      expect(at[0]).toBeLessThanOrEqual(CHART_SIZE.width);
      expect(at[1]).toBeGreaterThanOrEqual(0);
      expect(at[1]).toBeLessThanOrEqual(CHART_SIZE.height);
    }
  });

});

