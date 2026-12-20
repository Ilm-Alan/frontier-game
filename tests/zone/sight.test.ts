import { expect, test } from "bun:test";
import { BoxIndex } from "../../src/shared/collision";
import type { Vec3 } from "../../src/shared/protocol";
import { createSight, type ZoneSpace } from "../../src/server/zone/sight";

const spaces = (): ZoneSpace[] => [
  { floor: { minX: -6, maxX: -2, minZ: -2, maxZ: 2, y: 0 } },
  { floor: { minX: 2, maxX: 6, minZ: -2, maxZ: 2, y: 0 } },
];
const wall = { id: "wall", kind: "WALL" as const, center: [0, 2, 0] as Vec3, size: [1, 4, 20] as Vec3 };

test("different collision sets never reuse visibility, in either creation order", () => {
  for (const blockedFirst of [false, true]) {
    const open = new BoxIndex([]), blocked = new BoxIndex([wall]);
    for (const index of blockedFirst ? [blocked, open] : [open, blocked])
      expect(createSight(spaces(), index).sight.sees(0, 1)).toBe(index === open);
    expect(createSight(spaces(), open).sight.sees(1, 0)).toBe(true);
    expect(createSight(spaces(), blocked).sight.sees(1, 0)).toBe(false);
  }
});

test("changed floor geometry does not reuse a blocked table on the same collision index", () => {
  const index = new BoxIndex([wall]);
  expect(createSight(spaces(), index).sight.sees(0, 1)).toBe(false);
  const touching = spaces();
  touching[1] = { floor: { minX: -1, maxX: 3, minZ: -2, maxZ: 2, y: 0 } };
  expect(createSight(touching, index).sight.sees(0, 1)).toBe(true);
  expect(createSight(spaces(), index).sight.sees(0, 1)).toBe(false);
});

test("opening samples belong to the layout geometry, not just its floor rectangles", () => {
  const along = 0.314159, gap = 0.00001;
  const low = along - gap, high = along + gap;
  const index = new BoxIndex([
    { ...wall, id: "lower", center: [0, 2, (low - 20) / 2], size: [0.001, 4, low + 20] },
    { ...wall, id: "upper", center: [0, 2, (20 + high) / 2], size: [0.001, 4, 20 - high] },
  ]);
  expect(createSight(spaces(), index).sight.sees(0, 1)).toBe(false);
  const withOpenings = spaces().map(space => ({
    ...space,
    walls: {
      north: { kind: "solid" as const, openings: [], windows: [] },
      south: { kind: "solid" as const, openings: [], windows: [] },
      west: { kind: "solid" as const, openings: [], windows: [] },
      east: { kind: "solid" as const, openings: [{ along, width: 1, height: 3, to: "ARRIVALS" as const }], windows: [] },
    },
  }));
  expect(createSight(withOpenings, index).sight.sees(0, 1)).toBe(true);
  expect(createSight(spaces(), index).sight.sees(0, 1)).toBe(false);
});
