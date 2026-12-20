import { expect, test } from "bun:test";
import { manifold, toMesh, withManifoldScope } from "../../build/core/manifold";
import { PAINTS } from "../../build/core/paint";
import { measureSolids, type PackMesh } from "../../build/station/solids";
import { createWorld } from "../../src/shared/ground";
import { type PropSlot, roomBoxes, type SolidBox, useSolids, WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";
import measured from "../../src/shared/prop-solids.json";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

const room = STATION_LAYOUTS.find(({ id }) => id === "FABRICATION_COURT")!;
const original = measured as unknown as Record<string, SolidBox[]>;
const prop = (id: string, x: number, height: number, yaw: number): PropSlot =>
  ({ id, kind: "bench", at: [x, 0, 300], footprint: [1, height, 0.8], yaw, collides: true });
const drawn = (slot: PropSlot): PackMesh => withManifoldScope(() => ({
  name: slot.id, paint: PAINTS.wood,
  mesh: toMesh(manifold().Manifold.cube(slot.footprint).translate(-0.5, 0, -0.4)
    .rotate(0, slot.yaw * 180 / Math.PI, 0).translate(...slot.at)),
}));

for (const yaw of [0, Math.PI / 2]) {
  test(`neighboring measured furniture has no invisible wall above its tops (yaw ${yaw})`, () => {
    const width = yaw === 0 ? 1 : 0.8, edge = 300 + width / 2 - 0.05;
    const low = prop("low", 300, 0.9, yaw), high = prop("high", 300 + width + 0.2, 1.56, yaw);
    const layout = { ...room, floor: { minX: 295, maxX: 305, minZ: 295, maxZ: 305, y: 0 }, props: [low, high] };
    useSolids(measureSolids([drawn(low), drawn(high)], [layout]));
    try {
      const world = createWorld(roomBoxes(layout));
      // The capsule straddles the 20 cm gap: the taller neighbor still blocks below its top, not above it.
      expect(world.collides([edge, 0.9, 300])).toBe(true);
      expect(world.collides([edge, 1.57, 300])).toBe(false);
      expect(world.clearSweep([300, 1.57, 300], [high.at[0], 1.57, 300])).toBe(true);
    } finally {
      useSolids(original);
    }
  });
}

test("unmeasured wall details beside furniture still keep a body clear", () => {
  const low = prop("low", 300, 0.9, 0), detail = prop("wall-detail", 301.2, 1.56, 0);
  const layout = { ...room, floor: { minX: 295, maxX: 305, minZ: 295, maxZ: 305, y: 0 }, props: [low] };
  useSolids(measureSolids([drawn(low), drawn(detail)], [layout]));
  try {
    const world = createWorld(roomBoxes(layout));
    expect(world.collides([300.45, 0.9, 300])).toBe(true);
    expect(world.collides([300.45, 1.6, 300])).toBe(false);
    expect(world.groundHeight([300.45, 2, 300])).toBeCloseTo(1.56, 1);
  } finally {
    useSolids(original);
  }
});

test("raised edge hardware keeps the air below it open and its own top standable", () => {
  const low = { ...prop("hung", 300, 0.2, 0), at: [300, 2.2, 300] as [number, number, number] };
  const detail = { ...prop("overhang", 301.2, 0.1, 0), at: [301.2, 3.5, 300] as [number, number, number] };
  const layout = { ...room, floor: { minX: 295, maxX: 305, minZ: 295, maxZ: 305, y: 0 }, props: [low] };
  useSolids(measureSolids([drawn(low), drawn(detail)], [layout]));
  try {
    const world = createWorld(roomBoxes(layout));
    expect(world.collides([300.45, 0, 300])).toBe(false);
    expect(world.collides([300.45, 2.5, 300])).toBe(true);
    expect(world.collides([300.45, 3.65, 300])).toBe(false);
    expect(world.groundHeight([300.45, 3.7, 300])).toBeCloseTo(3.6, 1);
  } finally {
    useSolids(original);
  }
});
