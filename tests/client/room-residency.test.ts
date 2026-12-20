import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { ZONE_ROOMS } from "../../src/shared/look";
import { arrivalRooms, roomLoadOrder } from "../../src/shared/room-residency";
import { type RoomId, type RoomLayout, WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

const TURN_ZONE = "ROOM_RESIDENCY_TURN_TEST";
/** One-way authored openings and consecutive links along an unobstructed sightline. */
function chainLayout(id: RoomLayout["id"], kind: RoomLayout["kind"], minX: number, maxX: number,
  to?: RoomLayout["id"]): RoomLayout {
  const wall = () => ({ kind: "solid" as const, openings: [], windows: [] });
  return {
    ...STATION_LAYOUTS[0]!, id, kind,
    floor: { minX, maxX, minZ: 0, maxZ: 2, y: 0 },
    walls: {
      east: { ...wall(), openings: to ? [{ along: 1, width: 1, height: 2, to }] : [] },
      south: wall(), north: wall(), west: wall(),
    },
    props: [], review: [],
  };
}
beforeAll(() => {
  const corner = chainLayout("RECOVERY_DECK", "room", 4, 6);
  corner.floor = { ...corner.floor, maxZ: 6 };
  corner.walls.south.openings.push({ along: 5, width: 1, height: 2, to: "CARGO_SPINE" });
  const passage = chainLayout("CARGO_SPINE", "room", 0, 6);
  passage.floor = { ...passage.floor, minZ: 6, maxZ: 8 };
  passage.walls.west.openings.push({ along: 7, width: 1, height: 2, to: "REACTOR_HEART" });
  const hidden = chainLayout("REACTOR_HEART", "room", -2, 0);
  hidden.floor = { ...hidden.floor, minZ: 6, maxZ: 8 };
  Object.assign(ZONE_LAYOUTS, { [TURN_ZONE]: [
    chainLayout("ARRIVALS", "room", 0, 2, "TRANSFER_PASSAGE"),
    chainLayout("TRANSFER_PASSAGE", "room", 2, 4, "RECOVERY_DECK"),
    corner, passage, hidden,
  ] });
  Object.assign(ZONE_ROOMS, { [TURN_ZONE]: ["ARRIVALS", "TRANSFER_PASSAGE", "RECOVERY_DECK", "CARGO_SPINE", "REACTOR_HEART"] });
});
afterAll(() => {
  delete (ZONE_LAYOUTS as Record<string, readonly RoomLayout[]>)[TURN_ZONE];
  delete (ZONE_ROOMS as Record<string, readonly RoomId[]>)[TURN_ZONE];
});

describe("arrival room residency", () => {
  test("saved Magpie arrivals have the Garden resident before the walk exposes it", () => {
    const rooms = arrivalRooms(WORLD_ID, [1.5, 0, -53.2]);
    for (const id of ["CARGO_SPINE", "RECOVERY_DECK", "TRANSFER_PASSAGE", "ARRIVALS", "GARDEN_TERRACE"] as const) {
      expect(rooms).toContain(id);
    }
    const pad = CONTENT.zones[WORLD_ID]!.pads.find(pad => pad.main)!;
    expect(arrivalRooms(WORLD_ID)).toEqual(arrivalRooms(WORLD_ID, pad.position));
  });

  test("off-layout arrivals use the nearest floor rather than the main pad", () => {
    const outside = arrivalRooms(TURN_ZONE, [-3, 0, 7]);
    expect(outside).toEqual(arrivalRooms(TURN_ZONE, [-1, 0, 7]));
    expect(outside).toContain("REACTOR_HEART");
  });
});

describe("background room load order", () => {
  test("uses nearest floor box rather than centre distance", () => {
    const order = roomLoadOrder(WORLD_ID, [4.5, 0, -41]);
    expect(order.slice(0, 3)).toEqual(["CARGO_SPINE", "RECOVERY_DECK", "OBSERVATION"]);
    expect(order).toHaveLength(ZONE_ROOMS[WORLD_ID]!.length);
    expect(new Set(order)).toEqual(new Set(ZONE_ROOMS[WORLD_ID]));
    expect(roomLoadOrder(WORLD_ID, [0, 0, -108])[0]).toBe("REACTOR_HEART");
  });
});
