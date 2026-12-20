import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { hullBound, hullRayHit, hullReach, hullSupport } from "../../src/shared/enemy-hull";
import { axisAngle, type Quat, type Vec3 } from "../../src/shared/flight";

const CUTTER = CONTENT.spaceEnemies.PIRATE_CUTTER!.hull, AT: Vec3 = [100, -50, 20];
const LEVEL: Quat = [0, 0, 0, 1], YAWED = axisAngle([0, 1, 0], Math.PI / 2), ROLLED = axisAngle([0, 0, 1], Math.PI / 2);
const from = (offset: Vec3): Vec3 => [AT[0] + offset[0], AT[1] + offset[1], AT[2] + offset[2]];

test("a shot meets a long, flat hull at its deck from above and at its nose from ahead, as the hull is turned", () => {
  expect(hullReach(CUTTER, AT, LEVEL, from([0, 500, 0]))).toBeCloseTo(CUTTER[1], 6);
  expect(hullReach(CUTTER, AT, LEVEL, from([0, 0, 500]))).toBeCloseTo(CUTTER[2], 6);
  // Turned a quarter about its up, its flank faces where its nose did.
  expect(hullReach(CUTTER, AT, YAWED, from([0, 0, 500]))).toBeCloseTo(CUTTER[0], 6);
  expect(hullReach(CUTTER, AT, YAWED, from([500, 0, 0]))).toBeCloseTo(CUTTER[2], 6);
});

test("a hull's outline across the view follows its turn", () => {
  expect(hullSupport(CUTTER, LEVEL, [0, 1, 0])).toBeCloseTo(CUTTER[1], 6);
  // Rolled onto its side, it stands as tall as it was wide.
  expect(hullSupport(CUTTER, ROLLED, [0, 1, 0])).toBeCloseTo(CUTTER[0], 6);
});

test("a pointer ray picks the hull where it is drawn, not the empty sphere round it", () => {
  expect(hullRayHit(CUTTER, AT, LEVEL, from([0, 300, 0]), [0, -1, 0])).toBeCloseTo(300 - CUTTER[1], 6);
  // Skimming over the deck, well inside the sphere round the hull: a miss, unless the pointer's tolerance reaches it.
  const skim = from([-300, CUTTER[1] + 2, 0]), across: Vec3 = [1, 0, 0];
  expect(CUTTER[1] + 2).toBeLessThan(hullBound(CUTTER));
  expect(hullRayHit(CUTTER, AT, LEVEL, skim, across)).toBeNull();
  expect(hullRayHit(CUTTER, AT, LEVEL, skim, across, CUTTER[1] + 3)).not.toBeNull();
  expect(hullRayHit(CUTTER, AT, LEVEL, from([0, 300, 0]), [0, 1, 0])).toBeNull();
  expect(hullRayHit(CUTTER, AT, YAWED, AT, [0, -1, 0])).toBe(0);
});
