import { expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { add, contact, flightPathEntry, flightStats, keelOffsets, length, rotate, scale, sub, type Vec3 } from "../../src/shared/flight";
import { fromLocal, SOL, systemWorld } from "../../src/shared/space";

const world = systemWorld(SOL);
function stationProbe(id: string) {
  const station = SOL.structures.find(s => s.id === id)!;
  const at = (point: Vec3) => fromLocal(station, point);
  return {
    touches(point: Vec3) {
      const center = at(point);
      let hit = false;
      world.colliders(center, 0.15, solid => { if (contact(center, 0.15, solid)) hit = true; });
      return hit;
    },
    blocked(from: Vec3, to: Vec3, radius = 0.15, offsets = [0]) {
      const start = at(from), end = at(to), move = sub(end, start), forward = rotate(station.orientation, [-1, 0, 0]);
      let hit = false;
      world.colliders(scale(add(start, end), 0.5), length(move) / 2 + radius + Math.max(...offsets.map(Math.abs)), solid => {
        for (const offset of offsets) {
          if (flightPathEntry(add(start, scale(forward, offset)), move, radius, 1, solid) !== null) hit = true;
        }
      });
      return hit;
    },
  };
}

test("Ellis hangar leaves its bay and east mouth open but retains clad faces, posts, boat and hoist", () => {
  const yard = stationProbe("ELLIS_YARD");
  for (const point of [[-25, 2, -20], [-19, 2, -20]] as Vec3[]) expect(yard.touches(point), `bay air ${point}`).toBe(false);
  for (const point of [[-25, 8.35, -20], [-25, -10, -20], [-40.34, 2, -20], [-25, 2, -14.66], [-18, 2, -24.5], [-29, -4.6, -24.5], [-27, 7, -24.5]] as Vec3[]) {
    expect(yard.touches(point), `retained material ${point}`).toBe(true);
  }
  expect(yard.blocked([-25, 2, -20], [-25, 12, -20])).toBe(true);
  expect(yard.blocked([-25, 2, -20], [-25, -13, -20])).toBe(true);
  expect(yard.blocked([-25, 2, -20], [-44, 2, -20])).toBe(true);
  expect(yard.blocked([-25, 2, -20], [-25, 2, -12])).toBe(true);
  const wayfarer = flightStats(CONTENT.ships[STARTER_HULL]!, []);
  expect(yard.blocked([-4, 2, -19.75], [-19, 2, -19.75], wayfarer.radius, keelOffsets(wayfarer))).toBe(false);
});

test("Deimos gutted hulks preserve removed halves and interiors while surviving shell blocks passage", () => {
  const port = stationProbe("DEIMOS_FREEPORT");
  for (const point of [[66.052, -8, 79.638], [52, -12, 82], [64, -8, 74], [52, -16, 82]] as Vec3[]) {
    expect(port.touches(point), `cut or gutted air ${point}`).toBe(false);
  }
  // The first shell's local -x points west and north after its -70 degree yaw; the second retains its belly.
  const shell0: Vec3 = [64 - 7 * Math.cos(-70 * Math.PI / 180), -8, 74 + 7 * Math.sin(-70 * Math.PI / 180)];
  expect(port.touches(shell0)).toBe(true);
  expect(port.touches([52, -21, 82])).toBe(true);
  expect(port.blocked([64, -8, 74], shell0)).toBe(true);
  expect(port.blocked([52, -12, 82], [52, -23, 82])).toBe(true);
  expect(port.blocked([52, -12, 82], [52, -16, 82])).toBe(false);
});
