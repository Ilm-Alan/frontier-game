import { describe, expect, test } from "bun:test";
import { groundAreaAt, outlinesMeet, simpleOutline, type Outline } from "../../src/shared/ground-areas";
import type { ZoneArea } from "../../src/shared/content";

// A camp and a shrine side by side, sharing the edge x = 100; a well cut out of the camp; and a marker with no outline.
const CAMP: ZoneArea = { id: "CAMP", name: "The Camp", anchor: [0, 0, 0], outline: [[-100, -100], [100, -100], [100, 100], [-100, 100]] };
const SHRINE: ZoneArea = { id: "SHRINE", name: "The Shrine", anchor: [200, 0, 0], outline: [[100, -100], [300, -100], [300, 50], [100, 100]] };
const WELL: ZoneArea = { id: "WELL", name: "The Well", anchor: [60, 4, 0], outline: [[40, -20], [80, -20], [80, 20], [40, 20]] };
const MARKER: ZoneArea = { id: "MARKER", name: "The Marker", anchor: [-50, 0, 0] };
const AREAS = [CAMP, SHRINE, WELL, MARKER];

describe("which area of open ground a point stands in", () => {
  test("inside one outline, that area", () => {
    expect(groundAreaAt(AREAS, -50, 30)).toBe(CAMP);
    expect(groundAreaAt(AREAS, 250, 0)).toBe(SHRINE);
  });
  test("either side of a shared edge, each its own area, and a point on it in exactly one", () => {
    expect(groundAreaAt(AREAS, 99.9, 0)).toBe(CAMP);
    expect(groundAreaAt(AREAS, 100.1, 0)).toBe(SHRINE);
    const on = [CAMP, SHRINE].filter(area => groundAreaAt([area], 100, 10));
    expect(on).toHaveLength(1);
  });
  test("inside a place cut out of another, the inner one", () => {
    expect(groundAreaAt(AREAS, 60, 0)).toBe(WELL);
    expect(groundAreaAt(AREAS, 85, 0)).toBe(CAMP);
  });
  test("outside every outline, no area; an area without an outline is never stood in", () => {
    expect(groundAreaAt(AREAS, 0, 400)).toBeNull();
    expect(groundAreaAt([MARKER], -50, 0)).toBeNull();
  });
});

describe("how two outlines lie", () => {
  const square = (x0: number, z0: number, x1: number, z1: number): Outline => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  test("neighbours sharing an edge, or part of one, are apart", () => {
    expect(outlinesMeet(CAMP.outline!, SHRINE.outline!)).toBe("APART");
    expect(outlinesMeet(square(0, 0, 10, 10), square(10, 5, 20, 20))).toBe("APART");
    expect(outlinesMeet(square(0, 0, 10, 10), square(30, 0, 40, 10))).toBe("APART");
  });
  test("one within the other, touching its edge or not, is inside it", () => {
    expect(outlinesMeet(WELL.outline!, CAMP.outline!)).toBe("INSIDE");
    expect(outlinesMeet(CAMP.outline!, WELL.outline!)).toBe("AROUND");
    expect(outlinesMeet(square(0, 0, 5, 10), square(0, 0, 10, 10))).toBe("INSIDE");
  });
  test("ground partly covered by both overlaps, even where no edges cross", () => {
    // Edges cross.
    expect(outlinesMeet(square(0, 0, 10, 10), square(5, 5, 15, 15))).toBe("OVERLAP");
    // Edges only touch and run along each other, yet [5, 10] × [0, 10] lies in both.
    expect(outlinesMeet(square(0, 0, 10, 10), square(5, 0, 15, 10))).toBe("OVERLAP");
    // The same ground twice.
    expect(outlinesMeet(square(0, 0, 10, 10), [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]])).toBe("OVERLAP");
  });
  test("an outline that crosses or touches itself is no loop", () => {
    expect(simpleOutline(CAMP.outline!)).toBe(true);
    expect(simpleOutline([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(false);
    expect(simpleOutline([[0, 0], [10, 0], [5, 0], [5, 5]])).toBe(false);
    expect(simpleOutline([[0, 0], [10, 0], [10, 10], [5, 0], [0, 10]])).toBe(false);
  });
});
