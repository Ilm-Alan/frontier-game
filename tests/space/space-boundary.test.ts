import { expect, test } from "bun:test";
import { boundaryDistance, crossesBoundary, withinBoundary } from "../../src/shared/space-boundary";

// One target surface must produce the same displayed gap and interaction decision at system-scale coordinates.
test("surface reach includes its boundary, clamps interior distance, and does not use centre distance", () => {
  const centre = [4_200_000, -300_000, 900_000];
  const surface = [4_200_080, -300_000, 900_000];
  const edge = [4_201_080, -300_000, 900_000];
  expect(boundaryDistance(surface, centre, 80)).toBe(0);
  expect(boundaryDistance(centre, centre, 80)).toBe(0);
  expect(boundaryDistance(edge, centre, 80)).toBe(1000);
  expect(withinBoundary(edge, centre, 80, 1000)).toBe(true);
  expect(withinBoundary([edge[0]! + 0.01, edge[1]!, edge[2]!], centre, 80, 1000)).toBe(false);
  expect(withinBoundary(edge, centre, 0, 1000)).toBe(false);
});

test("swept reach catches tangency and fly-throughs without extending the segment past either endpoint", () => {
  const centre = [0, 0, 0];
  expect(crossesBoundary([-100, 30, 0], [100, 30, 0], centre, 10, 20)).toBe(true);
  expect(crossesBoundary([-100, 30.01, 0], [100, 30.01, 0], centre, 10, 20)).toBe(false);
  expect(crossesBoundary([-100, 0, 0], [100, 0, 0], centre, 10, 0)).toBe(true);
  expect(crossesBoundary([31, 0, 0], [100, 0, 0], centre, 10, 20)).toBe(false);
  expect(crossesBoundary([-100, 0, 0], [-31, 0, 0], centre, 10, 20)).toBe(false);
});

test("stationary point-anchor sweeps use the same inclusive reach as direct interactions", () => {
  const centre = [1_800_000, 0, 0], at = [1_800_000, 100, 0], beyond = [1_800_000, 100.01, 0];
  expect(boundaryDistance(at, centre, 0)).toBe(100);
  expect(withinBoundary(at, centre, 0, 100)).toBe(true);
  expect(crossesBoundary(at, at, centre, 0, 100)).toBe(true);
  expect(crossesBoundary(beyond, beyond, centre, 0, 100)).toBe(false);
});
