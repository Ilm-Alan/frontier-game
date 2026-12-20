import { expect, test } from "bun:test";
import { BoxIndex } from "../../src/shared/collision";
import { createNavigation } from "../../src/shared/navigation";
import { createWorld, initialMotion, RUN_SPEED, type Box } from "../../src/shared/ground";
import { lineOfSight } from "../../src/shared/rules";

const boxes: Box[] = [
  { id: "left-deck", center: [4, -.5, -4], size: [8, 1, 8], kind: "FLOOR" },
  { id: "right-deck", center: [12, -.5, -4], size: [8, 1, 8], kind: "FLOOR" },
  { id: "wall", center: [8, 1.5, -4], size: [.2, 3, 2], kind: "WALL" },
  { id: "step", center: [12, .25, -4], size: [2, .5, 2], kind: "FIXTURE" },
];

test("indexed collision and ground queries retain a wall across a cell edge and the highest support", () => {
  const world = createWorld(boxes);
  expect(world.collides([7.9, 0, -4])).toBe(true);
  expect(world.collides([8.1, 0, -4])).toBe(true);
  expect(world.collides([8, 0, -2])).toBe(false);
  expect(world.groundHeight([8, 1, -2])).toBe(0);
  expect(world.groundHeight([12, 1, -4])).toBe(.5);
  expect(world.groundHeight([12, .1, -4])).toBe(0);
  expect(world.groundHeight([-2, 1, -4])).toBe(-Infinity);
});

test("a fixture obstacle cannot affect another world's collision, navigation or movement", () => {
  const deck: Box = { id: "deck", center: [0, -0.25, 0], size: [20, 0.5, 20], kind: "FLOOR" };
  const obstacle: Box = { id: "obstacle", center: [1, 2, 0], size: [0.2, 4, 4], kind: "WALL" };
  const open = createWorld([deck]), blocked = createWorld([deck, obstacle]);
  const input = { x: RUN_SPEED, z: 0, jump: false, yaw: Math.PI / 2 };
  expect(blocked.collides([1, 0, 0])).toBe(true);
  expect(open.collides([1, 0, 0])).toBe(false);
  expect(createNavigation(() => blocked.index).walkSegment([0, 0, 0], [2, 0, 0])).toBe(false);
  expect(createNavigation(() => open.index).walkSegment([0, 0, 0], [2, 0, 0])).toBe(true);
  expect(blocked.stepMovement(initialMotion([0, 0, 0]), input, 0.5).position[0]).toBeLessThan(0.6);
  expect(open.stepMovement(initialMotion([0, 0, 0]), input, 0.5).position[0]).toBeCloseTo(RUN_SPEED * 0.5);
});

test("indexed visibility distinguishes a wall crossing from a clear or elevated ray", () => {
  const index = new BoxIndex(boxes);
  expect(lineOfSight([7, 1, -4], [9, 1, -4], index)).toBe(false);
  expect(lineOfSight([9, 1, -4], [7, 1, -4], index)).toBe(false);
  expect(lineOfSight([7, 1, -2], [9, 1, -2], index)).toBe(true);
  expect(lineOfSight([7, 4, -4], [9, 4, -4], index)).toBe(true);
});

test("indexed support joins adjacent decks but rejects an exposed edge or obstacle", () => {
  const index = new BoxIndex(boxes), navigation = createNavigation(() => index);
  expect(navigation.walkable([8, 0, -2])).toBe(true);
  expect(navigation.walkable([.1, 0, -2])).toBe(false);
  expect(navigation.walkable([8, 0, -4])).toBe(false);
  expect(navigation.floorUnder([12, .5, -4])).toBe(.5);
  expect(navigation.walkable([12, .5, -4])).toBe(true);
});
