import { expect, test } from "bun:test";
import { ROOM_PLACE_FLOATS, roomsNear } from "../../src/engine/room-map";
import { random } from "../../src/shared/random";

test("every surface in or beside a room finds that room among its nearest grid point's, and a far one none", () => {
  // Two rooms sharing a doorway's wall and a third far off, over a probe grid a half cell wider than them.
  const boxes = [[0, 0, 0, 12, 4, 9], [12, 0, 2, 20, 3, 6], [40, 0, 0, 46, 4, 6]];
  const places = new Float32Array(boxes.length * ROOM_PLACE_FLOATS);
  boxes.forEach((box, r) => { places.set(box.slice(0, 3), r * ROOM_PLACE_FLOATS + 4); places.set(box.slice(3), r * ROOM_PLACE_FLOATS + 8); });
  const origin = [-0.75, -0.75, -0.75], spacing = 1.5, counts = [33, 5, 8];
  const near = roomsNear(origin, spacing, counts, places);
  const at = (p: readonly number[]) => {
    const [x, y, z] = p.map((v, k) => Math.max(0, Math.min(counts[k]! - 1, Math.round((v - origin[k]!) / spacing)))) as [number, number, number];
    return near[x + counts[0]! * (y + counts[1]! * z)]!;
  };
  const next = random(7);
  boxes.forEach((box, r) => {
    for (let i = 0; i < 2000; i++) {
      // In the room, or up to 0.7 m past any of its faces (the grid's edge too).
      const p = [0, 1, 2].map(k => box[k]! - 0.7 + next() * (box[k + 3]! - box[k]! + 1.4));
      expect(at(p) & (1 << r)).not.toBe(0);
    }
  });
  // The doorway between the first two holds both; the far room's middle only its own; between them, none.
  expect(at([12, 1.5, 4])).toBe(0b011);
  expect(at([43, 2, 3])).toBe(0b100);
  expect(at([30, 2, 3])).toBe(0);
});
