import { expect, test } from "bun:test";
import { createNavigation, readGroundWalks, writeGroundWalks } from "../../src/shared/navigation";
import { createWorld, type Box } from "../../src/shared/ground";
import { CONTENT } from "../../src/shared/content";
import { worldFor } from "../../src/server/zone/world";
import { provideGrounds } from "../harness/ground";
import { terrainHeight } from "../../src/shared/terrain";
import type { Vec3 } from "../../src/shared/protocol";

test("navigation separates stacked decks and measures obstacles above each floor", () => {
  const world = createWorld([
    { id: "test-low", center: [200, -0.25, 200], size: [12, 0.5, 12], kind: "FLOOR" },
    { id: "test-high", center: [200, 16.75, 200], size: [12, 0.5, 12], kind: "FLOOR" },
    { id: "test-upper-cover", center: [200, 18, 200], size: [2, 2, 4], kind: "FIXTURE" },
    { id: "test-lower-cover", center: [197, 1, 200], size: [1, 2, 1], kind: "FIXTURE" },
  ]);
  const { walkable, walkSegment, findPath } = createNavigation(() => world.index);
  expect(walkable([200, 0, 200])).toBe(true);
  expect(walkable([200, 17, 200])).toBe(false);
  expect(walkable([197, 0, 200])).toBe(false);
  expect(walkable([197, 17, 200])).toBe(true);
  expect(walkSegment([196, 17, 200], [204, 17, 200])).toBe(false);
  for (const y of [0, 17]) {
    const { path, arrives } = findPath([196, y, 200], [204, y, 200]);
    expect(arrives).toBe(true);
    expect(path.at(-1)).toEqual([204, y, 200]);
    let previous: [number, number, number] = [196, y, 200];
    for (const point of path) {
      expect(point[1]).toBe(y);
      expect(walkSegment(previous, point)).toBe(true);
      previous = point;
    }
  }
  // The upper deck is out of reach from the lower: the walk goes as near as the lower deck allows, under it.
  const under = findPath([196, 0, 200], [204, 17, 200]);
  expect(under.arrives).toBe(false);
  expect(under.path.at(-1)).toEqual([204, 0, 200]);
  // Within 17.5 m of it, feet to feet, the lower deck arrives.
  expect(findPath([196, 0, 200], [204, 17, 200], 17.5).arrives).toBe(true);
  expect(walkable([207, 17, 200])).toBe(false);
});

test("enemy footprints stay supported across joined decks, not exposed edges or gaps", () => {
  const world = createWorld([
    { id: "west", center: [-1, -0.25, 0], size: [2, 0.5, 4], kind: "FLOOR" },
    { id: "east", center: [1, -0.25, 0], size: [2, 0.5, 4], kind: "FLOOR" },
  ]);
  const nav = createNavigation(() => world.index);
  expect(nav.walkable([0, 0, 0])).toBe(true);
  expect(nav.walkable([1.7, 0, 0])).toBe(false);
  expect(nav.walkable([1.6, 0, 1.6])).toBe(true);
  expect(nav.walkSegment([0, 0, 0], [1.9, 0, 0])).toBe(false);
  const gap = createWorld([
    { id: "west", center: [-1.05, -0.25, 0], size: [1.9, 0.5, 4], kind: "FLOOR" },
    { id: "east", center: [1.05, -0.25, 0], size: [1.9, 0.5, 4], kind: "FLOOR" },
  ]);
  expect(createNavigation(() => gap.index).walkable([-0.2, 0, 0])).toBe(false);
});

test("a body standing a little inside a wall's clearance walks out onto clear floor", () => {
  const world = createWorld([
    { id: "floor", center: [0, -0.25, 0], size: [8, 0.5, 8], kind: "FLOOR" },
    { id: "wall", center: [0, 1.5, 2.25], size: [8, 3, 0.5], kind: "WALL" },
  ]);
  const nav = createNavigation(() => world.index), cornered: [number, number, number] = [0, 0, 1.65];
  expect(nav.walkable(cornered)).toBe(false);
  expect(nav.walkSegment(cornered, [0, 0, 0])).toBe(true);
  expect(nav.walkSegment(cornered, [3, 0, 1.65])).toBe(false);
  const { path, arrives } = nav.findPath(cornered, [-3, 0, 0]);
  expect(arrives).toBe(true);
  expect(path.at(-1)).toEqual([-3, 0, 0]);
});

test("enemy paths clear stair supports and stand on each tread", () => {
  const world = createWorld([
    { id: "floor", center: [0, -0.25, 0], size: [8, 0.5, 8], kind: "FLOOR" },
    { id: "tread", center: [1.5, 0.15, 0], size: [2, 0.3, 4], kind: "FIXTURE" },
    { id: "leg", center: [0, 0.7, 0], size: [0.12, 1.4, 1], kind: "FIXTURE" },
  ]);
  const nav = createNavigation(() => world.index), start: [number, number, number] = [-2, 0, 0];
  const result = nav.findPath(start, [1.5, 0.3, 0]);
  expect(result.arrives).toBe(true);
  let from = start;
  for (const point of result.path) {
    expect(nav.walkSegment(from, point)).toBe(true);
    expect(nav.walkable(point)).toBe(true);
    expect(nav.floorUnder(point)).toBeCloseTo(point[1]);
    from = point;
  }
  expect(nav.walkable([0, 0, 0])).toBe(false);
  expect(nav.floorUnder([0.6, 0.1, 0])).toBeCloseTo(0.3);
});

test("every authored enemy home and pull point has floor and body clearance", async () => {
  await provideGrounds();
  for (const zone of Object.values(CONTENT.zones)) {
    const { navigation: nav } = worldFor(zone);
    for (const spawn of zone.spawns) {
      for (const point of spawn.points)
        for (const position of [point.position, point.approach]) {
          expect(nav.walkable([...position]), `${zone.id}/${point.id}: ${position}`).toBe(true);
          expect(nav.floorUnder([...position]), `${zone.id}/${point.id}: feet on floor`).toBeCloseTo(position[1]);
        }
    }
  }
});

test("over open ground a machine walks the hills, goes round rock standing on them and never climbs a cliff", () => {
  // Rolling ground 120 m square, a cliff up to a shelf 20 m high in its east fifth, and a rock wall across the middle.
  const cell = 2, width = 61, heights = new Float32Array(width * width);
  for (let row = 0; row < width; row++) for (let column = 0; column < width; column++) {
    const x = column * cell, z = row * cell;
    heights[row * width + column] = Math.round((x > 96 ? 20 : x > 90 ? (x - 90) * 20 / 6 : 2 * Math.sin(x / 9) * Math.cos(z / 11)) * 100) / 100;
  }
  const terrain = { x0: 0, z0: 0, cell, width, depth: width, heights };
  const rock = { id: "rock", center: [50, 5, 60] as Vec3, size: [4, 14, 40] as Vec3, kind: "WALL" as const };
  const world = createWorld([rock], { terrain }), nav = createNavigation(() => world.index, terrain);
  const at = (x: number, z: number): Vec3 => [x, terrainHeight(terrain, x, z), z];
  expect(nav.floorUnder(at(30, 30))).toBeCloseTo(terrainHeight(terrain, 30, 30), 6);
  expect(nav.walkable(at(30, 30))).toBe(true);
  // The cliff's face holds nobody; its shelf does, but no walk reaches it from below.
  expect(nav.walkable(at(93, 60))).toBe(false);
  expect(nav.walkSegment(at(80, 60), at(110, 60))).toBe(false);
  expect(nav.findPath(at(80, 60), at(110, 60)).arrives).toBe(false);
  // Across the hills in one straight leg, its feet on the ground all the way.
  expect(nav.walkSegment(at(10, 10), at(40, 30))).toBe(true);
  // The rock stops a straight walk; the path goes round its end and every leg of it is walkable.
  expect(nav.walkSegment(at(40, 60), at(60, 60))).toBe(false);
  const { path, arrives } = nav.findPath(at(40, 60), at(60, 60));
  expect(arrives).toBe(true);
  let from = at(40, 60);
  for (const point of path) {
    expect(nav.walkSegment(from, point)).toBe(true);
    expect(Math.abs(point[1] - terrainHeight(terrain, point[0], point[2]))).toBeLessThan(0.01);
    from = point;
  }
  expect(path.some(point => Math.abs(point[2] - 60) > 19)).toBe(true);
});

test("open ground's walks, found ahead, are each cell's own and plan the walks a search works out", () => {
  // Sixty metres square: gentle hills, a face too steep to stand on up to a shelf in the east, a rock wall, a slab a
  // step high to walk on to, and a crate nobody climbs.
  const cell = 2, width = 31, heights = new Float32Array(width * width);
  for (let row = 0; row < width; row++) for (let column = 0; column < width; column++) {
    const x = column * cell, z = row * cell;
    heights[row * width + column] = Math.round((x > 50 ? 12 : x > 46 ? (x - 46) * 3 : 0.05 * x + 0.8 * Math.sin(x / 7) * Math.cos(z / 9)) * 100) / 100;
  }
  const terrain = { x0: 0, z0: 0, cell, width, depth: width, heights };
  const on = (x: number, z: number, lift = 0): Vec3 => [x, terrainHeight(terrain, x, z) + lift, z];
  const boxes: Box[] = [
    { id: "rock", kind: "WALL", center: on(15, 30, 2), size: [3, 8, 16] },
    { id: "slab", kind: "FIXTURE", center: on(30, 14, -0.25), size: [5, 1, 5] },
    { id: "crate", kind: "FIXTURE", center: on(32, 44, 0.7), size: [2, 2, 2] },
  ];
  const world = createWorld(boxes, { terrain }), dynamic = createNavigation(() => world.index, terrain);
  const walks = dynamic.groundWalks(boxes), count = walks.width * walks.depth;
  const entry = (i: number) => ((walks.flags[i >> 2]! >> ((i & 3) << 1)) & 3) << 8 | walks.edges[i]!;
  // Every cell's entry is what the cell works out to, whether it was worked out or known for bare gentle ground.
  const kinds = { bare: 0, blocked: 0, unstood: 0, left: 0 };
  for (let i = 0; i < count; i++) {
    const worked = dynamic.walksAt(walks.x0 + i % walks.width, walks.z0 + Math.floor(i / walks.width));
    if (entry(i) !== worked) throw new Error(`cell ${i % walks.width}, ${Math.floor(i / walks.width)}: ${entry(i)} for ${worked}`);
    if (worked === 0x3ff) kinds.bare++;
    else if (worked === 0) kinds.left++;
    else if (worked >> 8 === 1) kinds.unstood++;
    else kinds.blocked++;
  }
  for (const [kind, cells] of Object.entries(kinds)) expect(cells, kind).toBeGreaterThan(0);
  // Read back from their file, they plan every walk as a search with none plans it: over the hills, round the rock,
  // up to the foot of the face, on to the slab and to the crate's foot.
  const baked = createNavigation(() => world.index, terrain, readGroundWalks(writeGroundWalks(walks)));
  let seed = 5;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let arrived = 0, short = 0;
  for (let n = 0; n < 250; n++) {
    const from = on(1 + random() * 44, 1 + random() * 58), to = on(1 + random() * 58, 1 + random() * 58, n % 5 ? 0 : 1.2), within = n % 3 ? 0 : 1.6;
    const expected = dynamic.findPath(from, to, within);
    expect(baked.findPath(from, to, within)).toEqual(expected);
    if (expected.arrives) arrived++; else short++;
  }
  expect(arrived).toBeGreaterThan(50);
  expect(short).toBeGreaterThan(20);
  // Walks found for another grid are refused.
  expect(() => createNavigation(() => world.index, { ...terrain, x0: 1 }, walks)).toThrow();
});
